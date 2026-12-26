// 角色的動作：眨眼、嘴型與手勢只由時間決定，嘴巴跟著人聲開合
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launch } from '../server/browser.ts';
import { AppError } from '../server/files.ts';
import { STAGE_HTML } from '../server/stage.ts';
import { lookOf, pictureHash } from '../server/tracks.ts';
import { talkOf, wavMs } from '../server/wav.ts';
import { stageConfig } from '../shared/timing.ts';
import type { Gesture, Project, Shot } from '../shared/types.ts';
import { actAt, figure, GESTURES, gestureOf, picOf, placeOf, poseAt, WEARS } from '../stage/figure.js';

const LOOK = { skin: '#eac7a2', hair: '#2b2524', coat: '#477d83', shirt: '#f6f2e6', long: false };
/** 依 level（每 1/15 秒一個音量）產生聲音檔 */
function wav(level: number[], channels = 1, rate = 24000): Buffer {
  const n = level.length * (rate / 15), b = Buffer.alloc(44 + n * 2 * channels);
  b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(channels, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2 * channels, 28); b.writeUInt16LE(2 * channels, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2 * channels, 40);
  for (let i = 0; i < n; i++) for (let c = 0; c < channels; c++) b.writeInt16LE(Math.round(Math.sin(i / 9) * level[Math.floor(i / (rate / 15))]), 44 + (i * channels + c) * 2);
  return b;
}
const shot = (o: Partial<Shot> = {}) => ({ id: 'S01', narration: '第一句話，第二句話。', layout: 'animation', chart: 'bar', visualType: 'animation', summary: '主題', note: '', overlayText: [], advice: null, characters: [{ characterId: 'a', expression: '平常' }], media: { voice: null, picture: { version: 2 } }, ...o }) as unknown as Shot;
const who = (id: string, name: string) => ({ id, name, look: LOOK, expressions: [{ name: '平常', base: '平常' }] });
const project = { snapshot: { characters: [who('a', '甲'), who('b', '乙')], style: { palette: {} }, fonts: null } } as unknown as Project;

