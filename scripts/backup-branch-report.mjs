/**
 * Backup nhanh toàn bộ dữ liệu Báo Cáo Cơ Sở + Danh mục chức vụ ra file JSON có dấu thời gian.
 * Chạy thủ công: node scripts/backup-branch-report.mjs
 * Tự động giữ 30 bản gần nhất trong thư mục backups/branch-report/ (đã nằm trong .gitignore).
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pool from '../packages/database/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DEFAULT_BACKUP_DIR = path.join(ROOT_DIR, 'backups', 'branch-report');

const TABLES = [
    'branch_report_configs',
    'branch_daily_reports',
    'branch_team_supplements',
    'branch_report_exemptions',
    'branch_employee_kpis',
    'employee_roles'
];

function timestampVN(now = new Date()) {
    const vn = new Date(now.getTime() + 7 * 3600 * 1000);
    const y = vn.getUTCFullYear();
    const m = String(vn.getUTCMonth() + 1).padStart(2, '0');
    const d = String(vn.getUTCDate()).padStart(2, '0');
    const hh = String(vn.getUTCHours()).padStart(2, '0');
    const mm = String(vn.getUTCMinutes()).padStart(2, '0');
    const ss = String(vn.getUTCSeconds()).padStart(2, '0');
    return `${y}${m}${d}-${hh}${mm}${ss}`;
}

export async function runBranchReportBackup({ dbPool = pool, backupDir = DEFAULT_BACKUP_DIR, maxKeep = 30 } = {}) {
    await fs.mkdir(backupDir, { recursive: true });

    const payload = {
        version: 1,
        createdAt: new Date().toISOString(),
        tables: {}
    };

    const counts = {};
    for (const table of TABLES) {
        try {
            const res = await dbPool.query(`SELECT * FROM ${table}`);
            payload.tables[table] = res.rows;
            counts[table] = res.rows.length;
        } catch (err) {
            if (err?.code === '42P01') {
                payload.tables[table] = [];
                counts[table] = 0;
            } else {
                throw err;
            }
        }
    }

    const fileName = `branch-report-${timestampVN()}.json`;
    const filePath = path.join(backupDir, fileName);
    await fs.writeFile(filePath, JSON.stringify(payload, null, 2), 'utf8');

    // Tự động dọn các bản cũ quá maxKeep
    const files = (await fs.readdir(backupDir))
        .filter(f => f.startsWith('branch-report-') && f.endsWith('.json'))
        .sort();
    while (files.length > maxKeep) {
        const oldest = files.shift();
        await fs.unlink(path.join(backupDir, oldest)).catch(() => {});
    }

    return { filePath, fileName, counts };
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
    runBranchReportBackup()
        .then(res => {
            console.log(`[Backup] Đã sao lưu thành công: ${res.filePath}`);
            console.log('[Backup] Số bản ghi:', JSON.stringify(res.counts));
        })
        .catch(err => {
            console.error('[Backup] Lỗi sao lưu:', err);
            process.exitCode = 1;
        })
        .finally(async () => pool.end());
}
