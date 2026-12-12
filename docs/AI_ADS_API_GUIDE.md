# Tài liệu kết nối trợ lý AI với dữ liệu ADS

## 1. Mục đích

Tài liệu này mô tả cách trợ lý AI lấy và phân tích dữ liệu báo cáo ADS/Telesale.
Trợ lý AI phải lấy số liệu từ API trước khi trả lời; không được tự đoán số liệu.

## 2. Trạng thái triển khai

Hiện tại hệ thống đã có API Web Admin và Mini App, nhưng **chưa có API đọc dữ liệu ADS riêng cho hệ thống AI**.
Các endpoint đọc dành cho AI hiện được triển khai dưới `/api/ai/ads/*`. Các đường dẫn `/api/remote/ads/*` là tên hợp đồng cũ, không dùng khi gọi thật.

Không cấp thông tin PostgreSQL cho AI và không cho AI truy cập trực tiếp cổng `5432`.

## 3. Mô hình kết nối

```text
Trợ lý AI -> HTTPS domain -> API đọc ADS -> PostgreSQL nội bộ
```

API đọc ADS phải dùng domain HTTPS và một API key riêng. API key phải được lưu ở máy chủ gọi API, không ghi trong prompt hoặc gửi cho người dùng cuối.

## 4. Xác thực

Request từ trợ lý AI dùng header:

```http
X-API-Key: <REMOTE_ADS_API_KEY>
```

API key chỉ được phép gọi các phương thức `GET` dưới `/api/remote/ads`.

Không dùng tài khoản Admin để cấp cho AI. API Admin hiện tại có cả thao tác sửa/xóa dữ liệu.

## 5. Các tool AI được phép gọi

### 5.1. Báo cáo trong ngày

```http
GET /api/ai/ads/daily?date=YYYY-MM-DD&staff_id=&project=&service=
```

Dùng cho câu hỏi về báo cáo trong một ngày cụ thể. Mặc định không cộng dữ liệu của ngày khác.

### 5.2. Báo cáo cộng dồn tháng

```http
GET /api/ai/ads/monthly?from=YYYY-MM-DD&to=YYYY-MM-DD&staff_id=&project=&service=
```

Dùng cho báo cáo từ đầu tháng đến ngày chỉ định. Báo cáo cộng dồn lấy bản ghi `report_slot=09h`; riêng các dòng nhập nhầm mốc nhưng có nội dung xác nhận tổng lũy kế `1/10 - 19/10` cũng được tính. Các bản ghi `12h` và `18h` thông thường chỉ dùng cho báo cáo trong ngày, không cộng vào báo cáo tháng.

### 5.3. Phân tích theo nhân sự

```http
GET /api/ai/ads/by-staff?from=YYYY-MM-DD&to=YYYY-MM-DD&staff_id=&report_slot=
```

### 5.4. Phân tích theo dự án

```http
GET /api/ai/ads/by-project?from=YYYY-MM-DD&to=YYYY-MM-DD&project=&report_slot=
```

### 5.5. Phân tích theo dịch vụ

```http
GET /api/ai/ads/by-service?from=YYYY-MM-DD&to=YYYY-MM-DD&service=&report_slot=
```

### 5.6. Trạng thái nộp báo cáo

```http
GET /api/ai/ads/report-status?date=YYYY-MM-DD&report_slot=09h
```

Dùng để biết ai đã nộp, ai chưa nộp và báo cáo đã đủ người hay chưa.

## 6. Quy tắc chọn tool

| Câu hỏi của người dùng | Tool cần gọi |
|---|---|
| Hôm nay chi bao nhiêu? | `/daily` với ngày hôm nay |
| Báo cáo mốc 12h hoặc 18h | `/daily` với `report_slot=12h` hoặc `18h` |
| Tổng từ đầu tháng đến hôm nay | `/monthly` với `from` là ngày 01 |
| So sánh nhân sự | `/by-staff` |
| So sánh dự án | `/by-project` |
| So sánh dịch vụ | `/by-service` |
| Ai chưa nộp báo cáo 09h? | `/report-status` |

## 7. Quy tắc nghiệp vụ bắt buộc

