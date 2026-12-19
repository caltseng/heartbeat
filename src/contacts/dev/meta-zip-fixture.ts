import { deflateRawSync } from 'node:zlib';

type Entry = { name: string; data?: string | Buffer; deflate?: boolean; size?: number; mode?: number; flags?: number;
  centralFlags?: number; crc?: number; zip64?: boolean | 'offset'; descriptor?: 'signed' | 'unsigned';
  descriptor64?: boolean; padding?: Buffer };

function zip64Extra(values: number[]): Buffer {
  const field = Buffer.alloc(4 + 8 * values.length);
  field.writeUInt16LE(1);
  field.writeUInt16LE(field.length - 4, 2);
  values.forEach((value, i) => field.writeBigUInt64LE(BigInt(value), 4 + 8 * i));
  return field;
}

export function fixtureZip(entries: readonly Entry[], options: { zip64?: boolean; comment?: string } = {}): Buffer {
  const local: Buffer[] = [], directory: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const bytes = typeof entry.data === 'string' ? Buffer.from(entry.data) : entry.data ?? Buffer.alloc(0);
    const compressed = entry.deflate ? deflateRawSync(bytes) : bytes;
    const data = entry.padding ? Buffer.concat([compressed, entry.padding]) : compressed;
    const name = Buffer.from(entry.name);
    const header = Buffer.alloc(30);
    const central = Buffer.alloc(46);
    let crc = -1;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    header.writeUInt32LE(0x04034b50);
    const expanded = entry.size ?? bytes.length, checksum = entry.crc ?? (~crc >>> 0);
    const zip64Sizes = entry.zip64 === true;
    header.writeUInt16LE(entry.zip64 ? 45 : 20, 4);
    header.writeUInt16LE((entry.flags ?? 0x800) | (entry.descriptor ? 8 : 0), 6);
    header.writeUInt16LE(entry.deflate ? 8 : 0, 8);
    header.writeUInt32LE(checksum, 14);
    header.writeUInt32LE(zip64Sizes ? 0xffffffff : data.length, 18);
    header.writeUInt32LE(zip64Sizes ? 0xffffffff : expanded, 22);
    header.writeUInt16LE(name.length, 26);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(0x314, 4);
    header.copy(central, 6, 4);
    if (entry.centralFlags !== undefined) central.writeUInt16LE(entry.centralFlags, 8);
    central.writeUInt32LE(((entry.mode ?? 0o100644) << 16) >>> 0, 38);
    central.writeUInt32LE(entry.zip64 ? 0xffffffff : offset, 42);
    const localExtra = zip64Sizes ? zip64Extra(entry.descriptor ? [0, 0] : [expanded, data.length]) : Buffer.alloc(0);
    const centralExtra = entry.zip64 ? zip64Extra(zip64Sizes ? [expanded, data.length, offset] : [offset]) : Buffer.alloc(0);
    header.writeUInt16LE(localExtra.length, 28);
    central.writeUInt16LE(centralExtra.length, 30);
    let descriptor = Buffer.alloc(0);
    if (entry.descriptor) {
      header.writeUInt32LE(0, 14);
      if (!zip64Sizes) header.fill(0, 18, 26);
      const start = entry.descriptor === 'signed' ? 4 : 0;
      const descriptor64 = zip64Sizes || entry.descriptor64;
      descriptor = Buffer.alloc(start + (descriptor64 ? 20 : 12));
      if (start) descriptor.writeUInt32LE(0x08074b50);
      descriptor.writeUInt32LE(checksum, start);
      if (descriptor64) {
        descriptor.writeBigUInt64LE(BigInt(data.length), start + 4);
        descriptor.writeBigUInt64LE(BigInt(expanded), start + 12);
      } else {
        descriptor.writeUInt32LE(data.length, start + 4);
        descriptor.writeUInt32LE(expanded, start + 8);
      }
    }
    local.push(header, name, localExtra, data, descriptor);
    directory.push(central, name, centralExtra);
    offset += header.length + name.length + localExtra.length + data.length + descriptor.length;
  }
  const end = Buffer.alloc(22);
  const size = directory.reduce((sum, item) => sum + item.length, 0);
  const comment = Buffer.from(options.comment ?? '');
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(options.zip64 ? 0xffff : entries.length, 8);
  end.writeUInt16LE(options.zip64 ? 0xffff : entries.length, 10);
  end.writeUInt32LE(options.zip64 ? 0xffffffff : size, 12);
  end.writeUInt32LE(options.zip64 ? 0xffffffff : offset, 16);
  end.writeUInt16LE(comment.length, 20);
  if (!options.zip64) return Buffer.concat([...local, ...directory, end, comment]);
  const zip64 = Buffer.alloc(56), locator = Buffer.alloc(20);
  zip64.writeUInt32LE(0x06064b50);
  zip64.writeBigUInt64LE(44n, 4);
  zip64.writeUInt16LE(45, 12);
  zip64.writeUInt16LE(45, 14);
  zip64.writeBigUInt64LE(BigInt(entries.length), 24);
  zip64.writeBigUInt64LE(BigInt(entries.length), 32);
  zip64.writeBigUInt64LE(BigInt(size), 40);
  zip64.writeBigUInt64LE(BigInt(offset), 48);
  locator.writeUInt32LE(0x07064b50);
  locator.writeBigUInt64LE(BigInt(offset + size), 8);
  locator.writeUInt32LE(1, 16);
  return Buffer.concat([...local, ...directory, zip64, locator, end, comment]);
}
