// BreezyVoice：旁白整理、聲音檢查與重做、模型管理、執行失敗時的收尾。不下載也不使用真正的模型
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { faultOf, join16, narrate, openBreezy, trim } from '../server/breezy.ts';
import { findBrowser } from '../server/browser.ts';
import { LibraryStore } from '../server/library.ts';
import { start } from '../server/main.ts';
import { type Catalog, CATALOG, SPEAKERS } from '../server/models.ts';
import { voiceStale } from '../server/tracks.ts';
import { halve, partsOf, spokenNumbers } from '../shared/spoken.ts';
import type { ModelsState, Op, Project, Shot, VoiceTake } from '../shared/types.ts';

const RATE = 22050;
/** 像說話一樣有強弱的測試音 */
const voice = (sec: number, k = 0.05) => new Float32Array(Math.round(sec * RATE)).map((_, i) => Math.sin(i / 9) * k * (1 + Math.sin(i / 900)));

test('數字改成國字的唸法', () => {
  for (const [a, b] of [['1960 年代', '一九六零 年代'], ['2026-12-25', '二零二六年十二月二十五日'], ['0.5 元', '零點五 元'], ['2個、2 種、第2章、2月', '兩個、兩 種、第二章、二月'], ['200 與 2,000 與 22000', '兩百 與 兩千 與 兩萬兩千'], ['10500、1010、110000、100000000', '一萬零五百、一千零一十、十一萬、一億'],
    ['50%，10~20%', '百分之五十，十到百分之二十'], ['14:00 到 2:30', '十四點 到 兩點三十分'], ['3:1，1/2', '三比一，二分之一'], ['NT$1,200、US$30', '一千兩百元、三十美元'], ['-5 度', '負五 度'], ['0912345678', '零九一二三四五六七八'], ['１２３', '一百二十三']]) assert.equal(spokenNumbers(a), b, a);
});
test('旁白切成短句，注音跟著字，連續標點只算一次', () => {
  assert.deepEqual(partsOf('MIT 的教授指出，玩家可以自由決策，但每一場都一樣。').map((x) => x.text.at(-1)), ['，', '。']);
  const L = partsOf('這個星期，長大的孩子（3 位）——都要「長大」！！……', [{ word: '長大', zhuyin: 'ㄓㄤˇ ㄉㄚˋ' }, { word: '星期', zhuyin: 'ㄒㄧㄥ ㄑㄧˊ' }]), all = L.map((x) => x.text).join('');
  assert.match(all, /星\[:ㄒㄧㄥ1\]期\[:ㄑㄧ2\]/); assert.equal(all.match(/長\[:ㄓㄤ3\]大\[:ㄉㄚ4\]/g)!.length, 2); assert.doesNotMatch(all, /[「」（）—…]|[，！。]{2}/); assert.equal(L.at(-1)!.pause, 0);
  const long = partsOf('沒有標點的很長一段文字'.repeat(8)); assert.ok(long.length > 1 && long.every((x) => [...x.text].length <= 40)); assert.equal(long.map((x) => x.text).join(''), '沒有標點的很長一段文字'.repeat(8), '切開後一個字都不能少');
  assert.deepEqual(partsOf('……'), []); assert.equal(halve({ text: '太短了', pause: 0 }), null);
  const [a, b] = halve({ text: '長[:ㄓㄤ3]大[:ㄉㄚ4]以後的孩子都要學會照顧自己。', pause: 9 })!; assert.equal(a.text + b.text, '長[:ㄓㄤ3]大[:ㄉㄚ4]以後的孩子都要學會照顧自己。'); assert.equal(b.pause, 9);
});
test('找出雜訊、爆音、漏字、拖太長', () => {
  const t = '十個字的旁白內容測試', pop = voice(2.5); pop[9000] = 0.99; const bad = voice(2.5); bad[5] = NaN;
  assert.equal(faultOf(voice(2.5), t), ''); assert.equal(faultOf(new Float32Array(0), t), '雜訊'); assert.equal(faultOf(bad, t), '雜訊'); assert.equal(faultOf(new Float32Array(55000).fill(0.99), t), '雜訊');
  assert.equal(faultOf(pop, t), '爆音'); assert.equal(faultOf(new Float32Array(55000), t), '沒有聲音'); assert.equal(faultOf(voice(0.5), t), '漏字'); assert.equal(faultOf(voice(12), t), '拖太長');
});
test('有問題的片段會重做，仍失敗就切短，不會放進成品', async () => {
  const P = [{ text: '這一段有十個字以上的內容。', pause: 300 }, { text: '第二段。', pause: 0 }], seeds: number[] = []; let n = 0;
  const pcm = await narrate(async (_t, _v, s) => { seeds.push(s); return ++n <= 2 ? new Float32Array(9) : voice(1.6); }, P, 'v', 3);
  assert.equal(n, 4, '前兩次失敗，第三次成功，再做第二段'); assert.equal(new Set(seeds).size, 4, '每次都換亂數'); assert.ok(pcm.length / 2 / RATE > 3);
  const asked: string[] = []; await narrate(async (t) => { asked.push(t); return t.length > 8 ? new Float32Array(0) : voice(1); }, [P[0]], 'v', 1); assert.equal(asked.length, 6, '四次失敗後切成兩段');
  await assert.rejects(narrate(async () => new Float32Array(0), [P[1]], 'v', 1), /「第二段。」試了幾次都有雜訊/);
});
test('剪掉頭尾安靜並調整音量', () => {
  const w = new Float32Array(RATE * 3); w.set(voice(1), RATE); const t = trim(w); assert.ok(t.length < RATE * 1.2 && t.length >= RATE, String(t.length));
  const peak = (b: Buffer) => { let m = 0; for (let i = 0; i < b.length; i += 2) m = Math.max(m, Math.abs(b.readInt16LE(i))); return m / 32768; }, a = join16([{ w: voice(1, 0.01), pause: 0 }]), b = join16([{ w: voice(1, 0.2), pause: 0 }]); assert.ok(Math.abs(peak(a) - peak(b)) < 0.01); assert.ok(peak(b) < 0.86);
});
test('指定讀音改過時，只有會套用的聲音要重做', () => {
  const s = { narration: '長大以後', characters: [] } as unknown as Shot, v = (source: string, speaker: string) => ({ source, speaker, narration: '長大以後' }) as VoiceTake, R = [{ word: '長大', zhuyin: 'ㄓㄤˇ ㄉㄚˋ' }];
  assert.equal(voiceStale(v('local', 'Breezy_female'), s, R, []), '指定讀音已改過'); assert.equal(voiceStale(v('local', 'Serena'), s, R, []), '');
});

