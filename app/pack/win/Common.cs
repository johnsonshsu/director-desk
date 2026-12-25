// 啟動、安裝、解除安裝三個程式共用的名稱、位置與畫面元件。用 Windows 內建的 .NET Framework 編譯與執行，不需另外安裝
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

static class Names {
  public const string App = "教學影片製作導演台", OldApp = "導演台", Data = "DirectorDeskStudent", Keys = "DirectorDeskStudent", ProgramDir = "DirectorDesk", LauncherExe = "導演台.exe", UninstallExe = "解除安裝導演台.exe";
#if TEST
  // 測試版才有：把所有位置與名稱指到測試資料夾，正式版不含這段程式
  static readonly string Root = Environment.GetEnvironmentVariable("DD_TEST_ROOT");
  static readonly string Tag = "Test" + Environment.GetEnvironmentVariable("DD_TEST_TAG");
  public static string Local { get { return Path.Combine(Root, "Local"); } }
  public static string Desktop { get { return Path.Combine(Root, "Desktop"); } }
  public static string StartMenu { get { return Path.Combine(Root, "StartMenu"); } }
  public static string RegKey { get { return @"Software\DirectorDesk" + Tag; } }
  public static string KeyPrefix { get { return Keys + Tag; } }
  public static string MutexName { get { return @"Local\DirectorDeskStudent" + Tag; } }
#else
  public static string Local { get { return Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData); } }
  public static string Desktop { get { return Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory); } }
  public static string StartMenu { get { return Environment.GetFolderPath(Environment.SpecialFolder.Programs); } }
  public static string RegKey { get { return @"Software\Microsoft\Windows\CurrentVersion\Uninstall\DirectorDesk"; } }
  public static string KeyPrefix { get { return Keys; } }
  public static string MutexName { get { return @"Local\DirectorDeskStudent"; } }
