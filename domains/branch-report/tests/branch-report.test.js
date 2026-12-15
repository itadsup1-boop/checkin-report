import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import ExcelJS from 'exceljs';
import {
    buildHistoricalTemplateWorkbook,
    parseAndValidateImportBuffer
} from '../infrastructure/excel/branch-report-excel.js';
import {
    aggregateBranchSummary,
    branchPhoneCounts,
    computeMonthlyAutoSummary,
    normalizeConfig,
    normalizeFieldsConfig,
    parseNumericValue,
    validateAndComputeReport,
    validateSupplementValues
} from '../domain/branch-report-rules.js';
import {
    DEFAULT_STAFF_FIELDS
} from '../domain/branch-report-defaults.js';
import {
    buildDailySummaryMessage,
    buildIndividualReportMessage,
    buildReminderMessage
} from '../domain/branch-report-messages.js';
import { createBranchReportService } from '../application/branch-report-service.js';
import { createUnifiedReportAggregator } from '../../telesale/application/unified-report-aggregator.js';

test('BCDS đếm một lần mỗi SĐT trong kỳ, giữ hai số đủ khác nhau dù trùng đuôi', () => {
    const day = '2026-12-14';
    const rows = [
        { day: '2026-11-29', phone: '0901234567' },
        { day, phone: '+84 901 234 567' }, { day, phone: '0901234567' },
        { day, phone: '0911134567' }, { day, phone: '*****34567' },
        { day, phone: '0987654321' }, { day, phone: '*****54321' },
        { day, phone: '' }, { day, phone: '0911111111', workflow_stage: 'BONG' },
        { day, phone: '0922222222', approval_status: 'REJECTED' },
        { day, phone: '0933333333', workflow_stage: 'DELETED' }
    ];
    assert.deepEqual(branchPhoneCounts(rows, day, day), { totalC: 3, newC: 2, oldC: 1, unresolved: 2, partial: 0 });
});

test('Tin riêng BCDS không cộng phần công 0,5 vào số khách hoặc chia đôi doanh số', async () => {
    const pool = { query: async sql => {
        if (sql.includes('WITH linked')) return { rows: [
            { day: '2026-12-10', phone: '0912345678' },
            { day: '2026-12-14', phone: '0912345678', customer_type: 'OLD' },
            { day: '2026-12-14', phone: '0912345678' },
            { day: '2026-12-14', phone: '22222' }
        ] };
        if (sql.includes('branch_employee_kpis')) return { rows: [] };
        return { rows: [
            { name: 'A', new_c: 1.5, new_rev: 3000000, tot_rev: 3000000 },
            { name: 'B', new_c: 2, new_rev: 5000000, tot_rev: 5000000 }
        ] };
    } };
    const result = await createUnifiedReportAggregator({ pool }).getBranchSalesSnapshot({
        telegramGroupId: '-1', dateStr: '2026-12-14'
    });
    assert.equal(result.today.totalC, 2);
    assert.equal(result.today.oldC, 1);
    assert.equal(result.month.totalC, 2);
    assert.equal(result.month.newC, 2);
    assert.equal(result.month.totalRev, 8000000);
    assert.equal(result.month.tbbNew, 4000000);
    assert.equal(result.month.rows[0].newC, 1.5);
});

test('parseNumericValue: chuẩn hóa đúng số nguyên và tiền tệ VNĐ, chặn số âm & chữ', () => {
    assert.deepEqual(parseNumericValue('15tr', 'currency'), { ok: true, value: 15_000_000, isEmpty: false });
    assert.deepEqual(parseNumericValue('10.5tr', 'currency'), { ok: true, value: 10_500_000, isEmpty: false });
    assert.deepEqual(parseNumericValue('500k', 'currency'), { ok: true, value: 500_000, isEmpty: false });
    assert.deepEqual(parseNumericValue('12.500.000', 'currency'), { ok: true, value: 12_500_000, isEmpty: false });
    assert.deepEqual(parseNumericValue('8', 'integer'), { ok: true, value: 8, isEmpty: false });
    assert.deepEqual(parseNumericValue('0.5', 'integer'), { ok: true, value: 0.5, isEmpty: false });
    assert.deepEqual(parseNumericValue('2,5', 'integer'), { ok: true, value: 2.5, isEmpty: false });
    assert.equal(parseNumericValue('-5', 'integer').ok, false);
    assert.equal(parseNumericValue('abc', 'currency').ok, false);
});

