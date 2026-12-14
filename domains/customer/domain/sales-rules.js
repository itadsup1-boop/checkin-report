/**
 * Quy tắc nghiệp vụ cho xét duyệt & đồng bộ bảng Doanh số (`DT chi tiết ngày`).
 * Thuần JS — không import pg/express/telegraf/Google API.
 */

export const APPROVAL_STATUS = {
    PENDING: 'PENDING',
    APPROVED: 'APPROVED',
    REJECTED: 'REJECTED'
};

export const TOUR_TYPES = ['KM', 'KC', 'FAIL'];

/** Tách Google Spreadsheet ID từ URL đầy đủ hoặc trả nguyên nếu đã là ID. */
export function extractSpreadsheetId(raw) {
    if (!raw) return '';
    const text = String(raw).trim();
    const match = text.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    return match ? match[1] : text;
}

/** Chuẩn hoá tên nhân sự để khớp cột trên Sheet (không phân biệt hoa/thường/dấu). */
export function normalizeStaffName(name) {
    return String(name || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

const STAFF_ROLE_TOKENS = new Set([
    'tvv', 'tv', 'tvvt2', 'tvv2', 't2', 'v2', 't1', 'v1', 'ktv',
    'bs', 'bsi', 'bac', 'si', 'cskh', 'sale', 'sales', 'nv', 'uk', 'us', 'mdt'
]);

/** Rút gọn tên gốc (bỏ chức danh TVV/KTV/BS/T2/V2...) để gộp bí danh về đúng cột nhân sự. */
export function extractCoreStaffName(name) {
    const norm = normalizeStaffName(name).replace(/[.\-_/()]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!norm) return '';
    const tokens = norm.split(' ').filter(t => t && !STAFF_ROLE_TOKENS.has(t));
    return tokens.join(' ') || norm;
}

function toNonNegNumber(val) {
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

/** Chuẩn hoá tách hình thức thanh toán (TM / CK CN / CK CTY / Quẹt thẻ / Trả góp). */
export function parsePaymentBreakdown(raw, fallbackPaidAmount = 0) {
    let src = raw;
    if (typeof src === 'string') {
        try { src = JSON.parse(src); } catch { src = {}; }
    }
    if (!src || typeof src !== 'object') src = {};

    const breakdown = {
        cash: toNonNegNumber(src.cash),
        transfer_personal: toNonNegNumber(src.transfer_personal),
        transfer_company: toNonNegNumber(src.transfer_company),
        card: toNonNegNumber(src.card),
        installment: toNonNegNumber(src.installment),
        installment_fee: toNonNegNumber(src.installment_fee),
        deposit: toNonNegNumber(src.deposit),
        taxi_fee: toNonNegNumber(src.taxi_fee),
        discount: toNonNegNumber(src.discount),
        vat_amount: toNonNegNumber(src.vat_amount),
        vat_note: String(src.vat_note || '').trim()
    };

    const sumMethods = breakdown.cash + breakdown.transfer_personal
        + breakdown.transfer_company + breakdown.card + breakdown.installment;

    // Nếu nhân viên dùng form cũ chưa tách hình thức thanh toán, đưa phần Đã TT vào Tiền mặt
    // để công thức THỰC THU trên Sheet không bị bằng 0.
    if (sumMethods === 0 && toNonNegNumber(fallbackPaidAmount) > 0) {
        breakdown.cash = toNonNegNumber(fallbackPaidAmount);
    }

    return breakdown;
}

/** Tính doanh số thực thu sau khi trừ VAT (không âm). */
export function computeNetRevenueAfterVat(paidAmount, rawBreakdown) {
    const paid = toNonNegNumber(paidAmount);
    const pb = parsePaymentBreakdown(rawBreakdown, paid);
    return Math.max(0, paid - pb.vat_amount);
}

/**
 * Khóa cứng: nếu có chia doanh số và thực thu sau VAT > 0 thì tổng tiền chia
 * phải khớp chính xác với Thực thu sau VAT (chống lỗi chia > thực thu hoặc thiếu tiền).
 */
export function validateRevenueSplitsMatchNetPaid(splits, netPaidAfterVat) {
    const net = toNonNegNumber(netPaidAfterVat);
    if (net <= 0 || !Array.isArray(splits) || splits.length === 0) return { ok: true, sum: 0, diff: 0 };
    const sum = splits.reduce((acc, s) => acc + toNonNegNumber(s?.amount), 0);
    const diff = sum - net;
    if (Math.abs(diff) > 1) {
        return {
            ok: false,
            sum,
            diff,
            message: `Tổng tiền Chia DS (${sum.toLocaleString('vi-VN')}đ) không khớp Thực thu sau VAT (${net.toLocaleString('vi-VN')}đ). Vui lòng chỉnh lại cho khớp!`
        };
    }
    return { ok: true, sum, diff: 0 };
}

/** Chuẩn hoá danh sách chia doanh số cho nhiều nhân sự: [{ name, amount }]. */
export function parseRevenueSplits(raw, fallbackConsultant = '', fallbackAmount = 0) {
    let list = raw;
    if (typeof list === 'string') {
        try { list = JSON.parse(list); } catch { list = []; }
    }
    if (!Array.isArray(list)) list = [];

    const merged = new Map();
    const addSplitEntry = (rawName, rawAmount, rawService = '') => {
        const service = String(rawService || '').trim().replace(/\s+/g, ' ');
        const total = toNonNegNumber(rawAmount);
        if (!String(rawName || '').trim() || total <= 0) return;
        const parts = String(rawName).split(/\s*[+/&,]\s*/).map(s => s.trim()).filter(Boolean);
        const names = parts.length > 0 ? parts : [String(rawName).trim()];
        const base = Math.floor(total / names.length);
        const remainder = total - base * names.length;
        names.forEach((name, idx) => {
            const share = base + (idx === 0 ? remainder : 0);
            const key = JSON.stringify([normalizeStaffName(name), service.toLocaleLowerCase('vi')]);
            const existing = merged.get(key);
            if (existing) existing.amount += share;
            else merged.set(key, { name, amount: share, ...(service ? { service } : {}) });
        });
    };

    for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        addSplitEntry(item.name, item.amount, item.service);
    }

    if (merged.size === 0 && String(fallbackConsultant || '').trim() && toNonNegNumber(fallbackAmount) > 0) {
        addSplitEntry(fallbackConsultant, fallbackAmount);
    }

    return Array.from(merged.values());
}

// Preserve header order. A short/full name or role-variant is an alias only if it matches one existing column.
export function staffPlan(headers, records, days) {
    const names = [...headers];
    const keys = names.map(normalizeStaffName);
    const cores = names.map(extractCoreStaffName);
    if (keys.includes('') || new Set(keys).size !== keys.length) throw Error('Cột nhân sự trống hoặc trùng');

    const canonicalHeaderIndex = [];
    const resolveAliasIndex = (name, limit = names.length, allowTwoWordSuffix = true) => {
        const key = normalizeStaffName(name);
        const core = extractCoreStaffName(name);
        const coreWords = core ? core.split(' ') : [];
        const toCanonical = idx => (idx < canonicalHeaderIndex.length ? canonicalHeaderIndex[idx] : idx);

        // 0. Nếu khớp chính xác 1 cột gốc hiện có thì ưu tiên dùng đúng cột đó
        const exact = keys.indexOf(key);
        if (exact >= 0 && exact < limit) return toCanonical(exact);

        // 1. Khớp cốt lõi tên (VD: "Huệ" -> "Huệ tvv", "Trang TVVT2" -> "Trang TV V2", "Tv Hằng" -> "Hằng TV")
        if (core) {
            const coreMatches = new Set();
            for (let j = 0; j < limit; j++) {
                if (cores[j] && cores[j] === core) coreMatches.add(toCanonical(j));
            }
            if (coreMatches.size === 1) return [...coreMatches][0];
        }
        // 2. Họ tên đầy đủ / tên ghép khớp duy nhất 1 cột gốc
        //    (VD: "Phạm Thị Nguyên" / "Thao Nguyên" -> "Nguyên", "Trần Phương Hoa" -> "Hoa KTV", "Hoàng Đức Toàn" -> "Toàn KTV", "Trung Anh" -> "BS Trung")
        const minWords = allowTwoWordSuffix ? 2 : 3;
        if (coreWords.length >= minWords) {
            const nameMatches = new Set();
            for (let j = 0; j < limit; j++) {
                if (cores[j] && !cores[j].includes(' ') && (core.endsWith(' ' + cores[j]) || core.startsWith(cores[j] + ' '))) {
                    nameMatches.add(toCanonical(j));
                }
            }
            if (nameMatches.size === 1) return [...nameMatches][0];
        }
        // 3. Khớp tiền tố
        const prefixMatches = new Set();
        for (let j = 0; j < limit; j++) {
            if (keys[j].startsWith(key + ' ') || key.startsWith(keys[j] + ' ')) prefixMatches.add(toCanonical(j));
        }
        if (prefixMatches.size === 1) return [...prefixMatches][0];
        return -1;
    };

    for (let j = 0; j < names.length; j++) {
        const earlier = j === 0 ? -1 : resolveAliasIndex(names[j], j, false);
        canonicalHeaderIndex.push(earlier >= 0 ? earlier : j);
    }

    const byDay = Array.from({ length: days }, () => []);
    const byRow = new Map();
    const services = new Map();
    let allocated = 0, difference = 0, exceptions = 0;
    for (const r of records) {
        const rn = Number(r.sales_sheet_row_number);
        if (!Number.isInteger(rn) || rn < 5 || byRow.has(rn) || !byDay[r.day - 1]) throw Error('Thiếu hoặc trùng dòng phiếu');
        const amounts = new Map();
        const netPaid = computeNetRevenueAfterVat(r.paid_amount, r.payment_breakdown);
        let total = 0;
        for (const { name, amount, service } of parseRevenueSplits(r.revenue_splits, r.consultant, netPaid)) {
            const key = normalizeStaffName(name);
            const core = extractCoreStaffName(name);
            let i = resolveAliasIndex(name);
            if (i >= 0 && i < canonicalHeaderIndex.length) i = canonicalHeaderIndex[i];
            if (i < 0) {
                i = names.length;
                names.push(name);
                keys.push(key);
                cores.push(core);
                canonicalHeaderIndex.push(i);
            }
            amounts.set(i, (amounts.get(i) || 0) + amount);
            const legacy = String(r.service || '').trim();
            const label = service || (legacy && !/[+,;|\/\n&]/.test(legacy) ? legacy : 'Chưa tách dịch vụ');
            const code = label.toLocaleLowerCase('vi').replace(/\s+/g, ' ');
            if (!services.has(code)) services.set(code, { label, sums: new Map() });
            const sums = services.get(code).sums;
            sums.set(i, (sums.get(i) || 0) + amount);
            total += amount;
        }
        if (!Number.isFinite(total)) throw Error('Số tiền chia không hợp lệ');
        const delta = total - netPaid;
        if (delta) exceptions++;
        difference += delta;
        allocated += total;
        byRow.set(rn, amounts);
        byDay[r.day - 1].push(rn);
    }
    return { names, byRow, byDay, allocated, difference, exceptions, services };
}

/** Suy ra mã TOUR chuẩn (`KM` / `KC` / `FAIL`) khớp công thức SUMIFS/COUNTIFS của Sheet. */
export function resolveTourType(tourType, customerType) {
    const clean = String(tourType || '').trim().toUpperCase();
    if (TOUR_TYPES.includes(clean)) return clean;
    return String(customerType || '').toUpperCase() === 'OLD' ? 'KC' : 'KM';
}

/** Định dạng ngày YYYY-MM-DD (hoặc Date) sang DD/MM/YYYY cho cột A của Sheet. */
export function formatSheetDateVN(value) {
    if (!value) return '';
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
        const vn = new Date(value.getTime() + 7 * 3600 * 1000);
        const dd = String(vn.getUTCDate()).padStart(2, '0');
        const mm = String(vn.getUTCMonth() + 1).padStart(2, '0');
        return `${dd}/${mm}/${vn.getUTCFullYear()}`;
    }
    const str = String(value).trim();
    const m = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[3]}/${m[2]}/${m[1]}`;
    return str;
}

export const fmtVnd = amount => {
    const n = Math.round(toNonNegNumber(amount));
    if (n === 0) return '0';
    if (n >= 1_000_000) {
        const m = Math.round((n / 1_000_000) * 100) / 100;
        return `${String(m).replace('.', ',')}tr`;
    }
    if (n >= 1_000) {
        const k = Math.round((n / 1_000) * 10) / 10;
        return `${String(k).replace('.', ',')}k`;
    }
    return `${n}đ`;
};

/** Dựng đoạn chi tiết thanh toán + chia doanh số để gắn vào tin nhắn Telegram. */
export function formatSalesDetailsHtml(record, escapeHtml) {
    const pb = parsePaymentBreakdown(record.payment_breakdown ?? record.paymentBreakdown, record.paid_amount ?? record.paidAmount);
    const splits = parseRevenueSplits(record.revenue_splits ?? record.revenueSplits, record.consultant, computeNetRevenueAfterVat(record.paid_amount ?? record.paidAmount, pb));
    const tour = resolveTourType(record.tour_type ?? record.tourType, record.customer_type ?? record.customerType);

    const lines = [];
    const invoice = record.invoice_code ?? record.invoiceCode;
    if (invoice) lines.push(`<b>Số HĐ:</b> ${escapeHtml(invoice)}`);
    lines.push(`<b>TOUR:</b> ${escapeHtml(tour)}`);
    if (record.doctor_name ?? record.doctorName) {
        lines.push(`<b>Bác sĩ:</b> ${escapeHtml(record.doctor_name ?? record.doctorName)}`);
    }
    if (record.nurse_ktv ?? record.nurseKtv) {
        lines.push(`<b>Điều dưỡng/KTV:</b> ${escapeHtml(record.nurse_ktv ?? record.nurseKtv)}`);
    }
    if (record.tele_name ?? record.teleName) {
        lines.push(`<b>Tele:</b> ${escapeHtml(record.tele_name ?? record.teleName)}`);
    }

    const payParts = [];
    if (pb.cash > 0) payParts.push(`TM: ${fmtVnd(pb.cash)}`);
    if (pb.transfer_personal > 0) payParts.push(`CK CN: ${fmtVnd(pb.transfer_personal)}`);
    if (pb.transfer_company > 0) payParts.push(`CK CTY: ${fmtVnd(pb.transfer_company)}`);
    if (pb.card > 0) payParts.push(`Thẻ: ${fmtVnd(pb.card)}`);
    if (pb.installment > 0) payParts.push(`Trả góp: ${fmtVnd(pb.installment)}`);
    if (payParts.length > 0) {
        lines.push(`<b>Hình thức TT:</b> ${payParts.join(' · ')}`);
    }
    if (pb.vat_amount > 0) {
        const netAfterVat = Math.max(0, toNonNegNumber(record.paid_amount ?? record.paidAmount) - pb.vat_amount);
        lines.push(`<b>VAT:</b> ${fmtVnd(pb.vat_amount)}${pb.vat_note ? ` (${escapeHtml(pb.vat_note)})` : ''} → <b>DS sau VAT:</b> <b>${fmtVnd(netAfterVat)}</b>`);
    }

    if (splits.length > 0) {
        const splitText = splits.map(s => `${escapeHtml(s.name)}${s.service ? ' · ' + escapeHtml(s.service) : ''}: ${fmtVnd(s.amount)}`).join(' | ');
        lines.push(`<b>Chia DS:</b> ${splitText}`);
    }

    return lines.join('\n');
}

/** Dựng tin nhắn xét duyệt đúng mẫu FORM BÁO CÁO XÉT DUYỆT (áp dụng từ ngày 6/12). */
export function buildApprovalCardHtml(record, { escapeHtml, status = APPROVAL_STATUS.PENDING, actorName = '', rowNumber = null, reason = '' }) {
    const statusHeader = status === APPROVAL_STATUS.APPROVED
        ? `<b>ĐÃ DUYỆT & ĐỒNG BỘ DOANH SỐ</b>${rowNumber ? ` (Dòng ${rowNumber})` : ''}`
        : status === APPROVAL_STATUS.REJECTED
            ? '<b>ĐÃ TỪ CHỐI HỒ SƠ DOANH SỐ</b>'
            : '<b>FORM BÁO CÁO XÉT DUYỆT</b>';

    const bill = toNonNegNumber(record.bill_amount ?? record.billAmount);
    const paid = toNonNegNumber(record.paid_amount ?? record.paidAmount);
    const debt = toNonNegNumber(record.debt_amount ?? record.debtAmount);
    const pb = parsePaymentBreakdown(record.payment_breakdown ?? record.paymentBreakdown, paid);
    const splits = parseRevenueSplits(record.revenue_splits ?? record.revenueSplits, record.consultant, computeNetRevenueAfterVat(paid, pb));
    const dateStr = formatSheetDateVN(record.record_date ?? record.recordDate);
    const tour = resolveTourType(record.tour_type ?? record.tourType, record.customer_type ?? record.customerType);
    const customerLabel = tour === 'KC' ? 'Khách cũ' : (tour === 'FAIL' ? 'Khách FAIL' : 'Khách mới');
    const debtDue = record.debt_due_date ?? record.debtDueDate ?? '';
    const debtLine = debt > 0 && debtDue ? `${fmtVnd(debt)} (Hạn TT: ${escapeHtml(debtDue)})` : fmtVnd(debt);
    const splitLine = splits.length > 0
        ? splits.map(s => `${escapeHtml(s.name)}${s.service ? ' · ' + escapeHtml(s.service) : ''}: ${fmtVnd(s.amount)}`).join('\n')
        : 'Chưa phân bổ';

    const payParts = [];
    if (pb.cash > 0) payParts.push(`TM: ${fmtVnd(pb.cash)}`);
    if (pb.card > 0) payParts.push(`Quẹt: ${fmtVnd(pb.card)}`);
    if (pb.transfer_company > 0) payParts.push(`CKCT: ${fmtVnd(pb.transfer_company)}`);
    if (pb.transfer_personal > 0) payParts.push(`CK CN: ${fmtVnd(pb.transfer_personal)}`);
    if (pb.installment > 0) payParts.push(`Trả góp: ${fmtVnd(pb.installment)}`);
    const bs = record.doctor_name ?? record.doctorName ?? '';
    const ktv = record.nurse_ktv ?? record.nurseKtv ?? record.operator ?? '';

    const maskLast5 = (p) => {
        const s = String(p ?? '').trim();
        if (!s) return '—';
        if (s.includes('*')) return s;
        const d = s.replace(/\D/g, '');
        return d.length > 5 ? `*****${d.slice(-5)}` : (d || s);
    };
    const lines = [
        `${statusHeader} (${escapeHtml(dateStr)})`,
        `<b>KH:</b> ${escapeHtml(record.customer_name ?? record.customerName)} (${customerLabel}) | <b>SĐT:</b> ${escapeHtml(maskLast5(record.phone))}`,
        `<b>Dịch vụ:</b> ${escapeHtml(record.service || '—')}${record.funnel ? ` | <b>Phễu:</b> ${escapeHtml(record.funnel)}` : ''}`,
        ...((bs || ktv) ? [[bs ? `<b>BS:</b> ${escapeHtml(bs)}` : '', ktv ? `<b>KTV:</b> ${escapeHtml(ktv)}` : ''].filter(Boolean).join(' | ')] : []),
        ...((record.commitment || record.warranty || record.gift) ? [
            [record.commitment ? `<b>Cam kết:</b> ${escapeHtml(record.commitment)}` : '', record.warranty ? `<b>BH:</b> ${escapeHtml(record.warranty)}` : '', record.gift ? `<b>Tặng:</b> ${escapeHtml(record.gift)}` : ''].filter(Boolean).join(' | ')
        ] : []),
        '————————————',
        pb.vat_amount > 0
            ? `<b>Tổng bill:</b> ${fmtVnd(bill)} | <b>Thực thu:</b> <b>${fmtVnd(Math.max(0, paid - pb.vat_amount))}</b> <i>(${escapeHtml(pb.vat_note || 'Đã bao gồm VAT')}: ${fmtVnd(pb.vat_amount)})</i> | <b>Nợ:</b> ${debtLine}`
            : `<b>Tổng bill:</b> ${fmtVnd(bill)} | <b>Thực thu:</b> <b>${fmtVnd(paid)}</b> | <b>Nợ:</b> ${debtLine}`,
        ...(payParts.length > 0 ? [`<b>Hình thức TT:</b> ${payParts.join(' · ')}`] : []),
        ...(pb.taxi_fee > 0 ? [`<b>Tiền xe:</b> ${fmtVnd(pb.taxi_fee)}`] : []),
        `<b>Chia DS:</b> ${splitLine}`,
        ...(record.sales_note ?? record.salesNote ? [`<b>Ghi chú:</b> ${escapeHtml(record.sales_note ?? record.salesNote)}`] : [])
    ];

    if (actorName && status === APPROVAL_STATUS.APPROVED) {
        lines.push('', `<i>Người duyệt: ${escapeHtml(actorName)}</i>`);
    } else if (actorName && status === APPROVAL_STATUS.REJECTED) {
        lines.push('', `<i>Người từ chối: ${escapeHtml(actorName)}${reason ? ` — ${escapeHtml(reason)}` : ''}</i>`);
    }

    return lines.join('\n');
}
