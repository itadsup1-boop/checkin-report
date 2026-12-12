import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pool from './index.js';

async function run() {
    const sql = await fs.readFile(
        fileURLToPath(new URL('./migrations/v79_group_reminder_rules.sql', import.meta.url)),
        'utf8'
    );
    await pool.query(sql);
    console.log('Migration v79 created group_reminder_rules successfully.');
}

run()
    .catch(error => {
        console.error('Migration v79 failed:', error);
        process.exitCode = 1;
    })
    .finally(async () => pool.end());
