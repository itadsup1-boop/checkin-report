import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    buildApprovalCardHtml,
    computeNetRevenueAfterVat,
    parsePaymentBreakdown
} from '../domain/sales-rules.js';
import { dailyRows } from '../infrastructure/google-sheet/live-sales-report.js';
import { createBranchReportRepository } from '../../branch-report/infrastructure/postgres/branch-report-repository.js';

test('Rule 1: VAT được lưu, ghi chú và trừ đúng ra Doanh số sau VAT', () => {
    const pb = parsePaymentBreakdown({ transfer_company: 10800000, vat_amount: 800000, vat_note: 'VAT 8%' }, 10800000);
    assert.equal(pb.vat_amount, 800000);
    assert.equal(pb.vat_note, 'VAT 8%');
    assert.equal(computeNetRevenueAfterVat(10800000, pb), 10000000);

    const rows = dailyRows([{
        id: 'r1',
        day: 14,
        bill_amount: 10800000,
        paid_amount: 10800000,
        debt_amount: 0,
        tour_type: 'KM',
        customer_type: 'NEW',
        payment_breakdown: pb
    }], '2026-12');
    // Col 1 = DS Tổng (Thực thu sau VAT), Col 2 = DS Mới
    assert.equal(rows[13][1], 10000000);
    assert.equal(rows[13][2], 10000000);

    const html = buildApprovalCardHtml({
        record_date: '2026-12-14',
        customer_name: 'Nguyễn A',
        phone: '0987654321',
        service: 'Đính cơ',
        bill_amount: 10800000,
        paid_amount: 10800000,
        debt_amount: 0,
        payment_breakdown: pb,
        consultant: 'Huệ tvv'
    }, { escapeHtml: s => String(s || '') });
    assert.match(html, /Thực thu:<\/b> <b>10tr<\/b>/);
    assert.match(html, /VAT 8%: 800k/);
});

test('Rule 2: Sửa xét duyệt hỗ trợ gửi kèm media_files (FormData) & upload Drive', () => {
    const appSrc = fs.readFileSync('apps/bot/public/customer/form/app.js', 'utf8');
    assert.match(appSrc, /fd\.append\('media_files', f\)/);
    const httpSrc = fs.readFileSync('apps/bot/bootstrap/configure-bot-http.js', 'utf8');
    assert.match(httpSrc, /maybeUploadEditMedia/);
    assert.match(httpSrc, /Bổ sung ảnh\/video mới khi sửa xét duyệt/);
});

test('Rule 3: Xóa xét duyệt (cả Web Admin & Mini App) đều xóa dòng Sheet & chạy refreshLiveSales trừ doanh số', () => {
    const adminSrc = fs.readFileSync('domains/customer/interfaces/admin-api/customer-sales-admin-routes.js', 'utf8');
    assert.match(adminSrc, /salesSheet\?\.clearSyncedRow/);
    assert.match(adminSrc, /refreshLiveSales\(deleted\.sales_sheet_id\)/);

    const httpSrc = fs.readFileSync('apps/bot/bootstrap/configure-bot-http.js', 'utf8');
    assert.match(httpSrc, /botApp\.locals\.refreshLiveSales\(sheetIdToClear\)/);
});

