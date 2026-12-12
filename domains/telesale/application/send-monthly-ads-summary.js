/**
 * Gửi báo cáo ADS cộng dồn từ đầu tháng cho mốc 09h.
 *
 * Luồng:
 * - Trong khoảng 09h -> trước 10:01: gửi ngay khi toàn bộ nhân sự đi làm đã nộp.
 * - Tại 10:01: gửi bắt buộc nếu đã có dữ liệu, kể cả còn người chưa nộp.
 */

import {
    buildMonthlyTeamSummaryByProjectMessage,
    buildMonthlyTeamSummaryByEmployeeMessage
} from '../domain/telesale-messages.js';

function getVietnamDate(now) {
    const vnDate = new Date(now.getTime() + 7 * 3600 * 1000);
    const dateStr = vnDate.toISOString().split('T')[0];
    const [year, month] = dateStr.split('-');
    return {
        dateStr,
        fromDate: `${year}-${month}-01`
    };
}

function memberIds(member) {
    return [
        member?.id,
        member?.linked_employee_id,
        member?.telegram_id,
        member?.linked_telegram_id,
        member?.linked_employee_tg_id
    ]
        .filter(value => value !== null && value !== undefined && String(value).trim() !== '')
        .map(value => String(value));
}

function hasSubmitted(member, reportedIds) {
    return memberIds(member).some(id => reportedIds.has(id));
}

