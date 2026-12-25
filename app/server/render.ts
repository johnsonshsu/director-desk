// 輸出影片：以分鏡為單位逐格算圖，內容沒變就沿用；再串接、混音。可以暫停、取消，重新開始時接著做
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { availableParallelism, freemem } from 'node:os';
import { extname, join } from 'node:path';
import { camCss, camOf, IMAGE_EXT, lookAt, speedOf } from '../shared/clip.ts';
import { durationOf, exportChecks, renderNeed, timeline } from '../shared/rules.ts';
import { soundPlan } from '../shared/sound.ts';
import { isDrawn, isPage } from '../shared/page.ts';
import { captionsOf, photoPage, stageConfig } from '../shared/timing.ts';
import type { OutputSpec, Project, RenderInfo, RenderItem, RenderTarget, RenderTask, Shot } from '../shared/types.ts';
import { type Browser, browserPath, launch } from './browser.ts';
import { ffmpeg, h264, probe, SAFE, toolPath } from './ffmpeg.ts';
import { AppError, inside, localTime, now, safeName } from './files.ts';
import { loudness, mixTo } from './mix.ts';
import { stageAssets } from './pictures.ts';
import { partsOf, type ProjectStore } from './projects.ts';
import { source, STAGE_HTML } from './stage.ts';

/** 算圖方式有變動時加一，舊的分鏡檔就不會被沿用 */
const VERSION = 1, CODE = createHash('sha256').update(STAGE_HTML).update(source('shared/clip.ts')).digest('hex');
type Run = { task: RenderTask; stop: AbortController; gate: Promise<void>; open: () => void; base: number };
type Assets = Awaited<ReturnType<typeof stageAssets>>;
export interface RenderRequest { target: RenderTarget; chapterId?: string; spec: OutputSpec; workers?: number }

export const autoWorkers = (height = 1080) => Math.max(1, Math.min(6, Math.floor(availableParallelism() / 4), Math.floor(freemem() / (height === 2160 ? 3e9 : 1.5e9))));
const mime = (f: string) => ({ '.png': 'image/png', '.webp': 'image/webp' })[extname(f).toLowerCase()] ?? 'image/jpeg';
const fail = (m: string): never => { throw new AppError(m); };

export class Renderer {
  store: ProjectStore;
  #runs = new Map<string, Run>();
  constructor(store: ProjectStore) { this.store = store; }

