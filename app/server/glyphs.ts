// 讀取字體檔的字元對照表（cmap），找出缺少的字，避免成片出現空白方框
import { readFile } from 'node:fs/promises';

const cache = new Map<string, (cp: number) => boolean>();

async function coverage(file: string) {
  const hit = cache.get(file);
  if (hit) return hit;
  const b = await readFile(file), v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let cmap = 0;
  for (let i = 0, n = v.getUint16(4); i < n; i++) if (b.toString('latin1', 12 + i * 16, 16 + i * 16) === 'cmap') cmap = v.getUint32(12 + i * 16 + 8);
  if (!cmap) throw new Error('字體檔沒有 cmap');
  const ranges: [number, number][] = [];
  for (let i = 0, n = v.getUint16(cmap + 2); i < n; i++) {
    const p = cmap + 4 + i * 8, platform = v.getUint16(p), t = cmap + v.getUint32(p + 4), format = v.getUint16(t);
    if (platform !== 0 && platform !== 3) continue;
    if (format === 12) for (let k = 0, g = v.getUint32(t + 12); k < g; k++) ranges.push([v.getUint32(t + 16 + k * 12), v.getUint32(t + 20 + k * 12)]);
    if (format === 4) {
      const c = v.getUint16(t + 6) / 2, end = t + 14, start = end + c * 2 + 2, delta = start + c * 2, off = delta + c * 2;
      for (let k = 0; k < c; k++) {
        const s = v.getUint16(start + k * 2), e = v.getUint16(end + k * 2), d = v.getUint16(delta + k * 2), o = v.getUint16(off + k * 2);
        if (s === 0xffff) continue;
        if (!o) { ranges.push([s, e]); continue; }
        for (let cp = s; cp <= e; cp++) { const at = off + k * 2 + o + (cp - s) * 2, g = at + 1 < b.length ? v.getUint16(at) : 0; if (g && ((g + d) & 0xffff)) ranges.push([cp, cp]); }
      }
    }
  }
  const has = (cp: number) => ranges.some(([s, e]) => cp >= s && cp <= e);
  cache.set(file, has);
  return has;
}

export async function missingChars(file: string, text: string) {
  const has = await coverage(file);
  return [...new Set(text)].filter((c) => !/\s/.test(c) && !has(c.codePointAt(0)!));
}
