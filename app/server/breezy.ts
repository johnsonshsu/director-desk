// 本機人聲：BreezyVoice（台灣口音）。模型在另一個無畫面的 Chrome 內用顯示卡執行，不需要 Python
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { halve, type Part, partsOf, syllables } from '../shared/spoken.ts';
import type { Reading } from '../shared/types.ts';
import { toWav } from './azure.ts';
import { launch, type Page } from './browser.ts';
import { AppError } from './files.ts';

const RATE = 22050, CODE = join(import.meta.dirname, '../breezy');
/** 導演台的聲音代號對應模型內建的聲音 */
const VOICES: Record<string, string> = { Breezy_female: 'female_zh', Breezy_male: 'male_zh' };

const power = (w: Float32Array, a = 0, b = w.length) => { let s = 0; for (let i = a; i < b; i++) s += w[i] * w[i]; return Math.sqrt(s / Math.max(1, b - a)); };
/** 找出不能用的聲音：雜訊、爆音、漏字、拖太長。沒有問題回傳空字串 */
export function faultOf(w: Float32Array, text: string): string {
  if (!w.length || w.some((v) => !Number.isFinite(v))) return '雜訊';
  const rms = power(w), top = w.reduce((m, v) => Math.max(m, Math.abs(v)), 0), sec = w.length / RATE, [least, most] = syllables(text);
  if (rms < 0.001) return '沒有聲音';
  if (rms > 0.3) return '雜訊';
  if (top / rms > 16) return '爆音'; // 正常說話約 5～10 倍
  return sec < least * 0.1 ? '漏字' : sec > most * 0.6 + 1.5 ? '拖太長' : '';
}
/** 剪掉頭尾的安靜，停頓改由標點決定；頭尾各淡入淡出 5 毫秒，接起來才不會有雜音 */
export function trim(w: Float32Array): Float32Array {
  const win = Math.round(RATE / 100), n = Math.ceil(w.length / win), floor = power(w) * 0.03, loud = (i: number) => power(w, i * win, Math.min(w.length, (i + 1) * win)) > floor;
  let a = 0, b = n - 1; while (a < b && !loud(a)) a++; while (b > a && !loud(b)) b--;
  const out = w.slice(Math.max(0, a - 6) * win, Math.min(w.length, (b + 9) * win)), f = Math.min(110, out.length >> 1);
  for (let i = 0; i < f; i++) { out[i] *= i / f; out[out.length - 1 - i] *= i / f; }
  return out;
}
/** 接起來並調整到和其他人聲相近的音量，回傳 16 位元 PCM */
export function join16(L: { w: Float32Array; pause: number }[]): Buffer {
  const gap = (ms: number) => Math.round((ms / 1000) * RATE), all = new Float32Array(L.reduce((n, x) => n + x.w.length + gap(x.pause), 0));
  let at = 0; for (const x of L) { all.set(x.w, at); at += x.w.length + gap(x.pause); }
  const top = all.reduce((m, v) => Math.max(m, Math.abs(v)), 0), rms = Math.sqrt(L.reduce((s, x) => s + power(x.w) ** 2 * x.w.length, 0) / Math.max(1, L.reduce((n, x) => n + x.w.length, 0))), gain = Math.min(0.06 / (rms || 1), 0.85 / (top || 1)), pcm = Buffer.alloc(all.length * 2);
  all.forEach((v, i) => pcm.writeInt16LE(Math.round(v * gain * 32767), i * 2));
  return pcm;
}

