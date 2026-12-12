import test from 'node:test';
import assert from 'node:assert/strict';
import * as salesRules from '../domain/sales-rules.js';
import { createReviewCustomerSales } from '../application/review-customer-sales.js';
import { fanOutCustomerRecord } from '../application/fanout-customer-record.js';
import { createSummarizeDailyCustomers } from '../application/summarize-daily-customers.js';
import { buildCustomerEditDiff, canStaffEditCustomerRecord, canAdminDeleteCustomerRecord } from '../domain/edit-diff-rules.js';
import { colIndexToLetter } from '../infrastructure/google-sheet/sales-sheet-template.js';

test('tách Spreadsheet ID từ link Google Sheets đầy đủ hoặc ID thô', () => {
    const url = 'https://docs.google.com/spreadsheets/d/10CvvFcbWLQE442XbKavwcIFZARcnGWWgjoyMXhAyB3c/edit?gid=0#gid=0';
    assert.equal(salesRules.extractSpreadsheetId(url), '10CvvFcbWLQE442XbKavwcIFZARcnGWWgjoyMXhAyB3c');
    assert.equal(salesRules.extractSpreadsheetId('abc_123-XYZ'), 'abc_123-XYZ');
    assert.equal(salesRules.extractSpreadsheetId(''), '');
});

test('chuẩn hoá tên nhân sự bỏ dấu và khoảng trắng thừa để khớp cột Sheet', () => {
    assert.equal(salesRules.normalizeStaffName('  Huệ  TVV '), 'hue tvv');
    assert.equal(salesRules.normalizeStaffName('Đỗ Toàn KTV'), 'do toan ktv');
    assert.equal(salesRules.normalizeStaffName('Huệ tvv'), salesRules.normalizeStaffName('HUE TVV'));
});

test('tách hình thức thanh toán và fallback Tiền mặt cho form cũ', () => {
    const split = salesRules.parsePaymentBreakdown({ cash: 2000000, transfer_personal: 8000000 }, 10000000);
    assert.equal(split.cash, 2000000);
    assert.equal(split.transfer_personal, 8000000);

    const legacy = salesRules.parsePaymentBreakdown({}, 5000000);
    assert.equal(legacy.cash, 5000000);
    assert.equal(legacy.transfer_personal, 0);
});

test('chia doanh số cho nhiều người, gộp trùng tên khác hoa thường, và fallback Tư vấn viên', () => {
    const splits = salesRules.parseRevenueSplits([
        { name: 'Huệ tvv', amount: 4000000 },
        { name: 'Hoa KTV', amount: 3000000 },
        { name: 'HUỆ TVV', amount: 1000000 },
        { name: '', amount: 500000 }
    ], 'Nguyên', 8000000);

    assert.deepEqual(splits, [
        { name: 'Huệ tvv', amount: 5000000 },
        { name: 'Hoa KTV', amount: 3000000 }
    ]);

    const fallback = salesRules.parseRevenueSplits([], 'Nguyên', 10000000);
    assert.deepEqual(fallback, [{ name: 'Nguyên', amount: 10000000 }]);
});

test('quy đổi chỉ số cột sang ký tự Excel (A, Z, AA, AR)', () => {
    assert.equal(colIndexToLetter(0), 'A');
    assert.equal(colIndexToLetter(25), 'Z');
    assert.equal(colIndexToLetter(26), 'AA');
    assert.equal(colIndexToLetter(43), 'AR');
});

test('duyệt hồ sơ PENDING thành công sẽ đồng bộ Sheet và đánh dấu rowNumber', async () => {
    const calls = [];
    const review = createReviewCustomerSales({
        salesRepository: {
            async findRecordForApproval() {
                return {
                    id: 'rec-1',
                    approval_status: 'PENDING',
                    sales_sheet_id: 'sheet-meditech',
                    customer_name: 'Thùy Linh',
                    phone: '0901234567',
                    service: 'Đính cơ',
                    bill_amount: 10000000,
                    paid_amount: 10000000,
                    debt_amount: 0,
                    revenue_splits: [{ name: 'Huệ tvv', amount: 6000000 }, { name: 'Hoa KTV', amount: 4000000 }]
                };
            },
            async markApproved(id, meta) {
                calls.push({ op: 'markApproved', id, meta });
                return { id, approval_status: 'APPROVED', approved_by_name: meta.approverName };
            },
            async markSalesSheetSynced(id, rowNumber) {
                calls.push({ op: 'markSalesSheetSynced', id, rowNumber });
            },
            async revertToPending(id) {
                calls.push({ op: 'revertToPending', id });
            }
        },
        salesSheet: {
            async syncApprovedRecord(sheetId, record) {
                calls.push({ op: 'syncApprovedRecord', sheetId, splitsCount: record.revenue_splits.length });
                return { synced: true, rowNumber: 12, sheetTitle: 'DT chi tiết ngày' };
            }
        }
    });

    const res = await review.approveRecord({
        recordId: 'rec-1',
        approverTelegramId: '5491701007',
        approverName: 'Admin A'
    });

    assert.equal(res.ok, true);
    assert.equal(res.syncResult.rowNumber, 12);
    assert.deepEqual(calls.map(c => c.op), ['markApproved', 'syncApprovedRecord', 'markSalesSheetSynced']);
});

