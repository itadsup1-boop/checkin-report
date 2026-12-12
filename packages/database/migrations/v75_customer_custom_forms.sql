-- Migration v75: Bổ sung trường FORM BÁO CÁO XÉT DUYỆT (6/12) + Form báo cáo tuỳ biến theo từng nhóm Telegram

ALTER TABLE public.customer_records
    ADD COLUMN IF NOT EXISTS funnel TEXT,
    ADD COLUMN IF NOT EXISTS commitment TEXT,
    ADD COLUMN IF NOT EXISTS debt_due_date TEXT,
    ADD COLUMN IF NOT EXISTS custom_fields JSONB DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS public.group_report_forms (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id UUID NOT NULL REFERENCES public.telegram_groups(id) ON DELETE CASCADE,
    form_name TEXT NOT NULL DEFAULT 'FORM BÁO CÁO XÉT DUYỆT',
    effective_note TEXT DEFAULT 'áp dụng từ ngày 6/12',
    require_invoice_media BOOLEAN DEFAULT FALSE,
    fields JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_group_report_forms_group_id
    ON public.group_report_forms (group_id, is_active);
