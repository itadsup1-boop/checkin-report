/**
 * Migration v85: Hạ tầng tự động hóa khép kín Page -> Chia số Tele -> Lịch hẹn -> Lễ tân -> Doanh số.
 * - Bảng `crm_lead_routing_rules`: cấu hình chia số Round-Robin + SLA theo cơ sở (US / UK).
 * - Bảng `crm_leads`: mã hành trình duy nhất xuyên suốt 8 chặng (`LEAD-YYYYMMDD-XXXX`).
 * - Gắn `bot_role = 'page_intake'` cho nhóm `TEAM PAGE` (-5575470750) nếu chưa có role.
 */
import 'dotenv/config';
import pool from './index.js';

export async function runMigrationV85(db = pool) {
    await db.query(`
        CREATE TABLE IF NOT EXISTS public.crm_lead_routing_rules (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            branch_code VARCHAR(32) NOT NULL UNIQUE,
            branch_name VARCHAR(128) NOT NULL,
            mode VARCHAR(40) NOT NULL DEFAULT 'ROUND_ROBIN_CHECKED_IN',
            sla_remind_minutes INTEGER NOT NULL DEFAULT 10,
            sla_reassign_minutes INTEGER NOT NULL DEFAULT 20,
            page_group_id VARCHAR(64),
            tele_group_id VARCHAR(64),
            appointment_group_id VARCHAR(64),
            reception_group_id VARCHAR(64),
            last_assigned_tele_id VARCHAR(64),
            enabled BOOLEAN NOT NULL DEFAULT true,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS public.crm_leads (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            lead_code VARCHAR(32) NOT NULL UNIQUE,
            branch_code VARCHAR(32) NOT NULL DEFAULT 'US',
            customer_name VARCHAR(200) NOT NULL,
            phone VARCHAR(32) NOT NULL,
            phone_digits VARCHAR(20) NOT NULL,
            source_page VARCHAR(160),
            service_interest TEXT,
            notes TEXT,
            is_returning_customer BOOLEAN NOT NULL DEFAULT false,
            previous_visit_summary TEXT,
            status VARCHAR(32) NOT NULL DEFAULT 'ASSIGNED',
            created_by_tg_id VARCHAR(64),
            created_by_name VARCHAR(160),
            assigned_tele_id VARCHAR(64),
            assigned_tele_name VARCHAR(160),
            assigned_at TIMESTAMPTZ,
            claimed_at TIMESTAMPTZ,
            called_at TIMESTAMPTZ,
            booked_at TIMESTAMPTZ,
            appointment_date DATE,
            appointment_time VARCHAR(16),
            arrived_at TIMESTAMPTZ,
            converted_at TIMESTAMPTZ,
            sla_reminded_at TIMESTAMPTZ,
            reassign_count INTEGER NOT NULL DEFAULT 0,
            tele_message_id BIGINT,
            appointment_id INTEGER,
            customer_record_id UUID,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE INDEX IF NOT EXISTS idx_crm_leads_phone_digits ON public.crm_leads (phone_digits, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_crm_leads_status_assigned ON public.crm_leads (status, assigned_at);
        CREATE INDEX IF NOT EXISTS idx_crm_leads_branch_created ON public.crm_leads (branch_code, created_at DESC);
    `);

    await db.query(`
        INSERT INTO public.crm_lead_routing_rules
            (branch_code, branch_name, mode, sla_remind_minutes, sla_reassign_minutes, page_group_id, tele_group_id, appointment_group_id, reception_group_id, enabled)
        VALUES
            ('US', 'MEDITECH (US)', 'ROUND_ROBIN_CHECKED_IN', 10, 20, '-5575470750', '-5400720656', '-1002148193072', '-4904191229', true),
            ('UK', 'UK', 'ROUND_ROBIN_CHECKED_IN', 10, 20, '-5575470750', '-5400720656', '-4807311025', '-4898240543', true)
        ON CONFLICT (branch_code) DO NOTHING;
    `);

    await db.query(`
        UPDATE public.telegram_groups
        SET bot_role = 'page_intake'
        WHERE telegram_group_id = '-5575470750' AND (bot_role IS NULL OR bot_role = '');
    `);
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
    runMigrationV85(pool)
        .then(() => {
            console.log('✅ Migration v85 (crm_leads & crm_lead_routing_rules) hoàn tất.');
            return pool.end();
        })
        .catch(err => {
            console.error('❌ Migration v85 lỗi:', err);
            process.exit(1);
        });
}