test('nếu ghi Google Sheet lỗi thì hoàn về PENDING để Admin bấm duyệt lại', async () => {
    const reverted = [];
    const review = createReviewCustomerSales({
        salesRepository: {
            async findRecordForApproval() {
                return { id: 'rec-2', approval_status: 'PENDING', sales_sheet_id: 'sheet-1' };
            },
            async markApproved(id) { return { id, approval_status: 'APPROVED' }; },
            async revertToPending(id) { reverted.push(id); }
        },
        salesSheet: {
            async syncApprovedRecord() { throw new Error('403 Forbidden'); }
        }
    });

    const res = await review.approveRecord({
        recordId: 'rec-2',
        approverTelegramId: '1',
        approverName: 'Admin'
    });

    assert.equal(res.ok, false);
    assert.equal(res.code, 'SYNC_FAILED');
    assert.deepEqual(reverted, ['rec-2']);
});

test('từ chối hồ sơ không đồng bộ lên Google Sheet', async () => {
    let syncCalled = false;
    const review = createReviewCustomerSales({
        salesRepository: {
            async findRecordForApproval() {
                return { id: 'rec-3', approval_status: 'PENDING', sales_sheet_id: 'sheet-1' };
            },
            async markRejected(id, meta) {
                return { id, approval_status: 'REJECTED', approved_by_name: meta.approverName };
            }
        },
        salesSheet: {
            async syncApprovedRecord() { syncCalled = true; }
        }
    });

    const res = await review.rejectRecord({
        recordId: 'rec-3',
        approverTelegramId: '1',
        approverName: 'Admin'
    });

    assert.equal(res.ok, true);
    assert.equal(syncCalled, false);
});

test('fanOutCustomerRecord gửi thẻ ĐÃ DUYỆT khi salesAutoApprove = true và giữ nút duyệt khi MANUAL', async () => {
    const htmlCalls = [];
    const cardCalls = [];
    const baseRecord = {
        record_date: '2026-12-09',
        customer_name: 'Mạc Văn Lâm',
        phone: '0988252212',
        customer_type: 'NEW',
        service: 'Gb',
        consultant: 'Thao Nguyên',
        bill_amount: 25000000,
        paid_amount: 10000000,
        debt_amount: 15000000
    };
    const notifier = {
        async sendHtml(chatId, html) { htmlCalls.push({ chatId, html }); },
        async sendApprovalCard(chatId, html, id) { cardCalls.push({ chatId, html, id }); }
    };

    await fanOutCustomerRecord({
        recordId: 'rec-auto',
        record: baseRecord,
        sourceGroupId: '-5277999287',
        routing: { enabled: true, approval_group_id: '-1002204365419', auto_sync_handover: false, auto_sync_profile: false, auto_sync_sales: false, auto_sync_warehouse: false, auto_sync_tour: false },
        notifier,
        escapeHtml: v => String(v ?? ''),
        salesAutoApprove: true,
        salesSheetRowNumber: 30
    });
    assert.equal(cardCalls.length, 0);
    assert.equal(htmlCalls.length, 1);
    assert.match(htmlCalls[0].html, /ĐÃ DUYỆT & ĐỒNG BỘ DOANH SỐ<\/b> \(Dòng 30\)/);

    await fanOutCustomerRecord({
        recordId: 'rec-manual',
        record: baseRecord,
        sourceGroupId: '-5277999287',
        routing: { enabled: true, approval_group_id: '-1002204365419', auto_sync_handover: false, auto_sync_profile: false, auto_sync_sales: false, auto_sync_warehouse: false, auto_sync_tour: false },
        notifier,
        escapeHtml: v => String(v ?? ''),
        salesAutoApprove: false
    });
    assert.equal(cardCalls.length, 1);
    assert.match(cardCalls[0].html, /FORM BÁO CÁO XÉT DUYỆT/);
});

