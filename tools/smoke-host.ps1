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
$work = 'C:\pyre-smoke'
New-Item -ItemType Directory -Force $work | Out-Null
$out = Join-Path $work "pyre-$Name.txt"
$log = Join-Path $env:APPDATA 'Pyre\host.log'
$groups = Join-Path $work "pyre-$Name-groups.txt"
Remove-Item $out, $log, $groups -ErrorAction SilentlyContinue
foreach ($kv in $Set) { $k, $v = $kv -split '=', 2; Set-Item "env:$k" $v }
try {
  if ($StandardUser) {
    # A brand-new Windows account that is not an administrator: the closest thing to a normal PC.
    $user = 'pyretest'
    $plain = 'Py1!' + [guid]::NewGuid().ToString('N').Substring(0, 10) # net.exe prompts above 14 characters
    & net.exe user $user /delete 2>$null | Out-Null
    & net.exe user $user $plain /add | Out-Host
    & icacls.exe $work /grant 'Everyone:(OI)(CI)F' | Out-Null
    & icacls.exe $App /grant 'Users:(OI)(CI)RX' /T /Q | Out-Null
    $cred = New-Object System.Management.Automation.PSCredential("$env:COMPUTERNAME\$user", (ConvertTo-SecureString $plain -AsPlainText -Force))
    $log = "C:\Users\$user\AppData\Roaming\Pyre\host.log"
    Remove-Item $log -ErrorAction SilentlyContinue
    # -UseNewEnvironment gives the process that account's own variables (APPDATA, TEMP, ...) instead of ours.
    Start-Process cmd.exe -ArgumentList '/c', "whoami /groups > $groups & set >> $groups" -Credential $cred -LoadUserProfile -UseNewEnvironment -WorkingDirectory $work -Wait
    Start-Process "$App\Pyre.exe" -ArgumentList '--smoke-test', $out -Credential $cred -LoadUserProfile -UseNewEnvironment -WorkingDirectory $work | Out-Null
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
if (Test-Path $groups) { Write-Host '--- privilege level of that run'; Get-Content $groups | Select-String 'Mandatory Label|Administrators|^(LOCALAPPDATA|APPDATA|USERPROFILE|TEMP|USERNAME)=' | ForEach-Object { Write-Host $_.Line.Trim() } }
if (Test-Path $log) { Write-Host '--- host.log'; Get-Content $log | ForEach-Object { Write-Host $_ } }
if ($result -notmatch $Expect) { throw "Unexpected result for '$Name': $result" }
