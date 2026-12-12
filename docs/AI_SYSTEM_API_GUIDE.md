# Tài liệu kết nối trợ lý AI với toàn bộ hệ thống

## 1. Phạm vi

Trợ lý AI có thể được kết nối để đọc hoặc thực hiện nghiệp vụ trong các nhóm chức năng:

- KPI và báo cáo nhân sự.
- ADS/Telesale.
- Chấm công, ca làm và phê duyệt đăng ký.
- Lịch khách, tour, bù lịch và nợ ảnh.
- Nghỉ phép, ngày lễ và phạt chấm công.
- Check-in thị trường/bán lẻ.
- Kho, sản phẩm, đơn dịch vụ và tồn kho.
- Quản lý công việc.
- Nhóm Telegram và tài khoản tự động.
- Tài khoản Admin và phân quyền.

Tài liệu này là bản đồ API hiện có và hợp đồng để tạo lớp API dành riêng cho AI.

## 2. Điều quan trọng: tài liệu không tự cấp quyền gọi API

AI chỉ tự gọi được khi hệ thống trợ lý có một trong hai cơ chế:

1. Đăng ký các tool/function theo file `ai_system_tools.json`.
2. Nhập một file OpenAPI vào nền tảng trợ lý.

Ngoài ra, máy chủ chạy trợ lý phải được cấp `API_BASE_URL` và thông tin xác thực. Không đưa mật khẩu PostgreSQL vào prompt của AI.

## 3. Kiến trúc khuyến nghị

```text
Trợ lý AI
   │ HTTPS + API key/service token
   ▼
AI Gateway / API đọc nghiệp vụ
   │
   ├── KPI / ADS / Telesale
   ├── Chấm công / nghỉ phép / lịch
   ├── Kho / bán lẻ / công việc
   ▼
PostgreSQL nội bộ và các service của hệ thống
```

Không cho AI truy cập trực tiếp PostgreSQL port `5432`.

## 4. Các lớp xác thực hiện tại

| Lớp | Cách xác thực | Dùng cho |
|---|---|---|
| Public | Không cần token | Health check và file giao diện |
| Admin API | `Authorization: Bearer <session_token>` | Web Admin; có cả đọc và ghi |
| Telegram Mini App | Telegram `initData` | Nhân viên thao tác trên Mini App |
| AI Gateway | Khuyến nghị `X-API-Key` hoặc service token riêng | Trợ lý AI |

AI không nên dùng tài khoản Admin tổng quyền. Các API Admin hiện có có nhiều thao tác `POST`, `PUT`, `DELETE`.

## 5. Tool tổng quát dành cho AI

Các tool nên đăng ký cho AI được chia thành hai nhóm.

### 5.1. Tool chỉ đọc — được phép gọi tự động

```text
get_system_health
get_staff_list
get_group_list
get_kpi_report
get_ads_daily
get_ads_monthly
get_ads_by_staff
get_ads_by_project
get_ads_by_service
get_ads_report_status
get_attendance
get_leave_requests
get_leave_balances
get_schedules
get_schedule_stats
get_retail_overview
get_retail_monthly_overview
get_retail_employee_history
get_warehouse_products
get_warehouse_services
get_warehouse_inventory
get_warehouse_orders
get_warehouse_ledger
get_task_access_codes
get_telegram_automation_status
```

### 5.2. Tool làm thay đổi dữ liệu — luôn cần hỏi xác nhận

```text
submit_kpi_report
submit_telesale_report
create_or_update_employee
update_employee_kpi
update_attendance
approve_leave_request
reject_leave_request
create_or_update_schedule
cancel_schedule
create_makeup_request
upload_schedule_proof
create_or_update_warehouse_order
approve_warehouse_order
reject_warehouse_order
update_warehouse_product
create_task_access_code
revoke_task_manager
```

AI không được tự gọi nhóm thứ hai chỉ vì người dùng hỏi. Phải trả lời xác nhận trước, ví dụ: “Tôi sẽ sửa bản ghi X thành Y, bạn có xác nhận không?”.

## 6. API hiện có theo chức năng

Ký hiệu:

- `[R]` đọc dữ liệu.
- `[W]` ghi/sửa/xóa dữ liệu.
- `[A]` cần Admin session.
- `[T]` cần xác thực Telegram Mini App.
- `[I]` nội bộ hoặc chỉ kiểm tra hệ thống, không cấp cho AI.

### 6.1. Hệ thống và xác thực

