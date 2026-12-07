-- Migration v77: Lưu thông báo quản trị khi thành viên rời / bị xóa khỏi nhóm Telegram
-- để Web Admin hiển thị trực tiếp và tự động tắt toàn bộ cảnh báo trong nhóm.

CREATE TABLE IF NOT EXISTS admin_member_events (
    id SERIAL PRIMARY KEY,
    event_type VARCHAR(40) NOT NULL DEFAULT 'MEMBER_LEFT_GROUP',
    telegram_group_id VARCHAR(64) NOT NULL,
    group_name TEXT,
    telegram_id VARCHAR(64) NOT NULL,
    employee_id UUID,
    full_name TEXT,
    username TEXT,
    role TEXT,
    cleared_warnings_count INT NOT NULL DEFAULT 0,
    cleared_schedules_count INT NOT NULL DEFAULT 0,
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    message TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_member_events_created ON admin_member_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_member_events_group ON admin_member_events (telegram_group_id);
CREATE INDEX IF NOT EXISTS idx_admin_member_events_unread ON admin_member_events (is_read) WHERE is_read = FALSE;
