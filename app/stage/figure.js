// 內建角色的畫法。設定頁、分鏡預覽與動畫沙箱共用這一份，角色在每個地方都長得一樣。
// 臉部中心在 (0, 0)，臉寬約 74，身體下緣在 y = 122。畫面只由參數決定，不使用 id 與裁切，同一頁可以重複畫很多次
export const HAIRS = { crop: '平頭', short: '短髮', side: '旁分', curly: '短捲髮', bob: '及肩直髮', long: '長直髮', pony: '馬尾', bun: '包頭' };
export const WEARS = { suit: '西裝外套', cardigan: '針織外套', shirt: '襯衫', hoodie: '連帽上衣', tee: '圓領上衣' };
export const GLASSES = { round: '圓框', square: '方框' };
export const GESTURES = { point: '指向畫面', open: '攤手說明', remind: '舉手提醒', think: '托腮思考', wave: '揮手', none: '不做手勢' };
/** 補上沒有指定的造型。以前建立的角色只記錄是不是長髮 */
export const fullLook = (k) => ({ ...k, style: Object.hasOwn(HAIRS, k.style ?? '') ? k.style : k.long ? 'bob' : 'short', wear: Object.hasOwn(WEARS, k.wear ?? '') ? k.wear : k.long ? 'cardigan' : 'suit', glasses: Object.hasOwn(GLASSES, k.glasses ?? '') ? k.glasses : undefined, lash: k.lash ?? !!k.long });
export const figure = (() => {
  const LINE = '#33262b', WHITE = '#ffffff', SHADE = '#2a1a3a';
  const hex = (c, or) => (/^#[0-9a-f]{6}$/i.test(c) ? c : or);
  const mix = (a, b, t) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('');
  const dark = (c, t) => mix(c, SHADE, t), lite = (c, t) => mix(c, WHITE, t);
  const p = (d, fill, more = '') => `<path d="${d}" fill="${fill}"${more}/>`;
  const s = (d, color, w) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const dot = (x, y, rx, ry, fill, more = '') => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}"${more}/>`;
  const n = (v) => Number(v.toFixed(2));

  const HEAD = 'M-33 -10C-34 -46 34 -46 33 -10C33 4 31 16 24 26C17 35 8 40 0 40C-8 40 -17 35 -24 26C-31 16 -33 4 -33 -10Z';
  /** by 眉毛高低、tilt 眉頭下壓、open 眼睛張開程度、r 眼珠大小、dx dy 視線 */
  const FACES = {
    平常: { by: 0, tilt: 0, open: 1, r: 5.2, dx: 0, dy: 0 },
    微笑: { by: -2, tilt: -1, smile: true },
    驚訝: { by: -5, tilt: -1, open: 1.22, r: 4.6, dx: 0, dy: 0 },
    思考: { by: -1, tilt: 0, open: 0.96, r: 4.3, dx: 2.4, dy: -1.5, lift: 4 },
    嚴肅: { by: 3, tilt: 4, open: 0.8, r: 4.4, dx: 0, dy: 0.2 },
  };
  /** lid 是眼皮闔上的程度，0 是張開、1 是閉上 */
  function eye(m, E, hair, lash, lid = 0) {
    const x = m * 14.5, tip = (y) => (lash ? s(`M${n(x + m * 7.6)} ${y}L${n(x + m * 10.8)} ${n(y - 2.8)}`, LINE, 2.1) : '');
    if (E.smile) return s(`M${x - 7.5} 3.5Q${x} -6 ${x + 7.5} 3.5`, LINE, 3) + tip(3.2);
    if (lid > 0.8) return s(`M${x - 7.8} 2.6Q${x} 7 ${x + 7.8} 2.6`, LINE, lash ? 2.8 : 2.4) + tip(3);
    const h = 7.2 * E.open * (1 - lid), top = n(1 - h * 1.15), low = n(2 + h * 0.95), cx = n(x + E.dx), cy = n(1.4 + E.dy);
    return p(`M${x - 7.6} 2C${x - 6} ${top} ${x + 6} ${top} ${x + 7.6} 2C${x + 5} ${low} ${x - 5} ${low} ${x - 7.6} 2Z`, WHITE)
      + dot(cx, cy, E.r, n(Math.min(E.r, h)), mix(hair, '#4a2f22', 0.6)) + dot(cx, cy, n(E.r * 0.52), n(E.r * 0.52), '#1d1418') + (lid ? '' : dot(n(cx + 1.8), n(cy - 2), 1.6, 1.6, WHITE))
      + s(`M${x - 8} 1.6C${x - 6} ${n(top - 0.4)} ${x + 6} ${n(top - 0.4)} ${x + 8} 1.6`, LINE, lash ? 2.8 : 2.4) + tip(1);
  }
  function brow(m, E, hair, lash) {
    const x = m * 14.5, y = -13.5 + E.by - (m > 0 ? E.lift ?? 0 : 0), a = y + E.tilt * 0.9, b = y - E.tilt * 0.6;
    return s(`M${n(x - m * 8)} ${n(a + 1)}Q${n(x + m)} ${n(Math.min(a, b) - 2.2)} ${n(x + m * 8.5)} ${n(b + 1.6)}`, dark(hair, 0.2), lash ? 2.4 : 3.4);
  }
  /** talk 是說話時嘴巴張開的程度（0 閉著～3 最大），沒有說話時不給；round 是嘟起來的嘴型 */
  function mouth(name, lip, talk, round) {
    const inside = '#7c2530', tongue = '#e4707a', c = dark(lip, 0.2);
    if (talk === 0 && name === '微笑') return s('M-10 21.5Q0 29.5 10 21.5', c, 2.6);
    if (talk === 0 && name === '驚訝') return s('M-5 25Q0 23.6 5 25', c, 2.6);
    if (talk && name === '微笑' && !round) {
      const w = 8.5 + talk, d = 2 + talk * 3.3; return p(`M${-w} 21Q0 ${n(21 + 1 + talk)} ${w} 21Q${n(w * 0.8)} ${n(21 + d)} 0 ${n(21 + d + 0.6)}Q${n(-w * 0.8)} ${n(21 + d)} ${-w} 21Z`, inside)
        + (talk > 1 ? p(`M${n(-w * 0.85)} 21.6Q0 ${n(22.4 + talk)} ${n(w * 0.85)} 21.6L${n(w * 0.76)} ${n(22 + talk)}Q0 ${n(23.6 + talk * 1.4)} ${n(-w * 0.76)} ${n(22 + talk)}Z`, WHITE) : '') + (talk > 2 ? p('M-5.4 30.6Q0 27.4 5.4 30.6Q3 31.8 0 31.8Q-3 31.8 -5.4 30.6Z', tongue) : '');
    }
    if (talk) {
      const w = round ? 3.4 + talk * 0.6 : 5.6 + talk * 0.8, h = round ? 1.4 + talk * 1.7 : 0.8 + talk * 1.9, y = 24.4, a = n(w * 0.7), u = n(y - h * 0.36);
      return p(`M${n(-w)} ${y}C${n(-w)} ${n(y - h * 0.95)} ${n(w)} ${n(y - h * 0.95)} ${n(w)} ${y}C${n(w)} ${n(y + h * 1.4)} ${n(-w)} ${n(y + h * 1.4)} ${n(-w)} ${y}Z`, inside, ` stroke="${c}" stroke-width="1.2"`)
        + (talk > 1 && !round ? p(`M${-a} ${u}Q0 ${n(u - h * 0.5)} ${a} ${u}Q0 ${n(u + h * 0.36)} ${-a} ${u}Z`, WHITE) : '') + (talk > 2 ? dot(0, n(y + h * 0.72), n(w * 0.5), n(h * 0.24), tongue) : '');
    }
    switch (name) {
      case '微笑': return p('M-11.5 20Q0 23.5 11.5 20Q9.5 33 0 33Q-9.5 33 -11.5 20Z', inside) + p('M-9.8 21Q0 24 9.8 21L9 24.4Q0 27 -9 24.4Z', WHITE) + p('M-6 31Q0 26.5 6 31Q3 33 0 33Q-3 33 -6 31Z', tongue);
      case '驚訝': return dot(0, 26, 5, 6.6, inside) + p('M-3.6 30Q0 26.8 3.6 30Q2 32.4 0 32.5Q-2 32.4 -3.6 30Z', tongue);
      case '思考': return s('M-5 25Q2 21.8 8 24', c, 2.4);
      case '嚴肅': return s('M-7 25Q0 23.4 7 25', c, 2.6);
      default: return s('M-7.5 22.5Q0 28 7.5 22.5', c, 2.4);
    }
  }

  /** 髮型：back 在身體後面，front 蓋住額頭；ears 表示耳朵露出來 */
  const CAP = 'M-36.5 0C-42 -36 -27 -53 0 -53C27 -53 42 -36 36.5 0C35 -14 28 -25 9 -33C-3 -23 -30 -20 -36.5 0Z';
  /** 短髮在臉後面墊一層頭髮，額頭旁才不會露出背景 */
  const SKULL = (h) => p('M-36 -4C-42 -59 42 -59 36 -4L30 4H-30Z', h);
  const HAIR = {
    crop: { ears: true, back: SKULL, front: (h, d, l) => p('M-35 -3C-41 -34 -27 -51 0 -51C27 -51 41 -34 35 -3C34 -12 33 -18 30 -24C18 -30 -18 -30 -30 -24C-33 -18 -34 -12 -35 -3Z', h) + s('M-22 -37C-13 -43 0 -45 12 -42', l, 2.6) },
    short: { ears: true, back: SKULL, front: (h, d, l) => p('M-37 -1C-46 -30 -32 -54 -8 -52C2 -58 26 -56 34 -42C42 -32 40 -14 36 -1C34 -8 33 -14 30 -20C22 -20 14 -23 8 -28C2 -21 -14 -17 -29 -20C-32 -14 -35 -8 -37 -1Z', h) + s('M-24 -36C-14 -44 2 -46 14 -42', l, 2.8) + s('M8 -28C14 -31 18 -36 19 -40', d, 2) },
    side: { ears: true, back: SKULL, front: (h, d, l) => p('M-36.5 -1C-43 -28 -36 -46 -20 -50C-6 -62 30 -58 37 -40C41 -28 39 -12 36 -1C34 -9 33 -15 31 -21C12 -18 -8 -24 -19 -36C-22 -28 -30 -22 -32 -17C-34 -12 -35.5 -7 -36.5 -1Z', h) + s('M-19 -37C-19 -42 -17 -46 -14 -49', d, 2) + s('M-8 -42C2 -50 18 -50 27 -41', l, 2.8) + s('M-6 -34C6 -29 18 -28 28 -30', d, 1.8) },
    curly: { ears: true, back: SKULL, front: (h, d, l) => [[-32, -14, 9], [-34, -27, 11], [-25, -40, 12.5], [-10, -47, 13], [7, -48, 13], [22, -42, 12.5], [33, -29, 11.5], [33, -15, 9], [-19, -27, 9], [-5, -31, 10], [10, -30, 9.5], [22, -26, 9]].map(([x, y, r]) => dot(x, y, r, r, h)).join('') + s('M-30 -34C-28 -40 -23 -43 -18 -42M-8 -49C-3 -53 4 -53 8 -49M20 -44C26 -45 30 -40 30 -35', l, 2.4) + s('M-14 -30C-12 -25 -6 -24 -3 -27M8 -29C11 -24 17 -24 19 -27', d, 1.8) },
    bob: { back: (h, d) => p('M-39 -8C-44 -56 44 -56 39 -8C39 12 46 32 41 52C32 59 22 58 15 52H-15C-22 58 -32 59 -41 52C-46 32 -39 12 -39 -8Z', d), front: (h, d, l) => p('M7 -41C-14 -50 -43 -38 -40.5 -4C-40 14 -46 32 -41 52C-37 55 -33 56 -28 55.5C-35 38 -33 14 -30 -7C-16 -13 1 -23 7 -41Z', h) + p('M5 -41C28 -48 43 -34 40.5 -4C40 14 46 32 41 52C37 55 33 56 28 55.5C35 38 33 14 30 -7C19 -14 9 -25 5 -41Z', h) + s('M-6 -36C-20 -31 -31 -21 -34 -7M18 -37C28 -31 34 -21 36 -9', l, 2.6) },
    long: { back: (h, d) => p('M-39 -8C-44 -56 44 -56 39 -8C40 20 50 58 46 92C30 98 20 90 15 70H-15C-20 90 -30 98 -46 92C-50 58 -40 20 -39 -8Z', d), front: (h, d, l) => p('M-9 -42C-32 -47 -43 -30 -40.5 -4C-40 26 -52 58 -46 93C-39 97 -32 96 -26 91C-34 62 -34 20 -31 -8C-20 -14 -11 -26 -9 -42Z', h) + p('M-11 -42C22 -56 44 -36 40.5 -4C40 26 52 58 46 93C39 97 32 96 26 91C34 62 34 20 30.5 -9C14 -12 -4 -22 -11 -42Z', h) + s('M4 -42C20 -41 32 -30 36 -12M-38 34C-40 50 -42 64 -40 80M38 34C40 50 42 64 40 80', l, 2.4) },
    pony: { ears: true, back: (h, d) => SKULL(h) + p('M22 -44C52 -48 62 -18 55 14C52 32 56 44 62 54C48 56 38 44 38 26C38 4 42 -18 22 -28Z', d) + s('M34 -36C48 -28 49 -4 46 18', h, 2.6), front: (h, d, l) => p(CAP, h) + s('M9 -33C14 -38 20 -42 27 -43M-4 -36C-14 -32 -24 -26 -31 -16', d, 1.8) + s('M-20 -39C-10 -46 4 -48 14 -45', l, 2.6) },
    bun: { ears: true, back: (h, d) => SKULL(h) + dot(0, -53, 16, 14, d) + s('M-9 -58C-5 -63 5 -63 9 -58', h, 2.4), front: (h, d, l) => p(CAP, h) + s('M9 -33C14 -38 20 -42 27 -43M-4 -36C-14 -32 -24 -26 -31 -16', d, 1.8) + s('M-20 -39C-10 -46 4 -48 14 -45', l, 2.6) },
  };

  const BODY = 'M-68 122C-70 92 -62 74 -40 67L-13 57H13L40 67C62 74 70 92 68 122Z';
  /** 服裝：c 是外衣、i 是內搭 */
  const WEAR = {
    suit: (c, i, skin) => p('M-13 56H13L20 60L17 86L2 122H-5L-17 86L-20 60Z', i) + p('M-12 54H12L0 70Z', skin)
      + p('M-13 55C-16 59 -17 62 -17 64L-6 80L0 70Z', lite(i, 0.6)) + p('M13 55C16 59 17 62 17 64L6 80L0 70Z', dark(i, 0.08)) + s('M-1 80V114', dark(i, 0.16), 1.6)
      + p('M-17 58C-22 60 -27 62 -30 64L-32 88L-22 90L-26 96L-8 122H-2C-8 104 -18 84 -17 58Z', lite(c, 0.14)) + p('M17 58C22 60 27 62 30 64L32 88L22 90L26 96L8 122H-2C8 104 18 84 17 58Z', dark(c, 0.22)),
    cardigan: (c, i, skin) => p('M-13 56H13L26 62C22 92 8 106 0 122H-4C-10 104 -22 90 -26 62Z', i) + p('M-11 50H11C11 55 14 57 17 58C13 74 -13 74 -17 58C-14 57 -11 55 -11 50Z', skin) + s('M-15.5 61C-11 73 11 73 15.5 61', dark(i, 0.12), 1.8)
      + p('M-20 58C-26 60 -28 63 -29 64C-26 88 -14 104 -7 122H-1C-6 102 -16 84 -20 58Z', lite(c, 0.14)) + p('M20 58C26 60 28 63 29 64C26 88 12 104 5 122H-1C4 102 16 84 20 58Z', dark(c, 0.22)) + dot(1, 113, 2.4, 2.4, lite(c, 0.55)),
    shirt: (c, i, skin) => p('M-13 54H13L0 73Z', skin) + s('M0 74V122', dark(c, 0.24), 1.8)
      + p('M-14 53C-18 58 -20 62 -20 66L-8 84L0 72Z', lite(c, 0.24)) + p('M14 53C18 58 20 62 20 66L8 84L0 72Z', lite(c, 0.1)) + dot(0, 90, 2, 2, i) + dot(0, 108, 2, 2, i),
    hoodie: (c, i, skin) => p('M-17 56H17L10 76Q0 82 -10 76Z', i) + p('M-11 50H11C11 54 13 56 15 57C12 71 -12 71 -15 57C-13 56 -11 54 -11 50Z', skin)
      + p('M-15 52C-33 55 -39 66 -34 78C-24 92 -8 92 0 86C-10 78 -17 68 -15 52Z', lite(c, 0.12)) + p('M15 52C33 55 39 66 34 78C24 92 8 92 0 86C10 78 17 68 15 52Z', dark(c, 0.14))
      + s('M-9 86V106M9 86V103', i, 2.6) + dot(-9, 107, 2, 2.6, i) + dot(9, 104, 2, 2.6, i),
    tee: (c, i, skin) => p('M-23 60C-19 82 19 82 23 60L13 56H-13Z', i) + p('M-11 50H11C11 55 14 56 18 57C14 76 -14 76 -18 57C-14 56 -11 55 -11 50Z', skin),
  };

  function glasses(kind) {
    const frame = '#3a3036', one = (m) => (kind === 'round' ? `<circle cx="${m * 14.5}" cy="1.5" r="11.4" fill="#ffffff" fill-opacity=".16" stroke="${frame}" stroke-width="2.4"/>` : `<rect x="${m * 14.5 - 11.6}" y="-7.5" width="23.2" height="18" rx="4.5" fill="#ffffff" fill-opacity=".16" stroke="${frame}" stroke-width="2.6"/>`);
    return one(-1) + one(1) + s('M-3 0Q0 -2.4 3 0M-26 -1L-33 -3M26 -1L33 -3', frame, 2.2);
  }

  /* ---------- 手：手腕在 (0, 0)、手指朝上，拇指在右側 ---------- */
  const HAND = {
    /** 張開的手掌；wide 是手指分開的程度 */
    open(skin, wide) {
      const e = dark(skin, 0.3), f = (d, w) => s(d, e, w + 2.2) + s(d, skin, w), x = (a, b) => n(a + b * wide);
      return f(`M-7.8 -19L${x(-9.5, -4.5)} -33`, 5.8) + f(`M7.6 -20L${x(8, 4)} -37.5`, 6.4) + f(`M-2.8 -21L${x(-3.4, -1.4)} -38.5`, 6.4) + f(`M2.6 -21L${x(2.6, 1.6)} -40.5`, 6.6)
        + f(`M6 -9Q13 -12 ${x(14.5, 3)} ${x(-23, 2)}`, 6.6) + dot(0, 0, 6.4, 6.4, skin) + p('M-6.4 0C-8 -5 -12.4 -9 -11.6 -20C-11 -25.5 10 -26 11 -20.5C11.8 -15 11 -9 6.4 0Z', skin) + s('M-7.6 -6C-10 -10 -11.6 -14 -11.2 -20', e, 1.1)
        + s('M5.4 -19.5C1 -17 -0.5 -11 1.6 -4.5M-8 -17.5Q-3 -14.6 2.4 -17.6', e, 1.2);
    },
    /** 伸出食指，其他手指收起來 */
    one(skin) {
      const e = dark(skin, 0.3), f = (d, w) => s(d, e, w + 2.2) + s(d, skin, w);
      return dot(0, 0, 6.4, 6.4, skin) + p('M-6.4 0C-8 -4 -12.4 -7 -12 -16C-11.6 -24 10.4 -25 11 -18C11.6 -11 10.4 -7 6.4 0Z', skin) + s('M-7.6 -4C-10 -7 -12.2 -11 -11.8 -17', e, 1.1)
        + f('M-8.8 -20.5L-8.4 -13.5', 5.6) + f('M-3 -22L-2.7 -14', 6) + f('M2.8 -22L2.9 -14', 6) + f('M7.4 -17L8 -40', 6.8) + s('M7.2 -16L6.8 -9', skin, 6.8) + f('M6.8 -5.5Q5 -11 -3.6 -10.8', 6.2) + s('M6 -5L4 0', skin, 6);
    },
    /** 托著下巴的手：手背朝前，食指貼著臉頰 */
    chin(skin) {
      const e = dark(skin, 0.3), f = (d, w) => s(d, e, w + 2.2) + s(d, skin, w);
      return f('M-6 -17L-8 -36', 6.4) + f('M7 -11Q14 -15 15.4 -23', 6.6) + dot(0, 0, 6.4, 6.4, skin) + p('M-6.4 0C-8 -5 -11.6 -8 -10.6 -17C-9.6 -24.5 9.6 -25.6 11 -18C11.8 -11 10 -5 6.4 0Z', skin) + s('M-7.6 -4C-9.6 -8 -10.8 -12 -10.4 -17', e, 1.1)
        + s('M-6 -17L-7.2 -28', skin, 6.4) + s('M8 -11.4Q11.4 -13.4 13 -17', skin, 6.6) + f('M-0.8 -20.4L-1 -13', 5.8) + f('M5 -20L4.8 -13', 5.6) + s('M-6 -9Q2 -6.4 8 -10', skin, 6);
    },
  };
  /** 手勢擺好時的位置（畫在左側，右側是鏡射）：手肘的 x、手腕、手的角度。全部在 x ±86 以內 */
  const ARMS = {
    point: { hand: 'one', from: -36, x: -42, y: 95, turn: -62 },
    open: { hand: 'open', wide: 0.35, from: -34, x: -42, y: 96, turn: -46 },
    remind: { hand: 'one', from: -50, x: -55, y: 80, turn: -4 },
    think: { hand: 'chin', from: -42, x: -11, y: 67, turn: 3 },
    wave: { hand: 'open', wide: 1, from: -56, x: -61, y: 68, turn: -6 },
  };
  /** up 是抬起的程度（0～1），beat 是隨語句輕點的程度，swing 是左右擺動的角度，side 是 1 時畫在右側 */
  function arm({ kind, up = 1, beat = 0, swing = 0, side = -1 }, wear, coat, inner, skin) {
    const A = ARMS[kind]; if (!A || up <= 0) return '';
    const x = n(A.from + (A.x - A.from) * up), y = n(A.y + (1 - up) * (168 - A.y) + beat * 3.5), lean = n((Math.atan2(A.x - A.from, 122 - A.y + 34) * 180) / Math.PI * up + swing * 0.25), bare = wear === 'tee', c = bare ? skin : lite(coat, 0.07), e = dark(bare ? skin : coat, 0.3);
    const sleeve = p(bare ? 'M-6.8 0C-9 10 -12 30 -13 130H13C12 30 9 10 6.8 0Z' : 'M-10.4 5C-13 30 -15 60 -16 130H16C15 60 13 30 10.4 5Z', c) + (bare ? s('M-6.8 1C-9 11 -12 31 -13 130M6.8 1C9 11 12 31 13 130', e, 1.3) : s('M-10.4 5C-13 30 -15 60 -16 130M10.4 5C13 30 15 60 16 130', e, 1.5) + p('M4 6L10.4 5C13 30 15 60 16 130H8C9 60 8 30 4 6Z', e, ' opacity=".35"'));
    const cuff = bare ? '' : wear === 'suit' ? p('M-9 -1.5Q0 1.5 9 -1.5L10 6H-10Z', inner) + s('M-9 -1.5Q0 1.5 9 -1.5', dark(inner, 0.2), 1.1) + s('M-10.6 5.4Q0 8.2 10.6 5.4', e, 1.5) : p('M-10 -1.5Q0 1.5 10 -1.5L11.4 8.5Q0 11.5 -11.4 8.5Z', wear === 'shirt' ? lite(coat, 0.2) : dark(coat, 0.1)) + s('M-11.4 8.5Q0 11.5 11.4 8.5M-10 -1.5Q0 1.5 10 -1.5', e, 1.2);
    const turn = n(A.turn * up + swing - beat * 5), drawn = `<g transform="translate(${x} ${y})"><g transform="rotate(${lean})">${sleeve}</g><g transform="rotate(${turn})"><g transform="scale(1.12)">${HAND[A.hand](skin, A.wide ?? 0)}</g></g><g transform="rotate(${lean})">${cuff}</g></g>`;
    // 內層的 svg 會裁掉身體下緣以外的部分，手從畫面外抬起來時才不會露出來
    return `<svg x="-100" y="-72" width="200" height="194" viewBox="-100 -72 200 194">${side > 0 ? `<g transform="scale(-1 1)">${drawn}</g>` : drawn}</svg>`;
  }

  /** pose 是這一刻的動作：lid 眼皮、talk 與 round 嘴型、arm 手勢；不給就是靜止的樣子 */
  return (k, base, pose = {}) => {
    const look = fullLook(k), lash = look.lash, skin = hex(look.skin, '#eac7a2'), hair = hex(look.hair, '#2b2524'), coat = hex(look.coat, '#477d83'), inner = hex(look.shirt, '#f6f2e6');
    const H = HAIR[look.style], wear = WEAR[look.wear], name = Object.hasOwn(FACES, base) ? base : '平常', E = FACES[name], shade = dark(skin, 0.16), deep = dark(hair, 0.2), shine = lite(hair, 0.16), fold = dark(coat, 0.22), red = mix(skin, '#e8604c', 0.42), calm = ` opacity="${name === '嚴肅' ? 0.25 : 0.6}"`;
    const body = p(BODY, coat) + p('M46 122C48 104 46 92 42 84C52 92 56 106 56 122Z', fold, ' opacity=".55"') + p('M-46 122C-48 104 -46 92 -42 84C-52 92 -56 106 -56 122Z', fold, ' opacity=".55"') + p('M40 67C62 74 70 92 68 122H60C61 96 54 78 36 66Z', fold, ' opacity=".5"');
    const neck = p('M-11 28H11V56C11 66 -11 66 -11 56Z', skin) + p('M-11 34Q0 46 11 36V46Q2 56 -11 44Z', shade);
    const ears = H.ears ? dot(-34, 3, 5.4, 8, skin) + dot(34, 3, 5.4, 8, shade) + s('M-35.5 0Q-32.5 3 -35 6.5', dark(skin, 0.32), 1.6) : '';
    const face = p(HEAD, skin) + p('M-32.5 -14C-32 -42 32 -42 32.5 -14C24 -13 14 -18 7 -26C0 -16 -16 -11 -32.5 -10Z', shade, ' opacity=".75"') + p('M32.8 -14C33.5 4 31 16 24 26C17 35 8 40 0 40C16 35 28 20 32.8 -14Z', shade, ' opacity=".7"') + dot(-22, 14, 6, 3.6, red, calm) + dot(22, 14, 6, 3.6, red, calm);
    return H.back(hair, deep) + neck + body + wear(coat, inner, skin) + ears + face + eye(-1, E, hair, lash, pose.lid) + eye(1, E, hair, lash, pose.lid) + s('M-1 8Q3 13 -1.5 14.5', dark(skin, 0.32), 2) + mouth(name, mix(skin, '#a8323c', 0.62), pose.talk, pose.round)
      + H.front(hair, deep, shine) + brow(-1, E, hair, lash) + brow(1, E, hair, lash) + (look.glasses ? glasses(look.glasses) : '') + (pose.arm ? arm(pose.arm, look.wear, coat, inner, skin) : '');
  };
})();

