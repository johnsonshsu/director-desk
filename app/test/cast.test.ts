// 內建的 3D 角色：圖片齊全、舊設定只補一次、刪除後不會再出現
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { LibraryStore } from '../server/library.ts';
import { fitOf, patchOf, patchProblem } from '../shared/patch.ts';
import { ROOT } from '../server/place.ts';
import { castOf, planShots } from '../server/plans.ts';
import { ACTIONS, ART, artProblem, basePrompt, facePrompt, movePrompt, posePrompt } from '../shared/artprompt.ts';
import type { Project } from '../shared/types.ts';
import { bodyKey, bodyProblem, castDiff, castKind, facesOf, picsOf, poseText } from '../shared/voices.ts';
import { hasArms, MOVE_KEYS, MOVES, overlays, reach } from '../stage/figure.js';

test('內建 3D 角色', async () => {
  const d = await mkdtemp(join(tmpdir(), 'director-角色-')), open = async () => { const l = new LibraryStore(d, async () => d); await l.load(); return l; }, names = (l: LibraryStore) => l.library.characters.map((c) => c.name);
  try {
    const n = await open(); assert.deepEqual(names(n), ['阿光', '小波', '阿盾', '3D 阿光', '3D 小波', '3D 阿盾'], '2D 角色保留，而且排在前面');
    const pics = n.library.characters.slice(3).flatMap((c) => { assert.deepEqual(c.expressions.map((e) => e.name), ['平常', '微笑', '驚訝', '思考', '嚴肅']); return c.expressions.map((e) => e.image!); }), all = picsOf(n.library.characters);
    assert.deepEqual([...all].sort(), (await readdir(join(ROOT, 'characters'))).sort(), '附上的圖片都有用到，用到的都有附上');
    for (const f of all) { const b = await readFile(join(n.filesDir, f)); assert.equal(b.toString('latin1', 8, 12), 'WEBP', f); assert.ok(b.length < 200000, f); }
    assert.ok(n.library.characters.slice(0, 3).every((c) => c.expressions.every((e) => !e.image)));

    const [calm, smile, surprise] = n.library.characters[3].expressions; assert.deepEqual([calm.moves!.blink, calm.moves!.wide, smile.moves!.blink, smile.moves!.shut, surprise.moves!.shut], ['3d-guang-blink-calm.webp', '3d-guang-wide.webp', undefined, '3d-guang-smile-shut.webp', '3d-guang-shut.webp']);

    assert.ok(n.library.characters.slice(3).every((c) => c.expressions.every((e) => hasArms(e.moves) && MOVE_KEYS.every((k) => k in MOVES || e.moves![k]))), '每種手勢左右兩側都有'); assert.equal(smile.moves!['wave-r-shade'], '3d-guang-wave-r-shade.webp');
    // 刪除後不會再出現；圖片不見時會補回來
    await n.remove('characters', 'dun-3d'); await rm(join(n.filesDir, pics[0])); const again = await open(); assert.deepEqual(names(again), ['阿光', '小波', '阿盾', '3D 阿光', '3D 小波']); assert.ok((await stat(join(again.filesDir, pics[0]))).size > 0);

    // 舊設定：修改過的角色不動，已經自己匯入同名角色時不重複
    const { solid: _, ...old } = again.library, [a, b] = old.characters; await writeFile(join(d, 'library.json'), JSON.stringify({ ...old, characters: [{ ...a, desc: '自己改過' }, { ...b, id: 'mine', name: '3D小波' }] }));
    const o = await open(); assert.deepEqual(names(o), ['阿光', '3D小波', '3D 阿光', '3D 阿盾']); assert.equal(o.library.characters[0].desc, '自己改過'); assert.equal(o.library.characters[1].id, 'mine');

    // 上一版已經加入的 3D 角色，以及先前自己匯入的同一批圖，都補上眨眼與嘴型；自己補過的與其他圖片不動
    const S = n.library.characters[3], pickKeys = (m: object, face: boolean) => Object.fromEntries(Object.entries(m).filter(([k]) => k in MOVES === face)), face = (m: object) => pickKeys(m, true), arms = pickKeys(S.expressions[0].moves!, false), bare = (c: typeof S) => ({ ...c, expressions: c.expressions.map(({ moves: _m, ...e }) => e) }), own = { ...bare(S), id: 'own', name: '自己的', expressions: [{ name: '平常', base: '平常', image: 'own.png' }, { name: '微笑', base: '微笑', image: '3d-guang-smile.webp', moves: { wide: 'mine.webp' } }] }; await writeFile(join(d, 'files/own.png'), 'x');
    await writeFile(join(d, 'library.json'), JSON.stringify({ ...o.library, solid: 1, characters: [bare(S), own] })); const u = await open(), [x, y] = u.library.characters; assert.deepEqual(names(u), ['3D 阿光', '自己的'], '刪除的角色不會再加入'); assert.deepEqual(x, S); assert.deepEqual([y.expressions[0].moves, y.expressions[1].moves], [undefined, { wide: 'mine.webp', ...arms }], '自己補的嘴型保留，加上手勢');
    // 上一版已經補過眨眼與嘴型的，只加上手勢；自己移除的嘴型不會加回來
    const prev = { ...S, expressions: S.expressions.map((e, i) => ({ ...e, moves: i ? face(e.moves!) : { blink: 'b.webp' } })) }; await writeFile(join(d, 'library.json'), JSON.stringify({ ...o.library, solid: 2, characters: [prev] })); const w = (await open()).library.characters[0]; assert.deepEqual(w.expressions[0].moves, { blink: 'b.webp', ...arms }); assert.deepEqual(w.expressions.slice(1), S.expressions.slice(1)); assert.deepEqual(castDiff(prev, S, []), ['眨眼、嘴型或手勢有修改']);
    assert.deepEqual(castDiff(bare(S), S, []), ['眨眼、嘴型或手勢有修改'], '專案會提示可以更新'); x.expressions[0].moves = undefined; await u.saveLibrary(); assert.equal((await open()).library.characters[0].expressions[0].moves, undefined, '只補一次，自己移除後不會再加');
  } finally { await rm(d, { recursive: true, force: true }); }
});

