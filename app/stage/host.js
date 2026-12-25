// 沙箱頁面：管理每個分鏡的 Worker，把動畫程式回傳的 SVG 畫出來。試算（無頭瀏覽器）與播放（iframe）共用
const stage = document.getElementById('stage'), shots = new Map(), images = new Map();
// 會自己隨時間變化、能載入外部內容或能執行程式的元素一律不接受
const FORBIDDEN = 'script,style,link,meta,iframe,object,embed,foreignObject,a,animate,animateTransform,animateMotion,set,video,audio';
let latest = 0, base = null, caption = null, last = null;
/** 檢查 SVG 並放到畫面上；turn 不是最新時不更新，避免舊畫面蓋掉新畫面 */
async function paint(svg, turn) {
  const next = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  next.setAttribute('viewBox', '0 0 1920 1080'); next.innerHTML = svg;
  const bad = next.querySelector(FORBIDDEN); if (bad) throw new Error(`動畫不可使用 <${bad.localName}> 元素`);
  const wait = [...next.querySelectorAll('image')].map((el) => {
    const src = images.get((el.getAttribute('href') ?? '').replace(/^img:/, '')); if (!src) throw new Error('動畫只能使用角色圖片，不可載入其他圖片');
    el.setAttribute('href', src); return new Promise((ok) => { el.addEventListener('load', ok, { once: true }); el.addEventListener('error', ok, { once: true }); });
  });
  if (wait.length) { next.style.visibility = 'hidden'; stage.append(next); await Promise.all(wait); next.style.visibility = ''; }
  if (turn === latest) stage.replaceChildren(next); else next.remove();
}

function call(s, m, limit) {
  return new Promise((ok, no) => {
    if (s.dead) return no(new Error(s.dead));
    const n = ++s.n, timer = setTimeout(() => { s.dead = '動畫程式執行太久，已停止'; s.worker.terminate(); for (const p of s.wait.values()) p.no(new Error(s.dead)); s.wait.clear(); }, limit);
    s.wait.set(n, { ok: (v) => { clearTimeout(timer); ok(v); }, no: (e) => { clearTimeout(timer); no(e); } });
    s.worker.postMessage({ ...m, n });
  });
}
/** 可變字體（一個檔案包含所有粗細）要標明範圍，否則粗體會由瀏覽器模擬 */
const weight = (b) => { const d = new DataView(b.buffer ?? b, b.byteOffset ?? 0, b.byteLength); for (let i = 0, n = d.getUint16(4); i < n && 28 + i * 16 <= d.byteLength; i++) if (d.getUint32(12 + i * 16) === 0x66766172) return { weight: '100 900' }; return {}; };
const bytes = (d) => (typeof d === 'string' ? Uint8Array.from(atob(d), (c) => c.charCodeAt(0)) : d);

