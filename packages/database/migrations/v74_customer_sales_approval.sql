-- Migration v74: Xét duyệt hồ sơ khách hàng & đồng bộ bảng Doanh số theo từng cơ sở

ALTER TABLE public.telegram_groups
    ADD COLUMN IF NOT EXISTS sales_sheet_id TEXT;

ALTER TABLE public.customer_records
    ADD COLUMN IF NOT EXISTS invoice_code TEXT,
    ADD COLUMN IF NOT EXISTS tour_type VARCHAR(20) DEFAULT 'KM',
    ADD COLUMN IF NOT EXISTS doctor_name TEXT,
    ADD COLUMN IF NOT EXISTS nurse_ktv TEXT,
    ADD COLUMN IF NOT EXISTS tele_name TEXT,
    ADD COLUMN IF NOT EXISTS course_detail TEXT,
    ADD COLUMN IF NOT EXISTS payment_breakdown JSONB DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS revenue_splits JSONB DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS sales_note TEXT,
    ADD COLUMN IF NOT EXISTS approval_status VARCHAR(20) DEFAULT 'PENDING',
    ADD COLUMN IF NOT EXISTS approved_by_telegram_id TEXT,
    ADD COLUMN IF NOT EXISTS approved_by_name TEXT,
    ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
    ADD COLUMN IF NOT EXISTS sales_sheet_synced_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS sales_sheet_row_number INTEGER;

CREATE INDEX IF NOT EXISTS idx_customer_records_approval_status
    ON public.customer_records (group_id, approval_status, record_date);