test('疊圖：說話時依開合選圖，沒有準備的部分維持原圖', () => {
  const M = { blink: 'b', shut: 's', small: 'm', wide: 'w', round: 'r' }, on = (m: object | undefined, talk?: number, round = false, lid = 0) => overlays(m, { talk, round, lid }).join('');
  assert.deepEqual([on(M), on(M, 0), on(M, 1), on(M, 2), on(M, 3), on(M, 3, true), on(M, 3, false, 1), on(M, undefined, false, 1)], ['', 's', 'm', 'm', 'w', 'r', 'bw', 'b']);
  assert.deepEqual([on({ wide: 'w' }, 0), on({ wide: 'w' }, 1), on({ wide: 'w' }, 2), on({ wide: 'w' }, 2, true), on({ small: 'm' }, 3), on(undefined, 3, false, 1), on({ blink: 'b' }, 3)], ['', '', 'w', 'w', 'm', '', '']);
});
test('自動取出不同的部分：只留改過的地方，雜點不算，差太多或沒有差別時說明原因', () => {
  const w = 300, h = 300, make = (f: (x: number, y: number) => number[] | null) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(f(x, y) ?? [0, 0, 0, 0], (y * w + x) * 4); return d; };
  const body = (x: number, y: number) => (x > 40 && x < 260 && y > 20 ? [220, 180, 150, 255] : null), mouth = (x: number, y: number) => x >= 130 && x < 170 && y >= 200 && y < 220;
  const a = make(body), b = make((x, y) => (mouth(x, y) ? [90, 20, 30, 255] : (x * 7 + y * 13) % 211 === 0 && body(x, y) ? [150, 120, 90, 255] : body(x, y))), p = patchOf(a, b, w, h), alpha = (x: number, y: number) => p.data[(y * w + x) * 4 + 3];
  assert.equal(patchProblem(p.share), ''); assert.ok(p.share > 0.01 && p.share < 0.05, String(p.share)); assert.deepEqual([alpha(150, 210), alpha(131, 201), alpha(80, 80), alpha(5, 5)], [255, 255, 0, 0]); assert.equal(p.data[(210 * w + 150) * 4], 90);
  const edge = Array.from({ length: 40 }, (_, i) => alpha(170 + i, 210)); assert.ok(edge.some((v) => v > 20 && v < 230), '邊緣漸淡'); assert.ok(edge.every((v, i) => !i || v <= edge[i - 1]));
  assert.match(patchProblem(patchOf(a, a, w, h).share), /看不出差別/); assert.match(patchProblem(patchOf(a, make((x, y) => body(x - 30, y - 40)?.map((v, i) => (i < 3 ? v - 60 : v)) ?? null), w, h).share), /差太多/);
});
test('選角頁的說明依實際有的圖片判斷', () => {
  const pic = (moves?: object) => ({ name: '平常', base: '平常', image: 'a.png', ...(moves && { moves }) }), own = { name: '平常', base: '平常' }, say = (name: string, ...expressions: object[]) => { const k = castKind({ name, expressions } as Parameters<typeof castKind>[0]); return `${k.name}：${k.can}`; };
  assert.deepEqual([say('甲', own), say('甲', pic()), say('3D 甲', pic({ blink: 'b', wide: 'w' })), say('甲', pic({ blink: 'b' })), say('甲', pic({ wide: 'w' }), pic()), say('甲', own, pic()), say('甲', own, pic({ blink: 'b', wide: 'w' })), say('3D 甲', pic({ blink: 'b', wide: 'w', 'open-l': 'o' }))],
    ['2D 動畫角色：會眨眼、動嘴、做手勢', '圖片角色：可換表情，人物不會動', '3D 圖片角色：會眨眼、動嘴，沒有手勢', '圖片角色：會眨眼，沒有手勢', '圖片角色：部分表情會動嘴，沒有手勢', '2D 與圖片混用：用圖片的表情不會動', '2D 與圖片混用：用圖片的表情會眨眼、動嘴，但沒有手勢', '3D 圖片角色：會眨眼、動嘴、做手勢']);
});
test('圖片角色的手勢：依左右選圖，抬起、放下與擺動', () => {
  const M = { 'wave-l': 'l.webp', 'wave-l-shade': 's.webp', 'wave-r': 'r&.webp' }, on = (arm?: object) => reach(M, arm as Parameters<typeof reach>[1], (f) => `img:${f}`), move = (s: string) => /<g transform="translate\(0 (\S+)\) rotate\((\S+) (\S+) /.exec(s)!.slice(1).map(Number);
  assert.deepEqual([on(), on({ kind: 'none' }), on({ kind: 'think' }), on({ kind: 'wave', up: 0 }), reach(undefined, { kind: 'wave' }, String)], ['', '', '', '', ''], '沒有圖或還沒抬手時不畫');
  assert.deepEqual(on({ kind: 'wave' }).match(/img:[^"]+/g), ['img:s.webp', 'img:l.webp'], '陰影在手的下面'); assert.deepEqual(on({ kind: 'wave', side: 1 }).match(/img:[^"]+/g), ['img:r&#38;.webp']);
  assert.deepEqual(move(on({ kind: 'wave' })).slice(0, 2), [0, 0]); assert.ok(move(on({ kind: 'wave', up: 0.5 }))[0] > 40, '還沒抬到底時在下方'); assert.match(on({ kind: 'wave', up: 0.5 }), /opacity="0\.5"/);
  const a = move(on({ kind: 'wave', swing: 14 })), b = move(on({ kind: 'wave', swing: 14, side: 1 })); assert.equal(a[1], -b[1], '左右兩側的擺動相反'); assert.equal(a[2], -b[2]);
});

