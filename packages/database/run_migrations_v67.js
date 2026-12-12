import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pool from './index.js';

async function run() {
    const sql = await fs.readFile(fileURLToPath(new URL('./migrations/v67_task_paused_status.sql', import.meta.url)), 'utf8');
    await pool.query(sql);
    console.log('Migration v67 added PAUSED status to tasks.');
}

run().catch(error => { console.error('Migration v67 failed:', error); process.exitCode = 1; }).finally(async () => pool.end());
