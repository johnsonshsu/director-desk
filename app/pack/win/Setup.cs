// 安裝程式：檢查系統、複製程式、建立捷徑、啟動導演台。不下載任何檔案，也不需要管理員權限
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Security.Cryptography;
using System.Text;
using System.Windows.Forms;
using Microsoft.Win32;

static class Installer {
  class Item { public string Hash, Path; public long Size; }
  static Stream Payload() { return Assembly.GetExecutingAssembly().GetManifestResourceStream("payload"); }
  static List<Item> ReadList(ZipArchive z) {
    List<Item> L = new List<Item>();
    foreach (ZipArchiveEntry e in z.Entries) if (e.FullName == "files.txt") using (StreamReader r = new StreamReader(e.Open(), Encoding.UTF8)) {
      for (string s; (s = r.ReadLine()) != null; ) { string[] c = s.Split(new[] { ' ' }, 3); if (c.Length == 3) L.Add(new Item { Hash = c[0], Size = long.Parse(c[1]), Path = c[2] }); }
      return L;
    }
    throw new InvalidDataException("安裝檔不完整，請重新下載");
  }
  /** 先完整解開並核對，再一次換上；中途失敗會還原成原本的版本 */
  public static void Install(Action<int> progress) {
    string dir = Names.InstallDir, fresh = dir + ".new", old = dir + ".old";
    if (Names.Running()) throw new InvalidOperationException("導演台正在執行，請先關閉再安裝");
    Directory.CreateDirectory(Path.GetDirectoryName(dir));
    if (!Directory.Exists(dir) && Directory.Exists(old)) Disk.Retry(delegate { Directory.Move(old, dir); }); // 上次更新中斷
    Disk.Erase(fresh);
    try {
      using (Stream s = Payload()) using (ZipArchive z = new ZipArchive(s, ZipArchiveMode.Read)) {
        List<Item> L = ReadList(z); long total = 0, done = 0; Dictionary<string, ZipArchiveEntry> E = new Dictionary<string, ZipArchiveEntry>();
        foreach (Item i in L) total += i.Size; foreach (ZipArchiveEntry e in z.Entries) E[e.FullName.Replace('\\', '/')] = e;
        long free = new DriveInfo(Path.GetPathRoot(dir)).AvailableFreeSpace;
        if (free < total + 200000000) throw new IOException("硬碟空間不足：需要 " + Disk.Text(total + 200000000) + "，目前剩下 " + Disk.Text(free));
        byte[] buf = new byte[1 << 17];
        foreach (Item i in L) {
          string to = Path.GetFullPath(Path.Combine(fresh, i.Path)); if (!to.StartsWith(fresh + "\\") || !E.ContainsKey(i.Path)) throw new InvalidDataException("安裝檔不完整，請重新下載");
          Directory.CreateDirectory(Path.GetDirectoryName(to));
          using (SHA256 h = SHA256.Create()) using (Stream r = E[i.Path].Open()) using (FileStream w = File.Create(to)) {
            for (int n; (n = r.Read(buf, 0, buf.Length)) > 0; ) { w.Write(buf, 0, n); h.TransformBlock(buf, 0, n, null, 0); done += n; progress((int)(done * 95 / total)); }
            h.TransformFinalBlock(buf, 0, 0);
            if (BitConverter.ToString(h.Hash).Replace("-", "").ToLowerInvariant() != i.Hash) throw new InvalidDataException("安裝檔內容損壞，請重新下載");
          }
        }
        using (Stream r = E["files.txt"].Open()) using (FileStream w = File.Create(Path.Combine(fresh, "files.txt"))) r.CopyTo(w);
      }
      Disk.EraseInstalled(old);
      if (Directory.Exists(dir)) { if (Directory.Exists(old)) throw new IOException("請先移走這個資料夾再安裝：" + old); Disk.Retry(delegate { Directory.Move(dir, old); }); }
      try { Disk.Retry(delegate { Directory.Move(fresh, dir); }); } catch (Exception) { if (Directory.Exists(old) && !Directory.Exists(dir)) Directory.Move(old, dir); throw; }
    } catch (Exception) { try { Disk.Erase(fresh); } catch (Exception) { } throw; }
    try { Disk.EraseInstalled(old); } catch (IOException) { } // 舊版檔案刪不掉不影響新版
    string exe = Path.Combine(dir, Names.LauncherExe);
    foreach (string f in Names.Shortcuts) { Directory.CreateDirectory(Path.GetDirectoryName(f)); Shortcut(f, exe, dir); }
    foreach (string f in Names.OldShortcuts) try { if (File.Exists(f) && String.Equals(Target(f), exe, StringComparison.OrdinalIgnoreCase)) File.Delete(f); } catch (Exception) { } // 舊捷徑仍可使用，移除失敗不影響安裝
    Register(dir); progress(100);
  }
  /** 讓「設定 > 應用程式」可以解除安裝；只寫入目前使用者的登錄 */
  static void Register(string dir) {
    string un = "\"" + Path.Combine(dir, Names.UninstallExe) + "\"";
    using (RegistryKey k = Registry.CurrentUser.CreateSubKey(Names.RegKey)) {
      k.SetValue("DisplayName", Names.App); k.SetValue("DisplayVersion", Build.Version); k.SetValue("Publisher", Names.App); k.SetValue("DisplayIcon", Path.Combine(dir, Names.LauncherExe));
      k.SetValue("InstallLocation", dir); k.SetValue("UninstallString", un); k.SetValue("QuietUninstallString", un + " /S");
      k.SetValue("EstimatedSize", (int)(Disk.Size(dir) / 1024), RegistryValueKind.DWord); k.SetValue("NoModify", 1, RegistryValueKind.DWord); k.SetValue("NoRepair", 1, RegistryValueKind.DWord);
    }
  }
  public static string Installed() { using (RegistryKey k = Registry.CurrentUser.OpenSubKey(Names.RegKey)) return k == null || !File.Exists(Path.Combine(Names.InstallDir, Names.LauncherExe)) ? null : k.GetValue("DisplayVersion") as string; }