export function createSendMonthlyAdsSummary({
    telesaleRepository,
    bot,
    now = () => new Date()
}) {
    return async function sendMonthlyAdsSummary(targetGroupId = null, options = {}) {
        try {
            const { dateStr, fromDate } = getVietnamDate(now());
            const groups = await telesaleRepository.findActiveTelesaleGroups();
            if (!groups || groups.length === 0) {
                return { success: false, sent: false, reason: 'NO_GROUPS' };
            }

            const targetGroups = targetGroupId
                ? groups.filter(group => String(group.telegram_group_id) === String(targetGroupId))
                : groups;

            const results = [];
            for (const group of targetGroups) {
                const groupId = group.telegram_group_id;
                const members = typeof telesaleRepository.findMembersInTelesaleGroup === 'function'
                    ? (await telesaleRepository.findMembersInTelesaleGroup(groupId)) || []
                    : [];
                const rawReportedIds = typeof telesaleRepository.findReportedEmployeeIds === 'function'
                    ? (await telesaleRepository.findReportedEmployeeIds(groupId, dateStr, '09h')) || []
                    : [];
                const reportedIds = new Set(
                    rawReportedIds
                        .filter(id => id !== null && id !== undefined)
                        .map(id => String(id))
                );

                let formConfig = null;
                if (typeof telesaleRepository.getFormConfig === 'function') {
                    try {
                        formConfig = await telesaleRepository.getFormConfig(groupId);
                    } catch (_) {}
                }

                // Kiểm tra xem có thành viên nào có lịch OFF hoặc đơn xin nghỉ phép hợp lệ hôm nay không
                const excusedIds = new Set();
                if (typeof telesaleRepository.findOffDutyEmployeeIds === 'function') {
                    try {
                        const offList = await telesaleRepository.findOffDutyEmployeeIds(dateStr);
                        (offList || []).forEach(id => id && excusedIds.add(String(id)));
                    } catch (_) {}
                }
                if (typeof telesaleRepository.findOnLeaveEmployeeIds === 'function') {
                    try {
                        const leaveList = await telesaleRepository.findOnLeaveEmployeeIds(dateStr);
                        (leaveList || []).forEach(id => id && excusedIds.add(String(id)));
                    } catch (_) {}
                }

                const expectedMembers = members.filter(m => !memberIds(m).some(id => excusedIds.has(id)));

                // Ngưỡng tối thiểu người nộp: cấu hình nhóm hoặc số người đi làm thực tế
                const baseMinReports = Number(
                    formConfig?.schedule_settings?.min_required_reports ||
                    (members.length > 0 ? members.length : 3)
                );
                const minRequiredReports = expectedMembers.length > 0
                    ? Math.min(baseMinReports, expectedMembers.length)
                    : baseMinReports;

                // Đếm số lượng nhân sự thực tế đã nộp
                let reportedCount = reportedIds.size;
                if (typeof telesaleRepository.countReportedEmployees === 'function') {
                    try {
                        reportedCount = await telesaleRepository.countReportedEmployees(groupId, dateStr, '09h');
                    } catch (_) {}
                }

                // Điều kiện gửi:
                // 1. Số người nộp đạt đủ ngưỡng yêu cầu (>= minRequiredReports)
                // 2. Hoặc toàn bộ thành viên cần đi làm hôm nay đều đã nộp
                const hasMetTargetCount = reportedCount >= minRequiredReports;
                const allSubmittedMembers = expectedMembers.length > 0
                    ? expectedMembers.every(member => hasSubmitted(member, reportedIds))
                    : (members.length > 0 && members.every(member => hasSubmitted(member, reportedIds)));
                const allSubmitted = hasMetTargetCount || allSubmittedMembers;
                const force = Boolean(options.force);

                // Khi chưa đủ người, cron tiếp tục kiểm tra ở phút kế tiếp (hoặc chờ người thứ 3 bấm nộp).
                if (!force && !allSubmitted) {
                    results.push({
                        groupId,
                        sent: false,
                        waiting: true,
                        reportedCount,
                        expectedCount: minRequiredReports
                    });
                    continue;
                }

                // Không gửi báo cáo rỗng ở 10:01 nếu chưa ai nộp.
                if (reportedCount === 0 && reportedIds.size === 0) {
                    results.push({ groupId, sent: false, reason: 'NO_09H_REPORTS' });
                    continue;
                }

                const summaryData = await telesaleRepository.getMonthlyTeamSummaryByProject({
                    telegramGroupId: groupId,
                    fromDate,
                    toDate: dateStr,
                    reportSlot: '09h'
                });

                if (!summaryData?.employees?.length) {
                    results.push({ groupId, sent: false, reason: 'NO_MONTHLY_DATA' });
                    continue;
                }

                // Phân biệt khóa: khi đủ 3 người (complete) vs khi chốt tạm 10:01 thiếu người (partial)
                // Nhờ đó, nếu buổi sáng chốt tạm 10:01, thì buổi chiều khi người thứ 3 vào nộp bù mốc 09h,
                // hệ thống sẽ tự động gửi báo cáo hoàn chỉnh cập nhật đủ 3 người mà không bị chặn.
                const isComplete = hasMetTargetCount || allSubmittedMembers;
                const dedupKey = isComplete
                    ? `monthly_summary:${groupId}:${dateStr}:09h:complete`
                    : `monthly_summary:${groupId}:${dateStr}:09h:partial`;
                let canSend = true;
                if (typeof telesaleRepository.acquireNotificationLock === 'function') {
                    canSend = await telesaleRepository.acquireNotificationLock(dedupKey);
                }

                if (!canSend) {
                    results.push({ groupId, sent: false, reason: 'ALREADY_SENT' });
                    continue;
                }

                const message1 = buildMonthlyTeamSummaryByProjectMessage({
                    fromDate,
                    toDate: dateStr,
                    groupName: group.group_name || '',
                    summaryData
                });

                const message2 = buildMonthlyTeamSummaryByEmployeeMessage({
                    fromDate,
                    toDate: dateStr,
                    groupName: group.group_name || '',
                    summaryData
                });

                if (bot?.telegram?.sendMessage) {
                    await bot.telegram.sendMessage(groupId, message1, {
                        parse_mode: 'HTML',
                        disable_web_page_preview: true
                    });
                    await bot.telegram.sendMessage(groupId, message2, {
                        parse_mode: 'HTML',
                        disable_web_page_preview: true
                    });
                }

                results.push({
                    groupId,
                    sent: true,
                    forced: force,
                    allSubmitted,
                    reportedCount,
                    expectedCount: minRequiredReports
                });
            }

            return { success: true, results };
        } catch (error) {
            console.error('[Telesale] Lỗi gửi báo cáo ADS cộng dồn mốc 09h:', error.message || error);
            return { success: false, sent: false, error: error.message || String(error) };
        }
    };
}