export type Speak = (text: string, voice: string, seed: number) => Promise<Float32Array>;
/** 逐段產生；有問題就換亂數重做，仍不行就切得更短再試 */
export async function narrate(speak: Speak, parts: Part[], voice: string, seed: number, onStep: (done: number, total: number) => void = () => {}): Promise<Buffer> {
  const out: { w: Float32Array; pause: number }[] = [], queue = [...parts]; let n = 0;
  while (queue.length) {
    const p = queue.shift()!; onStep(out.length, out.length + queue.length + 1);
    let good: Float32Array | null = null, why = '';
    for (let k = 0; k < 4 && !good; k++) { const w = await speak(p.text, voice, seed * 100_003 + n++); why = faultOf(w, p.text); if (!why) good = w; }
    if (good) { out.push({ w: trim(good), pause: p.pause }); continue; }
    const half = halve(p); if (!half) throw new AppError(`「${p.text.replace(/\[:[^\]]+\]/g, '').slice(0, 20)}」試了幾次都有${why}，請再產生一次，或把這句話改寫短一點`, 502);
    queue.unshift(...half);
  }
  return join16(out);
}

export interface Breezy { speak(narration: string, readings: Reading[], speaker: string, seed: number, onStep?: (done: number, total: number) => void): Promise<Buffer>; close(): Promise<void> }
/** 載入模型，用完要關閉。只在本機提供固定的檔案，網址含隨機代碼，Chrome 也不能連到其他位置 */
export async function openBreezy(model: string, files: string[], signal: AbortSignal): Promise<Breezy> {
  const key = randomUUID(), known = new Map([...['page.js', 'breezyvoice.js'].map((f) => [f, join(CODE, f)] as const), ...files.map((f) => [`model/${f}`, join(model, ...f.split('/'))] as const)]);
  const server = createServer((req, res) => {
    const [, k, ...rest] = (req.url ?? '').split('?')[0].split('/'), name = rest.join('/'), file = known.get(name);
    if (k !== key || req.method !== 'GET' || req.headers.host !== `127.0.0.1:${(server.address() as AddressInfo | null)?.port}` || (name && !file)) { res.writeHead(404).end(); return; }
    res.setHeader('content-security-policy', "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'"); res.setHeader('x-content-type-options', 'nosniff');
    if (!file) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html><meta charset="utf-8"><script type="module" src="page.js"></script>'); return; }
    res.setHeader('content-type', /\.m?js$/.test(file) ? 'text/javascript; charset=utf-8' : file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  });
  await new Promise<void>((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
  const stop = () => { server.close(); server.closeAllConnections(); };
  const browser = await launch({ gpu: true, name: '產生人聲用的瀏覽器' }).catch((e) => { stop(); throw e; });
  const close = async () => { signal.removeEventListener('abort', cut); await browser.close(); stop(); }, cut = () => { void close(); };
  signal.addEventListener('abort', cut, { once: true });
  const late = '產生人聲太久沒有回應，已停止', explain = (e: unknown) => { signal.throwIfAborted(); throw e instanceof AppError ? e : new AppError(/out of memory|device.*lost|allocat/i.test((e as Error).message) ? '顯示卡記憶體不足或中斷，請關閉其他使用顯示卡的程式後再試' : `BreezyVoice 沒有完成：${(e as Error).message.slice(0, 200)}`, 502); };
  try {
    signal.throwIfAborted();
    const page: Page = await browser.page(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/${key}/`)), why = await page.eval<string>('prepare()', 180_000, late);
    if (why) throw new AppError(`${why}，無法使用 BreezyVoice。請到「設定 → 角色」或「設定 → 人聲來源」改用其他聲音`, 409);
    const one: Speak = async (text, voice, seed) => { const b = Buffer.from(await page.eval<string>(`speak(${JSON.stringify(text)}, ${JSON.stringify(voice)}, ${seed})`, 120_000, late), 'base64'); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
    return { close, speak: async (narration, readings, speaker, seed, onStep) => {
      const parts = partsOf(narration, readings); if (!parts.length) throw new AppError('旁白沒有可以唸的文字');
      return toWav(await narrate(one, parts, VOICES[speaker], seed, onStep).catch(explain), RATE).wav;
    } };
  } catch (e) { await close(); return explain(e); }
}
