// 版面：標題、列表、表格、圖表與步驟由這裡直接排版，不需要 AI 寫程式。
// 分鏡頁的預覽、規則檢查與動畫沙箱共用這一份，看到的就是成片的樣子。畫面只由傳入的時間決定
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const ease = (t) => { t = clamp(t); return 1 - (1 - t) ** 3; };
export const easeInOut = (t) => { t = clamp(t); return t * t * (3 - 2 * t); };
export const seg = (ms, start, end, fn = easeInOut) => fn(clamp((ms - start) / Math.max(1, end - start)));
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const textWidth = (s, size) => [...String(s)].reduce((w, c) => w + (c.charCodeAt(0) > 0x2e7f ? 1 : 0.58), 0) * size;
const f = (n) => Number(n).toFixed(1);
export const textOf = (fonts) => (s, x, y, { size = 48, weight = 700, fill = '#1b2530', anchor = 'start', font = 'title', opacity = 1 } = {}) => `<text x="${f(x)}" y="${f(y)}" font-family="'${esc(fonts[font] ?? fonts.title)}','Noto Sans TC','Microsoft JhengHei',sans-serif" font-size="${f(size)}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}" opacity="${f(clamp(opacity) * 100) / 100}">${esc(s)}</text>`;

/* ---------- 畫面文字的格式：一行一項，用 | 分欄 ---------- */
export const cells = (line) => String(line).split(/[|｜]/).map((c) => c.trim());
/** 一項拆成重點與補充：「重點 | 補充」或「重點：補充」 */
export function itemOf(line) {
  const [a, ...rest] = cells(line); if (rest.length) return [a, rest.filter(Boolean).join('　')];
  const m = /^([^：]{1,16})：(.+)$/.exec(a); return m ? [m[1], m[2].trim()] : [a, ''];
}
const half = (s) => String(s).replace(/[０-９．，％－−]/g, (c) => (c === '−' || c === '－' ? '-' : c === '，' ? ',' : String.fromCharCode(c.charCodeAt(0) - 0xfee0)));
/** 讀出儲存格的數值與單位；不是單一數值時回傳 null */
export function numberOf(cell) {
  const m = /^([^\d+-]*)([+-]?\d[\d,]*(?:\.\d+)?)\s*([萬億]?)(.*)$/.exec(half(cell).trim()); if (!m || /\d/.test(m[4])) return null;
  return { v: Number(m[2].replaceAll(',', '')) * (m[3] === '萬' ? 1e4 : m[3] === '億' ? 1e8 : 1), unit: m[4].trim() };
}
/** 第一行的數值欄都不是數字時，視為欄名 */
export function chartOf(lines) {
  const rows = lines.map(cells), head = rows.length > 1 && rows[0].length > 1 && rows[0].slice(1).every((c) => !numberOf(c)) ? rows.shift() : null, k = Math.max(1, ...rows.map((r) => r.length - 1));
  return { names: head ? Array.from({ length: k }, (_, i) => head[i + 1] ?? '') : Array(k).fill(''), rows: rows.map((r) => ({ label: r[0], text: r.slice(1), nums: Array.from({ length: k }, (_, i) => numberOf(r[i + 1] ?? '')) })) };
}
/** 會逐一出現的項目；用來對應旁白的時間 */
export function beatsOf({ layout, lines }) {
  if (layout === 'table') return lines.slice(1).map((l) => cells(l)[0]);
  if (layout === 'chart') return chartOf(lines).rows.map((r) => r.label);
  if (layout === 'title') return lines.slice(1);
  return lines.map((l) => itemOf(l)[0]);
}