test('fanOutCustomerRecord gửi PHIẾU XUẤT KHO THEO KHÁCH chỉ để xem thông tin, không gắn nút Xác nhận đã xuất kho', async () => {
    const sentMessages = [];
    const bot = {
        telegram: {
            async sendMessage(chatId, html, opts) {
                sentMessages.push({ chatId, html, opts });
                return { message_id: 101 };
            }
        }
    };
    const notifier = {
        async sendHtml() {},
        async sendApprovalCard() {}
    };

    const res = await fanOutCustomerRecord({
        recordId: 'rec-wh-info-only',
        record: {
            record_date: '2026-12-09',
            customer_name: 'Nguyễn Thị Minh Loan',
            phone: '0900054200',
            customer_type: 'NEW',
            service: 'Thắt cơ viền hàm 1đ 2tr',
            doctor_name: 'Trung Anh',
            nurse_ktv: 'Toàn',
            bill_amount: 0,
            paid_amount: 0
        },
        sourceGroupId: '-5277999287',
        routing: {
            enabled: true,
            warehouse_group_id: '-1002251518652',
            auto_sync_handover: false,
            auto_sync_profile: false,
            auto_sync_approval: false,
            auto_sync_sales: false,
            auto_sync_warehouse: true,
            auto_sync_tour: false
        },
        bot,
        notifier,
        escapeHtml: v => String(v ?? '')
    });

    assert.deepEqual(res.sentTargets, ['warehouse']);
    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].chatId, '-1002251518652');
    assert.match(sentMessages[0].html, /PHIẾU XUẤT KHO THEO KHÁCH/);
    assert.equal(sentMessages[0].opts.reply_markup, undefined);
});

test('fanOutCustomerRecord gửi CÔNG TOUR KTV không gắn nút KTV Xác nhận hoàn thành Tour', async () => {
    const sentMessages = [];
    const bot = {
        telegram: {
            async sendMessage(chatId, html, opts) {
                sentMessages.push({ chatId, html, opts });
                return { message_id: 202 };
            }
        }
    };
    const notifier = {
        async sendHtml() {},
        async sendApprovalCard() {}
    };

    const res = await fanOutCustomerRecord({
        recordId: 'rec-tour-info-only',
        record: {
            record_date: '2026-12-09',
            customer_name: 'Nguyễn Thị Huệ',
            phone: '0900057601',
            customer_type: 'OLD',
            service: 'Làm đầy thái dương + má 10tr8',
            doctor_name: 'Trung Anh',
            nurse_ktv: 'Toàn',
            bill_amount: 10800000,
            paid_amount: 10800000
        },
        sourceGroupId: '-5277999287',
        routing: {
            enabled: true,
            tour_group_id: '-4815602983',
            auto_sync_handover: false,
            auto_sync_profile: false,
            auto_sync_approval: false,
            auto_sync_sales: false,
            auto_sync_warehouse: false,
            auto_sync_tour: true
        },
        bot,
        notifier,
        escapeHtml: v => String(v ?? '')
    });

    assert.deepEqual(res.sentTargets, ['tour']);
    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].chatId, '-4815602983');
    assert.match(sentMessages[0].html, /CÔNG TOUR KTV/);
    assert.equal(sentMessages[0].opts.reply_markup, undefined);
});

test('fanOutCustomerRecord KHÔNG gửi thông tin từng khách hàng vào nhóm BCDS cơ sở (branch_report)', async () => {
    const htmlCalls = [];
    const notifier = {
        async sendHtml(chatId, html) { htmlCalls.push({ chatId, html }); },
        async sendApprovalCard() {}
    };
    const fakePool = {
        async query(sql, params) {
            if (sql.includes('SELECT bot_role FROM public.telegram_groups') && params[0] === '-5415333881') {
                return { rows: [{ bot_role: 'branch_report' }] };
            }
            return { rows: [] };
        }
    };

    const res = await fanOutCustomerRecord({
        recordId: 'rec-skip-branch-report',
        record: {
            record_date: '2026-12-09',
            customer_name: 'Mạc Văn Lâm',
            phone: '0988252212',
            customer_type: 'NEW',
            service: 'Gb',
            bill_amount: 25000000,
            paid_amount: 10000000
        },
        sourceGroupId: '-5277999287',
        routing: {
            enabled: true,
            sales_group_id: '-5415333881',
            auto_sync_handover: false,
            auto_sync_profile: false,
            auto_sync_approval: false,
            auto_sync_sales: true,
            auto_sync_warehouse: false,
            auto_sync_tour: false
        },
        pool: fakePool,
        notifier,
        escapeHtml: v => String(v ?? '')
    });

    assert.deepEqual(res.sentTargets, []);
    assert.equal(htmlCalls.length, 0);
});

