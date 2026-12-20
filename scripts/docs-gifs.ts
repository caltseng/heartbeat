// Re-records the README GIFs from the same wholly fictional fixture as `docs:screenshots`: real mouse
// clicks drive the offline preview in a throwaway headless browser, timed frames are captured over the
// DevTools pipe and ffmpeg encodes a seamless loop. Usage (ffmpeg on PATH or HEARTBEAT_FFMPEG):
//   npm run docs:gifs -- [--output docs/assets/gifs]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT } from '../src/contacts/core/lib.ts';
import { Browser, openPage, withBrowser, withFictionalPreview } from './docs-screenshots.ts';

const FPS = 12;
const MAX_WIDTH = 960;
const MAX_BYTES = 5_000_000;
const MAX_TOTAL_BYTES = 15_000_000;

// Each step waits, or clicks the element the expression returns (in page JavaScript).
type Step = { hold: number } | { click: string };
type Gif = { file: string; page: string; width: number; scale: number; setup?: string; region: string; steps: Step[] };

const GIFS: Gif[] = [
  { file: 'connections.gif', page: 'connections.html', width: 1440, scale: 880,
    region: `(() => { const chart = document.querySelector('.graph-layout').getBoundingClientRect(),
      side = document.querySelector('.app-side').getBoundingClientRect();
      return { getBoundingClientRect: () => ({ left: chart.left, right: side.right, top: side.top, bottom: side.bottom }) }; })()`,
    // The dismissible data notes would otherwise sit cut off below the selection details.
    setup: `document.querySelector('[data-dismiss="graph-provenance"]').click()`,
    steps: [{ hold: 1000 }, { click: node('Maya Rivera') }, { hold: 1800 }, { click: node('Priya Natarajan') }, { hold: 1800 },
      { click: `document.getElementById('connection-clear')` }, { hold: 900 }] },
  { file: 'triage.gif', page: 'triage.html', width: 900, scale: 800,
    setup: `(async () => {
      document.getElementById('tag-queue-all').click();
      [...document.querySelectorAll('#tag-page button[data-role="pick"]')]
        .find(b => b.querySelector('strong').textContent === 'Amara Okafor').click();
      document.getElementById('tag-details').open = true;
      document.activeElement?.blur(); await new Promise(resolve => setTimeout(resolve, 200));
    })()`,
    // Tagging adds a row of chips, so the clip keeps room below the choices for it.
    region: `(() => { const top = document.getElementById('tag-position').getBoundingClientRect(),
      bottom = document.getElementById('tag-choices').getBoundingClientRect(), card = document.getElementById('tag-card').getBoundingClientRect();
      return { getBoundingClientRect: () => ({ left: card.left, right: card.right, top: top.top, bottom: bottom.bottom + 48 }) }; })()`,
    steps: [{ hold: 1000 }, { click: choice('Riverside Choir') }, { hold: 2600 },
      { click: `document.querySelector('#tag-card button[aria-label="Remove tag: Riverside Choir"]')` }, { hold: 1000 }] }
];

function node(label: string) {
  return `(() => {
    const data = JSON.parse(document.getElementById('connections-data').textContent);
    const id = data.nodes.find(record => record.label === ${JSON.stringify(label)})?.id;
    return [...document.querySelectorAll('[data-network-node]')].find(g => g.dataset.networkNode === id)?.querySelector('.gn-node-shape');
  })()`;
}

function choice(tag: string) {
  return `[...document.querySelectorAll('#tag-choices button')].find(b => b.textContent === ${JSON.stringify(tag)})`;
}

async function evaluate(browser: Browser, sessionId: string, expression: string) {
  const { result, exceptionDetails } = await browser.send('Runtime.evaluate',
    { expression, awaitPromise: true, returnByValue: true }, sessionId);
  if (exceptionDetails) throw new Error(`${expression.slice(0, 80)}: ${JSON.stringify(exceptionDetails)}`);
  return result.value;
}

async function click(browser: Browser, sessionId: string, target: string) {
  const point = await evaluate(browser, sessionId, `(() => { const el = ${target};
    if (!el) throw new Error('Missing click target'); const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`) as { x: number; y: number };
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point }, sessionId);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await browser.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 }, sessionId);
  }
}

