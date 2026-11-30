# Starts the real Pyre.exe in its self-test mode and checks what it reports. Used by the GitHub build.
#   -StandardUser   run without administrator rights, the way Pyre runs on a normal PC
#   -Set NAME=value environment variables for that run (test switches understood by Pyre.exe)
param(
  [Parameter(Mandatory = $true)][string]$App,
  [string]$Name = 'smoke',
  [string]$Expect = '^ui-ready',
  [switch]$StandardUser,
  [string[]]$Set = @()
)
$ErrorActionPreference = 'Stop'
$out = Join-Path $env:TEMP "pyre-$Name.txt"
$log = Join-Path $env:APPDATA 'Pyre\host.log'
Remove-Item $out, $log -ErrorAction SilentlyContinue
foreach ($kv in $Set) { $k, $v = $kv -split '=', 2; Set-Item "env:$k" $v }
try {
  if ($StandardUser) {
    & runas.exe /trustlevel:0x20000 "cmd /c whoami /groups > $env:TEMP\pyre-$Name-groups.txt" | Out-Null
    & runas.exe /trustlevel:0x20000 "$App\Pyre.exe --smoke-test $out" | Out-Host
  } else {
    Start-Process "$App\Pyre.exe" -ArgumentList '--smoke-test', $out | Out-Null
  }
  foreach ($i in 1..150) { if (Test-Path $out) { break }; Start-Sleep -Seconds 1 }
  Start-Sleep -Seconds 2
} finally {
  foreach ($kv in $Set) { Remove-Item "env:$(($kv -split '=', 2)[0])" -ErrorAction SilentlyContinue }
  Get-Process Pyre -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
}
$result = if (Test-Path $out) { (Get-Content $out -Raw).Trim() } else { 'no result: Pyre.exe did not finish' }
Write-Host "Result ($Name): $result"
$groups = "$env:TEMP\pyre-$Name-groups.txt"
if (Test-Path $groups) { Write-Host '--- privilege level of that run'; Get-Content $groups | Select-String 'Mandatory Label|Administrators' | ForEach-Object { Write-Host $_.Line.Trim() } }
if (Test-Path $log) { Write-Host '--- host.log'; Get-Content $log | ForEach-Object { Write-Host $_ } }
if ($result -notmatch $Expect) { throw "Unexpected result for '$Name': $result" }
