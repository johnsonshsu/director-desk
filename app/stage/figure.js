// 內建角色的畫法。設定頁、分鏡預覽與動畫沙箱共用這一份，角色在每個地方都長得一樣。
// 臉部中心在 (0, 0)，臉寬約 74，身體下緣在 y = 122。畫面只由參數決定，不使用 id 與裁切，同一頁可以重複畫很多次
export const HAIRS = { crop: '平頭', short: '短髮', side: '旁分', curly: '短捲髮', bob: '及肩直髮', long: '長直髮', pony: '馬尾', bun: '包頭' };
export const WEARS = { suit: '西裝外套', cardigan: '針織外套', shirt: '襯衫', hoodie: '連帽上衣', tee: '圓領上衣' };
export const GLASSES = { round: '圓框', square: '方框' };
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
  function eye(m, E, hair, lash) {
    const x = m * 14.5, tip = (y) => (lash ? s(`M${n(x + m * 7.6)} ${y}L${n(x + m * 10.8)} ${n(y - 2.8)}`, LINE, 2.1) : '');
    if (E.smile) return s(`M${x - 7.5} 3.5Q${x} -6 ${x + 7.5} 3.5`, LINE, 3) + tip(3.2);
    const h = 7.2 * E.open, top = n(1 - h * 1.15), low = n(2 + h * 0.95), cx = n(x + E.dx), cy = n(1.4 + E.dy);
    return p(`M${x - 7.6} 2C${x - 6} ${top} ${x + 6} ${top} ${x + 7.6} 2C${x + 5} ${low} ${x - 5} ${low} ${x - 7.6} 2Z`, WHITE)
      + dot(cx, cy, E.r, E.r, mix(hair, '#4a2f22', 0.6)) + dot(cx, cy, n(E.r * 0.52), n(E.r * 0.52), '#1d1418') + dot(n(cx + 1.8), n(cy - 2), 1.6, 1.6, WHITE)
      + s(`M${x - 8} 1.6C${x - 6} ${n(top - 0.4)} ${x + 6} ${n(top - 0.4)} ${x + 8} 1.6`, LINE, lash ? 2.8 : 2.4) + tip(1);
  }
  function brow(m, E, hair, lash) {
    const x = m * 14.5, y = -13.5 + E.by - (m > 0 ? E.lift ?? 0 : 0), a = y + E.tilt * 0.9, b = y - E.tilt * 0.6;
    return s(`M${n(x - m * 8)} ${n(a + 1)}Q${n(x + m)} ${n(Math.min(a, b) - 2.2)} ${n(x + m * 8.5)} ${n(b + 1.6)}`, dark(hair, 0.2), lash ? 2.4 : 3.4);
  }
  function mouth(name, lip) {
    const inside = '#7c2530', tongue = '#e4707a', c = dark(lip, 0.2);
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

  return (k, base) => {
    const look = fullLook(k), lash = look.lash, skin = hex(look.skin, '#eac7a2'), hair = hex(look.hair, '#2b2524'), coat = hex(look.coat, '#477d83'), inner = hex(look.shirt, '#f6f2e6');
    const H = HAIR[look.style], wear = WEAR[look.wear], name = Object.hasOwn(FACES, base) ? base : '平常', E = FACES[name], shade = dark(skin, 0.16), deep = dark(hair, 0.2), shine = lite(hair, 0.16), fold = dark(coat, 0.22), red = mix(skin, '#e8604c', 0.42), calm = ` opacity="${name === '嚴肅' ? 0.25 : 0.6}"`;
    const body = p(BODY, coat) + p('M46 122C48 104 46 92 42 84C52 92 56 106 56 122Z', fold, ' opacity=".55"') + p('M-46 122C-48 104 -46 92 -42 84C-52 92 -56 106 -56 122Z', fold, ' opacity=".55"') + p('M40 67C62 74 70 92 68 122H60C61 96 54 78 36 66Z', fold, ' opacity=".5"');
    const neck = p('M-11 28H11V56C11 66 -11 66 -11 56Z', skin) + p('M-11 34Q0 46 11 36V46Q2 56 -11 44Z', shade);
    const ears = H.ears ? dot(-34, 3, 5.4, 8, skin) + dot(34, 3, 5.4, 8, shade) + s('M-35.5 0Q-32.5 3 -35 6.5', dark(skin, 0.32), 1.6) : '';
    const face = p(HEAD, skin) + p('M-32.5 -14C-32 -42 32 -42 32.5 -14C24 -13 14 -18 7 -26C0 -16 -16 -11 -32.5 -10Z', shade, ' opacity=".75"') + p('M32.8 -14C33.5 4 31 16 24 26C17 35 8 40 0 40C16 35 28 20 32.8 -14Z', shade, ' opacity=".7"') + dot(-22, 14, 6, 3.6, red, calm) + dot(22, 14, 6, 3.6, red, calm);
    return H.back(hair, deep) + neck + body + wear(coat, inner, skin) + ears + face + eye(-1, E, hair, lash) + eye(1, E, hair, lash) + s('M-1 8Q3 13 -1.5 14.5', dark(skin, 0.32), 2) + mouth(name, mix(skin, '#a8323c', 0.62))
      + H.front(hair, deep, shine) + brow(-1, E, hair, lash) + brow(1, E, hair, lash) + (look.glasses ? glasses(look.glasses) : '');
  };
})();