window.director = {
  /** 匯入的字體與角色圖片；data 是位元組或 base64 */
  async assets({ fonts = [], images: imgs = [] }) {
    for (const x of fonts) { const b = bytes(x.data), face = new FontFace(x.family, b, weight(b)); await face.load(); document.fonts.add(face); }
    for (const x of imgs) { if (images.has(x.id)) URL.revokeObjectURL(images.get(x.id)); images.set(x.id, URL.createObjectURL(new Blob([bytes(x.data)], { type: x.type }))); }
  },
  async load(id, code, cfg) {
    this.unload(id);
    const url = URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' })), worker = new Worker(url), s = { worker, n: 0, wait: new Map(), dead: '' };
    shots.set(id, s);
    worker.onmessage = ({ data }) => { const p = s.wait.get(data.n); s.wait.delete(data.n); if (p) data.error ? p.no(new Error(data.error)) : p.ok(data); };
    worker.onerror = (e) => { e.preventDefault(); s.dead ||= `動畫程式有錯誤：${e.message}`; for (const p of s.wait.values()) p.no(new Error(s.dead)); s.wait.clear(); };
    try { await call(s, { t: 'load', code, cfg }, 5000); } finally { URL.revokeObjectURL(url); }
  },
  unload(id) { shots.get(id)?.worker.terminate(); shots.delete(id); },
  clear() { stage.replaceChildren(); },
  async seek(id, ms) {
    const s = shots.get(id); if (!s) throw new Error('這個分鏡的動畫還沒載入');
    const turn = ++latest, r = await call(s, { t: 'seek', ms }, 1000);
    if (turn !== latest) return { took: r.took, cues: r.cues };
    await paint(r.svg, turn);
    return { took: r.took, cues: r.cues };
  },
  /**
   * 輸出用：畫出一格，和上一格完全相同時回傳 false，不必重新截圖。
   * 動畫給 id、ms；錄影與圖片給 look（鏡頭與標示），底圖有換才給 data
   */
  async frame({ id, ms, look, data, type, text = '', font = '' }) {
    const svg = look ? `${look.css}|${look.svg}|${look.page ?? ''}` : (await call(shots.get(id), { t: 'seek', ms }, 4000)).svg, key = `${id}|${text}|${svg}`;
    if (!data && key === last) return false;
    if (look) {
      if (data) { const img = new Image(); img.src = URL.createObjectURL(new Blob([bytes(data)], { type })); await img.decode(); if (base) URL.revokeObjectURL(base.src); base = img; base.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain'; }
      const box = document.createElement('div'), over = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      box.style.cssText = `position:absolute;inset:0;width:100vw;height:100vh;transform-origin:0 0;transform:${look.css}`;
      over.setAttribute('viewBox', '0 0 1920 1080'); over.innerHTML = look.svg; box.append(base, over);
      if (look.page) {
        const under = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), hole = document.createElement('div'), b = look.box;
        under.setAttribute('viewBox', '0 0 1920 1080'); under.innerHTML = look.page;
        hole.style.cssText = `position:absolute;overflow:hidden;left:${b.x / 19.2}%;top:${b.y / 10.8}%;width:${b.w / 19.2}%;height:${b.h / 10.8}%`;
        box.style.width = box.style.height = over.style.width = over.style.height = '100%'; hole.append(box); stage.replaceChildren(under, hole);
      } else stage.replaceChildren(box);
    } else await paint(svg, ++latest);
    if (!caption) { caption = document.createElement('div'); document.body.append(caption); }
    // 和導演台預覽的字幕樣式一致；單行字幕剛好放進最下方保留的 110px，不會壓到動畫裡的文字
    caption.style.cssText = text ? 'position:absolute;left:50%;bottom:1.2%;transform:translateX(-50%);width:max-content;max-width:92%;box-sizing:border-box;padding:.25em .7em;font-size:2.6vw;line-height:1.4;text-align:center;background:rgb(0 0 0/.72);color:#fff;border-radius:3px' : 'display:none';
    caption.style.fontFamily = font; caption.textContent = text; last = key;
    return true;
  },
  /** 電腦沒有安裝的字體；瀏覽器會默默換成別的字體，因此要另外檢查 */
  missingFonts(names) {
    const c = document.createElement('canvas').getContext('2d'), w = (f) => { c.font = `72px ${f}`; return c.measureText('mmWil10永').width; };
    return names.filter((n) => !['serif', 'monospace'].some((b) => w(`"${n}",${b}`) !== w(b)));
  },
  /** 只算不畫，用來確認同一時間會得到同樣的畫面 */
  async source(id, ms) { return (await call(shots.get(id), { t: 'seek', ms }, 1000)).svg; },
  /** 目前畫面上文字的問題：超出畫面、壓到字幕區、互相重疊 */
  problems() {
    const seen = (el) => { let o = 1; for (let e = el; e && e !== stage; e = e.parentElement) { const c = getComputedStyle(e); if (c.display === 'none' || c.visibility === 'hidden') return 0; o *= Number(c.opacity); } return o; };
    const k = innerHeight / 1080, out = [], T = [...stage.querySelectorAll('text')].map((el) => ({ el, s: el.textContent.trim(), o: seen(el), r: el.getBoundingClientRect() })).filter((t) => t.s && t.o > 0.05 && t.r.width);
    const tiny = (el) => { const m = el.getScreenCTM(); return (parseFloat(getComputedStyle(el).fontSize) * Math.hypot(m.b, m.d)) / k < 23; };
    const lum = (c) => { const v = /^rgba?\((\d+), (\d+), (\d+)\)$/.exec(c); return v ? [v[1], v[2], v[3]].map((x) => x / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((a, x, i) => a + x * [0.2126, 0.7152, 0.0722][i], 0) : null; };
    // 直線沒有面積，就算帶有預設的填色也只看得到線條
    const flat = (x) => { const q = x.getBBox(); return x.localName === 'line' || q.width < 1 || q.height < 1; };
    const paint = (x, k) => { const c = getComputedStyle(x); return c[k] !== 'none' && !(k === 'fill' && flat(x)) && seen(x) * Number(c[k === 'fill' ? 'fillOpacity' : 'strokeOpacity']) > 0.35; };
    const shape = (x) => stage.contains(x) && ['rect', 'path', 'circle', 'ellipse', 'polygon', 'polyline', 'line'].includes(x.localName);
    const at = (el, x, y) => { const L = document.elementsFromPoint(x, y).filter((q) => q === el || shape(q) || q.localName === 'image'), i = L.indexOf(el), j = L.findIndex((q, n) => n > i && q.localName !== 'image' && paint(q, 'fill') && seen(q) > 0.7); return i < 0 ? null : { over: L.slice(0, i).some((q) => q.localName === 'image' || paint(q, 'fill') || paint(q, 'stroke')), line: L.slice(i + 1, j < 0 ? undefined : j).some((q) => !paint(q, 'fill') && paint(q, 'stroke')), back: L[j] }; };
    const under = (el, x, y) => at(el, x, y)?.back;
    /** 文字正後方的色塊顏色太接近、左右超出小底框，或有任何東西擋住一部分字，都看不清楚 */
    const boxed = (el, r) => {
      const y = (r.top + r.bottom) / 2, n = Math.max(5, Math.min(60, Math.round(r.width / (16 * k)))), rows = Math.max(3, Math.min(12, Math.round((r.height * 0.44) / (6 * k)))), G = [];
      // 只取字身的範圍，不含上下留白，底線才不會被當成穿過文字
      for (let i = 0; i < n; i++) for (let v = 0; v < rows; v++) { const q = at(el, r.left + (r.width * (i + 0.5)) / n, r.top + r.height * (0.28 + (0.44 * (v + 0.5)) / rows)); if (q) G.push({ ...q, i }); }
      if (G.filter((q) => q.over).length > G.length * 0.05) return '被其他圖形蓋住';
      if (new Set(G.filter((q) => q.line).map((q) => q.i)).size > n * 0.1) return '有線條穿過，看不清楚';
      const back = under(el, (r.left + r.right) / 2, y), a = lum(getComputedStyle(el).fill), b = back ? lum(getComputedStyle(back).fill) : null;
      if (a !== null && b !== null && (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < 2) return '和底色太接近，看不清楚';
      return [back, under(el, r.left + 8 * k, y), under(el, r.right - 8 * k, y)].some((x) => { if (x?.localName !== 'rect') return false; const q = x.getBoundingClientRect(); return q.width < 900 * k && (r.left < q.left - 4 * k || r.right > q.right + 4 * k); }) ? '超出它的底框' : '';
    };
    for (const { el, s, r, o } of T) {
      if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) out.push(`文字「${s}」超出畫面`);
      else if (o > 0.6 && tiny(el)) out.push(`文字「${s}」太小，至少要 28px`);
      else if (o > 0.7 && boxed(el, r)) out.push(`文字「${s}」${boxed(el, r)}`);
      else if (o > 0.6 && r.bottom - r.height * 0.2 > (1080 - 110) * k) out.push(`文字「${s}」壓到最下方 110px 的字幕區`);
    }
    const solid = T.filter((t) => t.o > 0.35);
    for (let i = 0; i < solid.length; i++) for (let j = i + 1; j < solid.length; j++) {
      // 字框的上下各有約兩成留白，扣掉之後只要碰到就算重疊
      const box = ({ r }) => ({ l: r.left, r: r.right, t: r.top + r.height * 0.2, b: r.bottom - r.height * 0.2 }), a = box(solid[i]), b = box(solid[j]), w = Math.min(a.r, b.r) - Math.max(a.l, b.l), h = Math.min(a.b, b.b) - Math.max(a.t, b.t), size = Math.min(a.b - a.t, b.b - b.t);
      if (w > size * 0.15 && h > size * 0.15) out.push(`文字「${solid[i].s}」與「${solid[j].s}」重疊`);
    }
    return out;
  },
};

// 播放時由導演台的頁面以訊息控制；只接受上一層視窗的訊息
if (parent !== window) {
  addEventListener('message', async (e) => {
    if (e.source !== parent) return;
    const { n, t, args } = e.data;
    if (!['assets', 'load', 'unload', 'seek', 'clear'].includes(t)) return;
    try { parent.postMessage({ n, value: await director[t](...args) }, '*'); } catch (err) { parent.postMessage({ n, error: err.message }, '*'); }
  });
  parent.postMessage({ ready: true }, '*');
}
