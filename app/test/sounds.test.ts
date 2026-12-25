// 內建的音樂與音效：檔案齊全、能播放、授權有記錄，只加入一次
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { toolPath } from '../server/ffmpeg.ts';
import { LibraryStore } from '../server/library.ts';
import { ROOT } from '../server/place.ts';
import { sounds } from '../server/sounds.ts';
import type { AudioItem } from '../shared/types.ts';
import { promisify } from 'node:util';

const run = promisify(execFile);

test('附上的音檔都有用到，長度正確，來源與授權齊全', async () => {
  const L = sounds(); assert.deepEqual(L.map((a) => a.file).sort(), (await readdir(join(ROOT, 'audio'))).sort());
  for (const k of ['id', 'name'] as const) assert.equal(new Set(L.map((a) => a[k])).size, L.length, `${k} 不重複`);
  assert.ok(L.filter((a) => a.kind === 'music').length >= 10); assert.ok(L.filter((a) => a.kind === 'sfx').length >= 20);
  const notice = await readFile(join(ROOT, 'licenses/cc0-audio.txt'), 'utf8');
  for (const a of L) { assert.match(a.license, /^CC0/); assert.ok(notice.includes(`${a.sourceUrl}`), a.name); assert.ok(a.mood, a.name); }
  await Promise.all(L.map(async (a) => { const s = Number((await run(toolPath('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', join(ROOT, 'audio', a.file)])).stdout); assert.ok(Math.abs(s - a.seconds) < 0.06, `${a.name} ${s} ${a.seconds}`); }));
});

test('第一次使用與更新時加入一次，移除後不再出現，自己的音檔不動', async () => {
  const d = await mkdtemp(join(tmpdir(), 'director-音檔-')), open = async () => { const l = new LibraryStore(d, async () => d); await l.load(); return l; };
  try {
    const n = await open(); assert.deepEqual(n.library.audio, sounds()); for (const a of n.library.audio) assert.ok((await stat(join(n.filesDir, a.file))).size > 1000, a.name);
    const gone = n.library.audio[0], pop = n.library.audio.find((a) => a.id === 'sfx-pop')!; await n.remove('audio', gone.id); await n.put('audio', { ...pop, name: '我的彈出' }); await rm(join(n.filesDir, pop.file));
    const again = await open(); assert.ok(!again.library.audio.some((a) => a.id === gone.id), '移除後不再出現'); await assert.rejects(stat(join(d, 'files', gone.file)), '移除的檔案也不會再複製');
    assert.equal(again.library.audio.find((a) => a.id === 'sfx-pop')!.name, '我的彈出', '改過的名稱保留'); assert.ok((await stat(join(d, 'files', pop.file))).size, '檔案不見時補回來');
    // 舊設定：保留自己匯入的音檔，同名的不重複加入
    const own: AudioItem = { id: 'own', kind: 'sfx', name: pop.name, mood: '', seconds: 1, bpm: null, file: 'own.wav', sourceUrl: '', license: '' }, { sounds: _, ...old } = again.library; await writeFile(join(d, 'library.json'), JSON.stringify({ ...old, audio: [own] }));
    const up = await open(); assert.deepEqual(up.library.audio[0], own); assert.equal(up.library.audio.length, sounds().length); assert.equal(up.library.audio.filter((a) => a.name === pop.name).length, 1);
  } finally { await rm(d, { recursive: true, force: true }); }
});
