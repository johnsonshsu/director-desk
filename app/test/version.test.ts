// 專案版本：建立、比較、還原，以及檔案不重複存放、不被覆蓋
import assert from 'node:assert/strict';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { VersionDiff, VersionInfo } from '../shared/types.ts';
import { call, clip, deny, dir, get, make, ok, op, P, restart, spec } from './studio.ts';

const list = () => ok<VersionInfo[]>('GET', `${P}/versions`), save = async (name: string) => (await ok<VersionInfo[]>('POST', `${P}/version`, { name, note: '' }))[0], diff = (a: string, b: string) => ok<VersionDiff>('GET', `${P}/compare/${a}/${b}`), restore = (id: string) => ok('POST', `${P}/restore`, { id });
const voice = async (id: string) => ok('POST', `${P}/voice?shot=${id}&source=record`, await readFile(join(dir, 'v.wav'))), wavs = async (id: string) => (await readdir(join((await get()).path, 'shots', id))).filter((n) => n.endsWith('.wav')).sort();
const core = (p: Awaited<ReturnType<typeof get>>) => ({ name: p.name, bounds: p.bounds, chapters: p.chapters, finalized: p.finalized, snapshot: p.snapshot, shots: p.shots.map(({ media: { tracks: _t, ...media }, ...s }) => ({ ...s, media })) });
let first = '';

test('建立版本：只記錄設定，不複製檔案', async () => {
  await deny(`${P}/version`, { name: ' ' }, /請輸入版本名稱/);
  const p = await get(), v = await save('送審前'); first = v.id; assert.deepEqual([v.name, v.auto, v.same, v.shots], ['送審前', false, true, 3]);
  const names = await readdir(join(p.path, 'versions')); assert.deepEqual(names, [`${v.id}.json`]); assert.ok((await stat(join(p.path, 'versions', names[0]))).size < 60000);
  assert.deepEqual(await diff(first, 'now'), { project: [], shots: [], same: 3 });
});

test('比較：列出設定、分鏡與軌道的差異', async () => {
  await op({ op: 'finalize', on: false }); await op({ op: 'narration', id: 'S01', text: '改過的旁白。' }); await op({ op: 'pickStyle', id: 'notice' }); await op({ op: 'bounds', key: 'never', items: ['新規則'] });
  await voice('S01'); await op({ op: 'clip', id: 'S02', clip: clip({ start: 0, end: 3000 }) }); await op({ op: 'deleteShot', id: 'S03' }); await op({ op: 'addShot' });
  const d = await diff(first, 'now'), S = (id: string) => d.shots.find((s) => s.id === id)!, I = (id: string, n: string) => S(id).items.find((i) => i.name === n);
  assert.deepEqual(d.project.map((x) => x.name).filter((n) => ['風格', '不可跨過', '講稿'].includes(n)), ['不可跨過', '風格', '講稿']);
  assert.deepEqual([S('S01').state, S('S02').state, S('S03').state, S('S04').state], ['changed', 'changed', 'removed', 'added']);
  assert.deepEqual([I('S01', '旁白')!.before, I('S01', '旁白')!.after], ['第一段是動畫。', '改過的旁白。']); assert.match(I('S01', '人聲')!.after, /^v2/); assert.match(I('S02', '畫面')!.after, /^v\d/);
  const back = await diff('now', first); assert.deepEqual([back.shots.find((s) => s.id === 'S03')!.state, back.shots.find((s) => s.id === 'S04')!.state], ['added', 'removed']);
  await deny(`${P}/restore`, { id: 'nope' }, /找不到這個版本/); assert.equal((await call('GET', `${P}/compare/${first}/..%2Fx`)).status, 404);
});

test('還原：內容完全回來，還原前自動存一版，也能再回去', async () => {
  const now = await get(), r = await restore(first), L = await list();
  assert.deepEqual(r.shots.map((s) => [s.id, s.narration]), [['S01', '第一段是動畫。'], ['S02', ''], ['S03', '']]); assert.deepEqual([r.finalized, r.snapshot.style!.id, r.shots[0].media.voice!.version, r.shots[2].media.clip!.file], [true, 'flat', 1, 'pic.png']);
  assert.deepEqual((await diff(first, 'now')), { project: [], shots: [], same: 3 }); assert.equal(L.length, 2); assert.deepEqual([L[0].auto, L[0].name, L[0].note], [true, '還原前的內容', '還原到「送審前」之前自動儲存']);
  assert.equal(r.shots[0].media.tracks.voice.list.length, 2, '之後才錄的人聲仍在版本清單，可以切換');
  // 還原後新增的人聲不會覆蓋之後的版本
  const before = await readFile(join(r.path, 'shots/S01/voice.v2.wav')); await writeFile(join(dir, 'x'), before); await voice('S01'); assert.deepEqual(await wavs('S01'), ['voice.v1.wav', 'voice.v2.wav', 'voice.v3.wav']); assert.deepEqual(await readFile(join(r.path, 'shots/S01/voice.v2.wav')), before);
  const again = await restore(L[0].id); assert.deepEqual(core(again), core(now), '回到還原之前的內容'); assert.equal(again.shots[0].media.voice!.version, 2);
  const p = await op({ op: 'addShot' }); assert.equal(p.shots.at(-1)!.id, 'S05', '分鏡編號不重複使用');
});

test('還原到同樣的內容時不重複存版；影片檔與保護設定不受影響', async () => {
  await restore(first); const n = (await list()).length; assert.ok((await list()).find((v) => v.id === first)!.same, '還原後標示和目前相同'); await restore(first); assert.equal((await list()).length, n);
  await make({ target: 'film', spec: spec() }); const film = (await get()).renders.find((r) => r.target === 'film')!; await op({ op: 'privacy', keepAssets: true }); await op({ op: 'shot', id: 'S01', patch: { summary: '改' } });
  const p = await restore(first); assert.ok(p.renders.some((r) => r.file === film.file)); assert.ok(p.keepAssets, '素材不得上傳的設定不會被還原關掉'); assert.equal(p.renders.find((r) => r.file === film.file)!.stale, false, '還原後內容相同，影片仍是最新的');
});

test('有工作進行時不能還原；壞掉或較新的版本檔要說明；重新啟動後仍在', async () => {
  const p = await get(), t = await ok<{ id: string }>('POST', `${P}/render`, { target: 'film', spec: spec({ height: 2160 }) }); await deny(`${P}/restore`, { id: first }, /有工作正在進行/); await deny('templates/std-1/apply', { folder: p.folder, parts: ['style'] }, /有工作正在進行/); await ok('DELETE', `render/${t.id}`);
  const at = join(p.path, 'versions'), v = JSON.parse(await readFile(join(at, `${first}.json`), 'utf8')); await writeFile(join(at, '20200101-0000-aaaa.json'), JSON.stringify({ ...v, schema: 99 })); await writeFile(join(at, '20200101-0000-bbbb.json'), '{');
  await restart(); const L = await list(); assert.match(L.find((x) => x.id.endsWith('aaaa'))!.error!, /較新版/); assert.ok(L.find((x) => x.id.endsWith('bbbb'))!.error); assert.ok(L.some((x) => x.id === first && !x.error));
  await deny(`${P}/restore`, { id: '20200101-0000-aaaa' }, /較新版/); assert.deepEqual(core(await get()), core(p));
});
