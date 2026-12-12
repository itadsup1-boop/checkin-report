/**
 * Use case: Tổng kết toàn đội Telesale cuối ngày (lúc 19:00).
 */

import {
    buildConsolidatedTelesaleTeamSummary,
    buildTelesaleDailyTeamSummary,
    buildTelesaleWarningSummaryMessage,
    prepareConsolidatedTeamData
} from '../domain/telesale-messages.js';
import { renderTeamTelesaleReportImage } from '../infrastructure/image/telesale-report-card-image.js';
import { TELESALE_THRESHOLDS } from '../domain/telesale-rules.js';

export function createSummarizeDailyTelesale({
    telesaleRepository,
    bot,
    now = () => new Date()
}) {
    return async function summarizeDailyTelesale(targetGroupId = null, customSummaryFields = null, options = {}) {
        try {
            const currentDate = now();
            const vnDateObj = new Date(currentDate.getTime() + 7 * 3600 * 1000);
            const dateStr = vnDateObj.toISOString().split('T')[0];
            const dParts = dateStr.split('-');
            const displayDate = dParts.length === 3 ? `${dParts[2]}/${dParts[1]}/${dParts[0]}` : dateStr;

            const groups = await telesaleRepository.findActiveTelesaleGroups();
            if (!groups || groups.length === 0) return;

            const targetGroups = targetGroupId
                ? groups.filter(g => String(g.telegram_group_id) === String(targetGroupId))
                : groups;

            if (targetGroups.length === 0) return;

            const baseSlotId = options?.slotId || null;

            for (const g of targetGroups) {
                const groupId = g.telegram_group_id;

                let config = null;
                if (typeof telesaleRepository.getFormConfig === 'function') {
                    try {
                        config = await telesaleRepository.getFormConfig(groupId);
                        if (config?.schedule_settings?.summary_enabled === false) {
                            continue;
                        }
                    } catch (e) {
                        // ignore config error
                    }
                }

                // Xác định slotId hiệu lực:
                // Đối với nhóm nhiều ca/mốc (MULTI_SLOT):
                // Khi thống kê cuối buổi (isFinalDailySummary) hoặc tổng kết cuối ngày,
                // chỉ thống kê báo cáo của mốc 18h (hoặc mốc cuối cùng), KHÔNG cộng dồn các mốc trước (09h, 12h).
                let effectiveSlotId = baseSlotId;
                const scheduleMode = config?.features?.schedule_mode || config?.schedule_settings?.schedule_mode;
                const slots = config?.schedule_settings?.slots;
                const isMultiSlot = scheduleMode === 'MULTI_SLOT' || (Array.isArray(slots) && slots.length > 0);

                if (!effectiveSlotId && isMultiSlot) {
                    const slot18 = Array.isArray(slots)
                        ? slots.find(s => {
                            const sid = String(s.id || '').toLowerCase().trim();
                            const slabel = String(s.label || '').toLowerCase().trim();
                            return sid === '18h' || sid === '18:00' || slabel === '18h' || slabel === '18:00';
                        })
                        : null;
                    const finalSlotId = slot18 ? slot18.id : (slots && slots.length > 0 ? slots[slots.length - 1].id : '18h');

                    // Tuyệt đối không cộng dồn các khung giờ trong ngày:
                    // Luôn luôn chỉ lấy mốc báo cáo 18h (hoặc mốc cuối) khi tổng kết cuối ngày.
                    effectiveSlotId = finalSlotId;
                }

                const isManualSummary = Boolean(options?.manual || options?.force);
                const intervalDays = Math.max(1, Number(config?.schedule_settings?.summary_interval_days) || 1);
                const dayOfMonth = Number(dParts[2]);
                if (!isManualSummary && intervalDays > 1 && dayOfMonth % intervalDays !== 0) {
                    console.log(`[Telesale] Nhóm ${groupId} cấu hình tự tổng kết mỗi ${intervalDays} ngày — bỏ qua ngày ${dateStr}.`);
                    continue;
                }

                const summaryRes = await telesaleRepository.getDailyGroupSummary(groupId, dateStr, effectiveSlotId);
                const reports = summaryRes?.reports || [];
                const totals = summaryRes?.totals || {};
                const dynamicTotals = summaryRes?.dynamicTotals || {};

                if ((!reports || reports.length === 0) && !config?.features?.consolidated_team_summary) continue;

                const memberSummaries = reports.map(r => ({
                    name: r.full_name || r.employee_name || 'Nhân sự',
                    so_nhan: r.so_nhan,
                    tong_vang: r.so_trung_knc_vang ?? 0,
                    tong_lich: r.tong_lich,
                    tong_toi: r.tong_toi_hnay,
                    lich_ngay_mai: r.lich_ngay_mai,
                    tong_ds_hnay: r.tong_ds_hnay
                }));

                const sheetId = g.customer_sheet_id || '1gQYXoylEysKKqUpYMxAzLw1nA7KC89eC-FO4kSzhlYU';
                const sheetUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/edit`;

                // Chế độ tổng hợp DUY NHẤT 1 tin nhắn cho toàn bộ team (Hôm nay + Cộng dồn tháng + Cảnh báo tỉ lệ)
                if (config?.features?.consolidated_team_summary) {
                    const fromDate = `${dParts[0]}-${dParts[1]}-01`;
                    const monthLabel = `T${dParts[1]}/${dParts[0]}`;
                    let monthlyReports = [];
                    if (typeof telesaleRepository.getMonthlyEmployeeSummary === 'function') {
                        try {
                            monthlyReports = await telesaleRepository.getMonthlyEmployeeSummary({
                                telegramGroupId: groupId,
                                fromDate,
                                toDate: dateStr
                            });
                        } catch (mErr) {
                            console.warn(`[Telesale] Lỗi lấy báo cáo tháng theo nhân sự nhóm ${groupId}:`, mErr.message);
                        }
                    }

                    if (reports.length === 0 && monthlyReports.length === 0) continue;

                    const consolidatedMsg = buildConsolidatedTelesaleTeamSummary({
                        dateStr: displayDate,
                        monthLabel,
                        todayReports: reports,
                        monthlyReports,
                        warningPercent: TELESALE_THRESHOLDS.TOI_WARNING_PERCENT,
                        rewardPercent: TELESALE_THRESHOLDS.TOI_REWARD_PERCENT,
                        sheetUrl
                    });

                    const consolidatedDedupKey = `summary:${groupId}:${dateStr}:consolidated`;
                    let canSendConsolidated = true;
                    if (!isManualSummary && typeof telesaleRepository.acquireNotificationLock === 'function') {
                        const acquired = await telesaleRepository.acquireNotificationLock(consolidatedDedupKey);
                        if (!acquired) {
                            canSendConsolidated = false;
                            console.log(`[Telesale] Báo cáo gộp nhóm ${groupId} ngày ${dateStr} đã được gửi, bỏ qua.`);
                        }
                    }

                    if (canSendConsolidated) {
                        const teamData = prepareConsolidatedTeamData({
                            todayReports: reports,
                            monthlyReports
                        });
                        let sentPhoto = false;
                        if (typeof bot?.telegram?.sendPhoto === 'function') {
                            try {
                                const pngBuffer = await renderTeamTelesaleReportImage({
                                    dateStr: displayDate,
                                    monthLabel,
                                    ...teamData
                                });
                                const caption = `📊 <b>BÁO CÁO TEAM TELESALE — ${displayDate}</b>${sheetUrl ? `\n📄 <a href="${sheetUrl}">Google Sheet</a>` : ''}`;
                                await bot.telegram.sendPhoto(
                                    groupId,
                                    { source: pngBuffer },
                                    { caption, parse_mode: 'HTML' }
                                );
                                sentPhoto = true;
                            } catch (imgErr) {
                                console.warn(`[Telesale] Lỗi render ảnh báo cáo nhóm ${groupId}, chuyển sang text:`, imgErr.message);
                            }
                        }

                        if (!sentPhoto) {
                            await bot.telegram.sendMessage(groupId, consolidatedMsg, {
                                parse_mode: 'HTML',
                                disable_web_page_preview: true
                            }).catch(err => {
                                console.error(`[Telesale] Lỗi gửi báo cáo gộp nhóm ${groupId}:`, err.message);
                            });
                        }
                    }
                    continue;
                }

                const summaryFields = customSummaryFields || config?.schedule_settings?.summary_fields || null;

                const summaryTemplate = config?.features?.summary_template || 'BY_EMPLOYEE';

                // Lấy tổng hợp từ đầu tháng đến nay: Chỉ áp dụng cho mốc 09h hoặc tổng kết cuối ngày.
                // Mốc 12h và 18h là báo cáo trong ngày thì KHÔNG cộng dồn tháng.
                let monthlySummary = null;
                const slotClean = String(effectiveSlotId || '').toLowerCase().trim();
                const isCumulativeSlot = Boolean(options?.isFinalDailySummary) || !effectiveSlotId || slotClean === '09h' || slotClean === '9h';

                if (isCumulativeSlot && typeof telesaleRepository.getMonthlyTeamSummaryByProject === 'function') {
                    try {
                        const fromDate = `${dParts[0]}-${dParts[1]}-01`;
                        monthlySummary = await telesaleRepository.getMonthlyTeamSummaryByProject({
                            telegramGroupId: groupId,
                            fromDate,
                            toDate: dateStr
                        });
                    } catch (err) {
                        console.warn(`[Telesale] Không thể lấy tổng hợp tháng cho nhóm ${groupId}:`, err.message);
                    }
                }

                const summaryMsg = buildTelesaleDailyTeamSummary({
                    dateStr: displayDate,
                    teamTotals: totals,
                    memberSummaries,
                    sheetUrl,
                    dynamicFields: config?.fields || null,
                    summaryFields,
                    dynamicTotals,
                    summaryTemplate,
                    byService: summaryRes?.byService || {},
                    byProject: summaryRes?.byProject || {},
                    reportSlot: effectiveSlotId || null,
                    monthlySummary,
                    isFinalDailySummary: Boolean(options?.isFinalDailySummary || (!baseSlotId && isMultiSlot)),
                    isPreliminary: Boolean(options?.isPreliminary),
                    isCompleteSummary: Boolean(options?.isCompleteSummary),
                    wasPostPartial: Boolean(options?.wasPostPartial)
                });

                let summaryDedupKey;
                if (options?.isFinalDailySummary || (!baseSlotId && isMultiSlot)) {
                    summaryDedupKey = `summary:${groupId}:${dateStr}:final`;
                } else if (effectiveSlotId) {
                    summaryDedupKey = `summary:${groupId}:${dateStr}:${effectiveSlotId}`;
                } else {
                    summaryDedupKey = `summary:${groupId}:${dateStr}`;
                }

                let canSendSummary = true;
                if (!isManualSummary && typeof telesaleRepository.acquireNotificationLock === 'function') {
                    const acquired = await telesaleRepository.acquireNotificationLock(summaryDedupKey);
                    if (!acquired) {
                        canSendSummary = false;
                        console.log(`[Telesale] Tổng kết ngày nhóm ${groupId} ngày ${dateStr} đã được gửi bởi tiến trình khác, bỏ qua.`);
                    }
                }

                if (canSendSummary) {
                    await bot.telegram.sendMessage(groupId, summaryMsg, {
                        parse_mode: 'HTML',
                        disable_web_page_preview: true
                    }).catch(err => {
                        console.error(`[Telesale] Lỗi gửi tổng kết ngày nhóm ${groupId}:`, err.message);
                    });
                }

                // Thống kê hiệu suất: Khen thưởng Tới (> 19%), Cảnh báo Lịch (< 25%), Cảnh báo Tới (< 15%) - Chỉ áp dụng cho nhóm Telesale truyền thống
                if (summaryTemplate !== 'BY_SERVICE') {
                    const toiRewards = [];
                    const lichWarnings = [];
                    const toiWarnings = [];

                    for (const r of reports) {
                        const name = r.full_name || r.employee_name || 'Nhân sự';
                        const soNhan = Number(r.so_nhan || 0);
                        const tongLich = Number(r.tong_lich || 0);
                        const tongToi = Number(r.tong_toi_hnay || 0);
                        const tyLeLich = soNhan > 0 ? Number(((tongLich / soNhan) * 100).toFixed(1)) : 0;
                        const tyLeToi = soNhan > 0 ? Number(((tongToi / soNhan) * 100).toFixed(1)) : 0;

                        if (soNhan > 0 && tyLeToi > TELESALE_THRESHOLDS.TOI_REWARD_PERCENT) {
                            toiRewards.push({
                                name,
                                so_nhan: soNhan,
                                tong_toi: tongToi,
                                ty_le_toi: tyLeToi
                            });
                        }

                        if (soNhan > 0 && tyLeLich < TELESALE_THRESHOLDS.LICH_WARNING_PERCENT) {
                            lichWarnings.push({
                                name,
                                so_nhan: soNhan,
                                tong_lich: tongLich,
                                ty_le_lich: tyLeLich
                            });
                        }

                        if (soNhan > 0 && tyLeToi < TELESALE_THRESHOLDS.TOI_WARNING_PERCENT) {
                            toiWarnings.push({
                                name,
                                so_nhan: soNhan,
                                tong_toi: tongToi,
                                ty_le_toi: tyLeToi
                            });
                        }
                    }

                    const warningMsg = buildTelesaleWarningSummaryMessage({
                        dateStr: displayDate,
                        lichWarnings,
                        toiWarnings,
                        toiRewards
                    });

                    if (warningMsg) {
                        const warningDedupKey = `warning:${groupId}:${dateStr}`;
                        let canSendWarning = true;
                        if (typeof telesaleRepository.acquireNotificationLock === 'function') {
                            const acquired = await telesaleRepository.acquireNotificationLock(warningDedupKey);
                            if (!acquired) {
                                canSendWarning = false;
                                console.log(`[Telesale] Cảnh báo hiệu suất nhóm ${groupId} ngày ${dateStr} đã được gửi bởi tiến trình khác, bỏ qua.`);
                            }
                        }

                        if (canSendWarning) {
                            await bot.telegram.sendMessage(groupId, warningMsg, {
                                parse_mode: 'HTML',
                                disable_web_page_preview: true
                            }).catch(err => {
                                console.error(`[Telesale] Lỗi gửi cảnh báo hiệu suất nhóm ${groupId}:`, err.message);
                            });
                        }
                    }
                }
            }
        } catch (err) {
            console.error('[Telesale] Lỗi tiến trình tổng kết ngày 19:00:', err.message || err);
        }
    };
}
