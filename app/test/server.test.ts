import assert from 'node:assert/strict';
import { mkdir, mkdtemp, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { AppState, Job, JobInput, Op, OutputSpec, Project } from '../shared/types.ts';
import { Credentials } from '../server/credentials.ts';
import { start } from '../server/main.ts';
import { upgradeSound } from '../server/upgrade.ts';
import { partsFor, sentencesOf } from '../server/plans.ts';
import { addedPart, scriptText } from '../shared/lines.ts';
import { exportChecks, numberIssues, scriptRules, suggestCode } from '../shared/rules.ts';

// 測試只使用暫存資料夾、假的 AI 伺服器與專用的認證名稱，不碰使用者的資料
const PREFIX = `DirectorDeskTest-${process.pid}`, KEY = `sk-test-not-a-real-key-${process.pid}`;
let dir = '', app: Awaited<ReturnType<typeof start>>, replies: unknown[] = [], seen: any[] = [];
const fake = createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  const send = (code: number, v: unknown) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(v));
  if (req.headers['x-api-key'] !== KEY) return send(401, { error: { message: 'invalid' } });
  if (req.url?.startsWith('/v1/models')) return send(200, { data: [{ id: 'claude-opus-5-6', display_name: 'Claude Opus 5.6', capabilities: { structured_outputs: { supported: true }, effort: { low: { supported: true }, medium: { supported: true } } } }] });
  seen.push(JSON.parse(b));
  const r = replies.shift() as any; await r?.wait;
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
const plan = (id: string, o = {}) => ({ id, layout: 'animation', chart: 'bar', summary: '光穿過空氣', lines: [], why: '要看過程', idea: '藍色光線由左上角前進後散開', lack: '', other: { layout: 'none', chart: 'bar', lines: [] }, file: '', characters: [], ...o });

