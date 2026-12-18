#requires -Version 7.0
[CmdletBinding()]
param([string]$Dest = (Join-Path $PSScriptRoot 'out/mdkit-win32-x64.zip'))
$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'out/mdkit-win32-x64'
if (-not (Test-Path -LiteralPath (Join-Path $source 'mdkit.exe'))) { throw '先に npm run package を実行してください' }
if (Test-Path -LiteralPath $Dest) { throw '同じ名前の zip があります。別の -Dest を指定してください' }
Compress-Archive -LiteralPath $source -DestinationPath $Dest
Write-Host "zip を作成しました: $Dest"
