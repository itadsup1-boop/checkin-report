import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pool from './index.js';

async function run() {
    const sql = await fs.readFile(fileURLToPath(new URL('./migrations/v71_branch_report_import_source.sql', import.meta.url)), 'utf8');
    await pool.query(sql);
    console.log('Migration v71 added source column to branch_daily_reports successfully.');
}

run()
    .catch(error => {
        console.error('Migration v71 failed:', error);
        process.exitCode = 1;
    })
    .finally(async () => pool.end());
