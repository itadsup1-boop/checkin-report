/**
 * Đăng ký cron job tự động cho module Telesale:
 * - Hỗ trợ lập lịch linh hoạt theo từng nhóm (remind_time, deadline_time, summary_time).
 * - Fallback chuẩn: 18:00 nhắc nộp, 19:00 quét phạt 50k & gửi tổng kết ngày toàn đội.
 */

import { calculateLateRemindTime } from '../../domain/safe-formula-engine.js';

export const TELESALE_CRONS = {
    REMINDER_18H: '0 18 * * *',
    DEADLINE_19H: '0 19 * * *',
    DISPATCHER_TICK: '* * * * *'
};

export function registerTelesaleCrons({
    cron,
    telesaleRepository = null,
    sendTelesaleReminder,
    scanTelesaleDeadline,
    summarizeDailyTelesale,
    sendMonthlyAdsSummary = null,
    sendEveningAdsSummary = null,
    sendLeadShareNotification = null,
    sendPersonalTeamSummaryDM = null,
    runPersonalDmRulesTick = null,
    now = () => new Date()
}) {
    if (!cron) return [];

    // Fallback nếu không truyền telesaleRepository (ví dụ trong mock test đơn giản)
    if (!telesaleRepository) {
        const reminderJob = cron.schedule(TELESALE_CRONS.REMINDER_18H, async () => {
            console.log('[Telesale Cron] Kích hoạt nhắc nộp báo cáo lúc 18:00...');
            await sendTelesaleReminder();
        });

        const deadlineJob = cron.schedule(TELESALE_CRONS.DEADLINE_19H, async () => {
            console.log('[Telesale Cron] Kích hoạt quét hạn chót 19:00 và tổng kết ngày...');
            await scanTelesaleDeadline();
            await summarizeDailyTelesale();
        });

        return [reminderJob, deadlineJob];
    }

    // Dynamic Cron Dispatcher: Chạy mỗi phút 1 lần để quét đúng cấu hình giờ của từng nhóm
    const dispatcherJob = cron.schedule(TELESALE_CRONS.DISPATCHER_TICK, async () => {
        try {
            const currentDate = now();
            const vnDateObj = new Date(currentDate.getTime() + 7 * 3600 * 1000);
            const hours = String(vnDateObj.getUTCHours()).padStart(2, '0');
            const minutes = String(vnDateObj.getUTCMinutes()).padStart(2, '0');
            const currentTimeStr = `${hours}:${minutes}`;
            const dateStr = vnDateObj.toISOString().split('T')[0];

            const groups = await telesaleRepository.findActiveTelesaleGroups();
            if (!groups || groups.length === 0) return;

            for (const g of groups) {
                const groupId = g.telegram_group_id;
                let sched = null;
                let features = null;
                try {
                    const cfg = await telesaleRepository.getFormConfig(groupId);
                    sched = cfg?.schedule_settings || {};
                    features = cfg?.features || {};
                } catch (e) {
                    sched = {};
                    features = {};
                }

                // Kiểm tra ngày bắt đầu áp dụng luật báo cáo (effective_from / rules_effective_date)
                const effectiveDate = sched.rules_effective_date || sched.effective_from || null;
                if (effectiveDate && dateStr < effectiveDate) {
                    // Chưa đến ngày áp dụng luật (ví dụ: áp dụng từ ngày mai), bỏ qua nhóm này hôm nay
                    continue;
                }

                const isMultiSlot = (sched.schedule_mode || features.schedule_mode) === 'MULTI_SLOT';
                const overdueRemindEnabled = sched.overdue_remind_enabled ?? true;

                if (isMultiSlot && Array.isArray(sched.slots) && sched.slots.length > 0) {
                    for (const slot of sched.slots) {
                        const slotId = slot.id || slot.label;
                        const slotLabel = slot.label || slot.id;
                        const slotDeadlineTime = slot.deadline_time || (slotId.includes(':') ? slotId : `${slotId.replace(/\D/g, '').padStart(2, '0')}:00`);
                        const slotRemindTime = slot.remind_time || slotDeadlineTime;
                        const slotLateRemindTime = slot.late_remind_time || calculateLateRemindTime(slotDeadlineTime, 0, 30);
                        const slotSummaryTime = slot.summary_time;
                        const slotPenaltyAmount = Number(slot.penalty_amount) || Number(sched.penalty_amount) || 50000;
                        const isAdsSummary = String(features?.summary_template || '').toUpperCase() === 'BY_SERVICE';
                        const is09h = String(slotId).toLowerCase() === '09h' || String(slotId).toLowerCase() === '9h';
                        const isEveningSlot = ['18h', '18:00', '20h', '20:00'].includes(String(slotId).toLowerCase());

                        // 1. Nhắc nhở đúng mốc báo cáo
                        if ((sched.remind_enabled ?? true) && slotRemindTime && currentTimeStr === slotRemindTime) {
                            console.log(`[Telesale Dynamic Cron] Nhắc nộp mốc ${slotLabel} nhóm ${g.group_name || groupId} lúc ${slotRemindTime}...`);
                            await sendTelesaleReminder(groupId, {
                                slotId,
                                slotLabel,
                                remindTime: slotRemindTime,
                                deadlineTime: slotDeadlineTime,
                                isOverdueReminder: false
                            });
                        }

                        // 2. Nhắc nhở lại sau 30 phút nếu chưa báo cáo
                        if (overdueRemindEnabled && slotLateRemindTime && currentTimeStr === slotLateRemindTime) {
                            console.log(`[Telesale Dynamic Cron] Nhắc lại quá hạn 30p mốc ${slotLabel} nhóm ${g.group_name || groupId} lúc ${slotLateRemindTime}...`);
                            await sendTelesaleReminder(groupId, {
                                slotId,
                                slotLabel,
                                deadlineTime: slotDeadlineTime,
                                remindTime: slotLateRemindTime,
                                isOverdueReminder: true,
                                overdueHours: 1,
                                overdueMinutes: 30
                            });
                        }

                        // 3. Quét hạn chót và áp phạt
                        if ((sched.penalty_enabled ?? true) && slotDeadlineTime && currentTimeStr === slotDeadlineTime) {
                            console.log(`[Telesale Dynamic Cron] Quét hạn chót mốc ${slotLabel} nhóm ${g.group_name || groupId} lúc ${slotDeadlineTime}...`);
                            await scanTelesaleDeadline(groupId, slotPenaltyAmount, { slotId, deadlineTime: slotDeadlineTime });
                        }

                        // 4. Tổng kết theo mốc giờ
                        if ((sched.summary_enabled ?? true) && slotSummaryTime && currentTimeStr === slotSummaryTime) {
                            console.log(`[Telesale Dynamic Cron] Tổng kết mốc ${slotLabel} nhóm ${g.group_name || groupId} lúc ${slotSummaryTime}...`);
                            if (isAdsSummary && is09h && sendMonthlyAdsSummary) {
                                // 10:01 là mốc chốt bắt buộc của báo cáo tháng ADS.
                                await sendMonthlyAdsSummary(groupId, { force: true, slotId });
                            } else if (isAdsSummary && isEveningSlot && sendEveningAdsSummary) {
                                // 19:01 là mốc chốt của báo cáo cuối ngày ADS:
                                // Nếu ai đã nộp thì gửi báo cáo trước; nếu đủ hết rồi thì gửi tổng kết đầy đủ.
                                await sendEveningAdsSummary(groupId, { isCronSummaryTime: true, slotId });
                            } else {
                                await summarizeDailyTelesale(groupId, sched.summary_fields, { slotId });
                            }
                        }

                        // Với ADS, báo cáo mốc 09h được gửi ngay khi đủ người nộp,
                        // không cần chờ đến 10:01.
                        if (
                            isAdsSummary &&
                            is09h &&
                            sendMonthlyAdsSummary &&
                            slotSummaryTime &&
                            slotRemindTime &&
                            currentTimeStr !== slotSummaryTime
                        ) {
                            const toMinutes = (time) => {
                                const match = String(time).match(/^(\d{1,2}):(\d{2})$/);
                                return match ? Number(match[1]) * 60 + Number(match[2]) : null;
                            };
                            const nowMinutes = toMinutes(currentTimeStr);
                            const startMinutes = toMinutes(slotRemindTime);
                            const summaryMinutes = toMinutes(slotSummaryTime);
                            if (
                                nowMinutes !== null &&
                                startMinutes !== null &&
                                summaryMinutes !== null &&
                                nowMinutes >= startMinutes &&
                                nowMinutes < summaryMinutes
                            ) {
                                await sendMonthlyAdsSummary(groupId, { force: false, slotId });
                            }
                        }

                        // Tương tự cho mốc cuối ngày ADS (18h):
                        // Gửi ngay khi toàn bộ ads đã nộp đủ trước 19h, không cần chờ đến 19:01.
                        if (
                            isAdsSummary &&
                            isEveningSlot &&
                            sendEveningAdsSummary &&
                            slotSummaryTime &&
                            slotRemindTime &&
                            currentTimeStr !== slotSummaryTime
                        ) {
                            const toMinutes = (time) => {
                                const match = String(time).match(/^(\d{1,2}):(\d{2})$/);
                                return match ? Number(match[1]) * 60 + Number(match[2]) : null;
                            };
                            const nowMinutes = toMinutes(currentTimeStr);
                            const startMinutes = toMinutes(slotRemindTime);
                            const summaryMinutes = toMinutes(slotSummaryTime);
                            if (
                                nowMinutes !== null &&
                                startMinutes !== null &&
                                summaryMinutes !== null &&
                                nowMinutes >= startMinutes &&
                                nowMinutes < summaryMinutes
                            ) {
                                await sendEveningAdsSummary(groupId, { force: false, slotId });
                            }
                        }
                    }

                    // Cuối ngày: Tổng kết toàn đội (nếu bật, chỉ áp dụng cho nhóm không phải Ads theo mốc dịch vụ đã có tổng kết mốc)
                    const isAdsGroup = String(features?.summary_template || '').toUpperCase() === 'BY_SERVICE';
                    const dailyFinalSummaryTime = sched.daily_final_summary_time || sched.summary_time || '19:00';
                    if (!isAdsGroup && (sched.daily_final_summary_enabled ?? true) && currentTimeStr === dailyFinalSummaryTime) {
                        console.log(`[Telesale Dynamic Cron] Tổng kết cuối ngày nhóm ${g.group_name || groupId} lúc ${dailyFinalSummaryTime}...`);
                        await summarizeDailyTelesale(groupId, sched.summary_fields, { isFinalDailySummary: true });
                    }
                } else {
                    const remindEnabled = sched.remind_enabled ?? true;
                    const remindTime = sched.remind_time || '18:00';

                    const penaltyEnabled = sched.penalty_enabled ?? true;
                    const deadlineTime = sched.deadline_time || '19:00';
                    const penaltyAmount = Number(sched.penalty_amount) || 50000;

                    const summaryEnabled = sched.summary_enabled ?? true;
                    const summaryTime = sched.summary_time || '19:00';
                    const summaryFields = sched.summary_fields || null;

                    const lateRemindTime = sched.late_remind_time || calculateLateRemindTime(deadlineTime, 1);

                    // 1. Nhắc nhở trước hạn chót
                    if (remindEnabled && currentTimeStr === remindTime) {
                        console.log(`[Telesale Dynamic Cron] Kích hoạt nhắc nộp nhóm ${g.group_name || groupId} lúc ${remindTime}...`);
                        await sendTelesaleReminder(groupId);
                    }

                    // 2. Nhắc nhở sau 1h kể từ hạn chót nếu chưa nộp
                    if (overdueRemindEnabled && lateRemindTime && currentTimeStr === lateRemindTime) {
                        console.log(`[Telesale Dynamic Cron] Kích hoạt nhắc nộp quá hạn 1h nhóm ${g.group_name || groupId} lúc ${lateRemindTime}...`);
                        await sendTelesaleReminder(groupId, {
                            deadlineTime,
                            remindTime: lateRemindTime,
                            isOverdueReminder: true,
                            overdueHours: 1
                        });
                    }

                    // 3. Quét hạn chót và áp phạt
                    if (penaltyEnabled && currentTimeStr === deadlineTime) {
                        console.log(`[Telesale Dynamic Cron] Kích hoạt quét hạn chót nhóm ${g.group_name || groupId} lúc ${deadlineTime}...`);
                        await scanTelesaleDeadline(groupId, penaltyAmount);
                    }

                    // 4. Tổng kết toàn đội
                    if (summaryEnabled && currentTimeStr === summaryTime) {
                        console.log(`[Telesale Dynamic Cron] Kích hoạt tổng kết ngày nhóm ${g.group_name || groupId} lúc ${summaryTime}...`);
                        await summarizeDailyTelesale(groupId, summaryFields);
                    }
                }

                // 5. Thông báo chia số 1 lần/ngày lúc 07:00 vào nhóm Team Page
                const leadShareEnabled = Boolean(sched.lead_share_notify_enabled);
                const leadShareTime = sched.lead_share_notify_time || '07:00';
                if (sendLeadShareNotification && leadShareEnabled && sched.lead_share_target_group_id && currentTimeStr === leadShareTime) {
                    console.log(`[Telesale Dynamic Cron] Gửi Thông báo chia số nhóm ${g.group_name || groupId} lúc ${leadShareTime}...`);
                    await sendLeadShareNotification(groupId);
                }

                // 6. Báo cáo toàn team cuối ngày gửi về danh sách ID Telegram cá nhân (DM)
                const personalDmEnabled = Boolean(sched.personal_dm_report_enabled);
                const hasPersonalRecipients = Array.isArray(sched.personal_dm_recipients) && sched.personal_dm_recipients.length > 0;
                if (sendPersonalTeamSummaryDM && personalDmEnabled && hasPersonalRecipients) {
                    const fallbackTime = sched.personal_dm_fallback_time || '19:00';
                    const afterCheckout = sched.personal_dm_after_checkout !== false;
                    const vnHourNum = Number(hours);

                    if (currentTimeStr === fallbackTime) {
                        console.log(`[Telesale Dynamic Cron] Gửi Báo cáo Team DM cá nhân (mốc chốt ${fallbackTime}) cho nhóm ${g.group_name || groupId}...`);
                        await sendPersonalTeamSummaryDM(groupId, { checkAllCheckedOut: false });
                    } else if (afterCheckout && vnHourNum >= 16) {
                        await sendPersonalTeamSummaryDM(groupId, { checkAllCheckedOut: true });
                    }
                }
            }
            // Chạy các lịch Báo cáo Cá Nhân Tự Động (DM) tạo trên Web Admin
            if (typeof runPersonalDmRulesTick === 'function') {
                await runPersonalDmRulesTick();
            }
        } catch (err) {
            console.error('[Telesale Dynamic Cron Dispatcher Error]:', err.message || err);
        }
    });

    return [dispatcherJob];
}
