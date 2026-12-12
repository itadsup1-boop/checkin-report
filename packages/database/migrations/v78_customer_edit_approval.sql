-- Migration v78: Lưu yêu cầu sửa báo cáo xét duyệt chờ Quản trị viên / Kế toán duyệt

ALTER TABLE public.customer_records
    ADD COLUMN IF NOT EXISTS pending_edit_payload JSONB,
    ADD COLUMN IF NOT EXISTS pending_edit_by TEXT,
    ADD COLUMN IF NOT EXISTS pending_edit_at TIMESTAMPTZ;
