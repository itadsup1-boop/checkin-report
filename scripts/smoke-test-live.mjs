/**
 * Real-DB & Google Sheet Contract Smoke Test (100% Read-Only — không ghi DB, không gửi tin Telegram).
 * Chạy lệnh: npm run test:smoke-live
 *
 * Mục tiêu: Chặn tận gốc các lỗi sai tên cột, sai constraint, lệch dữ liệu Google Sheet,
 * hoặc lỗi render PNG trước khi restart PM2 lên live.
 */

import 'dotenv/config';
import assert from 'node:assert/strict';
import { Telegraf } from 'telegraf';
import db from '../packages/database/index.js';
import { getDocById } from '../apps/bot/sheetManager.js';
import { createTelesaleRepository } from '../domains/telesale/infrastructure/postgres/telesale-repository.js';
import { createTelesaleMonthlySheetReader, mergeMonthlyRowsWithSheet } from '../domains/telesale/infrastructure/google-sheet/telesale-monthly-sheet-reader.js';
import { createTelesaleLeadShareReader } from '../domains/telesale/infrastructure/google-sheet/telesale-lead-share-reader.js';
import { createUnifiedReportAggregator } from '../domains/telesale/application/unified-report-aggregator.js';
import { renderTeamTelesaleReportImage, renderPersonalTelesaleReportImage } from '../domains/telesale/infrastructure/image/telesale-report-card-image.js';

const checks = [];
async function runCheck(name, fn) {
    const t0 = Date.now();
    try {
        const detail = await fn();
        checks.push({ name, ok: true, ms: Date.now() - t0, detail: detail || 'OK' });
        console.log(`✅ [PASS] ${name} (${Date.now() - t0}ms)${detail ? ` — ${detail}` : ''}`);
    } catch (err) {
        checks.push({ name, ok: false, ms: Date.now() - t0, error: err.message });
        console.error(`❌ [FAIL] ${name} — ${err.message}`);
    }
}

// 1. Kiểm tra schema & constraint các bảng cốt lõi
await runCheck('DB Schema Contract (tk_check_ins, branch_daily_reports, personal_dm_report_rules, memberships)', async () => {
    const colCheck = await db.query(`
        SELECT table_name, column_name
        FROM information_schema.columns
        WHERE (table_name = 'tk_check_ins' AND column_name IN ('check_in_time', 'checkout_time'))
           OR (table_name = 'branch_daily_reports' AND column_name IN ('staff_name', 'form_values', 'computed_values'))
           OR (table_name = 'personal_dm_report_rules' AND column_name IN ('recipient_telegram_id', 'source_group_id', 'report_type', 'content_options'))
           OR (table_name = 'tk_penalties' AND column_name IN ('violation_type', 'late_minutes', 'amount', 'reason'))
    `);
    assert.ok(colCheck.rows.length >= 13, `Thiếu cột cốt lõi (tìm thấy ${colCheck.rows.length})`);

    const cRes = await db.query(
        "SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'employee_group_memberships_status_check'"
    );
    assert.ok(cRes.rows[0]?.def?.includes('PAUSED'), 'Constraint employee_group_memberships phải hỗ trợ PAUSED');
    return `${colCheck.rows.length} cột chuẩn + constraint PAUSED OK`;
});

// 2. Kiểm tra UnifiedReportAggregator — Telesale + Google Sheet BC Tele T12/26
const baseRepo = createTelesaleRepository({ pool: db });
const monthlyReader = createTelesaleMonthlySheetReader({ getDocById });
const syncedRepo = {
    ...baseRepo,
    async getMonthlyEmployeeSummary(params) {
        const dbRows = await baseRepo.getMonthlyEmployeeSummary(params);
        const cfg = await baseRepo.getFormConfig(params.telegramGroupId);
        const src = cfg?.features?.monthly_source_sheet;
        if (src?.spreadsheet_id) {
            const [y, m] = String(params.toDate || params.fromDate).split('-').map(Number);
            const sheetData = await monthlyReader.readMonthlySummary({
                spreadsheetId: src.spreadsheet_id,
                year: y,
                month: m,
                tabPattern: src.tab_pattern
            });
            if (sheetData?.rows?.length) {
                return mergeMonthlyRowsWithSheet({ dbRows, sheetRows: sheetData.rows, nameAliases: src.name_aliases });
            }
        }
        return dbRows;
    }
};
const leadShareReader = createTelesaleLeadShareReader({ getDocById });
const aggregator = createUnifiedReportAggregator({
    pool: db,
    telesaleRepository: syncedRepo,
    leadShareReader
});