  [ComImport, Guid("00021401-0000-0000-C000-000000000046")] class ShellLink { }
  [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")] interface IShellLinkW {
    void GetPath(IntPtr f, int n, IntPtr d, uint g); void GetIDList(out IntPtr p); void SetIDList(IntPtr p); void GetDescription(IntPtr s, int n); void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string s);
    void GetWorkingDirectory(IntPtr s, int n); void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string s); void GetArguments(IntPtr s, int n); void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string s);
    void GetHotkey(out short k); void SetHotkey(short k); void GetShowCmd(out int c); void SetShowCmd(int c); void GetIconLocation(IntPtr s, int n, out int i); void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string s, int i);
    void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string s, uint r); void Resolve(IntPtr h, uint f); void SetPath([MarshalAs(UnmanagedType.LPWStr)] string s);
  }
  static string Target(string file) {
    IShellLinkW l = (IShellLinkW)new ShellLink(); IntPtr b = Marshal.AllocCoTaskMem(2080);
    try { ((IPersistFile)l).Load(file, 0); l.GetPath(b, 1040, IntPtr.Zero, 0); return Marshal.PtrToStringUni(b); } finally { Marshal.FreeCoTaskMem(b); Marshal.ReleaseComObject(l); }
  }
  static void Shortcut(string file, string exe, string dir) {
    IShellLinkW l = (IShellLinkW)new ShellLink(); l.SetPath(exe); l.SetWorkingDirectory(dir); l.SetDescription(Names.App); ((IPersistFile)l).Save(file, true); Marshal.ReleaseComObject(l);
  }
}

class SetupWindow : Window {
  ProgressBar bar; Label state; Button go; bool busy;
  public SetupWindow() : base("安裝" + Names.App) {
    string v = Installer.Installed();
    Say("安裝" + Names.App + " " + Build.Version, true);
    Say(v == null ? "只安裝給你的 Windows 帳號使用，不需要系統管理員權限，也不會下載任何檔案。" : "這台電腦已經有導演台 " + v + "，會換成這個版本。專案、設定資料、模型與 API KEY 都會保留。");
    if (Chrome.Find() == null) Say("這台電腦還沒有 Google Chrome。導演台需要 Chrome 才能檢查動畫與輸出影片，請到 google.com/chrome 下載並安裝。你可以先安裝導演台。");
    bar = new ProgressBar { Width = Wide, Height = 6, Visible = false, Margin = new Padding(0, 4, 0, 10) }; Body.Controls.Add(bar);
    state = Say("", false, true); state.Visible = false;
    go = Add("安裝", true, delegate { Start(); }); AcceptButton = go;
    FormClosing += delegate(object s, FormClosingEventArgs e) { if (busy && e.CloseReason == CloseReason.UserClosing) e.Cancel = true; };
#if TEST
    if (Environment.GetEnvironmentVariable("DD_TEST_AUTO") != null) Shown += delegate { Start(); };
#endif
  }
  void Start() {
    busy = true; go.Enabled = false; bar.Visible = state.Visible = true; state.Text = "安裝中，請稍候…"; int last = -1;
    Work(delegate { Installer.Install(delegate(int p) { if (p != last) { last = p; Ui(delegate { bar.Value = p; }); } }); }, delegate(Exception x) {
      busy = false;
      if (x != null) {
#if TEST
        if (Environment.GetEnvironmentVariable("DD_TEST_AUTO") != null) { Console.Error.WriteLine(x.Message); Environment.ExitCode = 2; Close(); return; }
#endif
        bar.Visible = false; state.Text = "安裝沒有完成：" + x.Message; go.Enabled = true; return;
      }
      try { Process.Start(new ProcessStartInfo(Path.Combine(Names.InstallDir, Names.LauncherExe)) { UseShellExecute = false, WorkingDirectory = Names.InstallDir }); Close(); }
      catch (Exception e) { state.Text = "已安裝，但無法啟動導演台：" + e.Message + "\n公司或學校的電腦可能封鎖未核准的程式，請洽資訊人員。"; }
    });
  }
}

class RefuseWindow : Window {
  public RefuseWindow(Sys s) : base(Sys.Title) { Say(Sys.Title, true); Say(s.Message()); AcceptButton = CancelButton = Add("關閉", true, delegate { Close(); }); }
}

static class SetupProgram {
  [STAThread] static int Main() {
    Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
    Sys s = Sys.Detect();
#if TEST
    string fake = Environment.GetEnvironmentVariable("DD_TEST_SYSTEM"); if (fake != null) { string[] c = fake.Split(','); s = new Sys { Major = 10, Build = int.Parse(c[0]), Arch = c[1] }; }
#endif
    if (!s.Ok) { Application.Run(new RefuseWindow(s)); return 1; }
    Application.Run(new SetupWindow()); return Environment.ExitCode;
  }
}
