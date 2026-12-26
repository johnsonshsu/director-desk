// 範本：匯出、匯入、套用到新專案，以及檢查不可信的範本檔
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Applied, AppState, TemplateInfo, TemplatePart, VersionInfo } from '../shared/types.ts';
import { cleanTemplate, scrub } from '../server/templates.ts';
import { unzip, zip } from '../server/zip.ts';
import { app, call, clip, deny, dir, folder, get, ok, op, P, restart } from './studio.ts';

const ALL: TemplatePart[] = ['style', 'fonts', 'characters', 'bounds', 'structure', 'animations', 'audio'], J = (v: unknown) => Buffer.from(JSON.stringify(v)), sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const out = (o: object = {}) => ok<TemplateInfo>('POST', 'templates/export', { folder, name: '我的範本', note: '說明', parts: ALL, fontFiles: false, audioFiles: false, ...o });
const file = async (id: string) => Buffer.from(await (await fetch(`${app.origin}/files/template/${id}`)).arrayBuffer()), open = (b: Buffer) => unzip(b, { allow: /./, maxFiles: 999, maxBytes: 1e9 }), library = async () => (await ok<AppState>('GET', 'state')).library;
const reject = async (b: Buffer, why: RegExp) => { const n = (await ok<TemplateInfo[]>('GET', 'templates')).length, r = await call('POST', 'templates/import', b); assert.ok(r.status >= 400, `應該被擋下：${why}`); assert.match(r.data.error, why); assert.equal((await ok<TemplateInfo[]>('GET', 'templates')).length, n, '被擋下的範本不會留在清單'); };
const base = { kind: 'director-template', schema: 1, name: '測試', note: '', type: '系統操作教學片', createdAt: '2026-01-01T00:00:00Z' };

test('內建三種標準範本，能直接新增專案', async () => {
  const L = await ok<TemplateInfo[]>('GET', 'templates'); assert.deepEqual(L.map((t) => [t.name, t.builtin]), [['專業知識教學', true], ['工作宣導片', true], ['系統操作教學片', true]]);
  assert.ok(L.every((t) => t.style && t.bounds!.never.length && t.structure!.chapters.length));
  const { project: p, notes } = await ok<Applied>('POST', 'templates/std-3/new', { name: '標準', parts: ['style', 'bounds', 'structure'] });
  assert.equal(p.type, '系統操作教學片'); assert.equal(p.snapshot.style!.id, 'screen'); assert.deepEqual(p.chapters.map((c) => c.name), L[2].structure!.chapters); assert.deepEqual(notes, []);
  assert.ok(p.bounds.rules.includes('旁白語速以每秒 4.5 字估算'), '標準範本不會拿掉新專案的預設規則');
  assert.ok((await call('DELETE', 'templates/std-1')).status >= 400);
});