/** 說話時嘴型每秒更新的次數；人聲音量的取樣也用這個間隔 */
export const TALK_FPS = 15;
/** 用圖片的表情可以補上的部分 */
export const MOVES = { blink: '閉眼', shut: '閉嘴', small: '嘴巴微開', wide: '嘴巴張開', round: '嘟嘴' };
/** 用圖片的表情在這一刻要疊上去的圖；沒有準備的部分維持原圖 */
export const overlays = (moves, { lid, talk, round } = {}) => {
  const M = moves ?? {}, mouth = talk === undefined ? '' : !talk ? M.shut : (round && talk > 1 && M.round) || (talk > 2 ? M.wide ?? M.small : M.small ?? (talk > 1 ? M.wide : M.shut));
  return [lid && M.blink, mouth].filter(Boolean);
};
/** 用圖片的角色做手勢：畫在左側時手肘的位置，以及手完全降到畫面下方要移動的距離 */
const REACH = { point: [-19, 179, 62], open: [-28, 179, 66], remind: [-57, 176, 82], think: [-49, 180, 104], wave: [-57, 176, 98] };
/** 用圖片的表情所有可以附上的圖：臉部，以及每種手勢左右兩側的手臂與陰影 */
export const MOVE_KEYS = [...Object.keys(MOVES), ...Object.keys(REACH).flatMap((k) => ['l', 'r'].flatMap((s) => [`${k}-${s}`, `${k}-${s}-shade`]))];
export const hasArms = (moves) => !!moves && Object.keys(REACH).some((k) => moves[`${k}-l`]);
/** 用圖片的角色抬起的手臂，畫在角色圖片上面；沒有準備圖就回傳空字串 */
export function reach(moves, arm, url) {
  const side = arm?.side > 0 ? 1 : -1, key = `${arm?.kind}-${side > 0 ? 'r' : 'l'}`, up = arm?.up ?? 1, A = REACH[arm?.kind]; if (!A || !(up > 0) || !moves?.[key]) return '';
  const n = (v) => Number(v.toFixed(2)), beat = arm.beat ?? 0, pic = (f, more = '') => `<image href="${url(f).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)}" x="-100.06" y="-68" width="200.12" height="238.58"${more}/>`;
  // 內層的 svg 裁掉身體下緣以外的部分，手從畫面外抬起來時才不會露出來；左右留寬，揮手擺到最外側才不會切到手指；陰影留在身上，隨著手抬起變深
  return `<svg x="-120" y="-72" width="240" height="194" viewBox="-120 -72 240 194">${moves[`${key}-shade`] ? pic(moves[`${key}-shade`], ` opacity="${n(up)}"`) : ''}<g transform="translate(0 ${n((1 - up) * A[2] + beat * 3)}) rotate(${n(((arm.swing ?? 0) * 0.5 - beat * 2) * -side)} ${-side * A[0]} ${A[1]})">${pic(moves[key])}</g></svg>`;
}
/** 全身人物的高度與寬度，單位和半身相同：臉在 (0, 0)、下緣在 y 122 */
const TALL = 190, FEET = 122;
/** 這一刻要用的圖：選了姿勢就用姿勢的圖。全身人物的表情沒有圖時，用第一張有的圖，才不會變回半身的內建造型 */
export const picOf = (c, expression, pose) => {
  const P = pose ? c.poses?.find((x) => x.name === pose && x.image) : undefined, E = c.expressions.find((x) => x.name === expression);
  return P ?? (E?.image || c.body !== 'full' ? E : c.expressions.find((x) => x.image) ?? c.poses?.find((x) => x.image) ?? E);
};
/**
 * 角色的圖片要畫在哪裡。全身人物依每張圖實際有內容的範圍（fit）擺放：同樣大小的圖用同一個比例，換姿勢時人物才不會忽大忽小，
 * 而且腳底都站在同一條線上。w 是可以使用的寬度
 */
