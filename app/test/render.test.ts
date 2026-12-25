import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Project } from '../shared/types.ts';
import { app, clip, deny, folder, get, make, media, near, op, P, pixel, spec, volume } from './studio.ts';

let film = '';
test('導出成片：畫面、時間、聲音與字幕', async () => {
  const t = await make({ target: 'film', spec: spec({ subs: 'srt' }) }), p = await get(), r = p.renders[0]; film = join(p.path, 'renders', r.file);
  assert.deepEqual(t.items.map((i) => i.state), ['done', 'done', 'done']); assert.equal(r.stale, false); assert.equal(r.parts.length, 2);
  const [v, a] = media(film), frames = 72 + 135 + 45; // S01：0.4＋1.5＋0.5 秒
  assert.deepEqual([v.codec_name, v.width, v.height, v.r_frame_rate, Number(v.nb_read_frames)], ['h264', 1920, 1080, '30/1', frames]); assert.equal(a.codec_name, 'aac'); assert.ok(Math.abs(Number(a.duration) - frames / 30) < 0.05, a.duration);
  near(pixel(film, 0.9), [255, 255, 255], '動畫前段'); near(pixel(film, 1.1, 0.5, 0.8), [0, 0, 0], '動畫後段');
  // 錄影從第 1 秒開始用：紅 1 秒、綠 2 秒、藍 1 秒，最後 0.5 秒停在藍色
  near(pixel(film, 2.45), [255, 0, 0], '起點的畫面要是當時顯示的那一格'); near(pixel(film, 3.3), [255, 0, 0]); near(pixel(film, 3.5), [0, 255, 0]); near(pixel(film, 5.3), [0, 255, 0]); near(pixel(film, 5.5), [0, 0, 255]); near(pixel(film, 6.8), [0, 0, 255], '停在最後一格');
  near(pixel(film, 5, 0.1, 0.1), [27, 37, 48], '遮蓋'); near(pixel(film, 5, 0.25, 0.25), [0, 255, 0], '沒有遮蓋的地方'); near(pixel(film, 7.5), [255, 204, 0], '圖片');
  // 音樂墊在整部片：沒有旁白的地方聽得到、比旁白小聲；音效蓋過音樂
  assert.ok(volume(film, 0.6, 1) > -20, `旁白 ${volume(film, 0.6, 1)}`); const bed = volume(film, 7.3, 0.3); assert.ok(bed > -45 && bed < volume(film, 0.6, 1) - 8, `音樂 ${bed}`); assert.ok(volume(film, 6.92, 0.25) > bed + 3, `音效 ${volume(film, 6.92, 0.25)}`); assert.ok(volume(film, 8.3, 0.08) < bed - 10, '片尾淡出');
  const srt = await readFile(film.replace(/mp4$/, 'srt'), 'utf8'); assert.match(srt, /^1\n00:00:00,400 --> 00:00:02,380\n第一段是動畫。?\n/);
  for (const f of [r.file, r.srt!]) assert.equal((await fetch(`${app.origin}/files/render/${encodeURIComponent(folder)}/${encodeURIComponent(f)}`, { headers: { range: 'bytes=0-9' } })).status, 206);
  assert.equal((await fetch(`${app.origin}/files/render/${encodeURIComponent(folder)}/${encodeURIComponent('../project.json')}`)).status, 404);
  assert.deepEqual((await readdir(join(p.path, 'renders'))).filter((x) => x.startsWith('.')), [], '暫存資料夾要清掉');
});

test('章節檢查：只重算有變動的章節', async () => {
  let p = await get(); const [c1, c2] = p.chapters; const st = (id: string, status: 'approved' | 'needs_changes', reason = '') => ({ op: 'chapterStatus', id, status, reason }) as const;
  await deny(`${P}/op`, st(c1.id, 'needs_changes'), /原因/);
  await op(st(c1.id, 'approved')); p = await op(st(c2.id, 'approved')); assert.equal(p.reviews[c2.id].stale, false);
  p = await op({ op: 'clip', id: 'S03', clip: clip({ file: 'pic.png', marks: [{ kind: 'box', text: '', at: 0, to: null, x: 0.3, y: 0.3, w: 0.4, h: 0.4 }], zooms: [{ at: 0, to: null, x: 0.3, y: 0.3, w: 0.4, h: 0.4 }] }) });
  assert.deepEqual([p.reviews[c1.id].stale, p.reviews[c2.id].stale, p.renders[0].stale], [false, true, true]);
  await deny(`${P}/op`, st(c2.id, 'approved'), /重新算/);
  const before = await stat((await shotFile(p, 'S01'))); const t = await make({ target: 'chapter', chapterId: c2.id, spec: spec() }); assert.deepEqual(t.items.map((i) => [i.id, i.state]), [['S03', 'done']]);
  assert.equal((await stat(await shotFile(p, 'S01'))).mtimeMs, before.mtimeMs, '其他章節不重算');
  p = await op(st(c2.id, 'approved')); assert.equal(p.reviews[c2.id].stale, false);
  const f = join(p.path, 'renders', p.renders.find((r) => r.target === 'chapter')!.file); assert.equal(Number(media(f)[0].nb_read_frames), 45);
  assert.ok(Math.abs(volume(f, 0.02, 0.25) - volume(film, 6.92, 0.25)) < 1.5, '單獨輸出一章，音量和成片相同');
  // 放大完成後，框線會到畫面外側
  near(pixel(f, 1.2, 0.5, 0.5), [255, 204, 0]); near(pixel(f, 1.2, 0.002, 0.5), [200, 64, 47], '放大後的框線');
  const again = await make({ target: 'film', spec: spec() }); assert.deepEqual(again.items.map((i) => i.state), ['reused', 'reused', 'reused'], '不需要字幕時，分鏡全部沿用');
  assert.ok(await stat(film), '舊的成片保留'); assert.equal((await get()).renders.find((r) => r.target === 'film')!.stale, false);
});
const shotFile = async (p: Project, id: string) => { const d = join(p.path, 'shots', id); return join(d, (await readdir(d)).find((x) => x.startsWith('render.1080p30.') && x.endsWith('.mp4'))!); };
