import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pool from './index.js';

async function run() {
    const sql = await fs.readFile(fileURLToPath(new URL('./migrations/v73_group_seen_members.sql', import.meta.url)), 'utf8');
    await pool.query(sql);
    console.log('Migration v73 created telegram_group_seen_members successfully.');
}

run()
    .catch(error => {
        console.error('Migration v73 failed:', error);
        process.exitCode = 1;
    })
    .finally(async () => pool.end());
