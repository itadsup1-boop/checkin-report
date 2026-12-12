/**
 * Khôi phục dữ liệu Báo Cáo Cơ Sở từ file JSON backup (an toàn trong 1 transaction, không đụng bảng tk_*).
 * Cách chạy: node scripts/restore-branch-report.mjs backups/branch-report/branch-report-YYYYMMDD-HHMMSS.json
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import pool from '../packages/database/index.js';

async function main() {
    const targetArg = process.argv[2];
    if (!targetArg) {
        console.error('Thiếu đường dẫn file backup. VD: node scripts/restore-branch-report.mjs backups/branch-report/branch-report-20261205-191000.json');
        process.exit(1);
    }

    const absPath = path.resolve(targetArg);
    const raw = await fs.readFile(absPath, 'utf8');
    const snapshot = JSON.parse(raw);
    const tables = snapshot.tables || {};

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        for (const r of (tables.branch_report_configs || [])) {
            await client.query(
                `INSERT INTO branch_report_configs
                    (telegram_group_id, staff_fields, supplement_fields, positions, features, schema_version, updated_by, updated_at)
                 VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb, $5::jsonb, $6, $7, COALESCE($8::timestamptz, NOW()))
                 ON CONFLICT (telegram_group_id) DO UPDATE SET
                    staff_fields = EXCLUDED.staff_fields,
                    supplement_fields = EXCLUDED.supplement_fields,
                    positions = EXCLUDED.positions,
                    features = EXCLUDED.features,
                    schema_version = EXCLUDED.schema_version,
                    updated_by = EXCLUDED.updated_by,
                    updated_at = EXCLUDED.updated_at`,
                [
                    r.telegram_group_id,
                    JSON.stringify(r.staff_fields || []),
                    JSON.stringify(r.supplement_fields || []),
                    JSON.stringify(r.positions || []),
                    JSON.stringify(r.features || {}),
                    r.schema_version || 1,
                    r.updated_by || 'restore',
                    r.updated_at || null
                ]
            );
        }

        for (const r of (tables.branch_daily_reports || [])) {
            await client.query(
                `INSERT INTO branch_daily_reports
                    (telegram_group_id, employee_id, telegram_id, report_date, staff_name, position,
                     form_values, computed_values, fields_snapshot, schema_version, edit_count, submitted_by, source, updated_at)
                 VALUES ($1, $2, $3, $4::date, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb, $10, $11, $12, $13, COALESCE($14::timestamptz, NOW()))
                 ON CONFLICT (telegram_group_id, telegram_id, report_date) DO UPDATE SET
                    staff_name = EXCLUDED.staff_name,
                    position = EXCLUDED.position,
                    form_values = EXCLUDED.form_values,
                    computed_values = EXCLUDED.computed_values,
                    fields_snapshot = EXCLUDED.fields_snapshot,
                    schema_version = EXCLUDED.schema_version,
                    source = EXCLUDED.source,
                    updated_at = EXCLUDED.updated_at`,
                [
                    r.telegram_group_id,
                    r.employee_id || null,
                    r.telegram_id,
                    String(r.report_date).slice(0, 10),
                    r.staff_name,
                    r.position || '',
                    JSON.stringify(r.form_values || {}),
                    JSON.stringify(r.computed_values || {}),
                    JSON.stringify(r.fields_snapshot || []),
                    r.schema_version || 1,
                    r.edit_count || 0,
                    r.submitted_by || 'restore',
                    r.source || 'MINIAPP',
                    r.updated_at || null
                ]
            );
        }

        for (const r of (tables.branch_team_supplements || [])) {
            await client.query(
                `INSERT INTO branch_team_supplements
                    (telegram_group_id, report_date, supplement_values, fields_snapshot, admin_note, updated_by, updated_at)
                 VALUES ($1, $2::date, $3::jsonb, $4::jsonb, $5, $6, COALESCE($7::timestamptz, NOW()))
                 ON CONFLICT (telegram_group_id, report_date) DO UPDATE SET
                    supplement_values = EXCLUDED.supplement_values,
                    fields_snapshot = EXCLUDED.fields_snapshot,
                    admin_note = EXCLUDED.admin_note,
                    updated_by = EXCLUDED.updated_by,
                    updated_at = EXCLUDED.updated_at`,
                [
                    r.telegram_group_id,
                    String(r.report_date).slice(0, 10),
                    JSON.stringify(r.supplement_values || {}),
                    JSON.stringify(r.fields_snapshot || []),
                    r.admin_note || '',
                    r.updated_by || 'restore',
                    r.updated_at || null
                ]
            );
        }

        for (const r of (tables.branch_employee_kpis || [])) {
            await client.query(
                `INSERT INTO branch_employee_kpis
                    (telegram_group_id, telegram_id, staff_name, month_key, monthly_kpi_target, updated_by, updated_at)
                 VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::timestamptz, NOW()))
                 ON CONFLICT (telegram_group_id, telegram_id, month_key) DO UPDATE SET
                    staff_name = EXCLUDED.staff_name,
                    monthly_kpi_target = EXCLUDED.monthly_kpi_target,
                    updated_by = EXCLUDED.updated_by,
                    updated_at = EXCLUDED.updated_at`,
                [
                    r.telegram_group_id,
                    r.telegram_id,
                    r.staff_name || '',
                    r.month_key,
                    r.monthly_kpi_target || 0,
                    r.updated_by || 'restore',
                    r.updated_at || null
                ]
            );
        }

        await client.query('COMMIT');
        console.log(`[Restore] Khôi phục thành công từ ${absPath}`);
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('[Restore] Lỗi khôi phục (đã rollback an toàn):', err);
        process.exitCode = 1;
    } finally {
        client.release();
        await pool.end();
    }
}

main();