/** 不使用真正的資源回收筒 */
let bin: 'ok' | 'cancel' | 'fail' = 'ok';
const boot = () => start({ recycle: async (d) => { if (bin === 'ok') await rename(d, join(dir, `回收筒-${Date.now()}`)); return bin; }, dataDir: join(dir, 'data'), credentialPrefix: PREFIX, apiBase: `http://127.0.0.1:${(fake.address() as AddressInfo).port}` });
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'director-測試 空格-'));
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  await mkdir(join(dir, 'data'));
  await writeFile(join(dir, 'data', 'settings.json'), JSON.stringify({ schema: 1, projectsRoot: join(dir, '影片專案'), ai: { provider: 'claude-api', model: 'claude-opus-5-6', effort: 'medium' }, agreed: { paid: true } }));
  app = await boot();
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
  assert.match(f, /^[a-z]{10}$/);
  const same = await ok('POST', 'projects', { name: '天空為什麼是藍的？', type: '專業知識教學' }); assert.match(same.folder, /^[a-z]{10}$/); assert.notEqual(same.folder, f, '同名專案不互相覆蓋');
  await op(f, { op: 'pickCharacters', ids: ['guang'], none: false });
  await op(f, { op: 'pickStyle', id: 'flat' });
  await op(f, { op: 'pickFonts', title: 'noto', body: 'noto', number: 'noto' });

  // AI 草稿：數字沒列入查證清單會被退回重做
  const good = { chapters: [{ name: '結論', paragraphs: [{ text: '天空是藍的，因為空氣把陽光裡的藍光撒向四面八方。', claims: ['空氣散射藍光'] }, { text: '到了傍晚，陽光走的路大約是正午的 40 倍，所以剩下紅光。', claims: ['傍晚路徑約為正午的 40 倍'] }] }], notes: '' };
  const bad = structuredClone(good); bad.chapters[0].paragraphs[1].claims = [];
  let j = await job(f, { kind: 'draft', topic: '天空', audience: '', goal: '', seconds: 15, reference: '' }, [bad, good]);
  assert.equal(j.state, 'done', j.error); assert.equal(seen.length, 2); assert.match(seen[1].messages[0].content, /沒有列在 claims/);
  assert.equal(seen[0].output_config.effort, 'medium'); assert.match(seen[0].messages[0].content, /AI 不得自行編造數字/, '每次都附上專案邊界');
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

  // AI 分鏡：編造的數字會被退回；清單外的表情改用「平常」，不必整份重做
  j = await job(f, { kind: 'plan', ids: ['S01', 'S02'], note: '' }, [
    { shots: [plan('S01'), plan('S02', { layout: 'title', lines: ['77 倍'] })] },
    { shots: [plan('S01', { characters: [{ name: '阿光', expression: '大哭', gesture: '揮手' }, { name: '路人甲', expression: '微笑' }] }), plan('S02', { layout: 'list', idea: '', lines: ['約 40 倍', '藍光', '紅光', '路徑'], lack: '各時段的路徑長度', other: { layout: 'chart', chart: 'bar', lines: ['中午 | 1 倍'] } })] },
  ]);
  assert.equal(j.state, 'done', j.error); assert.match(seen[1].messages[0].content, /77/); assert.equal(seen.length, 2, '表情與角色寫錯時不重做');
  p = await op(f, { op: 'applyJob', jobId: j.id });
  assert.ok(p.shots.every((s) => s.storyboardStatus === 'pending'), 'AI 不能把分鏡改成已審核');
  const who = p.shots[0].characters[0]; assert.deepEqual(p.shots[0].characters.map((c) => [c.expression, c.gesture]), [['平常', 'wave']], '清單外的表情改用平常、認不出來的角色不放，手勢照 AI 選的'); await deny(f, { op: 'shot', id: 'S01', patch: { characters: [{ ...who, gesture: '倒立' as never }] } }, /手勢/);
  p = await op(f, { op: 'shot', id: 'S01', patch: { characters: [{ ...who, gesture: undefined }] } }); assert.deepEqual(p.shots[0].characters, [{ characterId: who.characterId, expression: '平常' }], '改回自動');
  assert.deepEqual([p.shots[1].layout, p.shots[1].overlayText.length, p.shots[1].advice], ['list', 4, { why: '要看過程', idea: '', lack: '各時段的路徑長度', other: null }], '資料不夠的備選不會留下來，缺少的資料會說明');
  await deny(f, { op: 'status', id: (await op(f, { op: 'shot', id: 'S01', patch: { summary: '' } })).shots[0].id, status: 'approved' }, /還沒填：主題/);
  await op(f, { op: 'shot', id: 'S01', patch: { summary: '天空' } });
  await op(f, { op: 'status', id: 'S01', status: 'approved' });
  await deny(f, { op: 'status', id: 'S02', status: 'needs_changes' }, /原因/);

  // 出處是選填：沒有求證也能審核通過；有填時仍會比對並由人求證
  p = await op(f, { op: 'status', id: 'S02', status: 'approved' }); assert.equal(p.shots[1].storyboardStatus, 'approved');
  const remind = exportChecks(p, p.shots, [], { height: 1080, fps: 30 } as OutputSpec).find((c) => /S02 的數字沒有出處或還沒求證/.test(c.text)); assert.equal(remind?.block, false, '導出前只提醒，不擋');
  const s = (await ok('GET', P(f))).shots[1].sources[0];
  const put = (o: object) => op(f, { op: 'sources', id: 'S02', sources: [{ ...s, url: 'https://en.wikipedia.org/wiki/Air_mass_(astronomy)', ...o, verifiedByHuman: true }] });
  p = await put({ quote: 'approximately 38 at the horizon' });
  assert.equal(p.shots[1].sources[0].verifiedByHuman, false, '儲存出處時不能順便標成已求證');
  assert.match(numberIssues(p.shots[1])[0].message, /出處寫的是 38/);
  await deny(f, { op: 'sources', id: 'S02', sources: [{ ...s, url: 'javascript:alert(1)' }] }, /http/);
  p = await put({ quote: 'approximately 40 at the horizon' });
  assert.match(numberIssues(p.shots[1])[0].message, /尚未由人確認/);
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
  assert.equal(p.shots[0].storyboardStatus, 'approved', '取消求證不影響審核');

  // 全域設定更改不影響專案快照
  await ok('PUT', 'library/styles', { ...lib.styles[0], palette: { ...lib.styles[0].palette, main: '#000000' } });
  p = await ok('GET', P(f));
  assert.deepEqual(p.outdated, ['風格']); assert.equal(p.snapshot.style!.palette.main, '#3f97e8');
  assert.equal((await op(f, { op: 'refreshSnapshot' })).snapshot.style!.palette.main, '#000000');

  p = await op(f, { op: 'handoff', next: '確認 S01 的畫面', unresolved: '片頭音樂未定' });
  const md = await readFile(join(p.path, '接手文件.md'), 'utf8');
  for (const t of ['確認 S01 的畫面', '片頭音樂未定', '| S02 | 00:00–00:0', 'approximately 40 at the horizon', '**尚未求證**', '項說法尚未求證（', 'AI 不得自行編造數字']) assert.ok(md.includes(t), `接手文件缺少：${t}`);
  assert.equal(JSON.parse(await readFile(join(p.path, 'handoff.json'), 'utf8')).step, 'storyboard');
  assert.deepEqual((await readdir(p.path)).sort(), ['assets', 'handoff.json', 'project.json', 'renders', 'script.json', 'shots', 'snapshot', 'storyboard.json', 'trash', 'versions', '接手文件.md'].sort(), '沒有殘留暫存檔');
});

