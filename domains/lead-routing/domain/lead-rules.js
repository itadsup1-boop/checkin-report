/**
 * Quy tắc nghiệp vụ thuần JS cho luồng Page -> Cấp/Chia số Tele -> Hẹn -> Lễ tân.
 * Không import pg, express, telegraf.
 */

export const LEAD_STATUS = {
    NEW: 'NEW',
    ASSIGNED: 'ASSIGNED',
    CLAIMED: 'CLAIMED',
    CALLED: 'CALLED',
    BOOKED: 'BOOKED',
    ARRIVED: 'ARRIVED',
    CONVERTED: 'CONVERTED',
    BONG: 'BONG',
    NO_ANSWER: 'NO_ANSWER',
    JUNK: 'JUNK'
};

export function normalizePhoneDigits(raw) {
    return String(raw || '').replace(/\D/g, '').trim();
}

export function normalizeBranchCode(raw) {
    const up = String(raw || '').toUpperCase().trim();
    if (/\bUK\b/.test(up)) return 'UK';
    return 'US';
}

export function generateLeadCode(dateStr, seq = 1) {
    const compact = String(dateStr || '').replace(/\D/g, '').slice(0, 8) || '00000000';
    return `LEAD-${compact}-${String(Math.max(1, Number(seq) || 1)).padStart(4, '0')}`;
}

/**
 * Tách tin nhắn nhập số nhanh từ nhóm TEAM PAGE:
 *   `/lead 0912345678 | Nguyễn Thị A | UK | Page Thẩm Mỹ | Căng chỉ`
 * hoặc chỉ cần `0912345678 | Nguyễn Thị A | Dịch vụ`
 */
export function parsePageLeadText(rawText) {
    const cleaned = String(rawText || '')
        .replace(/^\/(?:lead|layso|capso)(?:@\w+)?\s*/i, '')
        .trim();
    if (!cleaned) return null;

    const parts = cleaned.split(/\s*[|;\n]\s*/).map(s => s.trim()).filter(Boolean);
    let phone = '';
    let customerName = '';
    let branchCode = 'US';
    let sourcePage = '';
    let serviceInterest = '';
    const extra = [];

    for (const part of parts) {
        const digits = normalizePhoneDigits(part);
        if (!phone && digits.length >= 8 && digits.length <= 11 && /^\+?[\d\s.\-()]+$/.test(part)) {
            phone = digits;
            continue;
        }
        if (/^(?:us|meditech|medi|uk)$/i.test(part)) {
            branchCode = normalizeBranchCode(part);
            continue;
        }
        extra.push(part);
    }

    if (!phone) {
        const m = cleaned.match(/(?:\+?84|0)[\d.\-\s]{8,12}\d/);
        if (m) phone = normalizePhoneDigits(m[0]);
    }
    if (!phone || phone.length < 8) return null;

    customerName = extra[0] || `Khách ${phone.slice(-5)}`;
    if (extra.length >= 3) {
        sourcePage = extra[1];
        serviceInterest = extra.slice(2).join(' - ');
    } else if (extra.length === 2) {
        serviceInterest = extra[1];
    }

    return {
        phone,
        phoneDigits: phone,
        customerName,
        branchCode,
        sourcePage,
        serviceInterest
    };
}

/**
 * Chọn Tele tiếp theo theo vòng tròn (Round-Robin), bỏ qua `excludeTeleId` khi thu hồi SLA.
 */
export function pickNextTeleRoundRobin(candidates = [], lastAssignedTeleId = null, excludeTeleId = null) {
    const list = (candidates || []).filter(c => c && c.telegram_id && String(c.telegram_id) !== String(excludeTeleId || ''));
    if (list.length === 0) return null;
    if (!lastAssignedTeleId) return list[0];
    const idx = list.findIndex(c => String(c.telegram_id) === String(lastAssignedTeleId));
    if (idx < 0 || idx === list.length - 1) return list[0];
    return list[idx + 1];
}

/**
 * Đánh giá SLA cho một số đang ở trạng thái ASSIGNED (chưa bấm Nhận số / Đã gọi).
 * @returns {'NONE' | 'REMIND' | 'REASSIGN'}
 */
export function evaluateSlaAction(lead, rule, nowMs = Date.now()) {
    if (!lead || lead.status !== LEAD_STATUS.ASSIGNED || !lead.assigned_at) return 'NONE';
    const assignedMs = new Date(lead.assigned_at).getTime();
    if (!Number.isFinite(assignedMs)) return 'NONE';
    const elapsedMin = (nowMs - assignedMs) / 60000;
    const remindMin = Number(rule?.sla_remind_minutes ?? 10);
    const reassignMin = Number(rule?.sla_reassign_minutes ?? 20);
    if (reassignMin > 0 && elapsedMin >= reassignMin) return 'REASSIGN';
    if (remindMin > 0 && elapsedMin >= remindMin && !lead.sla_reminded_at) return 'REMIND';
    return 'NONE';
}