test('匯出的範本能在另一台電腦的新專案套用', async () => {
  // 有圖片的角色、上傳的字體，以及一個取用旁白對時的動畫
  const img = (await ok<{ file: string }>('POST', 'upload/image?name=a.png', await readFile(join(dir, 'pic.png')))).file, lips = (await ok<{ file: string }>('POST', 'upload/image?name=b.webp', await readFile(join(import.meta.dirname, '../characters/3d-bo-wide.webp')))).file, lib0 = await library(), face = await readFile(join(process.env.SystemRoot!, 'Fonts/symbol.ttf')), font = (await ok<{ file: string }>('POST', 'upload/font?name=a.ttf', face)).file;
  await ok('PUT', 'library/characters', { ...lib0.characters[0], id: 'mei', name: '小美', gender: 'female', voice: { source: 'local', speaker: 'Vivian' }, role: '主持', expressions: [{ name: '招手', base: '微笑', image: img, moves: { wide: lips } }], body: 'full', poses: [{ name: '指示', use: '解說時用', image: img, moves: { blink: lips }, fit: [100, 100, 10, 10, 90, 95, 50] }] });
  await ok('PUT', 'library/fonts', { id: 'myfont', name: '自備字體', family: 'DD-myfont', license: '', file: font });
  await op({ op: 'pickCharacters', ids: ['mei'], none: false }); await op({ op: 'pickFonts', title: 'myfont', body: 'jhenghei', number: 'jhenghei' }); for (const [key, items] of [['never', ['不可提到薪資']], ['free', ['轉場']], ['rules', ['口吻親切']]] as const) await op({ op: 'bounds', key, items: [...items] });
  await op({ op: 'finalize', on: false }); let p = await op({ op: 'narration', id: 'S01', text: '機密旁白只在講稿裡。' }); await op({ op: 'sources', id: 'S01', sources: [{ id: 'a', claim: '機密出處', url: 'https://example.com/secret', quote: '', calc: '', verifiedByHuman: false }] });
  await op({ op: 'shot', id: 'S01', patch: { characters: [{ characterId: 'mei', expression: '招手', gesture: 'wave', pose: '指示', turns: [{ word: { pos: 0, text: '機密旁白' }, pose: '' }] }], note: '機密說明', overlayText: ['機密文字'] } });
  const at = join(p.path, 'shots/S01'), mix = JSON.parse(await readFile(join(at, 'mix.json'), 'utf8')); mix.picture.versions[0].cues = ['機密旁白']; await writeFile(join(at, 'mix.json'), JSON.stringify(mix));
  await writeFile(join(at, 'picture.v1.js'), `export function draw(ms, { cue }) { return '<rect width="' + cue('機密旁白') + '" height="9"/>'; }`);

  assert.match((await call('POST', 'templates/export', { folder, name: 'x', note: '', parts: ALL, fontFiles: true, audioFiles: false })).data.error, /「自備字體」還沒填授權/);
  await ok('PUT', 'library/fonts', { id: 'myfont', name: '自備字體', family: 'DD-myfont', license: 'OFL 1.1', file: font });
  const bare = await out({ name: '不附檔案' }), full = await out({ fontFiles: true, audioFiles: true });
  assert.deepEqual(bare.audio!.map((a) => a.file), [false, false]); assert.ok(bare.fonts!.every((f) => !f.file)); assert.ok(full.audio!.every((a) => a.file)); assert.equal(full.fonts!.find((f) => f.name === '自備字體')!.file, true);
  assert.deepEqual([full.structure!.shots, full.animations!.length, full.characters![0].name], [3, 1, '小美']);
  const b = await file(full.id), F = open(b), text = [...F].filter(([n]) => /\.(json|js)$/.test(n)).map(([, v]) => v.toString()).join('\n');
  assert.ok(!/機密/.test(text), '講稿、出處、螢幕文字與對時用詞都不在範本裡'); assert.ok(!text.includes(dir.split(/[\\/]/).at(-1)!), '沒有這台電腦的路徑'); assert.match(text, /cue\('〔對時點 1〕'\)/);
  assert.ok([...F.keys()].every((n) => /^(template\.json|files\/|animations\/)/.test(n))); assert.equal((await out({ fontFiles: true, audioFiles: true })).name, '我的範本');
  // 匯出的檔案是標準的 ZIP
  await writeFile(join(dir, 't.zip'), b); const { execFileSync } = await import('node:child_process'); assert.match(execFileSync(join(process.env.SystemRoot!, 'System32/tar.exe'), ['-tf', join(dir, 't.zip')], { encoding: 'utf8' }), /template\.json/);

  // 換一台電腦：素材庫裡沒有這些角色、字體與音檔
  for (const t of await ok<TemplateInfo[]>('GET', 'templates')) if (!t.builtin) await ok('DELETE', `templates/${t.id}`);
  for (const [k, id] of [['characters', 'mei'], ['fonts', 'myfont'], ['audio', 'music'], ['audio', 'sfx']]) await ok('DELETE', `library/${k}/${id}`);
  const got = await ok<TemplateInfo>('POST', 'templates/import', b), lib1 = await library(); assert.equal(got.name, '我的範本'); assert.ok(!lib1.characters.some((c) => c.name === '小美'), '匯入只加入清單，不會動到素材庫');
  const { project: q, notes } = await ok<Applied>('POST', `templates/${got.id}/new`, { name: '第二支影片', parts: ALL }), lib2 = await library(); assert.deepEqual(notes, []);
  assert.deepEqual([q.type, q.snapshot.style!.name, q.snapshot.characters[0].name, q.snapshot.fonts!.title.name], ['專業知識教學', p.snapshot.style!.name, '小美', '自備字體']); assert.deepEqual(q.bounds, { never: ['不可提到薪資'], free: ['轉場'], rules: ['口吻親切'] });
  assert.deepEqual([q.snapshot.characters[0].gender, q.snapshot.characters[0].voice], ['female', { source: 'local', speaker: 'Vivian' }], '性別與聲音一起帶過來');
  assert.deepEqual(q.chapters.map((c) => c.name), p.chapters.map((c) => c.name)); assert.deepEqual(q.shots.map((s) => [s.visualType, s.layout, s.narration, s.note, s.sources.length, s.overlayText.length, s.storyboardStatus]), [['animation', 'animation'], ['screen_recording', 'screen'], ['image', 'image']].map((v) => [...v, '', '', 0, 0, 'pending']));
  assert.equal(q.shots[0].characters[0].characterId, q.snapshot.characters[0].id); assert.equal(q.shots[0].characters[0].gesture, 'wave', '手勢一起帶過來'); assert.deepEqual([q.shots[0].characters[0].pose, q.shots[0].characters[0].turns, q.snapshot.characters[0].body], ['指示', undefined, 'full'], '姿勢帶過來，綁定旁白的時間不帶'); const P = q.snapshot.characters[0].poses![0]; assert.deepEqual([P.name, P.use, P.fit], ['指示', '解說時用', [100, 100, 10, 10, 90, 95, 50]]); const there = await readdir(join(q.path, 'snapshot')); assert.ok(there.includes(P.image) && there.includes(P.moves!.blink!), '姿勢的圖已放進專案'); assert.equal(q.music.pick!.id, lib2.audio.find((a) => a.name === 'music')!.id, '音樂對應到新的素材庫'); assert.equal(q.components.length, 1); assert.equal(q.shots[0].component, q.components[0].id);
  assert.deepEqual(await readFile(join(dir, 'data/files', lib2.fonts.find((x) => x.name === '自備字體')!.file!)), face); assert.ok((await readdir(join(q.path, 'snapshot'))).some((n) => n.endsWith('.png')), '角色圖片已放進專案'); assert.ok((await readdir(join(q.path, 'snapshot'))).includes(q.snapshot.characters[0].expressions[0].moves!.wide!), '嘴型的圖一起帶過來');
  const again = await ok<Applied>('POST', `templates/${got.id}/new`, { name: '第三支影片', parts: ALL }); const lib3 = await library(); assert.deepEqual([lib3.characters.length, lib3.fonts.length, lib3.audio.length, lib3.styles.length], [lib2.characters.length, lib2.fonts.length, lib2.audio.length, lib2.styles.length], '重複套用不會重複新增');
  // 貼上講稿時填入範本的分鏡，保留畫面設計
  const R = `projects/${encodeURIComponent(again.project.folder)}`, r = await ok('POST', `${R}/op`, { op: 'pasteScript', text: '第一段。\n第二段。\n第三段。\n第四段。' }); assert.deepEqual(r.shots.map((s) => [s.narration, s.visualType]), [['第一段。', 'animation'], ['第二段。', 'screen_recording'], ['第三段。', 'image'], ['第四段。', 'animation']]); assert.equal(r.shots[0].summary, '主');

  // 沒有附檔案的範本：說明缺少什麼，不會套用錯的字體
  const lite = [...F].filter(([n]) => !/\.(ttf|mp3|wav)$/.test(n)), t = JSON.parse(F.get('template.json')!.toString()); delete t.fonts.title.file; t.fonts.title = { ...t.fonts.title, id: 'other', name: '別人的字體' }; t.audio = t.audio.map((a: any) => ({ ...a, id: `z${a.id}`, name: `沒有的${a.name}`, file: '' }));
  const u = await ok<TemplateInfo>('POST', 'templates/import', zip(new Map([...lite, ['template.json', J(t)]]))), v = await ok<Applied>('POST', `templates/${u.id}/new`, { name: '第四支', parts: ALL });
  assert.equal(v.project.snapshot.fonts, null); assert.match(v.notes.join(), /別人的字體/); assert.match(v.notes.join(), /沒有的music/);
});