```text
[R] GET  /api/health                         Public health check
[R] GET  /api/admin/session                  [A] Thông tin phiên Admin
[W] POST /api/admin/login                    Đăng nhập Admin
[W] POST /api/admin/logout                   [A] Đăng xuất
[I] GET  /api/test-error                     Không cấp cho AI
[I] GET  /api/status                         Trạng thái bot nội bộ
```

### 6.2. Nhân sự, nhóm và KPI

```text
[R] GET  /api/employees                      [A] Danh sách nhân sự
[W] POST /api/employees                      [A] Tạo nhân sự
[W] PUT  /api/employees/:id/kpi              [A] Cập nhật KPI
[W] PUT  /api/employees/:id/report-status    [A] Cập nhật trạng thái báo cáo
[W] DELETE /api/employees/:id                [A] Xóa nhân sự
[R] GET  /api/groups                         [A] Danh sách nhóm
[W] PUT  /api/groups/:telegram_group_id/approval-settings [A]
[W] PUT  /api/groups/:telegram_group_id/settings          [A]
[W] DELETE /api/groups/:telegram_group_id                 [A]
[R] GET  /api/admin/tk-users                 [A] Người dùng chấm công
[W] PUT  /api/admin/tk-users/:id             [A] Sửa người dùng
[W] PUT  /api/admin/tk-users/:id/group-settings [A]
[W] PUT  /api/admin/tk-users/:id/group-membership [A]
[R] GET  /api/admin/employees/:employeeId/monthly-overview [A]
```

### 6.3. Chấm công và nghỉ phép

```text
[R] GET  /api/admin/checkins                 [A] Danh sách chấm công
[W] POST /api/admin/checkins                 [A] Tạo bản ghi chấm công
[W] PUT  /api/admin/checkins/:id             [A] Sửa chấm công
[R] GET  /api/timekeep/personal-stats        [T] Thống kê cá nhân
[R] GET  /api/timekeep/schedule/data         [T] Lịch làm việc
[W] POST /api/timekeep/schedule/save         [T] Lưu lịch làm việc
[W] POST /api/timekeep/schedule/toggle       [T] Bật/tắt lịch
[W] POST /api/timekeep/leave-request/save    [T] Gửi đơn nghỉ
[W] POST /api/timekeep/checkin/save          [T] Gửi check-in
[R] GET  /api/admin/leave-requests           [A] Danh sách đơn nghỉ
[W] PUT  /api/admin/leave-requests/:id       [A] Duyệt/sửa đơn nghỉ
[R] GET  /api/admin/leave-balances            [A] Số ngày phép
[R] GET  /api/admin/dashboard                 [A] Dashboard chấm công
[R] GET  /api/export/today                    [A] Xuất dữ liệu ngày
```

### 6.4. Lịch khách, tour và bù lịch

```text
[R] GET  /api/schedules                       [T] Danh sách lịch
[R] GET  /api/schedules/search                [T] Tìm lịch
[R] GET  /api/schedules/:id                   [T] Chi tiết lịch
[W] POST /api/schedules/add                   [T] Tạo lịch
[W] PUT  /api/schedules/update                [T] Cập nhật lịch
[W] POST /api/schedules/edit                  [T] Sửa lịch
[W] POST /api/schedules/cancel                [T] Hủy lịch
[R] GET  /api/schedules/incomplete            [T] Lịch còn thiếu
[W] POST /api/schedules/makeup                [T] Tạo yêu cầu bù
[R] GET  /api/schedules/makeup/history        [T] Lịch sử bù
[R] GET  /api/schedules/tour/suggestions      [T] Gợi ý tour
[R] GET  /api/schedules/tour/doctors          [T] Danh sách bác sĩ
[R] GET  /api/schedules/tour/ktvs             [T] Danh sách KTV
[R] GET  /api/schedules/tour/stats            [T] Thống kê tour
[R] GET  /api/schedules/tour/recent           [T] Tour gần đây
[W] POST /api/schedules/tour/submit           [T] Gửi tour
[W] PUT  /api/schedules/tour/:id              [T] Sửa tour
[R] GET  /api/photo-debts                      [T] Danh sách nợ ảnh
[W] POST /api/upload-proof                     [T] Tải ảnh chứng minh
```

### 6.5. KPI và báo cáo