export function placeOf(c, pic, w = 110) {
  if (c.body !== 'full') return { x: -88, y: -68, width: 176, height: TALL, preserveAspectRatio: 'xMidYMax meet' };
  const F = pic.fit; if (!F) return { x: -w / 2, y: FEET - TALL, width: w, height: TALL, preserveAspectRatio: 'xMidYMax meet' };
  const same = [...c.expressions, ...(c.poses ?? [])].flatMap(({ image, fit }) => (image && fit && fit[0] === F[0] && fit[1] === F[1] ? [fit] : [])), most = (f) => Math.max(f(F), ...same.map(f));
  const left = most((a) => a[6] - a[2]), right = most((a) => a[4] - a[6]), k = Math.min(TALL / most((a) => a[5] - a[3]), w / (left + right)), n = (v) => Math.round(v * 1000) / 1000;
  return { x: n(((left - right) / 2 - F[6]) * k), y: n(FEET - F[5] * k), width: n(F[0] * k), height: n(F[1] * k), preserveAspectRatio: 'none' };
}
/** 有設定姿勢或全身的角色，才加上進場與換姿勢的動態；其他角色維持原樣 */
export const acts = (c) => c.body === 'full' || !!c.poses?.length;
/** 進場的長度，以及換姿勢前後各要多久 */
const ENTER = 560, DIP = 110, SETTLE = 340;
/**
 * 這一刻的姿勢與動態，只由時間決定。act 是 { pose, enter, from, turns }：pose 是開頭的姿勢；enter 表示從畫面旁邊走進來；
 * from 是前一個分鏡最後的樣子，開頭先接著它再換過來；turns 是途中換姿勢的時間。
 * 回傳 slide（1 在畫面外、0 到位）與以腳底為準的縮放 sx、sy
 */
