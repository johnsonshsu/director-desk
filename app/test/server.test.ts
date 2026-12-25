import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { AppState, Job, JobInput, Op, Project } from '../shared/types.ts';
import { Credentials } from '../server/credentials.ts';
import { start } from '../server/main.ts';

// 測試只使用暫存資料夾、假的 AI 伺服器與專用的認證名稱，不碰使用者的資料
const PREFIX = `DirectorDeskTest-${process.pid}`, KEY = `sk-test-not-a-real-key-${process.pid}`;
let dir = '', app: Awaited<ReturnType<typeof start>>, replies: unknown[] = [], seen: any[] = [];
const fake = createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  const send = (code: number, v: unknown) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(v));
  if (req.headers['x-api-key'] !== KEY) return send(401, { error: { message: 'invalid' } });
  if (req.url?.startsWith('/v1/models')) return send(200, { data: [{ id: 'claude-opus-5-6', display_name: 'Claude Opus 5.6', capabilities: { structured_outputs: { supported: true }, effort: { low: { supported: true }, medium: { supported: true } } } }] });
  seen.push(JSON.parse(b));
  const r = replies.shift() as any;
  if (r?.status) return send(r.status, { error: { message: r.message } });
  send(200, { stop_reason: r?.stop ?? 'end_turn', content: [{ type: 'text', text: JSON.stringify(r?.data ?? r) }], usage: { output_tokens: 10 } });
});
const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const r = await fetch(`${app.origin}/api/${path}`, { method, headers: { 'x-director': '1', ...(body && !(body instanceof Uint8Array) ? { 'content-type': 'application/json' } : {}), ...headers }, body: body instanceof Uint8Array ? body as BodyInit : body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json() as any };
};
const ok = async <T = Project>(method: string, path: string, body?: unknown): Promise<T> => { const r = await call(method, path, body); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
const P = (f: string) => `projects/${encodeURIComponent(f)}`;
const op = (f: string, o: Op) => ok('POST', `${P(f)}/op`, o);
const deny = async (f: string, o: Op, pattern: RegExp) => { const r = await call('POST', `${P(f)}/op`, o); assert.ok(r.status >= 400, '應該被擋下'); assert.match(r.data.error, pattern); };
const job = async (f: string, input: JobInput, reply: unknown[]) => {
  replies = reply; seen = [];
  let j = await ok<Job>('POST', `${P(f)}/job`, input);
  while (j.state === 'running') { await new Promise((r) => setTimeout(r, 20)); j = await ok<Job>('GET', `jobs/${j.id}`); }
  return j;
};
const plan = (id: string, o = {}) => ({ id, visualType: 'animation', summary: '光穿過空氣', subject: '藍色光線', from: '左上角', to: '右側', how: '等速前進後散開', overlayText: [], characters: [], ...o });

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'director-測試 空格-'));
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  await mkdir(join(dir, 'data'));
  await writeFile(join(dir, 'data', 'settings.json'), JSON.stringify({ schema: 1, projectsRoot: join(dir, '影片專案'), ai: { provider: 'claude-api', model: 'claude-opus-5-6', effort: 'medium' } }));
  app = await start({ dataDir: join(dir, 'data'), credentialPrefix: PREFIX, apiBase: `http://127.0.0.1:${(fake.address() as AddressInfo).port}` });
});
after(async () => { await app.close(); fake.close(); await new Credentials(PREFIX).delete('claude-api'); await rm(dir, { recursive: true, force: true }); });

