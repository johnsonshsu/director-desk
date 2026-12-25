import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Ai } from '../server/ai.ts';
import { findBrowser } from '../server/browser.ts';
import { Credentials } from '../server/credentials.ts';
import { start } from '../server/main.ts';
import { LibraryStore } from '../server/library.ts';
import { NAMES, projectsHome } from '../server/place.ts';
import type { AppState, Job, Op, Project } from '../shared/types.ts';


const PREFIX = `DirectorDeskTest-S${process.pid}`, KEY = `sk-test-not-a-real-key-${process.pid}`;
let dir = '', app: Awaited<ReturnType<typeof start>>, replies: any[] = [], seen: any[] = [];
const fake = createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  const send = (code: number, v: unknown) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(v));
  if (req.headers['x-api-key'] !== KEY) return send(401, { error: { message: 'invalid' } });
  if (req.url?.startsWith('/v1/models')) return send(200, { data: [{ id: 'claude-opus-5-6', display_name: 'Claude Opus 5.6', capabilities: { structured_outputs: { supported: true } } }] });
  seen.push(JSON.parse(b)); const r = replies.shift(); send(r.status ?? 200, r.body);
});
const call = async (method: string, path: string, body?: unknown) => { const r = await fetch(`${app.origin}/api/${path}`, { method, headers: { 'x-director': '1', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json() as any }; };
const ok = async <T>(method: string, path: string, body?: unknown): Promise<T> => { const r = await call(method, path, body); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
const data = () => join(dir, 'data');

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'director-啟動-')); await mkdir(data());
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  // 舊版留下的設定：預設與個別工作都指定已經移除的月租
  await writeFile(join(data(), 'settings.json'), JSON.stringify({ schema: 1, projectsRoot: join(dir, '專案'), ai: { provider: 'claude-cli', model: 'opus', effort: '' }, tasks: { plan: { provider: 'codex-cli', model: 'x', effort: '' }, script: { provider: 'ollama', model: 'q', effort: '' } } }));
  app = await start({ dataDir: data(), credentialPrefix: PREFIX, apiBase: `http://127.0.0.1:${(fake.address() as AddressInfo).port}` });
});
after(async () => { await call('DELETE', 'key'); await app.close(); fake.close(); await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }); });

test('沒有月租連線，舊設定改回 API KEY', async () => {
  const s = await ok<AppState>('GET', 'state');
  assert.deepEqual(s.providers.map((p) => p.id), ['claude-api', 'ollama']);
  assert.equal(s.settings.ai.provider, 'claude-api'); assert.deepEqual(Object.keys(s.settings.tasks), ['script']);
  const r = await call('PATCH', 'settings', { ai: { provider: 'claude-cli', model: 'opus', effort: '' } });
  assert.ok(r.status >= 400, '不能把月租設回來');
});

test('更新後沿用原本的設定、金鑰與專案位置', async () => {
  assert.deepEqual(NAMES, { data: 'DirectorDeskStudent', keys: 'DirectorDeskStudent' });
  const v = join(dir, '影片'), old = join(v, '導演台學員版專案'); assert.equal(projectsHome(v), v);
  await mkdir(join(old, '不是專案'), { recursive: true }); assert.equal(projectsHome(v), v, '舊資料夾裡沒有專案時直接用影片資料夾'); assert.equal(projectsHome(v, old), v); assert.equal(projectsHome(v, join(dir, '自選')), join(dir, '自選')); assert.equal(projectsHome(v, join(dir, '別處/導演台專案')), join(dir, '別處/導演台專案'), '自己指定在別處的同名資料夾不動');
  // 存過的設定：換過去之後，自己再選回舊資料夾就不再更動；舊資料夾要留著
  const d = join(dir, '位置'), J = async () => JSON.parse(await readFile(join(d, 'settings.json'), 'utf8')), put = (o: object) => writeFile(join(d, 'settings.json'), JSON.stringify({ schema: 1, reviewer: '甲', ...o })), open = async () => { const l = new LibraryStore(d, async () => v); await l.load(); return l; };
  await mkdir(d); await put({ projectsRoot: old }); const l = await open(); assert.equal(l.settings.projectsRoot, v); assert.deepEqual([(await J()).projectsRoot, (await J()).reviewer], [v, '甲']); assert.ok((await stat(join(old, '不是專案'))).isDirectory());
  l.settings.projectsRoot = old; await l.saveSettings(); assert.equal((await open()).settings.projectsRoot, old);
  await put({ projectsRoot: old, modelsRoot: join(v, '模型') }); assert.equal((await open()).settings.projectsRoot, old, '影片資料夾裡有模型時不換，避免專案和模型放在一起');
  await mkdir(join(old, '甲')); await writeFile(join(old, '甲/project.json'), '{}'); assert.equal(projectsHome(v), old, '還有專案時，更新後要找得到'); await put({ projectsRoot: old }); assert.equal((await open()).settings.projectsRoot, old);
});

