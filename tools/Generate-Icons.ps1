[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$projectRoot = Split-Path -Parent $PSScriptRoot
$iconDirectory = Join-Path $projectRoot 'icons'
New-Item -ItemType Directory -Force -Path $iconDirectory | Out-Null

function New-RoundedRectanglePath {
    param([System.Drawing.RectangleF]$Rectangle, [float]$Radius)
    $path = [System.Drawing.Drawing2D.GraphicsPath]::new()
    $diameter = $Radius * 2
    $path.AddArc($Rectangle.X, $Rectangle.Y, $diameter, $diameter, 180, 90)
    $path.AddArc($Rectangle.Right - $diameter, $Rectangle.Y, $diameter, $diameter, 270, 90)
    $path.AddArc($Rectangle.Right - $diameter, $Rectangle.Bottom - $diameter, $diameter, $diameter, 0, 90)
    $path.AddArc($Rectangle.X, $Rectangle.Bottom - $diameter, $diameter, $diameter, 90, 90)
    $path.CloseFigure()
    return $path
}

function New-PrismIconPng {
    param([int]$Size)
    $bitmap = [System.Drawing.Bitmap]::new($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    try {
        $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
        $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $graphics.Clear([System.Drawing.Color]::Transparent)

        $margin = [float]($Size * 0.025)
        $rect = [System.Drawing.RectangleF]::new($margin, $margin, $Size - 2 * $margin, $Size - 2 * $margin)
        $path = New-RoundedRectanglePath -Rectangle $rect -Radius ($Size * 0.19)
        $background = [System.Drawing.Drawing2D.LinearGradientBrush]::new($rect, [System.Drawing.Color]::FromArgb(255, 20, 50, 73), [System.Drawing.Color]::FromArgb(255, 2, 8, 14), 48)
        $graphics.FillPath($background, $path)

        $cubePen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(110, 119, 219, 239), [Math]::Max(1.0, $Size * 0.025))
        $cubePen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
        $points = @(
            [System.Drawing.PointF]::new($Size * .5, $Size * .105),
            [System.Drawing.PointF]::new($Size * .86, $Size * .31),
            [System.Drawing.PointF]::new($Size * .86, $Size * .72),
            [System.Drawing.PointF]::new($Size * .5, $Size * .925),
            [System.Drawing.PointF]::new($Size * .14, $Size * .72),
            [System.Drawing.PointF]::new($Size * .14, $Size * .31)
        )
        $graphics.DrawPolygon($cubePen, $points)
        $innerPen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(58, 117, 207, 230), [Math]::Max(1.0, $Size * .016))
        $graphics.DrawLine($innerPen, $points[0], [System.Drawing.PointF]::new($Size * .5, $Size * .515))
        $graphics.DrawLine($innerPen, $points[1], [System.Drawing.PointF]::new($Size * .5, $Size * .515))
        $graphics.DrawLine($innerPen, $points[5], [System.Drawing.PointF]::new($Size * .5, $Size * .515))
        $graphics.DrawLine($innerPen, [System.Drawing.PointF]::new($Size * .5, $Size * .515), $points[3])

        $xPen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(255, 59, 224, 248), [Math]::Max(2.0, $Size * .087))
        $xPen.StartCap = $xPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
        $graphics.DrawLine($xPen, $Size * .235, $Size * .305, $Size * .44, $Size * .69)
        $graphics.DrawLine($xPen, $Size * .44, $Size * .305, $Size * .235, $Size * .69)

        $oPen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(255, 255, 178, 72), [Math]::Max(2.0, $Size * .075))
        $graphics.DrawEllipse($oPen, $Size * .535, $Size * .365, $Size * .275, $Size * .33)

        $stream = [System.IO.MemoryStream]::new()
        $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
        return $stream.ToArray()
    }
    finally {
        $graphics.Dispose(); $bitmap.Dispose()
        if ($null -ne $path) { $path.Dispose() }
        if ($null -ne $background) { $background.Dispose() }
        if ($null -ne $cubePen) { $cubePen.Dispose() }
        if ($null -ne $innerPen) { $innerPen.Dispose() }
        if ($null -ne $xPen) { $xPen.Dispose() }
        if ($null -ne $oPen) { $oPen.Dispose() }
    }
}

function Write-IcoFile {
    param([string]$Path, [int[]]$Sizes)
    $images = [System.Collections.Generic.List[byte[]]]::new()
    foreach ($size in $Sizes) { $images.Add((New-PrismIconPng -Size $size)) }
    $stream = [System.IO.File]::Open($Path, [System.IO.FileMode]::Create)
    $writer = [System.IO.BinaryWriter]::new($stream)
    try {
        $writer.Write([uint16]0); $writer.Write([uint16]1); $writer.Write([uint16]$Sizes.Count)
        $offset = 6 + 16 * $Sizes.Count
        for ($i = 0; $i -lt $Sizes.Count; $i++) {
            $sizeByte = if ($Sizes[$i] -ge 256) { 0 } else { $Sizes[$i] }
            $writer.Write([byte]$sizeByte); $writer.Write([byte]$sizeByte)
            $writer.Write([byte]0); $writer.Write([byte]0)
            $writer.Write([uint16]1); $writer.Write([uint16]32)
            $writer.Write([uint32]$images[$i].Length); $writer.Write([uint32]$offset)
            $offset += $images[$i].Length
        }
        foreach ($image in $images) { $writer.Write($image) }
    }
    finally { $writer.Dispose(); $stream.Dispose() }
}

foreach ($size in 180, 192, 512) {
    $name = if ($size -eq 180) { 'apple-touch-icon.png' } else { "icon-$size.png" }
    [System.IO.File]::WriteAllBytes((Join-Path $iconDirectory $name), (New-PrismIconPng -Size $size))
}
Write-IcoFile -Path (Join-Path $iconDirectory 'favicon.ico') -Sizes @(16, 32, 48, 256)
Write-IcoFile -Path (Join-Path $iconDirectory 'shortcut-icon.ico') -Sizes @(256)

Get-ChildItem -LiteralPath $iconDirectory -File | Sort-Object Name | Select-Object Name, Length
