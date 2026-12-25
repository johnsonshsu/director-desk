// 啟動導演台：在背景執行後端程式，用 Chrome 開啟畫面。關閉這個視窗就會結束導演台
using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

class LauncherWindow : Window {
  Process node; string url; bool ending; Label state; Button open; StringBuilder err = new StringBuilder();
  public LauncherWindow() : base(Names.App) {
    Say(Names.App, true); state = Say("啟動中…"); Say("使用時請保持這個視窗開啟，可以縮到最小。關閉它就會結束導演台。", false, true);
    Add("結束", false, delegate { Close(); }); open = Add("開啟導演台", true, delegate { Chrome.Open(url); }); open.Enabled = false;
    Shown += delegate { Start(); }; FormClosing += Closing2;
  }
  void Start() {
    string dir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
    ProcessStartInfo i = new ProcessStartInfo(Path.Combine(dir, @"node\node.exe"), "\"" + Path.Combine(dir, @"app\server\main.ts") + "\" --child") { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = dir, RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8 };
    // 不受使用者自己的 Node.js 設定影響
    foreach (string k in new[] { "NODE_OPTIONS", "NODE_PATH" }) i.EnvironmentVariables.Remove(k);
#if TEST
    i.EnvironmentVariables["DIRECTOR_DATA"] = Names.DataDir;
#endif
    try { node = Process.Start(i); } catch (Exception e) { Fail(e.Message + "\n公司或學校的電腦可能封鎖未核准的程式，請洽資訊人員。"); return; }
    Job.Add(node);
    node.OutputDataReceived += delegate(object s, DataReceivedEventArgs e) { if (e.Data != null && e.Data.StartsWith("READY ")) { string u = e.Data.Substring(6); Ui(delegate { url = u; state.Text = "執行中"; open.Enabled = true; open.Focus(); Chrome.Open(u); }); } };
    node.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e) { if (e.Data != null) lock (err) { err.AppendLine(e.Data); if (err.Length > 6000) err.Remove(0, err.Length - 4000); } };
    node.EnableRaisingEvents = true; node.Exited += delegate { Ui(delegate { if (ending) return; if (node.ExitCode == 0) { ending = true; Close(); } else Fail(""); }); };
    node.BeginOutputReadLine(); node.BeginErrorReadLine();
  }
  void Fail(string why) { lock (err) state.Text = "導演台沒有正常執行，請關閉後再試一次。\n" + why + Tail(err.ToString()); open.Enabled = false; }
  static string Tail(string s) { s = s.Trim(); return s.Length > 600 ? "…" + s.Substring(s.Length - 600) : s; }
  bool Busy() {
    if (url == null) return false;
    try { HttpWebRequest r = (HttpWebRequest)WebRequest.Create(url + "/api/ping"); r.Proxy = null; r.Timeout = 1500; r.Headers["x-director"] = "1"; using (StreamReader s = new StreamReader(r.GetResponse().GetResponseStream())) return s.ReadToEnd().Contains("\"busy\":true"); } catch (Exception) { return false; }
  }
  void Closing2(object s, FormClosingEventArgs e) {
    if (node == null || node.HasExited || ending) return;
    if (e.CloseReason == CloseReason.UserClosing && Busy() && MessageBox.Show(this, "有工作正在進行（AI、人聲、動畫或輸出影片），結束後會停止。\n\n要結束導演台嗎？", Names.App, MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) { e.Cancel = true; return; }
    ending = true; Hide();
    try { node.StandardInput.Close(); if (!node.WaitForExit(8000)) node.Kill(); } catch (Exception) { }
  }
}

/** 導演台意外結束時，Windows 會一併結束它啟動的程式，不留下算圖用的瀏覽器或 FFmpeg */
static class Job {
  [StructLayout(LayoutKind.Sequential)] struct Limits { public long T1, T2; public uint Flags; public UIntPtr Min, Max; public uint Active; public UIntPtr Affinity; public uint Priority, Schedule; public ulong I1, I2, I3, I4, I5, I6; public UIntPtr M1, M2, M3, M4; }
  [DllImport("kernel32.dll")] static extern IntPtr CreateJobObjectW(IntPtr a, IntPtr n);
  [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr j, int c, ref Limits l, int n);
  [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr j, IntPtr p);
  static IntPtr job;
  public static void Add(Process p) {
    if (job == IntPtr.Zero) { job = CreateJobObjectW(IntPtr.Zero, IntPtr.Zero); Limits l = new Limits(); l.Flags = 0x2000; SetInformationJobObject(job, 9, ref l, Marshal.SizeOf(typeof(Limits))); }
    try { AssignProcessToJobObject(job, p.Handle); } catch (InvalidOperationException) { }
  }
}

static class LauncherProgram {
  [STAThread] static void Main() {
    bool first; using (Mutex m = new Mutex(true, Names.MutexName, out first)) {
      if (!first) { // 已經開著：把畫面再開一次
        try { string s = File.ReadAllText(Path.Combine(Names.DataDir, "running.json")); int a = s.IndexOf("http://127.0.0.1:"); if (a > 0) Chrome.Open(s.Substring(a, s.IndexOf('"', a) - a)); } catch (IOException) { }
        return;
      }
      Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
      Application.Run(new LauncherWindow());
    }
  }
}