test('附上預設字體、授權清單與專案登記', async () => {
  const s = await ok<AppState>('GET', 'state'), f = s.library.fonts.find((x) => x.id === 'noto')!;
  assert.equal(f.file, 'noto-sans-tc.ttf'); assert.ok((await stat(join(data(), 'files', f.file))).size > 1e7);
  const L = await ok<any>('GET', 'licenses');
  for (const x of L.bundled) { assert.ok(x.files.length, x.name); for (const n of x.files) { const r = await fetch(`${app.origin}/files/license/${n}`); assert.equal(r.status, 200, n); assert.ok((await r.text()).length > 500, n); } }
  assert.notEqual((await fetch(`${app.origin}/files/license/index.json`)).status, 200); assert.notEqual((await fetch(`${app.origin}/files/license/..%2Fpackage.json`)).status, 200);
  // 同時建立兩個專案，兩個都要登記
  const P = await Promise.all(['甲', '乙'].map((name) => ok<Project>('POST', 'projects', { name, type: '專業知識教學' })));
  const reg = JSON.parse(await readFile(join(data(), 'projects.json'), 'utf8')); assert.deepEqual(reg.map((x: any) => x.path).sort(), P.map((p) => p.path).sort());
  for (const x of reg) assert.equal(JSON.parse(await readFile(join(x.path, 'project.json'), 'utf8')).createdAt, x.createdAt);
  assert.equal((await ok<any>('GET', 'ping')).busy, false);
});

test('第一次付費前要先同意；用 API KEY 上網找出處：暫停後接著查，次數有上限', async () => {
  await ok('PUT', 'key', { key: KEY }); await ok('PATCH', 'settings', { ai: { provider: 'claude-api', model: 'claude-opus-5-6', effort: 'medium' } });
  let p = await ok<Project>('POST', 'projects', { name: '出處', type: '專業知識教學' }); const at = `projects/${encodeURIComponent(p.folder)}`, op = (o: Op) => ok<Project>('POST', `${at}/op`, o);
  p = await op({ op: 'pasteScript', text: '天空是藍的。' });
  // 第一次付費前要先同意；沒有同意時，不論從哪裡開始都不會送出
  await op({ op: 'pickCharacters', ids: ['guang'], none: false }); await op({ op: 'pickStyle', id: 'flat' }); await op({ op: 'pickFonts', title: 'noto', body: 'noto', number: 'noto' }); await op({ op: 'finalize', on: true });
  const id = p.shots[0].id; await op({ op: 'shot', id, patch: { summary: '藍光', note: '', layout: 'animation' } }); await op({ op: 'statuses', ids: [id], status: 'approved' });
  for (const [path, body] of [['job', { kind: 'sources', id }], ['job', { kind: 'check' }], ['media', { kind: 'picture', ids: [id] }], ['media', { kind: 'check', ids: [id], look: true }], ['auto', { ids: [id], redo: true }]] as const) { const r = await call('POST', `${at}/${path}`, body); assert.equal(r.status, 409, `${path} ${JSON.stringify(r.data)}`); assert.match(r.data.error, /依用量計費/); }
  const keys = { get: async () => KEY } as unknown as Credentials, ask = { system: '', prompt: '', schema: {}, signal: AbortSignal.timeout(5000) }; await assert.rejects(new Ai(keys, () => '', app.origin).ask({ provider: 'claude-api', model: 'claude-opus-5-6', effort: 'medium' }, ask), /依用量計費/);
  assert.equal(seen.length, 0, '同意之前沒有送出任何請求'); await ok('PATCH', 'settings', { agreed: { paid: true } });
  const run = async (r: any[]) => { replies = r; seen = []; let j = await ok<Job>('POST', `${at}/job`, { kind: 'sources', id: p.shots[0].id }); while (j.state === 'running') { await new Promise((x) => setTimeout(x, 20)); j = await ok<Job>('GET', `jobs/${j.id}`); } return j; };
  const pause = { body: { stop_reason: 'pause_turn', content: [{ type: 'server_tool_use', id: 't1', name: 'web_search', input: { query: 'q' } }], usage: { output_tokens: 5 } } };
  const done = { body: { stop_reason: 'end_turn', content: [{ type: 'text', text: '查詢中' }, { type: 'text', text: JSON.stringify({ sources: [], summary: '' }) }], usage: { output_tokens: 7 } } };
  await run([pause, done]);
  assert.equal(seen.length, 2); assert.deepEqual(seen[0].tools.map((t: any) => t.type), ['web_search_20260318', 'web_fetch_20260318']); assert.ok(seen[0].tools.every((t: any) => t.max_uses === 6));
  assert.deepEqual(seen[1].messages.at(-1), { role: 'assistant', content: pause.body.content }, '暫停的內容要原樣送回');
  const long = await run(Array(9).fill(pause)); assert.equal(long.state, 'error'); assert.equal(seen.length, 5);
  const off = await run([{ status: 400, body: { error: { message: 'Web search is not enabled for this organization.' } } }]); assert.match(off.error!, /沒有開啟網頁搜尋/);
  assert.doesNotMatch(await readFile(join(p.path, 'project.json'), 'utf8'), /sk-test/);
});