let teamSnap = null;
await runCheck('Unified Telesale Snapshot + Live Sheet Sync (BC Tele T12/26)', async () => {
    teamSnap = await aggregator.getTelesaleTeamSnapshot({ telegramGroupId: '-5400720656' });
    assert.equal(teamSnap.sheetSynced, true, 'Phải đồng bộ thành công từ Google Sheet BC Tele T12/26');
    const hasGarbage = teamSnap.teamData.monthRows.some(r => String(r.name).trim() === '.');
    assert.equal(hasGarbage, false, 'Không được dính dòng test rác "." trong tổng tháng');
    assert.ok(teamSnap.teamData.monthTotals.soNhan > 0, 'Tổng số nhận tháng phải > 0');
    return `Nhận=${teamSnap.teamData.monthTotals.soNhan}, Tới=${teamSnap.teamData.monthTotals.tongToi} (${teamSnap.teamData.monthTeamRate}%), DS=${teamSnap.teamData.monthTotals.tongDs.toLocaleString('vi-VN')}đ`;
});

// 3. Kiểm tra Unified Branch Sales Snapshot (66. BCDS MEDITECH)
await runCheck('Unified Branch Sales Snapshot (66. BCDS MEDITECH)', async () => {
    const snap = await aggregator.getBranchSalesSnapshot({ telegramGroupId: '-5415333881' });
    assert.ok(snap.month.rows.length > 0, 'Phải có dữ liệu lũy kế tháng của 66. BCDS MEDITECH');
    return `${snap.month.rows.length} nhân sự · ${snap.month.totalC} khách · ${snap.month.totalRev.toLocaleString('vi-VN')}đ`;
});

// 4. Kiểm tra Unified Attendance & Violations Snapshot
await runCheck('Unified Attendance & Violations Snapshot', async () => {
    const att = await aggregator.getAttendanceSnapshot({ telegramGroupId: '-1002224124601' });
    const viol = await aggregator.getViolationsSnapshot({
        telegramGroupId: '-5400720656',
        reportType: 'telesale_team',
        workingToday: teamSnap?.workingToday || []
    });
    assert.ok(Array.isArray(att.worked) && Array.isArray(att.missing));
    assert.ok(Array.isArray(viol.penalties) && Array.isArray(viol.leadShareLimits));
    return `Meditech: ${att.worked.length} đi làm / ${att.missing.length} chưa CC · Tele giới hạn chia số: ${viol.leadShareLimits.length}`;
});

// 5. Kiểm tra đọc Google Sheet Thông báo chia số (gid=20261203)
await runCheck('Google Sheet Lead Share & Generic Reader (gid=20261203)', async () => {
    const res = await leadShareReader.readGenericSheetNotification({
        sheetUrl: 'https://docs.google.com/spreadsheets/d/1kb3wyvfLGyU7AScGAvMRiSMZq8pvWVSkPNJJhdj9VHs/edit?gid=20261203#gid=20261203',
        displayDate: teamSnap?.vn?.displayDate || '07/12/2026',
        mode: 'AUTO_TODAY_ROW'
    });
    assert.ok(res.message.includes('Cập nhật lúc:'), 'Phải có dòng thời gian cập nhật');
    return `Tab="${res.tabTitle}", ${res.message.length} ký tự`;
});

// 6. Kiểm tra render PNG (Team 2 bảng + Cá nhân)
await runCheck('PNG Render (Team 2 Tables + Personal Card)', async () => {
    const [teamPng, personalPng] = await Promise.all([
        renderTeamTelesaleReportImage({
            dateStr: teamSnap.vn.displayDate,
            monthLabel: teamSnap.vn.monthLabel,
            ...teamSnap.teamData
        }),
        renderPersonalTelesaleReportImage({
            displayName: 'Hoàng Bá Sơn',
            dateStr: teamSnap.vn.displayDate,
            monthLabel: teamSnap.vn.monthLabel,
            hasToday: true,
            today: { soNhan: 5, toiMoi: 1, toiCu: 0, tongToi: 1, lichHen: 1, lichMai: 1, tongBong: 0, tongDs: 10000000 },
            month: { soNhan: 42, toiMoi: 2, toiCu: 1, tongToi: 3, lichHen: 3, lichMai: 6, tongBong: 0, tongDs: 68000000 },
            reportDays: 6
        })
    ]);
    assert.equal(teamPng.subarray(0, 4).toString('hex'), '89504e47');
    assert.equal(personalPng.subarray(0, 4).toString('hex'), '89504e47');
    return `Team=${Math.round(teamPng.length / 1024)}KB, Personal=${Math.round(personalPng.length / 1024)}KB`;
});

// 7. Kiểm tra cấu hình Bot Telegram (tên hiển thị)
await runCheck('Telegram Bot Identity (Trợ Lí Cá Nhân)', async () => {
    const bot = new Telegraf(process.env.TELEGRAM_BOT_TOKEN);
    const nameObj = await bot.telegram.callApi('getMyName', {});
    assert.equal(nameObj?.name, 'Trợ Lí Cá Nhân', `Tên bot hiện tại: ${nameObj?.name}`);
    return `name="${nameObj.name}"`;
});

const failed = checks.filter(c => !c.ok);
console.log(`\n=== SMOKE TEST SUMMARY: ${checks.length - failed.length}/${checks.length} PASS ===`);
process.exit(failed.length > 0 ? 1 : 0);