test('量出人物的範圍與腳底中央，並分辨有沒有去背', () => {
  const w = 100, h = 200, a = new Uint8ClampedArray(w * h * 4), box = (x0: number, y0: number, x1: number, y1: number) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) a[(y * w + x) * 4 + 3] = 255; };
  assert.equal(fitOf(a, w, h, [w, h]), null); box(40, 20, 80, 180); box(10, 30, 40, 34);
  assert.deepEqual(fitOf(a, w, h, [500, 1000]), { fit: [500, 1000, 50, 100, 400, 900, 300], solid: false }, '伸出去的東西不影響站的位置'); a.fill(255); assert.equal(fitOf(a, w, h, [w, h])!.solid, true);
});
test('全身與姿勢：檢查設定、列出圖片，說明寫出會做的事', () => {
  const pose = (name: string, image = 'p.png') => ({ name, use: '', image }), base = { name: '平常', base: '平常' }, c = { name: '小橘', body: 'full' as const, expressions: [base, { ...base, name: '微笑', image: 'e.png' }], poses: [pose('站立'), { ...pose('指示', 'q.png'), moves: { blink: 'b.webp', wide: 'w.webp' } }] };
  assert.deepEqual([bodyProblem(c), bodyProblem({ ...c, poses: [pose('a'), pose('a')] }) !== '', bodyProblem({ ...c, poses: [pose('')] }) !== '', bodyProblem({ body: 'full', expressions: [base] }) !== '', bodyProblem({ expressions: [base] })], ['', true, true, true, '']);
  assert.deepEqual(facesOf(c).map((e) => e.name), ['微笑']); assert.deepEqual(facesOf({ expressions: c.expressions }).length, 2); assert.deepEqual(picsOf([c]).sort(), ['b.webp', 'e.png', 'p.png', 'q.png', 'w.webp']);
  assert.deepEqual(castKind(c), { name: '全身圖片角色', can: '會眨眼、動嘴、換 2 種姿勢' }); assert.deepEqual(bodyKey({}), []); assert.equal(poseText({ expression: '微笑', pose: '站立', turns: [{ word: { pos: 0, text: '一' }, pose: '指示' }] }), '站立 → 指示');
});
test('AI 依適用時機挑姿勢：只收角色自己的姿勢與旁白裡有的詞', () => {
  const look = { skin: '#ffffff', hair: '#000000', coat: '#000000', shirt: '#ffffff', long: false }, who = { id: 'a', name: '小橘', role: '講師', desc: '', forbid: '', look, body: 'full', expressions: [{ name: '平常', base: '平常' }], poses: [{ name: '站立', use: '開場打招呼', image: 'a.png' }, { name: '指示', use: '解說畫面內容', image: 'b.png' }] };
  const s = { id: 'S01', narration: '大家好，今天要看這張圖。', layout: 'auto', chart: 'bar', visualType: 'animation', summary: '開場', note: '', overlayText: [], advice: null, characters: [], sources: [], sfx: [], storyboardStatus: 'pending', reason: '', durationMs: null, media: { voice: null, picture: null, clip: null } };
  const p = (c: object) => ({ type: '專業知識教學', goal: '', audience: '', shots: [s], chapters: [], assets: [], bounds: { never: [], free: [], rules: [] }, snapshot: { characters: [c], style: null, fonts: null } }) as unknown as Project, plan = planShots(p(who), { kind: 'plan', ids: ['S01'], note: '' });
  assert.match(plan.prompt, /站立（適用時機：開場打招呼）/); assert.match(plan.system, /依「適用時機」挑/); const item = JSON.stringify(plan.schema); assert.match(item, /"pose":\{"type":"string","enum":\["不指定","站立","指示"\]\}/);
  const page = (c: object) => ({ shots: [{ id: 'S01', summary: '開場', layout: 'animation', chart: 'bar', lines: [], why: '', idea: '人物走進來', lack: '', other: { layout: 'none', chart: 'bar', lines: [] }, file: '', characters: [{ name: '小橘', expression: '平常', gesture: '揮手', ...c }] }] }), cast = (c: object) => (plan.read(page(c) as never) as any).plans[0].characters[0];
  assert.deepEqual(cast({ pose: '站立', turns: [{ word: '今天要看', pose: '指示' }, { word: '沒有的詞', pose: '站立' }, { word: '這張圖', pose: '跳舞' }] }), { characterId: 'a', expression: '平常', pose: '站立', turns: [{ word: { pos: 4, text: '今天要看' }, pose: '指示' }] });
  assert.deepEqual(cast({ pose: '跳舞', turns: [] }), { characterId: 'a', expression: '平常', gesture: 'wave' });
  const { poses: _p, body: _b, ...plain } = who, old = planShots(p(plain), { kind: 'plan', ids: ['S01'], note: '' }); assert.doesNotMatch(old.system + old.prompt + JSON.stringify(old.schema), /姿勢|turns/, '沒有姿勢時不增加說明');
});
test('AI 簡寫角色名稱時，對應到專案選用的角色', () => {
  const cast = (...L: [string, string][]) => ({ snapshot: { characters: L.map(([name, role], i) => ({ id: `c${i}`, name, role })) } }) as any, who = (p: any, name: unknown) => castOf(p, name)?.name;
  const three = cast(['3D 阿盾', '講解員'], ['3D 小波', '解說員']);
  assert.deepEqual(['3D 小波', '小波', '3D小波', '小波（解說員）', '解說員', '阿盾'].map((n) => who(three, n)), ['3D 小波', '3D 小波', '3D 小波', '3D 小波', '3D 小波', '3D 阿盾']);
  assert.deepEqual(['阿光', '', ' ', '3D', undefined].map((n) => who(three, n)), Array(5).fill(undefined), '認不出來就不猜');
  const both = cast(['小波', '提問者'], ['3D 小波', '解說員'], ['3D 阿光', '解說員']);
  assert.deepEqual(['小波', '3D小波', '解說員'].map((n) => who(both, n)), ['小波', '3D 小波', undefined], '完全相同的優先；有兩個符合時不猜');
});