test('只使用 Chrome，不改用 Edge', async () => {
  const pf = join(dir, 'pf'), edge = join(pf, 'Microsoft/Edge/Application/msedge.exe'), chrome = join(pf, 'Google/Chrome/Application/chrome.exe'), env = { 'ProgramFiles(x86)': pf } as NodeJS.ProcessEnv;
  await mkdir(join(edge, '..'), { recursive: true }); await writeFile(edge, '');
  assert.equal(findBrowser(env), undefined);
  await mkdir(join(chrome, '..'), { recursive: true }); await writeFile(chrome, ''); assert.equal(findBrowser(env), chrome);
});

test('由「導演台.exe」啟動：回報網址，標準輸入關閉就正常結束', async () => {
  const home = join(dir, 'child'), p = spawn(process.execPath, [join(import.meta.dirname, '../server/main.ts'), '--child'], { env: { ...process.env, DIRECTOR_DATA: home }, stdio: ['pipe', 'pipe', 'inherit'] });
  const url = await new Promise<string>((r) => p.stdout.setEncoding('utf8').on('data', (d: string) => { const m = /READY (\S+)/.exec(d); if (m) r(m[1]); }));
  assert.equal((await (await fetch(`${url}/api/ping`, { headers: { 'x-director': '1' } })).json() as any).app, 'director-desk');
  const end = new Promise((r) => p.on('exit', r)); p.stdin.end(); assert.equal(await end, 0);
  await assert.rejects(stat(join(home, 'running.json')), '結束後要移除執行紀錄');
});

test('啟動時讀取較慢，不會蓋掉剛存好的金鑰', async () => {
  let saved = '', slow: ((v: string) => void)[] = [];
  const box = new Credentials('假的', async (x) => { if (x.action === 'read') return new Promise<string>((r) => { slow.push(r); }); saved = x.action === 'write' ? x.secret! : ''; return ''; });
  const first = box.get('a'); await box.set('a', KEY); slow[0](''); assert.equal(await first, KEY); assert.equal(await box.get('a'), KEY); assert.equal(saved, KEY);
  const second = box.get('b'); await box.delete('b'); slow[1]('舊的'); assert.equal(await second, '', '剛刪除的金鑰也不會跑回來');
  // 啟動時的檢查比較慢，晚一步回來的舊結果不能蓋掉新結果
  const wait: ((v: string) => void)[] = [], ai = new Ai({ get: () => new Promise<string>((r) => { wait.push(r); }) } as unknown as Credentials, () => '', app.origin), p = ai.provider('claude-api');
  const old = ai.check('claude-api'), now = ai.check('claude-api'); wait[1](''); while (wait.length < 3) await new Promise((r) => setTimeout(r, 1)); wait[2](''); await now; assert.equal(p.state, 'none');
  p.state = 'ok'; p.keyTail = '1234'; wait[0](''); await old; assert.equal(p.state, 'ok'); assert.equal(p.keyTail, '1234');
});
