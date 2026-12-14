/**
 * Bộ tự động kiểm toán & quét 5 lớp rủi ro doanh số (Self-Audit Engine).
 *
 * Tự động phát hiện:
 *   1. Phiếu trùng trong cùng ngày (cùng 5 số cuối SĐT + cùng số tiền thực thu)
 *   2. Lệch tổng Chia DS cá nhân ≠ Thực thu sau VAT
 *   3. Tên nhân sự bất thường / nghi là tên dịch vụ (GB, TC mặt, PC, Đc. mặt...)
 *   4. Phiếu có tiền nhưng bị kẹt PENDING hoặc chưa đồng bộ Google Sheet
 *   5. Lệch công thức Bill ≠ Thực thu + Nợ
 */
import { computeNetRevenueAfterVat, parsePaymentBreakdown, parseRevenueSplits } from '../domain/sales-rules.js';

const NON_STAFF_PATTERN = /^(?:gb|pc|tc\s*mặt|tc\s*mat|đc\.?\s*mặt|dc\.?\s*mat|pv\s*-\s*seo|phúc\s*cơ|đức\s*c3|đỗ\s*mắt)$/i;

export function analyzeSalesRecordsForRisks(records = []) {
    const duplicates = [];
    const splitMismatches = [];
    const nonStaffNames = [];
    const stuckOrUnsynced = [];
    const balanceMismatches = [];

    const seenDayPhonePaid = new Map();

    for (const r of records) {
        const bill = Number(r.bill_amount) || 0;
        const paid = Number(r.paid_amount) || 0;
        const debt = Number(r.debt_amount) || 0;
        if (bill <= 0 && paid <= 0) continue;

        const d = String(r.record_date || '').slice(0, 10);
        const cust = r.customer_name || 'Chưa rõ';
        const row = r.sales_sheet_row_number || null;

        if (r.approval_status !== 'APPROVED') {
            stuckOrUnsynced.push({ reason: `Chưa duyệt (${r.approval_status})`, d, cust, paid, id: r.id });
            continue;
        }
        if (r.sales_sheet_id && !row) {
            stuckOrUnsynced.push({ reason: 'Đã duyệt nhưng chưa có dòng trên Sheet', d, cust, paid, id: r.id });
        }

        const pb = parsePaymentBreakdown(r.payment_breakdown, paid);
        const net = computeNetRevenueAfterVat(paid, pb);
        const splits = parseRevenueSplits(r.revenue_splits, r.consultant, net);
        const splitSum = splits.reduce((acc, s) => acc + (Number(s.amount) || 0), 0);

        if (Math.abs(splitSum - net) > 1) {
            splitMismatches.push({ d, row, cust, paid, vat: pb.vat_amount || 0, net, splitSum, diff: splitSum - net, id: r.id });
        }

        if (bill > 0 && Math.abs(bill - paid - debt) > 1) {
            balanceMismatches.push({ d, row, cust, bill, paid, debt, diff: bill - paid - debt, id: r.id });
        }

        for (const s of splits) {
            const nm = String(s.name || '').trim();
            if (nm && NON_STAFF_PATTERN.test(nm)) {
                nonStaffNames.push({ d, row, cust, name: nm, amount: s.amount, id: r.id });
            }
        }

        const digits = String(r.phone || '').replace(/\D/g, '');
        if (digits.length >= 5 && paid > 0) {
            const dk = `${d}|${digits.slice(-5)}|${paid}`;
            if (seenDayPhonePaid.has(dk)) {
                duplicates.push({ d, cust, phone: r.phone, paid, rows: [seenDayPhonePaid.get(dk), row], id: r.id });
            } else {
                seenDayPhonePaid.set(dk, row);
            }
        }
    }

    const totalIssues = duplicates.length + splitMismatches.length + nonStaffNames.length + stuckOrUnsynced.length + balanceMismatches.length;
    return {
        checkedCount: records.length,
        totalIssues,
        duplicates,
        splitMismatches,
        nonStaffNames,
        stuckOrUnsynced,
        balanceMismatches
    };
}

