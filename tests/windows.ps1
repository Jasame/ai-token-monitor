# Installs for real on a throwaway Windows machine, with one invented log. Do not run this on your own computer.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$env:PYTHONIOENCODING = 'utf-8'
function Check($name, $ok) { if (-not $ok) { throw "FAILED: $name" }; "ok  $name" }
function State { Invoke-RestMethod http://127.0.0.1:8765/api/snapshot -NoProxy }
function Ready {
  foreach ($n in 1..60) { try { $s = State; if ($s.phase -in 'live', 'error') { return $s } } catch {}; Start-Sleep 1 }
  throw 'The service does not answer'
}
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$name = 'AI Token Monitor'
$app = Join-Path $env:LOCALAPPDATA $name

$logs = Join-Path $env:USERPROFILE '.claude\projects\p'
New-Item -ItemType Directory -Force $logs | Out-Null
$stamp = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
$line = '{"type":"assistant","timestamp":"' + $stamp + '","requestId":"r","cwd":"d:\\work\\app","message":{"id":"m","model":"claude-opus-5-5","usage":{"input_tokens":10,"cache_read_input_tokens":100,"output_tokens":5}}}' + "`n"
[IO.File]::WriteAllText((Join-Path $logs 'a.jsonl'), $line)

# The batch file picks the interpreter. Its final "press any key" reads from nul.
cmd /c "Install.cmd < nul"
$first = Ready
Check 'first sample is live' ($first.phase -eq 'live')
Check 'the log is counted' ($first.snapshot.total -eq 115)
Check 'the project is named' ($first.snapshot.cube.projects -contains 'D:/work/app')
Check 'the hour is local' (($first.snapshot.series.PSObject.Properties.Name | Select-Object -Last 1) -eq ([datetime]$stamp).ToLocalTime().ToString('yyyy-MM-ddTHH'))
$entry = (Get-ItemProperty $key).$name
Check 'it starts at login' ($entry -like '*server.py*')
"    $entry"
$before = (Invoke-RestMethod http://127.0.0.1:8765/api/glance -NoProxy).pid
Check 'it has no console window' ((Get-Process -Id $before).ProcessName -eq 'pythonw')

Remove-Item (Join-Path $logs 'a.jsonl')
python -B install.py
$second = Ready
$after = (Invoke-RestMethod http://127.0.0.1:8765/api/glance -NoProxy).pid
Check 'the upgrade replaced the process' ($before -ne $after)
Check 'history stays after the log is gone' ($second.snapshot.total -eq 115)

Stop-Process -Id $after -Force
Start-Sleep 1
# What Windows does at the next login.
[void](New-Object -ComObject WScript.Shell).Run($entry, 0)
Check 'the login entry starts the service' ((Ready).phase -eq 'live')
python -B -c "import system; print('    notification shown:', system.notify('Test', 'Text'), system.language())"

python -B install.py --uninstall
Check 'the login entry is gone' ($null -eq (Get-Item $key).GetValue($name))
Check 'the history is kept' (Test-Path (Join-Path $app 'usage-history.sqlite3'))
Start-Sleep 1
try { State | Out-Null; $alive = $true } catch { $alive = $false }
Check 'the service has stopped' (-not $alive)