test('Rule 4: 1 khách đi qua 4 nhóm (Lễ tân -> Bàn giao -> Hồ sơ KH -> Xét duyệt) chỉ tính 1 lượt đón trên BCDS', async () => {
    const mockPool = {
        async query(sql) {
            if (sql.includes('FROM public.telegram_groups')) {
                return { rows: [{ id: 'g-rec' }, { id: 'g-hand' }, { id: 'g-prof' }, { id: 'g-app' }] };
            }
            if (sql.includes('record_date < $2::date')) {
                // Giả lập SĐT đuôi 23344 đã từng đến trước đó (khách cũ theo lịch sử SĐT dù NV chọn nhầm NEW)
                return { rows: [{ phone_tail: '23344' }] };
            }
            return {
                rows: [
                    // Cùng 1 khách mới (SĐT 0987654321) xuất hiện trên nhiều nhóm trong ngày -> chỉ tính 1 đầu khách mới
                    { id: '1', customer_name: 'Nguyễn A', phone: '0987654321', customer_type: 'NEW', tour_type: 'KM', workflow_stage: 'RECEPTION', approval_status: 'PENDING', bill_amount: 0, paid_amount: 0, debt_amount: 0, payment_breakdown: {}, consultant: 'Huệ', revenue_splits: [] },
                    { id: '2', customer_name: 'Nguyễn A', phone: '*****54321', customer_type: 'NEW', tour_type: 'KM', workflow_stage: 'HANDOVER', approval_status: 'PENDING', bill_amount: 0, paid_amount: 0, debt_amount: 0, payment_breakdown: {}, consultant: 'Huệ', revenue_splits: [] },
                    { id: '3', customer_name: 'Nguyễn A', phone: '0987654321', customer_type: 'NEW', tour_type: 'KM', workflow_stage: 'HANDOVER', approval_status: 'APPROVED', bill_amount: 10800000, paid_amount: 10800000, debt_amount: 0, payment_breakdown: { vat_amount: 800000 }, consultant: 'Huệ', revenue_splits: [{ name: 'Huệ', amount: 10000000 }] },
                    // Khách có SĐT 0911223344 đã từng đến ngày trước -> dù NV gõ nhầm NEW/KM vẫn tự tính là Khách cũ theo SĐT
                    { id: '4', customer_name: 'Trần B', phone: '0911223344', customer_type: 'NEW', tour_type: 'KM', workflow_stage: 'HANDOVER', approval_status: 'APPROVED', bill_amount: 5000000, paid_amount: 5000000, debt_amount: 0, payment_breakdown: {}, consultant: 'Nguyên', revenue_splits: [{ name: 'Nguyên', amount: 5000000 }] }
                ]
            };
        }
    };
    const repo = createBranchReportRepository({ pool: mockPool });
    const res = await repo.aggregateApprovedSalesForBranch({ telegramGroupId: '-5415333881', reportDate: '2026-12-14' });
    assert.equal(res.totals.tong_khach, 2);
    assert.equal(res.totals.don_moi, 1);
    assert.equal(res.totals.don_cu, 1);
    assert.equal(res.totals.vat_tong, 800000);
    assert.equal(res.totals.ds_sau_vat, 15000000);

    // Kiểm tra dailyRows: 2 phiếu cùng 1 SĐT trong ngày -> chỉ đếm 1 đầu khách, tiền vẫn cộng đủ cả 2 phiếu
    const rows = dailyRows([
        { id: 'a1', day: 14, phone: '0987654321', customer_name: 'Nguyễn A', bill_amount: 5000000, paid_amount: 5000000, debt_amount: 0, tour_type: 'KM', customer_type: 'NEW', is_returning_by_phone: false },
        { id: 'a2', day: 14, phone: '*****54321', customer_name: 'Nguyễn A', bill_amount: 3000000, paid_amount: 3000000, debt_amount: 0, tour_type: 'KM', customer_type: 'NEW', is_returning_by_phone: false },
        { id: 'b1', day: 14, phone: '0911223344', customer_name: 'Trần B', bill_amount: 4000000, paid_amount: 4000000, debt_amount: 0, tour_type: 'KM', customer_type: 'NEW', is_returning_by_phone: true }
    ], '2026-12');
    assert.equal(rows[13][1], 12000000); // Tổng tiền đủ cả 3 phiếu
    assert.equal(rows[13][10], 1);       // Đúng 1 đầu khách mới (Nguyễn A)
    assert.equal(rows[13][11], 1);       // Đúng 1 đầu khách cũ (Trần B theo lịch sử SĐT)
});
