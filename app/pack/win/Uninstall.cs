// 解除安裝：先詢問要不要保留資料，再移除程式。API KEY 一律清除；資料優先移到資源回收筒
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

/** 只清除導演台自己建立的憑證（名稱以導演台的字首開頭） */
static class KeyStore {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct C { public int Flags, Type; public string Target, Comment; public long Written; public int Size; public IntPtr Blob; public int Persist, Count; public IntPtr Attr; public string Alias, User; }
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CredEnumerateW(string filter, int flags, out int n, out IntPtr list);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CredDeleteW(string t, int type, int f);
  [DllImport("advapi32.dll")] static extern void CredFree(IntPtr p);
  public static List<string> List() {
    List<string> L = new List<string>(); int n; IntPtr p;
    if (!CredEnumerateW(Names.KeyPrefix + "/*", 0, out n, out p)) { int e = Marshal.GetLastWin32Error(); if (e == 1168) return L; throw new System.ComponentModel.Win32Exception(e); }
    try { for (int i = 0; i < n; i++) { C c = (C)Marshal.PtrToStructure(Marshal.ReadIntPtr(p, i * IntPtr.Size), typeof(C)); if (c.Type == 1 && c.Target.StartsWith(Names.KeyPrefix + "/", StringComparison.Ordinal)) L.Add(c.Target); } } finally { CredFree(p); }
    return L;
  }
  public static void Delete(string t) { if (!CredDeleteW(t, 1, 0)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error()); }
}

/** 找出導演台建立、可以刪除的資料。不確定是不是導演台建立的，一律不列入 */
class Plan {
  public List<string> Projects = new List<string>(), Settings = new List<string>(), Models = new List<string>(), Empty = new List<string>(), Roots = new List<string>();
  public long ProjectBytes, SettingBytes, ModelBytes; public int Others, Linked;
  static object Json(string f) { try { return new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.DeserializeObject(File.ReadAllText(f, Encoding.UTF8)); } catch (IOException) { return null; } catch (ArgumentException) { return null; } catch (InvalidOperationException) { return null; } catch (UnauthorizedAccessException) { return null; } }
  static object Get(object o, string k) { IDictionary<string, object> d = o as IDictionary<string, object>; object v; return d != null && d.TryGetValue(k, out v) ? v : null; }
  static string Str(object o, string k) { return Get(o, k) as string ?? ""; }
  /** 完整路徑、不是磁碟根目錄、不是連結 */
  static bool SafeDir(string p) { try { return Path.IsPathRooted(p) && Path.GetDirectoryName(Path.GetFullPath(p)) != null && Directory.Exists(p) && !Disk.IsLink(p); } catch (Exception) { return false; } }

  /** 執行套件資料夾有導演台寫入的標記，才算是導演台建立的 */
  static bool Mine(string d) { return SafeDir(d) && File.Exists(Path.Combine(d, "director-desk.json")); }

