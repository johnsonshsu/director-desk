// 打包：組合程式檔、編譯啟動／安裝／解除安裝程式、產生安裝檔與下載說明。只使用這台電腦已有的工具，不下載任何檔案
// 用法：node pack/build.ts [--test 輸出資料夾]　測試版把安裝位置改到環境變數指定的資料夾，不可散布
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { compiler, listFiles, pack, sha256 } from './compile.ts';

const HERE = import.meta.dirname, APP = join(HERE, '..'), t = process.argv.indexOf('--test'), TEST = t > 0, OUT = TEST ? resolve(process.argv[t + 1]) : join(APP, 'release'), WORK = join(OUT, 'work'), FILES = join(WORK, 'files');
const version: string = JSON.parse(readFileSync(join(APP, 'package.json'), 'utf8')).version, FF = join(HERE, 'vendor/ff');
const licenses = JSON.parse(readFileSync(join(APP, 'licenses/index.json'), 'utf8'));
const say = (s: string) => console.log(s), stop = (s: string): never => { throw new Error(s); };

/* 1. 隨附元件要和授權清單一致 */
if (!existsSync(join(FF, 'bin/ffmpeg.exe'))) stop('缺少 pack/vendor/ff，請依 README 的「自行打包」放入 FFmpeg');
const node = licenses.bundled.find((x: any) => x.name === 'Node.js').version, ff = execFileSync(join(FF, 'bin/ffmpeg.exe'), ['-hide_banner', '-version'], { encoding: 'utf8' });
if (process.versions.node !== node || process.arch !== 'x64') stop(`授權清單寫的是 Node.js ${node} x64，目前是 ${process.versions.node} ${process.arch}`);
if (!ff.includes('n9.1-7-gb19b76de55') || /--enable-(gpl|nonfree)/.test(ff)) stop('FFmpeg 不是授權清單上的 LGPL 組建');
for (const x of licenses.bundled) for (const f of x.files) if (!existsSync(join(APP, 'licenses', f))) stop(`缺少授權檔 ${f}`);
if (!existsSync(join(APP, 'dist/index.html'))) stop('請先執行 npm run build');

/* 2. 組合程式檔 */
rmSync(WORK, { recursive: true, force: true }); mkdirSync(join(FILES, 'app'), { recursive: true });
for (const d of ['dist', 'server', 'shared', 'stage', 'breezy', 'python', 'licenses', 'fonts', 'characters', 'audio']) cpSync(join(APP, d), join(FILES, 'app', d), { recursive: true });
writeFileSync(join(FILES, 'app/package.json'), JSON.stringify({ name: 'director-desk', version, private: true, type: 'module' }));
writeFileSync(join(FILES, 'app/installed.json'), JSON.stringify({ version }));
for (const [from, to] of [[process.execPath, 'node/node.exe'], [join(FF, 'bin/ffmpeg.exe'), 'ffmpeg/ffmpeg.exe'], [join(FF, 'bin/ffprobe.exe'), 'ffmpeg/ffprobe.exe']]) { mkdirSync(dirname(join(FILES, to)), { recursive: true }); cpSync(from, join(FILES, to)); }

/* 3. 編譯啟動與解除安裝程式 */
const make = compiler(WORK, version, TEST); make.launcher(FILES); make.uninstaller(FILES);

/* 4. 檢查內容 */
const all = listFiles(FILES), bytes = all.reduce((n, x) => n + x.size, 0);
// 不可含金鑰、這台電腦的使用者名稱與路徑
const banned = [/sk-ant-[\w-]{20}/, /AIza[\w-]{30}/, ...[userInfo().username, hostname()].filter((x) => x.length > 4).map((x) => new RegExp(`\\b${x.replace(/[^\w-]/g, '\\$&')}\\b`, 'i')), /[A-Z]:[\\/]+(Users|ai)[\\/]/i];
for (const { file: f, path } of all) if (!/^(node|ffmpeg)\/|\.ttf$/.test(path)) { const b = readFileSync(f); for (const s of [b.toString('utf8'), b.toString('utf16le')]) for (const r of banned) if (r.test(s)) stop(`${path} 含有不該散布的內容：${r}`); }

/* 5. 壓縮並放進安裝程式 */
const file = `DirectorDesk-Setup-${version}.exe`, exe = make.setup(join(OUT, file), await pack(FILES));

/* 6. 下載說明 */
const mb = (n: number) => `${Math.round(n / 1e6)} MB`, need = JSON.parse(readFileSync(join(HERE, 'requirements.json'), 'utf8')), v: Record<string, string> = { version, file, size: mb(statSync(exe).size), sha256: await sha256(exe), memory: need.memory, disk: need.disk };
writeFileSync(join(OUT, '下載說明.html'), readFileSync(join(HERE, 'download.html'), 'utf8').replace(/\{\{(\w+)\}\}/g, (_, k: string) => v[k] ?? stop(`下載說明缺少 ${k}`)));
if (!TEST) rmSync(WORK, { recursive: true, force: true });
say(`完成：${exe}\n安裝檔 ${v.size}，安裝後 ${mb(bytes)}，共 ${all.length} 個檔案\nSHA-256 ${v.sha256}`);
