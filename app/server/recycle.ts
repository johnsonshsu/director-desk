// 把資料夾移到 Windows 資源回收筒；路徑經由環境變數傳入，不會被當成指令
import { spawn } from 'node:child_process';
import { POWERSHELL } from './place.ts';

/** cancel：太大或無法回收時，Windows 會先問要不要永久刪除，使用者選了否 */
export type Recycled = 'ok' | 'cancel' | 'fail';
const ENCODED = Buffer.from(`
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System; using System.IO; using System.Runtime.InteropServices;
public static class Bin {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct Op { public IntPtr hwnd; public uint func; [MarshalAs(UnmanagedType.LPWStr)] public string from; [MarshalAs(UnmanagedType.LPWStr)] public string to; public ushort flags; public bool aborted; public IntPtr map; [MarshalAs(UnmanagedType.LPWStr)] public string title; }
  [DllImport("shell32.dll", CharSet=CharSet.Unicode)] static extern int SHFileOperationW(ref Op op);
  // 可復原、不重複確認、永久刪除前先問、錯誤由導演台說明、不顯示進度
  public static int Send(string p) { Op o = new Op(); o.func = 3; o.from = p + "\\0\\0"; o.flags = 0x0040 | 0x0010 | 0x4000 | 0x0400 | 0x0004; SHFileOperationW(ref o); return !Directory.Exists(p) ? 0 : o.aborted ? 2 : 1; }
}
'@
exit [Bin]::Send($env:DIRECTOR_RECYCLE)
`, 'utf16le').toString('base64');

export const recycle = (dir: string) => new Promise<Recycled>((ok) => {
  const p = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', ENCODED], { windowsHide: true, stdio: 'ignore', env: { ...process.env, DIRECTOR_RECYCLE: dir } });
  p.on('error', () => ok('fail')); p.on('close', (code) => ok(code === 0 ? 'ok' : code === 2 ? 'cancel' : 'fail'));
});
