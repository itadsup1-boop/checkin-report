/**
 * Dịch vụ Tổng đài Asterisk + WebRTC + Tự động lưu file ghi âm lên Google Drive.
 *
 * Luồng tự động sau khi kết thúc cuộc gọi:
 *   Asterisk MixMonitor (.mp3) -> POST /api/pbx/call-ended (multipart hoặc JSON)
 *   -> Upload lên Google Drive (GHI_AM_TELE / YYYY-MM / ...)
 *   -> Lưu bảng `crm_call_logs`
 *   -> Tự tắt SLA 5 phút & cập nhật trạng thái `crm_leads` (CALLED / NO_ANSWER).
 */
import crypto from 'node:crypto';
import { LEAD_STATUS, normalizePhoneDigits } from '../../domain/lead-rules.js';

const FALLBACK_DRIVE_ROOT = '1efnVoB6tQXrHKAeTcm3lcqzJqBoGg3QF';

export function createCallRecordingService({
    pool,
    repository,
    getOrCreateCustomerFolder = null,
    uploadToDrive = null
}) {
    async function listSipExtensions() {
        const res = await pool.query(
            `SELECT id, extension, tele_telegram_id, tele_name, branch_code, enabled, created_at, updated_at
             FROM public.crm_tele_sip_extensions
             ORDER BY extension ASC`
        );
        return res.rows;
    }

    async function upsertSipExtension({ extension, tele_telegram_id, tele_name, branch_code = 'US', sip_password, enabled = true }) {
        const ext = String(extension || '').replace(/\D/g, '').slice(0, 12);
        if (!ext) throw new Error('Số máy nhánh (extension) không hợp lệ.');
        const pwd = String(sip_password || '').trim() || crypto.randomBytes(12).toString('base64url');
        const res = await pool.query(
            `INSERT INTO public.crm_tele_sip_extensions (extension, tele_telegram_id, tele_name, branch_code, sip_password, enabled, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, NOW())
             ON CONFLICT (extension) DO UPDATE SET
                tele_telegram_id = COALESCE(EXCLUDED.tele_telegram_id, crm_tele_sip_extensions.tele_telegram_id),
                tele_name = COALESCE(NULLIF(EXCLUDED.tele_name, ''), crm_tele_sip_extensions.tele_name),
                branch_code = COALESCE(NULLIF(EXCLUDED.branch_code, ''), crm_tele_sip_extensions.branch_code),
                sip_password = CASE WHEN $7::boolean THEN EXCLUDED.sip_password ELSE crm_tele_sip_extensions.sip_password END,
                enabled = EXCLUDED.enabled,
                updated_at = NOW()
             RETURNING id, extension, tele_telegram_id, tele_name, branch_code, enabled, updated_at`,
            [ext, tele_telegram_id ? String(tele_telegram_id).trim() : null, String(tele_name || '').trim() || `Ext ${ext}`, String(branch_code || 'US').toUpperCase(), pwd, Boolean(enabled), Boolean(sip_password)]
        );
        return res.rows[0];
    }

    async function findExtensionRecord({ telegramId = null, extension = null }) {
        if (extension) {
            const r = await pool.query(
                `SELECT * FROM public.crm_tele_sip_extensions WHERE extension = $1 AND enabled = TRUE LIMIT 1`,
                [String(extension).trim()]
            );
            if (r.rows[0]) return r.rows[0];
        }
        if (telegramId) {
            const r = await pool.query(
                `SELECT * FROM public.crm_tele_sip_extensions WHERE tele_telegram_id = $1 AND enabled = TRUE ORDER BY extension ASC LIMIT 1`,
                [String(telegramId).trim()]
            );
            if (r.rows[0]) return r.rows[0];
        }
        return null;
    }

    async function getDialerConfig({ leadId = null, teleTgId = null, extension = null }) {
        const lead = leadId ? await repository.findById(leadId) : null;
        const extRec = await findExtensionRecord({
            extension,
            telegramId: teleTgId || lead?.assigned_tele_id || null
        });
        const wssUrl = String(process.env.PBX_WSS_URL || '').trim();
        const sipDomain = String(process.env.PBX_SIP_DOMAIN || 'pbx.adsup.vn').trim();
        return {
            pbx_ready: Boolean(wssUrl && extRec),
            wss_url: wssUrl || `wss://${sipDomain}:8089/ws`,
            sip_domain: sipDomain,
            extension: extRec?.extension || null,
            sip_password: extRec?.sip_password || null,
            tele_name: extRec?.tele_name || lead?.assigned_tele_name || null,
            lead: lead ? {
                id: lead.id,
                lead_code: lead.lead_code,
                customer_name: lead.customer_name,
                phone: lead.phone,
                service_interest: lead.service_interest,
                source_page: lead.source_page,
                branch_code: lead.branch_code,
                status: lead.status
            } : null
        };
    }

    async function uploadRecordingToDrive({ buffer, fileName, mimeType = 'audio/mpeg', branchCode = 'US' }) {
        if (!buffer || !buffer.length || !getOrCreateCustomerFolder || !uploadToDrive) {
            return { url: null, fileId: null };
        }
        try {
            const rootId = process.env.CALL_RECORDING_DRIVE_FOLDER_ID
                || process.env.CUSTOMER_DRIVE_PARENT_FOLDER_ID
                || FALLBACK_DRIVE_ROOT;
            const recRoot = await getOrCreateCustomerFolder(rootId, 'GHI_AM_TELE');
            const period = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7);
            const monthFolder = await getOrCreateCustomerFolder(recRoot?.id || rootId, `${branchCode}_${period}`);
            const uploaded = await uploadToDrive(buffer, fileName, mimeType, monthFolder?.id || recRoot?.id || rootId);
            return {
                url: uploaded?.webViewLink || uploaded?.webContentLink || (uploaded?.id ? `https://drive.google.com/file/d/${uploaded.id}/view` : null),
                fileId: uploaded?.id || null
            };
        } catch (err) {
            console.error('[PBX] Drive upload recording failed:', err?.message || err);
            return { url: null, fileId: null };
        }
    }

    async function handleCallEnded({
        callUid,
        leadId = null,
        leadCode = null,
        sipExtension = null,
        customerPhone = '',
        direction = 'OUTBOUND',
        disposition = 'ANSWERED',
        durationSec = 0,
        billsec = 0,
        startedAt = null,
        endedAt = null,
        audioBuffer = null,
        audioFileName = null,
        audioMimeType = 'audio/mpeg',
        recordingUrl = null,
        rawPayload = null
    }) {
        const phoneDigits = normalizePhoneDigits(customerPhone);
        const extRec = sipExtension ? await findExtensionRecord({ extension: sipExtension }) : null;

        // Tìm lead liên quan theo leadId -> leadCode -> 8 số cuối SĐT trong 7 ngày gần nhất
        let lead = null;
        if (leadId) lead = await repository.findById(leadId).catch(() => null);
        if (!lead && leadCode) {
            const r = await pool.query('SELECT * FROM public.crm_leads WHERE lead_code = $1 LIMIT 1', [leadCode]);
            lead = r.rows[0] || null;
        }
        if (!lead && phoneDigits.length >= 8) {
            const r = await pool.query(
                `SELECT * FROM public.crm_leads
                 WHERE right(phone_digits, 8) = $1
                 ORDER BY created_at DESC LIMIT 1`,
                [phoneDigits.slice(-8)]
            );
            lead = r.rows[0] || null;
        }

        const branchCode = lead?.branch_code || extRec?.branch_code || 'US';
        const teleName = extRec?.tele_name || lead?.assigned_tele_name || (sipExtension ? `Ext ${sipExtension}` : 'Tele');
        const teleTgId = extRec?.tele_telegram_id || lead?.assigned_tele_id || null;
        const safeUid = String(callUid || `CALL-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`);

        let finalRecUrl = recordingUrl || null;
        let driveFileId = null;
        const todayStr = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
        const finalFileName = audioFileName || `${todayStr}_${phoneDigits || 'unknown'}_ext${sipExtension || '0'}.mp3`;

        if (audioBuffer && audioBuffer.length > 0) {
            const up = await uploadRecordingToDrive({
                buffer: audioBuffer,
                fileName: finalFileName,
                mimeType: audioMimeType,
                branchCode
            });
            if (up.url) finalRecUrl = up.url;
            if (up.fileId) driveFileId = up.fileId;
        }

        const normDisp = String(disposition || 'ANSWERED').toUpperCase();
        const dur = Math.max(0, Math.round(Number(durationSec) || 0));
        const bill = Math.max(0, Math.round(Number(billsec) || dur));

        const ins = await pool.query(
            `INSERT INTO public.crm_call_logs (
                call_uid, lead_id, lead_code, branch_code,
                tele_telegram_id, tele_name, sip_extension,
                customer_phone, direction, disposition,
                duration_sec, billsec,
                recording_url, recording_drive_file_id, recording_file_name,
                started_at, ended_at, raw_payload
             ) VALUES (
                $1, $2, $3, $4,
                $5, $6, $7,
                $8, $9, $10,
                $11, $12,
                $13, $14, $15,
                COALESCE($16::timestamptz, NOW()), COALESCE($17::timestamptz, NOW()), $18::jsonb
             )
             ON CONFLICT (call_uid) DO UPDATE SET
                disposition = EXCLUDED.disposition,
                duration_sec = GREATEST(crm_call_logs.duration_sec, EXCLUDED.duration_sec),
                billsec = GREATEST(crm_call_logs.billsec, EXCLUDED.billsec),
                recording_url = COALESCE(EXCLUDED.recording_url, crm_call_logs.recording_url),
                recording_drive_file_id = COALESCE(EXCLUDED.recording_drive_file_id, crm_call_logs.recording_drive_file_id),
                recording_file_name = COALESCE(EXCLUDED.recording_file_name, crm_call_logs.recording_file_name),
                ended_at = COALESCE(EXCLUDED.ended_at, crm_call_logs.ended_at)
             RETURNING *`,
            [
                safeUid, lead?.id || null, lead?.lead_code || leadCode || null, branchCode,
                teleTgId, teleName, sipExtension ? String(sipExtension) : null,
                phoneDigits || customerPhone || 'unknown', String(direction || 'OUTBOUND').toUpperCase(), normDisp,
                dur, bill,
                finalRecUrl, driveFileId, finalFileName,
                startedAt || null, endedAt || null, rawPayload ? JSON.stringify(rawPayload) : null
            ]
        );
        const callLog = ins.rows[0];

        // Tự động cập nhật trạng thái Lead (tắt đếm ngược SLA 5 phút ngay khi đã gọi)
        let updatedLead = lead;
        if (lead && [LEAD_STATUS.NEW, LEAD_STATUS.ASSIGNED, LEAD_STATUS.CLAIMED, LEAD_STATUS.NO_ANSWER].includes(lead.status)) {
            const now = new Date();
            const nextStatus = (normDisp === 'ANSWERED' && bill >= 5) ? LEAD_STATUS.CALLED : LEAD_STATUS.NO_ANSWER;
            updatedLead = await repository.updateLeadStatus(lead.id, {
                status: nextStatus,
                claimedAt: lead.claimed_at || now,
                calledAt: now
            });
        }

        return { ok: true, callLog, lead: updatedLead };
    }

    async function listCallLogs({ limit = 100, leadId = null, phone = null } = {}) {
        const params = [];
        const where = [];
        if (leadId) {
            params.push(leadId);
            where.push(`lead_id = $${params.length}`);
        }
        if (phone) {
            const digits = normalizePhoneDigits(phone);
            if (digits.length >= 4) {
                params.push(`%${digits.slice(-8)}%`);
                where.push(`customer_phone LIKE $${params.length}`);
            }
        }
        params.push(Math.min(500, Math.max(1, Number(limit) || 100)));
        const sql = `
            SELECT * FROM public.crm_call_logs
            ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
            ORDER BY started_at DESC, id DESC
            LIMIT $${params.length}
        `;
        const res = await pool.query(sql, params);
        return res.rows;
    }

    return {
        listSipExtensions,
        upsertSipExtension,
        findExtensionRecord,
        getDialerConfig,
        handleCallEnded,
        listCallLogs
    };
}
