-- v73_group_seen_members.sql
-- Lưu danh sách thành viên Telegram đã xuất hiện (tham gia / nhắn tin) trong từng nhóm
-- để đối chiếu chính xác ai đã đăng ký tài khoản và ai chưa đăng ký báo cho Quản lý.

CREATE TABLE IF NOT EXISTS telegram_group_seen_members (
    telegram_group_id VARCHAR(64) NOT NULL,
    telegram_id VARCHAR(64) NOT NULL,
    username VARCHAR(120) DEFAULT '',
    full_name VARCHAR(255) DEFAULT '',
    first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (telegram_group_id, telegram_id)
);

CREATE INDEX IF NOT EXISTS idx_group_seen_members_group
    ON telegram_group_seen_members (telegram_group_id, last_seen_at DESC);
