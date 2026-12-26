import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { AppState, MediaTask, ModelsState, Op, Project } from '../shared/types.ts';
import { Credentials } from '../server/credentials.ts';
import { start } from '../server/main.ts';
import type { Catalog } from '../server/models.ts';

// 模型下載一律連到這裡的假伺服器，不會連到真正的來源
const KEY = `sk-test-not-a-real-key-${process.pid}`, PREFIX = `DirectorDeskTest-M${process.pid}`;
const small = Buffer.from('{"a":1}\n'), big = randomBytes(3_000_000);
let dir = '', app: Awaited<ReturnType<typeof start>>, replies: string[] = [], prompts: string[] = [], slow = false, corrupt = false, drop = false, ranges: string[] = [];
const fake = createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  if (req.url?.startsWith('/m/')) {
    const f = req.url.endsWith('config.json') ? small : big, a = Number(/bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0); if (a) ranges.push(req.headers.range!);
    res.writeHead(a ? 206 : 200, { 'content-length': f.length - a });
    for (let i = a; i < f.length; i += 100_000) { if (res.destroyed) return; const c = Buffer.from(f.subarray(i, i + 100_000)); if (corrupt) c[0] ^= 1; res.write(c); if (drop && f === big && i > 1_000_000) { drop = false; res.destroy(); return; } if (slow && f === big) await new Promise((r) => setTimeout(r, 40)); }
    res.end(); return;
  }
  const send = (v: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(v));
  if (req.url?.startsWith('/v1/models')) return send({ data: [{ id: 'claude-opus-5-6', display_name: 'Claude Opus 5.6', capabilities: { structured_outputs: { supported: true }, effort: { medium: { supported: true } } } }] });
  prompts.push(JSON.parse(b).messages[0].content);
  send({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ code: replies.shift() }) }], usage: { output_tokens: 1 } });
});
const call = async (method: string, path: string, body?: unknown) => { const r = await fetch(`${app.origin}/api/${path}`, { method, headers: { 'x-director': '1', ...(body && !(body instanceof Uint8Array) ? { 'content-type': 'application/json' } : {}) }, body: body instanceof Uint8Array ? body as BodyInit : body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json() as any }; };
const ok = async <T = Project>(method: string, path: string, body?: unknown): Promise<T> => { const r = await call(method, path, body); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
const P = (f: string) => `projects/${encodeURIComponent(f)}`, op = (f: string, o: Op) => ok('POST', `${P(f)}/op`, o);
const deny = async (path: string, body: unknown, pattern: RegExp) => { const r = await call('POST', path, body); assert.ok(r.status >= 400, '應該被擋下'); assert.match(r.data.error, pattern); };
const until = async (id: string, done: (m: ModelsState['models'][number]) => boolean) => { for (let i = 0; i < 400; i++) { const m = (await ok<ModelsState>('GET', 'models')).models.find((x) => x.id === id)!; if (done(m)) return m; await new Promise((r) => setTimeout(r, 25)); } throw new Error('等太久'); };
const task = async (f: string, body: object) => { let t = await ok<MediaTask>('POST', `${P(f)}/media`, body); while (t.state === 'running') { await new Promise((r) => setTimeout(r, 60)); t = (await ok<MediaTask[]>('GET', `${P(f)}/media`)).find((x) => x.id === t.id)!; } return t; };
/** 一秒 8000 取樣的測試音 */
const wav = (ms: number) => { const n = ms * 8, b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) b.writeInt16LE(Math.sin(i / 4) * 9000, 44 + i * 2); return b; };

let opts: Parameters<typeof start>[0];
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'director-媒體-'));
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`, git = createHash('sha1').update(`blob ${small.length}\0`).update(small).digest('hex'), sha = createHash('sha256').update(big).digest('hex');
  const m = (id: string, kind: 'tts' | 'asr') => ({ id, kind, name: id, use: '', lang: '', gpu: '', license: 'MIT', url: base, version: 'v1', base: `${base}/m/${id}/`, files: [{ path: 'config.json', size: small.length, hash: `git:${git}` }, { path: 'sub/model.bin', size: big.length, hash: `sha256:${sha}` }] });
  const rt = { lock: '', python: '3.12', check: 'import json', download: 1, installed: 1 };
  const catalog: Catalog = { models: [m('t1', 'tts'), m('a1', 'asr')], runtimes: { tts: rt, asr: rt }, uv: { url: `${base}/none`, size: 1, sha256: '' } };
  await mkdir(join(dir, 'data'));
  await writeFile(join(dir, 'data/settings.json'), JSON.stringify({ schema: 1, projectsRoot: join(dir, '專案'), ai: { provider: 'claude-api', model: 'claude-opus-5-6', effort: 'medium' }, agreed: { paid: true } }));
  opts = { dataDir: join(dir, 'data'), credentialPrefix: PREFIX, apiBase: base, catalog };
  app = await start(opts);
  await ok('PUT', 'key', { key: KEY });
});
after(async () => { await app.close(); fake.close(); await new Credentials(PREFIX).delete('claude-api'); await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

const python = (() => { try { return execFileSync('where.exe', ['python'], { encoding: 'utf8' }).split(/\r?\n/).find((x) => x && !x.includes('WindowsApps')); } catch { return undefined; } })();
test('模型：下載、暫停、重啟後續傳、核對、移除', { skip: !python && '這台電腦沒有 Python' }, async () => {
  // 執行環境先指定現有的 Python，這裡只測模型檔案
  await ok('POST', 'models/t1/link', { path: '', python });
  const root = (await ok<ModelsState>('GET', 'models')).root, bin = join(root, 't1/sub/model.bin');
  assert.equal((await stat(root).catch(() => null)), null, '按下下載前不會建立任何檔案');
  slow = true; await ok('POST', 'models/t1/download', {});
  assert.equal((await call('POST', 'models/t1/download', {})).status, 409, '不會重複下載');
  assert.equal((await call('PATCH', 'settings', { modelsRoot: join(dir, 'x') })).status, 409, '下載中不能更換位置');
  await until('t1', (m) => (m.progress?.done ?? 0) > 400_000);
  await ok('POST', 'models/t1/pause'); assert.equal((await until('t1', () => true)).state, 'paused');
  const half = (await stat(`${bin}.part`)).size; assert.ok(half > 0 && half < big.length);
  await app.close(); app = await start(opts);
  assert.equal((await until('t1', () => true)).state, 'paused', '重新啟動後仍可繼續');
  slow = false; drop = true; ranges = []; await ok('POST', 'models/t1/download', {});
  const m = await until('t1', (x) => x.state !== 'down'); assert.equal(m.state, 'ok', m.error); assert.equal(ranges[0], `bytes=${half}-`, '從中斷處接續'); assert.equal(ranges.length, 2, '連線中斷會自動接續');
  assert.ok((await readFile(bin)).equals(big)); assert.equal(m.ready, true);
  await writeFile(bin, 'x'); assert.equal((await until('t1', () => true)).state, 'broken', '檔案被改動會標示不完整');
  await writeFile(join(root, 't1/我的檔案.txt'), '保留');
  await ok('POST', 'models/t1/remove'); assert.deepEqual(await readdir(join(root, 't1')), ['我的檔案.txt'], '只刪除導演台下載的檔案');
  assert.ok(await stat(python!), '不會刪除使用者的 Python');
});
test('模型：核對不符、取消、使用現有資料夾', { skip: !python && '這台電腦沒有 Python' }, async () => {
  await ok('POST', 'models/a1/link', { path: '', python });
  corrupt = true; await ok('POST', 'models/a1/download', {}); let m = await until('a1', (x) => x.state !== 'down'); corrupt = false;
  assert.match(m.error, /核對不符/); assert.equal(m.ready, false);
  slow = true; await ok('POST', 'models/a1/download', {}); await until('a1', (x) => (x.progress?.done ?? 0) > 200_000); await ok('POST', 'models/a1/cancel'); slow = false;
  assert.equal(await stat(join((await ok<ModelsState>('GET', 'models')).root, 'a1')).catch(() => null), null, '取消後清掉未完成的檔案');
  const own = join(dir, '我的模型'); await mkdir(join(own, 'sub'), { recursive: true }); await writeFile(join(own, 'config.json'), small);
  await deny('models/a1/link', { path: own, python: '' }, /sub\/model\.bin（找不到）/);
  await writeFile(join(own, 'sub/model.bin'), big); await ok('POST', 'models/a1/link', { path: own, python }); m = await until('a1', () => true); assert.equal(m.state, 'ok'); assert.equal(m.linked, true);
  await ok('POST', 'models/a1/remove'); assert.equal((await stat(join(own, 'sub/model.bin'))).size, big.length, '不會刪除使用者指定的資料夾');
  assert.equal((await call('PATCH', 'settings', { modelsRoot: join(import.meta.dirname, '../models') })).status, 400, '模型不能放在程式資料夾');
});

const good = `export function draw(ms, { dur, palette: p, cue, kit: k }) {
  const t = k.seg(ms, cue('因為'), cue('因為') + 600);
  return '<rect width="1920" height="1080" fill="' + p.paper + '"/><circle cx="' + k.lerp(300, 1500, t) + '" cy="500" r="120" fill="' + p.main + '"/>' + k.text('藍光', 200, 200, { size: 80, fill: p.ink }) + k.person('阿光', '微笑', 1600, 836, 2);
}`;
test('從已審核的分鏡做到樣片通過', async () => {
  let p = await ok('POST', 'projects', { name: '樣片', type: '專業知識教學' }); const f = p.folder, m = `${P(f)}/media`, v = (id: string, b: Uint8Array) => call('POST', `${P(f)}/voice?shot=${id}&source=record`, b);
  await ok('PUT', 'library/characters', { ...(await ok<AppState>('GET', 'state')).library.characters.find((c) => c.id === 'guang')!, voice: { source: 'record', speaker: '' } });
  await op(f, { op: 'pickCharacters', ids: ['guang'], none: false }); await op(f, { op: 'pickStyle', id: 'flat' }); await op(f, { op: 'pickFonts', title: 'noto', body: 'noto', number: 'noto' });
  p = await op(f, { op: 'pasteScript', text: '天空是藍的，因為空氣散射藍光。\n\n第二段沒有動畫。' });
  for (const s of p.shots) await op(f, { op: 'shot', id: s.id, patch: { summary: '藍光', note: '藍光由左向右移動', layout: s.id === 'S01' ? 'animation' : 'screen' } });
  await deny(m, { kind: 'voice', ids: ['S01'] }, /還沒定稿/);
  await op(f, { op: 'finalize', on: true });
  await deny(m, { kind: 'picture', ids: ['S01'] }, /S01 還沒審核通過/);
  await deny(m, { kind: 'voice', ids: ['S01'] }, /自己錄音/);
  for (const s of p.shots) await op(f, { op: 'status', id: s.id, status: 'approved' });
  assert.equal((await ok<any[]>('GET', 'projects')).find((x) => x.folder === f).next, 'sample');
  await deny(`${P(f)}/op`, { op: 'passSound', on: true }, /配樂與音效還不能通過：S01、S02 還沒有人聲/);
  await deny(`${P(f)}/op`, { op: 'passSample', on: true }, /S01、S02 還沒有人聲；S01 還沒有動畫；S02 還沒有選擇螢幕錄影/);

  assert.equal((await v('S01', Buffer.from('not audio'))).status, 415); assert.equal((await v('S01', wav(100))).status, 400);
  assert.equal((await v('S01', wav(4000))).status, 200); p = (await v('S02', wav(2000))).data;
  const s1 = () => p.shots[0]; assert.equal(s1().media.voice!.ms, 4000); assert.equal(s1().storyboardStatus, 'approved', '加入人聲不影響分鏡審核');
  assert.equal((await fetch(`${app.origin}/files/shot/${encodeURIComponent(f)}/S01/voice.v1.wav`)).headers.get('content-type'), 'audio/wav');
  for (const x of ['mix.json', '..%2Fproject.json']) assert.equal((await fetch(`${app.origin}/files/shot/${encodeURIComponent(f)}/S01/${x}`)).status, 404);

  // 手動對齊
  const marks = (id: string, version: number, L: number[][]) => ({ op: 'marks', id, version, marks: L.map(([pos, at]) => ({ pos, at })) });
  await deny(`${P(f)}/op`, marks('S01', 1, [[0, 0]]), /「因為」還沒有標記/);
  await deny(`${P(f)}/op`, marks('S01', 1, [[0, 900], [6, 800]]), /必須晚於/);
  await deny(`${P(f)}/op`, marks('S01', 1, [[0, 0], [6, 9000]]), /超出聲音長度/);
  await deny(`${P(f)}/op`, marks('S01', 9, [[0, 0]]), /已經改變/);
  p = await op(f, marks('S01', 1, [[0, 50], [6, 1800]]) as Op); assert.equal(s1().media.voice!.marks.length, 2);

  // 語音工作失敗後，下一個工作要重新執行，不能沿用舊的錯誤
  if (python) {
    const own = join(dir, 'asr'); await mkdir(join(own, 'sub'), { recursive: true }); await writeFile(join(own, 'config.json'), small); await writeFile(join(own, 'sub/model.bin'), big); await ok('POST', 'models/a1/link', { path: own, python });
    const x = await task(f, { kind: 'align', ids: ['S01'] }), y = await task(f, { kind: 'align', ids: ['S01'] }); assert.equal(x.items[0].state, 'error'); assert.ok(x.ms > 20 && y.ms > 20, `${x.ms} ${y.ms}`);
    await ok('POST', 'models/a1/remove'); await deny(m, { kind: 'align', ids: ['S01'] }, /還沒安裝/);
  }

  // AI 動畫：語法錯、讀網路、卡死都會把原因退回；三次都無法執行就停止
  const bad = ['export function draw({', `export function draw() { fetch('http://127.0.0.1/'); return ''; } // ${'x'.repeat(40)}`, `export function draw() { while (true); } // ${'x'.repeat(40)}`];
  replies = [...bad, good]; prompts = [];
  let t = await task(f, { kind: 'picture', ids: ['S01'] }); assert.match(t.items[0].error, /執行太久/); assert.equal(prompts.length, 3); assert.match(prompts[2], /不可使用 fetch/);
  assert.equal((await ok('GET', P(f))).shots[0].media.picture, null, '無法執行就不存檔');
  replies = [good]; t = await task(f, { kind: 'picture', ids: ['S01'] }); assert.equal(t.items[0].state, 'done', t.items[0].error);
  p = await ok('GET', P(f)); assert.deepEqual(s1().media.picture!.cues, ['因為']); assert.equal(s1().media.picture!.model, 'Claude Opus 5.6');
  assert.match(prompts.at(-1)!, /2200:因為/, '提示詞使用手動對齊後的時間');
  const js = await fetch(`${app.origin}/files/shot/${encodeURIComponent(f)}/S01/picture.v1.js`); assert.match(js.headers.get('content-type')!, /text\/plain/); assert.match(js.headers.get('content-security-policy')!, /sandbox/);
  const sb = await fetch(`${app.origin}/stage`); assert.match(sb.headers.get('content-security-policy')!, /connect-src 'none'.*sandbox allow-scripts$/); await sb.text();

  // 螢幕錄影：剪好才能通過樣片，不影響分鏡審核
  await deny(`${P(f)}/op`, { op: 'passSample', on: true }, /S02 還沒有選擇螢幕錄影/);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=320x180:d=2', join(dir, 'rec.mp4')]); await ok('POST', `${P(f)}/asset?name=rec.mp4`, await readFile(join(dir, 'rec.mp4')));
  p = await op(f, { op: 'clip', id: 'S02', clip: { file: 'rec.mp4', kind: 'video', width: 0, height: 0, srcMs: 0, sound: false, start: 0, end: 2000, fit: 'hold', keepSound: false, zooms: [], marks: [] } }); assert.equal(p.shots[1].storyboardStatus, 'approved');

  // 留言與通過
  p = await op(f, { op: 'note', shotId: 'S01', offsetMs: 1234, text: '慢一點' }); assert.equal(p.sample.notes[0].offsetMs, 1234);
  p = await op(f, { op: 'passSample', on: true }); assert.ok(p.sample.passed && !p.sample.stale);
  // 配樂與音效：不使用音樂也能通過；音樂、音效、長度改變才要重新確認，還原後恢復通過
  const next = async () => (await ok<any[]>('GET', 'projects')).find((x) => x.folder === f).next, A = (await ok<AppState>('GET', 'state')).library.audio, song = A.find((a) => a.kind === 'music')!, pop = A.find((a) => a.kind === 'sfx')!;
  assert.equal(await next(), 'sound'); p = await op(f, { op: 'passSound', on: true }); assert.ok(p.soundPass.passed && !p.soundPass.stale); assert.equal('hash' in p.soundPass.passed!, false); assert.equal(await next(), 'export');
  p = await op(f, { op: 'music', music: { pick: { id: song.id, name: song.name }, db: 0 } }); assert.equal(p.soundPass.stale, true); assert.equal(await next(), 'sound'); p = await op(f, { op: 'music', music: { pick: null, db: 0 } }); assert.equal(p.soundPass.stale, false);
  p = await op(f, { op: 'sfx', items: [{ id: 'S01', cues: [{ id: pop.id, name: pop.name, db: 0, at: 0 }] }] }); assert.equal(p.soundPass.stale, true); p = await op(f, { op: 'sfx', items: [{ id: 'S01', cues: [] }] }); assert.equal(p.soundPass.stale, false);
  p = await op(f, { op: 'passSound', on: false }); assert.equal(p.soundPass.passed, null); p = await op(f, { op: 'passSound', on: true });
  p = await op(f, { op: 'handoff', next: '', unresolved: '' }); const md = await readFile(join(p.path, '接手文件.md'), 'utf8'); for (const x of ['S01 第 1.2 秒的留言：慢一點', '目前步驟：導出成片', '- 成片：尚未導出', '| S02 | 第 1 版，2 秒', 'rec.mp4', '| S01 | 第 1 版，4 秒，已手動對齊 | 第 1 版 |']) assert.ok(md.includes(x), x);
  p = await op(f, { op: 'moveShot', id: 'S01', to: 1 }); assert.equal(p.sample.stale, true, '順序改變後要重新確認'); p = await op(f, { op: 'moveShot', id: 'S01', to: 0 }); assert.equal(p.sample.stale, false);

  // 換錄音：舊標記留在舊版，新版要重新對齊，動畫不必重做
  p = (await v('S01', wav(5000))).data; assert.equal(p.soundPass.stale, true, '人聲長度改變'); assert.equal(s1().media.voice!.version, 2); assert.equal(s1().media.voice!.marks.length, 0); assert.equal(s1().media.picture!.stale, false); assert.equal(p.sample.stale, true);
  assert.equal(JSON.parse(await readFile(join(p.path, 'shots/S01/mix.json'), 'utf8')).voice.versions[0].marks.length, 2);
  // 改旁白：人聲與動畫都失效
  await op(f, { op: 'finalize', on: false }); p = await op(f, { op: 'narration', id: 'S01', text: '天空是藍的，因為空氣把藍光散開。' });
  assert.equal(s1().media.voice!.stale, true); assert.equal(s1().media.picture!.stale, true); assert.equal(p.shots[1].media.voice!.stale, false, '其他分鏡不受影響');
  p = await op(f, { op: 'deleteShot', id: 'S01' }); assert.equal(p.sample.notes.length, 0); assert.ok((await readdir(join(p.path, 'trash'))).some((x) => x.includes('S01')));
  assert.equal((await ok<AppState>('GET', 'state')).settings.voice.speaker, 'Breezy_female');
});
