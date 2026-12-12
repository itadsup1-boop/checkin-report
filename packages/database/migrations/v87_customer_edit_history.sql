-- Migration v87: Lưu lịch sử chi tiết các thay đổi khi nhân viên tự sửa xét duyệt (auto-approve + audit diff)
CREATE TABLE IF NOT EXISTS public.customer_record_edit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    record_id UUID NOT NULL REFERENCES public.customer_records(id) ON DELETE CASCADE,
    telegram_group_id VARCHAR(64),
    editor_telegram_id VARCHAR(64),
    editor_name VARCHAR(255) NOT NULL,
    changes JSONB NOT NULL DEFAULT '[]'::jsonb,
    before_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    after_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customer_record_edit_logs_record
    ON public.customer_record_edit_logs (record_id, created_at DESC);