  public static Plan Make() {
    Plan P = new Plan(); string data = Names.DataDir; object s = Json(Path.Combine(data, "settings.json"));
    // 專案：登記過，而且資料夾裡的專案檔確實是當時建立的那一份
    object[] reg = Json(Path.Combine(data, "projects.json")) as object[];
    foreach (object x in reg ?? new object[0]) {
      string p = Str(x, "path"), at = Str(x, "createdAt"); if (!SafeDir(p) || at == "") continue;
      p = Path.GetFullPath(p).TrimEnd('\\'); if (Str(Json(Path.Combine(p, "project.json")), "createdAt") != at || P.Projects.Contains(p)) continue;
      P.Projects.Add(p); P.ProjectBytes += Disk.Size(p); string root = Path.GetDirectoryName(p); if (!P.Roots.Contains(root)) P.Roots.Add(root);
    }
    string now = Str(s, "projectsRoot"); if (SafeDir(now) && !P.Roots.Contains(now.TrimEnd('\\'))) P.Roots.Add(now.TrimEnd('\\'));
    foreach (string r in P.Roots) try { foreach (string d in Directory.GetDirectories(r)) if (File.Exists(Path.Combine(d, "project.json")) && File.Exists(Path.Combine(d, "script.json")) && !P.Projects.Contains(d)) P.Others++; } catch (IOException) { } catch (UnauthorizedAccessException) { }

    // 模型：只列導演台下載的檔案，使用者指定的資料夾不列入
    object m = Json(Path.Combine(data, "models.json")); IDictionary<string, object> list = Get(m, "models") as IDictionary<string, object>;
    string mr = Str(s, "modelsRoot"); if (mr == "") mr = Path.Combine(data, "models");
    if (list != null) foreach (object x in list.Values) {
      string dir = Str(x, "path"); if (true.Equals(Get(x, "linked"))) { P.Linked++; continue; } if (!SafeDir(dir)) continue;
      dir = Path.GetFullPath(dir).TrimEnd('\\'); HashSet<string> mine = new HashSet<string>(StringComparer.OrdinalIgnoreCase); object[] ok = Get(x, "verified") as object[];
      foreach (object f in ok ?? new object[0]) mine.Add(Path.GetFullPath(Path.Combine(dir, (string)f)));
      List<string> all = new List<string>(Disk.Files(dir)), del = all.FindAll(delegate(string f) { return mine.Contains(f) || f.EndsWith(".part", StringComparison.OrdinalIgnoreCase); });
      if (del.Count == all.Count) P.Models.Add(dir); else P.Models.AddRange(del); // 有別的檔案時，只刪導演台下載的
    }
    IDictionary<string, object> rt = Get(m, "runtimes") as IDictionary<string, object>; if (rt != null) foreach (object x in rt.Values) {
      string dir = Str(x, "dir"); if (true.Equals(Get(x, "linked"))) P.Linked++; else if (Mine(dir)) P.Models.Add(Path.GetFullPath(dir).TrimEnd('\\'));
    }
    string run = Path.Combine(mr, "runtime"); bool left = false;
    if (SafeDir(run)) {
      foreach (string k in new[] { "tts", "asr" }) { string d = Path.Combine(run, k); if (!Directory.Exists(d)) continue; if (!Mine(d)) left = true; else if (!P.Models.Contains(Path.GetFullPath(d))) P.Models.Add(Path.GetFullPath(d)); }
      if (!left) foreach (string k in new[] { "uv", "python" }) { string d = Path.Combine(run, k); if (SafeDir(d)) P.Models.Add(d); }
      P.Empty.Add(run);
    }
    P.Empty.Add(Path.Combine(data, "models"));
    foreach (string d in P.Models) P.ModelBytes += Disk.Size(d);

    // 設定資料：導演台資料夾內已知的項目，包含音效、音樂與字體的副本
    foreach (string f in new[] { "settings.json", "library.json", "projects.json", "models.json", "running.json", "files", "templates", "trash" }) { string p = Path.Combine(data, f); if (File.Exists(p) || Directory.Exists(p)) { P.Settings.Add(p); P.SettingBytes += Disk.Size(p); } }
    P.Empty.Add(data);
    return P;
  }
}

static class Trash {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Op64 { public IntPtr hwnd; public uint func; [MarshalAs(UnmanagedType.LPWStr)] public string from, to; public ushort flags; public bool aborted; public IntPtr map; [MarshalAs(UnmanagedType.LPWStr)] public string title; }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SHFileOperationW(ref Op64 op);
  /** 移到資源回收筒。太大或無法回收時，Windows 會先詢問要不要永久刪除；回傳是否已經不在原位置 */
  public static bool Send(IntPtr owner, string path) {
    Op64 o = new Op64 { hwnd = owner, func = 3, from = path + "\0\0", flags = 0x0040 | 0x0010 | 0x4000 | 0x0400 }; // 可復原、不重複確認、永久刪除前警告、錯誤由我們說明
    try { SHFileOperationW(ref o); } catch (Exception) { return false; }
    if (o.aborted) throw new OperationCanceledException();
    return !File.Exists(path) && !Directory.Exists(path);
  }
}

class Uninstaller {
  public readonly List<string> Problems = new List<string>(); public int Keys, Kept;
  /** 回傳 true 表示同意永久刪除 */
  public Func<string, bool> AskForever = delegate { return false; }; public IntPtr Owner;

