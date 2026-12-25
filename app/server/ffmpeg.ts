// FFmpeg 的唯一入口：找出位置、限制能讀取的格式、執行與取消。其他程式不直接呼叫 ffmpeg
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { IMAGE_EXT, VIDEO_EXT } from '../shared/clip.ts';
import type { Clip } from '../shared/types.ts';
import { ROOT } from './edition.ts';
import { AppError } from './files.ts';

/** 隨程式附帶的 FFmpeg，放在程式資料夾旁邊 */
const BUNDLED = join(dirname(ROOT), 'ffmpeg');
/** 依序使用 DIRECTOR_FFMPEG 指定的資料夾、隨附的版本、PATH */
export function toolPath(name: 'ffmpeg' | 'ffprobe') {
  const own = process.env.DIRECTOR_FFMPEG, dirs = own ? [own] : existsSync(join(BUNDLED, `${name}.exe`)) ? [BUNDLED] : (process.env.PATH ?? process.env.Path ?? '').split(';').filter(Boolean);
  const exe = dirs.map((d) => join(d.replace(/^"|"$/g, ''), `${name}.exe`)).find(existsSync);
  if (!exe) throw new AppError('找不到 FFmpeg，無法輸出影片或讀取錄影。請安裝 FFmpeg 後重新啟動導演台', 500);
  return exe;
}
/** 只讀一般的影音檔：播放清單之類的格式可能指向其他檔案或網址，一律不接受 */
export const SAFE = ['-protocol_whitelist', 'file,pipe', '-format_whitelist', 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,wav,ogg,flac,png_pipe,jpeg_pipe,webp_pipe'];

export interface Running { proc: ChildProcess; done: Promise<void>; error(): string }
/** 啟動 ffmpeg；signal 中止時會結束程式 */
export function ffmpeg(args: string[], o: { signal?: AbortSignal; stdin?: boolean; stdout?: boolean } = {}): Running {
  const proc = spawn(toolPath('ffmpeg'), ['-hide_banner', '-nostats', ...args], { stdio: [o.stdin ? 'pipe' : 'ignore', o.stdout ? 'pipe' : 'ignore', 'pipe'], windowsHide: true });
  let err = ''; proc.stderr!.on('data', (d) => { err = (err + d).slice(-20000); });
  proc.stdin?.on('error', () => {}); // 程式提早結束時，由結束代碼回報原因
  const kill = () => proc.kill(); if (o.signal?.aborted) kill(); o.signal?.addEventListener('abort', kill, { once: true });
  const done = new Promise<void>((ok, no) => {
    proc.on('error', (e) => no(new AppError(`FFmpeg 無法執行：${e.message}`, 500)));
    proc.on('close', (code) => { o.signal?.removeEventListener('abort', kill); if (o.signal?.aborted) no(o.signal.reason); else if (code) { console.error(err); no(new AppError(`FFmpeg 沒有完成：${err.trim().split('\n').at(-1)?.slice(0, 300) || `代碼 ${code}`}`, 500)); } else ok(); });
  });
  done.catch(() => {});
  return { proc, done, error: () => err };
}

async function run(name: 'ffmpeg' | 'ffprobe', args: string[]) {
  const proc = spawn(toolPath(name), args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 30000 }), out: Buffer[] = []; let err = '';
  proc.stdout.on('data', (d) => out.push(d)); proc.stderr.on('data', (d) => { err += d; });
  const code = await new Promise<number | null>((ok, no) => { proc.on('error', no); proc.on('close', ok); });
  return { code, out: Buffer.concat(out).toString('utf8'), err };
}

type Info = Pick<Clip, 'kind' | 'width' | 'height' | 'srcMs' | 'sound'> & { /** 沒有標示色彩的高畫質錄影，一般是 bt709 */ matrix: string };
/** 讀取錄影或圖片的長寬、長度，同時確認檔案內容真的是影片或圖片 */
export async function probe(file: string): Promise<Info> {
  const ext = extname(file).toLowerCase(), image = IMAGE_EXT.test(file);
  if (!(await stat(file).catch(() => null))?.isFile()) throw new AppError('找不到這個素材檔', 404);
  if (!image && !VIDEO_EXT.test(file)) throw new AppError('錄影請用 mp4、mov、webm、mkv；圖片請用 png、jpg、webp', 415);
  if (image) {
    const h = await open(file), b = Buffer.alloc(12); try { await h.read(b, 0, 12, 0); } finally { await h.close(); }
    const ok = ext === '.png' ? b.toString('hex', 0, 4) === '89504e47' : ext === '.webp' ? b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8) === 'WEBP' : b.toString('hex', 0, 3) === 'ffd8ff';
    if (!ok) throw new AppError(`檔案內容不是 ${ext} 格式`, 415);
  }
  const { code, out } = await run('ffprobe', ['-v', 'error', ...SAFE, ...(image ? ['-f', ext === '.png' ? 'png_pipe' : ext === '.webp' ? 'webp_pipe' : 'jpeg_pipe'] : []), '-show_entries', 'stream=codec_type,width,height,duration,color_space:stream_disposition=attached_pic:stream_side_data=rotation:format=duration', '-of', 'json', file]);
  const j = code ? null : JSON.parse(out), v = j?.streams?.find((s: any) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  if (!(v?.width > 0) || !(v?.height > 0)) throw new AppError('無法讀取這個檔案，請確認它是完整的影片或圖片', 415);
  const turned = Math.abs(v.side_data_list?.find((x: any) => x.rotation)?.rotation ?? 0) % 180 === 90, 
    // 結尾畫面沒有變化時，影像軌會比檔案短；以整個檔案的長度為準
    ms = Math.round(Math.max(Number(v.duration) || 0, Number(j.format?.duration) || 0) * 1000);
  if (!image && !(ms >= 200)) throw new AppError('讀不到錄影的長度。錄影可能沒有正常結束，請重新匯出後再匯入', 415);
  return { kind: image ? 'image' : 'video', width: turned ? v.height : v.width, height: turned ? v.width : v.height, srcMs: image ? 0 : ms, sound: !image && j.streams.some((s: any) => s.codec_type === 'audio'), matrix: !v.color_space || v.color_space === 'unknown' ? (v.height >= 720 ? 'bt709' : 'bt601') : 'auto' };
}

let encoder: Promise<string[]> | undefined;
/** 優先用 x264；沒有時改用 Windows 內建的編碼器 */
export const h264 = () => (encoder ??= run('ffmpeg', ['-hide_banner', '-encoders']).then(({ out }) => {
  if (/ libx264 /.test(out)) return ['-c:v', 'libx264', '-preset', 'medium', '-crf', '18'];
  if (/ h264_mf /.test(out)) return ['-c:v', 'h264_mf', '-rate_control', 'quality', '-quality', '85'];
  throw new AppError('這個版本的 FFmpeg 沒有 H.264 編碼器', 500);
}).catch((e) => { encoder = undefined; throw e; }));
