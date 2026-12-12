-- v71_branch_report_import_source.sql
-- Thêm cột source phân biệt nguồn báo cáo: MINIAPP (realtime), IMPORT (nhập Excel quá khứ), ADMIN (sửa/nhập tay).

ALTER TABLE branch_daily_reports
    ADD COLUMN IF NOT EXISTS source VARCHAR(24) NOT NULL DEFAULT 'MINIAPP';

CREATE INDEX IF NOT EXISTS idx_branch_daily_reports_group_source
    ON branch_daily_reports (telegram_group_id, source);
