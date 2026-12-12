import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
    await pool.query(fs.readFileSync(path.resolve('packages/database/migrations/v82_tour_edit_approval.sql'), 'utf8'));
    console.log('✅ Migration v82 (tour_edit_requests) applied!');
} finally {
    await pool.end();
}
