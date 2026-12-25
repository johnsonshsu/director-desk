// 輸出測試共用的專案：動畫、錄影、圖片各一個分鏡，加上人聲、音樂與音效。每個測試檔各自一份，可以同時執行
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { start } from '../server/main.ts';
import { pictureHash } from '../server/projects.ts';
import type { AppState, Clip, Op, OutputSpec, Project, RenderInfo, RenderTask } from '../shared/types.ts';

export let dir = '', app: Awaited<ReturnType<typeof start>>;
export const call = async (method: string, path: string, body?: unknown) => { const r = await fetch(`${app.origin}/api/${path}`, { method, headers: { 'x-director': '1', ...(body && !(body instanceof Uint8Array) ? { 'content-type': 'application/json' } : {}) }, body: body instanceof Uint8Array ? body as BodyInit : body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json() as any }; };
export const ok = async <T = Project>(method: string, path: string, body?: unknown): Promise<T> => { const r = await call(method, path, body); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
export const deny = async (path: string, body: unknown, pattern: RegExp) => { const r = await call('POST', path, body); assert.ok(r.status >= 400, '應該被擋下'); assert.match(r.data.error, pattern); };
const boot = () => start({ dataDir: join(dir, 'data'), credentialPrefix: `DirectorDeskTest-R${process.pid}`, apiBase: process.env.TEST_AI ?? 'http://127.0.0.1:9', speechBase: process.env.TEST_SPEECH ?? 'http://127.0.0.1:9' });
export let P = '', folder = '';
export const op = (o: Op) => ok('POST', `${P}/op`, o), get = () => ok('GET', P);
export const ff = (...a: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a], { maxBuffer: 1e9 });
export const info = async (id: string) => (await ok<RenderInfo>('GET', `${P}/render`)).tasks.find((x) => x.id === id)!;
export const wait = async (t: RenderTask, until = (x: RenderTask) => !['running', 'paused'].includes(x.state)) => { for (let i = 0; i < 1500; i++) { t = await info(t.id); if (until(t)) return t; await new Promise((r) => setTimeout(r, 40)); } throw new Error('等太久'); };
export const spec = (o: Partial<OutputSpec> = {}): OutputSpec => ({ height: 1080, fps: 30, subs: 'none', ...o });
export const make = async (body: object) => { const t = await wait(await ok<RenderTask>('POST', `${P}/render`, body)); assert.equal(t.state, 'done', t.error); return t; };
/** 影片在某個時間、某個位置（0～1）的顏色 */
export const pixel = (file: string, t: number, x = 0.5, y = 0.5) => [...ff('-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `scale=in_color_matrix=bt709,format=rgb24,crop=2:2:iw*${x}:ih*${y}`, '-f', 'rawvideo', '-').subarray(0, 3)];
export const near = (a: number[], b: number[], why = '') => assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 14), `${why} ${a} 應該接近 ${b}`);
export const media = (file: string) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_name,codec_type,width,height,nb_read_frames,duration,r_frame_rate', '-of', 'json', file], { encoding: 'utf8' })).streams as any[];
/** 某段時間的平均音量（分貝） */
export const volume = (file: string, from: number, len: number) => { const b = ff('-ss', String(from), '-t', String(len), '-i', file, '-vn', '-ac', '1', '-f', 'f32le', '-'), a = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); return 10 * Math.log10(a.reduce((s, v) => s + v * v, 0) / a.length + 1e-12); };

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "director-輸出 it's-"));
  await mkdir(join(dir, 'data'));
  await writeFile(join(dir, 'data/settings.json'), JSON.stringify({ schema: 1, projectsRoot: join(dir, '專案') }));
  app = await boot();
  // 錄影：紅 2 秒、綠 2 秒、藍 2 秒；畫面只在換色時才有新的一格，和螢幕錄影軟體一樣
  ff('-f', 'lavfi', '-i', 'color=red:s=1280x720:r=1:d=2', '-f', 'lavfi', '-i', 'color=lime:s=1280x720:r=1:d=2', '-f', 'lavfi', '-i', 'color=blue:s=1280x720:r=1:d=2', '-f', 'lavfi', '-i', 'sine=440:d=6', '-filter_complex', "[0][1][2]concat=n=3,select='not(mod(n,2))',scale=out_color_matrix=bt709,format=yuv420p", '-fps_mode', 'vfr', '-colorspace', 'bt709', '-c:v', 'libx264', '-c:a', 'aac', join(dir, 'rec.mp4'));
  ff('-f', 'lavfi', '-i', 'color=0xffcc00:s=800x450', '-frames:v', '1', join(dir, 'pic.png'));
  ff('-f', 'lavfi', '-i', 'sine=300:d=1.5:r=48000', join(dir, 'v.wav')); ff('-f', 'lavfi', '-i', 'sine=200:d=2', join(dir, 'm.mp3')); ff('-f', 'lavfi', '-i', 'sine=2000:d=0.3', join(dir, 's.wav'));
});
after(async () => { await app.close(); await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }); });

/** 重新啟動，模擬 APP 關閉後再開 */
export const restart = async () => { await app.close(); app = await boot(); };
export const clip = (o: Partial<Clip>): Clip => ({ file: 'rec.mp4', kind: 'video', width: 1, height: 1, srcMs: 1, sound: false, start: 0, end: 6000, fit: 'hold', keepSound: false, zooms: [], marks: [], ...o });

