/**
 * Gửi báo cáo tổng hợp ADS cuối ngày (mốc 18h).
 *
 * Quy tắc:
 * 1. Nếu tất cả ADS đều gửi báo cáo đủ cuối ngày (kể cả trước 19h):
 *    -> Gửi báo cáo tổng hợp luôn sau đó (không cần chờ đến 19h).
 * 2. Đến mốc 19h (19:01 cron):
 *    -> Nếu chưa đủ tất cả nhưng ai đã báo cáo rồi thì cứ gửi báo cáo trước (báo cáo trước 19h).
 * 3. Sau 19h nếu có nhân sự nộp bổ sung:
 *    -> Chờ đến khi TẤT CẢ các nhân sự còn lại báo cáo hết rồi mới gửi báo cáo tổng kết toàn đội.
 */

function getVietnamDate(now) {
    const vnDate = new Date(now.getTime() + 7 * 3600 * 1000);
    const dateStr = vnDate.toISOString().split('T')[0];
    return { dateStr };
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

export function createSendEveningAdsSummary({
    telesaleRepository,
    summarizeDailyTelesale,
    now = () => new Date()
}) {
    return async function sendEveningAdsSummary(targetGroupId = null, options = {}) {
        try {
            const { dateStr } = getVietnamDate(now());
            const targetDateStr = options.dateStr || dateStr;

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

                let formConfig = null;
                if (typeof telesaleRepository.getFormConfig === 'function') {
                    try {
                        formConfig = await telesaleRepository.getFormConfig(groupId);
                    } catch (_) {}
                }

                // Chỉ áp dụng cho nhóm ADS (template: BY_SERVICE)
                const isAdsGroup = String(formConfig?.features?.summary_template || '').toUpperCase() === 'BY_SERVICE';
                if (!isAdsGroup) {
                    results.push({ groupId, sent: false, reason: 'NOT_ADS_GROUP' });
                    continue;
                }

                if (formConfig?.schedule_settings?.summary_enabled === false) {
                    results.push({ groupId, sent: false, reason: 'SUMMARY_DISABLED' });
                    continue;
                }

                // Xác định mốc giờ cuối ngày (18h / 20h / mốc cuối)
                const configuredSlots = formConfig?.schedule_settings?.slots || [];
                const slot18 = configuredSlots.find(s => {
                    const sid = String(s.id || '').toLowerCase().trim();
                    return sid === '18h' || sid === '18:00' || sid === '20h' || sid === '20:00';
                });
                const slotId = options?.slotId || slot18?.id || (configuredSlots.length > 0 ? configuredSlots[configuredSlots.length - 1].id : '18h');

                // Kiểm tra xem báo cáo tổng kết đầy đủ (complete) đã gửi hôm nay chưa
                const completeDedupKey = `summary:${groupId}:${targetDateStr}:${slotId}:complete`;
                const partialDedupKey = `summary:${groupId}:${targetDateStr}:${slotId}:partial`;

                let hasComplete = false;
                if (typeof telesaleRepository.hasNotificationLock === 'function') {
                    hasComplete = await telesaleRepository.hasNotificationLock(completeDedupKey);
                }
                if (hasComplete && !options.manual) {
                    results.push({ groupId, sent: false, reason: 'COMPLETE_ALREADY_SENT' });
                    continue;
                }

                // Lấy danh sách thành viên nhóm
                const members = typeof telesaleRepository.findMembersInTelesaleGroup === 'function'
                    ? (await telesaleRepository.findMembersInTelesaleGroup(groupId)) || []
                    : [];

                // Lấy danh sách ID đã nộp mốc này
                const rawReportedIds = typeof telesaleRepository.findReportedEmployeeIds === 'function'
                    ? (await telesaleRepository.findReportedEmployeeIds(groupId, targetDateStr, slotId)) || []
                    : [];
                const reportedIds = new Set(
                    rawReportedIds
                        .filter(id => id !== null && id !== undefined)
                        .map(id => String(id))
                );

                // Lọc những người được miễn (OFF / nghỉ phép hôm nay)
                const excusedIds = new Set();
                if (typeof telesaleRepository.findOffDutyEmployeeIds === 'function') {
                    try {
                        const offList = await telesaleRepository.findOffDutyEmployeeIds(targetDateStr);
                        (offList || []).forEach(id => id && excusedIds.add(String(id)));
                    } catch (_) {}
                }
                if (typeof telesaleRepository.findOnLeaveEmployeeIds === 'function') {
                    try {
                        const leaveList = await telesaleRepository.findOnLeaveEmployeeIds(targetDateStr);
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
                        reportedCount = await telesaleRepository.countReportedEmployees(groupId, targetDateStr, slotId);
                    } catch (_) {}
                }

                // Kiểm tra xem đã đủ tất cả nhân sự chưa
                const hasMetTargetCount = minRequiredReports > 0 && reportedCount >= minRequiredReports;
                const allSubmittedMembers = expectedMembers.length > 0
                    ? expectedMembers.every(member => hasSubmitted(member, reportedIds))
                    : (members.length > 0 && members.every(member => hasSubmitted(member, reportedIds)));

                const isComplete = hasMetTargetCount || allSubmittedMembers;
                const isCronSummaryTime = Boolean(options.isCronSummaryTime);

                // Không gửi nếu chưa có ai nộp
                if (reportedCount === 0 && reportedIds.size === 0) {
                    results.push({ groupId, sent: false, reason: 'NO_REPORTS' });
                    continue;
                }

                const summaryFields = formConfig?.schedule_settings?.summary_fields || null;

                if (isComplete) {
                    // TRƯỜNG HỢP 1: TẤT CẢ ADS ĐỀU ĐÃ GỬI ĐỦ
                    // (Gửi ngay lập tức, bất kể trước 19h, tại 19h, hay nộp bổ sung sau 19h)
                    let acquired = true;
                    if (typeof telesaleRepository.acquireNotificationLock === 'function') {
                        acquired = await telesaleRepository.acquireNotificationLock(completeDedupKey);
                    }
                    if (!acquired && !options.manual) {
                        results.push({ groupId, sent: false, reason: 'COMPLETE_ALREADY_LOCKED' });
                        continue;
                    }

                    // Kiểm tra xem trước đó đã từng gửi báo cáo tạm tính (partial) chưa
                    let hadPartial = false;
                    if (typeof telesaleRepository.hasNotificationLock === 'function') {
                        hadPartial = await telesaleRepository.hasNotificationLock(partialDedupKey);
                    }

                    await summarizeDailyTelesale(groupId, summaryFields, {
                        slotId,
                        force: true,
                        isCompleteSummary: true,
                        wasPostPartial: hadPartial
                    });

                    results.push({
                        groupId,
                        sent: true,
                        type: 'complete',
                        wasPostPartial: hadPartial,
                        reportedCount,
                        expectedCount: minRequiredReports
                    });
                } else if (isCronSummaryTime) {
                    // TRƯỜNG HỢP 2: TẠI MỐC 19H (19:01 CRON)
                    // Chưa đủ tất cả nhân sự, nhưng ai đã báo cáo rồi thì gửi báo cáo trước.
                    let acquiredPartial = true;
                    if (typeof telesaleRepository.acquireNotificationLock === 'function') {
                        acquiredPartial = await telesaleRepository.acquireNotificationLock(partialDedupKey);
                    }
                    if (!acquiredPartial && !options.manual) {
                        results.push({ groupId, sent: false, reason: 'PARTIAL_ALREADY_SENT' });
                        continue;
                    }

                    await summarizeDailyTelesale(groupId, summaryFields, {
                        slotId,
                        force: true,
                        isPreliminary: true
                    });

                    results.push({
                        groupId,
                        sent: true,
                        type: 'partial',
                        reportedCount,
                        expectedCount: minRequiredReports
                    });
                } else {
                    // TRƯỜNG HỢP 3: CHƯA ĐỦ VÀ CHƯA ĐẾN 19H (HOẶC BỔ SUNG SAU 19H NHƯNG VẪN CÒN THIẾU)
                    // -> Tiếp tục chờ các nhân sự còn lại nộp đủ rồi mới gửi tổng.
                    results.push({
                        groupId,
                        sent: false,
                        waiting: true,
                        reportedCount,
                        expectedCount: minRequiredReports
                    });
                }
            }

            return { success: true, results };
        } catch (error) {
            console.error('[Telesale] Lỗi gửi báo cáo ADS cuối ngày:', error.message || error);
            return { success: false, sent: false, error: error.message || String(error) };
        }
    };
}
