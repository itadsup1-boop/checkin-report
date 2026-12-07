# Tài Liệu Logic Hệ Thống Báo Cáo & Trợ Lí Cá Nhân (ADSUP)

Cập nhật: `2026-12-07`

## 1. Báo Cáo Telesale (`00. BC TELESALE` — `-5400720656`)

### 1.1 Menu `/start` & Form Cá Nhân
- Menu `/start` trong nhóm gồm 2 nút: **`📝 Điền Báo Cáo`** và **`📊 Thống Kê BC Tổng`**.
- Form báo cáo cá nhân (`apps/bot/public/telesale.html`) gồm **7 chỉ số bắt buộc**:
  1. `so_nhan` — Số mới nhận
  2. `toi_moi` — Tới mới
  3. `toi_cu` — Tới cũ
  4. `lich_hen_hom_nay` — Lịch hẹn hôm nay
  5. `lich_ngay_mai` — Lịch hẹn ngày mai
  6. `tong_bong_hnay` — Tổng lịch bong hôm nay
  7. `tong_ds_hnay` — Tổng DS hôm nay
- Khu vực **BC cộng dồn tháng** tự động tính toán (`safe-formula-engine.js`, hỗ trợ công thức nhiều biến `{toi_moi} + {toi_cu}`).
- **Định danh theo nick Telegram**: Tự động gắn cố định `telegram_id` của nick nộp báo cáo vào nhân sự tương ứng (`submit-telesale-report.js`).
- **Không còn khung `<code>Nhân sự: ...</code>`** trong tin nhắn nhắc nộp / `/start` / `/telesale`.

### 1.2 Quy tắc trả báo cáo khi nộp & báo cáo tổng toàn team
- **Mỗi khi nhân viên nộp báo cáo**: Hệ thống tự động gửi **1 ảnh PNG cá nhân** gồm 2 cột **`Hôm nay`** + **`Cộng dồn tháng`** (đủ 7 chỉ số + 3 tỉ lệ `TL Mới`, `TL Cũ`, `TL Tổng`, không có cảnh báo/thưởng rườm rà).
- **Báo cáo tổng toàn team (1 ảnh PNG 2 bảng: `1. TOÀN TEAM HÔM NAY` & `2. TOÀN TEAM CẢ THÁNG`)**:
  - Chỉ hiển thị đủ 3 tỉ lệ **`TL Mới`**, **`TL Cũ`**, **`TL Tổng`** + cột **`Tổng tới`**; không kèm bảng cá nhân; không kèm cảnh báo/thưởng.
  - Chỉ gửi trong **2 trường hợp**:
    1. Bấm chủ động nút **`📊 Thống Kê BC Tổng`** (hoặc `/tongket_tele`).
    2. Cron tự động **mỗi 3 ngày** (`summary_interval_days = 3` — ngày 3, 6, 9, 12, 15, 18, 21, 24, 27, 30 lúc `18:10`).

### 1.3 Đồng bộ thời gian thực từ Google Sheet CRM
- File nguồn: `1kb3wyvfLGyU7AScGAvMRiSMZq8pvWVSkPNJJhdj9VHs` (`88.DATA TỔNG_ NGUYỄN KHAN_2026G`), cấp quyền Editor cho `bot-ghi-sheet@hybrid-flame-499905-r2.iam.gserviceaccount.com`.
- **Tab tháng (`BC Tele T{M}/{YY}`, vd `BC Tele T12/26`)**: Module `telesale-monthly-sheet-reader.js` tự động đọc **Số nhận, Tới mới, Tới cũ, Tổng tới thực tế** theo thời gian thực (cache 20s) và ghép cùng **Doanh số tháng, Lịch hẹn, Bong** từ PostgreSQL (`name_aliases`: `Sơn` → `Hoàng Bá Sơn`, `khánh phương` → `Trịnh Khánh Phương`, `Quỳnh Trang` → `Quỳnh`, `Trang` → `trang`, `Huệ` → `Huệ`), tự loại bỏ dòng test rác (`.`, `test`).

---