  async info(folder: string): Promise<RenderInfo> {
    const s = await statfs(this.store.dir(folder)).catch(() => null); let tool = ''; try { tool = toolPath('ffmpeg'); } catch { /* 畫面會說明怎麼處理 */ }
    return { tasks: [...this.#runs.values()].filter((r) => r.task.folder === folder).map(({ task: t, base }) => ({ ...t, ms: t.state === 'running' ? base + Date.now() - t.startedAt : t.ms })), free: s ? s.bavail * s.bsize : 0, autoWorkers: autoWorkers(), ffmpeg: tool };
  }
  busy = (folder?: string) => [...this.#runs.values()].some((r) => (!folder || r.task.folder === folder) && ['running', 'paused'].includes(r.task.state));
  #get(id: string) { return this.#runs.get(id) ?? (() => { throw new AppError('找不到這個輸出工作', 404); })(); }
  pause(id: string) { const r = this.#get(id); if (r.task.state !== 'running') return; r.task.state = 'paused'; r.base += Date.now() - r.task.startedAt; r.task.ms = r.base; r.gate = new Promise((ok) => { r.open = ok; }); }
  resume(id: string) { const r = this.#get(id); if (r.task.state !== 'paused') return; r.task.state = 'running'; r.task.startedAt = Date.now(); r.open(); }
  cancel(id: string) { const r = this.#get(id); r.stop.abort(); r.open(); }
  dismiss(id: string) { const r = this.#runs.get(id); if (r && !['running', 'paused'].includes(r.task.state)) this.#runs.delete(id); }
  /** 專案刪除後清掉紀錄，避免出現在之後同名的專案 */
  forget(folder: string) { for (const [id, r] of this.#runs) if (r.task.folder === folder) this.#runs.delete(id); }
  stopAll() { for (const r of this.#runs.values()) { r.stop.abort(); r.open(); } }

  async start(folder: string, q: RenderRequest): Promise<RenderTask> {
    const spec: OutputSpec = { height: q.spec?.height, fps: q.spec?.fps, subs: q.spec?.subs }, target = q.target, chapterId = target === 'chapter' ? String(q.chapterId ?? '') : '';
    if (!['sample', 'chapter', 'film', 'final'].includes(target) || ![1080, 2160].includes(spec.height) || ![30, 60].includes(spec.fps) || !['burn', 'srt', 'none'].includes(spec.subs)) fail('輸出設定不正確');
    if ([...this.#runs.values()].some((r) => ['running', 'paused'].includes(r.task.state))) throw new AppError('已經有影片正在輸出，請等它完成或先取消', 409);
    const run: Run = { task: { id: randomUUID(), folder, target, chapterId, spec, workers: 1, state: 'running', step: '檢查內容', error: '', items: [], startedAt: Date.now(), ms: 0 }, stop: new AbortController(), gate: Promise.resolve(), open: () => {}, base: 0 }, t = run.task;
    this.#runs.set(t.id, run); // 先佔住位置，避免同時開始兩個
    try {
      const p = await this.store.get(folder), audio = this.store.lib.library.audio, parts = partsOf(p, target, chapterId), shots = parts.flatMap((x) => x.shots);
      if (target === 'chapter' && !parts.length) throw new AppError('找不到這個章節', 404);
      const why = exportChecks(p, shots, audio, spec, target === 'final').filter((c) => c.block); if (why.length) throw new AppError(`還不能輸出：${why.map((c) => c.text).join('；')}`, 409);
      for (const k of [p.music.pick, ...shots.flatMap((s) => s.sfx ?? [])]) { const a = k && audio.find((x) => x.id === k.id); if (a && !(await stat(inside(this.store.lib.filesDir, a.file)).catch(() => null))) throw new AppError(`找不到「${a.name}」的音檔，請重新匯入`, 409); }
      toolPath('ffmpeg'); toolPath('ffprobe');
      const { free } = await this.info(folder), need = renderNeed(parts.at(-1)!.end - parts[0].start, spec); if (free < need) throw new AppError(`磁碟空間不足，約需要 ${(need / 1e9).toFixed(1)} GB，目前剩 ${(free / 1e9).toFixed(1)} GB`, 507);
      t.workers = Math.max(1, Math.min(shots.length, 12, Math.trunc(Number(q.workers) || autoWorkers(spec.height)))); t.items = shots.map((s) => ({ id: s.id, state: 'waiting', done: 0, frames: 0 }));
      void this.#make(run, p, parts).then(() => { t.state = 'done'; t.step = ''; }, (e) => {
        const off = run.stop.signal.aborted; t.state = off ? 'cancelled' : 'error'; t.step = '';
        if (!off) { if (!(e instanceof AppError)) console.error(e); t.error = e instanceof AppError ? e.message : `發生未預期的錯誤：${(e as Error).message}`; }
        for (const i of t.items) if (i.state === 'running') i.state = 'waiting';
      }).finally(() => { t.ms = run.base + Date.now() - t.startedAt; });
      for (const [id, r] of this.#runs) if (r !== run && r.task.folder === folder && r.task.target === target && r.task.chapterId === chapterId) this.#runs.delete(id);
      return t;
    } catch (e) { this.#runs.delete(t.id); throw e; }
  }

  async #make(run: Run, p: Project, parts: ReturnType<typeof partsOf>) {
    const { task: t, stop: { signal } } = run, { spec } = t, T = timeline(p.shots), frameAt = (ms: number) => Math.round((ms * spec.fps) / 1000), dir = join(p.path, 'renders'), work = join(dir, `.work-${t.id}`);
    await mkdir(dir, { recursive: true });
    // 上次意外中斷留下的暫存資料夾
    for (const n of await readdir(dir)) if (n.startsWith('.work-')) await rm(join(dir, n), { recursive: true, force: true }).catch(() => {});
    await mkdir(work);
    try {
      const L = T.filter((x) => parts.some((y) => y.shots.includes(x.shot))), assets = await stageAssets(p, this.store.lib.filesDir), exe = await stat(browserPath()), enc = await h264(), same = [VERSION, CODE, browserPath(), exe.size, exe.mtimeMs, enc, createHash('sha256').update(JSON.stringify(assets)).digest('hex')];
      const files = new Map<string, string>(), queue: { s: Shot; frames: number; file: string; item: RenderItem }[] = [];
      for (const { shot: s, start, end } of L) {
        const frames = frameAt(end) - frameAt(start), item = t.items.find((i) => i.id === s.id)!, file = await this.#fileOf(p, s, frames, spec, same); item.frames = frames; files.set(s.id, file);
        if (await stat(file).catch(() => null)) Object.assign(item, { state: 'reused', done: frames }); else queue.push({ s, frames, file, item });
      }
      if (queue.length) {
        t.step = '算圖'; let checked = false; const errors: string[] = [], left = [...queue].sort((a, b) => b.frames - a.frames); // 長的先做，最後才不會只剩一個在跑
        const worker = async () => {
          let b: Browser | undefined;
          try {
            for (let q = left.shift(); q; q = left.shift()) for (let n = 1; ; n++) {
              await run.gate; signal.throwIfAborted(); q.item.state = 'running'; q.item.done = 0;
              try {
                b ??= await launch();
                if (!checked) { checked = true; await this.#fonts(b, p); }
                await this.#shot(run, b, p, q, assets, enc); q.item.state = 'done'; break;
              } catch (e) {
                signal.throwIfAborted();
                // 電腦忙碌或瀏覽器意外關閉時，換一個瀏覽器再試一次
                await b?.close().catch(() => {}); b = undefined;
                if (e instanceof AppError && /字體/.test(e.message)) { left.length = 0; throw e; }
                if (n < 2) continue;
                q.item.state = 'error'; errors.push(`${q.s.id}：${(e as Error).message}`); break;
              }
            }
          } finally { await b?.close().catch(() => {}); }
        };
        const done = await Promise.allSettled(Array.from({ length: Math.min(t.workers, queue.length) }, worker)), bad = done.find((x) => x.status === 'rejected');
        if (bad) throw bad.reason;
        if (errors.length) throw new AppError(`有分鏡沒有完成（其他已完成的會保留）：${errors.join('；')}`);
      }
      await run.gate; signal.throwIfAborted();
      t.step = '混音';
      const A = frameAt(L[0].start) / spec.fps, B = frameAt(L.at(-1)!.end) / spec.fps, wav = join(work, 'mix.wav'), audio = this.store.lib.library.audio;
      // 一律混整部片再取需要的範圍，單獨輸出一章時，音樂與音量才會和成片相同
      const db = await mixTo(wav, soundPlan(p.shots, audio, p.music), T.at(-1)!.end, (c) => (c.kind === 'voice' ? join(this.store.shotDir(p.folder, c.shotId), c.file) : c.kind === 'clip' ? inside(p.path, 'assets', c.file) : inside(this.store.lib.filesDir, c.file)), signal);
      await run.gate; signal.throwIfAborted();
      t.step = '合成影片';
      const list = join(work, 'list.txt'), tmp = join(work, 'out.mp4'), chapter = p.chapters.findIndex((c) => c.id === t.chapterId);
      await writeFile(list, L.map((x) => `file '${files.get(x.shot.id)!.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'));
      await ffmpeg(['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-ss', A.toFixed(6), '-t', (B - A).toFixed(6), '-i', wav, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-af', loudness(db), '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', tmp], { signal }).done;
      const label = t.target === 'film' ? safeName(p.name) : t.target === 'final' ? `${safeName(p.name)}_定版` : t.target === 'sample' ? '樣片' : `章節${String(chapter + 1).padStart(2, '0')}_${safeName(p.chapters[chapter].name, 30)}`, name = `${label}_${localTime(now()).replace(/[-:]/g, '').replace(' ', '-')}_${spec.height}p${spec.fps}`, free = async (n: string, k = 1): Promise<string> => { const x = k > 1 ? `${n} (${k})` : n; return (await stat(join(dir, `${x}.mp4`)).catch(() => null)) ? free(n, k + 1) : x; }, final = await free(name);
      if (spec.subs === 'srt') await writeFile(join(dir, `${final}.srt`), srtOf(p, L, A * 1000));
      await rename(tmp, join(dir, `${final}.mp4`));
      const old = await this.store.addRender(p.folder, { id: t.id, target: t.target, file: `${final}.mp4`, srt: spec.subs === 'srt' ? `${final}.srt` : null, at: now(), ms: Math.round((B - A) * 1000), size: (await stat(join(dir, `${final}.mp4`))).size, spec, picked: 1, parts: parts.map(({ shots: _s, ...x }) => ({ ...x, start: x.start - L[0].start, end: x.end - L[0].start })) });
      // 舊的樣片與章節檔可以隨時重新產生，不保留；成片一律保留
      if (t.target === 'sample' || t.target === 'chapter') for (const r of old) for (const f of [r.file, r.srt]) if (f) await rm(inside(dir, f), { force: true }).catch(() => {});
    } finally { await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {}); }
  }

  /** 分鏡影片的檔名包含內容雜湊：檔案存在就代表內容相同，可以直接沿用 */
  async #fileOf(p: Project, s: Shot, frames: number, spec: OutputSpec, same: unknown[]) {
    const dir = this.store.shotDir(p.folder, s.id), h = createHash('sha256').update(JSON.stringify([same, frames, spec.height, spec.fps, spec.subs === 'burn' ? [p.snapshot.fonts!.body.family, captionsOf(s.narration, stageConfig(p, s, durationOf(s)).times)] : '', s.visualType, stageConfig(p, s, durationOf(s))]));
    if (isDrawn(s)) h.update(await readFile(join(dir, s.media.picture!.file)));
    else if (!isPage(s)) { const c = s.media.clip!, f = await stat(inside(p.path, 'assets', c.file)); h.update(JSON.stringify([c, f.size, f.mtimeMs])); }
    return join(dir, `render.${spec.height}p${spec.fps}${spec.subs === 'burn' ? 's' : ''}.${h.digest('hex').slice(0, 20)}.mp4`);
  }
  async #fonts(b: Browser, p: Project) {
    const names = [...new Set(Object.values(p.snapshot.fonts!).filter((f) => !f.file).map((f) => f.family))], page = await b.page(STAGE_HTML);
    try { const miss = await page.eval<string[]>(`director.missingFonts(${JSON.stringify(names)})`, 10000); if (miss.length) throw new AppError(`這台電腦沒有字體「${miss.join('、')}」，請安裝或改選其他字體`, 409); } finally { await page.close().catch(() => {}); }
  }

  async #shot(run: Run, b: Browser, p: Project, { s, frames, file, item }: { s: Shot; frames: number; file: string; item: RenderItem }, assets: Assets, enc: string[]) {
    const { task: { spec, workers }, stop } = run, J = JSON.stringify, dur = durationOf(s), cfg = stageConfig(p, s, dur), local = new AbortController(), signal = AbortSignal.any([stop.signal, local.signal]), tmp = file.replace(/\.mp4$/, '.part'), prefix = `render.${spec.height}p${spec.fps}${spec.subs === 'burn' ? 's' : ''}.`, dir = this.store.shotDir(p.folder, s.id);
    const caps = spec.subs === 'burn' ? captionsOf(s.narration, cfg.times) : [], font = `'${cfg.fonts.body}','Noto Sans TC','Microsoft JhengHei',sans-serif`;
    await mkdir(dir, { recursive: true });
    const page = await b.page(STAGE_HTML, spec.height / 1080);
    const ff = ffmpeg(['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(spec.fps), '-c:v', 'png', '-i', '-', '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-threads', String(Math.max(2, Math.floor(availableParallelism() / workers))), ...enc, '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-video_track_timescale', '30000', '-f', 'mp4', tmp], { signal, stdin: true }), pipe = ff.proc.stdin!;
    try {
      if (assets.fonts.length || assets.images.length) await page.eval(`director.assets(${J(assets)})`, 30000);
      const clip = s.visualType === 'animation' ? null : s.media.clip!;
      if (!clip) await page.eval(`director.load('a', ${J(isPage(s) ? '' : await readFile(join(dir, s.media.picture!.file), 'utf8'))}, ${J(cfg)})`, 15000);
      const source = clip && (await sourceFrames(inside(p.path, 'assets', clip.file), clip, dur, spec, signal));
      let shot: Buffer | null = null, old: Buffer | null = null;
      for (let i = 0; i < frames; i++) {
        await run.gate; signal.throwIfAborted();
        const ms = (i * 1000) / spec.fps, text = caps.findLast((c) => c.at <= ms)?.text ?? ''; let arg: object = { id: 'a', ms };
        if (clip) {
          const got: Buffer | null = await source!(), fresh = got && !(old && got.equals(old)) ? got : null, { svg, ...cam } = lookAt(clip, dur, ms, p.snapshot.style!.palette, cfg.fonts.body);
          if (got) old = got;
          arg = { look: { css: camCss(cam), svg, ...photoPage(cfg, ms) }, ...(fresh && { data: fresh.toString('base64'), type: clip.kind === 'image' ? mime(clip.file) : 'image/jpeg' }) };
        }
        if ((await page.eval<boolean>(`director.frame(${J({ ...arg, text, font })})`, 20000)) || !shot) shot = Buffer.from((await page.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true })).data, 'base64');
        if (!pipe.write(shot)) await Promise.race([new Promise((r) => pipe.once('drain', r)), ff.done]);
        item.done = i + 1;
      }
      pipe.end(); await ff.done;
      await rename(tmp, file);
      // 同樣設定的舊版分鏡影片不會再用到
      for (const n of await readdir(dir)) if (n.startsWith(prefix) && join(dir, n) !== file) await rm(join(dir, n), { force: true }).catch(() => {});
    } catch (e) { local.abort(e); await ff.done.catch(() => {}); await rm(tmp, { force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {}); throw e; } finally { await page.close().catch(() => {}); }
  }
}

/** 依序取出錄影的每一格；用完後回傳 null，畫面停在最後一格 */
export async function sourceFrames(file: string, c: NonNullable<Shot['media']['clip']>, dur: number, spec: OutputSpec, signal: AbortSignal): Promise<() => Promise<Buffer | null>> {
  if (IMAGE_EXT.test(file)) { let first: Buffer | null = await readFile(file); return async () => { const b = first; first = null; return b; }; }
  const { matrix } = await probe(file), speed = speedOf(c, dur), from = Math.max(0, c.start - 10000), f = (ms: number) => Math.round((ms / speed) * (spec.fps / 1000)), skip = f(c.start - from), total = Math.max(1, Math.min(f(c.end - c.start), Math.ceil((dur * spec.fps) / 1000)));
  // 放大後看得到的細節以內就好，不必傳送用不到的畫素
  const width = Math.min(c.width, Math.ceil((spec.height * 16) / 9 / Math.min(1, ...c.zooms.map((z) => camOf(z).w))));
  // 螢幕錄影常常只在畫面有變化時才有新的一格，因此從前 10 秒開始讀，起點才會是當時真正顯示的畫面
  const r = ffmpeg(['-v', 'error', ...SAFE, '-ss', String(from / 1000), '-i', file, '-an', '-map', '0:v:0', '-vf', `setpts=PTS/${speed},fps=${spec.fps}:start_time=0,trim=start_frame=${skip}:end_frame=${skip + total},setpts=PTS-STARTPTS,scale=${width}:-2:flags=lanczos:in_color_matrix=${matrix}:out_color_matrix=bt601:out_range=pc,format=yuvj444p`, '-c:v', 'mjpeg', '-q:v', '2', '-f', 'image2pipe', '-'], { signal, stdout: true });
  let buf = Buffer.alloc(0), count = 0; const it = r.proc.stdout![Symbol.asyncIterator](), END = Buffer.from([0xff, 0xd9]);
  return async () => {
    for (let at = 2; ;) {
      const e = buf.indexOf(END, at);
      if (e >= 0) { const one = Buffer.from(buf.subarray(0, e + 2)); buf = buf.subarray(e + 2); count++; return one; }
      at = Math.max(2, buf.length - 1); const n = await it.next();
      if (n.done) { await r.done; if (!count) throw new AppError(`讀不到「${c.file}」在這個時間的畫面`); return null; }
      buf = Buffer.concat([buf, n.value]);
    }
  };
}

const stamp = (ms: number) => new Date(Math.max(0, Math.round(ms))).toISOString().slice(11, 23).replace('.', ',');
export function srtOf(p: Project, L: ReturnType<typeof timeline>, from: number) {
  return `${L.flatMap(({ shot: s, start, end }) => captionsOf(s.narration, stageConfig(p, s, end - start).times).map((c, i, a) => ({ text: c.text, a: start + c.at - from, b: (a[i + 1] ? start + a[i + 1].at : end) - from - 20 }))).map((c, i) => `${i + 1}\n${stamp(c.a)} --> ${stamp(c.b)}\n${c.text}\n`).join('\n')}`;
}