test('製作角色圖片的提示詞：帶入設定，其他姿勢以基本圖為準', () => {
  const c = { name: '小橘', role: '講解員', desc: '橘色圓帽、橘色外套', forbid: '不可更換外套顏色', gender: 'female' as const, body: 'full' as const }, half = { ...c, body: undefined, gender: 'any' as const };
  assert.deepEqual([artProblem({ name: ' ', desc: 'x' }), artProblem({ name: '小橘', desc: ' ' }).slice(0, 3), artProblem(c)], ['請先填寫名稱', '請先在', '']);
  const all = [basePrompt(c, ART), ...ACTIONS.map((a) => posePrompt(c, ART, a)), facePrompt(c, ART, '驚訝')];
  for (const t of all) { for (const k of ['小橘', c.desc, c.forbid, '1024 × 1536', '鞋底', '背景完全透明', '不可像任何真實人物', '不要文字', '嘴巴閉著', '3D 卡通角色', '2～3 頭身']) assert.ok(t.includes(k), `${k}\n${t}`); assert.doesNotMatch(t, /undefined|。。|【[^】]+】\n(?:\n|$)/); }
  assert.match(all[0], /^請產生一張圖片：教學影片使用的原創角色「小橘」，女性，講解員。/); assert.match(all[1], /以角色「小橘」的基本圖為準[^\n]*只改變姿勢/); assert.match(all.at(-1)!, /只改變表情/);
  const h = basePrompt(half, { kind: '2d', build: 'normal' }); assert.match(h, /1024 × 1024[^\n]*上半身/); assert.match(h, /2D 卡通插畫/); assert.match(h, /6 頭身/); assert.doesNotMatch(h, /3D 卡通|不分性別|鞋底/);
  assert.match(posePrompt(c, ART, { name: '拿放大鏡', how: '' }), /【姿勢】\n拿放大鏡。/, '自己新增的動作直接用名稱');
  for (const k of ['blink', 'shut', 'small', 'wide', 'round'] as const) assert.match(movePrompt('拿指示棒', k), k === 'blink' ? /拿指示棒[^\n]*雙眼[\s\S]*除了眼睛以外/ : /拿指示棒[^\n]*嘴巴[\s\S]*除了嘴巴以外/);
  assert.equal(new Set(ACTIONS.map((a) => a.name)).size, ACTIONS.length); assert.ok(ACTIONS.every((a) => a.name.length <= 40 && a.use && a.how));
});
