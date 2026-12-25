// 版本別：預設是學員版，只開放 API KEY 與本機模型。自用版另有月租連線，只供本人在自己的電腦使用；兩版的資料位置分開
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const ROOT = join(import.meta.dirname, '..');
const WINDOWS = process.env.SystemRoot ?? 'C:\\Windows';
/** 使用 Windows 的固定位置，不受 PATH 設定影響 */
export const POWERSHELL = join(WINDOWS, 'System32/WindowsPowerShell/v1.0/powershell.exe'), EXPLORER = join(WINDOWS, 'explorer.exe');
export type Edition = 'personal' | 'student';
/** 安裝版以打包時寫入的 edition.json 為準；直接執行原始碼時，要設定 DIRECTOR_EDITION=personal 才是自用版 */
function detect(): Edition {
  try { return JSON.parse(readFileSync(join(ROOT, 'edition.json'), 'utf8')).edition === 'personal' ? 'personal' : 'student'; } catch { return process.env.DIRECTOR_EDITION === 'personal' ? 'personal' : 'student'; }
}
/** 安裝後的整個程式資料夾；專案與模型不能放在裡面，因為更新時會整個換掉 */
export const PROGRAM = existsSync(join(ROOT, 'edition.json')) ? dirname(ROOT) : ROOT;
export const EDITION = detect(), STUDENT = EDITION === 'student';
/** 兩個版本裝在同一台電腦時，設定、金鑰與專案互不影響；安裝程式的 Names.cs 使用相同名稱 */
export const NAMES = STUDENT ? { data: 'DirectorDeskStudent', keys: 'DirectorDeskStudent', projects: '導演台學員版專案' } : { data: 'DirectorDesk', keys: 'DirectorDesk', projects: '導演台專案' };
