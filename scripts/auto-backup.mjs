/**
 * Script tự động backup toàn bộ cấu hình & dữ liệu quan trọng từ PostgreSQL
 * ra thư mục backups/YYYY-MM-DD_HH-mm/ (giữ lại tối đa 14 bản gần nhất).
 */

import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import db from '../packages/database/index.js';

const TABLES_TO_BACKUP = [
    'telegram_groups',
    'employees',
    'telesale_form_configs',
    'telesale_daily_reports',
    'telesale_employee_mappings',
    'personal_dm_report_rules',
    'branch_report_configs',
    'branch_daily_reports',
    'tk_schedules',
    'tk_leave_requests',
    'tk_penalties',
    'tk_check_ins',
    'admin_member_events'
];

const MAX_BACKUPS_TO_KEEP = 14;

async function main() {
    const now = new Date(Date.now() + 7 * 3600 * 1000);
    const stamp = now.toISOString().replace(/[:T]/g, '-').slice(0, 16);
    const backupsRoot = path.resolve(process.cwd(), 'backups');
    const targetDir = path.join(backupsRoot, stamp);

    fs.mkdirSync(targetDir, { recursive: true });

    const manifest = {
        createdAt: new Date().toISOString(),
        vnTime: stamp,
        tables: {}
    };

    for (const table of TABLES_TO_BACKUP) {
        try {
            const res = await db.query(`SELECT * FROM ${table}`);
            fs.writeFileSync(
                path.join(targetDir, `${table}.json`),
                JSON.stringify(res.rows, null, 2),
                'utf8'
            );
            manifest.tables[table] = { ok: true, rows: res.rows.length };
        } catch (err) {
            manifest.tables[table] = { ok: false, error: err.message };
        }
    }

    fs.writeFileSync(
        path.join(targetDir, 'manifest.json'),
        JSON.stringify(manifest, null, 2),
        'utf8'
    );

    // Xoay vòng: chỉ giữ lại 14 bản backup mới nhất
    const allDirs = fs.readdirSync(backupsRoot, { withFileTypes: true })
        .filter(d => d.isDirectory())
        .map(d => d.name)
        .sort()
        .reverse();

    for (const oldDir of allDirs.slice(MAX_BACKUPS_TO_KEEP)) {
        fs.rmSync(path.join(backupsRoot, oldDir), { recursive: true, force: true });
    }

    const totalRows = Object.values(manifest.tables).reduce((s, t) => s + (t.rows || 0), 0);
    console.log(`[AUTO-BACKUP] Thành công: ${targetDir} (${Object.keys(manifest.tables).length} bảng, ${totalRows} dòng). Đang lưu ${Math.min(allDirs.length, MAX_BACKUPS_TO_KEEP)} bản.`);
    process.exit(0);
}

main().catch((err) => {
    console.error('[AUTO-BACKUP ERROR]:', err.message || err);
    process.exit(1);
});