```text
[R] GET  /api/bot/get-report-today            [T] Báo cáo hôm nay
[W] POST /api/bot/submit-report               [T] Nộp báo cáo KPI
[R] GET  /api/telesale/bootstrap              [T] Dữ liệu mở form Telesale
[W] POST /api/telesale/submit                 [T] Nộp báo cáo Telesale
[W] POST /api/telesale/add-project            [T] Thêm dự án
[W] POST /api/telesale/add-service            [T] Thêm dịch vụ
[R] GET  /api/admin/telesale/groups           [A] Nhóm Telesale
[R] GET  /api/admin/telesale/mappings         [A] Mapping Telesale
[R] GET  /api/admin/telesale/config           [A] Cấu hình Telesale
[W] PUT  /api/admin/telesale/mappings         [A] Sửa mapping
[W] PUT  /api/admin/telesale/config            [A] Sửa cấu hình
[W] POST /api/admin/telesale/auto-match       [A] Tự động ghép mapping
[W] POST /api/admin/telesale/send-reminder    [A] Gửi nhắc báo cáo
[W] POST /api/admin/telesale/sync-sheet-headers [A]
```

API chuyên biệt cho AI nên được tạo thêm dưới `/api/ai/*` hoặc `/api/remote/*`, không dùng trực tiếp các API Mini App ở trên.

### 6.6. Bán lẻ/check-in thị trường

```text
[R] GET  /api/retail-checkin/bootstrap       [T]
[R] GET  /api/retail-checkin/history         [T]
[W] POST /api/retail-checkin/*               [T] Gửi check-in
[R] GET  /api/admin/retail/groups            [A]
[R] GET  /api/admin/retail/overview          [A]
[R] GET  /api/admin/retail/monthly-overview  [A]
[R] GET  /api/admin/retail/employees/:employeeId/history [A]
[W] PUT  /api/admin/retail/employees/:employeeId/kpi      [A]
```

### 6.7. Kho và sản phẩm

```text
[R] GET  /api/products/by-barcode/:barcode   [T]
[R] GET  /api/warehouse/products             [T]
[R] GET  /api/warehouse/inventory            [T]
[R] GET  /api/warehouse/next-barcode         [T]
[R] GET  /api/warehouse/stock-overview       [T]
[R] GET  /api/warehouse/check-stock          [T]
[R] GET  /api/warehouse/product-history      [T]
[R] GET  /api/warehouse/config               [T]
[R] GET  /api/warehouse/service-order/bootstrap [T]
[R] GET  /api/warehouse/customers/suggestion [T]
[W] POST /api/warehouse/import               [T]
[W] POST /api/warehouse/export/request       [T]
[W] POST /api/warehouse/service-orders       [T]
[R] GET  /api/warehouse/service-orders/:orderId [T]
[W] POST /api/warehouse/service-orders/:orderId/approve [T]
[W] POST /api/warehouse/service-orders/:orderId/reject  [T]
[R] GET  /api/warehouse/order-edit/list      [T]
[R] GET  /api/warehouse/order-edit/detail    [T]
[W] POST /api/warehouse/order-edit/export    [T]
[W] POST /api/warehouse/order-edit/import    [T]
[R] GET  /api/warehouse/pricing/access       [T]
[R] GET  /api/warehouse/pricing/search       [T]
[R] GET  /api/warehouse/pricing/products     [T]
[R] GET  /api/warehouse/pricing/history      [T]
[R] GET  /api/warehouse/pricing/orders       [T]
[W] POST /api/warehouse/pricing/save         [T]
[W] POST /api/warehouse/pricing/save-batch   [T]
[R] GET  /api/admin/warehouse/products       [A]
[R] GET  /api/admin/warehouse/products/audit [A]
[W] PUT  /api/admin/warehouse/products/:productId [A]
[W] POST /api/admin/warehouse/imports        [A]
[R] GET  /api/admin/warehouse/services       [A]
[W] POST /api/admin/warehouse/services       [A]
[W] PUT  /api/admin/warehouse/services/:serviceId [A]
[R] GET  /api/admin/warehouse/services/:serviceId/products [A]
[W] PUT  /api/admin/warehouse/services/:serviceId/products [A]
[R] GET  /api/admin/warehouse/services/:serviceId/audit [A]
[R] GET  /api/admin/warehouse/groups/:groupId/orders [A]
[R] GET  /api/admin/warehouse/groups/:groupId/ledger [A]
[R] GET  /api/admin/warehouse/groups/:groupId/outbox [A]
[W] POST /api/admin/warehouse/groups/:groupId/orders/:orderId/approve [A]
[W] POST /api/admin/warehouse/groups/:groupId/orders/:orderId/reject [A]
[W] POST /api/admin/warehouse/groups/:groupId/orders/:orderId/reverse [A]
[R] GET  /api/admin/warehouse/groups/:groupId/permissions [A]
[R] GET  /api/admin/warehouse/groups/:groupId/permission-audit [A]
```

