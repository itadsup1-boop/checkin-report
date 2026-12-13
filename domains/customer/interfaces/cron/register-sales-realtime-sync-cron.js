/**
 * Quét bù và tổng hợp lúc khởi động, sau đó mỗi 20 phút. Ghi trực tiếp khi nhập vẫn chạy riêng.
 *   - Tìm mọi hồ sơ khách hàng chưa ghi vào Google Sheet Doanh số (trừ đơn đã từ chối)
 *   - Tự động đẩy lên tab `DT TỰ ĐỘNG (BOT)` để các tab tổng hợp theo ngày & theo tháng
 *     (`TỔNG HỢP DS (BOT)`, `DS THEO NHÂN VIÊN (BOT)`, `DS THEO DỊCH VỤ (BOT)`) tự cập nhật tức thì.
 */

export function registerSalesRealtimeSyncCron({ cron, salesRepository, salesSheet, refresh }) {
    if (!cron || !salesRepository || !salesSheet) return;
    let isRunning = false;

    async function sweepUnsyncedRecords() {
        if (isRunning) return;
        isRunning = true;
        try {
            const pending = await salesRepository.findUnsyncedSalesRecords(50);
            if (!pending || pending.length === 0) return;

            let syncedCount = 0;
            for (const rec of pending) {
                try {
                    const res = await salesSheet.syncApprovedRecord(rec.sales_sheet_id, rec);
                    if (res?.synced) {
                        await salesRepository.markSalesSheetSynced(rec.id, res.rowNumber);
                        syncedCount += 1;
                    }
                } catch (recErr) {
                    const msg = recErr?.message || String(recErr);
                    console.error(`[Sales Realtime Scanner] Lỗi đồng bộ hồ sơ ${rec.id}:`, msg);
                    if (msg.includes('429') || msg.includes('Quota')) break;
                }
            }
            if (syncedCount > 0) {
                console.log(`[Sales Realtime Scanner] Đã tự động quét & đồng bộ ${syncedCount}/${pending.length} hồ sơ lên Google Sheet.`);
            }
        } catch (err) {
            console.error('[Sales Realtime Scanner] Lỗi quét định kỳ:', err?.message || err);
        } finally {
            try {
                if (refresh) await refresh();
            } catch (err) {
                console.error('[Sales summary] Không cập nhật được báo cáo', err.code || err.name);
            }
            isRunning = false;
        }
    }

    const job = cron.schedule('*/20 * * * *', sweepUnsyncedRecords, { timezone: 'Asia/Ho_Chi_Minh' });
    const startup = setTimeout(sweepUnsyncedRecords, 5000);
    return { job, startup };
}
