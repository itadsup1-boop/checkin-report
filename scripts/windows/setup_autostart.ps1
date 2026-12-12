# ==============================================================
#  scripts\windows\setup_autostart.ps1
#  Dang ky Task Scheduler khoi dong cung Windows cho He Thong KPI
# ==============================================================

$taskName = "KPI-System-Autostart"
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectRoot = (Resolve-Path (Join-Path $scriptDir '..\..')).Path
$startScript = Join-Path $scriptDir 'start.ps1'

Write-Host "Dang cau hinh Task Scheduler: $taskName..." -ForegroundColor Cyan

# 1. Xoa task cu neu co
Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue

# 2. Tao Action (chay powershell ngam -WindowStyle Hidden)
$action = New-ScheduledTaskAction `
    -Execute "PowerShell.exe" `
    -Argument "-WindowStyle Hidden -ExecutionPolicy Bypass -File `"$startScript`"" `
    -WorkingDirectory $projectRoot

# 3. Tao Trigger (Khi dang nhap vao Windows)
$trigger = New-ScheduledTaskTrigger -AtLogOn

# 4. Thiet lap Principal (Quyen cao nhat cua user hien tai)
$principal = New-ScheduledTaskPrincipal `
    -UserId $env:USERNAME `
    -LogonType Interactive `
    -RunLevel Highest

# 5. Cau hinh Settings (chay du dang dung pin, khong tu dong dung)
$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Days 0)

# 6. Dang ky Task
$registered = Register-ScheduledTask `
    -TaskName $taskName `
    -Action $action `
    -Trigger $trigger `
    -Principal $principal `
    -Settings $settings `
    -Description "Tu dong khoi dong He thong KPI Telegram Report khi bat may / dang nhap Windows"

if ($registered) {
    Write-Host "[OK] Da dang ky thanh cong Task: $taskName" -ForegroundColor Green
    Write-Host "  - Trigger: Khi dang nhap Windows (At LogOn)" -ForegroundColor Gray
    Write-Host "  - File chay: $startScript" -ForegroundColor Gray
    Write-Host "  - Che do: Chay ngam (Hidden)" -ForegroundColor Gray
} else {
    Write-Host "[CANH BAO] Khong the dang ky Task." -ForegroundColor Red
}
