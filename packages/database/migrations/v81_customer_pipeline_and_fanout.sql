-- v81: Bổ sung các trường Phiếu Hồ Sơ Khách Hàng giấy Meditech, trạng thái quy trình Lễ tân -> Tư vấn -> Kho,
-- và cấu hình liên kết đồng bộ đa nhóm (sync_routing JSONB) trên telegram_groups.

ALTER TABLE public.customer_records
    ADD COLUMN IF NOT EXISTS cccd VARCHAR(50),
    ADD COLUMN IF NOT EXISTS dob VARCHAR(30),
    ADD COLUMN IF NOT EXISTS gender VARCHAR(20),
    ADD COLUMN IF NOT EXISTS occupation VARCHAR(150),
    ADD COLUMN IF NOT EXISTS customer_condition TEXT,
    ADD COLUMN IF NOT EXISTS workflow_stage VARCHAR(30) NOT NULL DEFAULT 'HANDOVER',
    ADD COLUMN IF NOT EXISTS warehouse_export_status VARCHAR(30),
    ADD COLUMN IF NOT EXISTS warehouse_exported_by VARCHAR(150),
    ADD COLUMN IF NOT EXISTS warehouse_exported_at TIMESTAMPTZ;

ALTER TABLE public.telegram_groups
    ADD COLUMN IF NOT EXISTS sync_routing JSONB NOT NULL DEFAULT '{}'::jsonb;
