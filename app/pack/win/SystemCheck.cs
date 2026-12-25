// 系統檢查：組建編號與實際硬體架構。這支程式編譯成 32 位元，在 32 位元與 ARM 的 Windows 也能執行並顯示提示
using System;
using System.Runtime.InteropServices;

class Sys {
  public int Major, Minor, Build; public string Arch;
  public bool Ok { get { return Major == 10 && Build >= 22000 && Arch == "x64"; } }
  public string Name { get { return Build >= 22000 ? "Windows 11" : Build >= 10240 ? "Windows 10" : Major == 6 && Minor == 3 ? "Windows 8.1" : Major == 6 && Minor == 2 ? "Windows 8" : Major == 6 && Minor == 1 ? "Windows 7" : "Windows"; } }
  public const string Title = "無法安裝教學影片製作導演台";
  /** 規格書 §6.6 的提示文字 */
  public string Message() {
    return "教學影片製作導演台需要 Windows 11（x64），不支援 Windows 10、ARM 電腦與 Mac。\n\n目前系統：" + Name + "（" + Arch + "），組建 " + Build + "\n\n如何查看系統：\n設定 > 系統 > " + (Build >= 22000 ? "系統資訊" : "關於") + "\n查看「Windows 規格」的版本，以及「裝置規格」的系統類型。";
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Ver { public int Size, Major, Minor, Build, Platform; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Sp; }
  [StructLayout(LayoutKind.Sequential)] struct Info { public ushort Arch, R; public uint Page; public IntPtr Min, Max, Mask; public uint Cpus, Type, Gran; public ushort Level, Rev; }
  [DllImport("ntdll.dll")] static extern int RtlGetVersion(ref Ver v);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")] static extern bool IsWow64Process2(IntPtr p, out ushort process, out ushort native);
  [DllImport("kernel32.dll")] static extern void GetNativeSystemInfo(out Info i);
  public static string ArchName(int machine) { return machine == 0x8664 ? "x64" : machine == 0xAA64 ? "ARM64" : machine == 0x01c4 ? "ARM" : machine == 0x014c ? "32 位元" : "未知"; }
  public static Sys Detect() {
    Ver v = new Ver(); v.Size = Marshal.SizeOf(typeof(Ver)); RtlGetVersion(ref v);
    // IsWow64Process2 回報真正的硬體；其他方法在 ARM 電腦上會把模擬的 x64 當成 x64
    int machine; try { ushort p, n; machine = IsWow64Process2(GetCurrentProcess(), out p, out n) ? n : 0; }
    catch (EntryPointNotFoundException) { Info i; GetNativeSystemInfo(out i); machine = i.Arch == 9 ? 0x8664 : i.Arch == 12 ? 0xAA64 : i.Arch == 5 ? 0x01c4 : 0x014c; }
    return new Sys { Major = v.Major, Minor = v.Minor, Build = v.Build & 0xffff, Arch = ArchName(machine) };
  }
}