test('summarizeDailyCustomers nhận đúng bản ghi trong ngày khi PostgreSQL trả record_date kiểu Date object', async () => {
    const sent = [];
    const fakeMoment = () => ({
        utcOffset() {
            return {
                format(fmt) {
                    if (fmt === 'YYYY-MM-DD') return '2026-12-09';
                    if (fmt === 'DD/MM/YYYY') return '09/12/2026';
                    if (fmt === 'MM/YYYY') return '12/2026';
                    return '2026-12-09';
                },
                clone() {
                    return {
                        startOf() {
                            return { format: () => '2026-12-01' };
                        }
                    };
                }
            };
        }
    });

    const summarize = createSummarizeDailyCustomers({
        repository: {
            async findActiveCustomerGroups() {
                return [{
                    id: 'g-approval',
                    telegram_group_id: '-1002204365419',
                    group_name: '3. MEDI XÉT DUYỆT TÀI CHÍNH',
                    sync_routing: {
                        reception_group_id: '-4904191229',
                        approval_group_id: '-1002204365419'
                    }
                }];
            },
            async findRecordsInDateRange() {
                return [
                    {
                        record_date: new Date('2026-12-09T00:00:00+07:00'),
                        customer_name: 'Nguyễn Thị Minh Loan',
                        bill_amount: 2000000,
                        paid_amount: 2000000,
                        debt_amount: 0,
                        approval_status: 'APPROVED',
                        workflow_stage: 'HANDOVER'
                    },
                    {
                        record_date: new Date('2026-12-08T00:00:00+07:00'),
                        customer_name: 'Trần thị thuý',
                        bill_amount: 8000000,
                        paid_amount: 8000000,
                        debt_amount: 0,
                        approval_status: 'APPROVED',
                        workflow_stage: 'HANDOVER'
                    }
                ];
            }
        },
        notifier: {
            async sendHtml(chatId, html) { sent.push({ chatId, html }); }
        },
        moment: fakeMoment
    });

    await summarize.summarizeDailyCustomers();
    assert.equal(sent.length, 1);
    assert.match(sent[0].html, /1\. BÁO CÁO NGÀY \(09\/12\/2026\)/);
    assert.doesNotMatch(sent[0].html, /Không có phát sinh trong ngày hôm nay/);
    assert.match(sent[0].html, /Tổng đơn phát sinh: <b>1<\/b>/);
    assert.match(sent[0].html, /Tổng Bill: 2tr \| Thực thu: <b>2tr<\/b> \| Nợ: 0/);
    assert.match(sent[0].html, /2\. CỘNG DỒN THÁNG \(12\/2026\)/);
    assert.match(sent[0].html, /Tổng đơn phát sinh: <b>2<\/b>/);
    assert.match(sent[0].html, /Tổng Bill: 10tr \| Thực thu: <b>10tr<\/b> \| Nợ: 0/);
});