### 6.8. Quản lý công việc

```text
[R] GET  /api/admin/task-management/access-codes [A]
[W] POST /api/admin/task-management/access-codes [A]
[W] POST /api/admin/task-management/access-codes/:id/cancel [A]
[W] POST /api/admin/task-management/managers/revoke [A]
[W] POST /api/task-management/extend [T]
[W] POST /api/task-management/comment [T]
```

### 6.9. Ngày lễ và tự động hóa Telegram

```text
[R] GET  /api/admin/company-holidays             [A]
[R] GET  /api/admin/company-holidays/status     [A]
[W] POST /api/admin/company-holidays             [A]
[W] PUT  /api/admin/company-holidays/:id         [A]
[W] POST /api/admin/company-holidays/:id/cancel  [A]
[R] GET  /api/admin/telegram-automation/config   [A]
[R] GET  /api/admin/telegram-automation/accounts [A]
[W] POST /api/admin/telegram-automation/accounts/connect [A]
[R] GET  /api/admin/telegram-automation/accounts/:id/groups [A]
[W] POST /api/admin/telegram-automation/accounts/:id/code [A]
[W] POST /api/admin/telegram-automation/accounts/:id/password [A]
[W] POST /api/admin/telegram-automation/accounts/:id/sync [A]
[R] GET  /api/admin/telegram-automation/operations/:id [A]
[W] POST /api/admin/telegram-automation/operations/preview [A]
[W] POST /api/admin/telegram-automation/operations/:id/confirm [A]
[W] PUT  /api/admin/telegram-automation/destructive-password [A]
```

## 7. Quy tắc để AI hoạt động an toàn

1. Nếu người dùng hỏi số liệu, AI gọi tool đọc trước rồi mới trả lời.
2. Nếu người dùng yêu cầu sửa/xóa/gửi/duyệt, AI phải hỏi xác nhận.
3. Không cho AI nhận SQL tùy ý.
4. Không cho AI tự gọi các route `/api/admin/accounts`, automation destructive hoặc route xóa dữ liệu.
5. Không dùng API Mini App làm API dữ liệu chung vì chúng phụ thuộc Telegram `initData` và quyền người dùng.
6. Trả lỗi thật từ API; không tự bịa dữ liệu khi API lỗi.
7. Mọi kết quả phải ghi nguồn dữ liệu, khoảng thời gian và thời điểm truy vấn.

## 8. API Gateway đề xuất cho AI

Để AI dễ dùng, nên tạo một lớp ổn định với các tool sau:

```text
GET  /api/ai/health
GET  /api/ai/kpi/summary
GET  /api/ai/ads/daily
GET  /api/ai/ads/monthly
GET  /api/ai/attendance/summary
GET  /api/ai/attendance/details
GET  /api/ai/leave/summary
GET  /api/ai/schedules/summary
GET  /api/ai/appointments/summary
GET  /api/ai/retail/summary
GET  /api/ai/warehouse/summary
GET  /api/ai/tasks/summary
POST /api/ai/actions/preview
POST /api/ai/actions/confirm
```

Các route `GET` chỉ trả dữ liệu đã chuẩn hóa cho AI. Hai route `POST` chỉ thực hiện hành động sau khi có mã xác nhận một lần.

## 9. Cấu hình kết nối

Máy chủ trợ lý AI cần có:

```text
AI_API_BASE_URL=https://domain-cua-ban
AI_API_KEY=<chuoi-bi-mat-dai>
```

Không đặt các biến này trong nội dung trò chuyện. API key phải được giữ ở backend/tool executor của trợ lý.

## 10. Trạng thái hiện tại

- Tài liệu ADS riêng: `docs/AI_ADS_API_GUIDE.md`.
- Danh mục tool ADS: `docs/ai_ads_tools.json`.
- Tài liệu toàn hệ thống: file này.
- Danh mục tool toàn hệ thống: `docs/ai_system_tools.json`.
- Các route đọc `/api/ai/*` đã được triển khai trong `apps/api/ai-gateway.js`.
- Các route ghi `/api/ai/actions/*` chưa triển khai và vẫn bị chặn; cần xác nhận hai bước trước khi cho AI thực hiện thay đổi.
