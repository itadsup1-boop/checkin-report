import test from 'node:test';
import { registerSalesRealtimeSyncCron } from '../interfaces/cron/register-sales-realtime-sync-cron.js';
import moment from 'moment';
import { createSummarizeDailyCustomers, debtDeadline } from '../application/summarize-daily-customers.js';

test('Công nợ phân hạn theo ngày Việt Nam, tách phiếu chờ duyệt và giới hạn nhóm', async () => {
    assert.equal(debtDeadline('23/12','2026-12-09'), '2026-12-23');
    assert.equal(debtDeadline('1/1','2026-12-09'), '2027-01-01');
    assert.equal(debtDeadline('31/02/2026','2026-01-01'), '');
    assert.equal(debtDeadline('chưa rõ','2026-12-01'), '');
    const group = { is_active: true, bot_role: 'customer', telegram_group_id: '-1',
        sync_routing: { approval_group_id: '-1', reception_group_id: '-2' } };
    const repository = {
        findGroup: async id => ({ ...group, telegram_group_id: id }),
        findOutstandingDebts: async (ids, from, through) => {
            assert.deepEqual(ids, ['-1','-2']);
            assert.equal(from, '2026-12-01');
            assert.equal(through, '2026-12-14');
            return ['13/12','14/12','15/12','', '13/12'].map((due,i) => ({
                customer_name: 'A & B', phone_tail: '12345', debt_amount: 1000, record_date_str: '2026-12-01',
                consultant: 'TV ' + i, debt_due_date: due, approval_status: i === 4 ? 'PENDING' : 'APPROVED'
            }));
        }
    };
    const { debtList } = createSummarizeDailyCustomers({ repository, moment: (...args) =>
        args.length ? moment(...args) : moment.utc('2026-12-13T17:05:00Z') });
    assert.equal(await debtList('-2'), null);
    const report = await debtList('-1');
    assert.match(report.text, /4 phiếu · <b>4\.000đ/);
    assert.match(report.text, /A &amp; B/);
    assert.doesNotMatch(report.text, /TV 4/);
    for (const [i, state] of ['late','today','future','unknown','pending'].entries()) {
        const { text } = await debtList('-1','now',state);
        assert.match(text, new RegExp('TV ' + i));
        assert.match(text, /1 phiếu/);
    }
});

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
import { dailyRows, staffPlan } from '../infrastructure/google-sheet/live-sales-report.js';
import { parseRevenueSplits, buildApprovalCardHtml } from '../domain/sales-rules.js';

test('Phiếu VAT giữ nguyên tên khách và cả hai phần chia khi dựng tin và cộng theo ngày', () => {
    const r = { day: 14, record_date: '2026-12-14', sales_sheet_row_number: 97, customer_name: 'Khách A',
        consultant: 'Người nhập', paid_amount: 15000000, bill_amount: 15000000,
        payment_breakdown: { vat_amount: 1500000 }, revenue_splits: JSON.stringify([
            { name: 'Huệ', amount: 6750000 }, { name: 'Nguyên', amount: 6750000 }
        ]) };
    const card = buildApprovalCardHtml(r, { escapeHtml: s => String(s || '') });
    assert.match(card, /Khách A/);
    assert.match(card, /Huệ: 6,75tr/);
    assert.match(card, /Nguyên: 6,75tr/);
    assert.doesNotMatch(card, /Người nhập: 13,5tr/);
    const plan = staffPlan(['Người nhập', 'Huệ TVV', 'Nguyên', 'Thảo Nguyên'], [r], 31);
    assert.deepEqual([...plan.byRow.get(97)], [[1,6750000],[2,6750000]]);
    assert.equal(plan.difference, 0);
    const named = staffPlan(['Nguyên', 'Thảo Nguyên'], [{ ...r, revenue_splits: [
        { name: 'Nguyên', amount: 6750000 }, { name: 'Thảo Nguyên', amount: 6750000 }
    ] }], 31);
    assert.equal(named.byRow.get(97).size, 2);
    const old = buildApprovalCardHtml({ ...r, revenue_splits: [] }, { escapeHtml: s => String(s || '') });
    assert.match(old, /Người nhập: 13,5tr/);
});

test('Giữ doanh số từng dịch vụ và cộng đủ phần của từng người, không cộng cho người nhập', () => {
    const revenue_splits = parseRevenueSplits([
        { name: 'A', service: 'DV1', amount: 30 },
        { name: 'A', service: 'DV2', amount: 20 },
        { name: 'B', service: 'DV1', amount: 40 },
        { name: 'A', service: 'DV1', amount: 10 }
    ]);
    assert.equal(revenue_splits.length, 3);
    const data = staffPlan(['C'], [{ revenue_splits, consultant: 'C', paid_amount: 100, day: 1, sales_sheet_row_number: 5 }], 31);
    assert.deepEqual(data.names, ['C', 'A', 'B']);
    assert.deepEqual([...data.byRow.get(5)], [[1,60],[2,40]]);
    assert.deepEqual([...data.services.get('dv1').sums], [[1,40],[2,40]]);
    assert.equal(data.services.get('dv2').sums.get(1), 20);
    assert.equal(data.difference, 0);
});

test('Không tự chia phiếu cũ nhiều dịch vụ, không sửa số tiền khác thực thu', () => {
    const input = { day: 2, sales_sheet_row_number: 18, paid_amount: 120, service: 'DV1 + DV2', revenue_splits: [{ name: 'A', amount: 100 }] };
    const data = staffPlan([], [input], 31);
    assert.equal(data.services.get('chưa tách dịch vụ').sums.get(0), 100);
    assert.equal(data.difference, -20);
    assert.equal(data.exceptions, 1);
    assert.throws(() => staffPlan([], [input, input], 31), /trùng dòng/);
});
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
