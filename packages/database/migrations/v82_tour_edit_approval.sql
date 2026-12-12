-- v82: Bảng lưu yêu cầu Sửa Công Tour chờ Quản lý / Admin phê duyệt
CREATE TABLE IF NOT EXISTS public.tour_edit_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tour_id TEXT NOT NULL,
    group_id VARCHAR(64) NOT NULL,
    requested_by_telegram_id VARCHAR(64),
    requested_by_name VARCHAR(150),
    old_data JSONB NOT NULL DEFAULT '{}'::jsonb,
    new_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    reviewed_by_telegram_id VARCHAR(64),
    reviewed_by_name VARCHAR(150),
    reviewed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tour_edit_requests_status ON public.tour_edit_requests(status, created_at DESC);