test('預設人聲：新設定用 BreezyVoice；舊設定只換一次，先留備份', async () => {
  const d = await mkdtemp(join(tmpdir(), 'director-聲音-')), open = async () => { const l = new LibraryStore(d); await l.load(); return l; }, J = async (f: string) => JSON.parse(await readFile(join(d, f), 'utf8')), who = (l: LibraryStore) => l.library.characters.map((c) => c.voice?.speaker);
  try {
    const n = await open(); assert.deepEqual(n.settings.voice, { source: 'local', speaker: 'Breezy_female' }); assert.deepEqual(who(n), ['Breezy_male', 'Breezy_female', 'Breezy_male', 'Breezy_male', 'Breezy_female', 'Breezy_male']); assert.ok(!(await readdir(d)).some((x) => x.includes('換聲音前')), '新設定不需要備份');
    // 舊設定：本機、Azure、還沒指定聲音、自己錄音、不分性別、沒有性別
    const c = n.library.characters[0], mk = (id: string, gender: unknown, voice: unknown) => ({ ...c, id, name: id, gender, voice }), v = (source: string, speaker: string) => ({ source, speaker });
    const { voices: _, ...lib } = n.library, L = { ...lib, characters: [mk('a', 'male', v('local', 'Uncle_Fu')), mk('b', 'female', v('cloud', 'zh-TW-HsiaoChenNeural')), mk('c', 'male', undefined), mk('d', 'female', v('record', '')), mk('e', 'any', v('local', 'Serena')), mk('f', undefined, undefined)] };
    await writeFile(join(d, 'library.json'), JSON.stringify(L)); await writeFile(join(d, 'settings.json'), JSON.stringify({ schema: 1, projectsRoot: d, azureRegion: 'eastasia', voice: v('record', '') }));
    const o = await open(); assert.deepEqual(who(o), ['Breezy_male', 'Breezy_female', 'Breezy_male', '', 'Serena', undefined]); assert.deepEqual((await J('settings.json')).voice, v('local', 'Breezy_female')); assert.equal((await J('settings.json')).azureRegion, 'eastasia', '備選的設定要留著');
    assert.deepEqual((await J('settings.換聲音前.json')).voice, v('record', '')); assert.equal((await J('library.換聲音前.json')).characters[0].voice.speaker, 'Uncle_Fu');
    // 之後自己改選其他聲音，重新開啟時不能又被換回來
    o.settings.voice = v('local', 'Serena') as typeof o.settings.voice; await o.saveSettings(); await o.put('characters', mk('a', 'male', v('local', 'Uncle_Fu')) as typeof c);
    const again = await open(); assert.equal(again.settings.voice.speaker, 'Serena'); assert.equal(who(again)[0], 'Uncle_Fu'); assert.equal((await J('library.換聲音前.json')).characters[0].voice.speaker, 'Uncle_Fu');
  } finally { await rm(d, { recursive: true, force: true }); }
});