test('AI 切分鏡：旁白照原文、不漏句，切好就有版面，採用後都是待審核', async () => {
  const p0 = await ok('POST', 'projects', { name: '切分鏡', type: '專業知識教學' }), f = p0.folder;
  const text = '# 怎麼選處理器\n很多人以為核心越多越快。其實不一定！\n\n（畫面：放一張處理器照片）\n甲款 65 瓦，乙款 125 瓦，差了快一倍。\n項目 | 甲款 | 乙款\n瓦數 | 65 | 125';
  const shot = (from: number, to: number, o = {}) => { const { id: _, ...x } = plan('', o); return { from, to, cues: [], ...x }; }, list = { layout: 'title', idea: '', lines: [] };
  const table = shot(5, 5, { cues: [4, 6, 7], layout: 'table', summary: '兩款的耗電', idea: '', lines: ['項目 | 甲款 | 乙款', '瓦數 | 65 | 125'], other: { layout: 'chart', chart: 'bar', lines: ['甲款 | 65 瓦', '乙款 | 125 瓦'] } });
  const good = { chapters: [{ name: '迷思', shots: [shot(2, 3, { ...list, summary: '核心多不一定快' })] }, { name: '耗電', shots: [table] }], skip: [1], notes: [{ at: 5, text: '請確認第5到7句的瓦數' }] }, bad = (fn: (x: any) => void) => { const x = structuredClone(good); fn(x); return x; };
  let j = await job(f, { kind: 'split', text, note: '', replace: false }, [bad((x) => { x.skip = []; }), bad((x) => { x.chapters[1].shots[0].lines[1] = '瓦數 | 65 | 999'; }), good]);
  assert.equal(j.state, 'done', j.error); assert.match(seen[1].messages[0].content, /第 1 句沒有安排/); assert.match(seen[2].messages[0].content, /999/); assert.deepEqual((j.result as any).notes, [{ text: '請確認第 2 個分鏡的瓦數', shots: [1] }], '提醒換成分鏡的順序');
  assert.equal((await ok('GET', P(f))).shots.length, 0, '接受之前不會寫入');
  let p = await op(f, { op: 'applyJob', jobId: j.id });
  assert.deepEqual(p.chapters.map((c) => c.name), ['迷思', '耗電']); assert.deepEqual(p.shots.map((s) => [s.id, s.narration, s.layout, s.storyboardStatus]), [['S01', '很多人以為核心越多越快。其實不一定！', 'title', 'pending'], ['S02', '甲款 65 瓦，乙款 125 瓦，差了快一倍。', 'table', 'pending']]);
  assert.equal(p.shots[1].note, '（畫面：放一張處理器照片）\n項目 | 甲款 | 乙款\n瓦數 | 65 | 125', '不唸的素材放進說明'); assert.equal(p.shots[1].advice!.other!.layout, 'chart');
  // 順序顛倒、重複都退回；取代時原內容有備份
  j = await job(f, { kind: 'split', text, note: '', replace: true }, [bad((x) => x.chapters.reverse()), bad((x) => { x.chapters[0].shots[0].to = 5; }), good]);
  assert.equal(j.state, 'done', j.error); p = await op(f, { op: 'applyJob', jobId: j.id }); assert.equal(p.shots.length, 2); assert.equal((await readdir(join(p.path, 'trash'))).length, 1);
  // 長文稿分段處理，加在最後
  const long = Array.from({ length: 60 }, (_, i) => `這是第${'甲乙丙丁戊己庚辛壬癸'[i % 10]}段的說明文字，內容比較長一點，用來測試分段處理的結果。`).join('\n'), S = sentencesOf(long), parts = partsFor(S); assert.ok(parts.length > 1);
  j = await job(f, { kind: 'split', text: long, note: '', replace: false }, parts.map(([a, b]) => ({ chapters: [{ name: '長文', shots: Array.from({ length: b - a }, (_, i) => shot(a + i + 1, a + i + 1, list)) }], skip: [], notes: [] })));
  assert.equal(j.state, 'done', j.error); assert.equal(seen.length, parts.length); p = await op(f, { op: 'applyJob', jobId: j.id });
  assert.deepEqual(p.chapters.map((c) => c.name), ['迷思', '耗電', '長文']); assert.equal(p.shots.slice(2).map((s) => s.narration).join('\n'), long);
  const N = p.shots.slice(2); assert.ok(N.filter((s) => s.layout === 'animation').length >= N.length * 0.7, '只有文字的分鏡太多時改用動畫'); const m = N.find((s) => s.layout === 'animation')!; assert.equal(m.advice!.other!.layout, 'title', '原本的版面留作備選'); assert.ok(m.advice!.idea);
  assert.notEqual(scriptRules(p).find((r) => r.rule === '使用動畫代替文字解說')!.ok, false);
  await op(f, { op: 'finalize', on: true }); assert.equal((await call('POST', `${P(f)}/job`, { kind: 'split', text, note: '', replace: false })).status, 409, '定稿後不能切分鏡');
});

