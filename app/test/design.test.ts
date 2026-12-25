// 用文字設計聲音：產生試聽、儲存、各分鏡照同一段樣本唸、使用中不能刪除。用假的語音套件執行真正的 speech.py，不下載模型
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { start } from '../server/main.ts';
import { type Catalog, CATALOG } from '../server/models.ts';
import { pinyinOf, SYMBOLS, syllablesOf } from '../shared/readings.ts';
import type { AppState, MediaTask, ModelsState, Op, Project } from '../shared/types.ts';

const base = (() => { try { return execFileSync('where.exe', ['python'], { encoding: 'utf8' }).split(/\r?\n/).find((x) => x && !x.includes('WindowsApps')); } catch { return undefined; } })(), skip = !base && '這台電腦沒有 Python';
let dir = '', log = '', app: Awaited<ReturnType<typeof start>>;
const call = async (method: string, path: string, body?: unknown, signal?: AbortSignal) => { const r = await fetch(`${app.origin}/api/${path}`, { method, signal, headers: { 'x-director': '1', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json() as any }; };
const ok = async <T = Project>(method: string, path: string, body?: unknown): Promise<T> => { const r = await call(method, path, body); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
const calls = async () => (await readFile(log, 'utf8').catch(() => '')).split('\n').filter(Boolean).map((x) => JSON.parse(x));
let opts: Parameters<typeof start>[0];
before(async () => {
  if (!base) return;
  dir = await mkdtemp(join(tmpdir(), 'director-設計-')); log = join(dir, 'log.txt');
  execFileSync(base, ['-m', 'venv', '--without-pip', join(dir, 'py')]);
  const lib = join(dir, 'py/Lib/site-packages'), L = JSON.stringify(log);
  await writeFile(join(lib, 'torch.py'), 'bfloat16 = 1\nclass cuda:\n    is_available = staticmethod(lambda: True)\nmanual_seed = lambda n: None\n');
  await writeFile(join(lib, 'soundfile.py'), `import wave\ndef write(p, x, sr, subtype=None):\n    with wave.open(p, "wb") as f:\n        f.setparams((1, 2, sr, 0, "NONE", "")); f.writeframes(x)\ndef read(p, dtype=None):\n    with wave.open(p, "rb") as f:\n        return f.readframes(f.getnframes()), f.getframerate()\n`);
  await writeFile(join(lib, 'qwen_tts.py'), `import json, os, time\ndef note(**v):\n    with open(${L}, "a", encoding="utf-8") as f: f.write(json.dumps(v) + "\\n")\nclass Qwen3TTSModel:\n    @classmethod\n    def from_pretrained(cls, path, **k):\n        m = cls(); m.path = os.path.basename(path); return m\n    def generate_voice_design(self, text, instruct, language):\n        note(do="design", model=self.path, instruct=instruct)\n        if "很慢" in instruct: time.sleep(20)\n        return [b"\\x10\\x20" * 48000], 24000\n    def create_voice_clone_prompt(self, ref_audio, ref_text):\n        return [len(ref_audio[0]), ref_audio[1], ref_text]\n    def generate_voice_clone(self, text, language, voice_clone_prompt):\n        note(do="clone", model=self.path, text=text, ref=voice_clone_prompt)\n        return [b"\\x10\\x20" * 48000], 24000\n    def generate_custom_voice(self, text, language, speaker):\n        note(do="custom", model=self.path, speaker=speaker)\n        return [b"\\x10\\x20" * 48000], 24000\n`);
  const m = { name: '', use: '', lang: '', gpu: '', license: '', url: 'http://127.0.0.1:1', version: '1', base: 'http://127.0.0.1:1/' }, f = (path: string) => ({ path, size: 1, hash: 'git:0' }), rt = { lock: '', python: '3.12', check: 'import torch, qwen_tts', download: 1, installed: 5 };
  const catalog: Catalog = { models: [{ ...m, id: 'custom', kind: 'tts', files: [f('a')] }, { ...m, id: 'design', name: 'Qwen3-TTS 聲音設計', kind: 'tts', engine: 'design', files: [f('design/a'), f('base/a')] }], runtimes: { tts: rt, asr: rt }, uv: { url: m.url, size: 1, sha256: '' } };
  for (const x of ['c/a', 'd/design/a', 'd/base/a']) { await mkdir(join(dir, x, '..'), { recursive: true }); await writeFile(join(dir, x), 'x'); }
  await mkdir(join(dir, 'data')); await writeFile(join(dir, 'data/settings.json'), JSON.stringify({ schema: 1, projectsRoot: join(dir, '專案'), modelsRoot: join(dir, '模型') }));
  opts = { dataDir: join(dir, 'data'), credentialPrefix: `DirectorDeskTest-D${process.pid}`, apiBase: m.url, speechBase: m.url, catalog }; app = await start(opts);
});
after(async () => { if (!base) return; await app.close(); await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }); });

test('設計、儲存、唸旁白、刪除', { skip, timeout: 60000 }, async () => {
  const D = { gender: 'female', desc: '三十多歲，語氣溫和，語速適中' }, state = () => ok<AppState>('GET', 'state');
  let r = await call('POST', 'voices/design', D); assert.equal(r.status, 409); assert.match(r.data.error, /還沒安裝/);
  await ok('POST', 'models/custom/link', { path: join(dir, 'c'), python: join(dir, 'py') }); await ok('POST', 'models/design/link', { path: join(dir, 'd'), python: '' });
  assert.deepEqual((await ok<ModelsState>('GET', 'models')).models.map((m) => m.ready), [true, true], '兩個模型共用執行套件');
  for (const x of [{ ...D, gender: 'any' }, { ...D, desc: '好聽' }, { ...D, desc: '長'.repeat(301) }]) assert.equal((await call('POST', 'voices/design', x)).status, 400);

  const a = await ok<{ id: string; wav: string }>('POST', 'voices/design', D); assert.equal(Buffer.from(a.wav, 'base64').toString('latin1', 0, 4), 'RIFF');
  const [one] = await calls(); assert.equal(one.model, 'design'); assert.match(one.instruct, /^女性的声音。三十多岁/, '性別與描述都送進模型，並轉成簡體');
  assert.equal((await state()).models.speakers.some((x) => x.engine === 'design'), false, '還沒儲存就不會出現在清單');
  assert.equal((await call('POST', 'voices/save', { id: a.id, name: ' ' })).status, 400); assert.equal((await call('POST', 'voices/save', { id: '../x', name: '老師' })).status, 409);
  let s = await ok<AppState>('POST', 'voices/save', { id: a.id, name: '溫和老師' }); const v = s.models.speakers.find((x) => x.engine === 'design')!;
  assert.deepEqual([v.name, v.gender, v.accent, v.desc], ['溫和老師', 'female', 'mine', D.desc]);
  assert.equal((await call('POST', 'voices/save', { id: a.id, name: '另一個' })).status, 409); assert.equal((await ok<{ wav: string }>('GET', `voices/${v.id}`)).wav, a.wav); assert.equal((await call('GET', 'voices/design_000000000000')).status, 404);

  // 取消時馬上停止，之後可以再做
  const stop = new AbortController(), slow = call('POST', 'voices/design', { ...D, desc: '說話很慢的聲音' }, stop.signal).catch(() => 'stopped'); for (let i = 0; i < 200 && (await calls()).length < 2; i++) await new Promise((ok) => setTimeout(ok, 30));
  assert.equal((await call('POST', 'voices/design', D)).status, 409, '一次只產生一段'); stop.abort(); assert.equal(await slow, 'stopped');
  for (let i = 0; i < 100; i++) { r = await call('POST', 'voices/design', D); if (r.status === 200) break; await new Promise((ok) => setTimeout(ok, 50)); } assert.equal(r.status, 200, r.data.error);

  // 指定給角色：性別要相符；重新啟動後還在
  const guang = s.library.characters.find((c) => c.id === 'guang')!, bo = s.library.characters.find((c) => c.id === 'bo')!, voice = { source: 'local', speaker: v.id };
  assert.match((await call('PUT', 'library/characters', { ...guang, voice })).data.error, /「溫和老師」是女聲/); await ok('PUT', 'library/characters', { ...bo, voice });
  await app.close(); app = await start(opts); s = await state(); assert.ok(s.models.speakers.some((x) => x.id === v.id));

  let p = await ok('POST', 'projects', { name: '設計', type: '專業知識教學' }); const P = `projects/${encodeURIComponent(p.folder)}`, op = (o: Op) => ok('POST', `${P}/op`, o);
  await op({ op: 'pickCharacters', ids: ['bo'], none: false }); await op({ op: 'pasteScript', text: '天空是藍的。\n\n海也是藍的。' }); await op({ op: 'finalize', on: true });
  await writeFile(log, ''); let t = await ok<MediaTask>('POST', `${P}/media`, { kind: 'voice', ids: ['S01', 'S02'] });
  while (t.state === 'running') { await new Promise((ok) => setTimeout(ok, 40)); t = (await ok<MediaTask[]>('GET', `${P}/media`)).find((x) => x.id === t.id)!; }
  assert.deepEqual(t.items.map((i) => i.error), ['', '']); const L = await calls();
  assert.deepEqual(L.map((x) => [x.do, x.model, x.text]), [['clone', 'base', '天空是蓝的。'], ['clone', 'base', '海也是蓝的。']]); assert.deepEqual(L[0].ref, L[1].ref, '每個分鏡都照同一段樣本'); assert.match(L[0].ref[2], /^你好，很高兴/);
  p = await ok('GET', P); assert.deepEqual(p.shots.map((x) => x.media.voice!.speaker), [v.id, v.id]); assert.match((await ok<{ markdown: string }>('GET', `${P}/handoff`)).markdown, /小波（.*聲音 自己設計的聲音/);

  // 使用中不能刪除；刪除後做好的人聲還在，重新產生時說明原因
  assert.match((await call('DELETE', `voices/${v.id}`)).data.error, /角色「小波」正在使用/); await ok('PUT', 'library/characters', { ...bo, voice: { source: 'local', speaker: 'Serena' } });
  s = await ok<AppState>('DELETE', `voices/${v.id}`); assert.equal(s.models.speakers.some((x) => x.id === v.id), false); assert.ok(await stat(join(dir, 'data/voices/trash')));
  r = await call('POST', `${P}/media`, { kind: 'voice', ids: ['S01'] }); assert.equal(r.status, 409); assert.match(r.data.error, /不在這台電腦/); assert.ok((await ok('GET', P)).shots[0].media.voice);
});
test('移除其中一個模型，共用的執行套件要留著', { skip }, async () => {
  const rt = join(dir, 'own'); await mkdir(rt); await writeFile(join(rt, 'python.exe'), ''); await writeFile(join(rt, 'director-desk.json'), '{}');
  await app.close(); const file = join(dir, 'data/models.json'), saved = JSON.parse(await readFile(file, 'utf8')); saved.runtimes.tts = { python: join(rt, 'python.exe'), linked: false, dir: rt }; await writeFile(file, JSON.stringify(saved)); app = await start(opts);
  let m = (await ok<ModelsState>('GET', 'models')).models; assert.deepEqual(m.map((x) => x.frees), [0, 0], '不會說會釋出共用套件的空間');
  m = (await ok<ModelsState>('POST', 'models/custom/remove')).models; assert.deepEqual(m.map((x) => x.ready), [false, true]); assert.ok(await stat(join(rt, 'python.exe')));
  await ok('POST', 'models/design/remove'); assert.equal(await stat(rt).catch(() => null), null, '最後一個移除時才一起刪除');
});
test('正式清單與拼音對照', () => {
  const m = CATALOG.models.find((x) => x.engine === 'design')!; assert.equal(new Set(m.files.map((f) => f.path)).size, 22);
  assert.ok(m.files.every((f) => /^(design|base)\/[\w./-]+$/.test(f.path) && /^(sha256:[\da-f]{64}|git:[\da-f]{40})$/.test(f.hash) && f.url!.startsWith(`https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-${f.path.startsWith('design') ? 'VoiceDesign/resolve/5ecdb67' : 'Base/resolve/fd4b254'}`) && f.url!.endsWith(f.path.slice(f.path.indexOf('/')))));
  for (const [z, p] of [['ㄋㄩˇ', 'nv 3'], ['ㄌㄩㄝˋ', 'lue 4'], ['ㄑㄩˋ', 'qu 4'], ['ㄕˋ', 'shi 4'], ['ㄉㄜ˙', 'de 5'], ['ㄏㄨㄥˊ', 'hong 2'], ['ㄨㄥ', 'weng 1'], ['ㄒㄧㄥˊ ㄗㄡˇ', 'xing 2 zou 3']]) assert.equal(pinyinOf(z), p);
  // 畫面上能儲存的注音都要轉得出來
  const [I, V] = SYMBOLS.map((x) => [...x]); let n = 0; for (const a of ['', ...I]) for (const b of ['', 'ㄧ', 'ㄨ', 'ㄩ']) for (const c of ['', ...V.slice(3)]) { const z = a + b + c; if (z && syllablesOf(z)?.length === 1) { n++; assert.match(pinyinOf(z), /^[a-z]+ 1$/, z); } } assert.ok(n > 400);
});
