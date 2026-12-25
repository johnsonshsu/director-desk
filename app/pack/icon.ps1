# 產生程式圖示：場記板，和導演台畫面左上角相同
Add-Type -AssemblyName System.Drawing
$pngs = foreach ($s in 256, 64, 48, 32, 16) {
  $b = [Drawing.Bitmap]::new($s, $s); $g = [Drawing.Graphics]::FromImage($b); $g.SmoothingMode = 'AntiAlias'; $k = $s / 24
  $g.FillRectangle([Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(25, 25, 25)), 0, 0, $s, $s)
  $w = [Drawing.Color]::FromArgb(237, 237, 237)
  $g.DrawRectangle([Drawing.Pen]::new($w, 2 * $k), 4 * $k, 10.5 * $k, 16 * $k, 9 * $k)
  $g.FillPolygon([Drawing.SolidBrush]::new($w), [Drawing.PointF[]]@([Drawing.PointF]::new(3 * $k, 9.5 * $k), [Drawing.PointF]::new(2.2 * $k, 6 * $k), [Drawing.PointF]::new(20 * $k, 2.4 * $k), [Drawing.PointF]::new(20.9 * $k, 6 * $k)))
  $m = [IO.MemoryStream]::new(); $b.Save($m, [Drawing.Imaging.ImageFormat]::Png); , @($s, $m.ToArray())
}
$o = [IO.MemoryStream]::new(); $w = [IO.BinaryWriter]::new($o); $w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$pngs.Count); $at = 6 + 16 * $pngs.Count
foreach ($p in $pngs) { $n = [byte]($p[0] % 256); $w.Write($n); $w.Write($n); $w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]$p[1].Length); $w.Write([uint32]$at); $at += $p[1].Length }
foreach ($p in $pngs) { $w.Write([byte[]]$p[1]) }
[IO.File]::WriteAllBytes("$PSScriptRoot\win\app.ico", $o.ToArray())