test('嘴巴依聲音大小開合：停頓時閉上，和錄音音量、聲道無關', () => {
  const L = [0, 9000, 5000, 2000, 0, 0, 9000, 9000, 0];
  assert.equal(talkOf(wav(L)), '032100330'); assert.equal(talkOf(wav(L.map((v) => v / 6), 2, 48000)), '032100330'); assert.equal(wavMs(wav(L)), 600);
  assert.equal(talkOf(wav([0, 20, 20, 0])), '0000', '幾乎沒有聲音時不動嘴'); assert.throws(() => talkOf(Buffer.from('不是聲音檔')), AppError);
});
test('只有說話的角色動嘴；還沒有人聲時依推算的時間，標點停頓會閉嘴', () => {
  const c = stageConfig(project, shot(), 4000, { marks: [], auto: [], ms: 3000, talk: '0'.repeat(20) + '3'.repeat(25) }), at = (ms: number, name: string) => poseAt(ms, { name, base: '平常', dur: 4000, speech: c.speech?.name === name ? c.speech : null });
  assert.deepEqual([c.speech!.name, c.speech!.from, c.speech!.to, c.speech!.beats.length], ['甲', 400, 3400, 2]);
  assert.deepEqual([at(100, '甲').talk, at(1000, '甲').talk, at(2500, '甲').talk, at(3500, '甲').talk], [undefined, 0, 3, undefined]); assert.equal(at(2500, '乙').talk, undefined);
  assert.equal(stageConfig(project, shot({ characters: [{ characterId: 'b', expression: '平常' }] }), 4000, null).speech!.name, '乙'); assert.equal(stageConfig(project, shot({ narration: '' }), 4000, null).speech, undefined);
  const guess = stageConfig(project, shot(), 4000, null).speech!.talk; assert.match(guess, /^[1-3]+0+[1-3]+0*$/, '第一句、停頓、第二句');
});
test('眨眼：每 2～6 秒一次、每次很短，不同角色錯開，開頭與結尾不眨', () => {
  const blinks = (name: string) => { const out: number[] = []; for (let ms = 0, was = false; ms < 60000; ms += 10) { const on = !!poseAt(ms, { name, base: '平常', dur: 60000 }).lid; if (on && !was) out.push(ms); was = on; } return out; };
  const a = blinks('小波'), gap = a.slice(1).map((x, i) => x - a[i]); assert.ok(a.length >= 14 && a[0] >= 1300, String(a)); assert.ok(gap.every((g) => g > 2000 && g < 5200), String(gap)); assert.notDeepEqual(a, blinks('阿光'));
  const open = figure(LOOK, '平常'); assert.notEqual(figure(LOOK, '平常', { lid: 1 }), open); assert.equal(figure(LOOK, '平常', {}), open); assert.equal(figure(LOOK, '微笑', { lid: 1 }), figure(LOOK, '微笑'), '微笑時眼睛本來就瞇著');
});
test('手勢：自動依表情決定，可以指定或關閉，說完就放下', () => {
  const speech = { from: 400, to: 9400, talk: '', beats: [400, 2000, 4000, 7000] }, arm = (ms: number, o: Partial<Parameters<typeof poseAt>[1]> = {}) => poseAt(ms, { name: '甲', base: '平常', dur: 10000, speech, ...o }).arm;
  assert.deepEqual([arm(0), arm(1500)?.kind, arm(1500)?.up, arm(5500), arm(8500)?.up, arm(9900)], [undefined, 'open', 1, undefined, 1, undefined], '說一段抬手、下一段放下');
  assert.deepEqual([arm(5500, { base: '思考' })?.kind, arm(1500, { base: '嚴肅' })?.kind, arm(5500, { gesture: 'point' })?.up, arm(1500, { gesture: 'none' }), arm(1500, { speech: null }), arm(5500, { gesture: 'wave' })], ['think', 'remind', 1, undefined, undefined, undefined]);
  assert.equal(arm(5500, { gesture: 'point', show: 0.4 })?.up, 0.4); assert.equal(arm(1500, { show: 0 }), undefined);
  assert.deepEqual([gestureOf('揮手'), gestureOf('wave'), gestureOf('自動'), gestureOf(undefined), gestureOf('倒立'), gestureOf('toString')], ['wave', 'wave', '', '', null, null]);
  for (const kind of Object.keys(GESTURES) as Gesture[]) for (const wear of Object.keys(WEARS) as (keyof typeof WEARS)[]) for (const up of [0.01, 0.5, 1]) for (const side of [-1, 1]) { const svg = figure({ ...LOOK, wear }, '平常', { arm: { kind, up, side, beat: 0.5, swing: 7 } }); assert.doesNotMatch(svg, /NaN|undefined|\bid=|url\(/); assert.equal(svg === figure({ ...LOOK, wear }, '平常'), kind === 'none'); }
});
test('改手勢不必重做動畫，但之前的輸出會過期；沒有指定手勢的舊專案不受影響', () => {
  const a = shot(), b = shot({ characters: [{ characterId: 'a', expression: '平常', gesture: 'wave' }] }); assert.equal(pictureHash(a), pictureHash(b)); assert.equal(lookOf(a), 2); assert.notDeepEqual(lookOf(a), lookOf(b));
  assert.deepEqual(stageConfig(project, b, 4000, null).gestures, { 甲: 'wave' });
});
const FIT = [1000, 1500, 300, 300, 700, 1400, 500], tall = { ...who('a', '甲'), body: 'full', expressions: [{ name: '平常', base: '平常' }], poses: [{ name: '站立', use: '打招呼', image: 'a.png', fit: FIT }, { name: '指示', use: '解說', image: 'b.png', fit: [1000, 1500, 150, 280, 700, 1390, 500], moves: { blink: 'b1.webp' } }] };
const tallProject = (shots: Shot[]) => ({ shots, snapshot: { characters: [tall, who('b', '乙')], style: { palette: {} }, fonts: null } }) as unknown as Project, pick = (o: object = {}) => ({ characters: [{ characterId: 'a', expression: '平常', ...o }] }) as Partial<Shot>;
test('全身人物：換姿勢時一樣大、腳站在同一條線上，拿長的東西也不超出寬度', () => {
  const [a, b] = tall.poses.map((x) => placeOf(tall as never, x as never, 100)), foot = (p: typeof a, y: number) => p.y + (y / 1500) * p.height; assert.equal(a.width, b.width); assert.ok(Math.abs(foot(a, 1400) - 122) < 0.01 && Math.abs(foot(b, 1390) - 122) < 0.01);
  const x = (p: typeof a, v: number) => p.x + (v / 1000) * p.width; assert.ok(x(b, 150) >= -50.01 && x(b, 700) <= 50.01); assert.ok(Math.abs(x(a, 500) - x(b, 500)) < 0.01, '腳的位置不變');
  assert.deepEqual(placeOf(who('a', '甲') as never, { name: 'x', image: 'a.png' }), { x: -88, y: -68, width: 176, height: 190, preserveAspectRatio: 'xMidYMax meet' }, '半身維持原樣');
  assert.equal(picOf(tall as never, '平常', '指示')?.image, 'b.png'); assert.equal(picOf(tall as never, '平常')?.image, 'a.png', '沒有圖的表情用第一張圖'); assert.equal(picOf(tall as never, '平常', '沒有的姿勢')?.image, 'a.png');
});
test('進場與換姿勢：前一個分鏡沒有出場才走進來，同一個位置就接著換，並在指定的詞換姿勢', () => {
  const list = { layout: 'list', overlayText: ['甲', '乙'] } as Partial<Shot>, word = (text: string, pose: string) => ({ word: { pos: 0, text }, pose }), s1 = shot({ ...list, ...pick({ pose: '站立', turns: [word('第二句', '指示')] }) }), s2 = shot({ id: 'S02', ...list, ...pick({ pose: '站立' }) }), s3 = shot({ id: 'S03', ...pick({ pose: '指示' }) }), s4 = shot({ id: 'S04', layout: 'image', visualType: 'image' }), s5 = shot({ id: 'S05', ...list, ...pick({ pose: '站立', turns: [word('不在旁白', '指示'), word('第一句', '指示')] }) });
  const p = tallProject([s1, s2, s3, s4, s5]), act = (s: Shot) => stageConfig(p, s, 6000, null).acts?.['甲'], one = act(s1)!;
  assert.equal(one.enter, true); assert.equal(one.turns!.length, 1); assert.ok(one.turns![0].at > 1500 && one.turns![0].at < 4500, String(one.turns![0].at));
  assert.deepEqual(act(s2), { pose: '站立', from: { pose: '指示', expression: '平常' } }, '接著前一個分鏡最後的姿勢'); assert.deepEqual(act(s3), { pose: '指示', from: { pose: '站立', expression: '平常' } }, '純動畫的全身人物也由導演台擺放，位置相同'); assert.deepEqual(stageConfig(p, s3, 6000, null).tall, [{ name: '甲', expression: '平常' }]); assert.ok(!('tall' in stageConfig(p, s1, 6000, null))); assert.deepEqual(act(s5), { pose: '指示', enter: true }, '開頭就換的直接用，不在旁白的不換');
  const at = one.turns![0].at; assert.deepEqual([actAt(0, one).slide, actAt(1200, one).slide, actAt(at - 1, one).pose, actAt(at, one).pose], [1, 0, '站立', '指示']); assert.ok(actAt(at, one).sy < 0.95 && actAt(at + 500, one).sy === 1);
  assert.equal(actAt(50, act(s2)!).pose, '指示'); assert.equal(actAt(200, act(s2)!).pose, '站立'); assert.equal(actAt(1000, act(s2)!).sy, 1);
  assert.ok(!('acts' in stageConfig({ ...project, shots: [s1] } as Project, s1, 6000, null)), '沒有姿勢的角色不變'); assert.deepEqual(Object.keys(stageConfig({ ...project, shots: [s1] } as Project, s1, 6000, null).characters[0]), ['name', 'look', 'expressions']);
  assert.equal(pictureHash(shot(pick())), pictureHash(shot(pick({ pose: '指示' }))), '改姿勢不必重做動畫'); assert.notDeepEqual(lookOf(shot(pick())), lookOf(shot(pick({ pose: '指示' }))));
});
test('動畫沙箱：角色自動有動作，分鏡指定的手勢優先，手朝向畫面中央且不超出範圍', async () => {
  const b = await launch();
  try {
    const page = await b.page(STAGE_HTML), J = JSON.stringify, draw = (body: string) => `export function draw(ms, { kit }) { return ${body}; }`, cfg = { ...stageConfig(project, shot(), 4000, null), fonts: { title: 'Arial', body: 'Arial', number: 'Arial' } };
    const at = async (body: string, ms: number, c: object = cfg) => { await page.eval(`director.load('a', ${J(draw(body))}, ${J(c)})`, 8000); return page.eval<string>(`director.source('a', ${ms})`, 4000); };
    const auto = await at(`kit.person('甲', '平常', 1660, 700, 2)`, 1500), still = await at(`kit.person('乙', '平常', 1660, 700, 2)`, 1500); assert.notEqual(auto, still); assert.equal(await at(`kit.person('甲', '平常', 1660, 700, 2)`, 1500), auto);
    assert.equal(await at(`kit.person('甲', '平常', 1660, 700, 2, { gesture: '指向畫面' })`, 1500, { ...cfg, gestures: { 甲: 'none' } }), await at(`kit.person('甲', '平常', 1660, 700, 2)`, 1500, { ...cfg, gestures: { 甲: 'none' } }));
    assert.match(await at(`kit.person('甲', '平常', 200, 700, 2)`, 1500), /scale\(-1 1\)/); assert.doesNotMatch(auto, /scale\(-1 1\)/);
    await assert.rejects(at(`kit.person('甲', '平常', 0, 0, 1, { gesture: '倒立' })`, 0), /沒有「倒立」這個手勢/);
    // 實際量出手的範圍
    for (const kind of ['point', 'open', 'remind', 'think', 'wave'] as const) for (const swing of kind === 'wave' ? [-14, 14] : [0]) {
      const x = await page.eval<number>(`(() => { const d = document.createElement('div'); d.innerHTML = ${J(`<svg viewBox="-200 -200 400 400" style="width:400px;height:400px;position:absolute;left:0;top:0">${figure(LOOK, '平常', { arm: { kind, swing } })}</svg>`)}; document.body.append(d); const r = [...d.querySelectorAll('svg svg path, svg svg ellipse')].map((e) => e.getBoundingClientRect().left - 200); d.remove(); return Math.min(...r); })()`, 4000);
      assert.ok(x > -90, `${kind} ${swing}：${x}`);
    }
  } finally { await b.close(); }
});