  public void ClearKeys() {
    try { foreach (string k in KeyStore.List()) { KeyStore.Delete(k); Keys++; } }
    catch (System.ComponentModel.Win32Exception e) { Problems.Add("API KEY 沒有完全清除（" + e.Message + "）。請開啟「控制台 > 使用者帳戶 > 認證管理員 > Windows 認證」，移除名稱以「" + Names.KeyPrefix + "/」開頭的項目。"); }
  }
  void Discard(string p) {
    try {
#if TEST
      if (Environment.GetEnvironmentVariable("DD_TEST_ERASE") != null) { Disk.Erase(p); return; }
#endif
      if (Trash.Send(Owner, p)) return;
      if (!AskForever(p)) { Kept++; Problems.Add("已保留：" + p); return; }
      Disk.Erase(p);
    } catch (OperationCanceledException) { Kept++; Problems.Add("已保留：" + p); } catch (Exception e) { Kept++; Problems.Add("無法刪除：" + p + "（" + e.Message + "）"); }
  }
  public void DeleteData(Plan P, Action<string> step) {
    foreach (string p in P.Projects) { step("移除專案：" + Path.GetFileName(p)); Discard(p); }
    if (P.Models.Count > 0) step("移除下載的模型"); foreach (string p in P.Models) Discard(p);
    // 有專案或模型留下來時，也留下登記資料，避免之後找不到
    if (Kept > 0) Problems.Add("因為有資料沒有刪除，設定資料也一併保留：" + Names.DataDir);
    else { step("移除設定資料"); foreach (string p in P.Settings) Discard(p); }
    foreach (string d in P.Empty) Disk.RemoveIfEmpty(d);
    foreach (string d in P.Roots) if (Path.GetFileName(d) == "導演台專案" || Path.GetFileName(d) == "導演台學員版專案") Disk.RemoveIfEmpty(d);
  }
  public void RemoveProgram() {
    foreach (string f in Names.Shortcuts) try { if (File.Exists(f)) File.Delete(f); } catch (Exception e) { Problems.Add("無法移除捷徑：" + f + "（" + e.Message + "）"); }
    try { Disk.EraseInstalled(Names.InstallDir); Disk.EraseInstalled(Names.InstallDir + ".old"); } catch (Exception e) { Problems.Add("程式檔案沒有完全移除：" + e.Message); return; }
    if (Directory.Exists(Names.InstallDir)) Problems.Add("這個資料夾裡有不是導演台安裝的檔案，已保留：" + Names.InstallDir);
    Registry.CurrentUser.DeleteSubKeyTree(Names.RegKey, false);
  }
}

