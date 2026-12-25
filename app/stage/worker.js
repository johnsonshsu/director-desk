// 在 Worker 裡執行 AI 撰寫的動畫程式：沒有網路、沒有頁面、碰不到導演台；卡住時由外層直接終止
(() => {
  const post = self.postMessage.bind(self), listen = self.addEventListener.bind(self), clock = performance.now.bind(performance), toUrl = URL.createObjectURL.bind(URL);
  // 畫面只能由傳入的時間決定，因此停用亂數、時鐘、計時器與所有對外的功能
  const ban = (name) => function banned() { throw new Error(`動畫不可使用 ${name}，畫面只能由傳入的時間決定`); };
  const set = (o, k, v) => { try { Object.defineProperty(o, k, { value: v, writable: false, configurable: false }); } catch { o[k] = v; } };
  set(Math, 'random', ban('Math.random')); set(performance, 'now', ban('performance.now'));
  const D = Date; set(self, 'Date', new Proxy(D, { construct: ban('Date'), apply: ban('Date'), get: (t, k) => (k === 'now' ? ban('Date.now') : t[k]) }));
  for (const k of ['setTimeout', 'setInterval', 'requestAnimationFrame', 'queueMicrotask', 'fetch', 'XMLHttpRequest', 'WebSocket', 'WebTransport', 'EventSource', 'Worker', 'SharedWorker', 'BroadcastChannel', 'importScripts', 'indexedDB', 'caches', 'postMessage', 'addEventListener', 'close']) if (k in self) set(self, k, ban(k));
  set(crypto, 'getRandomValues', ban('crypto.getRandomValues')); set(crypto, 'randomUUID', ban('crypto.randomUUID'));

  /* ---------- 動畫元件：所有分鏡共用，角色只有這一份，因此不會變樣 ---------- */
  const f = (n) => Number(n).toFixed(1);
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const ease = (t) => { t = clamp(t); return 1 - (1 - t) ** 3; };
  const easeInOut = (t) => { t = clamp(t); return t * t * (3 - 2 * t); };
  const seg = (ms, start, end, fn = easeInOut) => fn(clamp((ms - start) / Math.max(1, end - start)));
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const textWidth = (s, size) => [...String(s)].reduce((w, c) => w + (c.charCodeAt(0) > 0x2e7f ? 1 : 0.58), 0) * size;
  function face(expr) {
    const ink = '#2a2322';
    const brow = (l, r) => `<path d="M-22 ${l[0]}L-9 ${l[1]}M9 ${r[0]}L22 ${r[1]}" stroke="${ink}" stroke-width="3" stroke-linecap="round" fill="none"/>`;
    const eyes = (r, dx = 0, dy = 0) => `<circle cx="${-15 + dx}" cy="${-1 + dy}" r="${r}" fill="${ink}"/><circle cx="${15 + dx}" cy="${-1 + dy}" r="${r}" fill="${ink}"/>`;
    const mouth = (d, fill = 'none') => `<path d="${d}" fill="${fill}" stroke="${ink}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`;
    switch (expr) {
      case '微笑': return brow([-13, -15], [-15, -13]) + `<path d="M-20 0Q-15 -7 -10 0M10 0Q15 -7 20 0" stroke="${ink}" stroke-width="3.2" stroke-linecap="round" fill="none"/>` + mouth('M-12 13Q0 26 12 13Z', '#fff');
      case '驚訝': return brow([-19, -21], [-21, -19]) + eyes(5.4) + `<ellipse cx="0" cy="19" rx="6" ry="8" fill="${ink}"/>`;
      case '思考': return brow([-13, -17], [-19, -16]) + eyes(4, 4, -4) + mouth('M-4 18Q3 14 10 17');
      case '嚴肅': return brow([-15, -10], [-10, -15]) + eyes(3.6) + mouth('M-9 18L9 18');
      default: return brow([-13, -14], [-14, -13]) + eyes(4) + mouth('M-8 16Q0 20 8 16');
    }
  }
  function figure(k, expr) {
    const back = k.long ? `<path d="M-42 -6C-46 -58 46 -58 42 -6L44 40Q0 52 -44 40Z" fill="${k.hair}"/>` : '';
    const fringe = `<path d="${k.long ? 'M-39 -8C-38 -52 38 -52 39 -8C24 -14 12 -26 4 -32C-6 -20 -22 -12 -39 -8Z' : 'M-40 -6C-46 -52 -8 -58 6 -50C34 -54 44 -28 39 -6C34 -18 28 -24 20 -27C4 -18 -20 -20 -30 -25C-36 -18 -38 -12 -40 -6Z'}" fill="${k.hair}"/>`;
    return `${back}<path d="M-70 122C-70 70 -40 58 0 58C40 58 70 70 70 122Z" fill="${k.coat}"/><path d="M-17 58L0 84L17 58L12 46H-12Z" fill="${k.shirt}"/><rect x="-11" y="30" width="22" height="26" rx="9" fill="${k.skin}"/><ellipse cx="0" cy="0" rx="37" ry="41" fill="${k.skin}"/>${fringe}<g transform="translate(0 4)">${face(expr)}</g>`;
  }
  const createKit = (cfg) => Object.freeze({
    clamp, lerp, ease, easeInOut, seg, esc, textWidth,
    text: (s, x, y, { size = 48, weight = 700, fill = '#1b2530', anchor = 'start', font = 'title', opacity = 1 } = {}) => `<text x="${f(x)}" y="${f(y)}" font-family="'${esc(cfg.fonts[font] ?? cfg.fonts.title)}','Noto Sans TC','Microsoft JhengHei',sans-serif" font-size="${f(size)}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}" opacity="${f(clamp(opacity) * 100) / 100}">${esc(s)}</text>`,
    person: (name, expression, x, y, scale = 1) => {
      const c = cfg.characters.find((y) => y.name === name); if (!c) throw new Error(`沒有名為「${name}」的角色`);
      const e = c.expressions.find((y) => y.name === expression); if (!e) throw new Error(`${name} 沒有「${expression}」這個表情`);
      return `<g transform="translate(${f(x)} ${f(y)}) scale(${scale})">${e.image ? `<image href="img:${esc(e.image)}" x="-88" y="-68" width="176" height="190" preserveAspectRatio="xMidYMax meet"/>` : figure(c.look, e.base)}</g>`;
    },
    check: (x, y, size, color, progress = 1) => `<g transform="translate(${f(x)} ${f(y)}) scale(${f(size / 40)})"><circle r="20" fill="${color}" opacity="${clamp(progress * 2)}"/><path d="M-9 1L-3 8L10 -7" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" pathLength="1" stroke-dasharray="1" stroke-dashoffset="${(1 - clamp(progress)).toFixed(3)}"/></g>`,
  });

  let draw, ctx;
  const cues = new Set();
  listen('message', async ({ data: m }) => {
    try {
      if (m.t === 'load') {
        const { cfg } = m, cue = (phrase) => {
          const i = cfg.narration.indexOf(phrase); if (typeof phrase !== 'string' || !phrase || i < 0) throw new Error(`旁白中沒有「${phrase}」`);
          cues.add(phrase); return cfg.lead + cfg.times[i];
        };
        ctx = Object.freeze({ dur: cfg.dur, palette: Object.freeze(cfg.palette), cue, kit: createKit(cfg) });
        ({ draw } = await import(toUrl(new Blob([m.code], { type: 'text/javascript' }))));
        if (typeof draw !== 'function') throw new Error('動畫程式必須 export function draw(ms, ctx)');
        post({ n: m.n });
      } else {
        const t = clock(), svg = draw(m.ms, ctx);
        if (typeof svg !== 'string') throw new Error('draw 必須回傳 SVG 字串');
        const bad = /NaN|undefined|Infinity/.exec(svg);
        if (bad) throw new Error(`第 ${Math.round(m.ms)} 毫秒的畫面含有無效數值：…${svg.slice(Math.max(0, bad.index - 60), bad.index + 20)}…`);
        post({ n: m.n, svg, took: clock() - t, cues: [...cues] });
      }
    } catch (e) { post({ n: m.n, error: String(e?.message ?? e).slice(0, 600) }); }
  });
})();
