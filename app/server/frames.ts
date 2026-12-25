// 抽出分鏡在某個時間的畫面（JPEG），給自動檢查與修改單使用；和成片用同一套算圖方式
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { camCss, lookAt, sourceAt } from '../shared/clip.ts';
import { durationOf } from '../shared/rules.ts';
import { isPage } from '../shared/page.ts';
import { photoPage, stageConfig } from '../shared/timing.ts';
import type { Project, Region, Shot } from '../shared/types.ts';
import type { Browser } from './browser.ts';
import { ffmpeg } from './ffmpeg.ts';
import { AppError, inside } from './files.ts';
import { stageAssets } from './pictures.ts';
import { sourceFrames } from './render.ts';
import { STAGE_HTML } from './stage.ts';

/** region 是使用者圈選的範圍，會在畫面上加框 */
export async function grab(b: Browser, p: Project, s: Shot, times: number[], o: { libDir: string; region?: Region | null; signal: AbortSignal }): Promise<Buffer[]> {
  const dur = durationOf(s), J = JSON.stringify, cfg = stageConfig(p, s, dur), assets = await stageAssets(p, o.libDir), page = await b.page(STAGE_HTML), clip = s.visualType === 'animation' ? null : s.media.clip, out: Buffer[] = [];
  try {
    if (assets.fonts.length || assets.images.length) await page.eval(`director.assets(${J(assets)})`, 30000);
    if (!clip) await page.eval(`director.load('a', ${J(isPage(s) ? '' : await readFile(join(p.path, 'shots', s.id, s.media.picture!.file), 'utf8'))}, ${J(cfg)})`, 15000);
    for (const t of times) {
      o.signal.throwIfAborted();
      const ms = Math.round(Math.max(0, Math.min(dur - 1, t))); let arg: object = { id: 'a', ms };
      if (clip) {
        const { svg, ...cam } = lookAt(clip, dur, ms, p.snapshot.style!.palette, cfg.fonts.body), data = await still(p, s, sourceAt(clip, dur, ms), o.signal);
        arg = { look: { css: camCss(cam), svg, ...photoPage(cfg, ms) }, data: data.toString('base64'), type: clip.kind === 'image' ? { png: 'image/png', webp: 'image/webp' }[clip.file.split('.').at(-1)!.toLowerCase()] ?? 'image/jpeg' : 'image/jpeg' };
      }
      await page.eval(`director.frame(${J(arg)})`, 20000);
      if (o.region) await page.eval(`(() => { const e = document.createElement('div'), r = ${J(o.region)}; e.style.cssText = 'position:absolute;box-sizing:border-box;border:8px solid #ff2d2d;outline:3px solid #fff;left:' + r.x * 100 + '%;top:' + r.y * 100 + '%;width:' + r.w * 100 + '%;height:' + r.h * 100 + '%'; document.body.append(e); })()`, 5000);
      out.push(Buffer.from((await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 82, clip: { x: 0, y: 0, width: 1920, height: 1080, scale: 0.6 } })).data, 'base64'));
    }
    return out;
  } finally { await page.close().catch(() => {}); }
}
/** 錄影在某個時間的一格；結尾常常沒有新的畫面，往前找最後顯示的那一格 */
async function still(p: Project, s: Shot, at: number, signal: AbortSignal): Promise<Buffer> {
  const c = s.media.clip!, file = inside(p.path, 'assets', c.file), stop = new AbortController();
  try {
    for (const back of [50, 600, 3000, 9000]) {
      const start = Math.max(0, Math.min(at, c.srcMs - back));
      try { const b = await (await sourceFrames(file, { ...c, zooms: [], start, end: start + 200, fit: 'hold' }, 34, { height: 1080, fps: 30, subs: 'none' }, AbortSignal.any([signal, stop.signal])))(); if (b) return b; } catch (e) { signal.throwIfAborted(); if (!start || back === 9000) throw e; }
    }
    throw new AppError(`讀不到「${c.file}」的畫面`);
  } finally { stop.abort(); }
}

/** 每張畫面的平均亮度與明暗差異（0～255），用來找出黑畫面與單色畫面 */
export async function brightness(L: Buffer[], signal: AbortSignal): Promise<{ mean: number; spread: number }[]> {
  const W = 64, H = 36, r = ffmpeg(['-v', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-i', '-', '-vf', `scale=${W}:${H}:out_range=pc,format=gray`, '-f', 'rawvideo', '-'], { signal, stdin: true, stdout: true }), out: Buffer[] = [];
  r.proc.stdout!.on('data', (d) => out.push(d)); for (const b of L) r.proc.stdin!.write(b); r.proc.stdin!.end(); await r.done;
  const all = Buffer.concat(out);
  return L.map((_, i) => { const a = all.subarray(i * W * H, (i + 1) * W * H), mean = a.reduce((x, v) => x + v, 0) / a.length; return { mean, spread: Math.sqrt(a.reduce((x, v) => x + (v - mean) ** 2, 0) / a.length) }; });
}