export function formatSalesAuditAlertHtml(period, report, escapeHtml = s => String(s || '')) {
    if (!report || report.totalIssues === 0) return '';
    const esc = escapeHtml;
    const fmt = n => Number(n || 0).toLocaleString('vi-VN') + 'đ';
    const lines = [
        `🚨 <b>CẢNH BÁO TỰ ĐỘNG KIỂM TOÁN DOANH SỐ (${esc(period)})</b>`,
        `Phát hiện <b>${report.totalIssues}</b> điểm bất thường trên tổng ${report.checkedCount} phiếu:`
    ];
    if (report.duplicates.length) {
        lines.push('', `🔁 <b>Nghi trùng phiếu trong ngày (${report.duplicates.length}):</b>`);
        report.duplicates.slice(0, 8).forEach(x => lines.push(`• ${x.d} · ${esc(x.cust)} (${fmt(x.paid)}) — dòng ${x.rows.join(' & ')}`));
    }
    if (report.splitMismatches.length) {
        lines.push('', `⚖️ <b>Lệch Chia DS ≠ Thực thu sau VAT (${report.splitMismatches.length}):</b>`);
        report.splitMismatches.slice(0, 8).forEach(x => lines.push(`• ${x.d} · ${esc(x.cust)} (dòng ${x.row || '?'}) — Sau VAT ${fmt(x.net)} vs Chia ${fmt(x.splitSum)} (lệch ${x.diff > 0 ? '+' : ''}${fmt(x.diff)})`));
    }
    if (report.nonStaffNames.length) {
        lines.push('', `🏷️ <b>Tên không phải nhân sự thật (${report.nonStaffNames.length}):</b>`);
        report.nonStaffNames.slice(0, 8).forEach(x => lines.push(`• ${x.d} · ${esc(x.cust)} — "${esc(x.name)}" (${fmt(x.amount)})`));
    }
    if (report.stuckOrUnsynced.length) {
        lines.push('', `⏳ <b>Phiếu kẹt / chưa lên Sheet (${report.stuckOrUnsynced.length}):</b>`);
        report.stuckOrUnsynced.slice(0, 8).forEach(x => lines.push(`• ${x.d} · ${esc(x.cust)} (${fmt(x.paid)}) — ${esc(x.reason)}`));
    }
    if (report.balanceMismatches.length) {
        lines.push('', `🧮 <b>Lệch Bill ≠ Thực thu + Nợ (${report.balanceMismatches.length}):</b>`);
        report.balanceMismatches.slice(0, 8).forEach(x => lines.push(`• ${x.d} · ${esc(x.cust)} — Bill ${fmt(x.bill)} vs Thu ${fmt(x.paid)} + Nợ ${fmt(x.debt)}`));
    }
    lines.push('', '<i>Hệ thống tự động quét 21:30 hằng ngày để phát hiện sớm sai lệch.</i>');
    return lines.join('\n');
}

export async function runMonthlySalesIntegrityAudit({ pool, period }) {
    const targetPeriod = period || new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7);
    const start = `${targetPeriod}-01`;
    const res = await pool.query(
        `SELECT cr.id, cr.record_date::text AS record_date, cr.customer_name, cr.phone,
                cr.bill_amount, cr.paid_amount, cr.debt_amount, cr.consultant,
                cr.payment_breakdown, cr.revenue_splits, cr.approval_status,
                cr.sales_sheet_row_number, tg.sales_sheet_id
         FROM public.customer_records cr
         LEFT JOIN public.telegram_groups tg ON tg.id = cr.group_id
         WHERE cr.record_date >= $1::date
           AND cr.record_date < ($1::date + INTERVAL '1 month')
           AND cr.workflow_stage IS DISTINCT FROM 'DELETED'
         ORDER BY cr.record_date ASC, cr.sales_sheet_row_number ASC NULLS LAST`,
        [start]
    );
    return { period: targetPeriod, ...analyzeSalesRecordsForRisks(res.rows) };
}
