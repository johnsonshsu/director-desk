// 校對台：軌道版本、修改單、自動檢查與定版。AI 與語音都連到這裡的假伺服器
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Credentials } from '../server/credentials.ts';
import { cueTimes } from '../shared/sound.ts';
import type { Applied, AppState, ChangeOrder, Job, MediaTask, Project, TemplateInfo, TrackKind } from '../shared/types.ts';

const KEY = `sk-test-not-a-real-key-${process.pid}`, SPEECH = `NotARealKey${process.pid}`.padEnd(32, '0'), VOICE = 'zh-TW-HsiaoChenNeural';
let replies: unknown[] = [], asks: { text: string; images: string[]; schema: any }[] = [], speak = true;
const json = (res: any, v: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(v));
const ai = createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  if (req.url?.startsWith('/v1/models')) return json(res, { data: [{ id: 'claude-opus-5-6', display_name: 'Claude Opus 5.6', capabilities: { structured_outputs: { supported: true }, effort: { medium: { supported: true } } } }] });
  const m = JSON.parse(b), c = m.messages[0].content, L = typeof c === 'string' ? [{ type: 'text', text: c }] : c;
  asks.push({ text: L.at(-1).text, images: L.filter((x: any) => x.type === 'image').map((x: any) => x.source.data), schema: m.output_config?.format?.schema });
  json(res, { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(replies.shift() ?? {}) }], usage: { output_tokens: 1 } });
});
const frame = (op: number, b: Buffer) => { const h = b.length < 126 ? Buffer.from([0x80 | op, b.length]) : b.length < 65536 ? Buffer.from([0x80 | op, 126, b.length >> 8, b.length & 255]) : (() => { const x = Buffer.alloc(10); x[0] = 0x80 | op; x[1] = 127; x.writeUInt32BE(b.length, 6); return x; })(); return Buffer.concat([h, b]); };
const speech = createServer((_req, res) => json(res, [{ ShortName: VOICE, LocalName: '曉臻', Gender: 'Female', Locale: 'zh-TW' }]));
speech.on('upgrade', (req, sock: Duplex) => {
  sock.on('error', () => {}); if (!speak) { sock.end('HTTP/1.1 429 Too Many Requests\r\ncontent-length: 0\r\n\r\n'); return; }
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')}\r\n\r\n`);
  let buf = Buffer.alloc(0);
  sock.on('data', (d: Buffer) => {
    for (buf = Buffer.concat([buf, d]); buf.length >= 6;) {
      let n = buf[1] & 127, at = 2; if (n === 126) { n = buf.readUInt16BE(2); at = 4; } if (buf.length < at + 4 + n) return;
      const op = buf[0] & 15, mask = buf.subarray(at, at + 4), text = Buffer.from(buf.subarray(at + 4, at + 4 + n).map((x, i) => x ^ mask[i % 4])).toString('utf8'); buf = buf.subarray(at + 4 + n);
      if (op === 8) { sock.end(frame(8, Buffer.alloc(0))); return; }
      if (!text.startsWith('Path: ssml')) continue;
      const id = /X-RequestId: (\w+)/.exec(text)![1], say = (path: string, v: object) => sock.write(frame(1, Buffer.from(`X-RequestId:${id}\r\nContent-Type:application/json\r\nPath:${path}\r\n\r\n${JSON.stringify(v)}`)));
      const words = [...'第一段是動畫'], pcm = Buffer.alloc(48000 * 2 * 3), h = Buffer.from(`X-RequestId:${id}\r\nPath:audio\r\n`), l = Buffer.alloc(2); l.writeUInt16BE(h.length); for (let i = 4800; i < 134400; i++) pcm.writeInt16LE(Math.round(Math.cos(i / 9) * 8000), i * 2);
      say('turn.start', { context: { serviceTag: 'x' } }); say('audio.metadata', { Metadata: words.map((w, i) => ({ Type: 'WordBoundary', Data: { Offset: 1_000_000 + i * 4_500_000, Duration: 4_500_000, text: { Text: w, Length: 1, BoundaryType: 'WordBoundary' } } })) });
      sock.write(frame(2, Buffer.concat([l, h, pcm]))); say('turn.end', {});
    }
  });
});
const listen = async (s: typeof ai) => { await new Promise<void>((r) => s.listen(0, '127.0.0.1', r)); return `http://127.0.0.1:${(s.address() as AddressInfo).port}`; };
process.env.TEST_AI = await listen(ai); process.env.TEST_SPEECH = await listen(speech);
const S = await import('./studio.ts'), { ok, op, get, deny, call } = S;
after(async () => { ai.close(); speech.close(); speech.closeAllConnections(); const k = new Credentials(`DirectorDeskTest-R${process.pid}`); await k.delete('claude-api'); await k.delete('azure-speech'); });