test('編輯文稿：儲存在專案裡，可以重新產生分鏡，也可以只加入新增的部分', async () => {
  let p = await ok('POST', 'projects', { name: '文稿', type: '專業知識教學' }); const f = p.folder; assert.equal(p.manuscript, null);
  const one = '# 起源\n第一段。\n第二段。';
  p = await op(f, { op: 'manuscript', text: one }); assert.deepEqual([p.manuscript!.text, p.manuscript!.used, p.shots.length], [one, null, 0], '只儲存，不動分鏡');
  const at = p.manuscript!.savedAt; p = await op(f, { op: 'manuscript', text: one }); assert.equal(p.manuscript!.savedAt, at, '沒有修改就不重新儲存');
  assert.equal(JSON.parse(await readFile(join(p.path, 'script.json'), 'utf8')).manuscript.text, one); assert.equal((await ok('GET', P(f))).manuscript!.text, one, '重新開啟還在');
  await deny(f, { op: 'manuscript', text: '字'.repeat(50001) }, /上限/);
  // 不使用 AI：# 標題成為章節，不會唸出來
  p = await op(f, { op: 'pasteScript', text: one }); assert.deepEqual(p.shots.map((s) => [s.narration, p.chapters.find((c) => c.id === s.chapterId)!.name]), [['第一段。', '起源'], ['第二段。', '起源']]); assert.equal(p.manuscript!.used, one);
  // 接在後面的新內容可以單獨處理
  const two = `${one}\n\n# 結論\n第三段。`; p = await op(f, { op: 'manuscript', text: two }); assert.equal(p.manuscript!.used, one); const rest = addedPart(two, p.manuscript!.used!); assert.equal(rest, '# 結論\n第三段。'); assert.equal(addedPart(two.replace('第一段', '開頭'), one), '', '前面改過就只能整份重做');
  p = await op(f, { op: 'pasteScript', text: rest }); assert.deepEqual(p.shots.map((s) => s.narration), ['第一段。', '第二段。', '第三段。']); assert.equal(p.manuscript!.used, two);
  assert.equal(scriptText({ chapters: p.chapters.filter((c) => p.shots.some((s) => s.chapterId === c.id)), shots: p.shots }), '# 起源\n\n第一段。\n\n第二段。\n\n# 結論\n\n第三段。', '沒有文稿的舊專案用目前的講稿組成');
  // 整份重新產生：取代分鏡，原內容有備份，文稿不變
  const three = '# 新的開頭\n全新的第一段。\n全新的第二段。'; await op(f, { op: 'manuscript', text: three }); p = await op(f, { op: 'pasteScript', text: three, replace: true });
  assert.deepEqual([p.shots.map((s) => s.narration), p.chapters.map((c) => c.name), p.manuscript!.used], [['全新的第一段。', '全新的第二段。'], ['新的開頭'], three]); assert.equal((await readdir(join(p.path, 'trash'))).filter((n) => n.includes('原講稿與分鏡')).length, 1);
  const { id: _, ...x } = plan('', { layout: 'title', idea: '', lines: [] }), j = await job(f, { kind: 'split', text: three, note: '', replace: true }, [{ chapters: [{ name: '新的開頭', shots: [{ from: 2, to: 3, cues: [], ...x }] }], skip: [1], notes: [] }]);
  assert.equal(j.state, 'done', j.error); p = await op(f, { op: 'applyJob', jobId: j.id }); assert.deepEqual([p.shots.map((s) => s.narration), p.manuscript!.text, p.manuscript!.used], [['全新的第一段。全新的第二段。'], three, three]);
  // 定稿後仍可修改文稿，但不能動到講稿
  await op(f, { op: 'finalize', on: true }); p = await op(f, { op: 'manuscript', text: `${three}\n補充。` }); assert.equal(p.shots.length, 1); await deny(f, { op: 'pasteScript', text: three, replace: true }, /已定稿/);
  // 還原到還沒有文稿欄位的舊版本時，保留目前的文稿
  await ok('POST', `${P(f)}/version`, { name: '舊版', note: '' }); const dir = join(p.path, 'versions'), file = join(dir, (await readdir(dir))[0]), v = JSON.parse(await readFile(file, 'utf8')); delete v.data.script.manuscript; await writeFile(file, JSON.stringify(v));
  p = await ok('POST', `${P(f)}/restore`, { id: v.id }); assert.equal(p.manuscript!.text, `${three}\n補充。`);
});

test('清空講稿及分鏡：角色可以重選，文稿保留，清空前的內容可以還原', async () => {
  let p = await ok('POST', 'projects', { name: '重做', type: '專業知識教學' }); const f = p.folder, first = p.chapters.map((c) => c.name);
  await deny(f, { op: 'clearScript' }, /不需要清空/);
  await op(f, { op: 'pickCharacters', ids: ['guang', 'bo'], none: false }); await op(f, { op: 'pasteScript', text: '# 開頭\n第一段。\n第二段。' }); p = await op(f, { op: 'shot', id: 'S01', patch: { characters: [{ characterId: 'guang', expression: '平常' }] } });
  // 改過的旁白和文稿不同時，文稿仍以使用者儲存的為準
  p = await op(f, { op: 'narration', id: 'S02', text: '改過的第二段。' }); await deny(f, { op: 'pickCharacters', ids: ['bo'], none: false }, /S01 正在使用要移除的角色.*清空講稿及分鏡/);
  await op(f, { op: 'finalize', on: true }); await deny(f, { op: 'clearScript' }, /已定稿/); await op(f, { op: 'finalize', on: false });
  p = await op(f, { op: 'clearScript' }); assert.deepEqual([p.shots.length, p.chapters.map((c) => c.name), p.manuscript!.text, p.manuscript!.used, p.snapshot.characters.length], [0, first, '# 開頭\n第一段。\n第二段。', null, 2]);
  assert.deepEqual(p.soundPass, { passed: null, stale: false }); p = await op(f, { op: 'pickCharacters', ids: ['bo'], none: false }); assert.deepEqual(p.snapshot.characters.map((c) => c.id), ['bo'], '清空後可以移除角色');
  p = await op(f, { op: 'pasteScript', text: p.manuscript!.text }); assert.deepEqual(p.shots.map((s) => [s.id, s.narration]), [['S03', '第一段。'], ['S04', '第二段。']], '編號接著往下編，不會接到舊的人聲與動畫');
  const L = await ok<any[]>('GET', `${P(f)}/versions`); assert.deepEqual(L.map((v) => [v.name, v.auto, v.shots]), [['清空前的內容', true, 2]]);
  p = await ok('POST', `${P(f)}/restore`, { id: L[0].id }); assert.deepEqual(p.shots.map((s) => [s.id, s.narration, s.characters.length]), [['S01', '第一段。', 1], ['S02', '改過的第二段。', 0]]); assert.deepEqual(p.snapshot.characters.map((c) => c.id), ['guang', 'bo']);
  // 沒有儲存過文稿的專案，先把旁白存成文稿
  p = await ok('POST', 'projects', { name: '沒有文稿', type: '專業知識教學' }); await op(p.folder, { op: 'addShot' }); await op(p.folder, { op: 'narration', id: 'S01', text: '自己打的一段。' }); p = await op(p.folder, { op: 'clearScript' }); assert.equal(p.manuscript!.text, `# ${p.chapters[0].name}\n\n自己打的一段。`);
  // AI 正在工作時不能清空
  await op(p.folder, { op: 'addShot' }); let go = () => {}; replies = [{ wait: new Promise<void>((r) => { go = r; }), data: {} }]; const j = await ok<Job>('POST', `${P(p.folder)}/job`, { kind: 'split', text: '一段。', note: '', replace: false }); await deny(p.folder, { op: 'clearScript' }, /正在進行/); await call('DELETE', `jobs/${j.id}`); go();
});

