/**
 * Quy tắc so sánh thay đổi (audit diff) & kiểm tra quyền tự sửa phiếu xét duyệt.
 * Tầng domain thuần — không import Express / PG / Telegraf.
 */

import { fmtVnd } from './sales-rules.js';

function normText(s) {
    return String(s || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

function parseJsonSafe(val, fallback) {
    if (!val) return fallback;
    if (typeof val === 'object') return val;
    try { return JSON.parse(val); } catch { return fallback; }
}

function formatPaymentSummary(raw) {
    const pb = parseJsonSafe(raw, {});
    const parts = [];
    if (Number(pb.cash) > 0) parts.push(`TM: ${fmtVnd(pb.cash)}`);
    if (Number(pb.card) > 0) parts.push(`Quẹt: ${fmtVnd(pb.card)}`);
    if (Number(pb.transfer_company) > 0) parts.push(`CK CTY: ${fmtVnd(pb.transfer_company)}`);
    if (Number(pb.transfer_personal) > 0) parts.push(`CK CN: ${fmtVnd(pb.transfer_personal)}`);
    if (Number(pb.installment) > 0) parts.push(`Trả góp: ${fmtVnd(pb.installment)}`);
    if (Number(pb.taxi_fee) > 0) parts.push(`Xe: ${fmtVnd(pb.taxi_fee)}`);
    return parts.join(' · ') || '—';
}

function formatSplitsSummary(raw) {
    const arr = parseJsonSafe(raw, []);
    if (!Array.isArray(arr) || arr.length === 0) return '—';
    const items = arr
        .map(s => ({ name: String(s?.name || '').trim() + (s?.service ? ' · ' + s.service : ''), amount: Number(s?.amount) || 0 }))
        .filter(s => s.name || s.amount > 0);
    if (items.length === 0) return '—';
    return items.map(s => `${s.name || 'NV'}: ${fmtVnd(s.amount)}`).join(' | ');
}

function cleanStr(v) {
    return String(v ?? '').trim();
}

/**
 * So sánh bản ghi trước & sau khi sửa xét duyệt, chỉ giữ các trường thực sự thay đổi.
 */
export function buildCustomerEditDiff(before = {}, after = {}) {
    const changes = [];

    const checkText = (field, label, oldVal, newVal) => {
        const b = cleanStr(oldVal);
        const a = cleanStr(newVal);
        if (b !== a) {
            changes.push({ field, label, before: b || '—', after: a || '—' });
        }
    };

    const checkMoney = (field, label, oldVal, newVal) => {
        const b = Math.round(Number(oldVal) || 0);
        const a = Math.round(Number(newVal) || 0);
        if (b !== a) {
            changes.push({ field, label, before: fmtVnd(b), after: fmtVnd(a) });
        }
    };

    checkText('customer_name', 'Khách hàng', before.customer_name, after.customer_name);
    checkText('customer_type', 'Loại KH', before.customer_type === 'OLD' ? 'Khách cũ' : 'Khách mới', after.customer_type === 'OLD' ? 'Khách cũ' : 'Khách mới');
    checkText('service', 'Dịch vụ', before.service, after.service);
    checkText('doctor_name', 'Bác sĩ', before.doctor_name, after.doctor_name);
    checkText('nurse_ktv', 'KTV', before.nurse_ktv || before.operator, after.nurse_ktv || after.operator);
    checkMoney('bill_amount', 'Tổng bill', before.bill_amount, after.bill_amount);
    checkMoney('paid_amount', 'Thực thu', before.paid_amount, after.paid_amount);
    checkMoney('debt_amount', 'Còn nợ', before.debt_amount, after.debt_amount);
    checkText('debt_due_date', 'Hạn TT nợ', before.debt_due_date, after.debt_due_date);

    const oldPay = formatPaymentSummary(before.payment_breakdown);
    const newPay = formatPaymentSummary(after.payment_breakdown);
    if (oldPay !== newPay) {
        changes.push({ field: 'payment_breakdown', label: 'Hình thức TT', before: oldPay, after: newPay });
    }

    const oldSplit = formatSplitsSummary(before.revenue_splits);
    const newSplit = formatSplitsSummary(after.revenue_splits);
    if (oldSplit !== newSplit) {
        changes.push({ field: 'revenue_splits', label: 'Chia DS', before: oldSplit, after: newSplit });
    }

    checkText('funnel', 'Nguồn/Phễu', before.funnel, after.funnel);
    checkText('warranty', 'Bảo hành', before.warranty, after.warranty);
    checkText('commitment', 'Cam kết', before.commitment, after.commitment);
    checkText('gift', 'Quà tặng', before.gift, after.gift);
    checkText('sales_note', 'Ghi chú', before.sales_note, after.sales_note);

    return { changes };
}

/**
 * Kiểm tra nhân viên có quyền tự sửa phiếu xét duyệt này không:
 * - Admin / APPROVER: sửa được mọi phiếu trong nhóm.
 * - Nhân viên thường: tự sửa phiếu do mình tạo hoặc có tên mình ở Tư vấn / KTV / Chia DS.
 */
export function canStaffEditCustomerRecord({
    record = {},
    telegramId = '',
    memberRole = '',
    isAdmin = false,
    userNames = []
} = {}) {
    if (isAdmin) return true;
    const roleUpper = String(memberRole || '').toUpperCase();
    if (roleUpper === 'APPROVER') return true;

    const uid = String(telegramId || '').trim();
    const creatorTokens = String(record.creator_telegram_id || '')
        .replace(/\s+/g, '')
        .split(',')
        .filter(Boolean);
    if (uid && creatorTokens.includes(uid)) return true;

    const myNormNames = Array.from(new Set(
        (Array.isArray(userNames) ? userNames : [userNames])
            .map(normText)
            .filter(n => n.length >= 2)
    ));
    if (myNormNames.length === 0) return false;

    const splits = parseJsonSafe(record.revenue_splits, []);
    const splitNames = Array.isArray(splits) ? splits.map(s => s?.name) : [];
    const candidateFields = [
        record.consultant,
        record.nurse_ktv,
        record.operator,
        record.approved_by_name,
        ...splitNames
    ].map(normText).filter(Boolean);

    return myNormNames.some(me =>
        candidateFields.some(cand => cand === me || cand.includes(me) || me.includes(cand))
    );
}

/**
 * Chỉ Quản trị viên (APPROVER / Quản trị nhóm Telegram) hoặc Admin mới có quyền xóa phiếu xét duyệt.
 */
export function canAdminDeleteCustomerRecord({
    memberRole = '',
    isAdmin = false,
    isTelegramGroupAdmin = false
} = {}) {
    if (isAdmin || isTelegramGroupAdmin) return true;
    return String(memberRole || '').toUpperCase() === 'APPROVER';
}