async function record(browser: Browser, gif: Gif, url: string, scratch: string) {
  const { targetId, sessionId } = await openPage(browser, url, gif.width, 900);
  if (gif.setup) await evaluate(browser, sessionId, gif.setup);
  // A viewport as tall as the page keeps every click target and the clip on screen without scrolling.
  const height = await evaluate(browser, sessionId, 'document.documentElement.scrollHeight') as number;
  await browser.send('Emulation.setDeviceMetricsOverride', { width: gif.width, height, deviceScaleFactor: 1, mobile: false }, sessionId);
  await new Promise(resolve => setTimeout(resolve, 300));
  const clip = await evaluate(browser, sessionId, `(() => { const r = (${gif.region}).getBoundingClientRect();
    const x = Math.max(0, Math.floor(r.left - 12)), y = Math.max(0, Math.floor(r.top + scrollY - 8));
    const right = Math.min(document.documentElement.clientWidth, Math.ceil(r.right + 12));
    const bottom = Math.min(document.documentElement.scrollHeight, Math.ceil(r.bottom + scrollY + 8));
    return { x, y, width: right - x, height: bottom - y, scale: 1 }; })()`);
  const frames: { file: string; at: number }[] = [];
  const start = Date.now();
  let recording = true;
  const capturing = (async () => {
    while (recording) {
      const at = Date.now() - start;
      const { data } = await browser.send('Page.captureScreenshot', { format: 'png', clip }, sessionId);
      const file = `${path.parse(gif.file).name}-${String(frames.length).padStart(4, '0')}.png`;
      fs.writeFileSync(path.join(scratch, file), Buffer.from(data, 'base64'));
      frames.push({ file, at });
    }
  })();
  try {
    for (const step of gif.steps) {
      if ('hold' in step) await new Promise(resolve => setTimeout(resolve, step.hold));
      else {
        await click(browser, sessionId, step.click);
        // Clicks focus and hover their targets; the loop must end without the focus ring or hover halo it started without.
        if (!gif.steps.slice(gif.steps.indexOf(step) + 1).some(s => 'click' in s)) {
          await evaluate(browser, sessionId, 'document.activeElement?.blur()');
          await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 }, sessionId);
        }
      }
    }
  } finally {
    recording = false;
    await capturing;
  }
  const end = Date.now() - start;
  await browser.send('Target.closeTarget', { targetId });
  // Each frame lasts until the next one; the concat demuxer needs the last file repeated.
  const list = frames.map((frame, index) =>
    `file '${frame.file}'\nduration ${((frames[index + 1]?.at ?? end) - frame.at) / 1000}\n`).join('') +
    `file '${frames[frames.length - 1].file}'\n`;
  const manifest = path.join(scratch, `${path.parse(gif.file).name}.txt`);
  fs.writeFileSync(manifest, list);
  return { manifest, seconds: (end - frames[0].at) / 1000, frames: frames.length };
}

function encode(ffmpeg: string, manifest: string, seconds: number, scale: number, target: string) {
  const result = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', manifest,
    '-t', seconds.toFixed(3), '-filter_complex',
    `fps=${FPS},scale=${scale}:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5`,
    '-loop', '0', target], { encoding: 'utf8' });
  if (result.error) throw new Error(`ffmpeg failed to start (set HEARTBEAT_FFMPEG): ${result.error.message}`, { cause: result.error });
  if (result.status !== 0) throw new Error(`ffmpeg exited ${result.status}: ${result.stderr}`);
}

export async function main() {
  const args = process.argv.slice(2);
  if (args.length && !(args.length === 2 && args[0] === '--output')) {
    throw new Error('Usage: npm run docs:gifs -- [--output <directory>]');
  }
  const output = path.resolve(args[1] ?? path.join(REPO_ROOT, 'docs', 'assets', 'gifs'));
  const ffmpeg = process.env.HEARTBEAT_FFMPEG || 'ffmpeg';
  fs.mkdirSync(output, { recursive: true });
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'heartbeat-docs-gifs-'));
  try {
    await withFictionalPreview(preview => withBrowser(async browser => {
      let total = 0;
      for (const gif of GIFS) {
        if (gif.scale > MAX_WIDTH) throw new Error(`${gif.file}: ${gif.scale}px exceeds ${MAX_WIDTH}px`);
        const { manifest, seconds, frames } = await record(browser, gif, pathToFileURL(preview(gif.page)).href, scratch);
        if (seconds < 3 || seconds > 8) throw new Error(`${gif.file}: ${seconds.toFixed(1)} s loop is outside 3-8 s`);
        const target = path.join(output, gif.file);
        encode(ffmpeg, manifest, seconds, gif.scale, target);
        const bytes = fs.statSync(target).size;
        if (bytes > MAX_BYTES) throw new Error(`${gif.file}: ${bytes} bytes exceeds ${MAX_BYTES}`);
        total += bytes;
        process.stdout.write(`Recorded ${gif.file}: ${seconds.toFixed(1)} s, ${frames} captures, ${(bytes / 1e6).toFixed(2)} MB\n`);
      }
      if (total > MAX_TOTAL_BYTES) throw new Error(`README GIFs total ${total} bytes; limit ${MAX_TOTAL_BYTES}`);
    }));
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

if (require.main === module) main().catch(error => { process.stderr.write(`${error.stack ?? error}\n`); process.exitCode = 1; });
