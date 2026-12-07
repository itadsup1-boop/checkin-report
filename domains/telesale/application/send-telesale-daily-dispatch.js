/**
 * Use cases gửi báo cáo tự động theo 2 kênh riêng biệt:
 * 1. sendLeadShareNotification: Gửi Thông báo chia số 1 lần/ngày lúc 07:00 vào nhóm Team Page.
 * 2. sendPersonalTeamSummaryDM: Gửi ảnh Báo cáo Toàn Team (Hôm nay + Cả tháng) + danh sách nhân sự chưa báo cáo
 *    về danh sách ID Telegram cá nhân (DM) ngay sau khi toàn bộ nhân sự đi làm đã check-out (hoặc mốc chốt dự phòng).
 */

import { prepareConsolidatedTeamData, escapeHtml } from '../domain/telesale-messages.js';
import { renderTeamTelesaleReportImage } from '../infrastructure/image/telesale-report-card-image.js';
import { buildLeadShareMessage } from '../infrastructure/google-sheet/telesale-lead-share-reader.js';

const DEFAULT_LEAD_SHARE_SHEET_ID = '1kb3wyvfLGyU7AScGAvMRiSMZq8pvWVSkPNJJhdj9VHs';
const DEFAULT_LEAD_SHARE_GID = 20261203;

function normalizeRecipients(rawList) {
    if (!Array.isArray(rawList)) return [];
    const seen = new Set();
    const out = [];
    for (const item of rawList) {
        const tgId = typeof item === 'object' && item !== null
            ? String(item.telegram_id || item.id || '').trim()
            : String(item || '').trim();
        if (!tgId || !/^-?\d+$/.test(tgId) || seen.has(tgId)) continue;
        seen.add(tgId);
        out.push({
            telegram_id: tgId,
            label: (typeof item === 'object' && item !== null ? String(item.label || item.name || '').trim() : '') || tgId
        });
    }
    return out;
}

