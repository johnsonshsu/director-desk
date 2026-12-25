// 自動化：挑選 AI、找出電腦上已有的模型、本機做不好改交 Claude、一鍵製作
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Credentials } from '../server/credentials.ts';
import { start } from '../server/main.ts';
import type { Catalog } from '../server/models.ts';
import { pickAi } from '../shared/choice.ts';
import type { AppState, MediaTask, Op, Project, Provider, Settings } from '../shared/types.ts';

const PREFIX = `DirectorDeskTest-A${process.pid}`, small = Buffer.from('{"a":1}\n'), big = randomBytes(200_000);
const frame = (body: string) => `export function draw(ms, { palette: p, kit }) {\n  return '<rect width="1920" height="1080" fill="' + p.paper + '"/>' + ${body};\n}\n// ${'x'.repeat(20)}`;
const fine = frame("kit.text('藍光', 200 + ms / 100, 300, { size: 80 })"), ugly = frame("kit.text('第一段文字', 300, 300, { size: 80 }) + kit.text('第二段文字', 400, 310, { size: 80 }) + (ms < 0 ? '' : '')");
let dir = '', app: Awaited<ReturnType<typeof start>>, P = '', cloud = 0, local = 0, sounds = 0;
const fake = createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  const send = (v: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(v));
  if (req.url === '/api/tags') return send({ models: [{ name: 'tiny', capabilities: ['completion'] }] });
  if (req.url?.startsWith('/v1/models')) return send({ data: [{ id: 'claude-opus-5-6', display_name: 'Claude Opus 5.6', capabilities: { structured_outputs: { supported: true }, effort: { medium: { supported: true } } } }] });
  if (req.url === '/api/chat') { local++; return send({ message: { content: `\`\`\`js\n${ugly}\n\`\`\`` }, done_reason: 'stop', eval_count: 1 }); }
  if (b.includes('音效設計師')) { sounds++; return send({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ shots: ['S01', 'S02'].filter((id) => b.includes(`為下面`) && new RegExp(`分鏡設計音效：[^。]*${id}`).test(b)).map((id) => ({ id, cues: id === 'S01' ? [{ sound: '彈出', word: '散射', loud: '輕', why: '重點' }] : [] })) }) }], usage: { output_tokens: 1 } }); }
  cloud++; send({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ code: fine }) }], usage: { output_tokens: 1 } });
});
const call = async (method: string, path: string, body?: unknown) => { const r = await fetch(`${app.origin}/api/${path}`, { method, headers: { 'x-director': '1', ...(body && !(body instanceof Uint8Array) ? { 'content-type': 'application/json' } : {}) }, body: body instanceof Uint8Array ? body as BodyInit : body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json() as any }; };
const ok = async <T = Project>(method: string, path: string, body?: unknown): Promise<T> => { const r = await call(method, path, body); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
const op = (o: Op) => ok('POST', `${P}/op`, o), pic = async (id: string) => (await ok('GET', P)).shots.find((s) => s.id === id)!.media.picture!;
const finish = async (t: MediaTask) => { while (t.state === 'running') { await new Promise((r) => setTimeout(r, 60)); t = (await ok<MediaTask[]>('GET', `${P}/media`)).find((x) => x.id === t.id)!; } return t; };
const auto = async (ids: string[], redo = false) => finish(await ok<MediaTask>('POST', `${P}/auto`, { ids, redo }));
const wav = (ms: number) => { const n = ms * 8, b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40); return b; };
const python = (() => { try { return execFileSync('where.exe', ['python'], { encoding: 'utf8' }).split(/\r?\n/).find((x) => x && !x.includes('WindowsApps')); } catch { return undefined; } })();

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'director-自動-')); await mkdir(join(dir, 'data'));
  const port = () => 20000 + Math.floor(Math.random() * 20000);
  for (;;) if (await new Promise<boolean>((r) => { fake.once('error', () => r(false)); fake.listen(port(), '127.0.0.1', () => r(true)); })) break;
  const base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`, git = createHash('sha1').update(`blob ${small.length}\0`).update(small).digest('hex'), sha = createHash('sha256').update(big).digest('hex');
  const m = (id: string, kind: 'tts' | 'asr') => ({ id, kind, name: id, use: '', lang: '', gpu: '', license: 'MIT', url: base, version: 'v1', base: `${base}/m/`, files: [{ path: 'config.json', size: small.length, hash: `git:${git}` }, { path: 'model.bin', size: big.length, hash: `sha256:${kind === 'asr' ? sha : '0'.repeat(64)}` }] }), rt = { lock: '', python: '3.12', check: 'import json', download: 1, installed: 1 };
  const catalog: Catalog = { models: [m('t1', 'tts'), m('a1', 'asr')], runtimes: { tts: rt, asr: rt }, uv: { url: `${base}/none`, size: 1, sha256: '' } };
  // 其他程式下載過的模型：第一個大小相同但內容不同，不能使用
  for (const [name, body] of [['models--a--fake', randomBytes(big.length)], ['models--b--real', big]] as const) { const d = join(dir, 'hub', name, 'snapshots/abc'); await mkdir(d, { recursive: true }); await writeFile(join(d, 'config.json'), small); await writeFile(join(d, 'model.bin'), body); }
  if (python) await writeFile(join(dir, 'data/models.json'), JSON.stringify({ models: {}, runtimes: { tts: { python, linked: true, dir: python } } }));
  await writeFile(join(dir, 'data/settings.json'), JSON.stringify({ schema: 1, projectsRoot: join(dir, '專案'), ollamaUrl: base, ai: { provider: 'ollama', model: 'tiny', effort: 'low' } }));
  app = await start({ port: port(), dataDir: join(dir, 'data'), credentialPrefix: PREFIX, apiBase: base, catalog, hubs: [join(dir, 'hub'), join(dir, '不存在')] });
  await ok('PUT', 'key', { key: `sk-test-not-a-real-key-${process.pid}` }); await ok('POST', 'check');
  P = `projects/${encodeURIComponent((await ok('POST', 'projects', { name: '自動', type: '專業知識教學' })).folder)}`;
  await ok('PUT', 'library/characters', { ...(await ok<AppState>('GET', 'state')).library.characters.find((c) => c.id === 'guang')!, voice: { source: 'record', speaker: '' } });
  await op({ op: 'pickCharacters', ids: ['guang'], none: false }); await op({ op: 'pickStyle', id: 'flat' }); await op({ op: 'pickFonts', title: 'noto', body: 'noto', number: 'noto' });
  await op({ op: 'pasteScript', text: '天空是藍的，因為空氣散射藍光。\n\n傍晚的天空會變紅。' });
});
after(async () => { await app.close(); fake.close(); await new Credentials(PREFIX).delete('claude-api'); await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }); });

test('挑選 AI：影響品質的工作用 Claude、付費先同意、自己指定的不更動', () => {
  const prov = (...ids: string[]) => ['claude-api', 'ollama'].map((id) => ({ id, state: ids.includes(id) ? 'ok' : 'none' }) as Provider), s = (x: object = {}) => ({ ai: { provider: 'ollama', model: 'tiny', effort: 'low' }, tasks: {}, ...x }) as Settings;
  const who = (x: Settings, p: Provider[], t: 'script' | 'storyboard' | 'animation' | 'review') => pickAi(x, p, t).choice.provider, all = prov('claude-api', 'ollama'), yes = s({ agreed: { paid: true } });
  assert.deepEqual((['script', 'review', 'storyboard', 'animation'] as const).map((t) => who(yes, all, t)), ['ollama', 'ollama', 'claude-api', 'claude-api'], '本機做得好的工作不付費');
  assert.equal(who(s(), all, 'animation'), 'ollama', '還沒同意就不使用依用量計費的連線');
  assert.equal(who(yes, prov('ollama'), 'animation'), 'ollama', '沒有 API KEY 時用本機模型');
  assert.equal(who(s({ tasks: { animation: { provider: 'ollama', model: 'tiny', effort: 'low' } }, agreed: { paid: true } }), all, 'animation'), 'ollama');
});
test('自動使用電腦上已有的模型，內容不符的不用', { skip: !python && '這台電腦沒有 Python' }, async () => {
  const s = await ok<AppState>('POST', `${P}/tidy`), [t1, a1] = s.models.models;
  assert.equal(a1.ready, true, a1.error); assert.equal(a1.linked, true); assert.match(a1.path, /models--b--real/); assert.equal(t1.ready, false);
});
test('本機做不好自動改交 Claude；沒有同意付費就不送出', async () => {
  await op({ op: 'finalize', on: true }); assert.match((await call('POST', `${P}/auto`, { ids: ['S01'] })).data.error, /還沒審核通過/);
  for (const id of ['S01', 'S02']) await op({ op: 'shot', id, patch: { summary: '藍光', note: '', layout: 'animation' } }); await op({ op: 'statuses', ids: ['S01'], status: 'approved' });
  const draw = async (id: string) => finish(await ok<MediaTask>('POST', `${P}/media`, { kind: 'picture', ids: [id] }));
  await draw('S01'); assert.deepEqual([local, cloud], [5, 0]); assert.equal((await pic('S01')).model, 'tiny'); assert.match((await pic('S01')).issues![0], /重疊/);
  await ok('PATCH', 'settings', { agreed: { paid: true }, tasks: { animation: { provider: 'ollama', model: 'tiny', effort: 'low' } } }); local = 0;
  await draw('S01'); assert.deepEqual([local, cloud], [2, 1]); const x = await pic('S01'); assert.equal(x.model, 'Claude Opus 5.6'); assert.equal(x.issues, undefined);
  await ok('PATCH', 'settings', { tasks: {} }); assert.equal((await ok<AppState>('GET', 'state')).settings.agreed?.paid, true);
});
test('一鍵製作：依序做完、單一分鏡失敗不中斷、有問題的舊動畫自動重做、可以取消', async () => {
  assert.equal((await call('POST', `${P}/voice?shot=S01&source=record`, wav(3000))).status, 200); await finish((await ok<MediaTask[]>('GET', `${P}/media`)).find((t) => t.kind === 'align') ?? { state: 'done' } as MediaTask);
  let t = await auto(['S01', 'S02']); assert.match(t.items[2].error, /S02 還沒審核通過，先略過/); assert.equal((await ok('GET', P)).shots[1].media.picture, null);
  await op({ op: 'statuses', ids: ['S02'], status: 'approved' }); local = cloud = 0; t = await auto(['S01', 'S02']); const [voice, , picture, sfx, check] = t.items;
  assert.match(voice.error, /S02.*自己錄音/, '只有做不了的分鏡會列出原因'); assert.equal(picture.state, 'done', picture.error); assert.equal(check.state, 'done', check.error); assert.equal(sfx.state, 'done', sfx.error);
  assert.deepEqual([local, cloud], [0, 1], '只做缺少的 S02，而且交給 Claude'); let p = await ok('GET', P); assert.ok(p.shots.every((s) => s.media.picture && p.checks[s.id]));
  assert.deepEqual(p.shots.map((s) => s.sfx?.map((c) => [c.name, c.word?.text])), [[['彈出', '散射']], []], 'AI 直接放好音效；不需要的分鏡記為不用'); assert.ok(p.shots.every((s) => s.storyboardStatus === 'approved')); sounds = 0;
  assert.deepEqual((await ok<MediaTask[]>('GET', `${P}/media`)).filter((x) => x.kind === 'check').length, 0, '子工作不另外列出');
  // 已經存檔、當時沒有發現重疊的舊動畫
  await writeFile(join(p.path, 'shots/S01', p.shots[0].media.picture!.file), ugly); const was = p.shots[0].media.picture!.version;
  cloud = 0; t = await auto(['S01']); assert.deepEqual([cloud, sounds], [1, 0], '設計過的音效不重做'); p = await ok('GET', P); assert.equal(p.shots[0].media.picture!.version, was + 1); assert.equal(p.checks.S01.findings.filter((f) => /重疊/.test(f.problem)).length, 0);
  // 取消會連同正在做的步驟一起停止
  const run = await ok<MediaTask>('POST', `${P}/auto`, { ids: ['S01', 'S02'], redo: false }); assert.equal((await call('POST', `${P}/auto`, { ids: ['S01'] })).status, 409); await ok('DELETE', `media/${run.id}`); assert.equal((await finish(run)).state, 'cancelled');
  for (const x of await ok<MediaTask[]>('GET', `${P}/media`)) assert.notEqual(x.state, 'running');
});
