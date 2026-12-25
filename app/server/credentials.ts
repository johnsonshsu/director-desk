// API KEY 存放在 Windows 認證管理員；金鑰只經由標準輸入輸出傳遞，不會出現在指令列、設定檔或紀錄中
import { spawn } from 'node:child_process';
import { NAMES, POWERSHELL } from './place.ts';
import { AppError } from './files.ts';

const SCRIPT = `
$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.Encoding]::UTF8; [Console]::OutputEncoding=[Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class Cred {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct C { public int Flags; public int Type; public string TargetName; public string Comment; public long LastWritten; public int Size; public IntPtr Blob; public int Persist; public int AttrCount; public IntPtr Attrs; public string Alias; public string UserName; }
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CredWriteW(ref C c, int f);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CredReadW(string t, int y, int f, out IntPtr p);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CredDeleteW(string t, int y, int f);
  [DllImport("advapi32.dll")] static extern void CredFree(IntPtr p);
  public static void Write(string t, string s) { byte[] b = Encoding.Unicode.GetBytes(s); IntPtr p = Marshal.AllocHGlobal(b.Length); try { Marshal.Copy(b, 0, p, b.Length); C c = new C(); c.Type = 1; c.TargetName = t; c.UserName = "api-key"; c.Blob = p; c.Size = b.Length; c.Persist = 2; if (!CredWriteW(ref c, 0)) throw new System.ComponentModel.Win32Exception(); } finally { Marshal.FreeHGlobal(p); } }
  public static string Read(string t) { IntPtr p; if (!CredReadW(t, 1, 0, out p)) { int e = Marshal.GetLastWin32Error(); if (e == 1168) return ""; throw new System.ComponentModel.Win32Exception(e); } try { C c = (C)Marshal.PtrToStructure(p, typeof(C)); return Marshal.PtrToStringUni(c.Blob, c.Size / 2); } finally { CredFree(p); } }
  public static void Delete(string t) { if (!CredDeleteW(t, 1, 0)) { int e = Marshal.GetLastWin32Error(); if (e != 1168) throw new System.ComponentModel.Win32Exception(e); } }
}
'@
$j = [Console]::In.ReadToEnd() | ConvertFrom-Json
switch ($j.action) { 'write' { [Cred]::Write($j.target, $j.secret) } 'read' { [Console]::Out.Write([Cred]::Read($j.target)) } 'delete' { [Cred]::Delete($j.target) } }
`;
const ENCODED = Buffer.from(SCRIPT, 'utf16le').toString('base64');

const call = (input: { action: 'write' | 'read' | 'delete'; target: string; secret?: string }) => new Promise<string>((ok, no) => {
  const p = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', ENCODED], { windowsHide: true });
  let out = '';
  p.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
  p.on('error', () => no(new AppError('無法使用 Windows 認證管理員', 500)));
  p.on('close', (code) => (code ? no(new AppError('無法存取 Windows 認證管理員', 500)) : ok(out)));
  p.stdin.on('error', () => {});
  p.stdin.end(JSON.stringify(input));
});

export class Credentials {
  prefix: string;
  #cache = new Map<string, string>();
  #call: typeof call;
  constructor(prefix = NAMES.keys, io = call) { this.prefix = prefix; this.#call = io; }
  async get(name: string) {
    if (!this.#cache.has(name)) {
      const old = await this.#call({ action: 'read', target: `${this.prefix}/${name}` });
      if (!this.#cache.has(name)) this.#cache.set(name, old); // 讀取期間可能剛存入新的金鑰，不能用舊內容蓋掉
    }
    return this.#cache.get(name)!;
  }
  async set(name: string, secret: string) { await this.#call({ action: 'write', target: `${this.prefix}/${name}`, secret }); this.#cache.set(name, secret); }
  async delete(name: string) { await this.#call({ action: 'delete', target: `${this.prefix}/${name}` }); this.#cache.set(name, ''); }
}
