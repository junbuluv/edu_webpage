// Reads the files in a zip archive, enough for the Ken French Data Library's
// downloads (one CSV each, stored or deflated). Uses the central directory,
// so it does not depend on sizes in the local headers. Pure apart from
// node:zlib, and alias-free so `node --test` can run it.
import { inflateRawSync } from 'node:zlib';

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

export function readZip(buf: Uint8Array): ZipEntry[] {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  const text = (at: number, len: number) =>
    new TextDecoder().decode(buf.subarray(at, at + len));

  // The end-of-central-directory record is in the last 64 KiB + 22 bytes.
  let eocd = -1;
  for (let at = buf.length - 22; at >= Math.max(0, buf.length - 65_557); at--) {
    if (u32(at) === 0x06054b50) {
      eocd = at;
      break;
    }
  }
  if (eocd < 0) throw new Error('zip: no end of central directory');

  const entries: ZipEntry[] = [];
  let at = u32(eocd + 16);
  for (let i = 0; i < u16(eocd + 10); i += 1) {
    if (u32(at) !== 0x02014b50) throw new Error('zip: bad central header');
    const method = u16(at + 10);
    const size = u32(at + 20);
    const nameLen = u16(at + 28);
    const local = u32(at + 42);
    const name = text(at + 46, nameLen);
    at += 46 + nameLen + u16(at + 30) + u16(at + 32);

    if (u32(local) !== 0x04034b50) throw new Error('zip: bad local header');
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    const raw = buf.subarray(start, start + size);
    if (method === 0) entries.push({ name, data: raw });
    else if (method === 8) entries.push({ name, data: inflateRawSync(raw) });
    else throw new Error(`zip: unsupported method ${method}`);
  }
  return entries;
}
