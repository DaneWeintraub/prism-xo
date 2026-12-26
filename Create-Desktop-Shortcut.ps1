[CmdletBinding()]
param(
    [string]$SiteUrl = '',
    [string]$ShortcutName = 'Prism XO',
    [string]$DestinationDirectory = [Environment]::GetFolderPath('Desktop'),
    [string]$IconCacheDirectory = (Join-Path $env:LOCALAPPDATA 'PrismXO')
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if (-not $SiteUrl) {
    $SiteUrl = ([Uri](Get-Item -LiteralPath (Join-Path $PSScriptRoot 'index.html')).FullName).AbsoluteUri
} elseif ($SiteUrl -match '[\r\n]' -or $SiteUrl -notmatch '^https://[^/]+') {
    throw 'Use the HTTPS address of your deployment.'
}
$version = [guid]::NewGuid().ToString('N').Substring(0, 8)
$sourceIcon = Join-Path $PSScriptRoot 'icons\shortcut-icon.ico'
if (-not (Test-Path -LiteralPath $sourceIcon)) { throw "Shortcut icon not found: $sourceIcon" }

New-Item -ItemType Directory -Force -Path $IconCacheDirectory | Out-Null
$localIcon = Join-Path $IconCacheDirectory "shortcut-icon-$version.ico"
Copy-Item -LiteralPath $sourceIcon -Destination $localIcon -Force

New-Item -ItemType Directory -Force -Path $DestinationDirectory | Out-Null
$shortcutPath = Join-Path $DestinationDirectory "$ShortcutName-$version.url"
$content = @(
    '[InternetShortcut]'
    "URL=$SiteUrl"
    "IconFile=$localIcon"
    'IconIndex=0'
)
[System.IO.File]::WriteAllLines($shortcutPath, $content, [System.Text.UTF8Encoding]::new($false))

Write-Host "Created $shortcutPath"
Write-Host 'This standard .url shortcut opens in the Windows default browser.'
