import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Azure, toAnchors, toWav } from '../server/azure.ts';
import { Credentials } from '../server/credentials.ts';
import { start } from '../server/main.ts';
import { alignState } from '../shared/timing.ts';
import { castDiff, redoCount, voiceGroups, voicesOf } from '../shared/voices.ts';
import type { AppState, MediaTask, Op, Project } from '../shared/types.ts';

// 全部連到這裡的假 Azure，不會連到真正的服務
const KEY = `NotARealKey${process.pid}`.padEnd(32, '0'), PREFIX = `DirectorDeskTest-Z${process.pid}`, HSIAO = 'zh-TW-HsiaoChenNeural', HD = 'zh-TW-HsiaoChen:DragonLatestNeural', YUN = 'zh-TW-YunJheNeural';
type Mode = 'ok' | 'bad' | 'drop' | 'quota' | 'silent' | 'half' | 'hang';
let dir = '', app: Awaited<ReturnType<typeof start>>, modes: Mode[] = [], ssml: string[] = [], tries = 0, down = false;
const fake = createServer((req, res) => {
  if (down) { res.writeHead(503).end(); return; }
  if (req.headers['ocp-apim-subscription-key'] !== KEY) { res.writeHead(401).end(); return; }
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify([{ ShortName: HSIAO, LocalName: '曉臻', Gender: 'Female', Locale: 'zh-TW' }, { ShortName: HD, LocalName: '曉臻 HD', Gender: 'Female', Locale: 'zh-TW' }, { ShortName: YUN, LocalName: '雲哲', Gender: 'Male', Locale: 'zh-TW' }, { ShortName: 'zh-CN-XiaoxiaoNeural', LocalName: '晓晓', Gender: 'Female', Locale: 'zh-CN' }, { ShortName: 'zh-CN-YunzeNeural', LocalName: '云泽', Gender: 'Male', Locale: 'zh-CN', VoiceTag: { VoicePersonalities: ['Deep', 'Calm', 'Unknown'] } }, { ShortName: 'zh-CN-Xiaochen:DragonHDLatestNeural', LocalName: '晓辰 Dragon HD Latest', Gender: 'Female', Locale: 'zh-CN' }, { ShortName: 'zh-CN-liaoning-XiaobeiNeural', LocalName: '晓北 辽宁', Gender: 'Female', Locale: 'zh-CN-liaoning' }, { ShortName: 'en-US-JennyNeural', LocalName: 'Jenny', Gender: 'Female', Locale: 'en-US' }]));
});
const frame = (op: number, b: Buffer) => { const h = b.length < 126 ? Buffer.from([0x80 | op, b.length]) : b.length < 65536 ? Buffer.from([0x80 | op, 126, b.length >> 8, b.length & 255]) : (() => { const x = Buffer.alloc(10); x[0] = 0x80 | op; x[1] = 127; x.writeUInt32BE(b.length, 6); return x; })(); return Buffer.concat([h, b]); };
/** 前 200 毫秒安靜，接著一個字 250 毫秒的聲音，最後 800 毫秒安靜 */
const tone = (chars: number) => { const a = 9600, n = chars * 12000, b = Buffer.alloc((a + n + 38400) * 2); for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.cos(i / 9) * 8000), (a + i) * 2); return b; };
fake.on('upgrade', (req, sock: Duplex) => {
  sock.on('error', () => {}); tries++;
  const mode = modes.shift() ?? 'ok'; let closing = false;
  if (mode === 'drop' || req.headers['ocp-apim-subscription-key'] !== KEY || req.url !== '/tts/cognitiveservices/websocket/v1') { sock.end('HTTP/1.1 429 Too Many Requests\r\ncontent-length: 0\r\n\r\n'); return; }
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')}\r\n\r\n`);
  let buf = Buffer.alloc(0);
  sock.on('data', (d: Buffer) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      if (buf.length < 6) return;
      let n = buf[1] & 127, at = 2; if (n === 126) { n = buf.readUInt16BE(2); at = 4; }
      if (buf.length < at + 4 + n) return;
      const op = buf[0] & 15, mask = buf.subarray(at, at + 4), body = Buffer.from(buf.subarray(at + 4, at + 4 + n)).map((x, i) => x ^ mask[i % 4]); buf = buf.subarray(at + 4 + n);
      if (op === 8) { if (closing) sock.end(); else sock.end(frame(8, Buffer.alloc(0))); return; }
      const text = Buffer.from(body).toString('utf8'); if (!text.startsWith('Path: ssml\r\n')) { if (text.startsWith('Path: synthesis.context')) assert.match(text, /"wordBoundaryEnabled":true.*raw-48khz-16bit-mono-pcm/); continue; }
      ssml.push(text.slice(text.indexOf('\r\n\r\n') + 4));
      if (mode === 'hang') return;
      const id = /X-RequestId: (\w+)/.exec(text)![1], say = (path: string, v: object) => sock.write(frame(1, Buffer.from(`X-RequestId:${id}\r\nContent-Type:application/json; charset=utf-8\r\nPath:${path}\r\n\r\n${JSON.stringify(v)}`)));
      const close = (code: number, why: string) => (closing = true) && sock.write(frame(8, Buffer.concat([Buffer.from([code >> 8, code & 255]), Buffer.from(why)])));
      if (mode === 'bad') { close(1007, 'Invalid SSML'); return; }
      if (mode === 'quota') { close(1007, 'Quota Exceeded'); return; }
      const plain = /<voice[^>]*>([^]*)<\/voice>/.exec(ssml.at(-1)!)![1], raw = plain.replace(/<[^>]*>/g, '').replace(/&#(\d+);/g, (_, c) => String.fromCharCode(c)), words = [...new Intl.Segmenter('zh-Hant', { granularity: 'word' }).segment(raw)].filter((w) => /[\p{L}\p{N}]/u.test(w.segment));
      say('turn.start', { context: { serviceTag: 'x' } });
      const pcm = tone([...raw].filter((c) => /[\p{L}\p{N}]/u.test(c)).length); let k = 0;
      say('audio.metadata', { Metadata: words.map((w) => { const m = { Type: 'WordBoundary', Data: { Offset: 2_000_000 + k * 2_500_000, Duration: w.segment.length * 2_500_000, text: { Text: w.segment.replace(/&/g, '&amp;'), Length: w.segment.length, BoundaryType: 'WordBoundary' } } }; k += w.segment.length; return m; }) });
      if (mode !== 'silent') for (let i = 0; i < pcm.length; i += 90001) { const h = Buffer.from(`X-RequestId:${id}\r\nX-StreamId:s\r\nPath:audio\r\n`), l = Buffer.alloc(2); l.writeUInt16BE(h.length); sock.write(frame(2, Buffer.concat([l, h, pcm.subarray(i, i + 90001)]))); if (mode === 'half') { close(1011, ''); return; } }
      say('audio.metadata', { Metadata: [{ Type: 'SessionEnd', Data: { Offset: 1 } }] }); say('turn.end', {});
    }
  });
});

