[CmdletBinding()]
param([string]$Path)
if (-not $Path) { $Path = Join-Path (Split-Path -Parent $PSScriptRoot) 'remote-api.asp' }

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$source = Get-Content -Raw -LiteralPath $Path
$source = [regex]::Replace($source, '<%@.*?%>', '', [Text.RegularExpressions.RegexOptions]::Singleline)
$source = $source -replace '^\s*<%\s*', '' -replace '\s*%>\s*$', ''
$temporaryFile = Join-Path ([IO.Path]::GetTempPath()) ('prism-xo-asp-' + [guid]::NewGuid().ToString('N') + '.vbs')
try {
    [IO.File]::WriteAllText($temporaryFile, $source, [Text.UTF8Encoding]::new($false))
    $previousErrorPreference = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $output = & "$env:windir\System32\cscript.exe" //NoLogo $temporaryFile 2>&1 | Out-String
    $scriptExitCode = $LASTEXITCODE
    $ErrorActionPreference = $previousErrorPreference
    if ($output -match 'compilation error') { Write-Error $output.Trim(); exit 1 }
    if ($output -match "Variable is undefined: 'Response'") { Write-Output 'Classic ASP VBScript syntax OK.'; exit 0 }
    Write-Output $output.Trim()
    if ($scriptExitCode -ne 0) { exit $scriptExitCode }
}
finally {
    Remove-Item -LiteralPath $temporaryFile -Force -ErrorAction SilentlyContinue
}