export function actAt(ms, act) {
  const T = [...(act.from ? [{ at: DIP, pose: act.pose }] : []), ...(act.turns ?? [])], now = T.findLast((t) => t.at <= ms), next = T.find((t) => t.at > ms), r = (v) => Math.round(v * 10000) / 10000;
  const spring = (t, size) => (t < 0 || t >= 1 ? 0 : size * (1 - t) ** 2 * Math.cos(t * Math.PI * 1.6)), ease = (t) => t * t * (3 - 2 * t);
  let low = now ? spring((ms - now.at) / SETTLE, 0.07) : 0, slide = 0;
  if (next && next.at - ms < DIP) low = Math.max(low, 0.07 * ease(1 - (next.at - ms) / DIP));
  if (act.enter && ms < ENTER) slide = (1 - Math.max(0, ms) / ENTER) ** 3;
  if (act.enter && ms >= ENTER - 160) low += spring((ms - ENTER + 160) / 420, 0.035);
  return { ...(!now && act.from ? act.from : { pose: now?.pose ?? act.pose ?? '' }), slide: r(slide), sx: r(1 + low * 0.6), sy: r(1 - low) };
}
/** 名稱或代號都可以；沒有指定、「自動」回傳空字串，不認得回傳 null */
export const gestureOf = (x) => (!x || x === '自動' ? '' : Object.hasOwn(GESTURES, x) ? x : Object.keys(GESTURES).find((k) => GESTURES[k] === x) ?? null);
/** 沒有指定手勢時，依表情決定 */
export const autoGesture = (base) => ({ 思考: 'think', 嚴肅: 'remind' })[base] ?? 'open';
/**
 * 這一刻的動作，只由時間決定，同一個時間一定得到相同的結果。
 * speech 是正在說話的角色才有的 { from, to, talk, beats }：旁白起訖、嘴巴開合（每格一個 0～3）與每個語句開始的時間；
 * gesture 是代號，空字串表示自動；show 由動畫程式自己控制手抬起的程度
 */
