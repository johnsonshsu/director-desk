// 本機模型（Ollama）：思考開關、直接回傳程式碼、一次只做一個、重做後仍有排版問題時不取代原本的畫面；以及批次變更狀態
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { start } from '../server/main.ts';
import { looping } from '../server/ai.ts';
import { launch } from '../server/browser.ts';
import { PARTS, syntaxError, trial } from '../server/pictures.ts';
import { stageConfig } from '../shared/timing.ts';
import type { AppState, Job, MediaTask, Op, Project } from '../shared/types.ts';

let dir = '', app: Awaited<ReturnType<typeof start>>, P = '', seen: any[] = [], replies: { content: string; done_reason?: string; /** 一直重複，直到對方斷線 */ loop?: string }[] = [], now = 0, most = 0, cut = 0, stubborn = false;
const fake = createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  const send = (v: unknown, code = 200) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(v));
  if (req.url === '/api/tags') return send({ models: [{ name: 'deep', capabilities: ['completion', 'thinking'] }, { name: 'plain', capabilities: ['completion'] }] });
  const q = JSON.parse(b); seen.push(q);
  if (stubborn && 'think' in q) return send({ error: 'think value "false" is not supported for this model' }, 400);
  most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 60)); now--;
  const r = replies.shift()!;
  if (r.loop) { const t = setInterval(() => res.write(`${JSON.stringify({ message: { content: r.loop } })}\n`), 2); res.on('close', () => { clearInterval(t); cut++; }); return; }
  send({ message: { content: r.content }, done_reason: r.done_reason ?? 'stop', eval_count: 1 });
});
const call = async (method: string, path: string, body?: unknown) => { const r = await fetch(`${app.origin}/api/${path}`, { method, headers: { 'x-director': '1', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json() as any }; };
const ok = async <T = Project>(method: string, path: string, body?: unknown): Promise<T> => { const r = await call(method, path, body); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
const op = (o: Op) => ok('POST', `${P}/op`, o);
const rewrite = async () => { replies = [{ content: JSON.stringify({ text: '天空看起來是藍的。', why: '更短' }) }]; seen = []; let j = await ok<Job>('POST', `${P}/job`, { kind: 'rewrite', id: 'S01', note: '' }); while (j.state === 'running') { await new Promise((r) => setTimeout(r, 20)); j = await ok<Job>('GET', `jobs/${j.id}`); } assert.equal(j.state, 'done', j.error); };
const draw = async (ids: string[]) => { let t = await ok<MediaTask>('POST', `${P}/media`, { kind: 'picture', ids }); while (t.state === 'running') { await new Promise((r) => setTimeout(r, 60)); t = (await ok<MediaTask[]>('GET', `${P}/media`)).find((x) => x.id === t.id)!; } return t; };
const code = (body: string) => ({ content: `這是動畫：\n\`\`\`js\nexport function draw(ms, { palette: p, kit }) {\n${body}\n}\n\`\`\`\n希望有幫助` });
const fine = code("  return `<rect width=\"1920\" height=\"1080\" fill=\"${p.paper}\"/>${text('藍光', 200, 200 + easeInOut(ms / dur) * 10, { size: 80 })}`;");
const off = (n: number) => code(`  return \`<rect width="1920" height="1080"/>\${${Array.from({ length: n }, (_, i) => `kit.text('太靠右的文字${i}', 1850, ${200 + i * 200}, { size: 90 })`).join(' + ')}}\`;`);

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'director-本機-')); await mkdir(join(dir, 'data'));
  // 系統隨機分到的連接埠可能是 fetch 禁用的（例如 5060、6000），所以自己從安全範圍挑
  const port = () => 20000 + Math.floor(Math.random() * 20000);
  for (;;) if (await new Promise<boolean>((r) => { fake.once('error', () => r(false)); fake.listen(port(), '127.0.0.1', () => r(true)); })) break;
  await writeFile(join(dir, 'data/settings.json'), JSON.stringify({ schema: 1, projectsRoot: join(dir, '專案'), ollamaUrl: `http://127.0.0.1:${(fake.address() as AddressInfo).port}`, ai: { provider: 'ollama', model: 'deep', effort: 'medium' } }));
  app = await start({ port: port(), dataDir: join(dir, 'data'), credentialPrefix: `DirectorDeskTest-L${process.pid}`, apiBase: 'http://127.0.0.1:9' });
  await ok('POST', 'check/ollama');
  P = `projects/${encodeURIComponent((await ok('POST', 'projects', { name: '本機', type: '專業知識教學' })).folder)}`;
  await op({ op: 'pickCharacters', ids: ['guang'], none: false }); await op({ op: 'pickStyle', id: 'flat' }); await op({ op: 'pickFonts', title: 'noto', body: 'noto', number: 'noto' });
  await op({ op: 'pasteScript', text: '天空是藍的，因為空氣散射藍光。\n\n傍晚的天空會變紅。\n\n第三段還沒有設計。' });
});
after(async () => { await app.close(); fake.close(); await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }); });

