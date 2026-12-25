// 混音：依 soundPlan 把人聲、音效、音樂與錄影原音混成一個檔案，再調整到適合 YouTube 的響度
import { open, type FileHandle } from 'node:fs/promises';
import { baseGain, gainAt, measure, type SoundCue } from '../shared/sound.ts';
import { ffmpeg, SAFE } from './ffmpeg.ts';

const RATE = 48000, BLOCK = RATE * 5, TARGET = -14;
/** 解碼成 48 kHz 雙聲道浮點數（左右交錯） */
async function decode(file: string, c: SoundCue, signal: AbortSignal): Promise<Float32Array> {
  const cut = c.kind === 'clip' ? ['-ss', String(c.offset / 1000), '-t', String((c.ms * c.rate) / 1000)] : [];
  const r = ffmpeg(['-v', 'error', ...SAFE, ...cut, '-i', file, '-vn', '-map', '0:a:0', ...(c.rate !== 1 ? ['-af', `atempo=${c.rate}`] : []), '-ar', String(RATE), '-ac', '2', '-f', 'f32le', '-'], { signal, stdout: true }), L: Buffer[] = [];
  r.proc.stdout!.on('data', (d) => L.push(d)); await r.done;
  const b = Buffer.concat(L), out = new Float32Array(Math.floor(b.length / 8) * 2);
  new Uint8Array(out.buffer).set(b.subarray(0, out.byteLength));
  return out;
}
const wavHeader = (frames: number) => {
  const h = Buffer.alloc(44), bytes = frames * 8;
  h.write('RIFF', 0); h.writeUInt32LE(36 + bytes, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(3, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 8, 28); h.writeUInt16LE(8, 32); h.writeUInt16LE(32, 34); h.write('data', 36); h.writeUInt32LE(bytes, 40);
  return h;
};

/**
 * 混出全片的聲音並寫成 WAV；分段處理，長影片也不會佔滿記憶體。
 * 讀過的聲音用完整路徑區分：每個分鏡的人聲檔名都一樣（voice.v1.wav），只看檔名會播成別的分鏡
 */
export async function mixTo(out: string, plan: SoundCue[], totalMs: number, pathOf: (c: SoundCue) => string, signal: AbortSignal) {
  const frames = Math.round((totalMs / 1000) * RATE), key = (c: SoundCue) => (c.kind === 'clip' ? `${c.shotId}|clip` : pathOf(c)), have = new Map<string, { data: Float32Array; gain: number }>();
  const f: FileHandle = await open(out, 'w');
  try {
    await f.write(wavHeader(frames));
    for (let a = 0; a < frames; a += BLOCK) {
      signal.throwIfAborted();
      const b = Math.min(frames, a + BLOCK), buf = new Float32Array((b - a) * 2);
      for (const c of plan) {
        const s = Math.round((c.at / 1000) * RATE), e = Math.min(b, s + Math.round((c.ms / 1000) * RATE)); if (s >= b || e <= a) continue;
        let src = have.get(key(c));
        if (!src) { const data = await decode(pathOf(c), c, signal); src = { data, gain: baseGain(c.kind, measure(data.length, RATE * 2, (i) => data[i])) }; have.set(key(c), src); }
        const n = src.data.length / 2; if (!n) continue;
        // 每 5 毫秒算一次音量，中間直線變化
        for (let i = Math.max(a, s); i < e;) {
          const to = Math.min(e, i + 240), g0 = gainAt(c.points, (i / RATE) * 1000) * src.gain, g1 = gainAt(c.points, (to / RATE) * 1000) * src.gain, step = (g1 - g0) / (to - i);
          for (let g = g0; i < to; i++, g += step) { let k = i - s; if (k >= n) { if (!c.loop) break; k %= n; } buf[(i - a) * 2] += src.data[k * 2] * g; buf[(i - a) * 2 + 1] += src.data[k * 2 + 1] * g; }
          i = to;
        }
      }
      await f.write(new Uint8Array(buf.buffer));
      for (const k of have.keys()) if (!plan.some((c) => key(c) === k && ((c.at + c.ms) / 1000) * RATE > b)) have.delete(k);
    }
  } finally { await f.close(); }
  const r = ffmpeg(['-i', out, '-af', 'loudnorm=print_format=json', '-f', 'null', '-'], { signal }); await r.done;
  const i = Number(/"input_i"\s*:\s*"(-?[\d.]+|-inf)"/.exec(r.error())?.[1]);
  return Number.isFinite(i) && i > -70 ? Math.max(-20, Math.min(20, TARGET - i)) : 0;
}
/** 固定的放大量加上限幅；整部片用同一個數值，單獨輸出一章時音量也相同 */
export const loudness = (db: number) => `volume=${db.toFixed(2)}dB,alimiter=limit=0.8:attack=5:release=80:level=disabled:latency=1`;
