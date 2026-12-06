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

## 3. Trợ Lí Cá Nhân — Báo Cáo Tự Động DM Theo Người Nhận (`/bao-cao-dm`)
- Tên hiển thị bot trên Telegram: **`Trợ Lí Cá Nhân`** (đã gỡ nút Menu Button `📝 Điền Báo Cáo` cho các nick DM).
- Bảng DB: `personal_dm_report_rules` (migration `v78_personal_dm_report_rules.sql`).
- Giao diện Web Admin (`8. Báo cáo tự động (DM)` — `PersonalDmReportsManagement.jsx`):
  - Quản lý theo **Người nhận** (cột trái chọn người từ danh sách 43 nick Telegram hệ thống hoặc thêm ID mới; cột phải tích chọn nhiều nhóm không trùng lặp).
  - Hỗ trợ 4 loại báo cáo: `telesale_team` (PNG 2 bảng), `lead_share`, `branch_sales` (đọc JSONB `form_values`/`computed_values`), `attendance`.
  - Hỗ trợ chế độ gửi: **`FIXED_TIME`** (đúng giờ) hoặc **`AFTER_ALL_CHECKOUT`** (ngay sau khi 100% nhân sự đi làm hôm nay đã check-out + giờ chốt dự phòng), tần suất `1 / 2 / 3 / 7` ngày.
  - **Khối `🚨 CẢNH BÁO VI PHẠM QUY ĐỊNH & CƠ CHẾ`**: tự động quét `tk_penalties` hôm nay, nhân sự đi làm chưa nộp báo cáo, và nhân sự vi phạm cơ chế chia số từ tab `Thông báo chia số`.

---

## 4. Báo Cáo Doanh Số Cơ Sở (`66. BCDS MEDITECH`)
- Đổi tiêu đề sang **`BÁO CÁO DOANH SỐ`**, bỏ chữ `Nhân viên` thừa, thẻ KPI 2 cột gọn gàng (`branch-report-messages.js`, `branch_report.html`).
- Sửa làm tròn số thập phân `0.5` khách và đồng bộ KPI theo bộ lọc loại khách trên Web Admin (`BranchReportManagement.jsx`).

---

## 5. Cơ Chế Backup & Phục Hồi Tự Động Khi Mất Điện
- Script backup DB & cấu hình: `scripts/auto-backup.mjs` và `scripts/auto-backup.ps1` (xuất snapshot JSON toàn bộ các bảng cấu hình, nhân sự, lịch làm việc, nghỉ phép, báo cáo vào `backups/YYYY-MM-DD_HH-mm/`, giữ lại 14 bản gần nhất).
- Tự động chạy định kỳ mỗi **6 tiếng** và **ngay khi Windows khởi động / đăng nhập lại sau mất điện** (Windows Scheduled Task `TelegramReport-AutoBackup` + `pm2 resurrect`).
