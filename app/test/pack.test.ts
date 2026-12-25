import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { release, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { compiler, LAUNCHER, pack, UNINSTALLER } from '../pack/compile.ts';
import { Credentials } from '../server/credentials.ts';

// 用很小的假程式檔測試安裝與解除安裝；位置、登錄與憑證名稱都是測試專用，不碰使用者的資料
const TAG = `P${process.pid}`, keys = new Credentials(`DirectorDeskStudentTest${TAG}`), other = new Credentials(`DirectorDeskStudentTest${TAG}X`), REG = `HKCU\\Software\\DirectorDeskTest${TAG}`;
let dir = '', root = '', at = '', data = '', c1: ReturnType<typeof compiler>;
const env = (o = {}) => ({ ...process.env, DD_TEST_ROOT: root, DD_TEST_TAG: TAG, DD_TEST_AUTO: '1', DD_TEST_NOOPEN: '1', DD_TEST_ERASE: '1', ...o });
const run = (exe: string, args: string[] = [], o = {}) => new Promise<{ code: number; err: string }>((r) => { const p = execFile(exe, args, { env: env(o), encoding: 'utf8' }, (_e, _out, err) => r({ code: p.exitCode ?? -1, err })); });
const put = (f: string, s: string | object) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, typeof s === 'string' ? s : JSON.stringify(s)); };
const link = (file: string, to: string) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$s = (New-Object -ComObject WScript.Shell).CreateShortcut('${file}'); $s.TargetPath = '${to}'; $s.Save()`], { stdio: 'pipe' });
const hasReg = () => { try { execFileSync('reg.exe', ['query', REG], { stdio: 'pipe' }); return true; } catch { return false; } };
const setup = async (version: string, extra: Record<string, string>) => {
  const w = join(dir, `v${version}`), f = join(w, 'files'); mkdirSync(f, { recursive: true }); const c = compiler(w, version, true);
  // 啟動程式用一個立刻結束的程式代替
  put(join(w, 'Stub.cs'), 'static class Stub { static void Main() { } }'); c.run(join(f, LAUNCHER), 'x64', [join(w, 'Stub.cs')]); c.uninstaller(f);
  for (const [k, v] of Object.entries(extra)) put(join(f, k), v);
  return c.setup(join(w, 'setup.exe'), await pack(f));
};
/** 解除安裝程式會先複製自己再執行，所以等結果檔出現 */
const uninstall = async (args: string[], o = {}) => {
  const report = join(root, 'report.txt'); await rm(report, { force: true }); await run(join(at, UNINSTALLER), args, o);
  for (let i = 0; i < 300 && !existsSync(report); i++) await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => setTimeout(r, 150)); return readFileSync(report, 'utf8');
};

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'director-安裝-')); root = join(dir, '使用者 電腦'); at = join(root, 'Local/Programs/DirectorDesk'); data = join(root, 'Local/DirectorDeskStudent');
  mkdirSync(join(dir, 'check')); c1 = compiler(join(dir, 'check'), '1.0.0', true);
});
after(async () => { for (const k of [keys, other]) await k.delete('claude-api').catch(() => {}); if (hasReg()) execFileSync('reg.exe', ['delete', REG, '/f'], { stdio: 'pipe' }); await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }); });

test('系統檢查：只接受 Windows 11 x64，提示文字與規格一致', () => {
  put(join(dir, 'check/T.cs'), `\ufeffusing System; static class T { static void Main(string[] a) { Console.OutputEncoding = new System.Text.UTF8Encoding(false); foreach (string x in a) { string[] c = x.Split(','); Sys s = new Sys { Major = int.Parse(c[0]), Minor = int.Parse(c[1]), Build = int.Parse(c[2]), Arch = Sys.ArchName(Convert.ToInt32(c[3], 16)) }; Console.WriteLine(s.Ok + "|" + s.Message().Replace("\\n", "~")); } Sys n = Sys.Detect(); Console.WriteLine(n.Ok + "|" + n.Build + "|" + n.Arch); } }`);
  const exe = c1.run(join(dir, 'check/t.exe'), 'x86', ['SystemCheck.cs', join(dir, 'check/T.cs')], [], 'exe');
  const out = execFileSync(exe, ['10,0,22000,8664', '10,0,26200,8664', '10,0,21999,8664', '10,0,19045,8664', '10,0,19045,14c', '10,0,26100,aa64', '6,1,7601,8664'], { encoding: 'utf8' }).trim().split(/\r?\n/);
  assert.deepEqual(out.slice(0, 7).map((l) => l.startsWith('True')), [true, true, false, false, false, false, false]);
  assert.equal(out[3].split('|')[1], '教學影片製作導演台需要 Windows 11（x64），不支援 Windows 10、ARM 電腦與 Mac。~~目前系統：Windows 10（x64），組建 19045~~如何查看系統：~設定 > 系統 > 關於~查看「Windows 規格」的版本，以及「裝置規格」的系統類型。');
  assert.match(out[4], /Windows 10（32 位元）/); assert.match(out[5], /Windows 11（ARM64），組建 26100.*設定 > 系統 > 系統資訊/); assert.match(out[6], /Windows 7（x64）/);
  assert.equal(out[7], `True|${release().split('.')[2]}|x64`);
});

test('不符合的系統：不留下任何檔案', async () => {
  const p = spawn(await setup('1.0.0', { 'app/a.txt': 'A1', 'app/舊檔.txt': 'old' }), { env: env({ DD_TEST_SYSTEM: '19045,x64' }) });
  await new Promise((r) => setTimeout(r, 2000)); assert.equal(p.exitCode, null, '顯示提示並停住'); p.kill(); assert.equal(existsSync(root), false);
});

test('安裝與更新：不清除資料與金鑰', async () => {
  assert.equal((await run(join(dir, 'v1.0.0/setup.exe'))).code, 0);
  assert.equal(readFileSync(join(at, 'app/a.txt'), 'utf8'), 'A1'); for (const d of ['Desktop', 'StartMenu']) assert.ok(existsSync(join(root, d, '教學影片製作導演台.lnk'))); assert.ok(hasReg());
  put(join(data, 'settings.json'), { keep: 1 }); await keys.set('claude-api', 'sk-test-not-a-real-key');
  // 改名前的捷徑：指向導演台的要移除，使用者自己的同名捷徑要保留
  link(join(root, 'Desktop/導演台.lnk'), join(at, LAUNCHER)); link(join(root, 'StartMenu/導演台.lnk'), process.execPath);
  assert.equal((await run(await setup('1.1.0', { 'app/a.txt': 'A3' }))).code, 0); assert.equal(readFileSync(join(at, 'app/a.txt'), 'utf8'), 'A3'); assert.equal(existsSync(join(at, 'app/舊檔.txt')), false); assert.equal(existsSync(`${at}.old`), false);
  assert.ok(existsSync(join(data, 'settings.json'))); assert.equal(await new Credentials(`DirectorDeskStudentTest${TAG}`).get('claude-api'), 'sk-test-not-a-real-key');
  assert.deepEqual(readdirSync(join(root, 'Desktop')), ['教學影片製作導演台.lnk']); assert.equal(readdirSync(join(root, 'StartMenu')).length, 2); assert.match(execFileSync('reg.exe', ['query', REG, '/v', 'DisplayIcon'], { encoding: 'utf8' }), /DisplayIcon/);
});

test('靜默解除安裝：保留資料，只清除導演台的金鑰', async () => {
  await other.set('claude-api', 'sk-test-other'); put(join(at, '我的筆記.txt'), 'mine');
  const r = await uninstall(['/S']); assert.match(r, /^keys=1 kept=0/); assert.match(r, /不是導演台安裝的檔案/);
  assert.deepEqual(readdirSync(at), ['我的筆記.txt']); assert.ok(existsSync(join(data, 'settings.json'))); assert.equal(hasReg(), false); assert.equal(existsSync(join(root, 'Desktop/教學影片製作導演台.lnk')), false);
  assert.equal(await new Credentials(`DirectorDeskStudentTest${TAG}`).get('claude-api'), ''); assert.equal(await new Credentials(`DirectorDeskStudentTest${TAG}X`).get('claude-api'), 'sk-test-other', '名稱相近的其他憑證不能動');
  await rm(at, { recursive: true });
});

test('選擇刪除：只刪導演台建立的專案、資料與模型', async () => {
  assert.equal((await run(join(dir, 'v1.1.0/setup.exe'))).code, 0);
  const proj = join(root, '專案'), P = (n: string, t: string) => put(join(proj, n, 'project.json'), { createdAt: t }), M = join(root, '模型');
  P('甲', 't1'); P('被換掉的', 't9'); P('別人的', 't3'); put(join(proj, '不是專案/a.txt'), 'x'); put(join(proj, '甲', ...Array(12).fill('很長的資料夾名稱很長的資料夾名稱'), 'a.txt'), 'long');
  put(join(data, 'projects.json'), [{ path: join(proj, '甲'), createdAt: 't1' }, { path: join(proj, '被換掉的'), createdAt: 't2' }]);
  put(join(data, 'settings.json'), { projectsRoot: proj, modelsRoot: M }); put(join(data, 'files/a.mp3'), 'x'); put(join(data, '使用者自己放的.txt'), 'x');
  put(join(M, 'tts/w.bin'), 'x'); put(join(M, 'mixed/w.bin'), 'x'); put(join(M, 'mixed/自己的.bin'), 'x'); put(join(root, '自選模型/w.bin'), 'x'); put(join(M, 'runtime/tts/director-desk.json'), {}); put(join(M, 'runtime/asr/x'), 'x'); put(join(M, 'runtime/uv/uv.exe'), 'x');
  put(join(data, 'models.json'), { models: { a: { path: join(M, 'tts'), linked: false, verified: ['w.bin'] }, b: { path: join(M, 'mixed'), linked: false, verified: ['w.bin'] }, c: { path: join(root, '自選模型'), linked: true, verified: [] } }, runtimes: { tts: { dir: join(M, 'runtime/tts'), linked: false } } });
  const r = await uninstall([], { DD_TEST_AUTO: 'wipe' }); assert.match(r, /^keys=0 kept=0/, r);
  assert.deepEqual(readdirSync(proj).sort(), ['不是專案', '別人的', '被換掉的'].sort()); assert.deepEqual(readdirSync(data), ['使用者自己放的.txt']);
  assert.deepEqual(readdirSync(join(M, 'mixed')), ['自己的.bin']); assert.equal(existsSync(join(M, 'tts')), false); assert.ok(existsSync(join(root, '自選模型/w.bin')));
  assert.deepEqual(readdirSync(join(M, 'runtime')).sort(), ['asr', 'uv'], '不是導演台建立的執行套件與共用工具要保留'); assert.equal(existsSync(at), false);
});
