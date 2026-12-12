-- v74: Email self-registration, Super Admin approval status, and per-tab RBAC for admin_accounts

ALTER TABLE admin_accounts
    ADD COLUMN IF NOT EXISTS email VARCHAR(255),
    ADD COLUMN IF NOT EXISTS approval_status VARCHAR(30) NOT NULL DEFAULT 'APPROVED',
    ADD COLUMN IF NOT EXISTS allowed_tabs TEXT[] DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS registration_note TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_accounts_email_lower
    ON admin_accounts (LOWER(email))
    WHERE email IS NOT NULL AND email <> '';
