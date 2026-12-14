# Makes app icon assets from the two approved generated marks:
#   app icon  <- mask-hub-hex (09)
#   logo/splash <- mask-hub-cluster (05)
Add-Type -AssemblyName System.Drawing

$root = "C:\Users\prajw\OneDrive - Tribhuvan University\Desktop\Programming\SMAR"
$gen  = Join-Path $root "design\brand\gen\generated-logos-v13"
$out  = Join-Path $root "mobile\assets"

$hex     = Join-Path $gen "09-mask-hub-hex.jpg"
$cluster = Join-Path $gen "05-mask-hub-cluster.jpg"

function Load-Img([string]$p) { [System.Drawing.Image]::FromFile($p) }

function Save-Png($bmp, [string]$p) { $bmp.Save($p, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose() }

# 1) icon.png - hex mark, full bleed 1024
$src = Load-Img $hex
$bmp = New-Object System.Drawing.Bitmap 1024, 1024
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.InterpolationMode = 'HighQualityBicubic'
$g.DrawImage($src, 0, 0, 1024, 1024)
$g.Dispose(); $src.Dispose()
Save-Png $bmp (Join-Path $out "icon.png")

# 2) android adaptive foreground - hex mark at 62% centered on transparent 1024
$src = Load-Img $hex
$bmp = New-Object System.Drawing.Bitmap 1024, 1024
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.InterpolationMode = 'HighQualityBicubic'
$size = 640; $off = (1024 - $size) / 2
$g.DrawImage($src, $off, $off, $size, $size)
$g.Dispose(); $src.Dispose()
Save-Png $bmp (Join-Path $out "android-icon-foreground.png")

# 3) adaptive background - solid vellum
$bmp = New-Object System.Drawing.Bitmap 1024, 1024
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.ColorTranslator]::FromHtml("#f5f5f5"))
$g.Dispose()
Save-Png $bmp (Join-Path $out "android-icon-background.png")

# 4) monochrome layer - alpha mask from hex mark (dark ink -> opaque black)
$src = Load-Img $hex
$small = New-Object System.Drawing.Bitmap 1024, 1024
$g = [System.Drawing.Graphics]::FromImage($small)
$g.InterpolationMode = 'HighQualityBicubic'
$g.DrawImage($src, 0, 0, 1024, 1024)
$g.Dispose(); $src.Dispose()
$mono = New-Object System.Drawing.Bitmap 1024, 1024
for ($y = 0; $y -lt 1024; $y++) {
  for ($x = 0; $x -lt 1024; $x++) {
    $c = $small.GetPixel($x, $y)
    $lum = (0.299 * $c.R + 0.587 * $c.G + 0.114 * $c.B) / 255.0
    $a = [int](255 * (1 - $lum))
    $mono.SetPixel($x, $y, [System.Drawing.Color]::FromArgb($a, 0, 0, 0))
  }
}
$small.Dispose()
Save-Png $mono (Join-Path $out "android-icon-monochrome.png")

# 5) splash icon - cluster mark at 512 on transparent
$src = Load-Img $cluster
$bmp = New-Object System.Drawing.Bitmap 512, 512
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.InterpolationMode = 'HighQualityBicubic'
$g.DrawImage($src, 0, 0, 512, 512)
$g.Dispose(); $src.Dispose()
Save-Png $bmp (Join-Path $out "splash-icon.png")

# 6) favicon - hex at 64
$src = Load-Img $hex
$bmp = New-Object System.Drawing.Bitmap 64, 64
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.InterpolationMode = 'HighQualityBicubic'
$g.DrawImage($src, 0, 0, 64, 64)
$g.Dispose(); $src.Dispose()
Save-Png $bmp (Join-Path $out "favicon.png")

Get-ChildItem $out -File | Select-Object Name, Length | Format-Table -AutoSize
