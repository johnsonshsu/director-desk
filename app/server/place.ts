// 程式、設定、金鑰與專案的位置
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const ROOT = join(import.meta.dirname, '..');
const WINDOWS = process.env.SystemRoot ?? 'C:\\Windows';
/** 使用 Windows 的固定位置，不受 PATH 設定影響 */
export const POWERSHELL = join(WINDOWS, 'System32/WindowsPowerShell/v1.0/powershell.exe'), EXPLORER = join(WINDOWS, 'explorer.exe');
/** 安裝後的整個程式資料夾；專案與模型不能放在裡面，因為更新時會整個換掉。installed.json 在打包時寫入 */
export const PROGRAM = existsSync(join(ROOT, 'installed.json')) ? dirname(ROOT) : ROOT;
/** 設定資料夾與金鑰的名稱，和 pack/win/Common.cs 相同。更改會讀不到現有的設定、金鑰與專案 */
export const NAMES = { data: 'DirectorDeskStudent', keys: 'DirectorDeskStudent' };
/** 預設的專案位置。早期版本的資料夾還在時繼續使用，更新後才找得到原本的專案 */
export const projectsHome = (videos: string) => { const old = join(videos, '導演台學員版專案'); return existsSync(old) ? old : join(videos, '導演台專案'); };
