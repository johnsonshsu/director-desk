// 產生台灣口音人聲的頁面；由 server/breezy.ts 在無畫面的 Chrome 內開啟
import { BreezyVoice } from './breezyvoice.js';

let tts;
/** 回傳不能使用的原因；空字串表示可以使用 */
globalThis.prepare = async () => {
  const a = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!a || a.info.isFallbackAdapter) return '這台電腦的顯示卡或驅動程式不支援 WebGPU';
  if (!a.features.has('shader-f16')) return '這張顯示卡不支援需要的計算格式（shader-f16）';
  tts = await BreezyVoice.load();
  return '';
};
/** 產生一小段，回傳 32 位元浮點數的 base64；計算出錯時回傳空字串。種子相同時結果相同 */
globalThis.speak = async (text, voice, seed) => {
  let s = seed | 0;
  Math.random = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const w = await tts.synthesize(text, voice);
  return w ? new Uint8Array(w.buffer, w.byteOffset, w.byteLength).toBase64() : '';
};
