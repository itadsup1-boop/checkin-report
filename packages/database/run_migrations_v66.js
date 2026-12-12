import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pool from './index.js';

async function run() {
    const sql = await fs.readFile(fileURLToPath(new URL('./migrations/v66_task_direct_message_employee_uuid.sql', import.meta.url)), 'utf8');
    await pool.query(sql);
    console.log('Migration v66 changed direct_message_logs.employee_id to uuid.');
}

run().catch(error => { console.error('Migration v66 failed:', error); process.exitCode = 1; }).finally(async () => pool.end());