test('拒絕其他網頁與偽造網域的請求', async () => {
  assert.equal((await call('GET', 'state', undefined, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await fetch(`${app.origin}/api/state`)).status, 403, '沒有專用標頭');
  const status = await new Promise((r) => request(`${app.origin}/api/state`, { headers: { host: 'evil.example', 'x-director': '1' } }, (x) => { x.resume(); r(x.statusCode); }).end());
  assert.equal(status, 403, '偽造網域');
  assert.equal((await call('GET', `projects/${encodeURIComponent('..\\data')}`)).status, 400);
  assert.equal((await fetch(`${app.origin}/files/lib/${encodeURIComponent('..\\settings.json')}`)).status, 400);
  assert.equal((await fetch(`${app.origin}/files/project/x/${encodeURIComponent('../../data/settings.json')}`)).status, 400);
});

test('金鑰只存在認證管理員，畫面只拿得到末四碼', async () => {
  assert.equal((await ok<AppState>('POST', 'check/claude-api')).providers.find((p) => p.id === 'claude-api')!.state, 'none');
  const s = await ok<AppState>('PUT', 'key', { key: KEY }), p = s.providers.find((x) => x.id === 'claude-api')!;
  assert.equal(p.state, 'ok'); assert.equal(p.keyTail, KEY.slice(-4));
  assert.deepEqual(p.models[0].efforts, ['low', 'medium']);
  assert.ok(!JSON.stringify(s).includes(KEY));
  assert.equal(await new Credentials(PREFIX).get('claude-api'), KEY, '重新啟動後仍讀得到');
  for (const f of await readdir(join(dir, 'data'))) if (f.endsWith('.json')) assert.ok(!(await readFile(join(dir, 'data', f), 'utf8')).includes(KEY));
});

test('從新增專案做到分鏡全部審核', async () => {
  let p = await ok('POST', 'projects', { name: '天空為什麼是藍的？', type: '專業知識教學' });
  const f = p.folder, lib = (await ok<AppState>('GET', 'state')).library;
  assert.match(f, /^\d{4}-天空為什麼是藍的？$/);
  assert.match((await ok('POST', 'projects', { name: '天空為什麼是藍的？', type: '專業知識教學' })).folder, /\(2\)$/, '同名專案不互相覆蓋');
  await op(f, { op: 'pickCharacters', ids: ['guang'], none: false });
  await op(f, { op: 'pickStyle', id: 'flat' });
  await op(f, { op: 'pickFonts', title: 'noto', body: 'noto', number: 'noto' });

  // AI 草稿：數字沒列入查證清單會被退回重做
  const good = { chapters: [{ name: '結論', paragraphs: [{ text: '天空是藍的，因為空氣把陽光裡的藍光撒向四面八方。', claims: ['空氣散射藍光'] }, { text: '到了傍晚，陽光走的路大約是正午的 40 倍，所以剩下紅光。', claims: ['傍晚路徑約為正午的 40 倍'] }] }], notes: '' };
  const bad = structuredClone(good); bad.chapters[0].paragraphs[1].claims = [];
  let j = await job(f, { kind: 'draft', topic: '天空', audience: '', goal: '', seconds: 15, reference: '' }, [bad, good]);
  assert.equal(j.state, 'done', j.error); assert.equal(seen.length, 2); assert.match(seen[1].messages[0].content, /沒有列在 claims/);
  assert.equal(seen[0].output_config.effort, 'medium'); assert.match(seen[0].messages[0].content, /沒有出處的數字不得進入成片/, '每次都附上專案邊界');
  assert.equal((await ok('GET', P(f))).shots.length, 0, '接受之前不會寫入');
  p = await op(f, { op: 'applyJob', jobId: j.id });
  assert.deepEqual(p.shots.map((s) => s.id), ['S01', 'S02']);
  await deny(f, { op: 'applyJob', jobId: j.id }, /已經套用過/);

  // 改寫：編造數字會被退回；改寫期間人改過內容就不能套用
  j = await job(f, { kind: 'rewrite', id: 'S01', note: '' }, Array(3).fill({ text: '天空有 99% 是藍的。', why: '' }));
  assert.equal(j.state, 'error'); assert.match(j.error, /沒有的數字：99/);
  j = await job(f, { kind: 'rewrite', id: 'S01', note: '' }, [{ text: '空氣把藍光撒向四面八方，所以天空是藍的。', why: '更短' }]);
  await op(f, { op: 'narration', id: 'S01', text: '人工修改過的內容。' });
  await deny(f, { op: 'applyJob', jobId: j.id }, /已被修改/);

  await deny(f, { op: 'status', id: 'S01', status: 'approved' }, /還沒定稿/);
  await op(f, { op: 'finalize', on: true });
  await deny(f, { op: 'narration', id: 'S01', text: '偷改' }, /已定稿/);
  await deny(f, { op: 'deleteShot', id: 'S01' }, /已定稿/);
  assert.equal((await call('POST', `${P(f)}/job`, { kind: 'rewrite', id: 'S01', note: '' })).status, 409, '定稿後 AI 不能改寫');

  // AI 分鏡：範圍外的編號、清單外的表情、編造的數字都會被退回
  j = await job(f, { kind: 'plan', ids: ['S01', 'S02'], note: '' }, [
    { shots: [plan('S01'), plan('S02', { overlayText: ['77 倍'] })] },
    { shots: [plan('S01', { characters: [{ name: '阿光', expression: '大哭' }] }), plan('S02')] },
    { shots: [plan('S01', { characters: [{ name: '阿光', expression: '微笑' }] }), plan('S02', { overlayText: ['約 40 倍'] })] },
  ]);
  assert.equal(j.state, 'done', j.error); assert.match(seen[1].messages[0].content, /77/); assert.match(seen[2].messages[0].content, /大哭/);
  p = await op(f, { op: 'applyJob', jobId: j.id });
  assert.ok(p.shots.every((s) => s.storyboardStatus === 'pending'), 'AI 不能把分鏡改成已審核');
  await op(f, { op: 'status', id: 'S01', status: 'approved' });
  await deny(f, { op: 'status', id: 'S02', status: 'needs_changes' }, /原因/);

  // 數字求證
  await deny(f, { op: 'status', id: 'S02', status: 'approved' }, /「40」還沒填原文摘句/);
  let s = (await ok('GET', P(f))).shots[1].sources[0];
  const put = (o: object) => op(f, { op: 'sources', id: 'S02', sources: [{ ...s, url: 'https://en.wikipedia.org/wiki/Air_mass_(astronomy)', ...o, verifiedByHuman: true }] });
  p = await put({ quote: 'approximately 38 at the horizon' });
  assert.equal(p.shots[1].sources[0].verifiedByHuman, false, '儲存出處時不能順便標成已求證');
  await deny(f, { op: 'status', id: 'S02', status: 'approved' }, /出處寫的是 38/);
  await deny(f, { op: 'sources', id: 'S02', sources: [{ ...s, url: 'javascript:alert(1)' }] }, /http/);
  await put({ quote: 'approximately 40 at the horizon' });
  await deny(f, { op: 'status', id: 'S02', status: 'approved' }, /尚未由人確認/);
  p = await op(f, { op: 'verify', id: 'S02', sourceId: s.id, on: true });
  assert.ok(p.shots[1].sources[0].checkedAt);
  p = await op(f, { op: 'status', id: 'S02', status: 'approved' });
  assert.ok(p.shots.every((x) => x.storyboardStatus === 'approved'), '全部審核完成');

  // 內容改動後只退回被改的分鏡；移動順序不退回、編號不變
  p = await op(f, { op: 'moveShot', id: 'S02', to: 0 });
  assert.deepEqual(p.shots.map((x) => [x.id, x.storyboardStatus]), [['S02', 'approved'], ['S01', 'approved']]);
  p = await op(f, { op: 'shot', id: 'S01', patch: { summary: '改過的畫面' } });
  assert.deepEqual(p.shots.map((x) => x.storyboardStatus), ['approved', 'pending']);
  p = await op(f, { op: 'verify', id: 'S02', sourceId: s.id, on: false });
  assert.equal(p.shots[0].storyboardStatus, 'pending', '取消求證後不能維持已審核');

  // 全域設定更改不影響專案快照
  await ok('PUT', 'library/styles', { ...lib.styles[0], palette: { ...lib.styles[0].palette, main: '#000000' } });
  p = await ok('GET', P(f));
  assert.deepEqual(p.outdated, ['風格']); assert.equal(p.snapshot.style!.palette.main, '#3f97e8');
  assert.equal((await op(f, { op: 'refreshSnapshot' })).snapshot.style!.palette.main, '#000000');

  p = await op(f, { op: 'handoff', next: '確認 S01 的畫面', unresolved: '片頭音樂未定' });
  const md = await readFile(join(p.path, '接手文件.md'), 'utf8');
  for (const t of ['確認 S01 的畫面', '片頭音樂未定', '| S02 | 00:00–00:0', 'approximately 40 at the horizon', '**尚未求證**', '項說法尚未求證（', '沒有出處的數字不得進入成片']) assert.ok(md.includes(t), `接手文件缺少：${t}`);
  assert.equal(JSON.parse(await readFile(join(p.path, 'handoff.json'), 'utf8')).step, 'storyboard');
  assert.deepEqual((await readdir(p.path)).sort(), ['assets', 'handoff.json', 'project.json', 'renders', 'script.json', 'shots', 'snapshot', 'storyboard.json', 'trash', 'versions', '接手文件.md'].sort(), '沒有殘留暫存檔');
});

test('講稿編輯：貼上、拆段、刪除會留備份、章節', async () => {
  let p = await ok('POST', 'projects', { name: 'con', type: '工作宣導片' });
  const f = p.folder;
  p = await op(f, { op: 'pasteScript', text: '第一段文字。\n\n第二段前半，第二段後半。\n' });
  assert.equal(p.shots.length, 2);
  p = await op(f, { op: 'splitShot', id: 'S02', at: 6 });
  assert.deepEqual(p.shots.map((s) => [s.id, s.narration]), [['S01', '第一段文字。'], ['S02', '第二段前半，'], ['S03', '第二段後半。']]);
  p = await op(f, { op: 'deleteShot', id: 'S02' });
  assert.equal((await readdir(join(p.path, 'trash'))).length, 1);
  p = await op(f, { op: 'addShot' });
  assert.equal(p.shots.at(-1)!.id, 'S04', '編號不重複使用');
  await deny(f, { op: 'chapters', items: p.chapters.slice(1) }, /還有分鏡/);
  p = await op(f, { op: 'moveShot', id: 'S01', to: 1 });
  assert.deepEqual(p.shots.map((s) => s.id), ['S03', 'S01', 'S04']);
  await Promise.all(Array.from({ length: 12 }, (_, i) => op(f, { op: 'bounds', key: 'rules', items: [`規則 ${i}`] })));
  assert.equal((await Promise.all(Array.from({ length: 5 }, () => op(f, { op: 'addShot' })))).length, 5);
  assert.equal(new Set((await ok('GET', P(f))).shots.map((s) => s.id)).size, 8, '同時新增不會互相覆蓋');
});

test('較新版或損壞的專案不會被寫壞', async () => {
  const p = await ok('POST', 'projects', { name: '新版', type: '工作宣導片' }), file = join(p.path, 'project.json');
  const newer = (await readFile(file, 'utf8')).replace('"schema": 1', '"schema": 99');
  await writeFile(file, newer);
  await deny(p.folder, { op: 'addShot' }, /較新版/);
  assert.equal(await readFile(file, 'utf8'), newer);
  await writeFile(file, '{壞掉');
  const list = await ok<any[]>('GET', 'projects');
  assert.match(list.find((x) => x.folder === p.folder).error, /損壞/);
  assert.ok(list.length > 1, '一個專案損壞不影響其他專案');
});

test('匯入檔案：檢查內容、擋下執行檔', async () => {
  const p = await ok('POST', 'projects', { name: '素材', type: '工作宣導片' }), up = (path: string, b: Uint8Array) => call('POST', path, b);
  const png = Buffer.from('89504e470d0a1a0a0000', 'hex');
  const r = await up('upload/image?name=a.png', png); assert.equal(r.status, 200);
  const g = await fetch(`${app.origin}/files/lib/${r.data.file}`); assert.equal(g.status, 200); assert.match(g.headers.get('content-security-policy')!, /sandbox/); await g.arrayBuffer();
  assert.equal((await up('upload/image?name=a.png', Buffer.from('MZ fake'))).status, 415);
  assert.equal((await up('upload/font?name=a.ttf', Buffer.from('0001000000000000000000000000', 'hex'))).status, 400);
  const font = await up('upload/font?name=n.ttf', await readFile('C:/Windows/Fonts/arial.ttf').catch(() => png));
  if (font.status === 200) assert.ok(font.data.missing.includes('的') && !font.data.missing.includes('A'), 'Arial 缺中文字、有英文字');
  assert.equal((await up(`${P(p.folder)}/asset?name=x.exe`, png)).status, 415);
  assert.equal((await up(`${P(p.folder)}/asset?name=${encodeURIComponent('../錄影.mp4')}`, png)).data.assets[0].name, '.. 錄影.mp4');
  assert.equal((await up(`${P(p.folder)}/asset?name=${encodeURIComponent('.. 錄影.mp4')}`, png)).status, 409, '不覆蓋同名素材');
});

test('連結檢查不連到本機；AI 額度不足時顯示原因', async () => {
  const l = await ok<any>('POST', 'link', { url: `${app.origin}/api/ping`, quote: '' });
  assert.equal(l.ok, false); assert.match(l.status, /不檢查本機/);
  const p = await ok('POST', 'projects', { name: '額度', type: '工作宣導片' });
  await op(p.folder, { op: 'pasteScript', text: '一段講稿。' });
  const j = await job(p.folder, { kind: 'check' }, [{ status: 400, message: 'Your credit balance is too low' }]);
  assert.equal(j.state, 'error'); assert.match(j.error, /餘額不足/);
  assert.equal((await ok<AppState>('GET', 'state')).providers.find((x) => x.id === 'claude-api')!.state, 'quota');
  assert.match((await job(p.folder, { kind: 'check' }, [{ stop: 'refusal', data: {} }])).error, /安全規範/);
});
