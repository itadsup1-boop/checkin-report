param([switch]$Install)
$ErrorActionPreference = 'Stop'
$origin = 'https://github.com/itadsup1-boop/checkin-report.git'
$folder = Join-Path $env:USERPROFILE 'KPI-Sync'
$taskName = 'KPI-Receive-Source'

if ($Install -and !(Test-Path -LiteralPath $folder)) {
    git clone --single-branch --branch kpi-sync $origin $folder
    if ($LASTEXITCODE) { throw 'Clone failed. Check GitHub access.' }
}
if (!(Test-Path -LiteralPath (Join-Path $folder '.git'))) { throw 'KPI-Sync checkout missing' }
Set-Location -LiteralPath $folder
if ((git remote get-url origin) -ne $origin) { throw 'Unexpected GitHub repository' }
if ((git branch --show-current) -ne 'kpi-sync') { throw 'Sync paused on another branch or restore point' }
$changes = git status --porcelain
if ($LASTEXITCODE -or $changes) { throw 'Sync paused. Check local changes in KPI-Sync.' }

$env:GIT_TERMINAL_PROMPT = '0'
$env:GCM_INTERACTIVE = 'never'
git pull --ff-only origin kpi-sync
if ($LASTEXITCODE) { throw 'Could not fast-forward KPI-Sync' }

if ($Install) {
    $receiver = Join-Path $env:LOCALAPPDATA 'KPI-Receive-Source.ps1'
    Copy-Item -LiteralPath $PSCommandPath -Destination $receiver -Force
    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -File `"$receiver`""
    $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddHours(1) -RepetitionInterval (New-TimeSpan -Hours 1)
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
    Get-ScheduledTaskInfo -TaskName $taskName | Select-Object NextRunTime
}
