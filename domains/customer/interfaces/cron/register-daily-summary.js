/**
 * Lịch tự động cuối ngày theo giờ Việt Nam:
 *   - 18:30: Nhắc báo cáo cuối ngày ("Có báo cáo thì điền — không có thì ghi Không có")
 *   - 21:00: Tự động quét & tổng hợp Báo cáo Ngày + Cộng dồn Tháng đúng danh mục từng nhóm
 */

const REMINDER_CRON = '30 18 * * *';
const DAILY_SUMMARY_CRON = '0 21 * * *';

export function registerCustomerDailySummary({ cron, summarizeDailyCustomers, sendEndOfDayReminder }) {
    const jobs = [];
    if (typeof sendEndOfDayReminder === 'function') {
        jobs.push(cron.schedule(REMINDER_CRON, sendEndOfDayReminder, { timezone: 'Asia/Ho_Chi_Minh' }));
    }
    if (typeof summarizeDailyCustomers === 'function') {
        jobs.push(cron.schedule(DAILY_SUMMARY_CRON, summarizeDailyCustomers, { timezone: 'Asia/Ho_Chi_Minh' }));
    }
    return jobs;
}