const shot = (p: Project, id: string) => p.shots.find((s) => s.id === id)!, code = (color: string, extra = '') => `export function draw(ms, { dur, kit: k }) { return '<rect width="1920" height="1080" fill="${color}"/><circle cx="' + k.lerp(200, 1700, ms / dur) + '" cy="300" r="100" fill="#ff0000"/>${extra}'; }`;
/** 除了某個分鏡以外，所有分鏡資料夾裡每個檔案的雜湊值 */
async function hashes(except: string) { const root = join((await get()).path, 'shots'), out: Record<string, string> = {}; for (const f of (await readdir(root, { recursive: true, withFileTypes: true })).filter((x) => x.isFile())) { const full = join(f.parentPath, f.name), k = full.slice(root.length + 1); if (!k.startsWith(except)) out[k] = createHash('sha256').update(await readFile(full)).digest('hex'); } assert.ok(Object.keys(out).length); return out; }
const ask = async (id: string, tracks: TrackKind[], note: string, o: object = {}) => { let j = await ok<Job>('POST', `${S.P}/job`, { kind: 'revise', id, tracks, note, at: 500, region: null, screenshot: '', ...o }); while (j.state === 'running') { await new Promise((r) => setTimeout(r, 30)); j = await ok<Job>('GET', `jobs/${j.id}`); } return j; };
const draft = async (...a: Parameters<typeof ask>): Promise<ChangeOrder> => { const j = await ask(...a); assert.equal(j.state, 'done', j.error); assert.ok(j.result?.kind === 'revise'); return j.result.order; };
const idle = async () => { for (;;) { const l = await ok<MediaTask[]>('GET', `${S.P}/media`); if (l.every((t) => t.state !== 'running')) return l; await new Promise((r) => setTimeout(r, 40)); } };
const accept = async (o: ChangeOrder, body: object = {}) => { const p = await ok('POST', `${S.P}/order`, { id: o.id, ...body }); await idle(); return p; }, order = (p: Project, id: string) => p.orders.find((o) => o.id === id)!;
const approve = async () => { let p = await get(); for (const s of p.shots) p = await op({ op: 'proofStatus', id: s.id, status: 'approved' }); return p; };

test('軌道版本：每次修改留一版，可以單獨切換，分鏡不必重審', async () => {
  await ok('PUT', 'key', { key: KEY }); await ok('PATCH', 'settings', { ai: { provider: 'claude-api', model: 'claude-opus-5-6', effort: 'medium' }, agreed: { paid: true } });
  let p = await get(); assert.deepEqual([shot(p, 'S01').media.tracks.voice.active, shot(p, 'S01').media.tracks.picture.list.length, shot(p, 'S03').media.tracks.sfx.list.map((x) => x.text).join('→')], [1, 1, '沒有音效→sfx（第 0.0 秒）']);
  const other = await hashes('S01');
  const fx = (db: number, at = 600) => op({ op: 'sfx', items: [{ id: 'S01', cues: [{ id: 'sfx', name: 'sfx', db, at }] }] });
  await op({ op: 'sound', id: 'S01', sound: { voice: 3, clip: 0 } }); p = await fx(-6);
  let t = shot(p, 'S01').media.tracks; assert.deepEqual([t.voice.active, t.voice.list.length, t.sfx.active, t.sfx.list.length], [2, 2, 2, 2]);
  p = await fx(-7); p = await fx(-6, 900); assert.equal(shot(p, 'S01').media.tracks.sfx.list.length, 2, '連續微調只算一版'); assert.equal(shot(p, 'S01').sfx![0].at, 900);
  p = await op({ op: 'take', id: 'S01', track: 'sfx', version: 1 }); assert.deepEqual([shot(p, 'S01').sfx!.length, shot(p, 'S01').media.sound.voice], [0, 3], '只切換這一個軌道');
  p = await op({ op: 'take', id: 'S01', track: 'voice', version: 1 }); assert.equal(shot(p, 'S01').media.sound.voice, 0); assert.equal(shot(p, 'S01').storyboardStatus, 'approved');
  p = await op({ op: 'sound', id: 'S01', sound: { voice: 3, clip: 0 } }); assert.equal(shot(p, 'S01').media.tracks.voice.list.length, 2, '和舊版相同時沿用，不重複新增');
  p = await op({ op: 'sfx', items: [{ id: 'S01', cues: [{ id: 'sfx', name: 'sfx', db: 0, at: 0, word: { pos: 3, text: '動畫', shift: 0 } }] }] }); const real = cueTimes(shot(p, 'S01'))[0]; assert.match(shot(p, 'S01').media.tracks.sfx.list.at(-1)!.text, new RegExp(`第 ${(real / 1000).toFixed(1)} 秒`), '清單的時間和實際播放相同');
  await op({ op: 'take', id: 'S01', track: 'sfx', version: 1 });
  await op({ op: 'take', id: 'S01', track: 'voice', version: 1 });
  await deny(`${S.P}/op`, { op: 'take', id: 'S01', track: 'voice', version: 9 }, /找不到/);
  assert.deepEqual(await hashes('S01'), other);
  const c = shot(p, 'S02').media.clip!; p = await op({ op: 'clip', id: 'S02', clip: { ...c, start: 0 } }); t = shot(p, 'S02').media.tracks; assert.deepEqual([t.picture.active, t.picture.list.length], [2, 2]);
  p = await op({ op: 'take', id: 'S02', track: 'picture', version: 1 }); assert.equal(shot(p, 'S02').media.clip!.start, 1000); assert.equal(shot(p, 'S02').storyboardStatus, 'approved');
});