/* ---------- 文字換行與字級 ---------- */
/** 中文逐字換行，英文與數字不從中間切開；標點不放在行首 */
export function wrap(s, size, w) {
  const out = ['']; let n = 0;
  for (const t of String(s).match(/[A-Za-z0-9][\w.,%+\-/°]*|\s+|./gu) ?? []) {
    const x = textWidth(t, size);
    if (n && n + x > w && !/^[，。、：；！？）」』%\s]/.test(t)) { out.push(t); n = x; } else { out[out.length - 1] += t; n += x; }
  }
  return out.map((l) => l.trim());
}
/** 全部文字用同一個字級，選放得下的最大字 */
export function fit(list, w, h, max, min) {
  for (let size = Math.max(min, Math.round(max)); ; size -= 2) {
    const all = list.map((s) => wrap(s, size, w * 0.96)), ok = all.every((L) => L.length * size * 1.3 <= h + 1 && L.every((l) => textWidth(l, size) <= w));
    if (ok || size - 2 < min) return { size, all, ok };
  }
}

/* ---------- 版面 ---------- */
const LEFT = 90, RIGHT = 1830, TOP = 80, BOTTOM = 930;
/** 「文字加動畫」中 AI 動畫的位置；AI 的畫布就是這個大小 */
export const MOVIE = { x: 800, y: 110, w: 1040, h: 820 };
/** 「圖片加說明」中圖片的位置，16:9 */
export const PHOTO = { x: 90, y: 250, w: 1120, h: 630 };
/** 全身人物腳底的位置；再往下是字幕 */
const STAND = 950;
/** 角色站的位置。full 標明哪幾個是全身人物：放大並站在字幕上方，佔用的寬度和半身相同，版面的文字不必讓位 */
export const castSpots = (n, full = []) => (n > 1 ? [{ x: 1680, y: 1080 - 122 * 2.2, s: 2.2 }, { x: 1360, y: 1080 - 122 * 2.2, s: 2.2 }] : n ? [{ x: 1660, y: 1080 - 122 * 2.6, s: 2.6 }] : []).map((q, i) => (full[i] ? { x: q.x + (n > 1 ? 10 - i * 5 : 5), y: STAND - 122 * (n > 1 ? 3.4 : 4.2), s: n > 1 ? 3.4 : 4.2, w: n > 1 ? 91 : 107 } : q));
/** 純動畫有全身人物時，AI 的畫布縮小放在左側，人物由導演台站在右側，兩邊才不會互相蓋住；n 是全身人物的數量 */
export const beside = (n) => { const w = n > 1 ? 1130 : 1360, k = w / 1920; return { x: 60, y: Math.round(485 - 485 * k), w, h: Math.round(1080 * k) }; };
const lum = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
/** 圖表的顏色和底色太接近時逐步加深（深色底則提亮），線條與長條才看得清楚 */
const plain = (c, paper) => { const bg = lum(paper), to = bg > 0.18 ? '#000000' : '#ffffff'; let x = c; for (let t = 0.05; t < 0.9; t += 0.05) { const a = lum(x); if ((Math.max(a, bg) + 0.05) / (Math.min(a, bg) + 0.05) >= 3) break; x = mix(c, to, t); } return x; };
const mix = (a, b, t) => `#${[1, 3, 5].map((i) => Math.round(lerp(parseInt(a.slice(i, i + 2), 16), parseInt(b.slice(i, i + 2), 16), t)).toString(16).padStart(2, '0')).join('')}`;
const short = (v) => { const a = Math.abs(v), g = (x) => String(Math.round(x * 100) / 100); return a >= 1e8 ? `${g(v / 1e8)}億` : a >= 1e4 ? `${g(v / 1e4)}萬` : g(v); };

/**
 * 畫出一個版面。page 是 { layout, chart, title, lines, at, cast }，at 是每一項出現的時間；
 * env 是 { palette, fonts, person, warn }，放不下或資料不夠時呼叫 warn
 */
