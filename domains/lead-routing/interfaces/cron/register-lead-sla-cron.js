/**
 * Cron tự động cho Lead Routing:
 *   - Mỗi 2 phút: quét SLA 10p nhắc / 20p tự thu hồi chuyển Tele tiếp theo.
 *   - 08:00 sáng mỗi ngày: gửi danh sách khách hẹn trong ngày vào nhóm Lễ tân mỗi cơ sở.
 */
export function registerLeadSlaCron({ cron, leadService, leadSheetSync }) {
    if (!cron || !leadService) return [];
    let slaRunning = false;
    let sheetRunning = false;

    // Quét SLA mỗi 30 giây để thực thi chuẩn Rule cứng 3 phút (2p nhắc gấp / 3p tự thu hồi)
    const slaJob = cron.schedule('*/30 * * * * *', async () => {
        if (slaRunning) return;
        slaRunning = true;
        try {
            const stats = await leadService.runSlaSweep();
            if (stats.reminded > 0 || stats.reassigned > 0) {
                console.log(`[Lead SLA] Đã nhắc ${stats.reminded}, thu hồi chuyển Tele ${stats.reassigned}.`);
            }
        } catch (err) {
            console.error('[Lead SLA] Sweep error:', err?.message || err);
        } finally {
            slaRunning = false;
        }
    }, { timezone: 'Asia/Ho_Chi_Minh' });

    // Quét Google Sheet Data của Team Page mỗi 1 phút (an toàn Quota Google API)
    const sheetJob = cron.schedule('* * * * *', async () => {
        if (sheetRunning || !leadSheetSync) return;
        sheetRunning = true;
        try {
            const polled = await leadSheetSync.pollAllConfiguredSheets();
            const imported = polled.reduce((acc, s) => acc + (s.imported || 0), 0);
            if (imported > 0) console.log(`[LeadSheetSync] Đã quét & chia tự động ${imported} số mới từ Google Sheet.`);
        } catch (err) {
            console.error('[LeadSheetSync] Poll error:', err?.message || err);
        } finally {
            sheetRunning = false;
        }
    }, { timezone: 'Asia/Ho_Chi_Minh' });

    const morningJob = cron.schedule('0 8 * * *', async () => {
        try {
            await leadService.sendMorningAppointmentDigest();
        } catch (err) {
            console.error('[Lead SLA] Morning digest error:', err?.message || err);
        }
    }, { timezone: 'Asia/Ho_Chi_Minh' });

    return [slaJob, sheetJob, morningJob];
}
