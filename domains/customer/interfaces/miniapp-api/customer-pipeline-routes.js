/**
 * API cho quy trình khép kín Meditech:
 *   1. POST /api/customer/ocr-paper-form       : Quét ảnh phiếu giấy "HỒ SƠ KHÁCH HÀNG" bằng Gemini Vision → trả JSON tự điền form
 *   2. GET  /api/customer/reception-queue      : Danh sách khách Lễ tân vừa tiếp nhận (chờ Tư vấn bàn giao)
 *   3. POST /api/customer/reception-intake     : Lễ tân tạo phiếu tiếp nhận khách mới (chỉ nhập 1 lần!)
 *   4. POST /api/customer/complete-handover/:id: Tư vấn bổ sung dịch vụ & tiền → tự đồng bộ đa nhóm + Sheet + Kho
 */

import fs from 'node:fs';
import crypto from 'node:crypto';
import { checkHandoverChat } from '../../infrastructure/postgres/handover-repository.js';
import { isHandoverChat } from '../../domain/handover-group.js';
import {
    APPROVAL_STATUS,
    computeNetRevenueAfterVat,
    parsePaymentBreakdown,
    parseRevenueSplits,
    resolveTourType,
    validateRevenueSplitsMatchNetPaid
} from '../../domain/sales-rules.js';
import { fanOutCustomerRecord } from '../../application/fanout-customer-record.js';
import { maskCustomerPhone, isMaskedPhone } from '../../../../packages/shared/mask-phone.js';
import { calculateTourCredit, buildTourReportNotice } from '../../../scheduling/index.js';

function buildOcrPrompt(optionHints = {}) {
    const hintLines = [];
    for (const [k, vals] of Object.entries(optionHints)) {
        if (Array.isArray(vals) && vals.length > 0) {
            hintLines.push(`- ${k}: ưu tiên khớp 1 trong các giá trị sau nếu gần giống: ${vals.slice(0, 30).join(', ')}`);
        }
    }
    const hintBlock = hintLines.length > 0
        ? `\nGợi ý danh mục chuẩn của phòng khám (khớp gần đúng theo tên viết tắt/viết tay):\n${hintLines.join('\n')}\n`
        : '';

    return `Bạn là trợ lý AI OCR chuyên đọc phiếu giấy "HỒ SƠ KHÁCH HÀNG" viết tay tiếng Việt của Phòng khám PTTM Meditech.
Hãy đọc chính xác nội dung trong ảnh và CHỈ trả về JSON hợp lệ (không giải thích thêm, không markdown) với đúng 14 trường sau (trường nào trống để ""):
{
  "cccd": "Mã CCCD (chỉ gồm chữ số)",
  "customer_name": "Họ và tên khách hàng viết hoa chữ cái đầu",
  "dob": "Ngày tháng năm sinh (DD/MM/YYYY)",
  "phone": "Số điện thoại (chỉ gồm 9-11 chữ số)",
  "gender": "Nữ hoặc Nam",
  "address": "Địa chỉ / Tỉnh thành",
  "occupation": "Nghề nghiệp",
  "consultant": "Tên nhân viên Tư vấn (CHỈ điền TÊN NGƯỜI thật trong danh sách nhân sự, TUYỆT ĐỐI KHÔNG điền tên dịch vụ hay viết tắt dịch vụ như Đc mắt, Đỗ mắt, TC mặt, GB, PC... Nếu không chắc tên người thì để rỗng \"\")",
  "tele_name": "Tên nhân viên Tele",
  "customer_condition": "Tình trạng của khách hàng",
  "service": "Dịch vụ thực hiện / dự kiến",
  "funnel": "Nguồn khách được tích chọn (Facebook / Vãng lai / Giới thiệu / TikTok / Zalo / Hotline / Khác)",
  "doctor_name": "Bác sĩ thực hiện",
  "sales_note": "Ghi chú"
}${hintBlock}`;
}

function isLikelyNonStaffConsultant(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return false;
    if (/^(?:gb|pc|tc|dc|đc|pv|seo|km|kc)$/i.test(s)) return true;
    return /(?:^|\s)(?:mắt|mat|mặt|cơ|lúm|sẹo|béo|tiêm|phẫu|thuật|đính|căng|nâng|cắt|treo|hút|tạo|tc\s|đc\.|đc\s|dc\.|pv\s*-\s*seo)/i.test(s);
}

function normalizeOcrFields(raw = {}) {
    const f = raw && typeof raw === 'object' ? { ...raw } : {};
    if (f.phone) f.phone = String(f.phone).replace(/\D/g, '').slice(0, 11);
    if (f.cccd) f.cccd = String(f.cccd).replace(/\D/g, '').slice(0, 12);
    if (f.consultant && isLikelyNonStaffConsultant(f.consultant)) {
        f.consultant = '';
    }
    return f;
}

async function scanPaperFormWithAI(buffer, mimeType, optionHints = {}) {
    const prompt = buildOcrPrompt(optionHints);
    const geminiKey = String(process.env.GEMINI_API_KEY || '').trim();
    if (geminiKey) {
        const model = process.env.GEMINI_OCR_MODEL || 'gemini-3.5-flash-lite';
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`;
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                contents: [{
                    parts: [
                        { text: prompt },
                        { inline_data: { mime_type: mimeType || 'image/jpeg', data: buffer.toString('base64') } }
                    ]
                }],
                generationConfig: { temperature: 0.1, responseMimeType: 'application/json' }
            })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error?.message || `Gemini API lỗi HTTP ${res.status}`);
        const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
        const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
        return { ok: true, provider: 'gemini', fields: normalizeOcrFields(JSON.parse(cleaned)) };
    }

    const openaiKey = String(process.env.OPENAI_API_KEY || '').trim();
    if (openaiKey) {
        const model = process.env.OPENAI_OCR_MODEL || 'gpt-4o-mini';
        const dataUrl = `data:${mimeType || 'image/jpeg'};base64,${buffer.toString('base64')}`;
        const res = await fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${openaiKey}`
            },
            body: JSON.stringify({
                model,
                temperature: 0.1,
                response_format: { type: 'json_object' },
                messages: [{
                    role: 'user',
                    content: [
                        { type: 'text', text: prompt },
                        { type: 'image_url', image_url: { url: dataUrl } }
                    ]
                }]
            })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error?.message || `OpenAI API lỗi HTTP ${res.status}`);
        const rawText = data?.choices?.[0]?.message?.content || '{}';
        const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
        return { ok: true, provider: 'openai', fields: normalizeOcrFields(JSON.parse(cleaned)) };
    }

    return {
        ok: false,
        code: 'NO_AI_KEY',
        message: 'Chưa cấu hình GEMINI_API_KEY (hoặc OPENAI_API_KEY) trong file .env trên server. Anh thêm 1 key vào .env để kích hoạt AI quét phiếu giấy tự động!'
    };
}

