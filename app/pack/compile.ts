// 編譯三個 Windows 程式與產生安裝檔內容；打包與自動測試共用
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

const W = join(import.meta.dirname, 'win'), CSC = join(process.env.SystemRoot ?? 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
export const LAUNCHER = '導演台.exe', UNINSTALLER = '解除安裝導演台.exe';
/** test：把安裝位置改成環境變數指定的資料夾，只供測試 */
export function compiler(work: string, version: string, test: boolean) {
  const info = join(work, 'Build.cs');
  writeFileSync(info, `\ufeffusing System.Reflection;\n[assembly: AssemblyTitle("教學影片製作導演台")] [assembly: AssemblyProduct("教學影片製作導演台")] [assembly: AssemblyVersion("${version}.0")] [assembly: AssemblyFileVersion("${version}.0")]\nstatic class Build { public const string Version = "${version}"; }\n`);
  const run = (out: string, platform: string, src: string[], extra: string[] = [], target = 'winexe') => { execFileSync(CSC, ['/nologo', `/target:${target}`, '/optimize+', '/codepage:65001', '/warn:4', `/platform:${platform}`, `/win32manifest:${join(W, 'app.manifest')}`, `/win32icon:${join(W, 'app.ico')}`, '/r:System.Web.Extensions.dll', '/r:System.IO.Compression.dll', ...(test ? ['/define:TEST'] : []), ...extra, `/out:${out}`, info, ...src.map((f) => (f.includes(':') ? f : join(W, f)))], { stdio: ['ignore', 'inherit', 'inherit'] }); return out; };
  return {
    run,
    launcher: (dir: string) => run(join(dir, LAUNCHER), 'x64', ['Common.cs', 'Launcher.cs']),
    uninstaller: (dir: string) => run(join(dir, UNINSTALLER), 'x64', ['Common.cs', 'Uninstall.cs']),
    // 安裝程式是 32 位元，才能在 32 位元與 ARM 的 Windows 顯示提示
    setup: (out: string, zip: string) => run(out, 'x86', ['Common.cs', 'SystemCheck.cs', 'Setup.cs'], [`/resource:${zip},payload`]),
  };
}
const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
export const listFiles = (root: string) => walk(root).map((file) => ({ file, path: relative(root, file).replaceAll('\\', '/'), size: statSync(file).size }));
export const sha256 = async (f: string) => { const h = createHash('sha256'); for await (const c of createReadStream(f)) h.update(c); return h.digest('hex'); };
/** 寫入檔案清單（雜湊、大小、路徑）並壓縮；安裝時逐檔核對，解除安裝時只刪清單上的檔案 */
export async function pack(root: string, zip = join(dirname(root), 'payload.zip')) {
  writeFileSync(join(root, 'files.txt'), (await Promise.all(listFiles(root).map(async (x) => `${await sha256(x.file)} ${x.size} ${x.path}\n`))).join(''));
  const q = (s: string) => `'${s.replaceAll("'", "''")}'`;
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory(${q(root)}, ${q(zip)}, 'Optimal', $false, [Text.Encoding]::UTF8)`], { stdio: 'inherit' });
  return zip;
}
