/**
 * Migration v87: Tạo bảng quản lý máy nhánh SIP (`crm_tele_sip_extensions`)
 * và lịch sử cuộc gọi + ghi âm (`crm_call_logs`) cho hệ thống Tổng đài Asterisk + WebRTC.
 */
import crypto from 'node:crypto';
import pool from './index.js';

function randomSipSecret() {
    return crypto.randomBytes(12).toString('base64url');
}

async function run() {
    console.log('[v87] Running CRM Call Logs & SIP Extensions migration...');

    await pool.query(`
        CREATE TABLE IF NOT EXISTS public.crm_tele_sip_extensions (
            id SERIAL PRIMARY KEY,
            extension VARCHAR(16) NOT NULL UNIQUE,
            tele_telegram_id VARCHAR(64),
            tele_name VARCHAR(128) NOT NULL,
            branch_code VARCHAR(16) NOT NULL DEFAULT 'US',
            sip_password VARCHAR(128) NOT NULL,
            enabled BOOLEAN NOT NULL DEFAULT TRUE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS public.crm_call_logs (
            id BIGSERIAL PRIMARY KEY,
            call_uid VARCHAR(128) UNIQUE,
            lead_id UUID REFERENCES public.crm_leads(id) ON DELETE SET NULL,
            lead_code VARCHAR(64),
            branch_code VARCHAR(16) NOT NULL DEFAULT 'US',
            tele_telegram_id VARCHAR(64),
            tele_name VARCHAR(128),
            sip_extension VARCHAR(16),
            customer_phone VARCHAR(32) NOT NULL,
            direction VARCHAR(16) NOT NULL DEFAULT 'OUTBOUND',
            disposition VARCHAR(32) NOT NULL DEFAULT 'INITIATED',
            duration_sec INTEGER NOT NULL DEFAULT 0,
            billsec INTEGER NOT NULL DEFAULT 0,
            recording_url TEXT,
            recording_drive_file_id VARCHAR(128),
            recording_file_name VARCHAR(255),
            started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            ended_at TIMESTAMPTZ,
            raw_payload JSONB,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_crm_call_logs_lead_id ON public.crm_call_logs(lead_id);
        CREATE INDEX IF NOT EXISTS idx_crm_call_logs_phone ON public.crm_call_logs(customer_phone);
        CREATE INDEX IF NOT EXISTS idx_crm_call_logs_started_at ON public.crm_call_logs(started_at DESC);
    `);

    // Seed 5 máy nhánh mặc định cho team Tele hiện tại (chỉ thêm nếu chưa tồn tại)
    const defaultExts = [
        { ext: '101', tg: '8835746063', name: 'Khánh Phương', branch: 'US' },
        { ext: '102', tg: '8497414425', name: 'Hoàng Bá Sơn', branch: 'US' },
        { ext: '103', tg: '6709345733', name: 'Huệ', branch: 'US' },
        { ext: '104', tg: '6183191829', name: 'Trang', branch: 'US' },
        { ext: '105', tg: '7910846804', name: 'Quỳnh Trang', branch: 'US' }
    ];
    for (const item of defaultExts) {
        await pool.query(
            `INSERT INTO public.crm_tele_sip_extensions (extension, tele_telegram_id, tele_name, branch_code, sip_password)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (extension) DO NOTHING`,
            [item.ext, item.tg, item.name, item.branch, randomSipSecret()]
        );
    }

    const res = await pool.query('SELECT extension, tele_telegram_id, tele_name, branch_code, enabled FROM public.crm_tele_sip_extensions ORDER BY extension');
    console.log('[v87] Seeded SIP extensions:', res.rows);
    await pool.end();
}

run().catch(err => {
    console.error('[v87] Migration failed:', err);
    process.exit(1);
});