test('套用到現有專案：先存一版，不動講稿與分鏡', async () => {
  const p = await get(), [t] = (await ok<TemplateInfo[]>('GET', 'templates')).filter((x) => !x.builtin && x.name === '我的範本');
  await deny('templates/std-2/apply', { folder, parts: ['structure'] }, /已經有分鏡/); await deny(`templates/${t.id}/apply`, { folder, parts: [] }, /至少選擇一項/); await deny('templates/0123456789abcdef/apply', { folder, parts: ['style'] }, /找不到/);
  assert.equal((await ok<VersionInfo[]>('GET', `${P}/versions`)).length, 0, '沒有套用就不會存版本');
  const { project: q } = await ok<Applied>('POST', 'templates/std-2/apply', { folder, parts: ['style', 'bounds'] });
  assert.equal(q.snapshot.style!.id, 'notice'); assert.deepEqual(q.shots.map((s) => [s.id, s.narration, s.summary]), p.shots.map((s) => [s.id, s.narration, s.summary])); assert.ok(q.bounds.never.includes('不可提到薪資') && q.bounds.never.length > 1, '原有的規則不會被拿掉');
  const [v] = await ok<VersionInfo[]>('GET', `${P}/versions`); assert.deepEqual([v.auto, v.name], [true, '套用「工作宣導片」之前']); assert.equal((await ok('POST', `${P}/restore`, { id: v.id })).snapshot.style!.id, p.snapshot.style!.id);
  await op({ op: 'clip', id: 'S03', clip: clip({ file: 'pic.png' }) });
});

