-- v66: direct_message_logs.employee_id phải là UUID — public.employees.id là UUID
-- (nhân viên mã EMP-<sđt>-xxxx tự đăng ký qua bot), cột BIGINT cũ gây lỗi
-- "invalid input syntax for type bigint" khi /guitin hoặc gửi tin theo tên.
-- Bảng đang rỗng nên ALTER trực tiếp an toàn.
ALTER TABLE ai_management.direct_message_logs
    ALTER COLUMN employee_id TYPE uuid USING NULLIF(employee_id::text, '')::uuid;