test('本機模型預設不深入思考，選了才開；不接受這個設定的模型照常使用', async () => {
  const s = await ok<AppState>('GET', 'state'), m = s.providers.find((x) => x.id === 'ollama')!.models; assert.deepEqual(m.map((x) => x.efforts), [['low', 'max'], []]);
  await rewrite(); assert.equal(seen[0].think, false); assert.ok(seen[0].format); assert.ok(seen[0].options.num_predict > 0);
  await ok('PATCH', 'settings', { ai: { provider: 'ollama', model: 'deep', effort: 'max' } }); await rewrite(); assert.equal(seen[0].think, true);
  stubborn = true; await ok('PATCH', 'settings', { ai: { provider: 'ollama', model: 'plain', effort: 'low' } }); await rewrite(); assert.deepEqual(seen.map((x) => 'think' in x), [true, false]);
  await rewrite(); assert.deepEqual(seen.map((x) => 'think' in x), [false], '記得這個模型不接受，不再多試一次'); stubborn = false;
  await ok('PATCH', 'settings', { ai: { provider: 'ollama', model: 'deep', effort: 'low' } });
});

test('批次變更狀態：全部可以才寫入', async () => {
  let r = await call('POST', `${P}/op`, { op: 'statuses', ids: ['S01', 'S02'], status: 'approved' }); assert.match(r.data.error, /講稿還沒定稿/);
  await op({ op: 'finalize', on: true });
  for (const id of ['S01', 'S02']) await op({ op: 'shot', id, patch: { summary: '藍光', note: '', layout: 'animation' } });
  r = await call('POST', `${P}/op`, { op: 'statuses', ids: ['S01', 'S03'], status: 'approved' }); assert.match(r.data.error, /S03 還不能審核通過/); assert.equal((await ok('GET', P)).shots[0].storyboardStatus, 'pending', '有一個不行就都不改');
  assert.match((await call('POST', `${P}/op`, { op: 'statuses', ids: [], status: 'pending' })).data.error, /先選取/);
  assert.match((await call('POST', `${P}/op`, { op: 'statuses', ids: ['S01'], status: 'needs_changes' })).data.error, /填寫/);
  let p = await op({ op: 'statuses', ids: ['S01', 'S02', 'S03'], status: 'needs_changes', reason: '改用動畫' }); assert.deepEqual(p.shots.map((s) => s.reason), Array(3).fill('改用動畫'));
  p = await op({ op: 'statuses', ids: ['S01', 'S02', 'S02'], status: 'approved' }); assert.deepEqual(p.shots.map((s) => s.storyboardStatus), ['approved', 'approved', 'needs_changes']); assert.equal(p.shots[0].reason, '');
});

