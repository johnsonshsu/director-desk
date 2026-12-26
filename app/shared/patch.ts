// 用圖片的角色要眨眼與動嘴時，從「閉眼」「張嘴」等整張圖取出和原圖不同的那一塊。
// 只疊上那一塊，眨眼和說話才能同時發生，檔案也小
import type { Fit } from './types.ts';
export interface Patch { data: Uint8ClampedArray<ArrayBuffer>; /** 不同的部分佔人物的比例，0～1 */ share: number }
/** a 是原圖、b 是改過眼睛或嘴巴的圖，兩張大小相同，內容是 RGBA。邊緣漸淡，疊回去看不出接縫 */
export function patchOf(a: Uint8ClampedArray, b: Uint8ClampedArray, w: number, h: number): Patch {
  // 以小格為單位判斷，存檔造成的零星雜點就不會被當成不同
  const c = Math.max(4, Math.round(Math.max(w, h) / 150)), W = Math.ceil(w / c), H = Math.ceil(h / c), diff = new Float32Array(W * H), solid = new Float32Array(W * H), size = new Float32Array(W * H);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, g = Math.floor(y / c) * W + Math.floor(x / c), p = a[i + 3] / 255, q = b[i + 3] / 255;
    size[g]++; if (a[i + 3] > 128) solid[g]++;
    if (Math.max(Math.abs(a[i + 3] - b[i + 3]), ...[0, 1, 2].map((k) => Math.abs(a[i + k] * p - b[i + k] * q))) > 28) diff[g]++;
  }
  const near = (m: ArrayLike<number>, x: number, y: number, f: (v: number, self: boolean) => void) => { for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) if (x + u >= 0 && x + u < W && y + v >= 0 && y + v < H) f(m[(y + v) * W + x + u], !u && !v); };
  const each = (f: (x: number, y: number) => number) => Float32Array.from({ length: W * H }, (_, i) => f(i % W, Math.floor(i / W)));
  const hot = diff.map((n, i) => (n >= size[i] * 0.1 ? 1 : 0)), on = each((x, y) => { let n = 0; near(hot, x, y, (v, self) => { if (!self) n += v; }); return hot[y * W + x] && n ? 1 : 0; });
  const grow = (m: Float32Array) => each((x, y) => { let n = 0; near(m, x, y, (v) => { n = Math.max(n, v); }); return n; }), wide = grow(grow(on));
  const soft = each((x, y) => { let n = 0, k = 0; near(wide, x, y, (v) => { n += v; k++; }); return n / k; });
  const at = (x: number, y: number) => soft[Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))], data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = (x + 0.5) / c - 0.5, v = (y + 0.5) / c - 0.5, X = Math.floor(u), Y = Math.floor(v), s = u - X, t = v - Y;
    const m = (at(X, Y) * (1 - s) + at(X + 1, Y) * s) * (1 - t) + (at(X, Y + 1) * (1 - s) + at(X + 1, Y + 1) * s) * t, i = (y * w + x) * 4;
    if (m > 0) { data[i] = b[i]; data[i + 1] = b[i + 1]; data[i + 2] = b[i + 2]; data[i + 3] = b[i + 3] * m; }
  }
  const sum = (m: Float32Array) => m.reduce((n, v) => n + v, 0);
  return { data, share: sum(on) / Math.max(1, solid.filter((n, i) => n > size[i] / 2).length) };
}
/**
 * 人物在圖片裡實際佔的範圍與腳底中央，a 是縮小成 w × h 的 RGBA，full 是原圖的寬高。
 * solid 表示圖片幾乎沒有透明的地方，也就是還沒去背；整張都透明時回傳 null
 */
export function fitOf(a: Uint8ClampedArray, w: number, h: number, full: [number, number]): { fit: Fit; solid: boolean } | null {
  let l = w, t = h, r = -1, b = -1, n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (a[(y * w + x) * 4 + 3] > 40) { n++; l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y); }
  if (r < 0) return null;
  // 腳底中央：最下面一小段的重心。人物拿著指示棒或伸手時，外框的中央不是站的位置
  let sum = 0, m = 0; for (let y = Math.max(t, Math.floor(b - (b - t) * 0.06)); y <= b; y++) for (let x = l; x <= r; x++) if (a[(y * w + x) * 4 + 3] > 40) { sum += x + 0.5; m++; }
  const kx = full[0] / w, ky = full[1] / h, R = (v: number) => Math.round(v * 10) / 10;
  return { fit: [full[0], full[1], R(l * kx), R(t * ky), R((r + 1) * kx), R((b + 1) * ky), R((sum / m) * kx)], solid: n > w * h * 0.97 };
}
/** 不能使用的原因；空字串表示可以 */
export const patchProblem = (share: number): string => (!share ? '這張圖和原本的圖看不出差別，請確認選對檔案' : share > 0.3 ? '這張圖和原本的圖差太多，疊上去會看得出來。請只改眼睛或嘴巴，人物的位置、大小與其他部分要和原圖一樣' : '');
