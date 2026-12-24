#requires -Version 7.0
<#
package.cjs が作った exe を利用者のフォルダへ置き、スタートメニューに載せる。昇格は要らない。
スタートメニューに載ると、Windows の検索や、スタートメニューの一覧を使うランチャーからも起動できる。
out を直に指さないのは、使っている間に作り直せるようにするため。
#>
param(
    [string]$Destination = (Join-Path $env:LOCALAPPDATA 'Programs\mdkit'),
    [string]$Shortcut = (Join-Path ([Environment]::GetFolderPath('Programs')) 'mdkit.lnk')
)
$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'out\mdkit-win32-x64'
if (-not (Test-Path -LiteralPath (Join-Path $source 'mdkit.exe') -PathType Leaf)) { throw 'exe がありません。先に npm run package を実行してください' }
$exe = Join-Path $Destination 'mdkit.exe'
# 置き先を間違えて指したときに、関係のないフォルダを入れ替えない。
if ((Test-Path -LiteralPath $Destination) -and -not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw "mdkit ではないフォルダがあります: $Destination" }

# 全部写してから改名で入れ替える。途中で失敗しても、前の物が残る。
$next = "$Destination.new"; $old = "$Destination.old"
foreach ($path in $next, $old) { if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Recurse -Force } }
New-Item -ItemType Directory -Path (Split-Path -Parent $Destination) -Force | Out-Null
Copy-Item -LiteralPath $source -Destination $next -Recurse
if (Test-Path -LiteralPath $Destination) {
    try { Move-Item -LiteralPath $Destination -Destination $old } catch { Remove-Item -LiteralPath $next -Recurse -Force; throw 'mdkit が開いています。閉じてからやり直してください' }
}
Move-Item -LiteralPath $next -Destination $Destination
if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Recurse -Force }

$link = (New-Object -ComObject WScript.Shell).CreateShortcut($Shortcut)
$link.TargetPath = $exe
$link.WorkingDirectory = $Destination
$link.Description = 'Markdown の表示と編集'
$link.Save()
Write-Output "置きました: $exe"
