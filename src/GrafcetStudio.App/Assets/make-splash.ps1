# Regenerates splash.png (StartupSplash.cs) next to this script from app-256.png: the logo and the app's name on the
# dark of the title bar. Run: powershell -File make-splash.ps1
Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$w = 460; $h = 200

$bmp = New-Object System.Drawing.Bitmap $w, $h, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$bmp.SetResolution(96, 96)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = 'AntiAlias'
$g.InterpolationMode = 'HighQualityBicubic'
$g.PixelOffsetMode = 'HighQuality'
$g.TextRenderingHint = 'AntiAlias'
$g.Clear([System.Drawing.ColorTranslator]::FromHtml('#1F1F1F'))

$logo = [System.Drawing.Image]::FromFile((Join-Path $here 'app-256.png'))
$g.DrawImage($logo, 44, 52, 96, 96)
$logo.Dispose()

$name = New-Object System.Drawing.Font 'Segoe UI Semibold', 34, ([System.Drawing.FontStyle]::Regular), ([System.Drawing.GraphicsUnit]::Pixel)
$white = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)
$format = New-Object System.Drawing.StringFormat ([System.Drawing.StringFormat]::GenericTypographic)
$format.LineAlignment = 'Center'
$g.DrawString('GrafcetStudio', $name, $white, (New-Object System.Drawing.RectangleF 164, 50, 280, 96), $format)

# Border, and a line in the app's accent blue along the bottom.
$g.SmoothingMode = 'None'
$g.PixelOffsetMode = 'Default'
$g.DrawRectangle((New-Object System.Drawing.Pen ([System.Drawing.ColorTranslator]::FromHtml('#3C3C3C'))), 0, 0, $w - 1, $h - 1)
$g.FillRectangle((New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml('#007ACC'))), 0, $h - 3, $w, 3)
$g.Dispose()
$bmp.Save((Join-Path $here 'splash.png'), [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
