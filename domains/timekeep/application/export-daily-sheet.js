/**
 * Use case: xuất dữ liệu chấm công trong ngày sang Google Sheet (cron 23:00).
 *
 * Dùng lại bảng chấm công đã liên kết. Không tạo DailyExport.
 */

export function createExportDailySheet({ repository, sheetWriter, syncExisting }) {
    return async function exportDailySheet() {
        try {
            console.log('[Cron] Starting daily export to Google Spreadsheet');
            if (syncExisting) {
                const result = await syncExisting();
                if (result?.success === false) throw Error(result.message);
                console.log('[Cron] Đã đồng bộ bảng chấm công hiện có');
                return;
            }
            const today = new Date();
            const dateStr = today.toISOString().slice(0, 10);
            const data = await repository.exportRowsOfDay(dateStr);

            const rows = [];
            rows.push(['Type', 'Group ID', 'User ID', 'Date', 'Details']);
            for (const r of data.settings || []) rows.push(['Schedule', r.telegram_group_id, '', dateStr, JSON.stringify(r)]);

            data.checkins.forEach(r => {
                rows.push(['Checkin', r.group_id, r.user_id, r.date, `Video: ${r.video_file_id}`]);
            });
            data.penalties.forEach(r => {
                rows.push(['Penalty', r.group_id, r.user_id, r.date, `${r.violation_type} - ${r.amount}`]);
            });
            data.leaves.forEach(r => {
                rows.push(['Leave', r.group_id, r.user_id, r.date, `${r.reason}`]);
            });

            await sheetWriter.writeDailyExport(rows);
            console.log('[Cron] Export completed successfully');
        } catch (err) {
            console.error('[Cron] Error during daily export:', err);
        }
    };
}
