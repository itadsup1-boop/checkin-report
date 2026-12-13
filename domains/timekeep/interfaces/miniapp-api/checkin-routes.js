/**
 * Mini App điểm danh video.
 *
 * Hợp đồng tương thích — giữ nguyên đường dẫn và tên field multipart:
 * `POST /api/timekeep/checkin/save` (field `video_file`).
 */
export function registerCheckinRoutes({ botApp, multer, fs, path, uploadDir, saveCheckin }) {
    const checkinStorage = multer.diskStorage({
        destination: (req, file, cb) => {
            fs.mkdirSync(uploadDir, { recursive: true });
            cb(null, uploadDir);
        },
        filename: (req, file, cb) => {
            const telegramId = req.verifiedTelegramId || req.body.telegram_id || 'user';
            const ext = path.extname(file.originalname) || '.mp4';
            cb(null, `checkin_${telegramId}_${Date.now()}${ext}`);
        }
    });
    const uploadCheckin = multer({ storage: checkinStorage, limits: { fileSize: 200 * 1024 * 1024 } });

    botApp.post('/api/timekeep/checkin/save', (req, res, next) => {
        req.uploadStartedAt = Date.now();
        next();
    }, uploadCheckin.single('video_file'), async (req, res) => {
        try {
            const received = Date.now();
            const result = await saveCheckin(req);
            if (!result.ok) {
                return res.status(result.status).json({ success: false, message: result.message });
            }

            const timing = key => {
                const n = Number(req.body?.[key]);
                return Number.isFinite(n) && n >= 0 && n < 3600000 ? Math.round(n) : null;
            };
            console.log('[Attendance timing]', JSON.stringify({
                mode: result.isCheckout ? 'out' : 'in', bytes: req.file?.size,
                gpsMs: timing('gps_ms'), openToSubmitMs: timing('open_to_submit_ms'),
                receiveMs: received - req.uploadStartedAt, saveMs: Date.now() - received
            }));
            const area = result.area ? await Promise.race([result.area, new Promise(resolve => setTimeout(resolve, 1100, ''))]) : '';
            res.json({ success: true, message: result.message, isCheckout: Boolean(result.isCheckout), googleMapsUrl: result.googleMapsUrl, area });
            result.runBackgroundTask?.();
        } catch (error) {
            console.error('[Save Checkin Error]:', error);
            res.status(500).json({ success: false, message: 'Lỗi hệ thống: ' + error.message });
        }
    });
}
