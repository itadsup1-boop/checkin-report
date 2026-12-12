/**
 * Nghiệp vụ đối soát chênh lệch giữa Báo cáo Xét duyệt (Bot) và Báo cáo Doanh số (Kế toán).
 * Thuần JS — không import pg/express/telegraf/Google API.
 */

import { normalizeStaffName } from './sales-rules.js';

export const RECONCILE_STATUS = {
    MATCHED: 'MATCHED',
    DIFF_AMOUNT: 'DIFF_AMOUNT',
    DIFF_DATE: 'DIFF_DATE',
    ONLY_BOT: 'ONLY_BOT',
    ONLY_ACCOUNTING: 'ONLY_ACCOUNTING'
};

export function normalizePhoneTail(phone) {
    const digits = String(phone || '').replace(/\D/g, '');
    return digits.length >= 5 ? digits.slice(-5) : digits;
}

export function normalizeDateKey(raw) {
    const s = String(raw || '').trim();
    const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
    if (dmy) {
        const y = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
        return `${dmy[1].padStart(2, '0')}/${dmy[2].padStart(2, '0')}/${y}`;
    }
    const ymd = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (ymd) return `${ymd[3]}/${ymd[2]}/${ymd[1]}`;
    return s;
}

function sameCustomer(a, b) {
    if (a.phoneTail && b.phoneTail && a.phoneTail === b.phoneTail) return true;
    if (a.nameKey && b.nameKey) {
        if (a.nameKey === b.nameKey) return true;
        if (a.nameKey.length >= 5 && b.nameKey.length >= 5) {
            if (a.nameKey.endsWith(` ${b.nameKey}`) || b.nameKey.endsWith(` ${a.nameKey}`)) return true;
        }
    }
    return false;
}

function normalizeRow(row) {
    return {
        rowNumber: Number(row.rowNumber) || 0,
        date: normalizeDateKey(row.date),
        customerName: String(row.customerName || '').trim(),
        nameKey: normalizeStaffName(row.customerName),
        phone: String(row.phone || '').trim(),
        phoneTail: normalizePhoneTail(row.phone),
        service: String(row.service || '').trim(),
        bill: Math.round(Number(row.bill) || 0),
        paid: Math.round(Number(row.paid) || 0),
        debt: Math.round(Number(row.debt) || 0)
    };
}