1. Mốc `09h` là báo cáo ADS cộng dồn từ ngày đầu tháng đến ngày hiện tại.
2. Báo cáo 09h chỉ được tổng hợp sau khi đủ nhân sự nộp; nếu chưa đủ thì chốt cưỡng chế lúc `10:01`.
3. Mốc `12h` và `18h` là báo cáo trong ngày, không cộng vào tổng tháng.
4. Không cộng một bản ghi nhiều lần nếu cùng nhân sự, ngày và mốc báo cáo.
5. Khi trả lời phải ghi rõ khoảng thời gian, mốc báo cáo và bộ lọc đã dùng.
6. Nếu API không trả dữ liệu hoặc trả lỗi, phải thông báo chưa thể kết luận; không tự bịa số liệu.
7. Phần trăm phải được tính từ các tổng API trả về, không lấy số phần trăm của từng ngày để cộng lại.

## 8. Mẫu JSON trả về bắt buộc

```json
{
  "success": true,
  "data": {
    "period": {
      "from": "2026-10-01",
      "to": "2026-10-22"
    },
    "report_scope": "month_to_date",
    "report_slots": ["09h"],
    "filters": {
      "staff_id": null,
      "project": null,
      "service": null
    },
    "rows": [
      {
        "staff_id": "123",
        "staff_name": "Nguyen Van A",
        "project": "US",
        "service": "Cang chi",
        "total_spend": 124527742,
        "total_messages": 486,
        "total_sales": 197,
        "total_ds": 285000000,
        "ads_percent": 43.7
      }
    ],
    "team_total": {
      "total_spend": 124527742,
      "total_messages": 486,
      "total_sales": 197,
      "total_ds": 285000000,
      "ads_percent": 43.7
    }
  }
}
```

Đơn vị tiền là VND. Các trường số phải trả về dạng number, không định dạng chuỗi có dấu chấm hoặc ký hiệu `đ`.

## 9. Ví dụ gọi API

```powershell
$headers = @{ 'X-API-Key' = $env:REMOTE_ADS_API_KEY }
$url = 'https://domain-cua-ban/api/ai/ads/monthly?from=2026-10-01&to=2026-10-22'
Invoke-RestMethod -Uri $url -Headers $headers -Method Get
```

Hoặc:

```bash
curl -H "X-API-Key: $REMOTE_ADS_API_KEY" \
  "https://domain-cua-ban/api/ai/ads/by-staff?from=2026-10-01&to=2026-10-22"
```

## 10. Cách AI phân tích

Sau khi nhận JSON, AI phải:

1. Xác nhận đúng khoảng ngày và mốc báo cáo.
2. Đọc `rows` để phân tích từng nhân sự/dự án/dịch vụ.
3. Dùng `team_total` cho tổng toàn đội.
4. So sánh `total_spend`, `total_ds`, `total_messages`, `total_sales` và `ads_percent`.
5. Nêu rõ dữ liệu thiếu, người chưa nộp hoặc mốc chưa đủ nếu `report-status` cho biết chưa hoàn tất.
6. Không kết hợp dữ liệu 12h/18h vào báo cáo tháng 09h.

## 11. Các API hiện có nhưng không dùng cho AI phân tích tổng hợp

```text
GET  /api/health
GET  /api/bot/get-report-today
GET  /api/telesale/bootstrap
POST /api/telesale/submit
POST /api/bot/submit-report
GET  /api/admin/telesale/groups
GET  /api/admin/telesale/mappings
GET  /api/admin/telesale/config
```

Trong đó các API `/api/admin/*` cần phiên Admin; `/api/bot/*` và `/api/telesale/*` của Mini App cần cơ chế xác thực Mini App. Chúng không thay thế cho API đọc ADS dành riêng cho AI.

## 12. Checklist để bật cho AI

- [x] Triển khai các route `/api/ai/ads/*`.
- [ ] Tạo `REMOTE_ADS_API_KEY` dài và ngẫu nhiên.
- [ ] Chỉ cho phép phương thức `GET`.
- [ ] Chỉ trả dữ liệu cần phân tích, không trả mật khẩu, token, SQL hoặc thông tin nhạy cảm.
- [ ] Bật HTTPS trên domain.
- [ ] Giới hạn tốc độ gọi và ghi log request.
- [ ] Đăng ký các tool trong hệ thống trợ lý AI bằng file `ai_ads_tools.json`.
- [ ] Kiểm tra riêng trường hợp báo cáo 09h thiếu người và chốt 10:01.
