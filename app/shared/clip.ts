// 螢幕錄影與圖片的剪輯：範圍、速度、放大與標示。預覽與成片用同一份計算，畫面才會一致
import type { Clip, ClipMark, ClipZoom, Palette, Shot } from './types.ts';

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = (t: number) => { t = clamp(t); return t * t * (3 - 2 * t); };
export const VIDEO_EXT = /\.(mp4|mov|webm|mkv|m4v)$/i, IMAGE_EXT = /\.(png|jpe?g|webp)$/i;
/** 放大與標示的時間（at、to）以「剪輯時間」計算：從錄影起點開始、依原速前進，停格時繼續往後數 */
export const ZOOM_MS = 500, FADE_MS = 200;
/** 微調速度最多 ±10%，其餘的差距停在最後一格或截斷 */
export const speedOf = (c: Clip, dur: number) => (c.kind === 'image' || c.fit === 'hold' ? 1 : clamp((c.end - c.start) / Math.max(1, dur), 0.9, 1.1));
/** 分鏡第 t 毫秒對應到錄影的哪個時間 */
export const sourceAt = (c: Clip, dur: number, t: number) => (c.kind === 'image' ? 0 : Math.min(c.start + t * speedOf(c, dur), c.end));
/** 分鏡比錄影長時停格多久；是負數時，表示錄影後面有多少沒有用到 */
export const holdMs = (c: Clip, dur: number) => (c.kind === 'image' ? 0 : dur - (c.end - c.start) / speedOf(c, dur));

export interface Cam { x: number; y: number; w: number }
/** 包住圈選範圍的最小 16:9 畫面，不超出邊界 */
export function camOf(r: Pick<ClipZoom, 'x' | 'y' | 'w' | 'h'>): Cam {
  const w = clamp(Math.max(r.w, r.h), 0.15, 1);
  return { w, x: clamp(r.x + r.w / 2 - w / 2, 0, 1 - w), y: clamp(r.y + r.h / 2 - w / 2, 0, 1 - w) };
}
export function camAt(c: Clip, ct: number, dur: number): Cam {
  for (const z of c.zooms) {
    const to = z.to ?? Infinity; if (ct < z.at || ct >= to) continue;
    // 時間太短時，推近與拉遠各佔一半
    const len = Math.min(ZOOM_MS, (Math.min(to, dur * speedOf(c, dur)) - z.at) / (z.to === null ? 1 : 2)), k = Math.min(ease((ct - z.at) / Math.max(1, len)), z.to === null ? 1 : ease((to - ct) / Math.max(1, len))), t = camOf(z);
    return { x: t.x * k, y: t.y * k, w: 1 + (t.w - 1) * k };
  }
  return { x: 0, y: 0, w: 1 };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`), n = (v: number) => String(Math.round(v * 100) / 100);
const width = (s: string) => [...s].reduce((w, c) => w + (c.charCodeAt(0) > 0x2e7f ? 1 : 0.6), 0);
/** 標示文字的字級：放得進框裡，最大 90 */
export const markSize = (m: Pick<ClipMark, 'w' | 'h' | 'text'>) => Math.min(90, m.h * 1080 * 0.62, (m.w * 1920 * 0.92) / Math.max(1, width(m.text)));
function markSvg(m: ClipMark, ct: number, P: Palette, font: string) {
  const to = m.to ?? Infinity; if (ct < m.at || ct >= to) return '';
  const x = m.x * 1920, y = m.y * 1080, w = m.w * 1920, h = m.h * 1080, box = `x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}"`;
  // 遮蓋是為了不露出個資，因此沒有淡入淡出
  if (m.kind === 'cover') return `<rect ${box} fill="${esc(P.ink)}"/>`;
  const o = n(Math.min(1, (ct - m.at + 1) / FADE_MS, (to - ct) / FADE_MS));
  if (m.kind === 'box') return `<g opacity="${o}" fill="none"><rect ${box} rx="10" stroke="#fff" stroke-width="14"/><rect ${box} rx="10" stroke="${esc(P.bad)}" stroke-width="8"/></g>`;
  const size = markSize(m);
  return `<g opacity="${o}"><rect ${box} rx="10" fill="${esc(P.ink)}"/><text x="${n(x + w / 2)}" y="${n(y + h / 2 + size * 0.36)}" font-size="${n(size)}" font-weight="700" text-anchor="middle" fill="#fff" font-family="'${esc(font)}','Noto Sans TC','Microsoft JhengHei',sans-serif">${esc(m.text)}</text></g>`;
}
/** 分鏡第 t 毫秒的鏡頭位置與標示（1920x1080 的 SVG 內容） */
export function lookAt(c: Clip, dur: number, t: number, P: Palette, font: string): Cam & { svg: string } {
  const ct = t * speedOf(c, dur);
  // 遮蓋畫在最上層，不會被其他標示蓋掉
  return { ...camAt(c, ct, dur), svg: [...c.marks].sort((a, b) => Number(a.kind === 'cover') - Number(b.kind === 'cover')).map((m) => markSvg(m, ct, P, font)).join('') };
}
export const camCss = (c: Cam) => `scale(${1 / c.w}) translate(${-c.x * 100}%, ${-c.y * 100}%)`;