/** So khớp 2 chiều giữa danh sách dòng Xét duyệt (Bot) và danh sách dòng Doanh số (Kế toán). */
export function reconcileSalesRows(rawBotRows = [], rawAcctRows = [], { minDiffVnd = 0 } = {}) {
    const botRows = rawBotRows.map(normalizeRow).filter(r => r.customerName || r.paid > 0 || r.bill > 0);
    const acctRows = rawAcctRows.map(normalizeRow).filter(r => r.customerName || r.paid > 0 || r.bill > 0);
    const usedAcct = new Set();
    const items = [];

    // Vòng 1: ưu tiên khớp cùng Ngày + cùng SĐT (5 số cuối) hoặc Tên KH
    // Vòng 2: nếu chưa khớp cùng ngày, thử khớp cùng KH khác ngày (phát hiện lệch ngày nhập)
    const botMatched = new Map();
    for (let bi = 0; bi < botRows.length; bi++) {
        const b = botRows[bi];
        const ai = acctRows.findIndex((a, idx) => !usedAcct.has(idx) && a.date === b.date && sameCustomer(b, a));
        if (ai !== -1) {
            usedAcct.add(ai);
            botMatched.set(bi, ai);
        }
    }
    for (let bi = 0; bi < botRows.length; bi++) {
        if (botMatched.has(bi)) continue;
        const b = botRows[bi];
        const ai = acctRows.findIndex((a, idx) => !usedAcct.has(idx) && sameCustomer(b, a));
        if (ai !== -1) {
            usedAcct.add(ai);
            botMatched.set(bi, ai);
        }
    }

    for (let bi = 0; bi < botRows.length; bi++) {
        const b = botRows[bi];
        if (botMatched.has(bi)) {
            const a = acctRows[botMatched.get(bi)];
            const diffPaid = b.paid - a.paid;
            const diffBill = b.bill - a.bill;
            const dateDiff = b.date !== a.date;
            const moneyDiff = Math.abs(diffPaid) > minDiffVnd || Math.abs(diffBill) > minDiffVnd;
            const status = moneyDiff
                ? RECONCILE_STATUS.DIFF_AMOUNT
                : (dateDiff ? RECONCILE_STATUS.DIFF_DATE : RECONCILE_STATUS.MATCHED);
            items.push({
                status,
                date: b.date || a.date,
                acctDate: a.date,
                customerName: b.customerName || a.customerName,
                phone: b.phone || a.phone,
                service: b.service || a.service,
                botRow: b.rowNumber,
                acctRow: a.rowNumber,
                botBill: b.bill,
                acctBill: a.bill,
                botPaid: b.paid,
                acctPaid: a.paid,
                diffPaid,
                diffBill,
                note: status === RECONCILE_STATUS.MATCHED
                    ? 'Khớp hoàn toàn'
                    : (moneyDiff
                        ? `Lệch thực thu ${diffPaid >= 0 ? '+' : ''}${diffPaid.toLocaleString('vi-VN')}đ${dateDiff ? ` (ngày Bot ${b.date} vs KT ${a.date})` : ''}`
                        : `Khớp tiền nhưng lệch ngày (Bot ${b.date} vs KT ${a.date})`)
            });
        } else {
            items.push({
                status: RECONCILE_STATUS.ONLY_BOT,
                date: b.date,
                acctDate: '',
                customerName: b.customerName,
                phone: b.phone,
                service: b.service,
                botRow: b.rowNumber,
                acctRow: 0,
                botBill: b.bill,
                acctBill: 0,
                botPaid: b.paid,
                acctPaid: 0,
                diffPaid: b.paid,
                diffBill: b.bill,
                note: 'Có bên Xét duyệt (Bot) — Kế toán chưa nhập vào Doanh số'
            });
        }
    }

    for (let ai = 0; ai < acctRows.length; ai++) {
        if (usedAcct.has(ai)) continue;
        const a = acctRows[ai];
        items.push({
            status: RECONCILE_STATUS.ONLY_ACCOUNTING,
            date: a.date,
            acctDate: a.date,
            customerName: a.customerName,
            phone: a.phone,
            service: a.service,
            botRow: 0,
            acctRow: a.rowNumber,
            botBill: 0,
            acctBill: a.bill,
            botPaid: 0,
            acctPaid: a.paid,
            diffPaid: -a.paid,
            diffBill: -a.bill,
            note: 'Có bên Doanh số (KT) — Nhân viên chưa nộp Form Xét duyệt'
        });
    }

    const order = {
        [RECONCILE_STATUS.DIFF_AMOUNT]: 0,
        [RECONCILE_STATUS.ONLY_BOT]: 1,
        [RECONCILE_STATUS.ONLY_ACCOUNTING]: 2,
        [RECONCILE_STATUS.DIFF_DATE]: 3,
        [RECONCILE_STATUS.MATCHED]: 4
    };
    const toIsoSort = dmy => {
        const m = String(dmy || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
        return m ? `${m[3]}-${m[2]}-${m[1]}` : String(dmy || '');
    };
    // Ưu tiên ngày gần nhất ở phía trên, cùng ngày xếp các dòng lệch lên trước
    items.sort((x, y) => toIsoSort(y.date).localeCompare(toIsoSort(x.date)) || (order[x.status] - order[y.status]));

    const botTotalPaid = botRows.reduce((s, r) => s + r.paid, 0);
    const acctTotalPaid = acctRows.reduce((s, r) => s + r.paid, 0);
    const counts = {
        totalBot: botRows.length,
        totalAcct: acctRows.length,
        matched: items.filter(i => i.status === RECONCILE_STATUS.MATCHED).length,
        diffAmount: items.filter(i => i.status === RECONCILE_STATUS.DIFF_AMOUNT).length,
        diffDate: items.filter(i => i.status === RECONCILE_STATUS.DIFF_DATE).length,
        onlyBot: items.filter(i => i.status === RECONCILE_STATUS.ONLY_BOT).length,
        onlyAcct: items.filter(i => i.status === RECONCILE_STATUS.ONLY_ACCOUNTING).length
    };
    const issueCount = counts.diffAmount + counts.diffDate + counts.onlyBot + counts.onlyAcct;

    return {
        items,
        summary: {
            ...counts,
            issueCount,
            botTotalPaid,
            acctTotalPaid,
            totalDiffPaid: botTotalPaid - acctTotalPaid
        }
    };
}

const fmtVnd = n => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')}đ`;

/** Dựng tin nhắn Telegram HTML tóm tắt kết quả đối soát chênh lệch. */
export function buildReconcileTelegramHtml(report, { escapeHtml, title = 'ĐỐI SOÁT XÉT DUYỆT ↔ DOANH SỐ', sourceTab = 'DT chi tiết ngày', botTab = 'DT TỰ ĐỘNG (BOT)', mentions = '' }) {
    const s = report.summary;
    const headerIcon = s.issueCount === 0 ? '✅' : '⚖️';
    const diffSign = s.totalDiffPaid > 0 ? '+' : '';
    const lines = [
        `${headerIcon} <b>${escapeHtml(title)}</b>`,
        `📄 <i>So khớp: ${escapeHtml(botTab)} ↔ ${escapeHtml(sourceTab)}</i>`,
        '————————————',
        `• <b>Tổng Thực thu Xét duyệt (Bot):</b> ${fmtVnd(s.botTotalPaid)} (${s.totalBot} đơn)`,
        `• <b>Tổng Thực thu Doanh số (KT):</b> ${fmtVnd(s.acctTotalPaid)} (${s.totalAcct} đơn)`,
        `• <b>Chênh lệch tổng:</b> <b>${diffSign}${fmtVnd(s.totalDiffPaid)}</b>`,
        '————————————',
        `✅ Khớp: <b>${s.matched}</b> | ⚠️ Lệch tiền: <b>${s.diffAmount}</b> | 🕒 Lệch ngày: <b>${s.diffDate}</b>`,
        `❌ Thiếu bên KT: <b>${s.onlyBot}</b> | ❌ Thiếu bên Xét duyệt: <b>${s.onlyAcct}</b>`
    ];

    const issues = report.items.filter(i => i.status !== RECONCILE_STATUS.MATCHED);
    if (issues.length > 0) {
        lines.push('', '<b>🔎 Chi tiết chênh lệch nổi bật:</b>');
        for (const item of issues.slice(0, 10)) {
            const tag = item.status === RECONCILE_STATUS.DIFF_AMOUNT ? '⚠️ Lệch tiền'
                : item.status === RECONCILE_STATUS.ONLY_BOT ? '❌ KT chưa nhập'
                : item.status === RECONCILE_STATUS.ONLY_ACCOUNTING ? '❌ NV chưa nộp'
                : '🕒 Lệch ngày';
            lines.push(`• [${tag}] <b>${escapeHtml(item.date)}</b> · ${escapeHtml(item.customerName)} — Bot: ${fmtVnd(item.botPaid)} | KT: ${fmtVnd(item.acctPaid)}`);
        }
        if (issues.length > 10) {
            lines.push(`<i>... và còn ${issues.length - 10} dòng khác trên tab "ĐỐI SOÁT CHÊNH LỆCH (BOT)".</i>`);
        }
    } else {
        lines.push('', '🎉 <b>Toàn bộ dữ liệu giữa Xét duyệt và Doanh số đều khớp 100%!</b>');
    }

    lines.push('', '📊 Xem bảng chi tiết từng dòng tại tab <b>ĐỐI SOÁT CHÊNH LỆCH (BOT)</b> trên Google Sheet.');
    if (mentions) lines.push(mentions);
    return lines.join('\n');
}
