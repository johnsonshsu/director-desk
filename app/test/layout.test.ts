// 由導演台排版的版面，實際算進影片後的畫面
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { pictureHash } from '../server/projects.ts';
import { clip, deny, get, make, near, op, P, pixel, spec } from './studio.ts';

const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
test('文字加動畫、表格、圖片加說明都能導出；改版面文字只重算那一個分鏡', async () => {
  await op({ op: 'clip', id: 'S03', clip: clip({ file: 'pic.png' }) });
  await op({ op: 'shot', id: 'S01', patch: { layout: 'text_animation', overlayText: ['第一段', '動畫'] } });
  await op({ op: 'shot', id: 'S02', patch: { layout: 'table', overlayText: ['項目 | 甲'] } });
  await deny(`${P}/op`, { op: 'status', id: 'S02', status: 'approved' }, /版面內容還不完整/);
  await op({ op: 'shot', id: 'S02', patch: { overlayText: ['項目 | 甲 | 乙', '價格 | 300 元 | 500 元'] } });
  let p = await op({ op: 'shot', id: 'S03', patch: { overlayText: ['左邊是圖片'] } }); assert.equal(p.shots[0].media.picture!.stale, true, '換了版面，原本的動畫不能沿用');
  // 動畫畫滿自己的範圍，應該只出現在右側
  const at = join(p.path, 'shots/S01'), mix = JSON.parse(await readFile(join(at, 'mix.json'), 'utf8')), v = Math.max(...mix.picture.versions.map((x: { version: number }) => x.version)) + 1;
  await writeFile(join(at, `picture.v${v}.js`), `export function draw() { return '<rect x="-500" y="-500" width="3000" height="3000" fill="#ff0000"/>'; }`);
  mix.picture.versions.push({ version: v, file: `picture.v${v}.js`, inputHash: pictureHash(p.shots[0]), createdAt: '', model: '', note: '', cues: [] }); mix.picture.active = v; await writeFile(join(at, 'mix.json'), JSON.stringify(mix));
  for (const s of p.shots) p = await op({ op: 'status', id: s.id, status: 'approved' }); assert.equal(p.shots[0].media.picture!.stale, false);

  const t = await make({ target: 'film', spec: spec() }); p = await get(); const f = join(p.path, 'renders', p.renders.find((r) => r.target === 'film')!.file), C = p.snapshot.style!.palette, paper = rgb(C.paper);
  assert.deepEqual(t.items.map((i) => i.state), ['done', 'done', 'done']);
  near(pixel(f, 2, 0.69, 0.48), [255, 0, 0], '動畫在右側'); near(pixel(f, 2, 0.02, 0.5), paper, '左側是版面'); near(pixel(f, 2, 0.69, 0.97), paper, '動畫不會超出範圍');
  // 表格的標題列是深色，下方留白
  const col = Array.from({ length: 20 }, (_, i) => pixel(f, 6, 0.05, 0.1 + i * 0.03)); assert.ok(col.some((c) => c.every((x, i) => Math.abs(x - rgb(C.deep)[i]) < 14)), `應該有標題列 ${col.join(' ')}`); near(pixel(f, 6, 0.98, 0.95), paper);
  near(pixel(f, 8, 0.34, 0.5), [255, 204, 0], '圖片縮到左側'); near(pixel(f, 8, 0.98, 0.95), paper);

  // 「文字加動畫」只改文字時，動畫仍然有效
  p = await op({ op: 'shot', id: 'S01', patch: { overlayText: ['第一段', '改過的文字'] } }); assert.equal(p.shots[0].media.picture!.stale, false); assert.equal(p.renders[0].stale, true);
  await op({ op: 'status', id: 'S01', status: 'approved' });
  const again = await make({ target: 'film', spec: spec() }); assert.deepEqual(again.items.map((i) => i.state), ['done', 'reused', 'reused']);
});
