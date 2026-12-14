/**
 * Use case cuối ngày cho nhóm khách hàng (Lễ tân / Bàn giao / Hồ sơ KH / Xét duyệt tài chính):
 *   1. 18:30 hàng ngày: Nhắc điền báo cáo ("Có báo cáo thì điền — không có thì ghi Không có").
 *   2. 21:00 hàng ngày: Tự động quét dữ liệu & gửi Báo cáo tổng hợp theo ĐÚNG vai trò từng nhóm,
 *      gồm 2 khối song song: BÁO CÁO NGÀY + CỘNG DỒN THÁNG theo đúng cùng danh mục.
 */

import { fmtVnd } from '../domain/sales-rules.js';

function toRecordDateKey(record) {
    if (!record) return '';
    if (record.record_date_str && /^\d{4}-\d{2}-\d{2}/.test(String(record.record_date_str))) {
        return String(record.record_date_str).slice(0, 10);
    }
    const raw = record.record_date;
    if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
        return new Date(raw.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);
    }
    return String(raw || '').slice(0, 10);
}

function resolveGroupMode(group) {
    const r = group.sync_routing || {};
    const tgId = String(group.telegram_group_id || '');
    if (String(r.reception_group_id || '') === tgId) return 'reception';
    const profileId = String(r.profile_group_id || (r.uk_workflow ? '' : r.handover_group_id) || '');
    if (profileId === tgId && String(r.approval_group_id || '') !== tgId) return 'profile';
    if (String(r.handover_group_id || '') === tgId && String(r.approval_group_id || '') !== tgId) return 'handover';
    return 'approval';
}

function getLinkedTelegramIds(group) {
    const r = group.sync_routing || {};
    return Array.from(new Set([
        group.telegram_group_id,
        r.reception_group_id,
        r.handover_group_id,
        r.profile_group_id,
        r.approval_group_id
    ].filter(Boolean).map(String)));
}

function topCounts(records, getter, limit = 5) {
    const map = new Map();
    for (const rec of records) {
        const k = String(getter(rec) || '').trim();
        if (!k || k === '.') continue;
        map.set(k, (map.get(k) || 0) + 1);
    }
    return Array.from(map.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, limit)
        .map(([k, v]) => `${k}: ${v}`);
}

function deduplicateCustomerVisits(records) {
    const map = new Map();
    for (const r of records) {
        const dateKey = r.record_date instanceof Date
            ? r.record_date.toISOString().slice(0, 10)
            : String(r.record_date || '').slice(0, 10);
        const digits = String(r.phone || '').replace(/\D/g, '');
        const idPart = digits.length >= 5
            ? `p:${digits.slice(-5)}`
            : (String(r.customer_name || '').toLowerCase().replace(/\s+/g, ' ').trim() || `id:${r.id}`);
        const key = `${dateKey}|${idPart}`;
        const prev = map.get(key);
        if (!prev) {
            map.set(key, r);
        } else {
            const score = x => (Number(x.paid_amount || 0) > 0 ? 4 : 0)
                + (String(x.approval_status || '').toUpperCase() === 'APPROVED' ? 2 : 0)
                + (x.drive_folder_link ? 1 : 0);
            if (score(r) >= score(prev)) map.set(key, r);
        }
    }
    return [...map.values()];
}

