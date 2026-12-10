# Regenerates app.ico (and app-256.png preview) next to this script.
# GRAFCET motif: initial step (double box) -> transition bar -> step + action box,
# white on the app's accent blue (#007ACC). Run: powershell -File make-app-icon.ps1
Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'
$here  = $PSScriptRoot
$sizes = 16, 20, 24, 32, 40, 48, 64, 128, 256

function New-RoundedPath([single]$x, [single]$y, [single]$w, [single]$h, [single]$r) {
    $p = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = 2 * $r
    $p.AddArc($x, $y, $d, $d, 180, 90)
    $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
    $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $p.CloseFigure()
    $p
}

function New-IconBitmap([int]$s) {
    $bmp = New-Object System.Drawing.Bitmap $s, $s, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'
    $g.PixelOffsetMode = 'HighQuality'
    $g.Clear([System.Drawing.Color]::Transparent)

    # Background: rounded square, accent-blue gradient.
    $pad = [Math]::Max(0.5, $s * 0.03)
    $bgPath = New-RoundedPath $pad $pad ($s - 2 * $pad) ($s - 2 * $pad) ($s * 0.2)
    $rect = New-Object System.Drawing.RectangleF 0, 0, $s, $s
    $bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush $rect,
        ([System.Drawing.Color]::FromArgb(255, 0x1A, 0x8F, 0xE0)),
        ([System.Drawing.Color]::FromArgb(255, 0x00, 0x5A, 0x9E)), 90.0
    $g.FillPath($bg, $bgPath)

    $white = [System.Drawing.Color]::White
    $fill = New-Object System.Drawing.SolidBrush $white
    $small = $s -lt 32

    if ($small) {
        # Pixel-snapped glyph, no anti-aliasing: two 1px boxes + a short bar.
        $g.SmoothingMode = 'None'
        $u  = [Math]::Max(1, [int][Math]::Floor($s / 16))   # 1 at 16/20/24
        $b  = [int][Math]::Round($s * 0.3125)               # box side, kept odd (5 @16, 7 @24)
        if ($b % 2 -eq 0) { $b-- }
        $x0 = [int][Math]::Floor(($s - $b) / 2)
        $y1 = [int][Math]::Round($s * 0.09)
        $y2 = $s - $y1 - $b
        $cx = $x0 + ($b - $u) / 2
        foreach ($yy in $y1, $y2) {
            $g.FillRectangle($fill, $x0, $yy, $b, $u)
            $g.FillRectangle($fill, $x0, $yy + $b - $u, $b, $u)
            $g.FillRectangle($fill, $x0, $yy, $u, $b)
            $g.FillRectangle($fill, $x0 + $b - $u, $yy, $u, $b)
        }
        $g.FillRectangle($fill, $cx, $y1 + $b, $u, $y2 - $y1 - $b)
        $tw = [Math]::Max(3, $b - 2)
        $ty = [int][Math]::Floor(($y1 + $b + $y2) / 2) - $u
        $g.FillRectangle($fill, $cx - ($tw - $u) / 2, $ty, $tw, 2 * $u)
        $g.Dispose(); $bg.Dispose(); $fill.Dispose(); $bgPath.Dispose()
        return $bmp
    }

    $sw = [single]($s * 0.045)                              # stroke width
    $pen = New-Object System.Drawing.Pen $white, $sw
    $pen.LineJoin = 'Miter'

    # Step column centre, shifted left to leave room for the action box.
    $cx = $s * 0.36
    $b  = $s * 0.26                                         # step box side
    $top1 = $s * 0.13
    $top2 = $s - $s * 0.13 - $b

    # Initial step (double box).
    $g.DrawRectangle($pen, [single]($cx - $b / 2), [single]$top1, [single]$b, [single]$b)
    $in = $b * 0.2
    $g.DrawRectangle($pen, [single]($cx - $b / 2 + $in), [single]($top1 + $in), [single]($b - 2 * $in), [single]($b - 2 * $in))

    # Link + transition bar.
    $g.DrawLine($pen, [single]$cx, [single]($top1 + $b), [single]$cx, [single]$top2)
    $ty = ($top1 + $b + $top2) / 2
    $tw = $b * 0.9
    $th = $s * 0.06
    $g.FillRectangle($fill, [single]($cx - $tw / 2), [single]($ty - $th / 2), [single]$tw, [single]$th)

    # Second step.
    $g.DrawRectangle($pen, [single]($cx - $b / 2), [single]$top2, [single]$b, [single]$b)

    # Action box to the right of the second step.
    $ax = $cx + $b / 2 + $s * 0.08
    $aw = $s - $s * 0.12 - $ax
    $ah = $b * 0.72
    $ay = $top2 + ($b - $ah) / 2
    $g.DrawLine($pen, [single]($cx + $b / 2), [single]($top2 + $b / 2), [single]$ax, [single]($top2 + $b / 2))
    $g.FillRectangle($fill, [single]$ax, [single]$ay, [single]$aw, [single]$ah)

    $g.Dispose(); $bg.Dispose(); $pen.Dispose(); $fill.Dispose(); $bgPath.Dispose()
    $bmp
}

