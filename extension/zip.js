// Reads and writes zip files (EPUB, CBZ) without any library.
globalThis.openZip = async (buffer) => {
  const MAX = 100 * 1024 * 1024; // one unpacked file
  const bytes = new Uint8Array(buffer), view = new DataView(buffer), utf8 = new TextDecoder();
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('BAD_ZIP');
  const entries = new Map();
  for (let i = 0, p = view.getUint32(end + 16, true), n = view.getUint16(end + 10, true); i < n; i++) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== 0x02014b50) throw new Error('BAD_ZIP');
    const len = view.getUint16(p + 28, true);
    entries.set(utf8.decode(bytes.subarray(p + 46, p + 46 + len)), { locked: !!(view.getUint16(p + 8, true) & 1), method: view.getUint16(p + 10, true), size: view.getUint32(p + 20, true), at: view.getUint32(p + 42, true) });
    p += 46 + len + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
  }
  async function read(name) {
    const e = entries.get(name);
    if (!e) return null;
    const start = e.at + 30 + view.getUint16(e.at + 26, true) + view.getUint16(e.at + 28, true);
    const raw = bytes.subarray(start, start + e.size);
    if (e.locked) throw new Error('LOCKED_ZIP');
    if (e.method === 0) return raw;
    if (e.method !== 8) throw new Error('BAD_ZIP');
    const parts = []; let total = 0;
    const reader = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    for (let r = await reader.read(); !r.done; r = await reader.read()) {
      total += r.value.length;
      if (total > MAX) { reader.cancel(); throw new Error('BAD_ZIP'); }
      parts.push(r.value);
    }
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  }
  return { entries, read };
};

// files: [[name, Uint8Array]]. Stored as they are: pictures do not get smaller anyway.
globalThis.makeZip = (files) => {
  const table = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
  const crc = (b) => { let c = ~0; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
  const out = [], dir = []; let at = 0;
  for (const [name, data] of files) {
    const n = new TextEncoder().encode(name), sum = crc(data);
    const head = (size, sig, skip) => { // both headers hold the same fields, the directory has two more bytes first
      const v = new DataView(new ArrayBuffer(size)); v.setUint32(0, sig, true);
      [[4, 20], [6, 0x800], [8, 0], [10, 0], [12, 0x21]].forEach(([o, x]) => v.setUint16(o + skip, x, true));
      if (skip) v.setUint16(4, 20, true);
      v.setUint32(14 + skip, sum, true); v.setUint32(18 + skip, data.length, true); v.setUint32(22 + skip, data.length, true); v.setUint16(26 + skip, n.length, true);
      return v;
    };
    const c = head(46, 0x02014b50, 2); c.setUint32(42, at, true);
    out.push(head(30, 0x04034b50, 0), n, data); dir.push(c, n);
    at += 30 + n.length + data.length;
  }
  const size = dir.reduce((s, x) => s + x.byteLength, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, at, true);
  return new Blob([...out, ...dir, e], { type: 'application/zip' });
};