export function poseAt(ms, { name, base, dur, speech, gesture = '', show, side = -1 }) {
  const mix32 = (h, c) => { const x = Math.imul(h ^ c, 0x9e3779b1); return (x ^ (x >>> 15)) >>> 0; }, seed = [...name].reduce((h, c) => mix32(h, c.codePointAt(0)), 7), pose = {};
  // 眨眼：每 2～5 秒一次，不同角色錯開；開頭與結尾不眨
  const turn = Math.floor((ms - 1300) / 3600), d = ms - 1300 - turn * 3600 - (mix32(seed, turn) % 1500);
  if (turn >= 0 && d >= 0 && d < 180 && ms < dur - 300) pose.lid = d < 45 || d >= 130 ? 0.55 : 1;
  const on = speech && ms >= speech.from && ms < speech.to, i = on ? Math.floor(((ms - speech.from) * TALK_FPS) / 1000) : -1;
  if (on) {
    pose.talk = Number(speech.talk[i] ?? 0);
    // 每個音換一次嘴型；聲音連著時約每 0.27 秒（一個字）換一次，不要一直是同一個形狀
    if (pose.talk) { let a = i; while (a > 0 && speech.talk[a - 1] > '0' && !(speech.talk[a] < speech.talk[a - 1] && speech.talk[a] < (speech.talk[a + 1] ?? '0'))) a--; pose.round = mix32(seed, a + Math.floor((i - a) / 4) * 4) % 10 < 3; }
  }
  const kind = gesture || (speech ? autoGesture(base) : 'none'); if (kind === 'none') return pose;
  const smooth = (a, b) => { const t = Math.min(1, Math.max(0, (ms - a) / (b - a))); return t * t * (3 - 2 * t); };
  let up = show;
  if (up === undefined) {
    const from = speech ? speech.from : 400, to = speech ? speech.to : dur, spans = [];
    if (kind === 'wave') spans.push([from, Math.min(to, from + 2800)]);
    else if (gesture || kind === 'think') spans.push([from, to]);
    // 自動：說一段話抬手、下一段放下，每段至少 2.6 秒，才不會一直舉著或上下太頻繁
    else { let at = from, lift = true; for (const b of [...speech.beats.filter((b) => b > from && b < to - 1500), to]) if (b - at >= 2600 || b === to) { if (lift) spans.push([at, b]); lift = !lift; at = b; } }
    up = spans.reduce((u, [a, b]) => Math.max(u, smooth(a - 150, a + 350) * (1 - (b >= dur ? 0 : smooth(b - 150, b + 300)))), 0);
  }
  up = Math.min(1, Math.max(0, up)); if (!up) return pose;
  const near = speech?.beats.findLast((b) => b <= ms && b > speech.from + 600), t = near === undefined ? 1 : (ms - near) / 420;
  pose.arm = { kind, up, side, beat: kind !== 'think' && kind !== 'wave' && t < 1 ? Math.round(Math.sin(Math.PI * t) * 100) / 100 : 0, swing: kind === 'wave' ? Math.round(Math.sin(ms / 130) * 14 * 10) / 10 : 0 };
  return pose;
}