test('校對狀態：獨立於分鏡審核，內容變動自動退回', async () => {
  await deny(`${S.P}/op`, { op: 'proofStatus', id: 'S01', status: 'needs_changes' }, /原因/);
  let p = await op({ op: 'proofStatus', id: 'S01', status: 'needs_changes', reason: '太快' }); assert.equal(shot(p, 'S01').proofReason, '太快');
  p = await approve(); assert.ok(p.shots.every((s) => s.proofStatus === 'approved')); assert.equal(shot(p, 'S01').proofReason, undefined);
  p = await op({ op: 'music', music: { ...p.music, db: -1 } }); assert.ok(p.shots.every((s) => s.proofStatus === 'approved'), '調整背景音樂不必重新校對每個分鏡');
  p = await op({ op: 'sfx', items: [{ id: 'S03', cues: [{ id: 'sfx', name: 'sfx', db: -2, at: 0 }] }] }); assert.deepEqual(p.shots.map((s) => s.proofStatus), ['approved', 'approved', 'pending']); assert.equal(shot(p, 'S03').storyboardStatus, 'approved');
  await deny(`${S.P}/render`, { target: 'final', spec: S.spec() }, /S03 還沒通過校對/);
});

test('修改單：超出勾選範圍整張退回；確認前不更動任何檔案', async () => {
  const before = await hashes('無'), base = { shotId: 'S02', summary: '加上音效', outside: '' }, sfx = [{ name: 'sfx', at: 0.5, db: -8 }];
  await deny(`${S.P}/job`, { kind: 'revise', id: 'S02', tracks: [], note: '小聲', at: 0, region: null, screenshot: '' }, /勾選/);
  await deny(`${S.P}/job`, { kind: 'revise', id: 'S02', tracks: ['sfx'], note: '小聲', at: 0, region: null, screenshot: '../x.png' }, /截圖/);
  asks = [];
  // 第一次多改了畫面、第二次改到別的分鏡，都要退回重來
  replies = [{ ...base, sfx, picture: {} }, { ...base, shotId: 'S01', sfx }, { ...base, sfx, voice: {} }]; let j = await ask('S02', ['sfx'], '開頭加音效'); assert.equal(j.state, 'error'); assert.match(j.error, /超出範圍.*人聲/); assert.equal(asks.length, 3); assert.match(asks[1].text, /畫面/); assert.match(asks[2].text, /不能修改 S01/);
  assert.deepEqual((await get()).orders, [], '被退回的修改單不留下');
  asks = []; replies = [{ ...base, sfx }]; const o = await draft('S02', ['sfx'], '開頭加音效', { region: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 } });
  assert.deepEqual(Object.keys(asks[0].schema.properties), ['shotId', 'summary', 'outside', 'sfx'], '只能回傳勾選的軌道'); assert.equal(asks[0].images.length, 1); assert.match(asks[0].text, /左 10%、上 20%/);
  assert.deepEqual(o.items, [{ track: 'sfx', name: '音效', before: '沒有音效', after: 'sfx（第 0.5 秒、-8 dB）' }]); assert.equal(o.estimateMs, 0);
  const red = Buffer.from(asks[0].images[0], 'base64'); assert.equal(red.toString('hex', 0, 3), 'ffd8ff', '送出的是 JPEG 畫面');
  assert.deepEqual(await hashes('無'), before);
  const p = await accept(o), s = shot(p, 'S02'); assert.deepEqual([order(p, o.id).state, s.sfx![0].db, s.proofStatus, s.storyboardStatus], ['applied', -8, 'pending', 'approved']);
  assert.equal(shot(p, 'S01').proofStatus, 'approved', '其他分鏡的校對狀態不變'); const now = await hashes('S02'); assert.deepEqual(now, Object.fromEntries(Object.entries(before).filter(([k]) => !k.startsWith('S02'))));
  assert.deepEqual([s.media.tracks.sfx.active, s.media.tracks.sfx.list[1].by, s.media.tracks.sfx.list[1].note], [2, 'ai', '加上音效']);
  await deny(`${S.P}/order`, { id: o.id }, /已經處理過/);
  replies = [{ ...base, sfx: [{ ...sfx[0], name: '沒有這個' }] }, { ...base, sfx: [{ ...sfx[0], db: 99 }] }, { ...base, sfx: [{ ...sfx[0], at: 'x' }] }]; j = await ask('S02', ['sfx'], '換一個'); assert.equal(j.state, 'error');
  replies = [{ ...base, outside: '旁白要到講稿頁修改', sfx }]; const none = await draft('S02', ['sfx'], '把旁白改短'); assert.deepEqual([none.items.length, none.state, none.outside], [0, 'rejected', '旁白要到講稿頁修改']);
});

