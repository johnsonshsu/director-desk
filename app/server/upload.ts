// 匯入檔案：檢查類型（副檔名與檔案開頭都要相符）、邊收邊寫，不把大檔放進記憶體
import { createWriteStream } from 'node:fs';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { dirname, extname } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AppError } from './files.ts';

type Kind = 'image' | 'font' | 'audio' | 'asset';
export const EXT: Record<Exclude<Kind, 'asset'>, string[]> = { image: ['.png', '.jpg', '.jpeg', '.webp', '.svg'], font: ['.ttf', '.otf'], audio: ['.mp3', '.wav', '.m4a', '.ogg', '.flac'] };
const LIMIT: Record<Kind, number> = { image: 20e6, font: 60e6, audio: 300e6, asset: 20e9 };
const BLOCKED = /\.(exe|dll|bat|cmd|ps1|vbs|js|jse|wsf|msi|scr|com|lnk|hta|reg)$/i;

export function looksRight(ext: string, b: Buffer) {
  const at = (s: string, i = 0) => b.toString('latin1', i, i + s.length) === s, hex = b.toString('hex', 0, 4);
  switch (ext) {
    case '.png': return hex === '89504e47';
    case '.jpg': case '.jpeg': return hex.startsWith('ffd8ff');
    case '.webp': return at('RIFF') && at('WEBP', 8);
    case '.svg': return /<svg[\s>]/i.test(b.toString('utf8'));
    case '.ttf': return hex === '00010000' || at('true');
    case '.otf': return at('OTTO') || hex === '00010000';
    case '.wav': return at('RIFF') && at('WAVE', 8);
    case '.mp3': return at('ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
    case '.m4a': return at('ftyp', 4);
    case '.ogg': return at('OggS');
    case '.flac': return at('fLaC');
    default: return false;
  }
}

export async function receive(req: IncomingMessage, target: string, kind: Kind) {
  const ext = extname(target).toLowerCase();
  if (kind === 'asset' ? BLOCKED.test(target) : !EXT[kind].includes(ext)) throw new AppError(kind === 'asset' ? '不接受可執行檔' : `只接受 ${EXT[kind].join('、')} 檔案`, 415);
  await mkdir(dirname(target), { recursive: true });
  const tmp = `${target}.part`;
  let size = 0;
  try {
    await pipeline(req, new Transform({ transform(chunk, _e, cb) { size += chunk.length; cb(size > LIMIT[kind] ? new AppError('檔案太大', 413) : null, chunk); } }), createWriteStream(tmp));
    if (!size) throw new AppError('檔案是空的');
    if (kind !== 'asset') {
      const h = await open(tmp), head = Buffer.alloc(4096);
      try { await h.read(head, 0, 4096, 0); } finally { await h.close(); }
      if (!looksRight(ext, head)) throw new AppError(`檔案內容不是 ${ext} 格式`, 415);
    }
    await rename(tmp, target);
    return size;
  } catch (e) { await rm(tmp, { force: true }); throw e; }
}