test('buildCustomerEditDiff chỉ ghi nhận đúng các trường đã thay đổi và canStaffEditCustomerRecord kiểm soát đúng quyền tự sửa', () => {
    const before = {
        customer_name: 'Nguyễn Thị Huệ',
        customer_type: 'OLD',
        service: 'Làm đầy thái dương',
        doctor_name: 'Trung Anh',
        nurse_ktv: 'Toàn',
        bill_amount: 10300000,
        paid_amount: 5300000,
        debt_amount: 5000000,
        revenue_splits: [{ name: 'Toàn', amount: 2500000 }, { name: 'Trung Anh', amount: 2500000 }],
        creator_telegram_id: '8938829155'
    };
    const after = {
        ...before,
        paid_amount: 6000000,
        debt_amount: 4300000,
        revenue_splits: [{ name: 'Toàn', amount: 3000000 }, { name: 'Trang TVV t2', amount: 3000000 }]
    };

    const { changes } = buildCustomerEditDiff(before, after);
    assert.deepEqual(changes.map(c => c.field), ['paid_amount', 'debt_amount', 'revenue_splits']);
    assert.equal(changes[0].before, '5,3tr');
    assert.equal(changes[0].after, '6tr');
    assert.match(changes[2].after, /Trang TVV t2: 3tr/);

    // Chính chủ tạo phiếu (Toàn) -> được sửa
    assert.equal(canStaffEditCustomerRecord({ record: before, telegramId: '8938829155', memberRole: 'REPORTER', userNames: ['Toàn'] }), true);
    // Nhân viên có tên trong Chia DS (Trung Anh) -> được sửa
    assert.equal(canStaffEditCustomerRecord({ record: before, telegramId: '1931736015', memberRole: 'REPORTER', userNames: ['Trung Anh'] }), true);
    // Nhân viên khác không liên quan -> KHÔNG được sửa phiếu người khác
    assert.equal(canStaffEditCustomerRecord({ record: before, telegramId: '999999', memberRole: 'REPORTER', userNames: ['Người Khác'] }), false);
    // Admin / APPROVER -> sửa được mọi phiếu
    assert.equal(canStaffEditCustomerRecord({ record: before, telegramId: '5491701007', memberRole: 'APPROVER', userNames: ['.'] }), true);

    // Xóa xét duyệt: chỉ Admin / APPROVER / Quản trị nhóm Telegram mới được phép
    assert.equal(canAdminDeleteCustomerRecord({ isAdmin: true, memberRole: 'REPORTER' }), true);
    assert.equal(canAdminDeleteCustomerRecord({ isAdmin: false, memberRole: 'APPROVER' }), true);
    assert.equal(canAdminDeleteCustomerRecord({ isAdmin: false, memberRole: 'REPORTER', isTelegramGroupAdmin: true }), true);
    assert.equal(canAdminDeleteCustomerRecord({ isAdmin: false, memberRole: 'REPORTER', isTelegramGroupAdmin: false }), false);
    assert.equal(canAdminDeleteCustomerRecord({ isAdmin: false, memberRole: 'VIEWER', isTelegramGroupAdmin: false }), false);
});

test('fanOutCustomerRecord vẫn gửi thông tin khách hàng chưa phát sinh thu mới (0đ) sang nhóm Xét duyệt', async () => {
    const sentMessages = [];
    const bot = {
        botInfo: { username: 'test_bot' },
        telegram: {
            async sendMessage(chatId, html, opts) {
                sentMessages.push({ chatId, html, opts });
                return { message_id: 303 };
            }
        }
    };
    const notifier = {
        async sendHtml() {},
        async sendApprovalCard() {}
    };

    const prevBotToken = process.env.TELEGRAM_BOT_TOKEN;
    process.env.TELEGRAM_BOT_TOKEN = 'test-token';
    let res;
    try {
        res = await fanOutCustomerRecord({
            recordId: 'rec-zero-revenue',
            record: {
                record_date: '2026-12-11',
                customer_name: 'Chu phương tú',
                phone: '58062',
                customer_type: 'OLD',
                service: 'Chuyển hoá mỡ 1b',
                doctor_name: 'Trung Anh',
                nurse_ktv: 'Trần Phương Hoa',
                consultant: 'Trần Phương Hoa',
                bill_amount: 0,
                paid_amount: 0,
                debt_amount: 0
            },
            sourceGroupId: '-1002204365419',
            routing: {
                enabled: true,
                approval_group_id: '-1002204365419',
                auto_sync_handover: false,
                auto_sync_profile: false,
                auto_sync_approval: true,
                auto_sync_sales: false,
                auto_sync_warehouse: false,
                auto_sync_tour: false
            },
            bot,
            notifier,
            escapeHtml: v => String(v ?? '')
        });
    } finally {
        if (prevBotToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
        else process.env.TELEGRAM_BOT_TOKEN = prevBotToken;
    }

    assert.deepEqual(res.sentTargets, ['approval']);
    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].chatId, '-1002204365419');
    assert.match(sentMessages[0].html, /Chu phương tú/);
    assert.match(sentMessages[0].html, /Khách chưa phát sinh thu mới \(0đ\)/i);
    assert.equal(sentMessages[0].opts.reply_markup.inline_keyboard[0][0].text, 'Sửa xét duyệt');
});