#endif
  public static string InstallDir { get { return Path.Combine(Local, @"Programs\" + ProgramDir); } }
  public static string DataDir { get { return Path.Combine(Local, Data); } }
  public static string[] Shortcuts { get { return new[] { Path.Combine(Desktop, App + ".lnk"), Path.Combine(StartMenu, App + ".lnk") }; } }
  /** 改名前的捷徑，更新時要移除 */
  public static string[] OldShortcuts { get { return new[] { Path.Combine(Desktop, OldApp + ".lnk"), Path.Combine(StartMenu, OldApp + ".lnk") }; } }

  public static bool Running() {
    Mutex m; if (!Mutex.TryOpenExisting(MutexName, out m)) return false;
    m.Dispose(); return true;
  }
}

static class Chrome {
  /** 與 server/browser.ts 尋找的位置相同 */
  public static string Find() {
    foreach (string v in new[] { "ProgramW6432", "ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA" }) {
      string b = Environment.GetEnvironmentVariable(v); if (String.IsNullOrEmpty(b)) continue;
      string f = Path.Combine(b, @"Google\Chrome\Application\chrome.exe"); if (File.Exists(f)) return f;
    }
    return null;
  }
  /** 用 Chrome 開啟；還沒安裝時用預設瀏覽器，畫面上會提示安裝 */
  public static void Open(string url) {
#if TEST
    if (Environment.GetEnvironmentVariable("DD_TEST_NOOPEN") != null) return;
#endif
    string exe = Find();
    try { if (exe != null) Process.Start(new ProcessStartInfo(exe, url) { UseShellExecute = false }); else Process.Start(url); }
    catch (Exception e) { MessageBox.Show("無法開啟瀏覽器，請自行在 Chrome 輸入這個網址：\n" + url + "\n\n" + e.Message, Names.App); }
  }
}

static class Disk {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool DeleteFileW(string f);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool RemoveDirectoryW(string f);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool SetFileAttributesW(string f, uint a);

  /** 防毒軟體可能短暫鎖住檔案，因此失敗會重試 */
  public static void Retry(Action a) {
    for (int n = 0; ; n++) try { a(); return; } catch (Exception e) {
      if (n >= 12 || !(e is IOException || e is UnauthorizedAccessException)) throw;
      Thread.Sleep(100 * (n + 1));
    }
  }
  public static bool IsLink(string p) { return (File.GetAttributes(p) & FileAttributes.ReparsePoint) != 0; }
  /** 加上字首後不受 260 字元的路徑長度限制 */
  static string Long(string p) { return p.StartsWith(@"\\") ? p : @"\\?\" + p; }
  /** 列出資料夾內容；不進入連結指向的其他位置 */
  static IEnumerable<string> List(string dir, bool folders) {
    WIN32_FIND_DATA d; IntPtr h = FindFirstFileW(Long(dir.TrimEnd('\\')) + @"\*", out d);
    if (h == new IntPtr(-1)) yield break;
    try { do { if (d.cFileName == "." || d.cFileName == "..") continue; bool isDir = (d.attr & 0x10) != 0; if (isDir == folders) yield return dir.TrimEnd('\\') + "\\" + d.cFileName; } while (FindNextFileW(h, out d)); } finally { FindClose(h); }
  }
  static uint Attr(string p) { return GetFileAttributesW(Long(p)); }
  static bool Link(string p) { uint a = Attr(p); return a != 0xffffffff && (a & 0x400) != 0; }
  public static IEnumerable<string> Files(string dir) {
    foreach (string f in List(dir, false)) yield return f;
    foreach (string d in List(dir, true)) if (!Link(d)) foreach (string f in Files(d)) yield return f;
  }
  public static long Size(string p) {
    if (File.Exists(p)) return new FileInfo(p).Length;
    long n = 0; WIN32_FIND_DATA d; IntPtr h = FindFirstFileW(Long(p.TrimEnd('\\')) + @"\*", out d);
    if (h == new IntPtr(-1)) return 0;
    try { do { if (d.cFileName == "." || d.cFileName == "..") continue; if ((d.attr & 0x10) == 0) n += ((long)d.sizeHigh << 32) + d.sizeLow; else if ((d.attr & 0x400) == 0) n += Size(p.TrimEnd('\\') + "\\" + d.cFileName); } while (FindNextFileW(h, out d)); } finally { FindClose(h); }
    return n;
  }
  /** 永久刪除；遇到連結只移除連結本身，不刪除它指向的內容 */
  public static void Erase(string p) {
    uint a = Attr(p); if (a == 0xffffffff) return;
    SetFileAttributesW(Long(p), 0x80);
    if ((a & 0x10) == 0) { Retry(delegate { if (!DeleteFileW(Long(p)) && Attr(p) != 0xffffffff) throw new IOException("無法刪除 " + p); }); return; }
    if ((a & 0x400) == 0) { foreach (string f in new List<string>(List(p, false))) Erase(f); foreach (string d in new List<string>(List(p, true))) Erase(d); }
    Retry(delegate { if (!RemoveDirectoryW(Long(p)) && Attr(p) != 0xffffffff) throw new IOException("無法刪除 " + p); });
  }
  public static void RemoveIfEmpty(string dir) { try { if (Directory.Exists(dir) && !IsLink(dir)) Directory.Delete(dir, false); } catch (IOException) { } catch (UnauthorizedAccessException) { } }
  /** 只刪除安裝清單列出的檔案，再移除空資料夾；使用者自己放進去的檔案會留下 */
  public static void EraseInstalled(string dir) {
    string list = Path.Combine(dir, "files.txt"); if (!File.Exists(list)) return;
    List<string> dirs = new List<string>();
    foreach (string line in File.ReadAllLines(list, Encoding.UTF8)) {
      string[] c = line.Split(new[] { ' ' }, 3); if (c.Length < 3) continue;
      string f = Path.GetFullPath(Path.Combine(dir, c[2])); if (!f.StartsWith(dir + "\\", StringComparison.OrdinalIgnoreCase)) continue;
      Erase(f);
      for (string d = Path.GetDirectoryName(f); d.Length > dir.Length; d = Path.GetDirectoryName(d)) if (!dirs.Contains(d)) dirs.Add(d);
    }
    dirs.Sort(delegate(string x, string y) { return y.Length - x.Length; });
    foreach (string d in dirs) RemoveIfEmpty(d);
    Erase(list); RemoveIfEmpty(dir);
  }
  public static string Text(long n) { return n >= 1000000000 ? (n / 1e9).ToString("0.0") + " GB" : n >= 1000000 ? (n / 1e6).ToString("0") + " MB" : (n / 1e3).ToString("0") + " KB"; }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode, Pack = 4)] struct WIN32_FIND_DATA {
    public uint attr; public long created, accessed, written; public uint sizeHigh, sizeLow, r0, r1;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string cFileName; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 14)] public string alt;
  }
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindFirstFileW(string f, out WIN32_FIND_DATA d);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool FindNextFileW(IntPtr h, out WIN32_FIND_DATA d);
  [DllImport("kernel32.dll")] static extern bool FindClose(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern uint GetFileAttributesW(string f);
}

