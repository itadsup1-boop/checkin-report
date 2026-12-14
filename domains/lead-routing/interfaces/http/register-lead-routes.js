/**
 * HTTP API cho Lead Routing:
 *   - POST /api/leads/webhook     : Webhook nhận số tự động từ Pancake / Landing Page / Facebook Lead Ads
 *   - GET  /api/admin/leads       : Danh sách số & trạng thái 8 chặng
 *   - GET  /api/admin/leads/funnel: Tỷ lệ chuyển đổi phễu Page -> Tele -> Hẹn -> Đến -> Chốt
 *   - GET/PUT /api/admin/leads/rules : Cấu hình rule chia số & SLA theo cơ sở
 */
import multer from 'multer';

const uploadRecording = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 25 * 1024 * 1024 }
});

export function registerLeadRoutes({ app, leadService, leadSheetSync, repository, callRecordingService = null, getAdminAuthContext, botUrl = 'http://localhost:3009' }) {
    if (!app) return;

    // Trang chuyển hướng gọi điện 1 chạm cho nút Inline "📞 Gọi ngay" trên Telegram
    app.get('/call/:phone', (req, res) => {
        const digits = String(req.params.phone || '').replace(/[^0-9+]/g, '').slice(0, 16);
        if (!digits || digits.length < 7) {
            return res.status(400).send('Số điện thoại không hợp lệ.');
        }
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        return res.send(`<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta http-equiv="refresh" content="0;url=tel:${digits}" />
<title>Gọi ${digits}</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f172a;color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;padding:24px;box-sizing:border-box}
  .card{width:100%;max-width:360px;background:#1e293b;border-radius:16px;padding:24px;text-align:center;box-shadow:0 12px 32px rgba(0,0,0,.35)}
  .num{font-size:28px;font-weight:700;letter-spacing:1px;margin:12px 0 20px;color:#38bdf8}
  .btn{display:block;width:100%;padding:16px;border-radius:12px;background:#16a34a;color:#fff;font-size:18px;font-weight:700;text-decoration:none;box-sizing:border-box}
  .hint{font-size:13px;color:#94a3b8;margin-top:14px}
</style>
</head>
<body>
  <div class="card">
    <div>Đang mở trình gọi điện...</div>
    <div class="num">${digits}</div>
    <a class="btn" href="tel:${digits}">📞 BẤM GỌI NGAY</a>
    <div class="hint">Nếu máy không tự quay số, hãy bấm nút màu xanh ở trên.</div>
  </div>
  <script>window.location.href = 'tel:${digits}';</script>
</body>
</html>`);
    });

    // Webhook công khai (bảo vệ bằng LEAD_WEBHOOK_SECRET nếu có cấu hình trong .env)
    app.post('/api/leads/webhook', async (req, res) => {
        try {
            const secret = process.env.LEAD_WEBHOOK_SECRET;
            if (secret && req.headers['x-webhook-secret'] !== secret && req.query.secret !== secret) {
                return res.status(401).json({ success: false, message: 'Unauthorized webhook secret' });
            }
            const b = req.body || {};
            const phone = b.phone || b.phone_number || b.sdt || '';
            const customerName = b.customer_name || b.name || b.full_name || '';
            const branchCode = b.branch_code || b.branch || 'US';
            const sourcePage = b.source_page || b.page_name || b.source || 'Webhook';
            const serviceInterest = b.service_interest || b.service || b.note || '';
            const result = await leadService.intakeLead({
                phone,
                customerName,
                branchCode,
                sourcePage,
                serviceInterest,
                notes: b.notes || '',
                createdByName: sourcePage
            });
            if (!result.ok) {
                return res.status(result.code === 'DUPLICATE_ACTIVE_LEAD' ? 409 : 400).json({ success: false, ...result });
            }
            return res.json({ success: true, lead: result.lead, assigned_tele: result.assignedTele });
        } catch (err) {
            return res.status(500).json({ success: false, message: err.message });
        }
    });

    app.get('/api/admin/leads', async (req, res) => {
        try {
            if (getAdminAuthContext) await getAdminAuthContext(req);
            const rows = await repository.listRecentLeads({
                branchCode: req.query.branch_code,
                status: req.query.status,
                limit: req.query.limit
            });
            res.json({ ok: true, leads: rows });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    app.get('/api/admin/leads/funnel', async (req, res) => {
        try {
            if (getAdminAuthContext) await getAdminAuthContext(req);
            const month = req.query.month || new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7);
            const [all, us, uk] = await Promise.all([
                repository.getFunnelSummary({ month }),
                repository.getFunnelSummary({ branchCode: 'US', month }),
                repository.getFunnelSummary({ branchCode: 'UK', month })
            ]);
            res.json({ ok: true, month, all, us, uk });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    app.get('/api/admin/leads/rules', async (req, res) => {
        try {
            if (getAdminAuthContext) await getAdminAuthContext(req);
            const rules = await repository.listRules();
            res.json({ ok: true, rules });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    app.put('/api/admin/leads/rules/:branchCode', async (req, res) => {
        try {
            if (getAdminAuthContext) await getAdminAuthContext(req);
            const updated = await repository.updateRule(req.params.branchCode, req.body || {});
            if (!updated) return res.status(404).json({ error: 'Không tìm thấy cấu hình cơ sở' });
            res.json({ ok: true, rule: updated });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    // Quét ngay Google Sheet lấy số của Team Page -> tự chia số Tele & gửi Telegram
    app.post('/api/admin/leads/poll-sheets', async (req, res) => {
        try {
            if (getAdminAuthContext) await getAdminAuthContext(req);
            if (leadSheetSync) {
                const summary = await leadSheetSync.pollAllConfiguredSheets();
                return res.json({ ok: true, summary });
            }
            // Nếu gọi từ API port 3001 thì chuyển tiếp sang Bot port 3009 (nơi có bot Telegram)
            const fwd = await fetch(`${botUrl}/api/admin/leads/poll-sheets`, { method: 'POST' });
            const data = await fwd.json();
            return res.status(fwd.status).json(data);
        } catch (err) {
            return res.status(500).json({ error: err.message });
        }
    });

    // --- TỔNG ĐÀI ASTERISK + WEBRTC DIALER + TỰ ĐỘNG LƯU GHI ÂM DRIVE ---
    if (callRecordingService) {
        // Lấy thông số máy nhánh SIP & thông tin khách cho màn hình WebRTC Dialer
        app.get('/api/pbx/dialer-config', async (req, res) => {
            try {
                const cfg = await callRecordingService.getDialerConfig({
                    leadId: req.query.lead_id || null,
                    teleTgId: req.query.tg_id || null,
                    extension: req.query.ext || null
                });
                return res.json({ ok: true, ...cfg });
            } catch (err) {
                return res.status(500).json({ ok: false, error: err.message });
            }
        });

        // Webhook từ Asterisk bắn về ngay khi cúp máy (nhận file .mp3/.wav hoặc JSON link ghi âm)
        app.post('/api/pbx/call-ended', uploadRecording.single('recording'), async (req, res) => {
            try {
                const secret = process.env.PBX_WEBHOOK_SECRET;
                if (secret && req.headers['x-pbx-secret'] !== secret && req.query.secret !== secret && req.body?.secret !== secret) {
                    return res.status(401).json({ ok: false, error: 'Unauthorized PBX secret' });
                }
                const b = req.body || {};
                const result = await callRecordingService.handleCallEnded({
                    callUid: b.call_uid || b.uniqueid || b.linkedid,
                    leadId: b.lead_id || null,
                    leadCode: b.lead_code || null,
                    sipExtension: b.extension || b.sip_extension || b.caller_id,
                    customerPhone: b.customer_phone || b.phone || b.dst || '',
                    direction: b.direction || 'OUTBOUND',
                    disposition: b.disposition || b.status || 'ANSWERED',
                    durationSec: Number(b.duration_sec ?? b.duration ?? 0),
                    billsec: Number(b.billsec ?? b.duration_sec ?? 0),
                    startedAt: b.started_at || null,
                    endedAt: b.ended_at || null,
                    audioBuffer: req.file?.buffer || null,
                    audioFileName: req.file?.originalname || b.file_name || null,
                    audioMimeType: req.file?.mimetype || 'audio/mpeg',
                    recordingUrl: b.recording_url || null,
                    rawPayload: b
                });
                return res.json(result);
            } catch (err) {
                console.error('[PBX] /api/pbx/call-ended error:', err?.message || err);
                return res.status(500).json({ ok: false, error: err.message });
            }
        });

        // Ghi nhận kết quả chốt hẹn / trạng thái ngay sau khi cúp máy từ WebRTC Dialer
        app.post('/api/pbx/lead-outcome', async (req, res) => {
            try {
                const { lead_id, action, actor_tg_id, actor_name } = req.body || {};
                if (!lead_id || !action) return res.status(400).json({ ok: false, error: 'Thiếu lead_id hoặc action' });
                const result = await leadService.handleTeleAction({
                    leadId: lead_id,
                    action,
                    actorTgId: actor_tg_id || null,
                    actorName: actor_name || 'Tele'
                });
                return res.json(result);
            } catch (err) {
                return res.status(500).json({ ok: false, error: err.message });
            }
        });

        app.get('/api/admin/pbx/extensions', async (req, res) => {
            try {
                if (getAdminAuthContext) await getAdminAuthContext(req);
                const extensions = await callRecordingService.listSipExtensions();
                return res.json({
                    ok: true,
                    pbx_domain: process.env.PBX_SIP_DOMAIN || 'pbx.adsup.vn',
                    pbx_wss_url: process.env.PBX_WSS_URL || '',
                    extensions
                });
            } catch (err) {
                return res.status(500).json({ error: err.message });
            }
        });

        app.put('/api/admin/pbx/extensions', async (req, res) => {
            try {
                if (getAdminAuthContext) await getAdminAuthContext(req);
                const saved = await callRecordingService.upsertSipExtension(req.body || {});
                return res.json({ ok: true, extension: saved });
            } catch (err) {
                return res.status(400).json({ error: err.message });
            }
        });

        app.get('/api/admin/pbx/calls', async (req, res) => {
            try {
                if (getAdminAuthContext) await getAdminAuthContext(req);
                const calls = await callRecordingService.listCallLogs({
                    limit: req.query.limit,
                    leadId: req.query.lead_id || null,
                    phone: req.query.phone || null
                });
                return res.json({ ok: true, calls });
            } catch (err) {
                return res.status(500).json({ error: err.message });
            }
        });
    }
}