test('動畫：直接回傳程式碼、一次只做一個、忘了取出工具也能用', async () => {
  seen = []; most = 0; replies = [fine, fine]; const t = await draw(['S01', 'S02']);
  assert.deepEqual(t.items.map((i) => [i.state, i.error]), [['done', ''], ['done', '']]); assert.equal(most, 1, '不會同時送出'); assert.equal('format' in seen[0], false); assert.match(seen[0].messages[0].content, /寫法示範/);
});
test('動畫：說明哪一行寫錯、停不下來就重寫；只剩排版問題時保留最好的一版', async () => {
  assert.match(syntaxError('export function draw() {\n  const a = `${1`;\n}'), /第 \d 行/); assert.equal(syntaxError('export const a = 1;\nexport function draw() { return ""; }'), '');
  seen = []; replies = [code('  return `${ms;'), { content: '```js\nexport function draw(ms) { ' + 'const a = 1; '.repeat(9), done_reason: 'length' }, off(2), off(1), off(3)];
  let t = await draw(['S01']); assert.match(t.items[0].error, /重做 5 次.*已保留原本的畫面/); assert.equal((await ok('GET', P)).shots[0].media.picture!.version, 1); assert.equal(seen.length, 5); assert.match(seen[1].messages[1].content, /語法錯誤/);
  // 存檔的動畫其實有問題（以前的檢查沒發現）時，換成問題較少的新版
  const { path, shots } = await ok('GET', P), f = join(path, 'shots/S01', shots[0].media.picture!.file), keep = await readFile(f, 'utf8'); await writeFile(f, /```js\n([\s\S]*?)```/.exec(off(3).content)![1]);
  replies = Array.from({ length: 5 }, () => off(1)); t = await draw(['S01']); assert.equal(t.items[0].state, 'done', t.items[0].error); assert.equal((await ok('GET', P)).shots[0].media.picture!.version, 2); await writeFile(f, keep);
  // 原本的動畫已經過期時才保留問題最少的一版，影片不會因此做不完
  await op({ op: 'shot', id: 'S01', patch: { note: '光線往右' } }); await op({ op: 'statuses', ids: ['S01'], status: 'approved' }); replies = [off(3), off(2), off(1), off(3), off(2)]; t = await draw(['S01']); assert.equal(t.items[0].state, 'done', t.items[0].error);
  let s = (await ok('GET', P)).shots[0].media.picture!; assert.deepEqual([s.version, s.issues], [3, ['文字「太靠右的文字0」超出畫面']]);
  seen = []; replies = Array(5).fill(code('  return `${ms;')); const bad = await draw(['S01']); assert.match(bad.items[0].error, /寫了 5 次.*無法執行/); assert.match(seen[2].messages[1].content, /從頭撰寫/);
  s = (await ok('GET', P)).shots[0].media.picture!; assert.equal(s.version, 3, '無法執行的程式不存檔');
});
test('動畫元件：示範的寫法真的能執行；字太小、看不清楚、超出底框都會抓到', async () => {
  const p = await ok('GET', P), s = p.shots[0], cfg = stageConfig(p, s, 5000), b = await launch(), none = { fonts: [], images: [] };
  const run = (body: string) => trial(b, `export function draw(ms, { palette: p, kit }) { return \`<rect width="1920" height="1080" fill="\${p.paper}"/>\${${body}}\`; }`, cfg, none);
  try {
    for (const part of [false, true]) {
      const code = /```js\n([\s\S]*?)```/.exec(PARTS(part))![1].replace('旁白詞一', '天空').replace('旁白詞二', '因為').replace('旁白詞三', '散射');
      assert.equal(syntaxError(code), ''); const r = await trial(b, code, part ? { ...cfg, page: { layout: 'text_animation', title: '', lines: [], at: [], cast: [], chart: 'bar' } as any } : cfg, none); assert.equal(r.error, '');
    }
    const every = /名稱有 (.*?)。沒有/.exec(PARTS(false))![1].split('、').map((x) => x.split(' ')[0]);
    assert.equal((await run(`[${every.map((x) => `'${x}'`)}].map((x, i) => kit.icon(x, 100 + i * 120, 300)).join('')`)).error, '', '說明列出的圖示都存在');
    assert.equal((await run("kit.title('標題', 1) + kit.card('很長的卡片文字會自動換行縮小', 960, 500, { icon: 'box', fill: p.accent }) + kit.arrow(100, 800, 900, 800) + kit.plot([1, 4, 2], { show: ms / dur })")).error, '');
    assert.equal((await run(`'<path d="M300 400H700" stroke="#c8402f" stroke-width="8"/>' + kit.text('底線不算穿過文字', 300, 370, { size: 50 })`)).error, '');
    for (const [body, want] of [["kit.icon('火箭', 1, 1)", /可用的圖示/], ["kit.card('甲', 'x', 1)", /必須是數字/], ["kit.text({ x: 1 })", /kit\.text 的 x、y/], ["kit.text('小字', 300, 300, { size: 14 })", /太小/], ["kit.text('看不見', 300, 300, { size: 60, fill: p.paper })", /看不清楚/], ["'<rect x=\"300\" y=\"300\" width=\"200\" height=\"100\" fill=\"#ffcc00\"/>' + kit.text('這段文字比底框寬', 350, 370, { size: 40 })", /超出它的底框/], ["kit.text('被蓋住的文字', 300, 370, { size: 40 }) + kit.card('', 420, 360)", /被其他圖形蓋住/],
      [`kit.text('直條擋住一個字', 300, 370, { size: 60 }) + '<rect x="420" y="300" width="40" height="100" fill="#000000"/>'`, /被其他圖形蓋住/], [`'<path d="M200 350H900" stroke="#c8402f" stroke-width="8"/>' + kit.text('線條穿過', 300, 370, { size: 60 })`, /有線條穿過/], [`kit.text('前後兩段', 300, 370, { size: 60 }) + kit.text('只疊到一點', 520, 370, { size: 60 })`, /重疊/]] as [string, RegExp][]) assert.match((await run(body)).error, want, body);
  } finally { await b.close(); }
});
test('本機模型一直重複時立刻停止並重來；只要求一個分鏡就只收一筆', async () => {
  assert.ok(looping(`開頭${'結構影響行為\n\n'.repeat(20)}`)); assert.ok(looping(`x${'${lvl.x} '.repeat(20)}`));
  assert.ok(!looping('結構影響行為\n\n'.repeat(5))); assert.ok(!looping(Array.from({ length: 80 }, (_, i) => `第 ${i} 句說明不一樣的內容。`).join('')));
  const job = async (body: object) => { let j = await ok<Job>('POST', `${P}/job`, body); while (j.state === 'running') { await new Promise((r) => setTimeout(r, 20)); j = await ok<Job>('GET', `jobs/${j.id}`); } return j; };
  const L = { content: '', loop: '同一句話' }; seen = []; cut = 0; await op({ op: 'finalize', on: false });
  replies = [L, { content: JSON.stringify({ text: '天空是藍的。', why: '更短' }) }]; let j = await job({ kind: 'rewrite', id: 'S01', note: '' });
  assert.equal(j.state, 'done', j.error); assert.equal(seen.length, 2); assert.equal(cut, 1, '停止時要斷線，模型才會停下來');
  replies = [L, L, L]; j = await job({ kind: 'rewrite', id: 'S01', note: '再試' }); assert.equal(j.state, 'error'); assert.match(j.error, /一直重複同樣的內容/);
  replies = [{ content: '{}' }, { content: '{}' }, { content: '{}' }]; seen = []; await job({ kind: 'plan', ids: ['S01'], note: '' }); assert.equal(seen[0].format.properties.shots.maxItems, 1);
});