test('AI 切分鏡：小標題不唸、可以改成不唸、沒有圖片就不用圖片版面', async () => {
  const f = (await ok('POST', 'projects', { name: '小標題', type: '專業知識教學' })).folder, shot = (from: number, to: number, o = {}) => { const { id: _, ...x } = plan('', o); return { from, to, cues: [], ...x }; };
  const text = '一句話總結\n供應鏈會放大波動。這叫長鞭效應。\n遊戲起源\n這個遊戲來自學校。\nweb.mit.edu\n最後放一張照片。';
  // AI 把小標題切成一個分鏡，也把另一個小標題併進旁白
  const j = await job(f, { kind: 'split', text, note: '', replace: false }, [{ chapters: [{ name: '總結', shots: [shot(1, 1), shot(2, 3)] }, { name: '起源', shots: [shot(4, 5, { cues: [6], layout: 'image', idea: '學校的照片', lines: ['學校'] }), shot(7, 7, { layout: 'image', idea: '照片' })] }], skip: [], notes: [] }]);
  assert.equal(j.state, 'done', j.error); const r = j.result as any, L = r.chapters.flatMap((c: any) => c.shots); assert.deepEqual(r.skipped, ['一句話總結', '遊戲起源']);
  assert.deepEqual(L.map((x: any) => [x.narration, x.layout]), [['供應鏈會放大波動。這叫長鞭效應。', 'animation'], ['這個遊戲來自學校。', 'animation'], ['最後放一張照片。', 'image']]); assert.equal(L[1].advice.other.layout, 'image');
  await deny(f, { op: 'applyJob', jobId: j.id, mute: ['0-0', '0-1', '1-0', '2-0'] }, /所有句子都設成不唸/);
  const p = await op(f, { op: 'applyJob', jobId: j.id, mute: ['0-1', '1-0'] }); assert.deepEqual(p.shots.map((s) => s.narration), ['供應鏈會放大波動。', '最後放一張照片。']); assert.deepEqual(p.chapters.map((c) => c.name), ['總結', '起源']);
});

test('AI 設計分鏡：文字版面接連出現時改用動畫，使用者指定文字就照做', async () => {
  let p = await ok('POST', 'projects', { name: '文字比例', type: '專業知識教學' }); const f = p.folder; p = await op(f, { op: 'pasteScript', text: '第一段。\n第二段。\n第三段。\n第四段。' }); const ids = p.shots.map((s) => s.id), L = ids.map((id) => plan(id, { layout: 'list', summary: '角色', lines: ['甲', '乙'], idea: '貨物由甲送到乙' }));
  let j = await job(f, { kind: 'plan', ids, note: '' }, [{ shots: L }]); assert.equal(j.state, 'done', j.error); assert.deepEqual((j.result as any).plans.map((x: any) => x.layout), ['animation', 'animation', 'animation', 'list']); assert.equal((j.result as any).plans[0].advice.other.layout, 'list');
  j = await job(f, { kind: 'plan', ids, note: '請用文字列表' }, [{ shots: L }]); assert.deepEqual((j.result as any).plans.map((x: any) => x.layout), ['list', 'list', 'list', 'list']);
  p = await op(f, { op: 'applyJob', jobId: j.id }); const r = scriptRules(p).find((x) => x.rule === '使用動畫代替文字解說')!; assert.equal(r.ok, false); assert.deepEqual(r.ids, ids.slice(1)); assert.match(r.text, /4 個分鏡中有 4 個只用文字/);
});

