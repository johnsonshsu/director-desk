// 讀取 WAV 聲音檔：長度，以及說話時嘴巴開合的程度
import { TALK_FPS } from '../stage/figure.js';
import { AppError } from './files.ts';

/** 找出聲音資料的位置；只接受一般的 16 位元 PCM */
function open(b: Buffer) {
  const bad = () => new AppError('聲音檔格式不正確', 415);
  if (b.length < 44 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') throw bad();
  let rate = 0, block = 0;
  for (let i = 12; i + 8 <= b.length;) {
    const id = b.toString('latin1', i, i + 4), size = b.readUInt32LE(i + 4);
    if (id === 'fmt ') { if (size < 16 || i + 24 > b.length || b.readUInt16LE(i + 8) !== 1 || b.readUInt16LE(i + 22) !== 16) throw bad(); rate = b.readUInt32LE(i + 12); block = b.readUInt16LE(i + 20); }
    if (id === 'data') { if (!rate || !block) throw bad(); return { rate, block, from: i + 8, size: Math.min(size, b.length - i - 8) }; }
    i += 8 + size + (size % 2);
  }
  throw bad();
}
/** 長度（毫秒） */
export const wavMs = (b: Buffer): number => { const { rate, block, size } = open(b); return Math.round((size / block / rate) * 1000); };

/** 依音量算出嘴巴開合：每 1/15 秒一個數字，0 是閉著、3 是張到最大。和音檔的錄音大小無關 */
export function talkOf(b: Buffer): string {
  const { rate, block, from, size } = open(b), count = Math.floor(size / block), step = rate / TALK_FPS, V: number[] = [];
  for (let k = 0; k * step < count; k++) {
    const a = Math.floor(k * step), z = Math.min(count, Math.floor((k + 1) * step)); let sum = 0;
    for (let i = a; i < z; i++) sum += b.readInt16LE(from + i * block) ** 2;
    V.push(Math.sqrt(sum / Math.max(1, z - a)));
  }
  const top = [...V].sort((x, y) => x - y)[Math.floor(V.length * 0.95)] ?? 0;
  // 幾乎沒有聲音的檔案不動嘴
  return top < 60 ? '0'.repeat(V.length) : V.map((v) => { const r = v / top; return r < 0.1 ? 0 : r < 0.36 ? 1 : r < 0.68 ? 2 : 3; }).join('');
}