## 2. Thông Báo Chia Số → Nhóm `TEAM PAGE` (`-5575470750`)
- Đọc trực tiếp dòng hôm nay (`=TODAY()`) của tab **`Thông báo chia số`** (`gid=20261203`) qua `telesale-lead-share-reader.js`.
- Gửi tự động đúng **1 lần/ngày lúc `07:00` sáng** vào nhóm `TEAM PAGE` (`-5575470750`) với khóa chống trùng `lead_share:{groupId}:{dateStr}`.

---

## 3. Trợ Lí Cá Nhân — Báo Cáo & Thông Báo Tự Động Theo Cá Nhân & Nhóm (`/bao-cao-dm`)
- Tên hiển thị bot trên Telegram: **`Trợ Lí Cá Nhân`** (đã gỡ nút Menu Button `📝 Điền Báo Cáo` cho các nick DM).
- Bảng DB: `personal_dm_report_rules` (migration `v78_personal_dm_report_rules.sql`).
- Giao diện Web Admin (`8. Báo cáo & Thông báo tự động` — `PersonalDmReportsManagement.jsx`):
  - Quản lý theo **Nơi nhận** (`👤 Cá nhân` từ 43 nick Telegram hệ thống hoặc `👥 Nhóm Telegram`, tự động giữ nguyên tên nhóm và hiển thị thẻ các nhóm nguồn đã tích chọn).
  - Hỗ trợ 5 loại báo cáo:
    1. `telesale_team` — Báo cáo Toàn Team Telesale (PNG 2 bảng, đồng bộ `BC Tele T12/26`)
    2. `lead_share` — Thông báo chia số (`Thông báo chia số`, `gid=20261203`)
    3. `sheet_sync` — Đồng bộ từ bất kỳ **Link Google Sheet / Excel** nào (chia số, chia ca, lịch trực... — chế độ `Đọc dòng ngày hôm nay` hoặc `Đọc toàn bộ bảng`)
    4. `branch_sales` — Báo cáo Doanh số Cơ sở (đọc JSONB `form_values`/`computed_values`)
    5. `attendance` — Báo cáo Chấm công / Đi làm
  - Hỗ trợ **tự động quét lại Google Sheet** theo chu kỳ tự chọn (`1 / 5 / 10 / 15 / 30 phút`) đến giờ chốt (mặc định `08:30`): chỉ gửi tin `🔄 CẬP NHẬT MỚI TỪ GOOGLE SHEET` khi phát hiện thay đổi mã băm nội dung, không spam nếu không đổi.
  - Hỗ trợ chế độ gửi: **`FIXED_TIME`** (đúng giờ) hoặc **`AFTER_ALL_CHECKOUT`** (ngay sau khi 100% nhân sự đi làm hôm nay đã check-out + giờ chốt dự phòng), tần suất `1 / 2 / 3 / 7` ngày, nút **`Gửi thử ngay`** hoạt động trực tiếp không cần lưu trước.
  - **Khối `🚨 CẢNH BÁO VI PHẠM QUY ĐỊNH & CƠ CHẾ`**: tự động quét `tk_penalties` hôm nay, nhân sự đi làm chưa nộp báo cáo, và nhân sự vi phạm cơ chế chia số từ tab `Thông báo chia số`.

---

## 4. Báo Cáo Doanh Số Cơ Sở (`66. BCDS MEDITECH`)
- Đổi tiêu đề sang **`BÁO CÁO DOANH SỐ`**, bỏ chữ `Nhân viên` thừa, thẻ KPI 2 cột gọn gàng (`branch-report-messages.js`, `branch_report.html`).
- Sửa làm tròn số thập phân `0.5` khách và đồng bộ KPI theo bộ lọc loại khách trên Web Admin (`BranchReportManagement.jsx`).

---

## 5. Cơ Chế Backup & Phục Hồi Tự Động Khi Mất Điện
- Script backup DB & cấu hình: `scripts/auto-backup.mjs` và `scripts/auto-backup.ps1` (xuất snapshot JSON toàn bộ các bảng cấu hình, nhân sự, lịch làm việc, nghỉ phép, báo cáo vào `backups/YYYY-MM-DD_HH-mm/`, giữ lại 14 bản gần nhất).
- Tự động chạy định kỳ mỗi **6 tiếng** và **ngay khi Windows khởi động / đăng nhập lại sau mất điện** (Windows Scheduled Task `TelegramReport-AutoBackup` + `pm2 resurrect`).
