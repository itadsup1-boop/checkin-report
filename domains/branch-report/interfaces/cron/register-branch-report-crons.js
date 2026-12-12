/**
 * Cron động mỗi phút cho domain Báo Cáo Cơ Sở:
 * - Nhắc nộp báo cáo theo giờ cấu hình từng nhóm (mặc định 18:00 — 1h trước 19:00).
 * - Gửi báo cáo tổng cuối ngày sau giờ chốt (mặc định 19:00).
 * Bọc try/catch độc lập và chống chạy trùng qua bảng `branch_report_cron_dedup`.
 */

import { getCurrentHHMMVN, getTodayDateVN } from '../../application/branch-report-service.js';
import { runBranchReportBackup } from '../../../../scripts/backup-branch-report.mjs';

export function registerBranchReportCrons({
    cron,
    bot,
    pool,
    repository,
    branchReportService
}) {
    if (!cron) return null;

    let lastBackupDate = '';

    return cron.schedule('* * * * *', async () => {
        try {
            const nowHHMM = getCurrentHHMMVN();
            const todayStr = getTodayDateVN();

            // Tự động sao lưu toàn bộ dữ liệu Báo Cáo Cơ Sở mỗi đêm lúc 23:30 giờ VN
            if (nowHHMM === '23:30' && lastBackupDate !== todayStr && pool) {
                lastBackupDate = todayStr;
                runBranchReportBackup({ dbPool: pool })
                    .then(res => console.log(`[BranchReport AutoBackup] Đã sao lưu: ${res.fileName}`, res.counts))
                    .catch(err => console.error('[BranchReport AutoBackup Error]:', err.message || err));
            }

            const groups = await repository.findActiveBranchReportGroups();

            for (const group of groups) {
                try {
                    const config = await repository.getConfig(group.telegram_group_id);
                    const features = config.features || {};

                    if (features.auto_reminder_enabled && features.reminder_time === nowHHMM) {
                        await branchReportService.sendGroupReminder({
                            telegramGroupId: group.telegram_group_id,
                            reportDate: todayStr,
                            bot,
                            force: false
                        });
                    }

                    if (features.auto_summary_enabled && features.summary_send_time === nowHHMM) {
                        await branchReportService.sendDailySummary({
                            telegramGroupId: group.telegram_group_id,
                            reportDate: todayStr,
                            bot,
                            force: false
                        });
                    }
                } catch (groupErr) {
                    console.error(
                        `[BranchReport Cron Error] group=${group.telegram_group_id}:`,
                        groupErr.message || groupErr
                    );
                }
            }
        } catch (err) {
            console.error('[BranchReport Cron Error]:', err.message || err);
        }
    });
}