export function drawPage(page, ms, env) {
  const { layout, lines, at = [], cast = [] } = page, P = env.palette, text = textOf(env.fonts), warn = env.warn ?? (() => {}), title = page.title.trim();
  const spots = layout === 'image' || layout === 'text_animation' ? [] : castSpots(cast.length, cast.map((c) => c.full)), right = spots.length > 1 ? 1170 : spots.length ? 1440 : RIGHT, wide = right - LEFT;
  const k = (i) => seg(ms, at[i] ?? 0, (at[i] ?? 0) + 450, ease), lay = (L, x, y, size, o) => L.map((l, i) => text(l, x, y + size * (0.92 + i * 1.3), { size, fill: P.ink, ...o })).join('');
  const big = (list, w, h, max, min, what) => { const r = fit(list, w, h, max, min); if (!r.ok) warn(`${what}太長，放不進畫面`); return r; };
  let out = `<rect width="1920" height="1080" fill="${P.paper}"/>`, top = TOP;
  const heading = (w, max = 76, h = 190) => { if (!title) return; const r = big([title], w, h, max, 40, '主題'); out += lay(r.all[0], LEFT, TOP, r.size); top = TOP + r.all[0].length * r.size * 1.3 + 44; };
  /** 列表：重點在上、補充在下 */
  const list = (x, y0, w, y1, max, tall = 200) => {
    if (!lines.length) return;
    const I = lines.map(itemOf), notes = I.some((i) => i[1]), row = Math.min(tall, (y1 - y0) / I.length), pad = max * 0.9, a = big(I.map((i) => i[0]), w - pad, row * (notes ? 0.5 : 0.88), max, 32, '項目'), b = notes && big(I.map((i) => i[1]), w - pad, row * 0.42, max * 0.68, 28, '補充說明'), start = y0 + Math.max(0, (y1 - y0 - row * I.length) * 0.35);
    I.forEach(([, note], i) => {
      const o = k(i), A = a.all[i], high = A.length * a.size * 1.3 + (b && note ? b.all[i].length * b.size * 1.3 : 0), y = start + row * i + (row - high) / 2, q = a.size * 0.36;
      if (o > 0) out += `<g transform="translate(${f((1 - o) * -28)} 0)" opacity="${f(o * 100) / 100}"><rect x="${f(x)}" y="${f(y + a.size * 0.65 - q / 2)}" width="${f(q)}" height="${f(q)}" fill="${P.main}"/>${lay(A, x + pad, y, a.size)}${b && note ? lay(b.all[i], x + pad, y + A.length * a.size * 1.3, b.size, { weight: 400, font: 'body' }) : ''}</g>`;
    });
  };

  if (layout === 'title') {
    const main = lines[0] ?? title, subs = lines.slice(1), num = /^[約近逾]?\s*[\d０-９][\d.,]*\s*\S{0,4}$/.test(main), x = 150, w = right - x;
    if (!main) warn('還沒有要顯示的文字');
    const a = big([main], w, subs.length ? 430 : 620, num ? 380 : 170, 64, '重點文字'), b = subs.length ? big(subs, w, 270 / subs.length, 62, 34, '補充文字') : null, rows = b ? b.all.reduce((n, L) => n + L.length, 0) * b.size * 1.3 + 30 : 0;
    let y = 500 - (a.all[0].length * a.size * 1.3 + rows) / 2;
    if (!num) a.all[0].forEach((l, i) => { out += `<rect x="${x - 14}" y="${f(y + a.size * (0.68 + i * 1.3))}" width="${f((Math.min(w, textWidth(l, a.size)) + 28) * seg(ms, 150 + i * 250, 800 + i * 250))}" height="${f(a.size * 0.34)}" fill="${P.light}"/>`; });
    out += lay(a.all[0], x, y, a.size, num ? { font: 'number', fill: P.deep } : {}); y += a.all[0].length * a.size * 1.3 + 30;
    b?.all.forEach((L, i) => { const o = k(i); if (o > 0) out += `<g transform="translate(0 ${f((1 - o) * 20)})">${lay(L, x, y, b.size, { weight: 500, font: 'body', opacity: o })}</g>`; y += L.length * b.size * 1.3; });
  }
  if (layout === 'list') { heading(wide); if (!lines.length) warn('還沒有列表項目'); if (lines.length > 8) warn('列表最多 8 項'); list(LEFT, top, wide, BOTTOM, 64); }
  if (layout === 'text_animation') { heading(640, 68, 280); if (lines.length > 6) warn('文字最多 6 項'); list(LEFT, top, 650, BOTTOM, 50); }
  if (layout === 'image') { heading(RIGHT - LEFT, 68, 150); if (lines.length > 6) warn('說明最多 6 項'); list(PHOTO.x + PHOTO.w + 50, PHOTO.y, RIGHT - PHOTO.x - PHOTO.w - 50, PHOTO.y + PHOTO.h, 60, 300); }

  if (layout === 'steps') {
    heading(wide); const I = lines.map(itemOf), n = I.length;
    if (n < 2) warn('步驟流程至少要 2 個步驟'); if (n > 8) warn('步驟最多 8 個');
    if (n) {
      const cols = n <= 5 ? n : Math.ceil(n / 2), rows = Math.ceil(n / cols), cw = wide / cols, rh = (BOTTOM - top) / rows, r = rows > 1 ? 40 : 56, gap = rows > 1 ? 24 : 40, room = rh - r * 2 - gap - 20, notes = I.some((i) => i[1]);
      const a = big(I.map((i) => i[0]), cw - 44, room * (notes ? 0.5 : 1), rows > 1 ? 44 : 54, 30, '步驟'), b = notes && big(I.map((i) => i[1]), cw - 44, room * 0.5, 38, 26, '步驟的補充'), tall = Math.max(...I.map(([, note], i) => a.all[i].length * a.size * 1.3 + (b && note ? b.all[i].length * b.size * 1.3 + 8 : 0))), drop = Math.max(0, (rh - r * 2 - gap - tall) * 0.38);
      I.forEach(([, note], i) => {
        const o = k(i), c = i % cols, x = LEFT + cw * (c + 0.5), y = top + rh * Math.floor(i / cols) + drop + r;
        if (c) { const p = seg(ms, (at[i] ?? 0) - 350, at[i] ?? 0), x0 = x - cw + r + 14, x1 = x - r - 14; if (p > 0) out += `<path d="M${f(x0)} ${f(y)}H${f(lerp(x0, x1, p))}" stroke="${P.main}" stroke-width="8" stroke-linecap="round"/>`; }
        if (o > 0) out += `<g opacity="${f(o * 100) / 100}"><circle cx="${f(x)}" cy="${f(y)}" r="${f(r * (0.7 + 0.3 * o))}" fill="${P.deep}"/>${text(i + 1, x, y + r * 0.36, { size: r, fill: '#ffffff', anchor: 'middle', font: 'number' })}${lay(a.all[i], x, y + r + gap, a.size, { anchor: 'middle' })}${b && note ? lay(b.all[i], x, y + r + gap + a.all[i].length * a.size * 1.3 + 8, b.size, { anchor: 'middle', weight: 400, font: 'body' }) : ''}</g>`;
      });
    }
  }

  if (layout === 'table') {
    heading(wide); const R = lines.map(cells), n = Math.max(0, ...R.map((r) => r.length));
    if (R.length < 2 || n < 2) warn('表格至少要有欄名與一列內容，每列用 | 分欄'); else {
      if (R.length > 9) warn('表格最多 8 列'); if (n > 6) warn('表格最多 6 欄');
      const T = R.map((r) => Array.from({ length: n }, (_, i) => r[i] ?? '')), rh = Math.min(120, (BOTTOM - top) / T.length), need = (s) => T[0].map((_, c) => Math.max(...T.map((r) => textWidth(r[c], s))) + 60); let size = Math.min(54, Math.floor(rh * 0.5)), W = need(size);
      while (W.reduce((a, b) => a + b, 0) > wide && size > 26) W = need(size -= 2);
      const sum = W.reduce((a, b) => a + b, 0); if (sum > wide || rh < 40) warn('表格內容太多，放不進畫面');
      const extra = Math.max(0, Math.min(wide - sum, sum * 1.4)) / n, X = []; let x = LEFT; for (const w of W) { X.push([x, w + extra]); x += w + extra; }
      // 第一欄是項目名稱，一律靠左
      const num = T[0].map((_, c) => c > 0 && T.slice(1).every((r) => !r[c] || numberOf(r[c])) && T.slice(1).some((r) => r[c])), y0 = top + Math.max(0, (BOTTOM - top - rh * T.length) * 0.3), end = x;
      const row = (r, i, o) => r.map((c, j) => text(c, num[j] ? X[j][0] + X[j][1] - 30 : X[j][0] + 30, y0 + rh * i + rh / 2 + size * 0.36, { size, anchor: num[j] ? 'end' : 'start', weight: !i || !j ? 700 : 500, font: num[j] && i ? 'number' : 'body', fill: i ? P.ink : '#ffffff', opacity: o })).join('');
      out += `<rect x="${LEFT}" y="${f(y0)}" width="${f(end - LEFT)}" height="${f(rh)}" fill="${P.deep}"/>${row(T[0], 0, 1)}`;
      T.slice(1).forEach((r, i) => { const o = k(i), y = y0 + rh * (i + 1); if (o > 0) out += `${i % 2 ? '' : `<rect x="${LEFT}" y="${f(y)}" width="${f(end - LEFT)}" height="${f(rh)}" fill="${P.light}" opacity="${f(o * 45) / 100}"/>`}${row(r, i + 1, o)}<path d="M${LEFT} ${f(y + rh)}H${f(end)}" stroke="${P.ink}" stroke-width="2" opacity="${f(o * 20) / 100}"/>`; });
    }
  }

  if (layout === 'chart') {
    heading(wide); const C = chartOf(lines), R = C.rows, kind = page.chart || 'bar', S = C.names.length, bad = R.find((r) => !r.label || r.nums.some((x) => !x)), all = R.flatMap((r) => r.nums.flatMap((x) => (x ? [x.v] : []))), units = new Set(R.flatMap((r) => r.nums.flatMap((x) => (x?.unit ? [x.unit] : []))));
    const why = R.length < 2 ? '圖表至少要有兩筆「名稱 | 數值」，請在說明補上數字' : bad ? `「${bad.label || '（沒有名稱）'}」沒有可以畫成圖表的數值，格式是「名稱 | 數值」` : units.size > 1 ? `數值的單位不一致：${[...units].join('、')}` : S > (kind === 'pie' ? 1 : 3) ? (kind === 'pie' ? '圓餅圖只能有一組數值' : '圖表最多 3 組數值') : S > 1 && C.names.some((x) => !x) ? '有多組數值時，第一行要寫欄名' : R.length > { bar: 8, line: 12, pie: 6 }[kind] ? `${{ bar: '長條圖最多 8', line: '折線圖最多 12', pie: '圓餅圖最多 6' }[kind]} 筆` : kind !== 'line' && all.some((v) => v < 0) ? '有負數時請改用折線圖' : !all.some((v) => v) ? '數值全部是 0，無法畫成圖表' : kind === 'pie' && units.has('%') && all.reduce((a, b) => a + b, 0) > 100.5 ? '百分比加起來超過 100%，不適合圓餅圖' : '';
    if (why) warn(why); else {
      const color = [P.main, P.deep, P.accent].map((c) => plain(c, P.paper)), dot = (x, y, c) => `<rect x="${f(x)}" y="${f(y - 24)}" width="26" height="26" rx="5" fill="${c}"/>`;
      if (S > 1) { let x = LEFT; C.names.forEach((t, i) => { out += dot(x, top + 28, color[i]) + text(t, x + 40, top + 28, { size: 34, fill: P.ink, font: 'body', weight: 500 }); x += textWidth(t, 34) + 100; }); if (x > right) warn('欄名太長，放不進畫面'); top += 70; }
      if (kind === 'bar') {
        const band = Math.min(S > 1 ? 210 : 140, (BOTTOM - top) / R.length), h = Math.min(72, (band * 0.68) / S), a = big(R.map((r) => r.label), Math.min(wide * 0.32, Math.max(...R.map((r) => textWidth(r.label, 44))) + 10), band * 0.9, 44, 26, '圖表的名稱'), vs = Math.min(42, h * 0.8), x0 = LEFT + Math.max(...a.all.flat().map((l) => textWidth(l, a.size))) + 34, room = right - x0 - Math.max(...R.flatMap((r) => r.text.map((t) => textWidth(t, vs)))) - 30, max = Math.max(...all), y0 = top + Math.max(0, (BOTTOM - top - band * R.length) * 0.35);
        if (room < 300) warn('名稱或數值太長，長條沒有空間');
        R.forEach((r, i) => {
          const o = k(i), g = seg(ms, at[i] ?? 0, (at[i] ?? 0) + 800), y = y0 + band * i, L = a.all[i]; if (o <= 0) return;
          out += `<g opacity="${f(o * 100) / 100}">${lay(L, x0 - 24, y + band / 2 - (L.length * a.size * 1.3) / 2, a.size, { anchor: 'end', font: 'body', weight: 500 })}</g>`;
          r.nums.forEach((x, j) => { const w = Math.max(3, (room * x.v * g) / max), t = y + band / 2 - (h * S + 4 * (S - 1)) / 2 + j * (h + 4), c = Math.min(8, w / 2); out += `<path d="M${f(x0)} ${f(t)}H${f(x0 + w - c)}a${f(c)} ${f(c)} 0 0 1 ${f(c)} ${f(c)}V${f(t + h - c)}a${f(c)} ${f(c)} 0 0 1 ${f(-c)} ${f(c)}H${f(x0)}Z" fill="${color[j]}"/>${text(r.text[j], x0 + w + 16, t + h / 2 + vs * 0.36, { size: vs, fill: P.ink, font: 'number', opacity: o })}`; });
        });
        out += `<path d="M${f(x0)} ${f(y0)}V${f(y0 + band * R.length)}" stroke="${P.ink}" stroke-width="3" opacity="0.5"/>`;
      }
      if (kind === 'line') {
        const hi = Math.max(...all), lo = Math.min(...all), from = lo >= 0 && lo < hi * 0.6 ? 0 : lo - (hi - lo || Math.abs(hi)) * 0.15, raw = (hi - from) / 4 || 1, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].find((m) => m * mag >= raw) * mag, y1 = Math.floor(from / step) * step, ticks = Array.from({ length: Math.ceil((hi - y1) / step - 1e-9) + 1 }, (_, i) => y1 + step * i), unit = [...units][0];
        const tw = Math.max(...ticks.map((t) => textWidth(short(t), 32))), x0 = LEFT + tw + 40, x2 = right - 70, yb = BOTTOM - 70, yt = top + 70, X = (i) => x0 + 50 + ((x2 - x0 - 50) * i) / (R.length - 1), Y = (v) => yb - ((yb - yt) * (v - y1)) / (ticks.at(-1) - y1), a = big(R.map((r) => r.label), (x2 - x0) / R.length + 10, 46, 36, 24, '圖表的名稱');
        if (unit) out += text(`單位：${unit}`, LEFT, top + 24, { size: 30, fill: P.ink, font: 'body', weight: 400 });
        for (const t of ticks) out += `<path d="M${f(x0)} ${f(Y(t))}H${f(right)}" stroke="${P.ink}" stroke-width="2" opacity="0.16"/>${text(short(t), x0 - 20, Y(t) + 11, { size: 32, fill: P.ink, anchor: 'end', font: 'number', weight: 500 })}`;
        R.forEach((_, i) => { out += text(a.all[i].join(''), X(i), BOTTOM - 14, { size: a.size, fill: P.ink, anchor: 'middle', font: 'body', weight: 500 }); });
        // 走到哪一點由旁白的時間決定
        let p = 0; for (let i = 1; i < R.length; i++) p += seg(ms, Math.max(at[i - 1] ?? 0, (at[i] ?? 0) - 900), at[i] ?? 0);
        for (let j = 0; j < S; j++) {
          const n = Math.floor(p), pts = R.slice(0, n + 1).map((r, i) => [X(i), Y(r.nums[j].v)]); if (p > n) pts.push([lerp(X(n), X(n + 1), p - n), lerp(Y(R[n].nums[j].v), Y(R[n + 1].nums[j].v), p - n)]);
          out += `<path d="M${pts.map((q) => q.map(f).join(' ')).join('L')}" fill="none" stroke="${color[j]}" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"/>`;
          R.slice(0, n + 1).forEach((r, i) => { const y = Y(r.nums[j].v), under = i && i < R.length - 1 && r.nums[j].v < R[i - 1].nums[j].v && r.nums[j].v < R[i + 1].nums[j].v; out += `<circle cx="${f(X(i))}" cy="${f(y)}" r="11" fill="${color[j]}" stroke="${P.paper}" stroke-width="4"/>`; if (S === 1 && (R.length <= 8 || !i || i === R.length - 1)) out += text(r.text[j], X(i), under ? y + 52 : y - 26, { size: 34, fill: P.ink, anchor: 'middle', font: 'number' }); });
        }
      }
      if (kind === 'pie') {
        const whole = units.has('%') ? Math.max(100, all.reduce((a, b) => a + b, 0)) : all.reduce((a, b) => a + b, 0), r = Math.min(300, (BOTTOM - top) / 2), cx = LEFT + r + 20, cy = (top + BOTTOM) / 2, x0 = cx + r + 110, row = Math.min(120, (BOTTOM - top) / R.length), a = big(R.map((q) => q.label), right - x0 - 60 - Math.max(...R.map((q) => textWidth(q.text[0], 50))) - 40, row * 0.9, 48, 28, '圖表的名稱'), y0 = cy - (row * R.length) / 2; let sum = 0;
        const pt = (q, R0) => { const g = q * Math.PI * 2 - Math.PI / 2; return `${f(cx + Math.cos(g) * R0)} ${f(cy + Math.sin(g) * R0)}`; }, ring = (from, to, c) => { const b = Math.min(to, from + 0.9999), l = b - from > 0.5 ? 1 : 0, i = r * 0.56; return `<path d="M${pt(from, r)}A${f(r)} ${f(r)} 0 ${l} 1 ${pt(b, r)}L${pt(b, i)}A${f(i)} ${f(i)} 0 ${l} 0 ${pt(from, i)}Z" fill="${c}" stroke="${P.paper}" stroke-width="5"/>`; };
        out += ring(0, 1, mix(P.paper, P.ink, 0.1));
        R.forEach((q, i) => {
          const o = k(i), v = q.nums[0].v / whole, c = mix(P.deep, P.light, R.length > 1 ? (i / (R.length - 1)) * 0.85 : 0), g = seg(ms, at[i] ?? 0, (at[i] ?? 0) + 700), y = y0 + row * i;
          if (g > 0 && v > 0) out += ring(sum, sum + v * g, c); sum += v;
          if (o > 0) out += `<g opacity="${f(o * 100) / 100}"><rect x="${f(x0)}" y="${f(y + row / 2 - 17)}" width="34" height="34" rx="6" fill="${c}"/>${lay(a.all[i], x0 + 56, y + row / 2 - (a.all[i].length * a.size * 1.3) / 2, a.size, { font: 'body', weight: 500 })}${text(q.text[0], right, y + row / 2 + 18, { size: 50, fill: P.ink, anchor: 'end', font: 'number' })}</g>`;
        });
      }
    }
  }
  spots.forEach((q, i) => { out += env.person?.(cast[i].name, cast[i].expression, q.x, q.y, q.s, { w: q.w }) ?? ''; });
  return out;
}