function aggregateByMode(mode, records) {
    const notDeleted = records.filter(r => String(r.workflow_stage || '').toUpperCase() !== 'DELETED');
    const active = notDeleted.filter(r => String(r.workflow_stage || '').toUpperCase() !== 'BONG' && String(r.approval_status || '').toUpperCase() !== 'REJECTED');
    const bong = deduplicateCustomerVisits(notDeleted.filter(r => String(r.workflow_stage || '').toUpperCase() === 'BONG'));
    const uniqueActive = deduplicateCustomerVisits(active);
    const newCount = uniqueActive.filter(r => String(r.customer_type || 'NEW').toUpperCase() !== 'OLD' && String(r.tour_type || '').toUpperCase() !== 'KC').length;
    const oldCount = uniqueActive.length - newCount;

    if (mode === 'reception') {
        const sources = topCounts(uniqueActive, r => r.funnel, 4);
        return [
            `Tổng tiếp nhận: <b>${uniqueActive.length}</b> (Mới: ${newCount} | Cũ: ${oldCount})`,
            `Khách bong: ${bong.length}`,
            ...(sources.length ? [`Nguồn khách: ${sources.join(' · ')}`] : [])
        ];
    }

    if (mode === 'handover') {
        const byTv = topCounts(uniqueActive, r => r.consultant, 5);
        return [
            `Tổng bàn giao: <b>${uniqueActive.length}</b> (Mới: ${newCount} | Cũ: ${oldCount})`,
            `Khách bong: ${bong.length}`,
            ...(byTv.length ? [`Theo TV: ${byTv.join(' · ')}`] : [])
        ];
    }

    if (mode === 'profile') {
        const hasMedia = uniqueActive.filter(r => r.drive_folder_link || (Array.isArray(r.media_urls) && r.media_urls.length > 0)).length;
        const missingMedia = Math.max(0, uniqueActive.length - hasMedia);
        const byDoc = topCounts(uniqueActive, r => r.doctor_name, 4);
        return [
            `Tổng hồ sơ KH: <b>${uniqueActive.length}</b> (Mới: ${newCount} | Cũ: ${oldCount})`,
            `Ảnh/Video: Đủ ${hasMedia} | Thiếu ${missingMedia} | Khách bong: ${bong.length}`,
            ...(byDoc.length ? [`Theo Bác sĩ: ${byDoc.join(' · ')}`] : [])
        ];
    }

    // mode === 'approval' (Xét duyệt tài chính — chỉ tính đơn phát sinh tiền)
    const revRows = active.filter(r => (Number(r.bill_amount) || 0) > 0 || (Number(r.paid_amount) || 0) > 0);
    if (revRows.length === 0) {
        return ['Không có phát sinh trong ngày hôm nay.'];
    }
    const totalBill = revRows.reduce((s, r) => s + (Number(r.bill_amount) || 0), 0);
    const totalPaid = revRows.reduce((s, r) => s + (Number(r.paid_amount) || 0), 0);
    const totalDebt = revRows.reduce((s, r) => s + (Number(r.debt_amount) || 0), 0);
    const approvedCnt = revRows.filter(r => String(r.approval_status || '').toUpperCase() === 'APPROVED').length;
    const pendingCnt = revRows.length - approvedCnt;
    return [
        `Tổng đơn phát sinh: <b>${revRows.length}</b> (Đã duyệt: ${approvedCnt}${pendingCnt > 0 ? ` | Chờ duyệt: ${pendingCnt}` : ''})`,
        `Tổng Bill: ${fmtVnd(totalBill)} | Thực thu: <b>${fmtVnd(totalPaid)}</b> | Nợ: ${fmtVnd(totalDebt)}`
    ];
}

export function debtDeadline(value, issued) {
    const raw = String(value || '').trim();
    const vn = /^(\d{1,2})[.\/-](\d{1,2})(?:[.\/-](\d{2}|\d{4}))?$/.exec(raw);
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    if (!vn && !iso) return '';
    const day = Number(vn ? vn[1] : iso[3]);
    const month = Number(vn ? vn[2] : iso[2]);
    let year = Number(iso ? iso[1] : vn[3] || issued.slice(0, 4));
    if (year < 100) year += 2000;
    if (vn && !vn[3] && month < Number(issued.slice(5, 7))) year++;
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) return '';
    return date.toISOString().slice(0, 10);
}