export function registerCustomerPipelineRoutes({
    botApp,
    pool,
    bot,
    notifier,
    drive,
    salesRepository,
    salesSheet,
    tourRepository,
    tourSheetSync,
    uploadCustomerMedia,
    authenticateTelegramMiniApp,
    escapeHtml
}) {
    if (!botApp || !pool) return;

    // 1. Quét OCR ảnh phiếu giấy HỒ SƠ KHÁCH HÀNG (tự nạp danh mục dropdown của nhóm vào prompt AI)
    botApp.post('/api/customer/ocr-paper-form', uploadCustomerMedia.single('photo'), async (req, res) => {
        const file = req.file;
        try {
            if (!file) return res.status(400).json({ success: false, message: 'Vui lòng chọn hoặc chụp ảnh phiếu giấy.' });
            const chatId = String(req.body?.chat_id || req.query?.chat_id || '').trim();
            const optionHints = {};
            if (chatId) {
                const fRes = await pool.query(
                    `SELECT f.fields FROM public.group_report_forms f
                     JOIN public.telegram_groups tg ON tg.id = f.group_id
                     WHERE tg.telegram_group_id = $1 AND COALESCE(f.is_active, true) = true
                     ORDER BY f.updated_at DESC LIMIT 1`,
                    [chatId]
                ).catch(() => ({ rows: [] }));
                const defs = Array.isArray(fRes.rows[0]?.fields) ? fRes.rows[0].fields : [];
                for (const d of defs) {
                    if (d?.key && Array.isArray(d.options) && d.options.length > 0) {
                        optionHints[d.key] = d.options;
                    }
                }
                const empRes = await pool.query(
                    `SELECT DISTINCT e.full_name FROM public.employees e
                     JOIN public.telegram_groups tg ON tg.id = e.group_id
                     WHERE tg.telegram_group_id = $1 AND e.is_active = true AND COALESCE(NULLIF(e.full_name, ''), '.') <> '.'
                     ORDER BY e.full_name`,
                    [chatId]
                ).catch(() => ({ rows: [] }));
                if (empRes.rows.length > 0) {
                    optionHints.consultant = Array.from(new Set([...(optionHints.consultant || []), ...empRes.rows.map(r => r.full_name)]));
                }
            }

            const buffer = fs.readFileSync(file.path);
            const result = await scanPaperFormWithAI(buffer, file.mimetype, optionHints);
            if (!result.ok) {
                return res.status(400).json({ success: false, code: result.code, message: result.message });
            }
            res.json({ success: true, provider: result.provider, fields: result.fields });
        } catch (err) {
            res.status(500).json({ success: false, message: `Lỗi quét ảnh phiếu: ${err.message}` });
        } finally {
            if (file?.path) {
                try { fs.unlinkSync(file.path); } catch { /* ignore */ }
            }
        }
    });

    // 1b. Tra cứu SĐT / Tên khách hàng (cả lịch sử quá khứ & hôm nay) để tự điền & nhận diện Khách cũ / Khách mới
    botApp.get('/api/customer/lookup-phone', async (req, res) => {
        try {
            const rawQuery = String(req.query.q ?? req.query.phone ?? '').trim();
            const digits = rawQuery.replace(/\D/g, '');
            const textQuery = rawQuery.toLowerCase();
            if (digits.length < 3 && textQuery.length < 2) {
                return res.json({ success: true, found: false, todayDuplicate: null, visitCount: 0, latest: null, matches: [] });
            }

            const tail = digits.length >= 7 ? digits.slice(-7) : digits;
            const todayVN = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);

            const whereParts = [];
            const params = [String(req.query.chat_id || '')];
            if (digits.length >= 9) {
                params.push(digits.replace(/^84(?=\d{9}$)/, '0').replace(/^0(?=\d{9}$)/, ''));
                whereParts.push(`regexp_replace(regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g'), '^(84|0)([0-9]{9})$', '\\2') = $${params.length}`);
            } else if (digits.length >= 3) {
                params.push(`%${tail}%`);
                whereParts.push(`regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g') LIKE $${params.length}`);
            }
            if (textQuery.length >= 2 && /[a-zà-ỹ]/i.test(rawQuery)) {
                params.push(`%${textQuery}%`);
                whereParts.push(`LOWER(COALESCE(customer_name, '')) LIKE $${params.length}`);
            }
            if (whereParts.length === 0) {
                return res.json({ success: true, found: false, todayDuplicate: null, visitCount: 0, latest: null, matches: [] });
            }

            const q = await pool.query(
                `SELECT id, record_date, customer_name, phone, customer_type,
                        cccd, dob, gender, address, occupation, customer_condition,
                        consultant, tele_name, funnel, service, doctor_name, nurse_ktv,
                        warranty, commitment, gift, sales_note,
                        workflow_stage, approval_status, bill_amount, paid_amount
                 FROM public.customer_records
                 WHERE group_id IN (
                     SELECT dst.id FROM public.telegram_groups src JOIN public.telegram_groups dst
                       ON dst.telegram_group_id = src.telegram_group_id OR (
                         src.sync_routing->>'enabled' = 'true' AND dst.sync_routing->>'enabled' = 'true'
                         AND dst.sync_routing->>'reception_group_id' = src.sync_routing->>'reception_group_id')
                     WHERE src.telegram_group_id = $1 AND src.is_active AND NOT src.is_deleted
                 ) AND (${whereParts.join(' OR ')})
                   AND COALESCE(approval_status, 'PENDING') <> 'REJECTED'
                 ORDER BY record_date DESC, created_at DESC
                 LIMIT 40`,
                params
            );

            const rows = q.rows;
            const toDateStr = (r) => r.record_date instanceof Date
                ? new Date(r.record_date.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10)
                : String(r.record_date || '').slice(0, 10);

            const todayRow = rows.find(r => toDateStr(r) === todayVN) || null;
            const prevRows = rows.filter(r => r !== todayRow);
            const latest = prevRows[0] || todayRow || null;

            // Gom danh sách khách hàng duy nhất theo (SĐT + tên) kèm số lần đã đến
            const byCustomer = new Map();
            for (const r of rows) {
                const phoneKey = String(r.phone || '').replace(/\D/g, '').replace(/^(84|0)(\d{9})$/, '$2');
                const nameKey = String(r.customer_name || '').trim().toLowerCase().replace(/\s+/g, ' ');
                const pKey = phoneKey && nameKey ? JSON.stringify([phoneKey, nameKey]) : r.id;
                const dStr = toDateStr(r);
                const existing = byCustomer.get(pKey);
                if (!existing) {
                    byCustomer.set(pKey, {
                        ...r,
                        record_date_vn: dStr,
                        is_today: dStr === todayVN,
                        visit_count: 1
                    });
                } else {
                    existing.visit_count += 1;
                    // Giữ ngày/dịch vụ quá khứ hoặc bản mới nhất có nhiều dữ liệu hơn
                    for (const fieldKey of ['customer_name', 'address', 'consultant', 'service', 'funnel', 'doctor_name', 'nurse_ktv', 'warranty', 'commitment', 'gift', 'sales_note']) {
                        if (!existing[fieldKey] && r[fieldKey]) existing[fieldKey] = r[fieldKey];
                    }
                }
            }

            const matches = Array.from(byCustomer.values())
                .slice(0, 10)
                .map(m => ({ ...m, phone: maskCustomerPhone(m.phone) }));

            res.json({
                success: true,
                found: rows.length > 0,
                isReturning: prevRows.length > 0,
                visitCount: prevRows.length,
                todayDuplicate: todayRow,
                latest: latest ? { ...latest, phone: maskCustomerPhone(latest.phone) } : null,
                matches
            });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    // 2. Lấy hàng đợi khách Lễ tân vừa tiếp nhận (3 ngày gần nhất) để Tư vấn chọn 1 chạm không phải gõ lại
    botApp.get('/api/customer/reception-queue', async (req, res) => {
        try {
            const chatId = String(req.query.chat_id || '').trim();
            if (!chatId) return res.json({ success: true, records: [] });
            const gRes = await pool.query(
                `SELECT id, sync_routing FROM public.telegram_groups WHERE telegram_group_id = $1 LIMIT 1`,
                [chatId]
            );
            const g = gRes.rows[0];
            if (!g) return res.json({ success: true, records: [] });

            const routing = g.sync_routing || {};
            const relatedTgIds = Array.from(new Set([
                chatId,
                routing.reception_group_id,
                routing.handover_group_id,
                routing.profile_group_id,
                routing.approval_group_id
            ].filter(Boolean).map(String)));

            const isApprovalGroup = String(routing.approval_group_id || '') === chatId;
            const sourceFilter = isHandoverChat(chatId, routing)
                ? `(tg.telegram_group_id = $1 OR (
                    tg.sync_routing->>'enabled' = 'true'
                    AND tg.sync_routing->>'handover_group_id' = $1
                    AND tg.sync_routing->>'reception_group_id' = tg.telegram_group_id
                )) AND cr.approval_status IS DISTINCT FROM 'REJECTED'`
                : 'tg.telegram_group_id = ANY($1::text[])';
            const stageFilter = isApprovalGroup
                ? `(cr.workflow_stage = 'RECEPTION' OR (cr.workflow_stage = 'HANDOVER' AND COALESCE(cr.bill_amount, 0) = 0 AND COALESCE(cr.paid_amount, 0) = 0))`
                : `cr.workflow_stage = 'RECEPTION'`;

            const qRes = await pool.query(
                `SELECT cr.id, cr.record_date, cr.customer_name, cr.phone, cr.customer_type,
                        cr.cccd, cr.dob, cr.gender, cr.address, cr.occupation, cr.customer_condition,
                        cr.consultant, cr.tele_name, cr.funnel, cr.service, cr.doctor_name, cr.nurse_ktv,
                        cr.warranty, cr.commitment, cr.gift, cr.sales_note, cr.created_at
                 FROM public.customer_records cr
                 JOIN public.telegram_groups tg ON tg.id = cr.group_id
                 WHERE ${sourceFilter}
                   AND ${stageFilter}
                   AND cr.record_date >= (CURRENT_DATE - INTERVAL '3 days')
                 ORDER BY cr.created_at DESC
                 LIMIT 30`,
                [isHandoverChat(chatId, routing) ? chatId : relatedTgIds]
            );
            res.json({
                success: true,
                records: qRes.rows.map(r => ({ ...r, phone: maskCustomerPhone(r.phone) }))
            });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    // 3. Lễ tân tạo phiếu tiếp nhận khách mới (Bước 1 — chỉ nhập 1 lần!)
    botApp.post('/api/customer/reception-intake', async (req, res) => {
        try {
            const b = req.body || {};
            const chatId = String(b.chat_id || '').trim();
            if (!chatId || !String(b.customer_name || '').trim()) {
                return res.status(400).json({ success: false, message: 'Vui lòng nhập Họ và tên khách hàng.' });
            }
            const gRes = await pool.query(
                `SELECT id, group_name, telegram_group_id, sync_routing FROM public.telegram_groups WHERE telegram_group_id = $1 LIMIT 1`,
                [chatId]
            );
            const group = gRes.rows[0];
            if (!group) return res.status(404).json({ success: false, message: 'Không tìm thấy nhóm Telegram.' });

            const todayVN = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
            const cleanDigits = String(b.phone || '').replace(/\D/g, '');
            if (cleanDigits.length < 4 || cleanDigits.length > 11) {
                return res.status(400).json({ success: false, message: 'Vui lòng nhập Số điện thoại khách hàng (4–11 chữ số).' });
            }
            if (cleanDigits.length >= 6 && !b.force_duplicate) {
                // Chống trùng liên nhóm theo toàn bộ chuỗi cơ sở (Lễ tân + Bàn giao + Hồ sơ KH + Xét duyệt)
                const routing = group.sync_routing || {};
                const clusterTgIds = Array.from(new Set([
                    group.telegram_group_id,
                    routing.reception_group_id,
                    routing.handover_group_id,
                    routing.profile_group_id,
                    routing.approval_group_id
                ].filter(Boolean).map(String)));
                const dup = await pool.query(
                    `SELECT cr.id, cr.customer_name, cr.workflow_stage, tg.group_name
                     FROM public.customer_records cr
                     JOIN public.telegram_groups tg ON tg.id = cr.group_id
                     WHERE cr.record_date = $1::date
                       AND tg.telegram_group_id = ANY($3::text[])
                       AND regexp_replace(COALESCE(cr.phone, ''), '[^0-9]', '', 'g') LIKE $2
                       AND COALESCE(cr.approval_status, 'PENDING') <> 'REJECTED'
                       AND cr.workflow_stage IS DISTINCT FROM 'DELETED'
                     LIMIT 1`,
                    [todayVN, `%${cleanDigits.slice(-7)}`, clusterTgIds]
                );
                if (dup.rowCount > 0) {
                    return res.status(409).json({
                        success: false,
                        code: 'DUPLICATE_TODAY',
                        existing: dup.rows[0],
                        message: `Khách "${dup.rows[0].customer_name}" (SĐT này) đã có phiếu hôm nay ở nhóm "${dup.rows[0].group_name}"! Hãy chuyển sang tab "Tư vấn bàn giao" để cập nhật tiếp, tránh tạo trùng.`
                    });
                }
            }
            const ktvNames = Array.from(new Set(
                (Array.isArray(b.ktv_names) ? b.ktv_names : String(b.ktv_names || '').split(/[,;+/]+/))
                    .map(s => String(s || '').trim())
                    .filter(Boolean)
            ));
            const ins = await pool.query(
                `INSERT INTO public.customer_records
                 (group_id, record_date, customer_type, tour_type, customer_name, phone, address,
                  cccd, dob, gender, occupation, customer_condition,
                  consultant, tele_name, funnel, service, doctor_name, nurse_ktv, sales_note,
                  bill_amount, paid_amount, debt_amount, workflow_stage, approval_status)
                 VALUES ($1, $2::date, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, 0, 0, 0, 'RECEPTION', 'PENDING')
                 RETURNING *`,
                [
                    group.id, todayVN,
                    b.customer_type === 'OLD' ? 'OLD' : 'NEW',
                    b.customer_type === 'OLD' ? 'KC' : 'KM',
                    String(b.customer_name).trim(),
                    String(b.phone || '').trim(),
                    String(b.address || '').trim(),
                    String(b.cccd || '').trim() || null,
                    String(b.dob || '').trim() || null,
                    String(b.gender || '').trim() || null,
                    String(b.occupation || '').trim() || null,
                    String(b.customer_condition || '').trim() || null,
                    String(b.consultant || '').trim(),
                    String(b.tele_name || '').trim() || null,
                    String(b.funnel || '').trim() || null,
                    String(b.service || '').trim(),
                    String(b.doctor_name || '').trim() || null,
                    ktvNames.length > 0 ? ktvNames.join(', ') : null,
                    String(b.sales_note || '').trim() || null
                ]
            );
            const rec = ins.rows[0];

            const profileLines = [
                `<b>KH:</b> ${escapeHtml(rec.customer_name)} (${rec.customer_type === 'OLD' ? 'KC' : 'KM'}) | <b>SĐT:</b> ${escapeHtml(maskCustomerPhone(rec.phone))}`,
                ...((rec.cccd || rec.dob || rec.gender) ? [
                    [rec.cccd ? `<b>CCCD:</b> ${escapeHtml(rec.cccd)}` : '', (rec.dob || rec.gender) ? `<b>NS:</b> ${escapeHtml([rec.dob, rec.gender].filter(Boolean).join(' - '))}` : ''].filter(Boolean).join(' | ')
                ] : []),
                ...((rec.address || rec.occupation) ? [
                    [rec.address ? `<b>Đ/c:</b> ${escapeHtml(rec.address)}` : '', rec.occupation ? `<b>Nghề:</b> ${escapeHtml(rec.occupation)}` : ''].filter(Boolean).join(' | ')
                ] : []),
                ...((rec.tele_name || rec.funnel) ? [
                    [rec.tele_name ? `<b>Tele:</b> ${escapeHtml(rec.tele_name)}` : '', rec.funnel ? `<b>Nguồn:</b> ${escapeHtml(rec.funnel)}` : ''].filter(Boolean).join(' | ')
                ] : []),
                ...((rec.consultant || rec.doctor_name) ? [
                    [rec.consultant ? `<b>TV:</b> ${escapeHtml(rec.consultant)}` : '', rec.doctor_name ? `<b>BS:</b> ${escapeHtml(rec.doctor_name)}` : ''].filter(Boolean).join(' | ')
                ] : []),
                ...(ktvNames.length > 0 ? [`<b>KTV đón khách:</b> ${escapeHtml(ktvNames.join(', '))}`] : []),
                ...(rec.customer_condition ? [`<b>Tình trạng:</b> ${escapeHtml(rec.customer_condition)}`] : []),
                ...(rec.service ? [`<b>Dịch vụ:</b> ${escapeHtml(rec.service)}`] : []),
                ...(rec.sales_note ? [`<b>Ghi chú:</b> ${escapeHtml(rec.sales_note)}`] : [])
            ];

            // 1. Xác nhận ngay tại nhóm Lễ tân (ghi đúng tên các nhóm đích thực tế từ DB)
            const shouldForward = b.forward_to_groups !== false;
            const forwardTargets = shouldForward
                ? Array.from(new Set([
                    String(group.sync_routing?.handover_group_id || '').trim(),
                    String(group.sync_routing?.profile_group_id || '').trim()
                ].filter(id => id && id !== chatId)))
                : [];
            let forwardedGroupNames = [];
            if (forwardTargets.length > 0) {
                const hgRes = await pool.query(
                    `SELECT telegram_group_id, group_name FROM public.telegram_groups WHERE telegram_group_id = ANY($1::text[])`,
                    [forwardTargets]
                ).catch(() => ({ rows: [] }));
                const nameMap = new Map(hgRes.rows.map(r => [String(r.telegram_group_id), String(r.group_name || r.telegram_group_id)]));
                forwardedGroupNames = forwardTargets.map(id => nameMap.get(id) || id);
            }
            const forwardedLabel = forwardedGroupNames.join(', ');
            const receptionHtml = [
                '<b>PHIẾU TIẾP NHẬN KHÁCH HÀNG</b>',
                ...profileLines,
                forwardedLabel
                    ? `<i>Trạng thái: Đã chuyển sang nhóm <b>${escapeHtml(forwardedLabel)}</b>.</i>`
                    : '<i>Trạng thái: Đã lưu dữ liệu tổng.</i>'
            ].join('\n');
            await notifier.sendHtml(chatId, receptionHtml).catch(() => {});

            // 2. Tự động chuyển thẳng Phiếu sang các nhóm đích (Bàn giao 11. & Hồ sơ KH 22.)
            if (forwardTargets.length > 0 && bot?.telegram?.sendMessage) {
                const token = process.env.TELEGRAM_BOT_TOKEN || '';
                const botUsername = bot?.botInfo?.username || process.env.BOT_USERNAME || 'baocao_kpi_adsup_bot';
                const appShortName = process.env.TELEGRAM_MINI_APP_SHORT_NAME || 'app';
                const ts = Date.now();
                for (const targetTg of forwardTargets) {
                    try {
                        const sig = crypto.createHmac('sha256', token).update(`customer:${targetTg}:${ts}`).digest('hex');
                        const suffix = isHandoverChat(targetTg, group.sync_routing) ? '_' + rec.id : '';
                        const targetFormUrl = `https://t.me/${botUsername}/${appShortName}?startapp=customer_${targetTg}_${ts}_${sig}${suffix}`;
                        const isProfileTarget = String(group.sync_routing?.profile_group_id || '') === targetTg;
                        const handoverCard = [
                            isProfileTarget ? '<b>HỒ SƠ KHÁCH HÀNG — TỪ LỄ TÂN</b>' : '<b>PHIẾU BÀN GIAO KHÁCH — CHỜ TƯ VẤN</b>',
                            ...profileLines
                        ].join('\n');
                        await bot.telegram.sendMessage(targetTg, handoverCard, {
                            parse_mode: 'HTML',
                            reply_markup: {
                                inline_keyboard: [
                                    [
                                        { text: 'Nhận khách', callback_data: `cust_claim_reception:${rec.id}` },
                                        { text: isProfileTarget ? 'Bổ sung Hồ sơ KH' : 'Bổ sung & Bàn giao', url: targetFormUrl }
                                    ],
                                    [
                                        { text: 'Khách bong', callback_data: `cust_bong:${rec.id}` }
                                    ]
                                ]
                            }
                        });
                    } catch (fwdErr) {
                        console.error(`[Auto-Forward Reception -> ${targetTg} Error]:`, fwdErr?.message || fwdErr);
                    }
                }
            }

            // 3. Tự động tính công tour cho KTV trong nhóm KTV Báo Tour (áp dụng cả UK & Meditech)
            let tourRecorded = false;
            let tourCredit = 0;
            let tourRecordId = null;
            const tourGroupId = String(group.sync_routing?.tour_group_id || '').trim();
            if (ktvNames.length > 0 && tourGroupId && group.sync_routing?.auto_sync_tour !== false && tourRepository) {
                try {
                    tourCredit = calculateTourCredit(ktvNames.length);
                    const tourCustomerType = rec.customer_type === 'OLD' ? 'Khách cũ' : 'Khách mới';
                    const tourService = rec.service || rec.customer_condition || 'Đón khách (Lễ tân)';
                    const tourNotes = rec.sales_note
                        ? `[Đón khách - Lễ tân] ${rec.sales_note}`
                        : 'Tự động tính công từ phiếu tiếp nhận Lễ tân';
                    const submittedById = b.submitted_by_id ? Number(b.submitted_by_id) || null : null;
                    const submittedByName = String(b.submitted_by_name || '').trim() || ktvNames[0];

                    const tourRecord = await tourRepository.insertTourReport({
                        groupId: tourGroupId,
                        telegramUserId: submittedById,
                        reportedBy: submittedByName,
                        reportDate: todayVN,
                        customerName: rec.customer_name,
                        phone: rec.phone,
                        customerType: tourCustomerType,
                        doctor: rec.doctor_name || null,
                        service: tourService,
                        ktvNames,
                        tourCredit,
                        notes: tourNotes,
                        isValid: true,
                        status: 'VALID',
                        rawText: `[Lễ tân -> Tour] Khách: ${rec.customer_name} | SĐT: ${rec.phone} | KTV: ${ktvNames.join(', ')}`
                    });
                    tourRecorded = true;
                    tourRecordId = tourRecord?.id || null;

                    if (bot?.telegram?.sendMessage) {
                        const noticeText = buildTourReportNotice({
                            reportDate: todayVN,
                            customerName: rec.customer_name,
                            customerType: tourCustomerType,
                            doctor: rec.doctor_name || '',
                            phone: maskCustomerPhone(rec.phone),
                            service: tourService,
                            ktvNames,
                            tourCredit,
                            notes: tourNotes
                        });
                        await bot.telegram.sendMessage(
                            tourGroupId,
                            `💆‍♀️ <b>TỰ ĐỘNG TÍNH CÔNG TOUR (TỪ LỄ TÂN)</b>\n${escapeHtml(noticeText)}`,
                            { parse_mode: 'HTML' }
                        ).catch(err => {
                            console.error(`[Reception -> Tour Telegram ${tourGroupId} Error]:`, err?.message || err);
                        });
                    }

                    if (tourSheetSync) {
                        tourSheetSync.syncTourToSheet(tourGroupId, {
                            ...tourRecord,
                            reportDate: todayVN,
                            customerName: rec.customer_name,
                            phone: rec.phone,
                            customerType: tourCustomerType,
                            doctor: rec.doctor_name || null,
                            service: tourService,
                            ktvNames,
                            tourCredit,
                            notes: tourNotes
                        }).catch(err => {
                            console.error(`[Reception -> Tour Sheet ${tourGroupId} Error]:`, err?.message || err);
                        });
                    }
                } catch (tourErr) {
                    console.error(`[Reception -> Tour Insert Error]:`, tourErr?.message || tourErr);
                }
            }

            // 3b. Tự động nối khớp hành trình khách từ Team Page/Tele (đánh dấu ARRIVED theo SĐT)
            let linkedLead = null;
            if (botApp?.locals?.leadService?.linkArrivalByPhone) {
                linkedLead = await botApp.locals.leadService.linkArrivalByPhone(rec.phone, rec.id).catch(() => null);
            }

            res.json({
                success: true,
                record: rec,
                forwarded_group_name: forwardedLabel || null,
                forwarded_group_names: forwardedGroupNames,
                tour_recorded: tourRecorded,
                tour_credit: tourCredit,
                tour_ktv_names: tourRecorded ? ktvNames : [],
                tour_record_id: tourRecordId,
                linked_lead_code: linkedLead?.lead_code || null
            });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    // 4. Tư vấn hoàn tất bàn giao từ phiếu Lễ tân (hỗ trợ đính kèm ảnh khách hàng) → tự đồng bộ đa nhóm + chỉ đẩy Xét duyệt khi phát sinh doanh số
    botApp.post('/api/customer/complete-handover/:id', uploadCustomerMedia.array('media_files', 20), async (req, res) => {
        const uploadedFiles = Array.isArray(req.files) ? req.files : [];
        try {
            const recordId = req.params.id;
            const b = req.body || {};
            const fromHandover = await checkHandoverChat(pool, b.chat_id);
            if (fromHandover) {
                let verified = false;
                if (!Object.keys(req.query).length && ['customer', 'customeredit'].includes(b.action)) {
                    await authenticateTelegramMiniApp(req, res, () => { verified = true; });
                }
                if (!verified) {
                    for (const file of uploadedFiles) fs.rmSync(file.path, { force: true });
                    if (!res.headersSent) res.status(403).json({ success: false, message: 'Mở lại form bàn giao từ nhóm bàn giao.' });
                    return;
                }
            }
            const curRes = await pool.query(
                `SELECT cr.*, tg.telegram_group_id, tg.group_name, tg.sales_sheet_id, tg.sync_routing, tg.customer_drive_folder_id, tg.approval_settings
                 FROM public.customer_records cr
                 JOIN public.telegram_groups tg ON tg.id = cr.group_id
                 WHERE cr.id = $1 LIMIT 1`,
                [recordId]
            );
            const cur = curRes.rows[0];
            if (!cur) {
                for (const file of uploadedFiles) fs.rmSync(file.path, { force: true });
                return res.status(404).json({ success: false, message: 'Không tìm thấy phiếu Lễ tân.' });
            }

            const route = cur.sync_routing || {};
            if ((fromHandover && route.handover_group_id !== String(b.chat_id)) ||
                (route.enabled && ![cur.telegram_group_id, route.handover_group_id, route.profile_group_id,
                    route.approval_group_id].filter(Boolean).includes(String(b.chat_id)))) {
                for (const file of uploadedFiles) fs.rmSync(file.path, { force: true });
                return res.status(403).json({ success: false, message: 'Phiếu không thuộc nhóm này.' });
            }
            const bill = Math.max(0, Number(b.bill_amount) || 0);
            const paid = Math.max(0, Number(b.paid_amount) || 0);
            const debt = b.debt_amount !== undefined ? Math.max(0, Number(b.debt_amount) || 0) : Math.max(0, bill - paid);
            const tourType = resolveTourType(b.tour_type, b.customer_type || cur.customer_type);
            const paymentBreakdown = parsePaymentBreakdown(b.payment_breakdown, paid);
            const netPaidAfterVat = computeNetRevenueAfterVat(paid, paymentBreakdown);
            const approvalEntry = route.approval_group_id && String(route.approval_group_id) === String(b.chat_id);
            const identity = value => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
            if (approvalEntry && cur.customer_name && b.customer_name &&
                identity(cur.customer_name) !== identity(b.customer_name)) {
                for (const file of uploadedFiles) fs.rmSync(file.path, { force: true });
                return res.status(409).json({ success: false, message: 'Tên khách không khớp phiếu lễ tân. Hãy chọn lại đúng phiếu.' });
            }
            const rawSubmittedConsultant = String(b.consultant || '').trim();
            const parsedSplitsFirst = parseRevenueSplits(b.revenue_splits, '', netPaidAfterVat);
            if (approvalEntry && netPaidAfterVat > 0 && !parsedSplitsFirst.length) {
                for (const file of uploadedFiles) fs.rmSync(file.path, { force: true });
                return res.status(400).json({ success: false, message: 'Chưa nhận được phần chia doanh số. Hãy chọn người hưởng và số tiền.' });
            }
            const safeSubmittedConsultant = (!rawSubmittedConsultant || isLikelyNonStaffConsultant(rawSubmittedConsultant))
                ? (parsedSplitsFirst[0]?.name || (!isLikelyNonStaffConsultant(cur.consultant) ? String(cur.consultant || '').trim() : ''))
                : rawSubmittedConsultant;
            const revenueSplits = parseRevenueSplits(b.revenue_splits, safeSubmittedConsultant || cur.consultant, netPaidAfterVat);
            const splitCheck = validateRevenueSplitsMatchNetPaid(revenueSplits, netPaidAfterVat);
            if (!splitCheck.ok) {
                for (const file of uploadedFiles) fs.rmSync(file.path, { force: true });
                return res.status(400).json({ success: false, message: splitCheck.message });
            }

            const cleanSubmitPhone = isMaskedPhone(b.phone) ? '' : String(b.phone || '').replace(/\D/g, '').trim();
            const existingDigits = String(cur.phone || '').replace(/\D/g, '');
            const keepFullExistingPhone = !cleanSubmitPhone
                || (existingDigits.length >= 9 && cleanSubmitPhone.length < 9 && existingDigits.endsWith(cleanSubmitPhone));
            const phoneForUpdate = keepFullExistingPhone ? '' : cleanSubmitPhone;

            // Khóa cứng chống tạo trùng phiếu xét duyệt cùng khách (5 số cuối SĐT) + cùng số tiền trong cùng ngày
            if (paid > 0) {
                const effectivePhoneDigits = (phoneForUpdate || existingDigits).replace(/\D/g, '');
                const phoneTail5 = effectivePhoneDigits.length >= 5 ? effectivePhoneDigits.slice(-5) : '';
                if (phoneTail5) {
                    const dupRes = await pool.query(
                        `SELECT id, customer_name, paid_amount FROM public.customer_records
                         WHERE id <> $1
                           AND record_date = $2::date
                           AND workflow_stage IS DISTINCT FROM 'DELETED'
                           AND approval_status = 'APPROVED'
                           AND COALESCE(paid_amount, 0) = $3
                           AND right(regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g'), 5) = $4
                         LIMIT 1`,
                        [recordId, cur.record_date, paid, phoneTail5]
                    ).catch(() => ({ rows: [] }));
                    if (dupRes.rows[0]) {
                        for (const file of uploadedFiles) fs.rmSync(file.path, { force: true });
                        return res.status(409).json({
                            success: false,
                            message: `Khách ${dupRes.rows[0].customer_name} đã có phiếu xét duyệt cùng số tiền (${paid.toLocaleString('vi-VN')}đ) hôm nay! Hãy bấm Sửa xét duyệt thay vì tạo mới để tránh cộng trùng doanh số.`
                        });
                    }
                }
            }

            const approvalTg = String(cur.sync_routing?.approval_group_id || cur.telegram_group_id || '').trim();
            let approvalGroupMeta = cur;
            if (approvalTg && approvalTg !== String(cur.telegram_group_id)) {
                const agRes = await pool.query(
                    `SELECT approval_settings, sales_sheet_id FROM public.telegram_groups WHERE telegram_group_id = $1 LIMIT 1`,
                    [approvalTg]
                ).catch(() => ({ rows: [] }));
                if (agRes.rows[0]) approvalGroupMeta = agRes.rows[0];
            }
            const hasRevenue = bill > 0 || paid > 0;
            const autoHandover = fromHandover && String(cur.sync_routing?.handover_group_id) === String(b.chat_id);
            const isSalesAutoApprove = autoHandover || approvalGroupMeta?.approval_settings?.sales_approval !== 'MANUAL';
            const approveNow = autoHandover || (hasRevenue && isSalesAutoApprove);
            const nextApprovalStatus = approveNow ? APPROVAL_STATUS.APPROVED : APPROVAL_STATUS.PENDING;
            const autoApproverName = approveNow
                ? (String(b.consultant || cur.consultant || '').trim() || 'Tự động duyệt')
                : null;

            const upd = await pool.query(
                `UPDATE public.customer_records
                 SET customer_type = COALESCE($2, customer_type),
                     tour_type = $3,
                     customer_name = COALESCE(NULLIF($4, ''), customer_name),
                     phone = COALESCE(NULLIF($5, ''), phone),
                     address = COALESCE(NULLIF($6, ''), address),
                     consultant = COALESCE(NULLIF($7, ''), consultant),
                     service = COALESCE(NULLIF($8, ''), service),
                     funnel = COALESCE(NULLIF($9, ''), funnel),
                     doctor_name = COALESCE(NULLIF($10, ''), doctor_name),
                     nurse_ktv = COALESCE(NULLIF($11, ''), nurse_ktv),
                     operator = COALESCE(NULLIF($11, ''), operator),
                     tele_name = COALESCE(NULLIF($12, ''), tele_name),
                     commitment = COALESCE(NULLIF($13, ''), commitment),
                     warranty = COALESCE(NULLIF($14, ''), warranty),
                     gift = COALESCE(NULLIF($15, ''), gift),
                     debt_due_date = COALESCE(NULLIF($16, ''), debt_due_date),
                     sales_note = COALESCE(NULLIF($17, ''), sales_note),
                     bill_amount = $18,
                     paid_amount = $19,
                     debt_amount = $20,
                     payment_breakdown = $21::jsonb,
                     revenue_splits = $22::jsonb,
                     workflow_stage = 'HANDOVER',
                     approval_status = $23::text,
                     approved_by_name = COALESCE($24::text, approved_by_name),
                     approved_at = CASE WHEN $23::text = 'APPROVED' THEN COALESCE(approved_at, NOW()) ELSE approved_at END
                 WHERE id = $1
                   AND pending_edit_payload IS NULL
                   AND approval_status IS DISTINCT FROM 'REJECTED'
                   AND (workflow_stage = 'RECEPTION' OR
                       (workflow_stage = 'HANDOVER' AND COALESCE(bill_amount, 0) = 0 AND COALESCE(paid_amount, 0) = 0
                        AND $25::text = $26::text AND $25::text <> ''))
                 RETURNING *`,
                [
                    recordId, b.customer_type || null, tourType,
                    String(b.customer_name || '').trim(),
                    phoneForUpdate,
                    String(b.address || '').trim(),
                    safeSubmittedConsultant, String(b.service || '').trim(), String(b.funnel || '').trim(),
                    String(b.doctor_name || '').trim(), String(b.nurse_ktv || b.operator || '').trim(),
                    String(b.tele_name || '').trim(), String(b.commitment || '').trim(),
                    String(b.warranty || '').trim(), String(b.gift || '').trim(),
                    String(b.debt_due_date || '').trim(), String(b.sales_note || '').trim(),
                    bill, paid, debt, JSON.stringify(paymentBreakdown), JSON.stringify(revenueSplits),
                    nextApprovalStatus, autoApproverName, String(b.chat_id || ''), String(cur.sync_routing?.approval_group_id || '')
                ]
            );
            const updated = upd.rows[0];
            if (!updated) {
                for (const file of uploadedFiles) fs.rmSync(file.path, { force: true });
                return res.status(409).json({ success: false, message: 'Phiếu đã được xử lý. Hãy mở lại danh sách hoặc chọn Sửa / Xóa bàn giao.' });
            }
            const routing = cur.sync_routing || {};
            const expectedGroupIds = routing.enabled
                ? Array.from(new Set([
                    routing.auto_sync_handover !== false ? String(routing.handover_group_id || '').trim() : '',
                    routing.auto_sync_profile !== false ? String(routing.profile_group_id || '').trim() : '',
                    routing.auto_sync_approval !== false ? String(routing.approval_group_id || '').trim() : '',
                    routing.auto_sync_warehouse !== false ? String(routing.warehouse_group_id || '').trim() : '',
                    routing.auto_sync_tour !== false ? String(routing.tour_group_id || '').trim() : ''
                ].filter(Boolean)))
                : [];
            let sentGroupNames = [];
            if (expectedGroupIds.length > 0) {
                const gNamesRes = await pool.query(
                    `SELECT telegram_group_id, group_name FROM public.telegram_groups WHERE telegram_group_id = ANY($1::text[])`,
                    [expectedGroupIds]
                ).catch(() => ({ rows: [] }));
                const gMap = new Map(gNamesRes.rows.map(r => [String(r.telegram_group_id), String(r.group_name || r.telegram_group_id)]));
                sentGroupNames = expectedGroupIds.map(id => gMap.get(id) || id);
            }

            // Trả kết quả ngay để Mini App đóng tức thì; Drive + Sheet + gửi ảnh đa nhóm chạy nền
            res.json({ success: true, record: updated, fanOut: { fannedOut: expectedGroupIds.length > 0, sentGroupNames } });

            (async () => {
                try {
                    let driveFolderLink = cur.drive_folder_link || '';
                    if (uploadedFiles.length > 0 && drive?.folderForCustomer && drive?.upload) {
                        try {
                            const folder = await drive.folderForCustomer(cur.customer_drive_folder_id, b.phone || cur.phone, { groupName: cur.group_name });
                            driveFolderLink = folder?.webViewLink || driveFolderLink;
                            const mediaUrls = [];
                            for (const file of uploadedFiles) {
                                const buf = fs.readFileSync(file.path);
                                const up = await drive.upload(buf, file.originalname, file.mimetype, folder.id);
                                if (up?.webViewLink) mediaUrls.push(up.webViewLink);
                            }
                            await pool.query(
                                `UPDATE public.customer_records SET drive_folder_link = COALESCE($2, drive_folder_link), media_urls = $3::jsonb WHERE id = $1`,
                                [recordId, driveFolderLink || null, JSON.stringify(mediaUrls)]
                            ).catch(() => {});
                        } catch (drvErr) {
                            console.error('[Complete Handover Drive Error]:', drvErr?.message || drvErr);
                        }
                    }

                    const targetSalesSheetId = approvalGroupMeta?.sales_sheet_id || cur.sales_sheet_id;
                    let salesSheetRowNumber = updated.sales_sheet_row_number || null;
                    if (hasRevenue && targetSalesSheetId && salesSheet?.syncApprovedRecord && salesRepository?.markSalesSheetSynced) {
                        try {
                            const syncRes = await salesSheet.syncApprovedRecord(targetSalesSheetId, { ...updated, group_name: cur.group_name });
                            if (syncRes?.synced) {
                                salesSheetRowNumber = syncRes.rowNumber || salesSheetRowNumber;
                                await salesRepository.markSalesSheetSynced(recordId, syncRes.rowNumber);
                            }
                        } catch (e) {
                            console.error('[Complete Handover Sheet Error]:', e?.message || e);
                        }
                    }

                    await fanOutCustomerRecord({
                        recordId,
                        record: { ...updated, sales_sheet_row_number: salesSheetRowNumber },
                        sourceGroupId: String(b.chat_id || cur.telegram_group_id),
                        routing,
                        bot,
                        notifier,
                        pool,
                        escapeHtml,
                        driveFolderLink,
                        files: uploadedFiles,
                        salesAutoApprove: isSalesAutoApprove,
                        salesSheetRowNumber
                    });
                } catch (bgErr) {
                    console.error('[Complete Handover Background Error]:', bgErr?.message || bgErr);
                } finally {
                    for (const f of uploadedFiles) {
                        try { fs.unlinkSync(f.path); } catch { /* ignore */ }
                    }
                }
            })();
        } catch (err) {
            for (const f of uploadedFiles) {
                try { fs.unlinkSync(f.path); } catch { /* ignore */ }
            }
            res.status(500).json({ success: false, message: err.message });
        }
    });

    // 5. Đánh dấu Khách bong từ Mini App Hồ sơ KH (nhóm 22)
    botApp.post('/api/customer/mark-bong/:id', async (req, res) => {
        try {
            const recordId = req.params.id;
            const b = req.body || {};
            const chatId = String(b.chat_id || '').trim();
            const actor = String(b.actor_name || 'Nhân viên').trim();
            const reason = String(b.reason || '').trim();
            const noteSuffix = reason ? `Khách bong (${reason}) — ${actor}` : `Khách bong — ${actor}`;

            const upd = await pool.query(
                `UPDATE public.customer_records
                 SET workflow_stage = 'BONG',
                     approval_status = 'REJECTED',
                     sales_note = CASE
                         WHEN COALESCE(sales_note, '') = '' THEN $2
                         ELSE sales_note || ' | ' || $2
                     END
                 WHERE id = $1 AND workflow_stage = 'RECEPTION' AND pending_edit_payload IS NULL
                 RETURNING id, customer_name, phone`,
                [recordId, noteSuffix]
            );
            const rec = upd.rows[0];
            if (!rec) return res.status(404).json({ success: false, message: 'Không tìm thấy hồ sơ khách hàng.' });

            if (chatId && notifier?.sendHtml) {
                const msg = [
                    '<b>KHÁCH BONG</b>',
                    `<b>KH:</b> ${escapeHtml(rec.customer_name)} | <b>SĐT:</b> ${escapeHtml(maskCustomerPhone(rec.phone))}`,
                    ...(reason ? [`<b>Lý do:</b> ${escapeHtml(reason)}`] : []),
                    `<i>Ghi nhận bởi: ${escapeHtml(actor)}</i>`
                ].join('\n');
                await notifier.sendHtml(chatId, msg).catch(() => {});
            }
            res.json({ success: true, record: rec });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });
}