test('準備：匯入素材、剪輯與檢查', async () => {
  let p = await ok('POST', 'projects', { name: '輸出測試', type: '專業知識教學' }); folder = p.folder; P = `projects/${encodeURIComponent(folder)}`;
  await op({ op: 'pickCharacters', ids: [], none: true }); await op({ op: 'pickStyle', id: 'flat' }); await op({ op: 'pickFonts', title: 'jhenghei', body: 'jhenghei', number: 'jhenghei' });
  for (const [n, k] of [['m.mp3', 'music'], ['s.wav', 'sfx']]) { const { file } = await ok<{ file: string }>('POST', `upload/audio?name=${n}`, await readFile(join(dir, n))); await ok<AppState>('PUT', 'library/audio', { id: k, kind: k, name: k, mood: '', seconds: k === 'music' ? 2 : 0.3, bpm: null, file, sourceUrl: '', license: '' }); }
  await op({ op: 'pasteScript', text: '第一段是動畫。' }); await op({ op: 'addShot' }); p = await op({ op: 'addShot', chapterId: p.chapters[1].id });
  const types = ['animation', 'screen', 'image'] as const;
  for (const [i, s] of p.shots.entries()) await op({ op: 'shot', id: s.id, patch: { summary: '主', note: '由左向右移動', layout: types[i], durationMs: [null, 4500, 1500][i] } });
  await op({ op: 'music', music: { pick: { id: 'music', name: 'music' }, db: 0 } }); await op({ op: 'sfx', items: [{ id: 'S03', cues: [{ id: 'sfx', name: 'sfx', db: 0, at: 0 }] }] });
  await op({ op: 'finalize', on: true }); for (const s of p.shots) p = await op({ op: 'status', id: s.id, status: 'approved' });
  assert.equal(p.shots[2].media.clip, null, '舊專案沒有剪輯設定也能開啟');

  for (const n of ['rec.mp4', 'pic.png']) await ok('POST', `${P}/asset?name=${n}`, await readFile(join(dir, n)));
  await ok('POST', `${P}/asset?name=fake.mp4`, Buffer.from('#EXTM3U\n#EXTINF:1,\nhttp://127.0.0.1/x.ts\n')); await ok('POST', `${P}/asset?name=fake.png`, Buffer.from('not a png'));
  await deny(`${P}/op`, { op: 'clip', id: 'S02', clip: clip({ file: 'fake.mp4' }) }, /無法讀取/); await deny(`${P}/op`, { op: 'clip', id: 'S03', clip: clip({ file: 'fake.png' }) }, /不是 \.png/);
  await deny(`${P}/op`, { op: 'clip', id: 'S02', clip: clip({ file: '../project.json' }) }, /不正確/); await deny(`${P}/op`, { op: 'clip', id: 'S03', clip: clip({}) }, /不是螢幕錄影/);
  await deny(`${P}/op`, { op: 'clip', id: 'S02', clip: clip({ start: 5000, end: 5100 }) }, /至少要 0.2 秒/);
  const z = { x: 0.1, y: 0.1, w: 0.2, h: 0.2 };
  await deny(`${P}/op`, { op: 'clip', id: 'S02', clip: clip({ zooms: [{ at: 0, to: null, ...z }, { at: 1000, to: null, ...z }] }) }, /重疊/);
  const g = (await ok<Clip>('GET', `${P}/probe/rec.mp4`)); assert.deepEqual([g.width, g.height, g.sound], [1280, 720, true]);

  p = await op({ op: 'clip', id: 'S02', clip: clip({ start: 1000, end: 5000, keepSound: true, marks: [{ kind: 'cover', text: '', at: 0, to: null, x: 0, y: 0, w: 0.2, h: 0.2 }] }) });
  assert.deepEqual([p.shots[1].media.clip!.width, p.shots[1].media.clip!.srcMs > 5000, p.shots[1].storyboardStatus], [1280, true, 'approved']);
  p = await op({ op: 'clip', id: 'S03', clip: clip({ file: 'pic.png' }) }); assert.equal(p.shots[2].media.clip!.kind, 'image');
  await deny(`${P}/render`, { target: 'film', spec: spec() }, /S01 還沒有人聲；S01 還沒有動畫/);
  assert.equal((await call('GET', `${P}/render`)).data.tasks.length, 0, '沒有開始的工作不留紀錄');

  await ok('POST', `${P}/voice?shot=S01&source=record`, await readFile(join(dir, 'v.wav')));
  const at = join(p.path, 'shots/S01'), mix = JSON.parse(await readFile(join(at, 'mix.json'), 'utf8'));
  await writeFile(join(at, 'picture.v1.js'), `export function draw(ms, { dur, palette: p, kit: k }) { return '<rect width="1920" height="1080" fill="' + (ms < 1000 ? '#ffffff' : '#000000') + '"/><circle cx="' + k.lerp(200, 1700, ms / dur) + '" cy="300" r="100" fill="' + p.main + '"/>'; }`);
  mix.picture = { active: 1, versions: [{ version: 1, file: 'picture.v1.js', inputHash: pictureHash(p.shots[0]), createdAt: '', model: '', note: '', cues: [] }] }; await writeFile(join(at, 'mix.json'), JSON.stringify(mix));
});
