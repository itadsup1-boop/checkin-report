-- Migration v77: Lưu tên thật & vị trí/vai trò cho từng nick Telegram khi Quản trị viên phân quyền

ALTER TABLE public.group_sales_member_roles
    ADD COLUMN IF NOT EXISTS display_name TEXT,
    ADD COLUMN IF NOT EXISTS position TEXT DEFAULT 'Nhân viên';

ALTER TABLE public.group_sales_member_roles
    ALTER COLUMN role SET DEFAULT 'PENDING';
