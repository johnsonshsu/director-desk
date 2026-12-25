import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { RenderTask } from '../shared/types.ts';
import { deny, get, info, make, media, near, ok, P, pixel, restart, spec, wait } from './studio.ts';

test('暫停、取消、重新啟動後接著做', async () => {
  const body = { target: 'film', spec: spec({ fps: 60, subs: 'burn' }), workers: 1 }; let t = await ok<RenderTask>('POST', `${P}/render`, body);
  await deny(`${P}/render`, body, /正在輸出/);
  await wait(t, (x) => x.items.some((i) => i.state === 'done')); await ok('POST', `render/${t.id}/pause`, {}); await new Promise((r) => setTimeout(r, 400)); const a = await info(t.id); await new Promise((r) => setTimeout(r, 500)); const b = await info(t.id);
  assert.equal(b.state, 'paused'); assert.deepEqual(a.items, b.items, '暫停時不會繼續算'); assert.equal(a.ms, b.ms);
  await restart();
  await new Promise((r) => setTimeout(r, 500)); assert.equal((await get()).renders.length, 0, '中斷的工作不會留下成片');
  t = await ok<RenderTask>('POST', `${P}/render`, body); t = await wait(t, (x) => x.items.some((i) => i.state === 'running' && i.done > 5)); await ok('DELETE', `render/${t.id}`); t = await wait(t); assert.equal(t.state, 'cancelled'); assert.equal(t.items.filter((i) => i.state === 'reused').length, 1, '重新啟動後沿用已完成的分鏡');
  t = await make(body); assert.ok(t.items.some((i) => i.state === 'reused') && t.items.some((i) => i.state === 'done'));
  const p = await get(), f = join(p.path, 'renders', p.renders.find((r) => r.target === 'film')!.file), v = media(f)[0]; assert.deepEqual([v.r_frame_rate, Number(v.nb_read_frames)], ['60/1', 504]);
  near(pixel(f, 0.9, 0.5, 0.5), [255, 255, 255]); assert.ok(pixel(f, 0.9, 0.45, 0.915)[0] < 120, '字幕燒入畫面，底色是深色');  near(pixel(f, 0.9, 0.45, 0.894), [255, 255, 255], '字幕只在最下方 110px 內'); assert.equal(p.renders.find((r) => r.target === 'film')!.picked, 1);
  for (const id of ['S01', 'S02', 'S03']) assert.deepEqual((await readdir(join(p.path, 'shots', id))).filter((x) => x.endsWith('.part')), [], '沒有留下寫一半的檔案');
});

test('4K 輸出', async () => {
  const p0 = await get(); await make({ target: 'chapter', chapterId: p0.chapters[1].id, spec: spec({ height: 2160 }) }); const p = await get(), v = media(join(p.path, 'renders', p.renders.find((r) => r.target === 'chapter')!.file))[0]; assert.deepEqual([v.width, v.height], [3840, 2160]);
});
