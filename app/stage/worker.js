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
  /*__PAGE__*/ // 由 server/stage.ts 放入 page.js（共用的計算與版面排版）與 figure.js（角色）
  /* 現成元件：小模型不擅長自己算座標與配色，用這些組合就有一致、看得清楚的畫面 */
  /** 圖示都畫在 100x100 的範圍內，中心在 (0, 0)；c 是主色，w 是底色 */
  const ICONS = {
    factory: (c, w) => `<path d="M-44 40V-4L-18 -20V-4L8 -20V-4L20 -12V-44H36V40Z" fill="${c}"/><path d="M-32 12h12v12h-12zM-8 12h12v12h-12zM16 12h12v12h-12z" fill="${w}"/>`,
    store: (c, w) => `<path d="M-38 -8H38V40H-38Z" fill="${c}"/><path d="M-46 -12L-36 -40H36L46 -12Q34 2 23 -12Q12 2 0 -12Q-12 2 -23 -12Q-34 2 -46 -12Z" fill="${c}" stroke="${w}" stroke-width="4"/><path d="M-26 10H-2V28H-26ZM8 10H26V40H8Z" fill="${w}"/>`,
    warehouse: (c, w) => `<path d="M-46 40V-14L0 -42L46 -14V40Z" fill="${c}"/><path d="M-30 -2H30V40H-30Z" fill="${w}"/><path d="M-24 20H-2V40H-24ZM2 20H24V40H2ZM-11 2H11V18H-11Z" fill="${c}"/>`,
    truck: (c, w) => `<path d="M-48 -26H12V22H-48ZM16 -12H34L48 6V22H16Z" fill="${c}"/><path d="M22 -5H31L39 6H22Z" fill="${w}"/><circle cx="-28" cy="26" r="11" fill="${c}" stroke="${w}" stroke-width="5"/><circle cx="30" cy="26" r="11" fill="${c}" stroke="${w}" stroke-width="5"/>`,
    box: (c, w) => `<path d="M-38 -20L0 -40L38 -20V24L0 42L-38 24Z" fill="${c}"/><path d="M-38 -20L0 -2L38 -20M0 -2V42" fill="none" stroke="${w}" stroke-width="5"/>`,
    people: (c) => `<circle cy="-22" r="18" fill="${c}"/><path d="M-34 40C-34 8 34 8 34 40Z" fill="${c}"/>`,
    clock: (c, w) => `<circle r="42" fill="${c}"/><circle r="33" fill="${w}"/><path d="M0 -22V2L16 12" fill="none" stroke="${c}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`,
    computer: (c, w) => `<path d="M-44 -36H44V20H-44ZM-10 20H10V32H26V40H-26V32H-10Z" fill="${c}"/><path d="M-36 -28H36V12H-36Z" fill="${w}"/><path d="M-26 -16H8M-26 -4H18" stroke="${c}" stroke-width="5"/>`,
    document: (c, w) => `<path d="M-30 -42H14L32 -24V42H-30Z" fill="${c}"/><path d="M-18 -14H18M-18 4H18M-18 22H6" stroke="${w}" stroke-width="6"/>`,
    idea: (c, w) => `<path d="M-16 20C-16 8 -32 2 -32 -14A32 32 0 0 1 32 -14C32 2 16 8 16 20Z" fill="${c}"/><path d="M-14 26H14V34H-14ZM-8 38H8V44H-8Z" fill="${c}"/><path d="M-12 -14L0 -4L12 -14" fill="none" stroke="${w}" stroke-width="5"/>`,
    warning: (c, w) => `<path d="M0 -42L46 38H-46Z" fill="${c}" stroke="${c}" stroke-width="6" stroke-linejoin="round"/><path d="M0 -14V12" stroke="${w}" stroke-width="9" stroke-linecap="round"/><circle cy="26" r="5.5" fill="${w}"/>`,
    money: (c, w) => `<circle r="42" fill="${c}"/><circle r="33" fill="none" stroke="${w}" stroke-width="4"/><path d="M12 -14C4 -22 -14 -18 -12 -8C-10 2 12 -2 12 10C12 20 -8 22 -14 12M0 -24V26" fill="none" stroke="${w}" stroke-width="6" stroke-linecap="round"/>`,
    eye: (c, w) => `<path d="M-46 0C-24 -34 24 -34 46 0C24 34 -24 34 -46 0Z" fill="${c}"/><circle r="17" fill="${w}"/><circle r="8" fill="${c}"/>`,
    chart: (c) => `<path d="M-40 10H-20V40H-40ZM-10 -12H10V40H-10ZM20 -38H40V40H20Z" fill="${c}"/>`,
  };
  const num = (what, ...v) => { if (v.some((x) => !Number.isFinite(Number(x)))) throw new Error(`${what} 的座標與大小必須是數字`); };
  const parts = (P, text) => {
    // 文字顏色自動挑和底色對比較高的一個
    const on = (bg) => { const r = (c) => { const a = lum(c), b = lum(bg); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); }; try { return r(P.paper) >= r(P.ink) ? P.paper : P.ink; } catch { return P.ink; } };
    const icon = (name, x, y, size = 120, { color = P.deep, back = P.paper, show = 1 } = {}) => { num('kit.icon', x, y, size, show); const d = ICONS[name]; if (!d) throw new Error(`沒有「${name}」這個圖示。可用的圖示：${Object.keys(ICONS).join('、')}`); return `<g transform="translate(${f(x)} ${f(y)}) scale(${f(size)} ${f(size)}) scale(0.01)" opacity="${clamp(show).toFixed(3)}">${d(color, back)}</g>`; };
    const lines = (s, x, y, w, h, size, o) => { const r = fit([s], w, h, size, 28), L = r.all[0]; return L.map((l, i) => text(l, x, y + (i - (L.length - 1) / 2) * r.size * 1.3 + r.size * 0.36, { size: r.size, anchor: 'middle', ...o })).join(''); };
    return {
      icon,
      title: (s, show = 1) => { num('kit.title', show); return lines(String(s), 960, 130, 1700, 150, 76, { fill: P.ink, opacity: show }); },
      card: (s, x, y, { w = 320, h = 220, icon: name, fill = P.deep, size = 48, show = 1 } = {}) => {
        num('kit.card', x, y, w, h, size, show); const t = clamp(show), c = on(fill), k = name ? Math.min(h * 0.46, w * 0.5) : 0, room = h - 32 - (k ? k + 12 : 0);
        return t ? `<g opacity="${t.toFixed(3)}" transform="translate(0 ${f((1 - t) * 36)})"><rect x="${f(x - w / 2)}" y="${f(y - h / 2)}" width="${f(w)}" height="${f(h)}" rx="22" fill="${esc(fill)}"/>${k ? icon(name, x, y - h / 2 + 18 + k / 2, k, { color: c, back: fill }) : ''}${s ? lines(String(s), x, y + h / 2 - 16 - room / 2, w - 36, room, size, { fill: c }) : ''}</g>` : '';
      },
      arrow: (x1, y1, x2, y2, { color = P.ink, width = 10, show = 1 } = {}) => {
        num('kit.arrow', x1, y1, x2, y2, width, show); const t = clamp(show), n = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / n, uy = (y2 - y1) / n, d = n * t, a = width * 2.6; if (d < a) return '';
        const X = x1 + ux * d, Y = y1 + uy * d, bx = X - ux * a, by = Y - uy * a, q = a * 0.62;
        return `<path d="M${f(x1)} ${f(y1)}L${f(bx)} ${f(by)}" stroke="${esc(color)}" stroke-width="${f(width)}" fill="none"/><path d="M${f(X)} ${f(Y)}L${f(bx - uy * q)} ${f(by + ux * q)}L${f(bx + uy * q)} ${f(by - ux * q)}Z" fill="${esc(color)}"/>`;
      },
      plot: (values, { x = 260, y = 260, w = 1400, h = 560, min = 0, max, color = P.main, width = 10, show = 1 } = {}) => {
        if (!Array.isArray(values) || values.length < 2) throw new Error('kit.plot 的第一個參數是至少兩個數字的陣列'); num('kit.plot', ...values, x, y, w, h, min, width, show);
        const top = max ?? Math.max(...values), at = (i) => [x + (w * i) / (values.length - 1), y + h - clamp((values[i] - min) / ((top - min) || 1)) * h], end = clamp(show) * (values.length - 1), n = Math.floor(end), L = Array.from({ length: n + 1 }, (_, i) => at(i));
        if (n < end) { const [a, b] = [at(n), at(n + 1)], t = end - n; L.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t)]); }
        return L.length < 2 ? '' : `<path d="M${L.map((v) => v.map(f).join(' ')).join('L')}" fill="none" stroke="${esc(color)}" stroke-width="${f(width)}" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${f(L.at(-1)[0])}" cy="${f(L.at(-1)[1])}" r="${f(width * 1.5)}" fill="${esc(color)}"/>`;
      },
      /** n 個物件平均排成一列時，每一個的中心 x */
      row: (n, left = 140, right = 1780) => { num('kit.row', n, left, right); return Array.from({ length: Math.max(1, Math.min(12, Math.round(n))) }, (_, i) => left + ((right - left) * (i + 0.5)) / Math.max(1, Math.min(12, Math.round(n)))); },
    };
  };
  /** 目前要畫的時間；角色依它眨眼、說話與做手勢 */
  let now = 0;
  /** 全身人物由導演台擺放；動畫程式裡畫同一個人物時不重複出現 */
  let placing = false;
  const createKit = (cfg, wide) => { const write = textOf(cfg.fonts); return Object.freeze({
    clamp, lerp, ease, easeInOut, seg, esc, textWidth,
    text: (s, x, y, o) => { if (!Number.isFinite(Number(x)) || !Number.isFinite(Number(y))) throw new Error(`kit.text 的 x、y 必須是數字，寫法是 kit.text('文字', x, y, { size, fill, anchor })；出問題的文字是「${String(typeof s === 'object' ? '' : s).slice(0, 20)}」`); return write(s, x, y, o); },
    ...parts(cfg.palette, write),
    person: (name, expression, x, y, scale = 1, { gesture, show, w } = {}) => {
      const c = cfg.characters.find((y) => y.name === name); if (!c) throw new Error(`沒有名為「${name}」的角色。可用的角色：${cfg.characters.map((y) => y.name).join('、') || '無'}；其他人物請用簡單圖形代替`);
      if (!c.expressions.some((y) => y.name === expression)) throw new Error(`${name} 沒有「${expression}」這個表情。可用的表情：${c.expressions.map((y) => y.name).join('、')}`);
      const want = gestureOf(gesture); if (want === null) throw new Error(`沒有「${gesture}」這個手勢。可用的手勢：${Object.values(GESTURES).join('、')}`); if (show !== undefined) num('kit.person 的 show', show);
      if (!placing && cfg.tall?.some((y) => y.name === name)) return '';
      // 分鏡中指定的手勢優先；手伸向畫面中央那一側
      const act = cfg.acts?.[name] && actAt(now, cfg.acts[name]), e = picOf(c, act?.expression ?? expression, act?.pose);
      const set = cfg.gestures?.[name], pose = poseAt(now, { name, base: e.base ?? '平常', dur: cfg.dur, speech: cfg.speech?.name === name ? cfg.speech : null, gesture: set ?? want, show: !set || set === want ? show : undefined, side: x > wide / 2 ? -1 : 1 });
      const q = e.image && placeOf(c, e, w), body = q ? [e.image, ...overlays(e.moves, pose)].map((i) => `<image href="img:${esc(i)}" x="${q.x}" y="${q.y}" width="${q.width}" height="${q.height}" preserveAspectRatio="${q.preserveAspectRatio}"/>`).join('') + reach(e.moves, pose.arm, (i) => `img:${i}`) : figure(c.look, e.base, pose);
      if (!act) return `<g transform="translate(${f(x)} ${f(y)}) scale(${scale})">${body}</g>`;
      // 從比較近的那一側走進來；縮放以腳底為準
      const from = x > wide / 2 ? wide - x + 100 * scale : -x - 100 * scale;
      return `<g transform="translate(${f(x + from * act.slide)} ${f(y)}) scale(${scale})">${act.sy === 1 ? body : `<g transform="translate(0 122) scale(${act.sx} ${act.sy}) translate(0 -122)">${body}</g>`}</g>`;
    },
    check: (x, y, size, color, progress = 1) => `<g transform="translate(${f(x)} ${f(y)}) scale(${f(size / 40)})"><circle r="20" fill="${color}" opacity="${clamp(progress * 2)}"/><path d="M-9 1L-3 8L10 -7" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" pathLength="1" stroke-dasharray="1" stroke-dashoffset="${(1 - clamp(progress)).toFixed(3)}"/></g>`,
  }); };

  let draw, ctx;
  const cues = new Set();
  listen('message', async ({ data: m }) => {
    try {
      if (m.t === 'load') {
        const { cfg } = m, cue = (phrase) => {
          const i = cfg.narration.indexOf(phrase); if (typeof phrase !== 'string' || !phrase || i < 0) throw new Error(`旁白中沒有「${phrase}」`);
          cues.add(phrase); return cfg.lead + cfg.times[i];
        };
        const page = cfg.page, kit = createKit(cfg, m.code && page ? MOVIE.w : 1920), env = { palette: cfg.palette, fonts: cfg.fonts, person: kit.person };
        ctx = Object.freeze({ dur: cfg.dur, palette: Object.freeze(cfg.palette), cue, kit });
        // 程式忘了從 ctx 取出工具時仍可直接使用；這些值固定不變，不影響畫面只由時間決定
        for (const [k, v] of Object.entries({ ...kit, dur: ctx.dur, palette: ctx.palette, cue, kit })) set(self, k, v);
        // 沒有動畫程式時，整個畫面由版面排出
        if (!m.code && page) { draw = (ms) => drawPage(page, ms, env); return post({ n: m.n }); }
        ({ draw } = await import(toUrl(new Blob([m.code], { type: 'text/javascript' }))));
        if (typeof draw !== 'function') throw new Error('動畫程式必須 export function draw(ms, ctx)');
        // 文字加動畫：文字由版面排出，AI 的動畫只畫在右側的範圍內
        if (page) { const movie = draw; draw = (ms, c) => { const svg = movie(ms, c); if (typeof svg !== 'string') throw new Error('draw 必須回傳 SVG 字串'); return `${drawPage(page, ms, env)}<svg x="${MOVIE.x}" y="${MOVIE.y}" width="${MOVIE.w}" height="${MOVIE.h}" viewBox="0 0 ${MOVIE.w} ${MOVIE.h}" overflow="hidden">${svg}</svg>`; }; }
        else if (cfg.tall) {
          const movie = draw, n = cfg.tall.length, b = beside(n), spots = castSpots(n, cfg.tall.map(() => true));
          draw = (ms, c) => {
            const svg = movie(ms, c); if (typeof svg !== 'string') throw new Error('draw 必須回傳 SVG 字串');
            placing = true; try { return `<rect width="1920" height="1080" fill="${cfg.palette.paper}"/><svg x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" viewBox="0 0 1920 1080" overflow="hidden">${svg}</svg>${spots.map((q, i) => kit.person(cfg.tall[i].name, cfg.tall[i].expression, q.x, q.y, q.s, { w: q.w })).join('')}`; } finally { placing = false; }
          };
        }
        post({ n: m.n });
      } else {
        now = m.ms; const t = clock(), svg = draw(m.ms, ctx);
        if (typeof svg !== 'string') throw new Error('draw 必須回傳 SVG 字串');
        const bad = /NaN|undefined|Infinity/.exec(svg);
        if (bad) throw new Error(`第 ${Math.round(m.ms)} 毫秒的畫面含有無效數值：…${svg.slice(Math.max(0, bad.index - 60), bad.index + 20)}…`);
        post({ n: m.n, svg, took: clock() - t, cues: [...cues] });
      }
    } catch (e) { post({ n: m.n, error: String(e?.message ?? e).slice(0, 600) }); }
  });
})();