test('validateAndComputeReport: không bắt buộc DS khách 1 lần bằng DS khách liệu trình hay DS mới bằng DS cũ', () => {
    const okRes = validateAndComputeReport({
        staffName: 'Huệ',
        position: 'Nhân viên',
        rawValues: {
            don_moi: '3,5',
            don_cu: '0',
            ds_moi: '28750000',
            ds_cu: '0',
            ds_khach_1_lan: '28750000',
            ds_khach_lieu_trinh: '0'
        },
        staffFields: DEFAULT_STAFF_FIELDS,
        crossCheckMode: 'WARN'
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.computedValues.tong_don, 3.5);
    assert.equal(okRes.computedValues.tong_ds, 28_750_000);
    assert.equal(okRes.warnings.length, 0);

    // Chế độ WARN: chỉ cảnh báo nếu DS mới > 0 nhưng Đón mới = 0
    const warnRes = validateAndComputeReport({
        staffName: 'Nguyễn Văn A',
        position: 'Tư vấn',
        rawValues: {
            don_moi: '0',
            don_cu: '0',
            ds_moi: '10tr',
            ds_cu: '0',
            ds_khach_1_lan: '10tr',
            ds_khach_lieu_trinh: '0'
        },
        staffFields: DEFAULT_STAFF_FIELDS,
        crossCheckMode: 'WARN',
        ignoreWarnings: false
    });
    assert.equal(warnRes.ok, false);
    assert.equal(warnRes.needsConfirmation, true);

    // Chế độ mặc định OFF -> không cảnh báo, cho lưu thẳng
    const offRes = validateAndComputeReport({
        staffName: 'Nguyễn Văn A',
        position: 'Tư vấn',
        rawValues: {
            don_moi: '0',
            don_cu: '0',
            ds_moi: '10tr',
            ds_cu: '0',
            ds_khach_1_lan: '10tr',
            ds_khach_lieu_trinh: '0'
        },
        staffFields: DEFAULT_STAFF_FIELDS
    });
    assert.equal(offRes.ok, true);
    assert.equal(offRes.warnings.length, 0);
});

test('computeMonthlyAutoSummary: cộng dồn lũy kế tháng đúng thứ tự hàng & tính Warning KPI theo số ngày thực tế của tháng', () => {
    // Tháng 12 có 31 ngày, ngày 05/12, KPI tháng 31.000.000 => KPI/ngày = 1.000.000, tiến độ đến ngày 5 = 5.000.000
    const warnAuto = computeMonthlyAutoSummary({
        previousTotals: { don_moi: 4, don_cu: 2, ds_moi: 2_000_000, ds_cu: 1_000_000, ds_khach_1_lan: 1_500_000, ds_khach_lieu_trinh: 1_500_000 },
        todayValues: { don_moi: 1, don_cu: 1, ds_moi: 500_000, ds_cu: 500_000, ds_khach_1_lan: 500_000, ds_khach_lieu_trinh: 500_000 },
        staffFields: DEFAULT_STAFF_FIELDS,
        monthlyKpiTarget: 31_000_000,
        reportDate: '2026-12-05'
    });
    assert.equal(warnAuto.title, 'BC tổng tự động');
    assert.equal(warnAuto.daysInMonth, 31);
    assert.equal(warnAuto.dayOfMonth, 5);
    assert.deepEqual(
        warnAuto.rows.map(r => r.label),
        ['Tổng tới', 'Tổng cũ', 'Tổng mới', 'DS cũ', 'DS mới', 'DS khách 1 lần', 'DS khách liệu trình']
    );
    assert.equal(warnAuto.tongToi, 8);
    assert.equal(warnAuto.tongDs, 4_000_000);
    assert.equal(warnAuto.kpi.dailyKpi, 1_000_000);
    assert.equal(warnAuto.kpi.expectedKpiToDate, 5_000_000);
    assert.equal(warnAuto.kpi.isWarning, true);
    assert.equal(warnAuto.kpi.shortfall, 1_000_000);

    // Đạt tiến độ (>= 5.000.000) -> không còn warning
    const okAuto = computeMonthlyAutoSummary({
        previousTotals: { don_moi: 4, don_cu: 2, ds_moi: 3_000_000, ds_cu: 1_000_000, ds_khach_1_lan: 2_000_000, ds_khach_lieu_trinh: 2_000_000 },
        todayValues: { don_moi: 1, don_cu: 1, ds_moi: 1_000_000, ds_cu: 500_000, ds_khach_1_lan: 750_000, ds_khach_lieu_trinh: 750_000 },
        staffFields: DEFAULT_STAFF_FIELDS,
        monthlyKpiTarget: 31_000_000,
        reportDate: '2026-12-05'
    });
    assert.equal(okAuto.kpi.isWarning, false);
    assert.equal(okAuto.kpi.shortfall, 0);
});

test('normalizeFieldsConfig & normalizeConfig: chống trùng key, cho phép supplement_fields mặc định trống', () => {
    const cfg = normalizeConfig(null);
    assert.equal(cfg.staff_fields.length, 6);
    assert.deepEqual(cfg.supplement_fields, []);
    assert.equal(cfg.features.reminder_time, '18:00');
    assert.equal(cfg.features.deadline_time, '19:00');

    const deduped = normalizeFieldsConfig([
        { label: 'Doanh số khác', type: 'currency' },
        { label: 'Doanh số khác', type: 'currency' }
    ]);
    assert.equal(deduped.length, 2);
    assert.notEqual(deduped[0].key, deduped[1].key);
});

test('aggregateBranchSummary: cộng gộp chính xác nhiều nhân viên + dữ liệu bổ sung Admin', () => {
    const supplementFields = [
        { key: 'chi_phi_co_so', label: 'Chi phí cơ sở', type: 'currency', visible: true }
    ];
    const supVal = validateSupplementValues({
        rawValues: { chi_phi_co_so: '2tr' },
        supplementFields
    });
    assert.equal(supVal.ok, true);

    const agg = aggregateBranchSummary({
        reports: [
            {
                staff_name: 'A',
                form_values: { don_moi: 2, don_cu: 1, ds_moi: 5_000_000, ds_cu: 2_000_000, ds_khach_1_lan: 3_000_000, ds_khach_lieu_trinh: 4_000_000 },
                computed_values: { tong_don: 3, tong_ds: 7_000_000 }
            },
            {
                staff_name: 'B',
                form_values: { don_moi: 4, don_cu: 2, ds_moi: 10_000_000, ds_cu: 3_000_000, ds_khach_1_lan: 5_000_000, ds_khach_lieu_trinh: 8_000_000 },
                computed_values: { tong_don: 6, tong_ds: 13_000_000 }
            }
        ],
        supplement: { supplement_values: supVal.values, admin_note: 'Cơ sở đạt chỉ tiêu ngày' },
        staffFields: DEFAULT_STAFF_FIELDS,
        supplementFields
    });

    assert.equal(agg.reportCount, 2);
    assert.equal(agg.totalDon, 9);
    assert.equal(agg.totalDs, 20_000_000);
    assert.equal(agg.staffTotals.don_moi, 6);
    assert.equal(agg.supplementItems[0].value, 2_000_000);
    assert.equal(agg.adminNote, 'Cơ sở đạt chỉ tiêu ngày');

    const msg = buildDailySummaryMessage({
        groupName: 'Cơ sở <Nam Đồng>',
        reportDate: '2026-12-05',
        reports: [
            { staff_name: 'A', position: 'Tư vấn', form_values: { don_moi: 2, don_cu: 1, ds_moi: 5_000_000, ds_cu: 2_000_000 } }
        ],
        aggregate: agg,
        staffFields: DEFAULT_STAFF_FIELDS,
        missingEmployees: [{ full_name: 'C' }],
        exemptedEmployees: [{ full_name: 'D', exempt_source: 'Lịch OFF (Check-in)' }]
    });
    assert.ok(msg.includes('&lt;Nam Đồng&gt;'));
    assert.ok(msg.includes('Chi phí cơ sở'));
    assert.ok(msg.includes('Lịch OFF (Check-in)'));
});

test('branchReportService: luồng nhắc việc bỏ qua người OFF/đã nộp và chống gửi trùng cron', async () => {
    const sentMessages = [];
    const claimedKeys = new Set();

    const fakeRepo = {
        async findGroupByTelegramId(id) {
            return { telegram_group_id: String(id), group_name: 'Cơ sở Test', bot_role: 'branch_report' };
        },
        async getConfig() {
            return normalizeConfig(null);
        },
        async findReportsByGroupAndRange() {
            return [{ id: 'r1', telegram_id: '101', staff_name: 'Đã Nộp', form_values: { don_moi: 1, don_cu: 0, ds_moi: 1000000, ds_cu: 0 }, computed_values: { tong_don: 1, tong_ds: 1000000 } }];
        },
        async getSupplement() {
            return null;
        },
        async findExemptStatusForGroup() {
            return {
                isCompanyHoliday: false,
                workingMembers: [
                    { id: 'e1', full_name: 'Đã Nộp', telegram_id: '101' },
                    { id: 'e2', full_name: 'Chưa Nộp', telegram_id: '102' }
                ],
                exemptedMembers: [
                    { id: 'e3', full_name: 'Nghỉ OFF', telegram_id: '103', exempt_source: 'Lịch OFF (Check-in)' }
                ]
            };
        },
        async tryClaimCronRun({ telegramGroupId, jobType, reportDate }) {
            const k = `${telegramGroupId}:${jobType}:${reportDate}`;
            if (claimedKeys.has(k)) return false;
            claimedKeys.add(k);
            return true;
        }
    };

    const service = createBranchReportService({
        repository: fakeRepo,
        sendMessageToRoleGroup: async (_bot, groupId, role, text) => {
            sentMessages.push({ groupId, role, text });
            return { ok: true };
        }
    });

    const first = await service.sendGroupReminder({
        telegramGroupId: '-999',
        reportDate: '2026-12-05',
        bot: { botInfo: { username: 'testbot' } },
        force: false
    });
    assert.equal(first.sent, true);
    assert.equal(first.missingCount, 1);
    assert.equal(sentMessages.length, 1);
    assert.ok(sentMessages[0].text.includes('Chưa Nộp'));
    assert.ok(!sentMessages[0].text.includes('Đã Nộp'));
    assert.ok(!sentMessages[0].text.includes('Nghỉ OFF'));

    // Chạy lại lần 2 trong cùng ngày -> dedup chặn gửi trùng
    const second = await service.sendGroupReminder({
        telegramGroupId: '-999',
        reportDate: '2026-12-05',
        bot: { botInfo: { username: 'testbot' } },
        force: false
    });
    assert.equal(second.sent, false);
    assert.equal(second.reason, 'already_sent');
    assert.equal(sentMessages.length, 1);
});

test('An toàn dữ liệu Check-in: branch-report-repository.js tuyệt đối không ghi vào bất kỳ bảng tk_* nào', async () => {
    const repoSource = await fs.readFile(
        new URL('../infrastructure/postgres/branch-report-repository.js', import.meta.url),
        'utf8'
    );
    const forbiddenWritePattern = /\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+tk_[a-z_]+/i;
    assert.equal(
        forbiddenWritePattern.test(repoSource),
        false,
        'Repository branch-report không được phép INSERT/UPDATE/DELETE lên bất kỳ bảng tk_* nào'
    );
    assert.equal(
        /\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+employees\b/i.test(repoSource),
        false,
        'Repository branch-report không được phép ghi đè bảng employees'
    );
});

test('buildIndividualReportMessage & buildReminderMessage: escape HTML an toàn', () => {
    const msg = buildIndividualReportMessage({
        reportDate: '2026-12-05',
        staffName: 'Linh <Sale>',
        position: 'Tư vấn & CSKH',
        formValues: { don_moi: 2, don_cu: 1, ds_moi: 3_000_000, ds_cu: 1_000_000, ds_khach_1_lan: 2_000_000, ds_khach_lieu_trinh: 2_000_000 },
        computedValues: { tong_don: 3, tong_ds: 4_000_000 },
        staffFields: DEFAULT_STAFF_FIELDS,
        isUpdate: false
    });
    assert.ok(msg.includes('Linh &lt;Sale&gt;'));
    assert.ok(msg.includes('Tư vấn &amp; CSKH'));

    const rem = buildReminderMessage({
        groupName: 'CS1',
        reportDate: '2026-12-05',
        deadlineTime: '19:00',
        missingEmployees: [{ full_name: 'An', telegram_id: '555' }]
    });
    assert.ok(rem.includes('tg://user?id=555'));
});

test('Excel Import: tạo form mẫu, đọc & phân loại đúng Hợp lệ / Cảnh báo / Trùng Realtime / Lỗi chặn', async () => {
    const config = normalizeConfig({ features: { cross_check_mode: 'WARN' } });
    const members = [
        { id: 'emp-1', telegram_id: '111', full_name: 'Lương Thu Trang', position: 'Tư vấn viên' },
        { id: 'emp-2', telegram_id: '222', full_name: 'Trần Phương Hoa', position: 'Tư vấn viên' }
    ];

    const templateBuf = await buildHistoricalTemplateWorkbook({
        groupName: '66. BC DOANH SỐ MEDITECH',
        config,
        members
    });
    assert.ok(Buffer.isBuffer(templateBuf) && templateBuf.length > 1000);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(templateBuf);
    const ws = wb.getWorksheet('NHẬP BÁO CÁO QUÁ KHỨ');
    ws.addRow(['01/12/2026', 'Lương Thu Trang', '', 'Tư vấn viên', 2, 1, 5000000, 3000000, 4000000, 4000000]); // VALID
    ws.addRow(['02/12/2026', 'Lương Thu Trang', '', 'Tư vấn viên', 0, 0, 3000000, 0, 2000000, 1000000]); // WARNING (DS mới > 0 nhưng Đón mới = 0)
    ws.addRow(['03/12/2026', 'Trần Phương Hoa', '222', 'Tư vấn viên', 3, 1, 8000000, 2000000, 5000000, 5000000]); // CONFLICT
    ws.addRow(['25/12/2026', 'Trần Phương Hoa', '222', 'Tư vấn viên', 1, 0, 1000000, 0, 500000, 500000]); // ERROR (tương lai)

    const filledBuf = Buffer.from(await wb.xlsx.writeBuffer());
    const preview = await parseAndValidateImportBuffer({
        buffer: filledBuf,
        config,
        members,
        existingReports: [
            { id: 'rep-1', telegram_id: '222', report_date: '2026-12-03', source: 'MINIAPP', computed_values: { tong_ds: 10000000, tong_don: 4 } }
        ],
        todayDateVN: '2026-12-05'
    });

    assert.equal(preview.ok, true);
    assert.equal(preview.summary.totalRows, 4);
    assert.equal(preview.summary.validCount, 1);
    assert.equal(preview.summary.warningCount, 1);
    assert.equal(preview.summary.conflictCount, 1);
    assert.equal(preview.summary.errorCount, 1);
    assert.equal(preview.rows[0].telegramId, '111');
    assert.equal(preview.rows[0].matchedTelegram, true);
});

test('submitReport: lưu báo cáo và gọi đồng bộ Google Sheet nền không lỗi targetDate', async () => {
    let sheetSyncedDate = null;
    const savedReports = [];
    const repo = {
        async findGroupByTelegramId(id) {
            return { telegram_group_id: id, group_name: '66. BC DOANH SỐ MEDITECH', bot_role: 'branch_report', customer_sheet_id: 'sheet-123' };
        },
        async getConfig() { return normalizeConfig(null); },
        async findEmployeeByTelegramIdInGroup() { return { id: 'e1', full_name: 'Huệ', position: 'Nhân viên' }; },
        async findReportByUserAndDate() { return null; },
        async upsertDailyReport(data) {
            const row = { id: 'r1', ...data };
            savedReports.push(row);
            return row;
        },
        async findMonthReportsForUser() { return []; },
        async findMonthReportsForGroup() { return savedReports; },
        async findReportsByGroupAndRange() { return savedReports; },
        async getSupplement() { return null; },
        async findExemptStatusForGroup() { return { allMembers: [], workingMembers: [], exemptedMembers: [], isCompanyHoliday: false }; },
        async getEmployeeKpi() { return null; },
        async listEmployeeKpis() { return []; }
    };
    const sheetSync = {
        async syncOverviewToSheet({ overview }) {
            sheetSyncedDate = overview.reportDate;
            return { ok: true };
        }
    };
    const service = createBranchReportService({ repository: repo, sendMessageToRoleGroup: null, sheetSync });
    const res = await service.submitReport({
        telegramGroupId: '-5415333881',
        telegramUserId: '999',
        payload: {
            report_date: '2026-12-05',
            staff_name: 'Huệ',
            position: 'Nhân viên',
            form_values: { don_moi: '3.5', don_cu: '0', ds_moi: '28750000', ds_cu: '0', ds_khach_1_lan: '28750000', ds_khach_lieu_trinh: '0' }
        }
    });
    assert.equal(res.ok, true);
    // Chờ microtask sync nền hoàn tất
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(sheetSyncedDate, '2026-12-05');
});

test('getPersonalMonthlySummary: tính đúng doanh số tháng, lịch sử ngày và Warning KPI cá nhân', async () => {
    const repo = {
        async findGroupByTelegramId(id) {
            return { telegram_group_id: id, group_name: '66. BC DOANH SỐ MEDITECH', bot_role: 'branch_report' };
        },
        async getConfig() { return normalizeConfig(null); },
        async findEmployeeByTelegramIdInGroup() { return { id: 'e1', full_name: 'Huệ', position: 'Tư vấn viên' }; },
        async findMonthReportsForUser() {
            return [
                {
                    report_date: '2026-12-04',
                    staff_name: 'Huệ',
                    form_values: { don_moi: 2, don_cu: 1, ds_moi: 10_000_000, ds_cu: 5_000_000, ds_khach_1_lan: 10_000_000, ds_khach_lieu_trinh: 5_000_000 },
                    computed_values: { tong_don: 3, tong_ds: 15_000_000 },
                    source: 'IMPORT'
                },
                {
                    report_date: '2026-12-05',
                    staff_name: 'Huệ',
                    form_values: { don_moi: 3.5, don_cu: 0, ds_moi: 28_750_000, ds_cu: 0, ds_khach_1_lan: 28_750_000, ds_khach_lieu_trinh: 0 },
                    computed_values: { tong_don: 3.5, tong_ds: 28_750_000 },
                    source: 'MINIAPP'
                }
            ];
        },
        async getEmployeeKpi() { return { monthly_kpi_target: 310_000_000 }; } // 10tr/ngày -> đến ngày 5 cần 50tr, thực đạt 43.75tr -> Warning KPI!
    };
    const service = createBranchReportService({ repository: repo, sendMessageToRoleGroup: null });
    const res = await service.getPersonalMonthlySummary({
        telegramGroupId: '-5415333881',
        telegramUserId: '999',
        reportDate: '2026-12-05'
    });
    assert.equal(res.ok, true);
    assert.equal(res.monthlyAutoSummary.tongDs, 43_750_000);
    assert.equal(res.monthlyAutoSummary.kpi.isWarning, true);
    assert.ok(res.html.includes('DOANH SỐ CÁ NHÂN'));
    assert.ok(res.html.includes('WARNING KPI'));
    assert.ok(res.html.includes('05/12'));
    assert.ok(res.html.includes('04/12'));
});

test('computeMonthlyAutoSummary: tách KPI Khách mới (TBB * Khách tới) và Khách cũ (DS tổng) + điều kiện bắt buộc', () => {
    const auto = computeMonthlyAutoSummary({
        previousTotals: { don_moi: 5, don_cu: 2, ds_moi: 20_000_000, ds_cu: 10_000_000 },
        todayValues: {},
        staffFields: DEFAULT_STAFF_FIELDS,
        kpiConfig: {
            new_customer_tbb_target: 5_000_000,
            new_customer_visit_target: 20, // -> 100tr DS khách mới
            old_customer_ds_target: 55_000_000, // -> Tổng KPI tháng = 155tr (5tr/ngày)
            require_new_kpi: true,
            require_old_kpi: false
        },
        reportDate: '2026-12-05' // ngày 5/31 -> cần 25tr tổng, thực đạt 30tr, nhưng TBB thực tế = 4tr < 5tr mục tiêu -> warning khách mới!
    });

    assert.equal(auto.kpi.monthlyKpiTarget, 155_000_000);
    assert.equal(auto.kpi.dailyKpi, 5_000_000);
    assert.equal(auto.kpi.split.newCustomer.dsTarget, 100_000_000);
    assert.equal(auto.kpi.split.newCustomer.actualTbb, 4_000_000);
    assert.equal(auto.kpi.split.newCustomer.required, true);
    assert.equal(auto.kpi.split.newCustomer.isWarning, true);
    assert.equal(auto.kpi.split.oldCustomer.dsTarget, 55_000_000);
    assert.equal(auto.kpi.split.oldCustomer.required, false);
    assert.equal(auto.kpi.split.oldCustomer.isWarning, false);
});

test('submitReport: chống gửi lặp trùng 2 lần và sửa tin nhắn cũ tại chỗ khi chỉnh sửa', async () => {
    const savedMap = new Map();
    const sentMessages = [];
    const editedMessages = [];
    let msgSeq = 500;

    const repo = {
        async findGroupByTelegramId(id) {
            return { telegram_group_id: id, group_name: '66. BCDS MEDITECH', bot_role: 'branch_report', customer_sheet_id: null };
        },
        async getConfig() { return normalizeConfig(null); },
        async findEmployeeByTelegramIdInGroup() { return { id: 'e-ta', full_name: 'Trung Anh', position: 'Bác sĩ' }; },
        async findReportByUserAndDate(grp, tg, date) {
            return savedMap.get(`${grp}:${tg}:${date}`) || null;
        },
        async upsertDailyReport(data) {
            const key = `${data.telegramGroupId}:${data.telegramId}:${data.reportDate}`;
            const prev = savedMap.get(key);
            const row = {
                id: prev?.id || 'r-ta',
                telegram_group_id: data.telegramGroupId,
                telegram_id: data.telegramId,
                report_date: data.reportDate,
                staff_name: data.staffName,
                position: data.position,
                form_values: data.formValues,
                computed_values: data.computedValues,
                telegram_message_id: prev?.telegram_message_id || null
            };
            savedMap.set(key, row);
            return row;
        },
        async updateReportMessageId(id, messageId) {
            for (const row of savedMap.values()) {
                if (row.id === id) row.telegram_message_id = String(messageId);
            }
        },
        async findMonthReportsForUser() { return []; },
        async getEmployeeKpi() { return null; }
    };

    const mockBot = {
        telegram: {
            async editMessageText(chatId, messageId, _inlineId, text) {
                editedMessages.push({ chatId, messageId, text });
            }
        }
    };

    const service = createBranchReportService({
        repository: repo,
        sendMessageToRoleGroup: async (_bot, groupId, _role, text) => {
            msgSeq += 1;
            sentMessages.push({ groupId, messageId: msgSeq, text });
            return { message_id: msgSeq };
        }
    });

    const basePayload = {
        report_date: '2026-12-08',
        staff_name: 'Trung Anh',
        position: 'Bác sĩ',
        form_values: { don_moi: '1', don_cu: '0', ds_moi: '200000', ds_cu: '0', ds_khach_1_lan: '200000', ds_khach_lieu_trinh: '0' }
    };

    // Gửi đồng thời 2 request giống hệt nhau (double-tap) -> chỉ gửi 1 tin lên nhóm
    const [r1, r2] = await Promise.all([
        service.submitReport({ telegramGroupId: '-5415333881', telegramUserId: '1931736015', payload: basePayload, bot: mockBot }),
        service.submitReport({ telegramGroupId: '-5415333881', telegramUserId: '1931736015', payload: basePayload, bot: mockBot })
    ]);

    assert.equal(r1.ok, true);
    assert.equal(r1.unchanged, false);
    assert.equal(r2.ok, true);
    assert.equal(r2.unchanged, true);
    assert.equal(sentMessages.length, 1);
    assert.equal(editedMessages.length, 0);

    // Khi sửa số liệu khác -> chỉnh sửa trực tiếp trên tin nhắn cũ, không spam tin thứ 2
    const r3 = await service.submitReport({
        telegramGroupId: '-5415333881',
        telegramUserId: '1931736015',
        payload: {
            ...basePayload,
            form_values: { don_moi: '1', don_cu: '0', ds_moi: '500000', ds_cu: '0', ds_khach_1_lan: '500000', ds_khach_lieu_trinh: '0' }
        },
        bot: mockBot
    });
    assert.equal(r3.ok, true);
    assert.equal(r3.isUpdate, true);
    assert.equal(r3.unchanged, false);
    assert.equal(sentMessages.length, 1);
    assert.equal(editedMessages.length, 1);
    assert.ok(editedMessages[0].text.includes('500k'));
});

test('Nhóm 66 BCDS: nhiều nhân viên nộp + tổng kết ngày chỉ gửi ĐÚNG 1 tin BCDS TỔNG (gồm toàn CS, LK tháng, từng NV, viết tắt)', async () => {
    const reportsStore = [];
    const summaryMsgByDate = new Map();
    const claimedKeys = new Set();
    const sentMessages = [];
    const editedMessages = [];
    let nextMsgId = 900;

    const repo = {
        async findGroupByTelegramId(id) {
            return { telegram_group_id: String(id), group_name: '66. BCDS MEDITECH', bot_role: 'branch_report', customer_sheet_id: null };
        },
        async getConfig() { return normalizeConfig(null); },
        async findEmployeeByTelegramIdInGroup(_grp, tgId) {
            return tgId === '101'
                ? { id: 'e1', full_name: 'Trang TVV t2', position: 'Tư vấn' }
                : { id: 'e2', full_name: 'Huệ', position: 'Tư vấn' };
        },
        async findReportByUserAndDate(grp, tg, date) {
            return reportsStore.find(r => r.telegram_group_id === String(grp) && r.telegram_id === String(tg) && r.report_date === date) || null;
        },
        async upsertDailyReport(data) {
            const idx = reportsStore.findIndex(r => r.telegram_group_id === data.telegramGroupId && r.telegram_id === data.telegramId && r.report_date === data.reportDate);
            const row = {
                id: idx >= 0 ? reportsStore[idx].id : `r-${reportsStore.length + 1}`,
                telegram_group_id: data.telegramGroupId,
                telegram_id: data.telegramId,
                report_date: data.reportDate,
                staff_name: data.staffName,
                position: data.position,
                form_values: data.formValues,
                computed_values: data.computedValues,
                telegram_message_id: idx >= 0 ? reportsStore[idx].telegram_message_id : null
            };
            if (idx >= 0) reportsStore[idx] = row;
            else reportsStore.push(row);
            return row;
        },
        async updateReportMessageId(id, messageId) {
            const row = reportsStore.find(r => r.id === id);
            if (row) row.telegram_message_id = String(messageId);
        },
        async getDailySummaryMessageId(grp, date) {
            return summaryMsgByDate.get(`${grp}:${date}`) || null;
        },
        async upsertDailySummaryMessageId(grp, date, msgId) {
            summaryMsgByDate.set(`${grp}:${date}`, String(msgId));
        },
        async findReportsByGroupAndRange({ telegramGroupId, startDate, endDate }) {
            return reportsStore.filter(r => r.telegram_group_id === String(telegramGroupId) && r.report_date >= startDate && r.report_date <= endDate);
        },
        async findMonthReportsForUser({ telegramGroupId, telegramId, monthStart, endDate, excludeDate }) {
            return reportsStore.filter(r => r.telegram_group_id === String(telegramGroupId) && r.telegram_id === String(telegramId) && r.report_date >= monthStart && r.report_date <= endDate && r.report_date !== excludeDate);
        },
        async findMonthReportsForGroup({ telegramGroupId, monthStart, endDate }) {
            return reportsStore.filter(r => r.telegram_group_id === String(telegramGroupId) && r.report_date >= monthStart && r.report_date <= endDate);
        },
        async getSupplement() { return null; },
        async findExemptStatusForGroup() {
            return {
                isCompanyHoliday: false,
                allMembers: [
                    { id: 'e1', telegram_id: '101', full_name: 'Trang TVV t2', position: 'Tư vấn' },
                    { id: 'e2', telegram_id: '102', full_name: 'Huệ', position: 'Tư vấn' }
                ],
                workingMembers: [
                    { id: 'e1', telegram_id: '101', full_name: 'Trang TVV t2', position: 'Tư vấn' },
                    { id: 'e2', telegram_id: '102', full_name: 'Huệ', position: 'Tư vấn' }
                ],
                exemptedMembers: []
            };
        },
        async getEmployeeKpi() { return null; },
        async listEmployeeKpis() { return []; },
        async tryClaimCronRun({ telegramGroupId, jobType, reportDate }) {
            const k = `${telegramGroupId}:${jobType}:${reportDate}`;
            if (claimedKeys.has(k)) return false;
            claimedKeys.add(k);
            return true;
        }
    };

    const mockBot = {
        telegram: {
            async editMessageText(chatId, messageId, _inlineId, text) {
                editedMessages.push({ chatId, messageId, text });
            }
        }
    };

    const service = createBranchReportService({
        repository: repo,
        sendMessageToRoleGroup: async (_bot, groupId, _role, text) => {
            nextMsgId += 1;
            sentMessages.push({ groupId, messageId: nextMsgId, text });
            return { message_id: nextMsgId };
        }
    });

    await service.submitReport({
        telegramGroupId: '-5415333881',
        telegramUserId: '101',
        payload: {
            report_date: '2026-12-09',
            staff_name: 'Trang TVV t2',
            position: 'Tư vấn',
            form_values: { don_moi: '2', don_cu: '1', ds_moi: '11260000', ds_cu: '0', ds_khach_1_lan: '1260000', ds_khach_lieu_trinh: '10000000' }
        },
        bot: mockBot
    });

    await service.submitReport({
        telegramGroupId: '-5415333881',
        telegramUserId: '102',
        payload: {
            report_date: '2026-12-09',
            staff_name: 'Huệ',
            position: 'Tư vấn',
            form_values: { don_moi: '1', don_cu: '1', ds_moi: '5000000', ds_cu: '2000000', ds_khach_1_lan: '7000000', ds_khach_lieu_trinh: '0' }
        },
        bot: mockBot
    });

    await service.sendDailySummary({
        telegramGroupId: '-5415333881',
        reportDate: '2026-12-09',
        bot: mockBot,
        force: false
    });

    // Chỉ gửi đúng 1 tin nhắn mới; các lần sau đều cập nhật tại chỗ trên cùng 1 tin nhắn
    assert.equal(sentMessages.length, 1);
    assert.equal(editedMessages.length, 2);
    const latestText = editedMessages[editedMessages.length - 1].text;
    assert.match(latestText, /BCDS TỔNG/);
    assert.match(latestText, /1\. TOÀN CS — HÔM NAY/);
    assert.match(latestText, /2\. LK THÁNG/);
    assert.match(latestText, /3\. TỪNG NV/);
    assert.match(latestText, /Trang TVV t2/);
    assert.match(latestText, /Huệ/);
    assert.match(latestText, /18,26tr/);
});

test('Nhóm 66 BCDS: chỉ thành viên đã gán vai trò REPORTER/APPROVER mới được nộp báo cáo', async () => {
    const repo = {
        async findGroupByTelegramId(id) {
            return { telegram_group_id: String(id), group_name: '66. BCDS MEDITECH', bot_role: 'branch_report' };
        },
        async getConfig() { return normalizeConfig(null); },
        async findEmployeeByTelegramIdInGroup() { return null; },
        async getMemberRoleStatus(_grp, tgId) {
            if (String(tgId) === '101') {
                return {
                    hasConfiguredRoles: true,
                    memberRoleRow: { role: 'REPORTER', display_name: 'Trang TVV t2', position: 'Tư vấn' }
                };
            }
            if (String(tgId) === '202') {
                return {
                    hasConfiguredRoles: true,
                    memberRoleRow: { role: 'VIEWER', display_name: 'Người xem', position: '' }
                };
            }
            return { hasConfiguredRoles: true, memberRoleRow: null };
        },
        async findReportByUserAndDate() { return null; },
        async upsertDailyReport(data) {
            return { id: 'r-role-ok', staff_name: data.staffName, position: data.position, ...data };
        },
        async findMonthReportsForUser() { return []; },
        async getEmployeeKpi() { return null; }
    };

    const service = createBranchReportService({ repository: repo, sendMessageToRoleGroup: null });
    const payload = {
        report_date: '2026-12-09',
        form_values: { don_moi: '1', don_cu: '0', ds_moi: '5000000', ds_cu: '0', ds_khach_1_lan: '5000000', ds_khach_lieu_trinh: '0' }
    };

    // Chưa được gán vai trò -> từ chối 403
    const deniedUnassigned = await service.submitReport({ telegramGroupId: '-5415333881', telegramUserId: '999999991', payload });
    assert.equal(deniedUnassigned.ok, false);
    assert.equal(deniedUnassigned.status, 403);

    // Vai trò VIEWER -> từ chối 403
    const deniedViewer = await service.submitReport({ telegramGroupId: '-5415333881', telegramUserId: '202', payload });
    assert.equal(deniedViewer.ok, false);
    assert.equal(deniedViewer.status, 403);

    // Vai trò REPORTER -> được phép và tự lấy tên Trang TVV t2 từ vai trò đã gán
    const allowedReporter = await service.submitReport({ telegramGroupId: '-5415333881', telegramUserId: '101', payload });
    assert.equal(allowedReporter.ok, true);
    assert.equal(allowedReporter.report.staff_name, 'Trang TVV t2');
    assert.equal(allowedReporter.report.position, 'Tư vấn');
});