/** 輸出時每個原始畫素要放大幾倍；明顯大於 1 就會模糊 */
export const enlarge = (c: Clip, width: number) => Math.min(width / c.width, (width * 9) / 16 / c.height) / Math.min(1, ...c.zooms.map((z) => camOf(z).w));

/** 檢查並整理剪輯設定；檔案資訊（長寬、長度）由後端讀取，不採用傳入的值 */
export function cleanClip(raw: Clip, info: Pick<Clip, 'kind' | 'width' | 'height' | 'srcMs' | 'sound'>): Clip {
  const bad = (m: string): never => { throw new Error(m); }, num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : bad('剪輯設定的格式不正確')), ms = (v: unknown) => Math.round(clamp(num(v), 0, 3.6e6));
  const video = info.kind === 'video', start = video ? ms(raw.start) : 0, end = video ? Math.min(ms(raw.end), info.srcMs) : 0;
  if (video && end - start < 200) bad('錄影的使用範圍至少要 0.2 秒，終點要在起點之後');
  const area = <T extends { at: number; to: number | null; x: number; y: number; w: number; h: number }>(r: T, what: string) => {
    const x = clamp(num(r.x)), y = clamp(num(r.y)), at = ms(r.at), to = r.to === null ? null : ms(r.to), w = clamp(num(r.w), 0, 1 - x), h = clamp(num(r.h), 0, 1 - y), f = (v: number) => Math.round(v * 1e4) / 1e4;
    if (w < 0.005 || h < 0.005) bad(`${what}的範圍太小`);
    if (to !== null && to - at < 100) bad(`${what}的結束時間要晚於開始時間`);
    return { at, to, x: f(x), y: f(y), w: f(w), h: f(h) };
  };
  if (!Array.isArray(raw.zooms) || !Array.isArray(raw.marks) || raw.zooms.length > 20 || raw.marks.length > 40) bad('放大最多 20 段、標示最多 40 個');
  const zooms = raw.zooms.map((z, i) => area(z, `第 ${i + 1} 段放大`)).sort((a, b) => a.at - b.at);
  zooms.forEach((z, i) => { const p = zooms[i - 1]; if (p && (p.to === null || p.to > z.at)) bad(`放大的時間重疊：第 ${i} 段要在第 ${i + 1} 段開始前結束`); });
  const marks = raw.marks.map((m, i): ClipMark => {
    if (!['box', 'text', 'cover'].includes(m.kind)) bad('標示的種類不正確');
    const text = m.kind === 'text' ? String(m.text ?? '').trim() : ''; if (m.kind === 'text' && (!text || text.length > 40)) bad(`第 ${i + 1} 個標示的文字要在 1～40 字之間`);
    return { kind: m.kind, text, ...area(m, `第 ${i + 1} 個標示`) };
  });
  return { kind: info.kind, width: info.width, height: info.height, srcMs: info.srcMs, sound: info.sound, file: String(raw.file), start, end, fit: raw.fit === 'speed' ? 'speed' : 'hold', keepSound: video && info.sound && raw.keepSound === true, zooms, marks };
}
/** 分鏡的錄影或圖片能不能用；空字串表示可以 */
export function clipProblem(s: Shot): string {
  const c = s.media.clip, video = s.visualType === 'screen_recording';
  if (s.visualType === 'animation') return '';
  return !c ? `還沒有選擇${video ? '螢幕錄影' : '圖片'}` : (c.kind === 'video') !== video ? `選到的檔案不是${video ? '錄影' : '圖片'}` : '';
}