test('素材不得上傳雲端：不送畫面與截圖', async () => {
  const pic = await readFile(join(S.dir, 'pic.png')), { file } = await ok<{ file: string }>('POST', `${S.P}/screenshot?name=a.png`, pic);
  assert.equal((await call('POST', `${S.P}/screenshot?name=a.svg`, pic)).status, 415);
  assert.equal((await fetch(`${S.app.origin}/files/proof/${encodeURIComponent(S.folder)}/${file}`)).status, 200);
  const r = { shotId: 'S03', summary: '音效調小', outside: '', sfx: [{ name: 'sfx', db: -9, at: 0 }] };
  asks = []; replies = [r]; await draft('S03', ['sfx'], '小聲', { screenshot: file }); assert.equal(asks[0].images.length, 2); assert.equal(asks[0].images[1], pic.toString('base64'));
  await op({ op: 'privacy', keepAssets: true }); asks = []; replies = [r]; await draft('S03', ['sfx'], '小聲', { screenshot: file }); assert.equal(asks[0].images.length, 0);
  const p = await op({ op: 'privacy', keepAssets: false }); assert.deepEqual(p.orders.filter((o) => o.shotId === 'S03').map((o) => o.state), ['rejected', 'draft'], '新的修改單取代還沒確認的舊單');
});

