import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pool from './index.js';

async function run() {
    const sql = await fs.readFile(
        fileURLToPath(new URL('./migrations/v77_member_roles_position.sql', import.meta.url)),
        'utf8'
    );
    await pool.query(sql);
    console.log('Migration v77 applied member display_name & position successfully.');
}

run()
    .catch(error => {
        console.error('Migration v77 failed:', error);
        process.exitCode = 1;
    })
    .finally(async () => pool.end());
