import test from 'node:test';
import { registerSalesRealtimeSyncCron } from '../interfaces/cron/register-sales-realtime-sync-cron.js';

test('refresh every 20 minutes even with no missing sheet rows and skip overlapping runs', async () => {
    let tick;
    let calls = 0;
    const { startup } = registerSalesRealtimeSyncCron({
        cron: { schedule(rule, fn) { assert.equal(rule, '*/20 * * * *'); tick = fn; } },
        salesRepository: { findUnsyncedSalesRecords: async () => [] },
        salesSheet: {},
        refresh: async () => { calls++; }
    });
    clearTimeout(startup);
    await Promise.all([tick(), tick()]);
    assert.equal(calls, 1);
    await tick();
    assert.equal(calls, 2);
});
import assert from 'node:assert/strict';
import { dailyRows } from '../infrastructure/google-sheet/live-sales-report.js';
import { withSalesSyncLock } from '../infrastructure/postgres/sales-sync-lock.js';

test('month rollover clears old days and includes leap day', () => {
    const rec = { id: 'abc', day: 29, paid_amount: '9000', bill_amount: '10000', debt_amount: 1000 };
    const days = dailyRows([rec, rec], '2028-02');
    assert.equal(days[28][1], 9000);
    assert.equal(days[0][3], 0);
    assert.equal(days.length, 29);
    assert.equal(dailyRows([], '2027-02').length, 28);
});

test('sync uses fresh sheet row and ignores deleted and unrelated records', async () => {
    const queries = [];
    const row = { id: 'a', sales_sheet_row_number: 7, sales_sheet_id: 'sheet' };
    const pool = { connect: async () => ({
        query: async sql => { queries.push(sql); return { rows: [row] }; },
        release() {}
    }) };
    const result = await withSalesSyncLock(pool, 'sheet', { id: 'a' }, async current => {
        assert.equal(current.sales_sheet_row_number, 7);
        return { synced: true, rowNumber: 7 };
    });
    assert.ok(result.synced);
    assert.match(queries[1], /advisory_xact_lock/);
    assert.equal(queries.at(-1), 'COMMIT');
    assert.equal((await withSalesSyncLock(pool, 'wrong', row, assert.fail)).synced, false);
    row.workflow_stage = 'DELETED';
    assert.equal((await withSalesSyncLock(pool, 'sheet', row, assert.fail)).synced, false);
    assert.equal(queries.at(-1), 'ROLLBACK');
});