test('改 1 個分鏡的動畫：其他分鏡的檔案不變，可切回舊版；過期的修改單不能套用', async () => {
  await approve(); const before = await hashes('S01'), pic = { instruction: '背景改成深藍色', overlayText: ['2020 重點'], seconds: 0 }, base = { shotId: 'S01', summary: '換背景並加上文字', outside: '' };
  replies = [{ ...base, picture: { ...pic, overlayText: ['提升 99%'] } }, { ...base, picture: pic }]; const o = await draft('S01', ['picture'], '背景換成深藍色，加上「2020 重點」'); assert.deepEqual(o.items.map((i) => i.name), ['畫面文字', '動畫']); assert.ok(o.estimateMs > 0); assert.match(o.effects.join(), /提醒：「2020」沒有出處/, '沒有出處只提醒，仍可套用');
  asks = []; replies = [{ code: code('#001133', '<text x="960" y="200" font-size="80" text-anchor="middle" fill="#fff">2020 重點</text>') }]; await accept(o); let p = await get(), s = shot(p, 'S01');
  assert.match(asks[0].text, /背景改成深藍色/); assert.deepEqual([order(p, o.id).state, order(p, o.id).error, s.media.picture!.version, s.media.picture!.stale, s.overlayText, s.storyboardStatus, s.proofStatus], ['applied', '', 2, false, ['2020 重點'], 'approved', 'pending']);
  assert.deepEqual(await hashes('S01'), before); assert.deepEqual(p.shots.slice(1).map((x) => x.proofStatus), ['approved', 'approved']);
  p = await op({ op: 'take', id: 'S01', track: 'picture', version: 1 }); s = shot(p, 'S01'); assert.deepEqual([s.media.picture!.version, s.media.picture!.stale, s.overlayText], [1, false, []], '螢幕文字跟著畫面版本還原'); assert.equal(s.media.tracks.picture.list[1].note, '換背景並加上文字');
  p = await op({ op: 'take', id: 'S01', track: 'picture', version: 2 }); assert.deepEqual([shot(p, 'S01').overlayText, shot(p, 'S01').media.picture!.stale], [['2020 重點'], false]);
  replies = [{ ...base, picture: { ...pic, instruction: '圓形變大' } }]; const late = await draft('S01', ['picture'], '圓形變大'); await op({ op: 'take', id: 'S01', track: 'picture', version: 1 });
  assert.equal(order(await get(), late.id).stale, true); await deny(`${S.P}/order`, { id: late.id }, /又改過/); await op({ op: 'dropOrder', id: late.id }); await op({ op: 'take', id: 'S01', track: 'picture', version: 2 });
});

test('重做人聲：畫面依新長度配速、動畫程式不變；失敗後可以繼續', async () => {
  await ok('PUT', 'cloud', { key: SPEECH, region: 'eastasia' }); await ok('PATCH', 'settings', { voice: { source: 'cloud', speaker: VOICE } });
  const before = await hashes('S01'), was = shot(await get(), 'S01'), at = join((await get()).path, 'shots/S01', was.media.picture!.file), js = await readFile(at, 'utf8');
  replies = [{ shotId: 'S01', summary: '重新產生人聲並調大', outside: '', voice: { db: 2, redo: true } }]; const o = await draft('S01', ['voice'], '唸得不清楚，重來'); assert.match(o.effects.join(), /重新配速.*動畫內容不變/);
  speak = false; await accept(o); let p = await get(); assert.equal(order(p, o.id).state, 'accepted'); assert.ok(order(p, o.id).error); assert.deepEqual(order(p, o.id).done, ['set']); assert.equal(shot(p, 'S01').media.sound.voice, 2);
  speak = true; await accept(o); p = await get(); const s = shot(p, 'S01'); assert.equal(order(p, o.id).state, 'applied', order(p, o.id).error);
  assert.ok(s.media.voice!.ms > was.media.voice!.ms + 500); assert.deepEqual([s.media.voice!.source, s.media.voice!.by, s.media.voice!.db, s.media.picture!.version, s.media.picture!.stale], ['cloud', 'ai', 2, was.media.picture!.version, false]);
  assert.equal(await readFile(at, 'utf8'), js); assert.deepEqual(await hashes('S01'), before);
  p = await op({ op: 'take', id: 'S01', track: 'voice', version: 1 }); assert.deepEqual([shot(p, 'S01').media.voice!.source, shot(p, 'S01').media.sound.voice], ['record', 0]);
  await ok('PATCH', 'settings', { voice: { source: 'record', speaker: '' } }); replies = Array(3).fill({ shotId: 'S01', summary: 'x', outside: '', voice: { db: 0, redo: true } }); assert.match((await ask('S01', ['voice'], '重來')).error, /自己錄音/);
});

test('錄影的修改單：剪輯範圍與標示，不動原始檔', async () => {
  const p0 = await get(), src = createHash('sha256').update(await readFile(join(p0.path, 'assets/rec.mp4'))).digest('hex');
  const pic = { start: 1, end: 4, fit: 'hold', keepSound: true, soundDb: 0, seconds: 4.5, zooms: [], marks: [{ kind: 'box', text: '', from: 0.5, to: -1, x: 0.1, y: 0.1, w: 0.2, h: 0.2 }] };
  replies = [{ shotId: 'S02', summary: '縮短範圍並加框線', outside: '', picture: { ...pic, start: 3, end: 3.1 } }, { shotId: 'S02', summary: '縮短範圍並加框線', outside: '', picture: pic }]; const o = await draft('S02', ['picture'], '後面不要，框出按鈕');
  assert.ok(o.items.some((i) => i.name === '使用範圍' && i.after === '1–4 秒'), JSON.stringify(o.items)); const p = await accept(o), s = shot(p, 'S02'); assert.deepEqual([s.media.clip!.end, s.media.clip!.marks[0].kind, s.media.clip!.marks[0].to, s.storyboardStatus], [4000, 'box', null, 'approved']);
  assert.equal(createHash('sha256').update(await readFile(join(p.path, 'assets/rec.mp4'))).digest('hex'), src);
});

