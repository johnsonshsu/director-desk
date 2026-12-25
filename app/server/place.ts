// 程式、設定、金鑰與專案的位置
import { existsSync, readdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

export const ROOT = join(import.meta.dirname, '..');
const WINDOWS = process.env.SystemRoot ?? 'C:\\Windows';
/** 使用 Windows 的固定位置，不受 PATH 設定影響 */
export const POWERSHELL = join(WINDOWS, 'System32/WindowsPowerShell/v1.0/powershell.exe'), EXPLORER = join(WINDOWS, 'explorer.exe');
/** 安裝後的整個程式資料夾；專案與模型不能放在裡面，因為更新時會整個換掉。installed.json 在打包時寫入 */
export const PROGRAM = existsSync(join(ROOT, 'installed.json')) ? dirname(ROOT) : ROOT;
/** 設定資料夾與金鑰的名稱，和 pack/win/Common.cs 相同。更改會讀不到現有的設定、金鑰與專案 */
export const NAMES = { data: 'DirectorDeskStudent', keys: 'DirectorDeskStudent' };
/** 早期版本在「影片」裡多建的一層資料夾 */
const OLD_HOMES = ['導演台學員版專案', '導演台專案'];
export const isOldHome = (dir: string) => OLD_HOMES.includes(basename(dir));
const hasProjects = (dir: string) => { try { return readdirSync(dir).some((x) => existsSync(join(dir, x, 'project.json'))); } catch { return false; } };
/** 預設的專案位置：直接放在「影片」資料夾。早期版本的資料夾裡還有專案時繼續使用，更新後才找得到原本的專案；saved 是已經存過的位置 */
export const projectsHome = (videos: string, saved = '') => {
  if (saved && (!isOldHome(saved) || resolve(dirname(saved)).toLowerCase() !== resolve(videos).toLowerCase())) return saved;
  return (saved ? [saved] : OLD_HOMES.map((x) => join(videos, x))).find(hasProjects) ?? videos;
};
/** 兩個資料夾相同，或其中一個在另一個裡面 */
export const overlap = (a: string, b: string) => { const x = `${resolve(a)}\\`.toLowerCase(), y = `${resolve(b)}\\`.toLowerCase(); return x.startsWith(y) || y.startsWith(x); };
