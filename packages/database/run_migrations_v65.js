import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pool from './index.js';

async function run() {
    const sql = await fs.readFile(fileURLToPath(new URL('./migrations/v65_task_daily_at_time.sql', import.meta.url)), 'utf8');
    await pool.query(sql);
    console.log('Migration v65 installed tasks.daily_reminder_time + DAILY_AT_TIME mode.');
}

run().catch(error => { console.error('Migration v65 failed:', error); process.exitCode = 1; }).finally(async () => pool.end());