test('自動檢查：找出問題、保留已處理的標記、不修改內容', async () => {
  let p = await get(); const at = join(p.path, 'shots/S01'), file = shot(p, 'S01').media.picture!.file, good = await readFile(join(at, file), 'utf8'), body = { kind: 'check', ids: ['S01', 'S02', 'S03'] };
  const run = async (b: object = body) => { const t = await ok<MediaTask>('POST', `${S.P}/media`, b); await idle(); const l = (await ok<MediaTask[]>('GET', `${S.P}/media`)).find((x) => x.id === t.id)!; assert.ok(l.items.every((i) => i.state === 'done'), JSON.stringify(l.items)); return get(); };
  const before = await hashes('無'); asks = []; p = await run(); assert.equal(asks.length, 0, '沒有勾選時不請 AI 看畫面'); assert.deepEqual(await hashes('無'), before);
  const words = (id: string) => p.checks[id].findings.map((f) => f.problem).join('；');
  assert.match(p.checks.S01.skipped.join(), /漏字.*語音辨識/); assert.doesNotMatch(words('S01'), /黑|單一顏色/); assert.match(words('S01'), /推算/); assert.match(words('S03'), /單一顏色/); assert.match(words('S02'), /單一顏色/);
  // 全黑、出現沒有根據的數字
  await writeFile(join(at, file), `export function draw(ms) { return '<rect width="1920" height="1080" fill="#000"/><text x="960" y="500" font-size="60" text-anchor="middle" fill="#000">成長 87%</text>'; }`);
  p = await run({ kind: 'check', ids: ['S01'] }); assert.match(words('S01'), /全黑/); assert.match(words('S01'), /「87/);
  const f = p.checks.S01.findings.find((x) => /全黑/.test(x.problem))!; await op({ op: 'finding', shotId: 'S01', id: f.id, done: true }); p = await run({ kind: 'check', ids: ['S01'] }); assert.equal(p.checks.S01.findings.find((x) => /全黑/.test(x.problem))!.done, true);
  await writeFile(join(at, file), good);
  replies = [{ findings: [{ frame: 2, problem: '圓形太靠近邊緣', suggestion: '往中間移', sure: '中' }] }]; asks = []; p = await run({ kind: 'check', ids: ['S01'], look: true }); assert.equal(asks[0].images.length, 3); assert.match(words('S01'), /太靠近邊緣/); assert.equal(p.checks.S01.ai, true);
  await op({ op: 'privacy', keepAssets: true }); asks = []; p = await run({ kind: 'check', ids: ['S01'], look: true }); assert.equal(asks.length, 0); assert.match(p.checks.S01.skipped.join(), /不得上傳雲端/); await op({ op: 'privacy', keepAssets: false });
  p = await op({ op: 'sound', id: 'S01', sound: { voice: -1, clip: 0 } }); assert.deepEqual([p.checks.S01.stale, p.checks.S02.stale], [true, false]);
});

