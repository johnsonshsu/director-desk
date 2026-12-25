import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { camOf, cleanClip, clipProblem, enlarge, holdMs, lookAt, sourceAt, speedOf } from '../shared/clip.ts';
import { toWav } from '../server/azure.ts';
import { mixTo } from '../server/mix.ts';
import { baseGain, cueTimes, gainAt, measure, MUSIC_ALONE, MUSIC_UNDER, pinAt, SOUND, soundPlan } from '../shared/sound.ts';
import type { AudioItem, Clip, Palette, Shot } from '../shared/types.ts';

const base: Clip = { file: 'a.mp4', kind: 'video', width: 1280, height: 720, srcMs: 20000, sound: true, start: 1000, end: 5000, fit: 'hold', keepSound: false, zooms: [], marks: [] };
const area = { x: 0.4, y: 0.4, w: 0.2, h: 0.2 }, P = { ink: '#112233', bad: '#cc0000' } as Palette, db = (g: number) => 20 * Math.log10(g);
const info = { kind: 'video', width: 1280, height: 720, srcMs: 20000, sound: true } as const;

test('剪輯：範圍、停格、微調速度', () => {
  assert.equal(sourceAt(base, 6000, 2000), 3000); assert.equal(sourceAt(base, 6000, 5500), 5000, '停在最後一格'); assert.equal(holdMs(base, 6000), 2000); assert.equal(holdMs(base, 3000), -1000);
  const s = { ...base, fit: 'speed' as const }; assert.equal(speedOf(s, 3800).toFixed(3), '1.053'); assert.equal(speedOf(s, 9000), 0.9, '最多慢 10%'); assert.equal(speedOf(s, 1000), 1.1); assert.ok(Math.abs(holdMs(s, 4200)) < 1);
});
test('放大與標示：不超出畫面、時間到才出現、遮蓋在最上層', () => {
  const z = camOf({ x: 0.9, y: 0.95, w: 0.1, h: 0.05 }); assert.ok(z.x + z.w <= 1 && z.y + z.w <= 1 && z.w >= 0.15);
  const c: Clip = { ...base, zooms: [{ at: 1000, to: 3000, ...area }], marks: [{ kind: 'cover', text: '', at: 0, to: null, ...area }, { kind: 'text', text: '<b>', at: 500, to: 1500, ...area }] }, at = (t: number) => lookAt(c, 4000, t, P, 'x');
  assert.equal(at(500).w, 1); assert.equal(at(2000).w.toFixed(3), '0.200'); assert.ok(at(1200).w < 1 && at(1200).w > 0.2); assert.equal(at(3500).w, 1);
  assert.ok(!at(400).svg.includes('<text')); assert.ok(at(1000).svg.includes('&#60;b&#62;'), '文字不會變成標籤'); assert.ok(at(1000).svg.lastIndexOf('<rect') > at(1000).svg.indexOf('</text>'));
  assert.equal(enlarge(base, 1920), 1.5); assert.equal(Math.round(enlarge(c, 1920) * 10), 75);
});
test('剪輯設定的檢查', () => {
  const ok = (o: Partial<Clip>) => cleanClip({ ...base, ...o }, info), bad = (o: object, re: RegExp) => assert.throws(() => ok(o), re);
  assert.equal(ok({ end: 99999 }).end, 20000); assert.equal(ok({ width: 9 }).width, 1280, '檔案資訊以實際讀到的為準'); assert.equal(cleanClip({ ...base, keepSound: true }, { ...info, sound: false }).keepSound, false);
  bad({ start: 5000, end: 4000 }, /終點/); bad({ start: NaN }, /格式/); bad({ marks: [{ kind: 'text', text: ' ', at: 0, to: null, ...area }] }, /文字/); bad({ marks: [{ kind: 'svg', text: '', at: 0, to: null, ...area }] }, /種類/); bad({ zooms: [{ at: 0, to: 50, ...area }] }, /結束時間/);
  const s = (visualType: string, clip: Clip | null) => ({ visualType, media: { clip } }) as unknown as Shot; assert.equal(clipProblem(s('animation', null)), ''); assert.match(clipProblem(s('image', base)), /不是圖片/); assert.equal(clipProblem(s('screen_recording', base)), '');
});