# 32-bit DIB entry (BITMAPINFOHEADER + bottom-up BGRA + empty AND mask): what GDI+
# and old loaders read reliably. Only the 256 px entry is stored as PNG.
function Get-DibBytes([System.Drawing.Bitmap]$bmp) {
    $s = $bmp.Width
    $ms = New-Object System.IO.MemoryStream
    $w = New-Object System.IO.BinaryWriter $ms
    $w.Write([uint32]40); $w.Write([int32]$s); $w.Write([int32](2 * $s))
    $w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]0)
    $w.Write([uint32]0); $w.Write([int32]0); $w.Write([int32]0); $w.Write([uint32]0); $w.Write([uint32]0)
    for ($y = $s - 1; $y -ge 0; $y--) {
        for ($x = 0; $x -lt $s; $x++) {
            $c = $bmp.GetPixel($x, $y)
            $w.Write([byte]$c.B); $w.Write([byte]$c.G); $w.Write([byte]$c.R); $w.Write([byte]$c.A)
        }
    }
    $maskRow = [int]([Math]::Ceiling($s / 32.0) * 4)
    $w.Write((New-Object byte[] ($maskRow * $s)))
    $w.Flush()
    $ms.ToArray()
}

$pngs = foreach ($s in $sizes) {
    $bmp = New-IconBitmap $s
    if ($s -ge 256) {
        $ms = New-Object System.IO.MemoryStream
        $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        $bmp.Save((Join-Path $here 'app-256.png'), [System.Drawing.Imaging.ImageFormat]::Png)
        $data = $ms.ToArray()
    } else {
        $data = Get-DibBytes $bmp
    }
    $bmp.Dispose()
    , @($s, $data)
}

$out = New-Object System.IO.MemoryStream
$w = New-Object System.IO.BinaryWriter $out
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$pngs.Count)
$offset = 6 + 16 * $pngs.Count
foreach ($e in $pngs) {
    $s = $e[0]; $data = $e[1]
    $dim = if ($s -ge 256) { 0 } else { $s }
    $w.Write([byte]$dim); $w.Write([byte]$dim); $w.Write([byte]0); $w.Write([byte]0)
    $w.Write([uint16]1); $w.Write([uint16]32)
    $w.Write([uint32]$data.Length); $w.Write([uint32]$offset)
    $offset += $data.Length
}
foreach ($e in $pngs) { $w.Write([byte[]]$e[1]) }
$w.Flush()
[System.IO.File]::WriteAllBytes((Join-Path $here 'app.ico'), $out.ToArray())
Write-Host "Wrote $(Join-Path $here 'app.ico') ($($pngs.Count) sizes)"