test('定版：全部校對通過才能導出；改 1 個分鏡只重算那一個', async () => {
  let p = await approve(), t = await S.make({ target: 'final', spec: S.spec() }); p = await get(); const r = p.renders.find((x) => x.target === 'final')!; assert.match(r.file, /_定版/); assert.equal(r.stale, false); assert.equal(t.items.length, 3);
  const before = await hashes('S03'); replies = [{ shotId: 'S03', summary: '音效再小一點', outside: '', sfx: [{ name: 'sfx', db: -12, at: 0.2 }] }]; p = await accept(await draft('S03', ['sfx'], '再小聲')); assert.equal(p.renders.find((x) => x.target === 'final')!.stale, true); assert.deepEqual(await hashes('S03'), before);
  await deny(`${S.P}/render`, { target: 'final', spec: S.spec() }, /S03 還沒通過校對/); await op({ op: 'proofStatus', id: 'S03', status: 'approved' });
  t = await S.make({ target: 'final', spec: S.spec() }); assert.ok(t.items.every((i) => i.state === 'reused'), '只改音效，畫面全部沿用'); assert.deepEqual(await hashes('S03'), before);
  p = await get(); assert.equal(p.renders.filter((x) => x.target === 'final').length, 1, '只列出最新的定版'); assert.equal((await readdir(join(p.path, 'renders'))).filter((x) => x.includes('_定版') && x.endsWith('.mp4')).length, 2, '舊的定版檔案保留');
  const md = (await ok<{ markdown: string }>('GET', `${S.P}/handoff`)).markdown; assert.match(md, /## 校對台/); assert.match(md, /已審核 3/);
  // 重新啟動後，修改單、檢查與版本都還在
  await S.restart(); const q = await get(); assert.deepEqual([q.orders.length, Object.keys(q.checks).length, shot(q, 'S01').media.tracks.picture.list.length], [p.orders.length, 3, 2]);
  await mkdir(join(S.dir, 'x'), { recursive: true }); const st = await ok<AppState>('GET', 'state'); assert.ok(!JSON.stringify([q, st]).includes(KEY));
});

test('從範本新增的專案：AI 草稿沿用畫面設計，動畫參考範本的程式', async () => {
  const t = await ok<TemplateInfo>('POST', 'templates/export', { folder: S.folder, name: '參考', note: '', parts: ['style', 'fonts', 'characters', 'structure', 'animations'], fontFiles: false, audioFiles: false });
  const { project: n } = await ok<Applied>('POST', `templates/${t.id}/new`, { name: '新片', parts: ['style', 'fonts', 'characters', 'structure', 'animations'] }), Q = `projects/${encodeURIComponent(n.folder)}`, ref = n.components[0], first = n.shots[0]; assert.equal(first.component, ref.id);
  replies = [{ notes: '', chapters: [{ name: n.chapters[0].name, paragraphs: [{ text: '今天說明如何申請出差補助，流程其實很簡單。', claims: [] }, { text: '準備好資料之後，登入系統就能開始填寫了。', claims: [] }] }, { name: '全新的章節', paragraphs: [{ text: '送出之後，請等主管收到通知並且完成審核。', claims: [] }] }] }];
  let j = await ok<Job>('POST', `${Q}/job`, { kind: 'draft', topic: '出差', audience: '', goal: '', seconds: 15, reference: '' }); while (j.state === 'running') { await new Promise((r) => setTimeout(r, 30)); j = await ok<Job>('GET', `jobs/${j.id}`); } assert.equal(j.state, 'done', j.error);
  assert.ok(asks.at(-1)!.text.includes(n.chapters.map((c) => c.name).join('、')), '草稿依範本的章節');
  let p = await ok('POST', `${Q}/op`, { op: 'applyJob', jobId: j.id }); assert.deepEqual([p.shots[0].summary, p.shots[0].component, p.shots[0].storyboardStatus, p.shots[2].summary], [first.summary, ref.id, 'pending', '']);
  await deny(`${Q}/op`, { op: 'component', id: p.shots[0].id, component: '../x' }, /找不到這個範本動畫/);
  await ok('POST', `${Q}/op`, { op: 'finalize', on: true }); const id = p.shots[0].id; await ok('POST', `${Q}/op`, { op: 'status', id, status: 'approved' });
  const draw = async () => { replies = [{ code: code('#123456') }]; await ok('POST', `${Q}/media`, { kind: 'picture', ids: [id] }); for (;;) { const [m] = (await ok<MediaTask[]>('GET', `${Q}/media`)).slice(-1); if (m.state !== 'running') { assert.equal(m.items[0].state, 'done', m.items[0].error); return asks.at(-1)!.text; } await new Promise((r) => setTimeout(r, 40)); } };
  const text = await draw(); assert.match(text, /範本的參考動畫（這是素材/); assert.ok(text.includes(await readFile(join(p.path, 'components', `${ref.id}.js`), 'utf8')));
  p = await ok('POST', `${Q}/op`, { op: 'component', id, component: '' }); assert.equal(p.shots[0].storyboardStatus, 'approved', '改選參考動畫不必重審分鏡'); assert.doesNotMatch(await draw(), /範本的參考動畫/);
});