/* ---------- 模型管理：假的下載來源 ---------- */
let dir = '', app: Awaited<ReturnType<typeof start>>; const body = Buffer.from('model'), asked: string[] = [];
const fake = createServer((req, res) => { asked.push(req.url!); res.writeHead(200, { 'content-length': body.length }).end(body); });
const call = async (method: string, path: string, data?: unknown) => { const r = await fetch(`${app.origin}/api/${path}`, { method, headers: { 'x-director': '1', ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }); return { status: r.status, data: await r.json() as any }; };
const ok = async <T = Project>(method: string, path: string, data?: unknown): Promise<T> => { const r = await call(method, path, data); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'director-台灣-')); await mkdir(join(dir, 'data'));
  // 系統隨機分到的連接埠可能是 fetch 禁用的，所以自己從安全範圍挑
  for (;;) if (await new Promise<boolean>((r) => { fake.once('error', () => r(false)); fake.listen(20000 + Math.floor(Math.random() * 20000), '127.0.0.1', () => r(true)); })) break;
  const base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`, hash = `sha256:${createHash('sha256').update(body).digest('hex')}`, m = { name: '', use: '', lang: '', gpu: '', license: '', url: base, version: '1', base: `${base}/hf/` }, f = (path: string, url?: string) => ({ path, size: body.length, hash, url });
  const rt = { lock: '', python: '3.12', check: 'import json', download: 1, installed: 1 }, catalog: Catalog = { models: [{ ...m, id: 'q', kind: 'tts', files: [f('a.bin')] }, { ...m, id: 'b', kind: 'tts', engine: 'chrome', files: [f('v/a.bin'), f('ort/x.mjs', `${base}/cdn/x.mjs`)] }], runtimes: { tts: rt, asr: rt }, uv: { url: base, size: 1, sha256: '' } };
  // q 已經有自己的執行環境；移除 b 時不能動到
  await mkdir(join(dir, 'py')); await writeFile(join(dir, 'py/python.exe'), ''); await writeFile(join(dir, 'py/director-desk.json'), '{}'); await mkdir(join(dir, 'q')); await writeFile(join(dir, 'q/a.bin'), body);
  await writeFile(join(dir, 'data/models.json'), JSON.stringify({ models: { q: { path: join(dir, 'q'), linked: true, verified: [] } }, runtimes: { tts: { python: join(dir, 'py/python.exe'), linked: false, dir: join(dir, 'py') } } }));
  await writeFile(join(dir, 'data/settings.json'), JSON.stringify({ schema: 1, projectsRoot: join(dir, '專案'), modelsRoot: join(dir, '模型'), voice: { source: 'local', speaker: 'Breezy_female' } }));
  app = await start({ port: 20000 + Math.floor(Math.random() * 20000), dataDir: join(dir, 'data'), credentialPrefix: `DirectorDeskTest-B${process.pid}`, apiBase: base, catalog });
});
after(async () => { await app.close(); fake.close(); await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }); });

test('模型：不需要 Python，各檔案從指定來源下載；移除時不影響其他模型', async () => {
  const get = async (id: string) => (await ok<ModelsState>('GET', 'models')).models.find((x) => x.id === id)!;
  assert.deepEqual([(await get('b')).engine, (await get('b')).state, (await get('b')).runtimeDownload, (await get('q')).ready], ['chrome', 'none', 0, true]);
  // 只裝了 Qwen 時，不能用 BreezyVoice 產生
  const p = await ok('POST', 'projects', { name: '台灣', type: '專業知識教學' }), P = `projects/${encodeURIComponent(p.folder)}`, op = (o: Op) => ok('POST', `${P}/op`, o);
  await op({ op: 'pickCharacters', ids: [], none: true }); await op({ op: 'pickStyle', id: 'flat' }); await op({ op: 'pickFonts', title: 'noto', body: 'noto', number: 'noto' }); await op({ op: 'pasteScript', text: '天空是藍的。' }); await op({ op: 'shot', id: 'S01', patch: { summary: '藍', note: '藍光移動', layout: 'animation' } }); await op({ op: 'finalize', on: true });
  const no = await call('POST', `${P}/media`, { kind: 'voice', ids: ['S01'] }); assert.equal(no.status, 409); assert.match(no.data.error, /BreezyVoice 還沒安裝/);
  asked.length = 0; await ok('POST', 'models/b/download', {}); for (let i = 0; i < 200 && (await get('b')).state === 'down'; i++) await new Promise((r) => setTimeout(r, 25));
  const b = await get('b'); assert.equal(b.ready, true, b.error); assert.deepEqual(asked, ['/hf/v/a.bin', '/cdn/x.mjs']); assert.equal(b.runtime.path, '');
  await ok('POST', 'models/b/remove'); assert.equal((await get('b')).state, 'none'); assert.equal((await get('q')).ready, true); assert.ok(await stat(join(dir, 'py/python.exe')), '其他模型的執行套件要留著'); assert.equal(await stat(join(dir, '模型/b')).catch(() => null), null);
});
test('正式清單：聲音代號、網址與大小都合理', () => {
  const m = CATALOG.models.find((x) => x.engine === 'chrome')!; assert.ok(m.files.every((f) => /^[\w./-]+$/.test(f.path) && !f.path.includes('..') && /^(sha256:[\da-f]{64}|git:[\da-f]{40})$/.test(f.hash))); assert.deepEqual(m.files.filter((f) => f.url).map((f) => new URL(f.url!).host), ['cdn.jsdelivr.net', 'cdn.jsdelivr.net']);
  assert.deepEqual(SPEAKERS.filter((x) => x.engine === 'chrome').map((x) => x.gender), ['female', 'male']); assert.ok(SPEAKERS.every((x) => /^\w{1,40}$/.test(x.id)));
});
test('模型壞掉時說明原因，並關閉瀏覽器', { skip: !findBrowser() && '這台電腦沒有 Chrome', timeout: 60000 }, async () => {
  // 用自己的暫存資料夾，才不會數到同時執行的其他測試
  const old = process.env.TEMP, own = join(dir, 'temp'); await mkdir(own); process.env.TEMP = own;
  try { await assert.rejects(openBreezy(join(dir, 'q'), ['a.bin'], AbortSignal.timeout(50000)), (e: Error) => /BreezyVoice/.test(e.message)); } finally { process.env.TEMP = old; }
  assert.deepEqual(await readdir(own), [], '暫存資料夾要清掉');
});