/** 三個程式共用的視窗：標題、內文、按鈕，配色與導演台相同 */
class Window : Form {
  static readonly Color Bg = Color.FromArgb(25, 25, 25), Fg = Color.FromArgb(238, 238, 238), Muted = Color.FromArgb(190, 190, 190), Paper = Color.FromArgb(237, 237, 237);
  protected FlowLayoutPanel Body, Bar;
  protected const int Wide = 460;
  public Window(string title) {
    AutoScaleDimensions = new SizeF(96, 96); AutoScaleMode = AutoScaleMode.Dpi;
    Text = title; BackColor = Bg; ForeColor = Fg; Font = new Font("Microsoft JhengHei UI", 10f);
    FormBorderStyle = FormBorderStyle.FixedSingle; MaximizeBox = false; StartPosition = FormStartPosition.CenterScreen;
    try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch (Exception) { }
    AutoSize = true; AutoSizeMode = AutoSizeMode.GrowAndShrink; Padding = new Padding(24, 20, 24, 20);
    TableLayoutPanel t = new TableLayoutPanel { AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, ColumnCount = 1, Location = new Point(24, 20) };
    Body = new FlowLayoutPanel { FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Margin = Padding.Empty };
    Bar = new FlowLayoutPanel { FlowDirection = FlowDirection.RightToLeft, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Anchor = AnchorStyles.Right, Margin = new Padding(0, 14, 0, 0) };
    t.Controls.Add(Body); t.Controls.Add(Bar); Controls.Add(t);
  }
  protected Label Say(string text, bool head = false, bool muted = false) {
    Label l = new Label { Text = text, AutoSize = true, MaximumSize = new Size(Wide, 0), MinimumSize = new Size(Wide, 0), Margin = new Padding(0, 0, 0, 10), ForeColor = muted ? Muted : Fg, UseMnemonic = false };
    if (head) l.Font = new Font(Font.FontFamily, 15f, FontStyle.Bold);
    Body.Controls.Add(l); return l;
  }
  protected Button Add(string text, bool main, EventHandler click) {
    Button b = new Button { Text = text, AutoSize = true, MinimumSize = new Size(96, 36), Padding = new Padding(10, 2, 10, 2), FlatStyle = FlatStyle.Flat, Margin = new Padding(8, 0, 0, 0), BackColor = main ? Paper : Bg, ForeColor = main ? Bg : Fg, UseMnemonic = false };
    b.FlatAppearance.BorderColor = main ? Paper : Color.FromArgb(112, 112, 112); b.Click += click; Bar.Controls.Add(b); return b;
  }
  /** 在背景執行，完成後回到畫面；避免視窗沒有回應 */
  protected void Work(Action job, Action<Exception> done) {
    Thread t = new Thread(delegate() { Exception x = null; try { job(); } catch (Exception e) { x = e; } if (!IsDisposed) BeginInvoke((Action)delegate { done(x); }); });
    t.IsBackground = true; t.SetApartmentState(ApartmentState.STA); t.Start();
  }
  protected void Ui(Action a) { if (IsHandleCreated && !IsDisposed) BeginInvoke(a); }
}
