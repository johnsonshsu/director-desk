import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { AppState, Job, Op, Project } from '../shared/types.ts';

// 沒有任何設定時就是學員版：只開放 API KEY 與本機模型。版本在載入時決定，所以先清除設定再載入程式
delete process.env.DIRECTOR_EDITION;
const { start } = await import('../server/main.ts'), { findBrowser } = await import('../server/browser.ts'), { NAMES } = await import('../server/edition.ts');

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
  dir = await mkdtemp(join(tmpdir(), 'director-學員-')); await mkdir(data());
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  // 從自用版帶來的設定：預設與個別工作都指定月租
  await writeFile(join(data(), 'settings.json'), JSON.stringify({ schema: 1, projectsRoot: join(dir, '專案'), ai: { provider: 'claude-cli', model: 'opus', effort: '' }, tasks: { plan: { provider: 'codex-cli', model: 'x', effort: '' }, script: { provider: 'ollama', model: 'q', effort: '' } } }));
  app = await start({ dataDir: data(), credentialPrefix: PREFIX, apiBase: `http://127.0.0.1:${(fake.address() as AddressInfo).port}` });
});
after(async () => { await call('DELETE', 'key'); await app.close(); fake.close(); await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }); });

test('學員版沒有月租連線，舊設定改回 API KEY', async () => {
  const s = await ok<AppState>('GET', 'state');
  assert.equal(s.edition, 'student'); assert.deepEqual(s.providers.map((p) => p.id), ['claude-api', 'ollama']);
  assert.equal(s.settings.ai.provider, 'claude-api'); assert.deepEqual(Object.keys(s.settings.tasks), ['script']);
  const r = await call('PATCH', 'settings', { ai: { provider: 'claude-cli', model: 'opus', effort: '' } });
  assert.ok(r.status >= 400, '不能把月租設回來');
  assert.deepEqual([NAMES.data, NAMES.keys], ['DirectorDeskStudent', 'DirectorDeskStudent']);
  const as = (v: string) => execFileSync(process.execPath, ['--input-type=module', '-e', `console.log((await import(${JSON.stringify(new URL('../server/edition.ts', import.meta.url).href)})).EDITION)`], { env: { ...process.env, DIRECTOR_EDITION: v }, encoding: 'utf8' }).trim();
  assert.deepEqual([as('personal'), as('打錯字')], ['personal', 'student'], '只有明確指定才是自用版');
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

test('用 API KEY 上網找出處：暫停後接著查，次數有上限', async () => {
  await ok('PUT', 'key', { key: KEY }); await ok('PATCH', 'settings', { ai: { provider: 'claude-api', model: 'claude-opus-5-6', effort: 'medium' } });
  let p = await ok<Project>('POST', 'projects', { name: '出處', type: '專業知識教學' }); const at = `projects/${encodeURIComponent(p.folder)}`, op = (o: Op) => ok<Project>('POST', `${at}/op`, o);
  p = await op({ op: 'pasteScript', text: '天空是藍的。' });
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

test('學員版只找 Chrome；自用版才會改用 Edge', async () => {
  const pf = join(dir, 'pf'), edge = join(pf, 'Microsoft/Edge/Application/msedge.exe'), chrome = join(pf, 'Google/Chrome/Application/chrome.exe'), env = { 'ProgramFiles(x86)': pf } as NodeJS.ProcessEnv;
  await mkdir(join(edge, '..'), { recursive: true }); await writeFile(edge, '');
  assert.equal(findBrowser(env, true), undefined); assert.equal(findBrowser(env, false), edge);
  await mkdir(join(chrome, '..'), { recursive: true }); await writeFile(chrome, ''); assert.equal(findBrowser(env, true), chrome);
});

test('由「導演台.exe」啟動：回報網址，標準輸入關閉就正常結束', async () => {
  const home = join(dir, 'child'), p = spawn(process.execPath, [join(import.meta.dirname, '../server/main.ts'), '--child'], { env: { ...process.env, DIRECTOR_DATA: home }, stdio: ['pipe', 'pipe', 'inherit'] });
  const url = await new Promise<string>((r) => p.stdout.setEncoding('utf8').on('data', (d: string) => { const m = /READY (\S+)/.exec(d); if (m) r(m[1]); }));
  assert.equal((await (await fetch(`${url}/api/ping`, { headers: { 'x-director': '1' } })).json() as any).app, 'director-desk');
  const end = new Promise((r) => p.on('exit', r)); p.stdin.end(); assert.equal(await end, 0);
  await assert.rejects(stat(join(home, 'running.json')), '結束後要移除執行紀錄');
});