class UninstallWindow : Window {
  Plan plan; RadioButton keep, wipe; Label info, state; Button go, cancel; bool busy;
  public UninstallWindow() : base("解除安裝" + Names.App) {
    Say("解除安裝" + Names.App, true);
    keep = Choice("保留專案、設定資料與模型", true); Say("重新安裝後可以繼續使用。", false, true);
    wipe = Choice("刪除專案、設定資料與模型", false); info = Say("正在計算占用空間…", false, true);
    Say("兩種選擇都會清除導演台存在 Windows 認證管理員的 API KEY。這只移除這台電腦上的金鑰，不會在供應商端停用；要停用，請到供應商網站操作。");
    state = Say("", false, true); state.Visible = false;
    cancel = Add("取消", false, delegate { Close(); }); go = Add("解除安裝", true, delegate { Start(); }); CancelButton = cancel; wipe.Enabled = false;
    FormClosing += delegate(object s, FormClosingEventArgs e) { if (busy && e.CloseReason == CloseReason.UserClosing) e.Cancel = true; };
    Shown += delegate {
      Work(delegate { plan = Plan.Make(); }, delegate(Exception x) {
        if (x != null) { info.Text = "無法讀取資料，只能選擇保留：" + x.Message; return; }
        info.Text = Describe(plan); wipe.Enabled = true;
#if TEST
        string t = Environment.GetEnvironmentVariable("DD_TEST_AUTO"); if (t == "wipe") wipe.Checked = true; if (t != null) Start();
#endif
      });
    };
  }
  RadioButton Choice(string text, bool on) { RadioButton r = new RadioButton { Text = text, Checked = on, AutoSize = true, Margin = new Padding(0, 0, 0, 2) }; Body.Controls.Add(r); return r; }
  public static string Describe(Plan P) {
    StringBuilder b = new StringBuilder();
    b.Append("專案：" + P.Projects.Count + " 個，" + Disk.Text(P.ProjectBytes)); foreach (string r in P.Roots) b.Append("\n位置：" + r);
    if (P.Others > 0) b.Append("\n另有 " + P.Others + " 個不是在這台電腦建立的專案資料夾，不會刪除。");
    b.Append("\n設定資料（角色、風格、字體設定、音效庫、音樂庫）：" + Disk.Text(P.SettingBytes));
    b.Append("\n下載的模型：" + Disk.Text(P.ModelBytes)); if (P.Linked > 0) b.Append("。你自行指定的模型資料夾不會刪除");
    return b + "\n放在其他位置的原始檔案、Ollama 的模型與 Windows 的字型都不會刪除。";
  }
  void Start() {
    if (Names.Running()) { state.Visible = true; state.Text = "導演台正在執行，請先關閉，再按一次「解除安裝」。"; return; }
    bool all = wipe.Checked;
#if TEST
    if (Environment.GetEnvironmentVariable("DD_TEST_AUTO") == null)
#endif
    if (all && MessageBox.Show(this, "確定要刪除 " + plan.Projects.Count + " 個專案（" + Disk.Text(plan.ProjectBytes) + "）、所有設定資料，以及下載的模型（" + Disk.Text(plan.ModelBytes) + "）嗎？\n\n會先移到資源回收筒；無法移入時，會再問你要不要永久刪除。", "再次確認", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
    busy = true; go.Enabled = cancel.Enabled = keep.Enabled = wipe.Enabled = false; state.Visible = true; state.Text = "解除安裝中…";
    Uninstaller u = new Uninstaller { Owner = Handle };
    u.AskForever = delegate(string p) { bool yes = false; Invoke((Action)delegate { yes = MessageBox.Show(this, "無法移到資源回收筒：\n" + p + "\n\n要永久刪除嗎？永久刪除後無法復原。", "永久刪除", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) == DialogResult.Yes; }); return yes; };
    Work(delegate { u.ClearKeys(); if (all) u.DeleteData(plan, delegate(string s) { Ui(delegate { state.Text = s; }); }); u.RemoveProgram(); }, delegate(Exception x) {
      busy = false; if (x != null) u.Problems.Add(x.Message);
#if TEST
      if (Environment.GetEnvironmentVariable("DD_TEST_AUTO") != null) { UninstallProgram.Report(u); Close(); return; }
#endif
      Hide(); Application.OpenForms[0].BeginInvoke((Action)delegate { new DoneWindow(u, all).ShowDialog(); Close(); });
    });
  }
}

class DoneWindow : Window {
  public DoneWindow(Uninstaller u, bool all) : base("解除安裝" + Names.App) {
    Say(u.Problems.Count == 0 ? "已解除安裝" + Names.App : "已解除安裝，但有項目需要留意", true);
    Say(u.Keys > 0 ? "已從這台電腦清除 " + u.Keys + " 組 API KEY。這不會在供應商端停用金鑰；要停用，請到供應商網站操作。" : "這台電腦沒有導演台儲存的 API KEY。");
    Say(all ? "刪除的專案與資料在資源回收筒，清空前都可以還原（你同意永久刪除的除外）。" : "專案、設定資料與模型都已保留。");
    foreach (string p in u.Problems) Say(p);
    AcceptButton = CancelButton = Add("關閉", true, delegate { Close(); });
  }
}

static class UninstallProgram {
#if TEST
  public static void Report(Uninstaller u) { File.WriteAllText(Path.Combine(Path.GetDirectoryName(Names.Local), "report.txt"), "keys=" + u.Keys + " kept=" + u.Kept + "\n" + String.Join("\n", u.Problems.ToArray())); }
#endif
  [STAThread] static int Main(string[] a) {
    bool quiet = Array.IndexOf(a, "/S") >= 0, copy = Array.IndexOf(a, "/copy") >= 0; string me = Application.ExecutablePath;
    if (!copy) { // 執行中的程式不能刪除自己，因此先複製到暫存資料夾再執行
      string dir = Path.Combine(Path.GetTempPath(), "DirectorDesk-" + Guid.NewGuid().ToString("N").Substring(0, 8)); Directory.CreateDirectory(dir);
      string to = Path.Combine(dir, "uninstall.exe"); File.Copy(me, to);
      Process.Start(new ProcessStartInfo(to, "/copy" + (quiet ? " /S" : "")) { UseShellExecute = false, WorkingDirectory = dir }); return 0;
    }
    int code = 0;
    using (Mutex one = new Mutex(false, Names.MutexName + "-uninstall")) if (one.WaitOne(0)) {
      for (int n = 0; n < 20 && !CanOpen(Path.Combine(Names.InstallDir, Names.UninstallExe)); n++) Thread.Sleep(100); // 等原本的程式結束
      if (quiet) { // 靜默解除安裝：保留所有資料，只清除 API KEY
        if (Names.Running()) code = 3; else { Uninstaller u = new Uninstaller(); u.ClearKeys(); u.RemoveProgram(); code = u.Problems.Count > 0 ? 2 : 0;
#if TEST
          Report(u);
#endif
        }
      } else { Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false); Application.Run(new UninstallWindow()); }
    }
    // 結束後移除暫存的這一份
    string self = Path.GetDirectoryName(me);
    if (Path.GetFileName(self).StartsWith("DirectorDesk-")) Process.Start(new ProcessStartInfo("cmd.exe", "/d /c ping -n 3 127.0.0.1 >nul & rmdir /s /q \"" + self + "\"") { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Path.GetTempPath() });
    return code;
  }
  static bool CanOpen(string f) { try { if (File.Exists(f)) using (File.Open(f, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) { } return true; } catch (IOException) { return false; } catch (UnauthorizedAccessException) { return false; } }
}