export function createTelesaleDailyDispatch({
    telesaleRepository,
    leadShareReader = null,
    bot = null,
    now = () => new Date()
}) {
    function getVnDateParts() {
        const currentDate = now();
        const vnDateObj = new Date(currentDate.getTime() + 7 * 3600 * 1000);
        const dateStr = vnDateObj.toISOString().split('T')[0];
        const [year, month, day] = dateStr.split('-');
        return {
            dateStr,
            displayDate: `${day}/${month}/${year}`,
            fromDate: `${year}-${month}-01`,
            monthLabel: `T${month}/${year}`
        };
    }

    /**
     * Kênh 1: Gửi Thông báo chia số 1 lần/ngày lúc 07:00 vào nhóm Team Page.
     */
    async function sendLeadShareNotification(groupId, options = {}) {
        const isManual = Boolean(options?.manual || options?.force);
        if (!bot) {
            throw new Error('Bot Telegram chưa sẵn sàng để gửi thông báo chia số');
        }
        if (!leadShareReader) {
            throw new Error('Chưa khởi tạo module đọc Sheet Thông báo chia số');
        }

        const config = await telesaleRepository.getFormConfig(groupId);
        const sched = config?.schedule_settings || {};

        if (!isManual && !sched.lead_share_notify_enabled) {
            return { sent: false, reason: 'disabled' };
        }

        const targetChatId = String(options?.targetGroupId || sched.lead_share_target_group_id || '').trim();
        if (!targetChatId) {
            if (isManual) {
                throw new Error('Chưa cấu hình ID nhóm Telegram Team Page nhận Thông báo chia số.');
            }
            return { sent: false, reason: 'missing_target_group' };
        }

        const { dateStr, displayDate } = getVnDateParts();
        const dedupKey = `lead_share:${groupId}:${dateStr}`;

        if (!isManual && typeof telesaleRepository.acquireNotificationLock === 'function') {
            const acquired = await telesaleRepository.acquireNotificationLock(dedupKey);
            if (!acquired) {
                return { sent: false, reason: 'already_sent_today' };
            }
        }

        const spreadsheetId = sched.lead_share_spreadsheet_id
            || config?.features?.monthly_source_sheet?.spreadsheet_id
            || DEFAULT_LEAD_SHARE_SHEET_ID;
        const tabGid = Number(sched.lead_share_tab_gid) || DEFAULT_LEAD_SHARE_GID;
        const tabName = sched.lead_share_tab_name || 'Thông báo chia số';

        const data = await leadShareReader.readTodayLeadShare({
            spreadsheetId,
            tabGid,
            tabName,
            displayDate
        });

        const message = buildLeadShareMessage(data);
        await bot.telegram.sendMessage(targetChatId, message, {
            parse_mode: 'HTML',
            disable_web_page_preview: true
        });

        console.log(`[Telesale Lead Share] Đã gửi Thông báo chia số ngày ${displayDate} tới nhóm ${targetChatId}.`);
        return {
            sent: true,
            targetChatId,
            dateStr,
            tabTitle: data.tabTitle
        };
    }

    /**
     * Kênh 2: Gửi Báo cáo Toàn Team (PNG 2 bảng) + thống kê nhân sự chưa báo cáo
     * về từng ID Telegram cá nhân đã đăng ký trên Web Admin.
     */
    async function sendPersonalTeamSummaryDM(groupId, options = {}) {
        const isManual = Boolean(options?.manual || options?.force);
        const checkAllCheckedOut = Boolean(options?.checkAllCheckedOut);

        if (!bot) {
            throw new Error('Bot Telegram chưa sẵn sàng để gửi báo cáo cá nhân');
        }

        const config = await telesaleRepository.getFormConfig(groupId);
        const sched = config?.schedule_settings || {};

        if (!isManual && !sched.personal_dm_report_enabled) {
            return { sent: false, reason: 'disabled' };
        }

        const recipients = normalizeRecipients(options?.recipients || sched.personal_dm_recipients || []);
        if (recipients.length === 0) {
            if (isManual) {
                throw new Error('Chưa thêm ID Telegram cá nhân nào trong danh sách nhận báo cáo hàng ngày.');
            }
            return { sent: false, reason: 'no_recipients' };
        }

        const { dateStr, displayDate, fromDate, monthLabel } = getVnDateParts();
        const dedupKey = `personal_dm_team:${groupId}:${dateStr}`;

        // Kiểm tra nhanh nếu đã gửi hôm nay rồi (tránh query thừa khi cron quét mỗi phút)
        if (!isManual && typeof telesaleRepository.hasNotificationLock === 'function') {
            const alreadySent = await telesaleRepository.hasNotificationLock(dedupKey);
            if (alreadySent) {
                return { sent: false, reason: 'already_sent_today' };
            }
        }

        // Lấy danh sách thành viên + điểm danh + trạng thái nộp báo cáo hôm nay
        const mappings = typeof telesaleRepository.getTelesaleMappings === 'function'
            ? await telesaleRepository.getTelesaleMappings(groupId, dateStr)
            : [];

        const workingToday = mappings.filter(m => m.attendance?.workedToday && !m.attendance?.isOff && !m.attendance?.isOnLeave);

        // Chế độ tự động ngay sau khi all nhân sự check-out:
        // Chỉ gửi sớm khi có ít nhất 1 nhân sự đi làm hôm nay VÀ 100% nhân sự đi làm đều đã check-out.
        if (!isManual && checkAllCheckedOut) {
            if (workingToday.length === 0) {
                return { sent: false, reason: 'no_working_staff_today' };
            }
            const allCheckedOut = workingToday.every(m => Boolean(m.attendance?.checkedOutToday || m.attendance?.checkOutTime));
            if (!allCheckedOut) {
                return { sent: false, reason: 'waiting_for_checkout' };
            }
        }

        if (!isManual && typeof telesaleRepository.acquireNotificationLock === 'function') {
            const acquired = await telesaleRepository.acquireNotificationLock(dedupKey);
            if (!acquired) {
                return { sent: false, reason: 'already_sent_today' };
            }
        }

        const [summaryRes, monthlyReports] = await Promise.all([
            telesaleRepository.getDailyGroupSummary(groupId, dateStr, null),
            typeof telesaleRepository.getMonthlyEmployeeSummary === 'function'
                ? telesaleRepository.getMonthlyEmployeeSummary({ telegramGroupId: groupId, fromDate, toDate: dateStr })
                : Promise.resolve([])
        ]);

        const todayReports = summaryRes?.reports || [];
        const teamData = prepareConsolidatedTeamData({
            todayReports,
            monthlyReports
        });

        // Thống kê nhân sự hôm nay đi làm nhưng KHÔNG báo cáo
        const missingReporters = workingToday
            .filter(m => !m.hasReportedToday)
            .map(m => m.full_name || 'Nhân sự');

        const offOrLeaveNames = mappings
            .filter(m => m.attendance?.isOff || m.attendance?.isOnLeave)
            .map(m => m.full_name || 'Nhân sự');

        const missingLine = missingReporters.length > 0
            ? `⚠️ <b>Chưa nộp báo cáo (${missingReporters.length}):</b> ${missingReporters.map(escapeHtml).join(', ')}`
            : (workingToday.length > 0
                ? `✅ <b>Đủ báo cáo:</b> ${workingToday.length}/${workingToday.length} nhân sự đi làm hôm nay đã nộp`
                : `ℹ️ Hôm nay chưa ghi nhận nhân sự check-in (${todayReports.length} báo cáo đã nộp)`);

        const offLine = offOrLeaveNames.length > 0
            ? `\n🏖 <i>Nghỉ OFF / Phép (${offOrLeaveNames.length}): ${offOrLeaveNames.map(escapeHtml).join(', ')}</i>`
            : '';

        const caption = `📊 <b>BÁO CÁO TEAM TELESALE CUỐI NGÀY — ${displayDate}</b>\n${missingLine}${offLine}`;

        let pngBuffer = null;
        if (typeof bot?.telegram?.sendPhoto === 'function') {
            try {
                pngBuffer = await renderTeamTelesaleReportImage({
                    dateStr: displayDate,
                    monthLabel,
                    ...teamData
                });
            } catch (imgErr) {
                console.warn('[Telesale Personal DM] Lỗi render PNG, gửi text thay thế:', imgErr.message);
            }
        }

        const results = [];
        for (const r of recipients) {
            try {
                if (pngBuffer) {
                    await bot.telegram.sendPhoto(
                        r.telegram_id,
                        { source: pngBuffer },
                        { caption, parse_mode: 'HTML' }
                    );
                } else {
                    await bot.telegram.sendMessage(r.telegram_id, caption, {
                        parse_mode: 'HTML',
                        disable_web_page_preview: true
                    });
                }
                results.push({ telegram_id: r.telegram_id, label: r.label, ok: true });
            } catch (sendErr) {
                console.error(`[Telesale Personal DM] Lỗi gửi tới ${r.telegram_id} (${r.label}):`, sendErr.message || sendErr);
                results.push({ telegram_id: r.telegram_id, label: r.label, ok: false, error: sendErr.message || 'Gửi thất bại' });
            }
        }

        const okCount = results.filter(r => r.ok).length;
        console.log(`[Telesale Personal DM] Đã gửi báo cáo cuối ngày ${displayDate} tới ${okCount}/${recipients.length} nick cá nhân.`);
        return {
            sent: okCount > 0,
            dateStr,
            sentCount: okCount,
            totalRecipients: recipients.length,
            missingReporters,
            results
        };
    }

    return {
        sendLeadShareNotification,
        sendPersonalTeamSummaryDM
    };
}