const call = async (method: string, path: string, body?: unknown) => { const r = await fetch(`${app.origin}/api/${path}`, { method, headers: { 'x-director': '1', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json() as any }; };
const ok = async <T = Project>(method: string, path: string, body?: unknown): Promise<T> => { const r = await call(method, path, body); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
const P = (f: string) => `projects/${encodeURIComponent(f)}`, op = (f: string, o: Op) => ok('POST', `${P(f)}/op`, o);
const wait = async (f: string, t: MediaTask) => { while (t.state === 'running') { await new Promise((r) => setTimeout(r, 30)); t = (await ok<MediaTask[]>('GET', `${P(f)}/media`)).find((x) => x.id === t.id)!; } return t; };
const make = async (f: string, ids: string[]) => wait(f, await ok<MediaTask>('POST', `${P(f)}/media`, { kind: 'voice', ids }));

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'director-雲端-'));
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  await mkdir(join(dir, 'data')); await writeFile(join(dir, 'data/settings.json'), JSON.stringify({ schema: 1, projectsRoot: join(dir, '專案') }));
  app = await start({ dataDir: join(dir, 'data'), credentialPrefix: PREFIX, apiBase: `${base}/none`, speechBase: base });
});
after(async () => { await app.close(); fake.close(); fake.closeAllConnections(); await new Credentials(PREFIX).delete('azure-speech'); await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

test('逐字時間：詞內平均分配、重複的詞依序對應、對不到的略過', () => {
  assert.deepEqual(toAnchors('光，光線 A&B。', [{ text: '光', at: 100, ms: 200 }, { text: '光線', at: 500, ms: 400 }, { text: '不存在', at: 900, ms: 10 }, { text: 'A&B', at: 1000, ms: 300 }]), [{ pos: 0, at: 100 }, { pos: 2, at: 500 }, { pos: 3, at: 700 }, { pos: 5, at: 1000 }, { pos: 7, at: 1150 }]);
  const { wav, cut } = toWav(tone(2)); assert.equal(cut, 160); assert.equal((wav.length - 44) / 96, 500 + 40 + 120);
});
test('Azure 金鑰：格式、區域、存放位置', async () => {
  const put = (key: string, region: string) => call('PUT', 'cloud', { key, region });
  for (const r of ['evil.com/', 'eastasia.evil.com', 'a@b', '']) assert.equal((await put(KEY, r)).status, 400, r);
  assert.equal((await put('', 'eastasia')).status, 400, '第一次一定要有金鑰'); assert.equal((await put('有中文的金鑰有中文的金鑰有中文的金鑰', 'eastasia')).status, 400);
  assert.equal((await call('PATCH', 'settings', { voice: { source: 'cloud', speaker: '"><x' } })).status, 400);
  let s = (await put('W'.repeat(32), 'eastasia')).data as AppState; assert.equal(s.cloud.state, 'login'); assert.match(s.cloud.detail, /金鑰無效/);
  s = (await put(KEY, 'East Asia')).data; assert.equal(s.cloud.state, 'ok'); assert.equal(s.cloud.region, 'eastasia'); assert.equal(s.cloud.keyTail, KEY.slice(-4)); assert.deepEqual(s.cloud.voices.map((v) => v.id), [HSIAO, HD, YUN, 'zh-CN-XiaoxiaoNeural', 'zh-CN-YunzeNeural', 'zh-CN-Xiaochen:DragonHDLatestNeural'], '只列出台灣國語與普通話，不含方言與外語');
  assert.deepEqual(s.cloud.voices.slice(3).map((v) => [v.name, v.note, v.accent]), [['曉曉', '普通話女聲，溫暖', 'cn'], ['雲澤', '普通話男聲，低沉、沉穩', 'cn'], ['曉辰 Dragon HD Latest', '普通話女聲・HD，單價較高', 'cn']]);
  assert.ok(!JSON.stringify(s).includes(KEY));
  s = (await put('', 'japaneast')).data; assert.equal(s.cloud.region, 'japaneast', '可以只改區域');
  for (const f of await readdir(join(dir, 'data'), { recursive: true })) { const p = join(dir, 'data', f); if ((await stat(p)).isFile()) assert.ok(!(await readFile(p, 'utf8')).includes(KEY), f); }
  tries = 0; const a = await ok<{ wav: string }>('POST', 'cloud/preview', { voice: HD }); await ok('POST', 'cloud/preview', { voice: HD }); assert.equal(Buffer.from(a.wav, 'base64').toString('latin1', 0, 4), 'RIFF'); assert.equal(tries, 1, '重複試聽不再計費');
});
test('聲音分類，普通話音色的讀音改用拼音', async () => {
  const s = await ok<AppState>('GET', 'state'), G = voiceGroups(voicesOf(s.models.speakers, s.cloud.voices));
  assert.deepEqual(G.map((g) => [g.name, g.voices.length]), [['台灣口音・本機，免費', 2], ['台灣口音・Azure，依字數計費', 2], ['台灣口音・Azure HD，單價較高', 1], ['普通話・本機，免費', 3], ['普通話・Azure，依字數計費', 2], ['普通話・Azure HD，單價較高', 1], ['地方口音・本機，免費', 2]]);
  assert.equal(G.reduce((n, g) => n + g.voices.length, 0), s.models.speakers.length + s.cloud.voices.length, '每個聲音都只出現一次');
  const az = new Azure({ get: async () => KEY } as unknown as Credentials, () => 'eastasia', `http://127.0.0.1:${(fake.address() as AddressInfo).port}`), R = [{ word: '長大', zhuyin: 'ㄓㄤˇ ㄉㄚˋ' }], go = async (v: string) => { await az.speak('他長大了', v, AbortSignal.timeout(5000), R); return ssml.at(-1)!; };
  assert.match(await go('zh-CN-XiaoxiaoNeural'), /xml:lang="zh-CN".*ph="zhang 3 da 4">長大</); assert.match(await go(HSIAO), /xml:lang="zh-TW".*ph="ㄓㄤˇ ㄉㄚˋ">長大</);
});
test('角色的性別與聲音要相符，沒指定時不會改用預設人聲', async () => {
  const lib = async () => (await ok<AppState>('GET', 'state')).library.characters, put = (id: string, o: object) => lib().then((L) => call('PUT', 'library/characters', { ...L.find((c) => c.id === id)!, ...o }));
  assert.deepEqual((await lib()).slice(0, 3).map((c) => [c.gender, c.voice?.speaker]), [['male', 'Breezy_male'], ['female', 'Breezy_female'], ['male', 'Breezy_male']], '預設依性別選用聲音');
  for (const id of ['guang', 'bo']) assert.equal((await put(id, { voice: undefined })).status, 200);
  const he = { source: 'cloud', speaker: YUN }, she = { source: 'cloud', speaker: HSIAO };
  assert.match((await put('guang', { voice: she })).data.error, /「阿光」是男性，但「曉臻」是女聲/); assert.match((await put('guang', { voice: { source: 'local', speaker: 'Serena' } })).data.error, /「Serena」是女聲/); assert.match((await put('bo', { voice: he })).data.error, /「小波」是女性，但「雲哲」是男聲/);
  assert.equal((await put('guang', { gender: '男' })).status, 400); assert.equal((await put('guang', { voice: { source: 'cloud', speaker: '"><x' } })).status, 400); assert.equal((await lib())[0].voice, undefined, '沒通過就不會儲存');
  for (const o of [{ gender: 'any', voice: she }, { gender: 'male', voice: { source: 'record', speaker: '' } }]) assert.equal((await put('dun', o)).status, 200);

  // 預設人聲是女聲；男性角色還沒指定聲音時要擋下，不能用女聲唸
  await ok('PATCH', 'settings', { voice: she }); let p = await ok('POST', 'projects', { name: '角色聲音', type: '專業知識教學' }); const f = p.folder, gen = (ids: string[]) => call('POST', `${P(f)}/media`, { kind: 'voice', ids });
  await op(f, { op: 'pickCharacters', ids: ['guang', 'bo'], none: false }); await op(f, { op: 'pasteScript', text: '第一段。\n\n第二段。\n\n第三段。' }); const say = (id: string, ...L: string[]) => op(f, { op: 'shot', id, patch: { characters: L.map((characterId) => ({ characterId, expression: '微笑' })) } });
  await say('S01', 'guang', 'bo'); await say('S02', 'bo'); await op(f, { op: 'finalize', on: true });
  let r = await gen(['S01']); assert.equal(r.status, 409); assert.match(r.data.error, /S01 不能產生人聲：「阿光」還沒指定聲音來源/);
  assert.equal((await put('bo', { voice: she })).status, 200); assert.deepEqual((await ok('GET', P(f))).snapshot.characters.map((c) => c.voice?.speaker), [undefined, HSIAO], '缺少的聲音會自動補進專案');
  assert.match((await gen(['S01'])).data.error, /「阿光」/, '同一個分鏡有其他角色時，也不會借用別人的聲音');
  assert.equal((await put('guang', { voice: he })).status, 200);
  ssml = []; const t = await make(f, ['S01', 'S02', 'S03']); for (const i of t.items) assert.equal(i.state, 'done', i.error);
  p = await ok('GET', P(f)); assert.deepEqual(p.shots.map((s) => s.media.voice!.speaker), [YUN, HSIAO, YUN], '第一個角色說話；沒有角色出場時由專案第一個選取的角色旁白');

  // 換聲音之後，只有這個角色的人聲要重做；不能切換回舊聲音
  const stale = (q: Project) => q.shots.filter((x) => x.media.voice!.stale).map((x) => x.id); assert.deepEqual(stale(p), []);
  await put('bo', { voice: { source: 'cloud', speaker: HD } }); p = await ok('GET', P(f)); assert.equal(p.snapshot.characters[1].voice!.speaker, HSIAO, '已經指定的不會自動改'); assert.deepEqual(p.outdated, ['角色']); p = await op(f, { op: 'refreshSnapshot', character: 'bo' }); assert.deepEqual(p.outdated, []); assert.deepEqual(stale(p), ['S02']);
  assert.match(p.shots[1].media.tracks.voice.list[0].bad, /和角色指定的聲音不同/); assert.equal((await make(f, ['S02'])).items[0].state, 'done'); assert.deepEqual(stale(await ok('GET', P(f))), []); assert.equal((await call('POST', `${P(f)}/op`, { op: 'take', id: 'S02', track: 'voice', version: 1 })).status, 409);

  // 以前的專案：角色沒有性別、聲音不符的資料也讀得進來，產生時才擋下
  const at = join(p.path, 'snapshot/characters.json'), old = JSON.parse(await readFile(at, 'utf8')); old[0].voice = she; await writeFile(at, JSON.stringify(old)); r = await gen(['S01']); assert.equal(r.status, 409); assert.match(r.data.error, /「阿光」是男性，但「曉臻」是女聲/);
});
test('專案裡的角色缺性別或聲音時，用全域設定補上', async () => {
  const lib = async () => (await ok<AppState>('GET', 'state')).library.characters, set = async (id: string, o: object) => ok('PUT', 'library/characters', { ...(await lib()).find((c) => c.id === id)!, ...o }), he = { source: 'cloud', speaker: YUN } as const, she = { source: 'cloud', speaker: HSIAO } as const, L = voicesOf([], (await ok<AppState>('GET', 'state')).cloud.voices);
  await set('guang', { gender: 'male', voice: he }); let p = await ok('POST', 'projects', { name: '補上設定', type: '專業知識教學' }); const f = p.folder, at = join(p.path, 'snapshot/characters.json');
  await op(f, { op: 'pickCharacters', ids: ['guang', 'bo'], none: false }); await op(f, { op: 'pasteScript', text: '第一段。\n\n第二段。' }); await op(f, { op: 'finalize', on: true });
  const saved = async () => JSON.parse(await readFile(at, 'utf8')), back = async (o: object) => { const c = await saved(); for (const k of ['gender', 'voice']) delete c[0][k]; Object.assign(c[0], o); await writeFile(at, JSON.stringify(c)); return ok('GET', P(f)); };
  // 舊版選入的角色兩樣都沒有：補上並存檔，其他內容維持專案原本的
  p = await back({ desc: '專案原本的說明' }); assert.deepEqual([p.snapshot.characters[0].gender, p.snapshot.characters[0].voice, p.snapshot.characters[0].desc], ['male', he, '專案原本的說明']); assert.deepEqual((await saved())[0].voice, he);
  const g = (await lib())[0]; assert.deepEqual(castDiff(p.snapshot.characters[0], g, L), ['文字說明有修改']); p = await back({ desc: g.desc }); assert.deepEqual(p.outdated, [], '補上後和全域設定相同，不再提示'); assert.deepEqual(castDiff(p.snapshot.characters[0], g, L), []);
  // 只缺一樣：已經指定的不動；性別不同時不拿全域的聲音來配
  p = await back({ voice: she }); assert.deepEqual([p.snapshot.characters[0].gender, p.snapshot.characters[0].voice], ['male', she]); assert.deepEqual(castDiff(p.snapshot.characters[0], g, L), ['Azure：雲哲（男聲）']);
  p = await back({ gender: 'female' }); assert.equal(p.snapshot.characters[0].voice, undefined);
  // 已經有做好的人聲：不自動換聲音，按更新之後才需要重做
  await back({ gender: 'any', voice: she }); for (const i of (await make(f, ['S01', 'S02'])).items) assert.equal(i.state, 'done', i.error);
  p = await back({}); assert.deepEqual([p.snapshot.characters[0].gender, p.snapshot.characters[0].voice], ['male', undefined]); assert.ok(p.shots.every((s) => !s.media.voice!.stale)); assert.equal(redoCount(p, 'guang', he), 2);
  p = await op(f, { op: 'refreshSnapshot', character: 'guang' }); assert.deepEqual(p.snapshot.characters[0].voice, he); assert.ok(p.shots.every((s) => s.media.voice!.stale)); assert.equal(redoCount(p, 'guang', he), 0);
  assert.equal((await call('POST', `${P(f)}/op`, { op: 'refreshSnapshot', character: 'dun' })).status, 404);
});
test('Azure 人聲：逐字時間直接可用，失敗原因說得清楚', async () => {
  let p = await ok('POST', 'projects', { name: '雲端', type: '專業知識教學' }); const f = p.folder;
  await op(f, { op: 'pasteScript', text: '天空是藍的，因為空氣散射藍光。\n\nR&D <部門> 每年花 5.9 億元。\n\n最後一段。' });
  await op(f, { op: 'finalize', on: true }); await ok('PATCH', 'settings', { voice: { source: 'cloud', speaker: HSIAO } });
  ssml = []; let t = await make(f, ['S01', 'S02', 'S03']); for (const i of t.items) assert.equal(i.state, 'done', i.error);
  p = await ok('GET', P(f)); const v = p.shots[0].media.voice!; assert.equal(v.source, 'cloud'); assert.equal(v.speaker, HSIAO);
  for (const s of p.shots) assert.equal(alignState(s), 'auto', `${s.id} 不必安裝語音辨識就已對齊`);
  assert.equal(v.auto.find((a) => a.pos === 6)!.at, 40 + 5 * 250, '「因為」的時間已扣掉剪去的開頭安靜');
  assert.match(ssml[1], /R&#38;D &#60;部門&#62; 每年/); assert.match(ssml[0], new RegExp(`<voice name="${HSIAO}">天空`));

  modes = ['drop', 'ok']; assert.equal((await make(f, ['S01'])).items[0].state, 'done', '暫時忙碌會自動重試');
  modes = ['drop', 'drop', 'drop']; tries = 0; t = await make(f, ['S01']); assert.match(t.items[0].error, /次數上限/); assert.equal(tries, 3);
  modes = ['half', 'ok']; tries = 0; t = await make(f, ['S01', 'S02']); assert.match(t.items[0].error, /途中斷線/); assert.equal(t.items[1].state, 'done', '一個分鏡失敗不影響其他分鏡'); assert.equal(tries, 2, '已開始產生就不自動重送，避免重複計費');
  modes = ['silent']; assert.match((await make(f, ['S01'])).items[0].error, /沒有回傳聲音/);
  modes = ['quota']; tries = 0; t = await make(f, ['S01', 'S02']); for (const i of t.items) assert.match(i.error, /額度已用完/); assert.equal(tries, 1, '額度用完就不再送出');
  modes = ['hang']; assert.match((await make(f, ['S01'])).items[0].error, /太久沒有回應/);
  modes = ['hang']; const run = await ok<MediaTask>('POST', `${P(f)}/media`, { kind: 'voice', ids: ['S01'] }); await new Promise((r) => setTimeout(r, 150)); await ok('DELETE', `media/${run.id}`); assert.equal((await wait(f, run)).state, 'cancelled');
  modes = []; assert.equal((await make(f, ['S01'])).items[0].state, 'done', '取消後可以重新產生');
  down = true; modes = ['drop']; t = await make(f, ['S01']); assert.match(t.items[0].error, /503/); down = false;
  assert.equal((await ok('GET', P(f))).shots[0].media.voice!.version, 3, '失敗的不會存成新版本');

  // 破音字：只影響用到的分鏡，改了才需要重做
  const L = [{ word: '散射', zhuyin: 'ㄙㄢˋ  ㄕㄜˋ' }], stale = (q: Project) => q.shots.filter((x) => x.media.voice!.stale).map((x) => x.id);
  p = await op(f, { op: 'readings', items: L }); assert.deepEqual(p.readings, [{ word: '散射', zhuyin: 'ㄙㄢˋ ㄕㄜˋ' }]); assert.deepEqual(stale(p), ['S01']);
  ssml = []; assert.equal((await make(f, ['S01'])).items[0].state, 'done'); assert.match(ssml[0], /空氣<phoneme alphabet="sapi" ph="ㄙㄢˋ ㄕㄜˋ">散射<\/phoneme>藍光/);
  p = await ok('GET', P(f)); assert.deepEqual(stale(p), []); assert.equal(alignState(p.shots[0]), 'auto', '指定讀音後仍有逐字時間');
  assert.deepEqual(stale(await op(f, { op: 'readings', items: [...L, { word: '銀行', zhuyin: 'ㄧㄣˊ ㄏㄤˊ' }] })), [], '沒用到的詞不影響人聲');
  assert.deepEqual(stale(await op(f, { op: 'readings', items: [] })), ['S01']); assert.deepEqual(stale(await op(f, { op: 'readings', items: L })), [], '改回來就不必重做');
  for (const items of [[{ word: '散射', zhuyin: 'ㄙㄢˋ' }], [...L, ...L], [{ word: '"/>', zhuyin: 'ㄙㄢˋ' }], [{ word: '散', zhuyin: '"/><x' }], 'x']) assert.equal((await call('POST', `${P(f)}/op`, { op: 'readings', items })).status, 400);
  modes = ['bad']; assert.match((await make(f, ['S01'])).items[0].error, /請檢查「破音字」/); modes = ['bad']; assert.doesNotMatch((await make(f, ['S03'])).items[0].error, /破音字/);

  const s = await ok<AppState>('DELETE', 'cloud'); assert.equal(s.cloud.keyTail, undefined); assert.equal(s.cloud.state, 'none');
  const r = await call('POST', `${P(f)}/media`, { kind: 'voice', ids: ['S01'] }); assert.equal(r.status, 409); assert.match(r.data.error, /還沒設定金鑰/);
});