const shot = (id: string, o: object = {}) => ({ id, narration: '', durationMs: 5000, visualType: 'animation', layout: 'animation', summary: '主', overlayText: [], characters: [], sfx: null, media: { voice: null, picture: null, clip: null, sound: SOUND }, ...o }) as unknown as Shot;
const audio = [{ id: 'm', file: 'm.mp3', seconds: 3 }, { id: 's', file: 's.wav', seconds: 0.5 }] as AudioItem[], music = { pick: { id: 'm', name: 'm' }, db: 0 };
const talk = (ms: number, stale = false) => ({ voice: { file: 'v.wav', ms, stale }, picture: null, clip: null, sound: SOUND });
test('混音：音樂從片頭到片尾只有一段，說話時壓低，片頭淡入、片尾淡出', () => {
  const L = [shot('S01'), shot('S02', { media: talk(3000) }), shot('S03'), shot('S04')], plan = soundPlan(L, audio, music), m = plan.filter((c) => c.kind === 'music'); assert.equal(m.length, 1);
  assert.deepEqual([m[0].at, m[0].loop, m[0].ms], [0, true, 20000]);
  const v = plan.find((c) => c.kind === 'voice')!, g = (t: number) => Math.round(db(gainAt(m[0].points, t))); assert.equal(g(2500), MUSIC_ALONE); assert.equal(g(v.at + 1500), MUSIC_UNDER); assert.equal(g(v.at + v.ms + 1000), MUSIC_ALONE);
  assert.equal(gainAt(m[0].points, 0), 0); assert.ok(gainAt(m[0].points, m[0].at + m[0].ms) < 1e-9); assert.deepEqual(m[0].points.map((x) => x.t), m[0].points.map((x) => x.t).sort((a, b) => a - b), '時間不倒退');
  assert.equal(soundPlan([shot('S01', { media: talk(3000, true) })], audio).length, 0, '過期的人聲不播放'); assert.equal(soundPlan([shot('S01')], audio, { pick: { id: '已刪除', name: '' }, db: 0 }).length, 0); assert.equal(soundPlan([shot('S01')], audio).length, 0, '沒有選音樂');
  const [low] = soundPlan(L, audio, { ...music, db: -6 }).filter((c) => c.kind === 'music'); assert.equal(Math.round(db(gainAt(low.points, 2500))), MUSIC_ALONE - 6);
});
test('混音：一個分鏡多個音效、各自的時間與音量、很短的影片', () => {
  const fx = soundPlan([shot('S01'), shot('S02', { sfx: [{ id: 's', name: '', db: -6, at: 1200 }, { id: 's', name: '', db: 0, at: 3000 }] })], audio); assert.deepEqual(fx.map((c) => [c.at, Math.round(db(c.points[0].g))]), [[6200, -6], [8000, 0]]);
  const [m] = soundPlan([shot('S01', { durationMs: 600, media: talk(100) })], audio, music).filter((c) => c.kind === 'music'); assert.ok(m.points.every((x, i, a) => !i || x.t >= a[i - 1].t));
  const loud = measure(48000, 48000, (i) => (i < 24000 ? Math.sin(i / 5) * 0.5 : 0)); assert.ok(Math.abs(loud.level + 9) < 0.3, '安靜的部分不列入平均'); assert.equal(Math.round(loud.peak), -6);
  assert.ok(Math.abs(db(baseGain('voice', loud)) + 11) < 0.3); assert.equal(baseGain('voice', { level: -Infinity, peak: -Infinity }), 0); assert.equal(Math.round(db(baseGain('voice', { level: -80, peak: -70 }))), 24);
});
test('音效跟著旁白的字：換了人聲、旁白前面加字都不會跑掉', () => {
  const narration = '天空是藍的，因為空氣散射藍光。', cue = { id: 's', name: '', db: 0 }, at = (n: string, ms: number, c: object) => cueTimes(shot('S01', { narration: n, durationMs: ms, sfx: [c] }))[0];
  const pos = narration.indexOf('散射'), c = { ...cue, at: 0, word: { pos, text: '散射', shift: 0 } }, slow = at(narration, 9000, c), fast = at(narration, 5000, c);
  assert.ok(slow > 400); assert.equal(at(`先看這裡。${narration}`, 9000, c) > slow, true, '前面多了字，跟著往後'); assert.ok(fast <= slow);
  assert.equal(at('完全不同的一句話。', 9000, { ...c, at: 2500 }), 2500, '那個詞不在了就用原本的時間');
  const s = shot('S01', { narration, durationMs: 9000 }); for (const ms of [0, 900, 2222, 5000]) assert.equal(at(narration, 9000, { ...cue, ...pinAt(s, ms) }), ms, '指定的時刻和播放的時刻相同'); assert.equal(pinAt(s, 0).word, undefined);
});
test('混音：音樂播完立即從頭接續到片尾，中間沒有空白', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'director-循環-')), rate = 48000, n = rate * 2;
  try {
    const pcm = Buffer.alloc(n * 2); for (let i = 0; i < n; i++) pcm.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 400 * i) / rate) * 8000), i * 2); await writeFile(join(dir, 'm.wav'), toWav(pcm, rate).wav);
    const plan = soundPlan([shot('S01', { durationMs: 6000 }), shot('S02', { durationMs: 5000 })], [{ id: 'm', file: 'm.wav', seconds: 2 }] as AudioItem[], music), out = join(dir, 'mix.wav');
    await mixTo(out, plan, 11000, () => join(dir, 'm.wav'), new AbortController().signal);
    const b = await readFile(out), rms: number[] = []; for (let t = 1; t < 9.4; t += 0.05) { let s = 0; const from = Math.round(t * rate); for (let i = from; i < from + 2400; i++) s += b.readFloatLE(44 + i * 8) ** 2; rms.push(Math.sqrt(s / 2400)); }
    assert.ok(Math.min(...rms) > Math.max(...rms) * 0.95, `音量忽大忽小：${Math.min(...rms)}～${Math.max(...rms)}`);
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5 }); }
});
test('混音：各分鏡的人聲檔名相同時，仍使用自己的聲音', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'director-混音-')), rate = 48000, hz: Record<string, number> = { S01: 300, S02: 500, S03: 700, S04: 900 }, name = (id: string) => (id === 'S02' ? 'voice.v2.wav' : 'voice.v1.wav');
  try {
    for (const id of Object.keys(hz)) { const pcm = Buffer.alloc(rate * 3 * 2); for (let i = 0; i < rate * 3; i++) pcm.writeInt16LE(Math.round(Math.sin((2 * Math.PI * hz[id] * i) / rate) * 8000), i * 2); await mkdir(join(dir, id)); await writeFile(join(dir, id, name(id)), toWav(pcm, rate).wav); }
    const plan = soundPlan(Object.keys(hz).map((id) => shot(id, { media: { voice: { file: name(id), ms: 3000, stale: false }, picture: null, clip: null, sound: SOUND } })), []), out = join(dir, 'mix.wav');
    await mixTo(out, plan, 20000, (c) => join(dir, c.shotId, c.file), new AbortController().signal);
    const b = await readFile(out), at = (i: number) => b.readFloatLE(44 + i * 8), heard = plan.map((c) => { const from = Math.round(((c.at + 1000) / 1000) * rate); let n = 0; for (let i = from; i < from + rate; i++) if (at(i) < 0 && at(i + 1) >= 0) n++; return Math.round(n / 10) * 10; });
    assert.deepEqual(heard, Object.values(hz));
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5 }); }
});
