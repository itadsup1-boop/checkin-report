# Script tự động phục hồi PM2 (sau mất điện) & backup dữ liệu PostgreSQL
$ErrorActionPreference = 'Continue'
$ProjectDir = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectDir

# 1. Nếu PM2 chưa chạy các dịch vụ (ví dụ vừa có điện khởi động lại máy), tự động khôi phục
try {
    & npx pm2 resurrect | Out-Null
} catch {}

# 2. Chạy backup toàn bộ bảng dữ liệu & cấu hình ra backups/YYYY-MM-DD_HH-mm/
& node scripts/auto-backup.mjs

# 3. Tự động đẩy các commit code đã lưu lên GitHub (không bao giờ tự commit .env hay dữ liệu nhạy cảm)
try {
    $branch = (& git rev-parse --abbrev-ref HEAD).Trim()
    if ($branch) {
        & git push origin $branch | Out-Null
    }
} catch {}
