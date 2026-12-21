import { spawnSync } from 'node:child_process';
import path from 'node:path';

// Lists, cards and the chart show 96 px avatars and Quick tag a 192 px portrait; full photos stay for explicit opening.
export const THUMBNAIL_EDGES = [96, 192] as const;
// Small portraits are already cheap, so they keep their single file.
export const MIN_THUMBNAIL_SOURCE_BYTES = 24 * 1024;
const BATCH_BYTES = 32 * 1024 * 1024;
const TIMEOUT = 120_000;

export interface PhotoThumbnail { file: string; bytes: Buffer }
export type PhotoThumbnails = ReadonlyMap<string, { small: PhotoThumbnail; large: PhotoThumbnail }>;
export type Thumbnailer = (sources: readonly Buffer[]) => (readonly [Buffer, Buffer] | null)[];

export const thumbnailFile = (file: string, edge: number) => file.replace(/\.(png|jpg|webp)$/, `.${edge}.jpg`);

// Center-cropped square JPEGs on a white background, one stdin line per source and one stdout line per result.
const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore
function Thumb($frame, $edge) {
  $side = [Math]::Min($frame.PixelWidth, $frame.PixelHeight)
  $crop = New-Object System.Windows.Media.Imaging.CroppedBitmap ($frame, (New-Object System.Windows.Int32Rect (
    [int](($frame.PixelWidth - $side) / 2), [int](($frame.PixelHeight - $side) / 2), $side, $side)))
  $scale = [Math]::Min(1.0, $edge / [double]$side)
  $size = [Math]::Max(1, [int][Math]::Round($side * $scale))
  $visual = New-Object System.Windows.Media.DrawingVisual
  $context = $visual.RenderOpen()
  $context.DrawRectangle([System.Windows.Media.Brushes]::White, $null, (New-Object System.Windows.Rect (0, 0, $size, $size)))
  $context.DrawImage($crop, (New-Object System.Windows.Rect (0, 0, $size, $size)))
  $context.Close()
  $target = New-Object System.Windows.Media.Imaging.RenderTargetBitmap ($size, $size, 96, 96, [System.Windows.Media.PixelFormats]::Pbgra32)
  $target.Render($visual)
  $encoder = New-Object System.Windows.Media.Imaging.JpegBitmapEncoder
  $encoder.QualityLevel = 82
  $encoder.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create(
    (New-Object System.Windows.Media.Imaging.FormatConvertedBitmap ($target, [System.Windows.Media.PixelFormats]::Bgr24, $null, 0))))
  $out = New-Object System.IO.MemoryStream
  $encoder.Save($out)
  [Convert]::ToBase64String($out.ToArray())
}
while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $bytes = [Convert]::FromBase64String($line)
    $frame = [System.Windows.Media.Imaging.BitmapDecoder]::Create((New-Object System.IO.MemoryStream(,$bytes)),
      [System.Windows.Media.Imaging.BitmapCreateOptions]::None, [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad).Frames[0]
    [Console]::Out.WriteLine((Thumb $frame ${THUMBNAIL_EDGES[0]}) + ' ' + (Thumb $frame ${THUMBNAIL_EDGES[1]}))
  } catch { [Console]::Out.WriteLine('') }
}
`;

// Windows imaging works in memory over stdin/stdout so photo bytes never touch temporary files.
export const windowsThumbnails: Thumbnailer = sources => {
  if (process.platform !== 'win32' || !sources.length) return sources.map((): null => null);
  const executable = path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0',
    'powershell.exe');
  const run = spawnSync(executable, ['-NoProfile', '-NonInteractive', '-EncodedCommand',
    Buffer.from(SCRIPT, 'utf16le').toString('base64')], { windowsHide: true, timeout: TIMEOUT, maxBuffer: 256 * 1024 * 1024,
    input: sources.map(bytes => bytes.toString('base64') + '\n').join(''), encoding: 'ascii', stdio: ['pipe', 'pipe', 'ignore'] });
  const lines = run.status === 0 ? run.stdout.split(/\r?\n/) : [];
  return sources.map((_, i) => {
    const [small, large] = (lines[i] ?? '').trim().split(' ').map((text: string) => Buffer.from(text, 'base64'));
    return small?.length && large?.length ? [small, large] as const : null;
  });
};

// Photos the thumbnailer cannot read keep their original file everywhere.
export function photoThumbnails(photos: readonly { file: string; bytes: Buffer }[],
  thumbnailer: Thumbnailer = windowsThumbnails): PhotoThumbnails {
  const result = new Map<string, { small: PhotoThumbnail; large: PhotoThumbnail }>();
  const eligible = photos.filter(photo => photo.bytes.length >= MIN_THUMBNAIL_SOURCE_BYTES &&
    thumbnailFile(photo.file, THUMBNAIL_EDGES[0]) !== photo.file);
  for (let start = 0; start < eligible.length;) {
    let end = start, size = 0;
    while (end < eligible.length && (end === start || size + eligible[end].bytes.length <= BATCH_BYTES)) size += eligible[end++].bytes.length;
    const batch = eligible.slice(start, end);
    thumbnailer(batch.map(photo => photo.bytes)).forEach((pair, i) => {
      const { file, bytes } = batch[i];
      if (pair && pair[0].length < bytes.length) result.set(file, {
        small: { file: thumbnailFile(file, THUMBNAIL_EDGES[0]), bytes: pair[0] },
        large: { file: thumbnailFile(file, THUMBNAIL_EDGES[1]), bytes: pair[1] } });
    });
    start = end;
  }
  return result;
}