export function createSummarizeDailyCustomers({ repository, notifier, moment, escapeHtml }) {
    const esc = escapeHtml || (s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));

    function buildSummary(group, todayRecords, monthRecords, { displayDate, monthLabel }) {
        const mode = resolveGroupMode(group);
        const titleByMode = {
            reception: 'TỔNG HỢP TIẾP NHẬN LỄ TÂN',
            handover: 'TỔNG HỢP BÀN GIAO KHÁCH NỘI KHOA',
            profile: 'TỔNG HỢP HỒ SƠ KHÁCH HÀNG',
            approval: 'TỔNG HỢP XÉT DUYỆT DOANH SỐ'
        };
        const dayLines = todayRecords.length === 0
            ? ['Không có phát sinh trong ngày hôm nay.']
            : aggregateByMode(mode, todayRecords);
        const monthLines = monthRecords.length === 0
            ? ['Chưa có dữ liệu trong tháng.']
            : aggregateByMode(mode, monthRecords);

        return [
            `<b>${titleByMode[mode] || 'TỔNG HỢP BÁO CÁO'}</b>`,
            `<b>Nhóm:</b> ${esc(group.group_name)}`,
            '————————————',
            `<b>1. BÁO CÁO NGÀY (${esc(displayDate)})</b>`,
            ...dayLines.map(l => `- ${l}`),
            '',
            `<b>2. CỘNG DỒN THÁNG (${esc(monthLabel)})</b>`,
            ...monthLines.map(l => `- ${l}`)
        ].join('\n');
    }

    async function sendEndOfDayReminder() {
        try {
            const displayDate = moment().utcOffset(7).format('DD/MM/YYYY');
            const groups = await repository.findActiveCustomerGroups();
            for (const group of groups) {
                const msg = [
                    `<b>NHẮC BÁO CÁO CUỐI NGÀY (${displayDate})</b>`,
                    `<b>Nhóm:</b> ${esc(group.group_name)}`,
                    '- Có phát sinh trong ngày: vui lòng điền/bổ sung đầy đủ báo cáo.',
                    '- Không có phát sinh: vui lòng ghi "Không có".',
                    '<i>Hệ thống sẽ tự động tổng hợp Báo cáo Ngày + Cộng dồn Tháng vào 21:00.</i>'
                ].join('\n');
                await notifier.sendHtml(group.telegram_group_id, msg).catch(() => {});
            }
            console.log(`[Cron] Đã gửi nhắc báo cáo 18:30 cho ${groups.length} nhóm.`);
        } catch (e) {
            console.error('[Cron Error] Lỗi gửi nhắc báo cáo 18:30:', e);
        }
    }

    async function debtList(chatId, period = 'now', filter = 'all', page = 0) {
        const group = await repository.findGroup(String(chatId));
        if (!group?.is_active || group.is_deleted || !['customer', 'customer_record'].includes(group.bot_role) ||
            String(group.sync_routing?.approval_group_id) !== String(chatId) || resolveGroupMode(group) !== 'approval') return null;
        const today = moment().utcOffset(7).format('YYYY-MM-DD');
        const through = period === '0' || period === 'now' ? today : period;
        if (!moment(through, 'YYYY-MM-DD', true).isValid() || through > today) return null;
        const from = period === '0' ? null : through.slice(0, 7) + '-01';
        const records = await repository.findOutstandingDebts(getLinkedTelegramIds(group), from, through);
        const rows = records.map(r => {
            const due = debtDeadline(r.debt_due_date, r.record_date_str);
            const state = r.approval_status !== 'APPROVED' ? 'pending' : !due ? 'unknown'
                : due < today ? 'late' : due === today ? 'today' : 'future';
            return { ...r, due, state };
        });
        const labels = { late: '🔴 Quá hạn', today: '🟠 Hôm nay', future: '🟢 Chưa đến hạn', unknown: '⚪ Chưa rõ hạn', pending: '⏳ Chờ duyệt' };
        const order = Object.keys(labels);
        const view = rows.filter(r => filter === 'all' ? r.state !== 'pending' : filter === r.state)
            .sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || a.due.localeCompare(b.due));
        const pages = Math.max(1, Math.ceil(view.length / 6));
        const current = Math.max(0, Math.min(page, pages - 1));
        const date = v => v.split('-').reverse().join('/');
        const cash = v => Number(v).toLocaleString('vi-VN') + 'đ';
        const clean = v => esc(String(v).replace(/\s+/g, ' ').slice(0, 55));
        const lines = ['<b>📋 KHÁCH CÒN NỢ</b> · ' + (from ? date(from) + ' – ' + date(through) : 'Tất cả các tháng'),
            (labels[filter] || 'Đã duyệt') + ' · ' + view.length + ' phiếu · <b>' + cash(view.reduce((s,r) => s + Number(r.debt_amount), 0)) + '</b>'];
        for (const r of view.slice(current * 6, current * 6 + 6)) {
            const phone = r.phone_tail ? ' · *****' + r.phone_tail : '';
            lines.push('', '<b>' + clean(r.customer_name || 'Chưa có tên') + '</b>' + phone,
                labels[r.state] + (r.due ? ' ' + date(r.due) : '') + ' · <b>' + cash(r.debt_amount) + '</b>',
                'TV ' + clean(r.consultant || 'chưa phân công') + ' · Phiếu ' + date(r.record_date_str));
        }
        if (view.some(r => ['today','late'].includes(r.state))) lines.push('', 'Nhờ tư vấn viên kiểm tra thanh toán và liên hệ khách còn nợ đến hạn hoặc quá hạn.');
        if (view.some(r => r.state === 'unknown')) lines.push('Nhờ tư vấn viên xác nhận và bổ sung ngày hẹn thanh toán.');
        if (rows.some(r => r.state === 'pending')) lines.push('Phiếu chờ duyệt được tách riêng, chưa nhắc khách thanh toán.');
        const button = (text, mode, index = 0, range = period) => ({ text, callback_data: 'cust_debt_view:' + range + ':' + mode + ':' + index });
        const count = k => rows.filter(r => r.state === k).length;
        const tab = k => button((filter === k ? '✓ ' : '') + labels[k] + ' (' + count(k) + ')', k);
        const keyboard = [[tab('late'), tab('today')], [tab('future'), tab('unknown')],
            [button('Đã duyệt (' + (rows.length - count('pending')) + ')', 'all'), ...(count('pending') ? [tab('pending')] : [])]];
        if (pages > 1) keyboard.push([...(current ? [button('‹ Trước', filter, current - 1)] : []),
            button((current + 1) + '/' + pages, filter, current), ...(current + 1 < pages ? [button('Sau ›', filter, current + 1)] : [])]);
        keyboard.push([button(from ? 'Tất cả các tháng' : 'Chỉ tháng này', 'all', 0, from ? '0' : 'now'), button('↻ Cập nhật', filter, current)]);
        return { text: lines.join('\n'), reply_markup: { inline_keyboard: keyboard } };
    }

    async function summarizeDailyCustomers() {
        try {
            console.log('[Cron] Khởi chạy tổng hợp báo cáo Ngày + Cộng dồn Tháng lúc 21:00...');
            const nowVN = moment().utcOffset(7);
            const todayStr = nowVN.format('YYYY-MM-DD');
            const monthStartStr = nowVN.clone().startOf('month').format('YYYY-MM-DD');
            const displayDate = nowVN.format('DD/MM/YYYY');
            const monthLabel = nowVN.format('MM/YYYY');

            for (const group of await repository.findActiveCustomerGroups()) {
                const linkedTgIds = getLinkedTelegramIds(group);
                const monthRecords = typeof repository.findRecordsInDateRange === 'function'
                    ? await repository.findRecordsInDateRange(linkedTgIds, monthStartStr, todayStr)
                    : await repository.findRecordsOfDay(group.id, todayStr);
                const todayRecords = monthRecords.filter(r => toRecordDateKey(r) === todayStr);
                const html = buildSummary(group, todayRecords, monthRecords, { displayDate, monthLabel });
                const debtButton = resolveGroupMode(group) === 'approval' &&
                    String(group.sync_routing?.approval_group_id) === String(group.telegram_group_id)
                    ? { inline_keyboard: [[{ text: '📋 Khách còn nợ · Nhắc tư vấn viên', callback_data: 'cust_debt:' + todayStr + ':all:0' }]] }
                    : undefined;
                await notifier.sendHtml(group.telegram_group_id, html, debtButton);
                console.log(`[Cron] Đã gửi báo cáo tổng hợp Ngày+Tháng cho nhóm: ${group.group_name}`);
            }
        } catch (e) {
            console.error('[Cron Error] Lỗi chạy tổng hợp cuối ngày:', e);
        }
    }

    return { summarizeDailyCustomers, sendEndOfDayReminder, buildSummary, debtList };
}
