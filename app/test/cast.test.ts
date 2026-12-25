// 內建的 3D 角色：圖片齊全、舊設定只補一次、刪除後不會再出現
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { LibraryStore } from '../server/library.ts';
import { ROOT } from '../server/place.ts';

test('內建 3D 角色', async () => {
  const d = await mkdtemp(join(tmpdir(), 'director-角色-')), open = async () => { const l = new LibraryStore(d, async () => d); await l.load(); return l; }, names = (l: LibraryStore) => l.library.characters.map((c) => c.name);
  try {
    const n = await open(); assert.deepEqual(names(n), ['阿光', '小波', '阿盾', '3D 阿光', '3D 小波', '3D 阿盾'], '2D 角色保留，而且排在前面');
    const pics = n.library.characters.slice(3).flatMap((c) => { assert.deepEqual(c.expressions.map((e) => e.name), ['平常', '微笑', '驚訝', '思考', '嚴肅']); return c.expressions.map((e) => e.image!); });
    assert.deepEqual([...pics].sort(), (await readdir(join(ROOT, 'characters'))).sort(), '附上的圖片都有用到，用到的都有附上');
    for (const f of pics) { const b = await readFile(join(n.filesDir, f)); assert.equal(b.toString('latin1', 8, 12), 'WEBP', f); assert.ok(b.length < 200000, f); }
    assert.ok(n.library.characters.slice(0, 3).every((c) => c.expressions.every((e) => !e.image)));

    // 刪除後不會再出現；圖片不見時會補回來
    await n.remove('characters', 'dun-3d'); await rm(join(n.filesDir, pics[0])); const again = await open(); assert.deepEqual(names(again), ['阿光', '小波', '阿盾', '3D 阿光', '3D 小波']); assert.ok((await stat(join(again.filesDir, pics[0]))).size > 0);

    // 舊設定：修改過的角色不動，已經自己匯入同名角色時不重複
    const { solid: _, ...old } = again.library, [a, b] = old.characters; await writeFile(join(d, 'library.json'), JSON.stringify({ ...old, characters: [{ ...a, desc: '自己改過' }, { ...b, id: 'mine', name: '3D小波' }] }));
    const o = await open(); assert.deepEqual(names(o), ['阿光', '3D小波', '3D 阿光', '3D 阿盾']); assert.equal(o.library.characters[0].desc, '自己改過'); assert.equal(o.library.characters[1].id, 'mine');
  } finally { await rm(d, { recursive: true, force: true }); }
});
