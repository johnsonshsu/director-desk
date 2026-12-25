// 檔案存取的共用工具：先寫暫存檔再改名，避免中途斷電留下寫一半的檔案
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, isAbsolute, resolve } from 'node:path';

/** 給使用者看的錯誤；status 是 HTTP 狀態碼 */
export class AppError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

export async function readJson<T>(file: string): Promise<T | null> {
  let text: string;
  try { text = await readFile(file, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
  try { return JSON.parse(text.replace(/^\uFEFF/, '')) as T; } catch { throw new AppError(`檔案內容損壞，無法讀取：${file}`, 422); }
}

/** 防毒軟體或 OneDrive 可能短暫鎖住檔案，因此改名失敗會重試 */
export async function writeAtomic(file: string, data: string | Uint8Array) {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    await writeFile(tmp, data);
    for (let n = 0; ; n++) {
      try { await rename(tmp, file); return; } catch (e) {
        if (n >= 8 || !['EPERM', 'EACCES', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
        await new Promise((r) => setTimeout(r, 40 * (n + 1)));
      }
    }
  } catch (e) { await rm(tmp, { force: true }); throw e; }
}
export const writeJson = (file: string, data: unknown) => writeAtomic(file, `${JSON.stringify(data, null, 2)}\n`);

/** 組合路徑並確認沒有跑出 base 之外 */
export function inside(base: string, ...parts: string[]) {
  const full = resolve(base, ...parts), rel = relative(resolve(base), full);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new AppError('路徑不正確', 400);
  return full;
}

/** 轉成 Windows 可用的檔名 */
export function safeName(name: string, max = 60) {
  const s = [...name.normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, max).join('').replace(/[. ]+$/, '');
  if (!s) return '未命名';
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s) ? `_${s}` : s;
}

export const now = () => new Date().toISOString();
/** 本機時間，例：2026-12-25 03:40 */
export function localTime(iso: string) {
  const d = new Date(iso), p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
export const stamp = () => localTime(now()).replace(/[-:]/g, '').replace(' ', '-') + `-${randomUUID().slice(0, 4)}`;

/** 刪除的檔案一律先移到 trash 資料夾 */
export async function toTrash(trash: string, file: string, name: string) {
  await mkdir(trash, { recursive: true });
  await rename(file, join(trash, `${stamp()}_${name}`));
}