test('拒絕有問題的範本檔', async () => {
  const good = (o: object = {}, files: [string, Buffer][] = []) => zip(new Map([['template.json', J({ ...base, ...o })], ...files]));
  assert.equal((await call('POST', 'templates/import', good())).status, 200);
  await reject(Buffer.from('不是壓縮檔'), /不是範本檔/); await reject(good().subarray(0, 60), /無法讀取/); await reject(zip(new Map([['a.txt', Buffer.from('x')]])), /不接受的檔案/); await reject(zip(new Map()), /不是範本檔/);
  for (const n of ['../../x.js', '..\\..\\x.js', 'C:/x.js', '/x.js', 'files/../x.js', 'animations/001.js/../../x.js', 'run.exe', 'files/a.exe', 'template.json\0.exe']) await reject(good({}, [[n, Buffer.from('x')]]), /不接受的檔案/);
  await reject(good({ schema: 99 }), /較新版/); await reject(good({ kind: 'x' }), /不是導演台的範本/); await reject(good({ type: '其他' }), /影片類型/); await reject(zip(new Map([['template.json', Buffer.from('{')]])), /格式/); await reject(good({ name: ' ' }), /名稱/);
  // 內容被竄改、加密、宣告大小不實
  const flip = good(); flip[60] ^= 0xff; await reject(flip, /已損壞/);
  const lock = good(), c = lock.indexOf(Buffer.from([0x50, 0x4b, 1, 2])); lock.writeUInt16LE(0x801, c + 8); await reject(lock, /加密/);
  const lie = good(), d = lie.indexOf(Buffer.from([0x50, 0x4b, 1, 2])); lie.writeUInt32LE(20, d + 24); await reject(lie, /已損壞/); lie.writeUInt32LE(0xfffffff0, d + 24); await reject(lie, /太大/);
  // 副檔名和內容不符、檔案和參照不符、樣式與連結夾帶其他內容
  const exe = Buffer.from('MZ假的圖片'), ref = `files/${sha(exe)}.png`, who = (image: string) => ({ characters: [{ id: 'a', name: '甲', role: '', desc: '', forbid: '', look: { skin: '#ffffff', hair: '#000000', coat: '#000000', shirt: '#000000', long: false }, expressions: [{ name: '平常', base: '平常', image }] }] });
  await reject(good(who(ref), [[ref, exe]]), /內容不符/); await reject(good(who('../data/settings.json')), /角色圖片的檔案/);
  const css = (await library()).styles[0]; await reject(good({ style: { ...css, palette: { ...css.palette, main: 'red;background:url(http://x)' } } }), /顏色/);
  await reject(good({ fonts: Object.fromEntries(['title', 'body', 'number'].map((k) => [k, { id: 'x', name: 'x', family: "x';}body{", license: '' }])) }), /字體名稱/);
  await reject(good({ animations: [{ name: 'x', file: 'animations/001.js' }] }, [['animations/001.js', Buffer.from('alert(1)')]]), /不是動畫程式/);
  await reject(good({ structure: { chapters: ['一'], shots: [{ chapter: 5, visualType: 'animation', motion: {} }] } }), /章節/);
  await reject(good({ structure: { chapters: ['一'], shots: [{ chapter: 0, layout: 'x' }] } }), /版面/);
  // 第 1 版範本：畫面類型換成版面，動態細節併入說明
  const v1 = cleanTemplate({ ...base, structure: { chapters: ['一'], shots: [{ chapter: 0, visualType: 'animation', summary: '光', motion: { subject: '藍光', from: '左', to: '右', how: '移動' } }, { chapter: 0, visualType: 'image', summary: '圖', motion: {} }] } }, new Map()).t.structure!.shots;
  assert.deepEqual(v1.map((s) => [s.layout, s.summary, s.note]), [['animation', '光', '主體：藍光\n從哪裡：左\n到哪裡：右\n如何動：移動'], ['image', '圖', '']]);
  // 角色造型：認得的選項保留，不認得的不採用
  const looks = (x: object) => { const w = who(''), c = w.characters[0]; return cleanTemplate({ ...base, characters: [{ ...c, look: { ...c.look, ...x }, expressions: [{ name: '平常', base: '平常' }] }] }, new Map()).t.characters![0].look; };
  assert.deepEqual(looks({ style: 'bun', wear: 'hoodie', glasses: 'round', lash: true }), { skin: '#ffffff', hair: '#000000', coat: '#000000', shirt: '#000000', long: false, style: 'bun', wear: 'hoodie', glasses: 'round', lash: true });
  assert.deepEqual(looks({ style: 'toString', wear: 3, glasses: '"><script>', lash: 'x' }), { skin: '#ffffff', hair: '#000000', coat: '#000000', shirt: '#000000', long: false });
  // 多餘的欄位與檔案不會留下
  const extra = Buffer.from('ID3'), { t, files } = cleanTemplate({ ...base, apiKey: 'sk-1', script: '講稿', audio: [{ id: 'a', kind: 'music', name: 'a', sourceUrl: 'javascript:alert(1)' }] }, new Map([[`files/${sha(extra)}.mp3`, extra]]));
  assert.ok(!/sk-1|講稿|javascript/.test(JSON.stringify(t))); assert.equal(files.size, 0);
  assert.equal(scrub(`cue('天空'); cue("天空是藍的"); t('天空')`, ['天空', '天空是藍的']), `cue('〔對時點 1〕'); cue("〔對時點 2〕"); t('〔對時點 1〕')`);
  assert.equal((await call('GET', 'templates/x')).status, 200); assert.equal((await fetch(`${app.origin}/files/template/${encodeURIComponent('../settings')}`)).status, 404);
});

test('重新啟動後範本仍在；刪除的範本移到 trash', async () => {
  const before = await ok<TemplateInfo[]>('GET', 'templates'); await restart(); const L = await ok<TemplateInfo[]>('GET', 'templates'); assert.deepEqual(L, before);
  const mine = L.find((t) => !t.builtin)!; await writeFile(join(dir, 'data/templates/0000000000000000.dtpl'), 'x'); assert.ok((await ok<TemplateInfo[]>('GET', 'templates')).some((t) => /不是範本檔/.test(t.error ?? '')), '壞掉的檔案顯示原因，不影響其他範本');
  await ok('DELETE', `templates/${mine.id}`); assert.ok((await readdir(join(dir, 'data/trash'))).some((n) => n.endsWith(`${mine.id}.dtpl`)));
});