test('配樂與音效：整部片一首音樂、音效指定時刻、AI 設計後直接放好', async () => {
  let p = await ok('POST', 'projects', { name: '配樂', type: '專業知識教學' }); const f = p.folder, N = ['天空是藍的，因為空氣散射藍光。', '傍晚的天空會變紅。', '下次抬頭看看。'];
  await op(f, { op: 'pasteScript', text: N.join('\n\n') }); p = await op(f, { op: 'finalize', on: true }); const [a, b, c] = p.shots.map((s) => s.id); assert.deepEqual([p.music, p.shots[0].sfx], [{ pick: null, db: 0 }, null]);
  const lib = (await ok<AppState>('GET', 'state')).library.audio, song = lib.find((x) => x.kind === 'music')!, pop = lib.find((x) => x.id === 'sfx-pop')!, cue = { id: pop.id, name: pop.name, db: -5, at: 0 };
  p = await op(f, { op: 'music', music: { pick: { id: song.id, name: song.name }, db: -3 } }); assert.equal(p.music.db, -3);
  await deny(f, { op: 'music', music: { pick: { id: pop.id, name: '' }, db: 0 } }, /找不到/); await deny(f, { op: 'music', music: { ...p.music, db: NaN } }, /音量/); await deny(f, { op: 'sfx', items: [{ id: a, cues: [{ ...cue, id: song.id }] }] }, /找不到/); await deny(f, { op: 'sfx', items: [{ id: a, cues: [{ ...cue, at: NaN }] }] }, /時間/); await deny(f, { op: 'sfx', items: [{ id: a, cues: Array(21).fill(cue) }] }, /最多 20/);
  p = await op(f, { op: 'sfx', items: [{ id: a, cues: [{ ...cue, at: 2000 }, { ...cue, at: 500 }] }] }); assert.deepEqual(p.shots[0].sfx!.map((x) => x.at), [500, 2000], '依時間排列');
  // 第一次用了旁白沒有的字，退回重做；太密集的只留前面的
  const x = (id: string, ...L: string[]) => ({ id, cues: L.map((word) => ({ sound: pop.name, word, loud: '輕', why: '重點' })) });
  let j = await job(f, { kind: 'sfx', ids: [a, b], note: '少一點' }, [{ shots: [x(a, '海洋'), x(b)] }, { shots: [x(a, '天空', '空是', '散射藍光'), x(b)] }]); assert.equal(j.state, 'done', j.error); assert.equal(seen.length, 2); assert.match(JSON.stringify(seen[1]), /旁白裡沒有「海洋」/); assert.match(JSON.stringify(seen[0]), /少一點/);
  p = await ok('GET', P(f)); assert.deepEqual(p.shots.map((s) => s.sfx?.map((y) => [y.word!.text, y.db, y.why])), [[['天空', -6, '重點'], ['散射藍光', -6, '重點']], [], undefined]);
  assert.deepEqual(p.shots[0].media.tracks.sfx.list.at(-1)!.by, 'ai'); assert.match((await call('POST', `${P(f)}/op`, { op: 'applyJob', jobId: j.id })).data.error, /直接套用/);
  // 沒有寫要求時，放太多會自動減少
  j = await job(f, { kind: 'sfx', ids: [a, b, c], note: '' }, [{ shots: [x(a, '天空', '散射藍光'), x(b, '傍晚', '變紅'), x(c, '下次', '看看')] }]); assert.equal(j.state, 'done', j.error);
  assert.ok(j.result?.kind === 'sfx'); const few = j.result.shots.map((y) => y.cues.length); assert.ok(few.reduce((m, n) => m + n, 0) <= 3, few.join()); p = await op(f, { op: 'sfx', items: [{ id: a, cues: p.shots[0].sfx! }, { id: b, cues: [] }] });
  // 設計期間改了旁白：那個分鏡不寫入
  let go = () => {}; replies = [{ wait: new Promise<void>((r) => { go = r; }), data: { shots: [x(b, '變紅'), x(c, '抬頭')] } }];
  j = await ok<Job>('POST', `${P(f)}/job`, { kind: 'sfx', ids: [b, c], note: '每段都放' }); await op(f, { op: 'finalize', on: false }); await op(f, { op: 'narration', id: b, text: '傍晚的天空會變橘。' }); go();
  while (j.state === 'running') { await new Promise((r) => setTimeout(r, 20)); j = await ok<Job>('GET', `jobs/${j.id}`); }
  assert.equal(j.state, 'done', j.error); p = await ok('GET', P(f)); assert.deepEqual(p.shots.map((s) => s.sfx!.length), [2, 0, 1]); assert.ok(j.result?.kind === 'sfx' && j.result.shots.length === 1);
});
test('舊專案：每個分鏡各自的音樂與音效換成新格式', () => {
  const m = (sfx: number, sfxAt: number, music: number) => ({ sound: { voice: 2, sfx, sfxAt, music, clip: 0 }, music: { active: 1, versions: [] }, sfx: { active: 1, versions: [{ version: 1, pick: { id: 's', name: '彈出' }, db: -4, at: 700 }, { version: 2, pick: null, db: 0, at: 0 }] } }), mixes: Record<string, any> = { S01: m(-4, 700, -6), S02: m(0, 0, 3) };
  const shots: any[] = [{ id: 'S01', sfx: { id: 's', name: '彈出' }, music: { id: 'a', name: '甲' } }, { id: 'S02', sfx: null, music: { id: 'b', name: '乙' } }, { id: 'S03', sfx: null, music: { id: 'a', name: '甲' } }], file: any = {};
  assert.equal(upgradeSound(file, shots, (id) => mixes[id]), true); assert.deepEqual(file.music, { pick: { id: 'a', name: '甲' }, db: -6 }, '採用最多分鏡使用的那一首');
  assert.deepEqual(shots, [{ id: 'S01', sfx: [{ id: 's', name: '彈出', db: -4, at: 700 }] }, { id: 'S02', sfx: null }, { id: 'S03', sfx: null }]); assert.deepEqual(mixes.S01.sfx.versions.map((v: any) => v.cues.length), [1, 0]); assert.equal(mixes.S01.sound.voice, 2);
  const again = JSON.stringify([file, shots, mixes]); assert.equal(upgradeSound(file, shots, (id) => mixes[id]), false); assert.equal(JSON.stringify([file, shots, mixes]), again, '重複轉換結果相同');
});
test('舊專案：分鏡換成新格式，做好的動畫與審核狀態都保留，原檔有備份', async () => {
  let p = await ok('POST', 'projects', { name: '舊專案', type: '專業知識教學' }); const f = p.folder; p = await op(f, { op: 'pasteScript', text: '第一段。\n第二段。\n第三段。' });
  const file = join(p.path, 'storyboard.json'), board = JSON.parse(await readFile(file, 'utf8')), motion = { subject: '藍光', from: '左', to: '右', how: '移動' }, none = { subject: '', from: '', to: '', how: '' };
  const old = [{ visualType: 'animation', summary: '光', motion, overlayText: ['藍光'], storyboardStatus: 'approved' }, { visualType: 'image', summary: '照片', motion: none, overlayText: ['備註'] }, { visualType: 'animation', summary: '', motion: none, overlayText: [] }];
  board.shots = board.shots.map((s: any, i: number) => { const { note: _a, layout: _b, chart: _c, advice: _d, ...rest } = s; return { ...rest, ...old[i] }; }); board.schema = 1; await writeFile(file, JSON.stringify(board));
  const hash = createHash('sha256').update(JSON.stringify(['第一段。', 'animation', '光', motion, ['藍光'], []])).digest('hex').slice(0, 16);
  await mkdir(join(p.path, 'shots/S01'), { recursive: true }); await writeFile(join(p.path, 'shots/S01/picture.v1.js'), 'export const draw = () => "";'); await writeFile(join(p.path, 'shots/S01/mix.json'), JSON.stringify({ schema: 1, voice: { active: 0, versions: [] }, picture: { active: 1, versions: [{ version: 1, file: 'picture.v1.js', inputHash: hash, createdAt: '2026-01-01T00:00:00Z', model: '', note: '', cues: [] }] } }));
  await app.close(); app = await boot(); p = await ok('GET', P(f));
  const [a, b, c] = p.shots; assert.deepEqual([a.layout, a.summary, a.note, a.overlayText, a.storyboardStatus], ['animation', '光', '主體：藍光\n從哪裡：左\n到哪裡：右\n如何動：移動', ['藍光'], 'approved']); assert.equal(a.media.picture!.stale, false, '做好的動畫仍然有效');
  assert.deepEqual([b.layout, b.note, b.overlayText], ['image', '螢幕文字：備註', []], '以前只是備註的文字不會突然出現在成片'); assert.equal(c.layout, 'auto');
  p = await op(f, { op: 'shot', id: 'S03', patch: { summary: '結論' } }); assert.equal(p.shots[0].media.picture!.stale, false); assert.equal(p.shots[0].storyboardStatus, 'approved');
  const bak = (await readdir(join(p.path, 'trash'))).find((n) => n.endsWith('_舊版分鏡.json'))!; assert.deepEqual(JSON.parse(await readFile(join(p.path, 'trash', bak), 'utf8')).shots[0].motion, motion);
  p = await op(f, { op: 'shot', id: 'S01', patch: { note: '改成由右向左' } }); assert.equal(p.shots[0].media.picture!.stale, true, '改了說明就要重做動畫');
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
  const newer = (await readFile(file, 'utf8')).replace(/"schema": \d+/, '"schema": 99');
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

test('刪除專案：移到資源回收筒，同名的新專案不會看到舊紀錄', async () => {
  const make = () => ok('POST', 'projects', { name: '重做', type: '專業知識教學', code: 'remake' }), names = async () => (await ok<any[]>('GET', 'projects')).map((x) => x.folder), del = (f: string) => call('DELETE', P(f));
  const p = await make(), other = await ok('POST', 'projects', { name: '不要動', type: '專業知識教學' }); await op(p.folder, { op: 'pasteScript', text: '一段講稿。' });
  // 工作進行中不能刪除
  let go = () => {}; replies = [{ wait: new Promise<void>((r) => { go = r; }), data: { findings: [] } }]; seen = [];
  let j = await ok<Job>('POST', `${P(p.folder)}/job`, { kind: 'check' }); const busy = await del(p.folder); go(); assert.equal(busy.status, 409); assert.match(busy.data.error, /正在進行/);
  while (j.state === 'running') { await new Promise((r) => setTimeout(r, 20)); j = await ok<Job>('GET', `jobs/${j.id}`); }
  // 有檔案正在使用、取消或失敗時，專案完整保留
  const f = await open(join(p.path, 'script.json')); try { const r = await del(p.folder); assert.equal(r.status, 409); assert.match(r.data.error, /正在使用/); } finally { await f.close(); }
  for (const [x, why] of [['cancel', /沒有刪除/], ['fail', /無法移到資源回收筒/]] as const) { bin = x; const r = await del(p.folder); assert.ok(r.status >= 400); assert.match(r.data.error, why); } bin = 'ok';
  assert.equal((await ok('GET', P(p.folder))).shots.length, 1);
  const L = await ok<any[]>('DELETE', P(p.folder)); assert.ok(!L.some((x) => x.folder === p.folder) && L.some((x) => x.folder === other.folder)); await assert.rejects(stat(p.path));
  assert.equal((await call('GET', `jobs/${j.id}`)).status, 404, '舊工作的紀錄要一起清掉');
  const again = await make(); assert.equal(again.folder, p.folder); assert.equal(again.shots.length, 0); assert.deepEqual(await ok('GET', `${P(p.folder)}/media`), []);
  // 損壞的專案也能刪除；不是專案的資料夾不能刪除
  await writeFile(join(again.path, 'project.json'), '{壞掉'); await ok('DELETE', P(again.folder)); assert.ok(!(await names()).includes(again.folder));
  const root = join(p.path, '..'); await mkdir(join(root, '我的照片')); assert.equal((await del('我的照片')).status, 404); await stat(join(root, '我的照片'));
  // 別的軟體的專案檔：不列出、不能刪除，內容不變
  for (const [f, text] of [['別的軟體', '{"schema":1,"type":"video"}'], ['別的軟體2', '不是 JSON'], ['.gallery', '{}'], ['結尾有點.a', '[]']]) { await mkdir(join(root, f)); await writeFile(join(root, f, 'project.json'), text); assert.equal((await del(f)).status, 404, f); assert.equal(await readFile(join(root, f, 'project.json'), 'utf8'), text); }
  assert.ok(!(await names()).some((x) => /別的軟體|gallery|結尾/.test(x)));
  assert.equal((await call('DELETE', `projects/${encodeURIComponent('..\\data')}`)).status, 400); assert.equal((await call('DELETE', 'projects')).status, 404);
});

test('專案與模型的資料夾分開', async () => {
  const s = await ok<AppState>('GET', 'state'), root = s.settings.projectsRoot, set = (o: object) => call('PATCH', 'settings', o);
  assert.equal(s.models.root, join(dir, 'data/models'), '沒指定時放在設定資料夾，不在專案裡');
  for (const d of [root, root.toUpperCase(), join(root, '模型'), dir]) { const r = await set({ modelsRoot: d }); assert.equal(r.status, 400, d); assert.match(r.data.error, /不能和專案放在一起/); }
  const M = join(dir, '共用模型'); assert.equal((await set({ modelsRoot: M })).status, 200);
  for (const d of [M, join(M, '專案')]) { const r = await set({ projectsRoot: d }); assert.equal(r.status, 400, d); assert.match(r.data.error, /不同的資料夾/); }
  assert.equal((await set({ projectsRoot: join(dir, '共用模型2') })).status, 200, '只是名稱開頭相同，不算在裡面'); const n = await ok<AppState>('PATCH', 'settings', { projectsRoot: root, modelsRoot: '' });
  assert.deepEqual([n.settings.projectsRoot, n.models.root], [root, join(dir, 'data/models')]);
});

test('專案代號：當成網址與資料夾，格式不符或重複時擋下', async () => {
  const make = (code?: string) => call('POST', 'projects', { name: '啤酒遊戲', type: '專業知識教學', code });
  const p = (await make(' Beer-Game ')).data as Project; assert.equal(p.folder, 'beer-game'); assert.equal(p.name, '啤酒遊戲'); assert.equal((await ok('GET', 'projects/beer-game')).name, '啤酒遊戲');
  const again = await make('beer-game'); assert.equal(again.status, 409); assert.match(again.data.error, /已經使用過/);
  // 同名的資料夾不是專案也要擋下，內容不能變動
  const root = join(p.path, '..'); await mkdir(join(root, 'My-Photos')); await writeFile(join(root, 'My-Photos/a.txt'), '1'); assert.equal((await make('my-photos')).status, 409); assert.deepEqual(await readdir(join(root, 'My-Photos')), ['a.txt']); assert.ok(!(await ok<any[]>('GET', 'projects')).some((x) => /my-photos/i.test(x.folder)));
  for (const bad of ['啤酒', 'a b', '../x', '-a', 'a--b', 'con', 'a'.repeat(41)]) assert.equal((await make(bad)).status, 400, bad);
  const auto = [(await make('')).data.folder, (await make()).data.folder]; for (const x of auto) assert.match(x, /^[a-z]{10}$/, '沒有填時用亂數'); assert.notEqual(auto[0], auto[1]);
  await op('beer-game', { op: 'meta', name: '新名稱', type: '專業知識教學' }); assert.equal((await ok('GET', 'projects/beer-game')).name, '新名稱');
  const t = (await ok<any[]>('GET', 'templates')).find((x) => x.builtin), r = await ok<any>('POST', `templates/${t.id}/new`, { name: '範本', code: 'from-template', parts: ['structure'] }); assert.equal(r.project.folder, 'from-template');
  const T = (o: object) => call('POST', `templates/${t.id}/new`, { name: '範本', parts: ['style', 'structure'], ...o }), lib = JSON.stringify((await ok<AppState>('GET', 'state')).library); assert.equal((await T({ code: 'beer-game' })).status, 409); assert.equal(JSON.stringify((await ok<AppState>('GET', 'state')).library), lib, '擋下時不能先新增素材'); assert.match((await T({})).data.project.folder, /^[a-z]{10}$/);
  assert.deepEqual(['啤酒遊戲（Beer Game）', '天空為什麼是藍的', '第 1 集', 'MIT 教學'].map(suggestCode), ['beer-game', '', '', 'mit']);
});
