import express from 'express';
import { isHandoverChat } from '../../../domains/customer/domain/handover-group.js';
import { checkHandoverChat } from '../../../domains/customer/infrastructure/postgres/handover-repository.js';
import fs from 'node:fs';
import path from 'node:path';
import { createAdminAuth } from '../../api/admin-auth.js';
import { webAdminSecurityHeaders } from '../../../packages/shared/web-admin-security-headers.js';
import { loggerMiddleware } from '../../../packages/shared/logger.js';
import { maskCustomerPhone, isMaskedPhone } from '../../../packages/shared/mask-phone.js';
import { getGroupRole } from '../role_guard.js';
import { buildCustomerEditDiff, canStaffEditCustomerRecord, canAdminDeleteCustomerRecord } from '../../../domains/customer/domain/edit-diff-rules.js';
import { computeNetRevenueAfterVat, parseRevenueSplits, validateRevenueSplitsMatchNetPaid } from '../../../domains/customer/domain/sales-rules.js';

async function resolveCustomerEditorIdentity(pool, chatId, telegramId, fallbackName = '') {
    const uid = String(telegramId || '').trim();
    const isAdmin = Boolean(uid) && String(process.env.ADMIN_IDS || '')
        .split(',').map(s => s.trim()).filter(Boolean).includes(uid);
    const userNames = [];
    if (fallbackName) userNames.push(String(fallbackName).trim());
    let memberRole = '';
    if (uid && pool) {
        if (chatId) {
            const roleRes = await pool.query(
                `SELECT role, display_name, full_name
                 FROM public.group_sales_member_roles
                 WHERE telegram_group_id = $1 AND telegram_id = $2
                 LIMIT 1`,
                [String(chatId), uid]
            ).catch(() => ({ rows: [] }));
            if (roleRes.rows[0]) {
                memberRole = String(roleRes.rows[0].role || '').toUpperCase();
                if (roleRes.rows[0].display_name) userNames.push(roleRes.rows[0].display_name);
                if (roleRes.rows[0].full_name) userNames.push(roleRes.rows[0].full_name);
            }
        }
        const empRes = await pool.query(
            `SELECT full_name FROM public.employees
             WHERE telegram_id = $1
                OR $1 = ANY(array_remove(string_to_array(replace(COALESCE(telegram_id, ''), ' ', ''), ','), ''))
             LIMIT 5`,
            [uid]
        ).catch(() => ({ rows: [] }));
        for (const r of empRes.rows) {
            if (r.full_name) userNames.push(r.full_name);
        }
    }
    return { isAdmin, memberRole, userNames: Array.from(new Set(userNames.filter(Boolean))) };
}

export function configureBotHttp({ botApp, pool, cors, baseDir, authenticateTelegramMiniApp }) {
    const corsOptions = {
        origin: true,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization', 'x-telegram-init-data'],
        credentials: true,
        optionsSuccessStatus: 204
    };
    
    botApp.use(cors(corsOptions));
    botApp.use(loggerMiddleware);
    
    botApp.use(express.json({ limit: '200mb' }));
    botApp.use(express.urlencoded({ limit: '200mb', extended: true }));
    botApp.use(webAdminSecurityHeaders);
    
    // Serve Web Admin React App & Mini App
    const webAdminDistPath = path.join(baseDir, '../web-admin/dist');
    botApp.use(express.static(webAdminDistPath));
    botApp.use('/dialer', express.static(path.join(baseDir, 'public', 'dialer')));
    
    // ---------------------------------------------------------------------------
    // Chống cache cho Mini App xuất kho (nạp code dạng ES module).
    //
    // Origin đã trả Cache-Control: max-age=0 nhưng Cloudflare ghi đè thành
    // max-age=14400 (4 giờ), nên client giữ file .js cũ và không hỏi lại server.
    // Sửa bằng header là vô ích — phải đổi URL. Asset được nạp qua tiền tố
    // /mini-app/_v<token>/... với token tính theo mtime mới nhất của thư mục module,
    // nên mỗi lần sửa code là URL đổi và client tải lại ngay.
    // Chỉ ảnh hưởng đường dẫn có tiền tố /_v; các Mini App khác giữ nguyên.
    // ---------------------------------------------------------------------------
    // Các thư mục module Mini App. shared-ui là hạ tầng dùng chung nên phải nằm trong
    // danh sách: sửa core/ hay icons.js cũng cần đổi token.
    // Thêm nghiệp vụ mới (timekeep/, scheduling/…) thì khai báo thêm ở đây.
    const warehouseAssetDirs = ['warehouse', 'scheduling', 'customer', 'shared-ui']
        .map(name => path.join(baseDir, 'public', name));
    
    // Shell nào chứa __ASSET_V__ thì khai báo ở đây.
    const warehouseShells = {
        '/mini-app/checkin_upload.html': path.join(baseDir, 'public', 'checkin_upload.html'),
        '/mini-app/warehouse_export.html': path.join(baseDir, 'public', 'warehouse_export.html'),
        '/mini-app/warehouse_import.html': path.join(baseDir, 'public', 'warehouse_import.html'),
        '/mini-app/warehouse_inventory.html': path.join(baseDir, 'public', 'warehouse_inventory.html'),
        '/mini-app/warehouse_pricing.html': path.join(baseDir, 'public', 'warehouse_pricing.html'),
        '/mini-app/schedule_client.html': path.join(baseDir, 'public', 'schedule_client.html'),
        '/mini-app/customer_form.html': path.join(baseDir, 'public', 'customer_form.html')
    };
    
    let warehouseAssetVersionCache = { token: '0', checkedAt: 0 };
    
    function getWarehouseAssetVersion() {
        const now = Date.now();
        if (now - warehouseAssetVersionCache.checkedAt < 5000) {
            return warehouseAssetVersionCache.token;
        }
    
        let newestMtime = 0;
        const walk = directory => {
            for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
                const fullPath = path.join(directory, entry.name);
                if (entry.isDirectory()) walk(fullPath);
                else newestMtime = Math.max(newestMtime, fs.statSync(fullPath).mtimeMs);
            }
        };
    
        for (const directory of warehouseAssetDirs) {
            try {
                walk(directory);
            } catch (error) {
                newestMtime = now;
            }
        }
    
        warehouseAssetVersionCache = { token: Math.floor(newestMtime).toString(36), checkedAt: now };
        return warehouseAssetVersionCache.token;
    }
    
    // Bỏ tiền tố phiên bản khỏi URL đầy đủ (middleware không mount để req.url giữ nguyên
    // thay đổi cho các layer sau).
    botApp.use((req, res, next) => {
        const match = req.url.match(/^\/mini-app\/_v[^/]+(\/.*)$/);
        if (match) req.url = `/mini-app${match[1]}`;
        next();
    });
    
    // Shell Mini App kho: chèn token phiên bản và không cho cache, để client luôn nhận
    // đúng URL asset mới nhất. Đặt trước express.static để thắng file tĩnh.
    for (const [routePath, shellFile] of Object.entries(warehouseShells)) {
        botApp.get(routePath, (req, res, next) => {
            try {
                const html = fs.readFileSync(shellFile, 'utf8')
                    .replace(/__ASSET_V__/g, getWarehouseAssetVersion());
                res.setHeader('Content-Type', 'text/html; charset=utf-8');
                res.setHeader('Cache-Control', 'no-store, must-revalidate');
                res.send(html);
            } catch (error) {
                next();
            }
        });
    }
    
    botApp.use('/mini-app', express.static(path.join(baseDir, 'public')));
    botApp.get('/', (req, res) => {
        res.sendFile(path.join(webAdminDistPath, 'index.html'));
    });
    
    // Áp dụng middleware bảo mật cho toàn bộ API /api/timekeep
    botApp.use('/api/timekeep', authenticateTelegramMiniApp);
    
    botApp.use('/api/timekeep', async (req, res, next) => {
        const groupId = req.body.telegram_group_id || req.body.chat_id || req.query.chat_id || req.query.telegram_group_id;
        if (groupId) {
            const role = await getGroupRole(groupId);
            const isRegistration = req.path === '/register' || req.path === '/registration-roles';
            const allowedRoles = isRegistration ? ['timekeep', 'report', 'report_tour', 'customer', 'warehouse', 'retail_checkin', 'telesale', 'branch_report'] : ['timekeep'];
            if (!allowedRoles.includes(role)) {
                return res.status(403).json({
                    success: false,
                    message: isRegistration
                        ? 'Nhóm này không được cấu hình chức năng đăng ký tài khoản.'
                        : 'Nhóm này không được cấu hình chức năng chấm công.'
                });
            }
        }
        next();
    });
    
    botApp.get('/api/customer/form-config', async (req, res) => {
        try {
            const chatId = String(req.query.chat_id || '').trim();
            if (!chatId) return res.json({ success: true, form: null, members: [] });
            const grpRes = await pool.query(
                `SELECT id, sync_routing, approval_settings FROM public.telegram_groups WHERE telegram_group_id = $1 LIMIT 1`,
                [chatId]
            );
            const grpRow = grpRes.rows[0] || {};
            const syncRouting = grpRow.sync_routing || {};
            let salesAutoApprove = grpRow.approval_settings?.sales_approval !== 'MANUAL';
            const approvalGroupTg = String(syncRouting?.approval_group_id || '').trim();
            if (approvalGroupTg && approvalGroupTg !== chatId) {
                const agRes = await pool.query(
                    `SELECT approval_settings FROM public.telegram_groups WHERE telegram_group_id = $1 LIMIT 1`,
                    [approvalGroupTg]
                ).catch(() => ({ rows: [] }));
                if (agRes.rows[0]?.approval_settings) {
                    salesAutoApprove = agRes.rows[0].approval_settings.sales_approval !== 'MANUAL';
                }
            }
            const relatedTgIds = Array.from(new Set([
                chatId,
                syncRouting.reception_group_id,
                syncRouting.handover_group_id,
                syncRouting.profile_group_id,
                syncRouting.approval_group_id,
                syncRouting.sales_group_id,
                syncRouting.warehouse_group_id,
                syncRouting.tour_group_id
            ].filter(Boolean).map(String)));

            const [formRes, memRes] = await Promise.all([
                pool.query(
                    `SELECT f.id, f.form_name, f.effective_note, f.require_invoice_media, f.fields
                     FROM public.group_report_forms f
                     JOIN public.telegram_groups tg ON tg.id = f.group_id
                     WHERE tg.telegram_group_id = $1 AND COALESCE(f.is_active, true) = true
                     ORDER BY f.updated_at DESC
                     LIMIT 1`,
                    [chatId]
                ),
                pool.query(
                    `SELECT DISTINCT ON (LOWER(TRIM(name))) name, position, telegram_id
                     FROM (
                       SELECT COALESCE(NULLIF(r.display_name, ''), NULLIF(r.full_name, '')) AS name,
                              COALESCE(NULLIF(r.position, ''), 'Nhân viên') AS position,
                              r.telegram_id::text AS telegram_id,
                              CASE WHEN r.telegram_group_id = $1 THEN 1 ELSE 2 END AS prio
                       FROM public.group_sales_member_roles r
                       WHERE r.telegram_group_id = ANY($2::text[]) AND COALESCE(r.role, 'PENDING') NOT IN ('BLOCKED', 'REMOVED')
                       UNION ALL
                       SELECT e.full_name AS name, COALESCE(NULLIF(e.position, ''), NULLIF(e.role, ''), 'Nhân viên') AS position,
                              e.telegram_id::text AS telegram_id,
                              CASE WHEN e.telegram_group_id = $1 THEN 3 ELSE 4 END AS prio
                       FROM public.employees e
                       WHERE COALESCE(e.is_active, true) = true
                         AND (
                           e.telegram_group_id = ANY($2::text[])
                           OR e.group_id IN (SELECT id FROM public.telegram_groups WHERE telegram_group_id = ANY($2::text[]))
                         )
                       UNION ALL
                       SELECT e.full_name AS name, COALESCE(NULLIF(e.position, ''), NULLIF(e.role, ''), 'Nhân viên') AS position,
                              e.telegram_id::text AS telegram_id, 5 AS prio
                       FROM public.employee_group_memberships m
                       JOIN public.employees e ON e.id = m.employee_id
                       WHERE m.telegram_group_id = ANY($2::text[]) AND COALESCE(e.is_active, true) = true AND m.status = 'ACTIVE'
                     ) t
                     WHERE name IS NOT NULL AND trim(name) <> '' AND trim(name) <> '.'
                     ORDER BY LOWER(TRIM(name)) ASC, prio ASC`,
                    [chatId, relatedTgIds]
                )
            ]);
            const isReceptionGroup = String(syncRouting?.reception_group_id || '') === chatId;
            const isHandoverGroup = !isReceptionGroup
                && String(syncRouting?.handover_group_id || '') === chatId;
            const profileId = String(syncRouting?.profile_group_id || (syncRouting?.uk_workflow ? '' : syncRouting?.handover_group_id) || '');
            const isProfileGroup = !isReceptionGroup
                && profileId === chatId
                && String(syncRouting?.approval_group_id || '') !== chatId;
            const groupMode = isReceptionGroup ? 'reception' : (isProfileGroup ? 'profile' : 'approval');
            res.json({
                success: true,
                form: formRes.rows[0] || null,
                members: memRes.rows || [],
                is_reception_group: isReceptionGroup,
                is_handover_group: isHandoverGroup,
                handover_review: isHandoverChat(chatId, syncRouting),
                is_profile_group: isProfileGroup,
                group_mode: groupMode,
                sales_auto_approve: salesAutoApprove
            });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    botApp.get('/api/customer/recent-records', async (req, res) => {
        try {
            const chatId = String(req.query.chat_id || '').trim();
            if (!chatId) return res.json({ success: true, records: [] });
            const q = String(req.query.q || '').trim();
            const qDigits = q.replace(/\D/g, '');
            const tgId = String(req.query.telegram_id || '').trim();
            const tgName = String(req.query.telegram_name || '').trim();

            const gRes = await pool.query(
                `SELECT sync_routing FROM public.telegram_groups WHERE telegram_group_id = $1 LIMIT 1`,
                [chatId]
            ).catch(() => ({ rows: [] }));
            const routing = gRes.rows[0]?.sync_routing || {};
            const relatedTgIds = Array.from(new Set([
                chatId,
                routing.reception_group_id,
                routing.handover_group_id,
                routing.profile_group_id,
                routing.approval_group_id
            ].filter(Boolean).map(String)));

            const params = [relatedTgIds, chatId];
            let searchClause = '';
            if (q) {
                const clauses = [];
                params.push(`%${q}%`);
                clauses.push(`cr.customer_name ILIKE $${params.length}`);
                clauses.push(`COALESCE(cr.phone, '') ILIKE $${params.length}`);
                if (qDigits.length >= 3) {
                    params.push(`%${qDigits}%`);
                    clauses.push(`regexp_replace(COALESCE(cr.phone, ''), '[^0-9]', '', 'g') LIKE $${params.length}`);
                }
                searchClause = `AND (${clauses.join(' OR ')})`;
            }

            const r = await pool.query(
                `SELECT cr.id, to_char(cr.record_date, 'YYYY-MM-DD') AS record_date, cr.customer_name, cr.phone, cr.service, cr.customer_type,
                        cr.tour_type, cr.funnel, cr.doctor_name, cr.nurse_ktv, cr.operator, cr.commitment,
                        cr.warranty, cr.gift, cr.bill_amount, cr.paid_amount, cr.debt_amount,
                        cr.debt_due_date, cr.payment_breakdown, cr.revenue_splits, cr.sales_note, cr.consultant,
                        cr.approved_by_name, e.telegram_id AS creator_telegram_id,
                        cr.id::text || ':' || cr.xmin::text AS revision
                 FROM public.customer_records cr
                 JOIN public.telegram_groups tg ON tg.id = cr.group_id
                 LEFT JOIN public.employees e ON e.id = cr.creator_employee_id
                 WHERE tg.telegram_group_id = ANY($1::text[])
                   AND COALESCE(cr.approval_status, 'PENDING') <> 'REJECTED'
                   AND (
                       tg.telegram_group_id = $2
                       OR COALESCE(cr.bill_amount, 0) > 0
                       OR COALESCE(cr.paid_amount, 0) > 0
                   )
                   ${searchClause}
                 ORDER BY cr.record_date DESC, cr.created_at DESC
                 LIMIT 60`,
                params
            );

            let rows = r.rows;
            let canDelete = false;
            if (tgId) {
                const identity = await resolveCustomerEditorIdentity(pool, chatId, tgId, tgName);
                let isTelegramGroupAdmin = false;
                const liveBot = botApp.locals?.bot;
                if (!identity.isAdmin && identity.memberRole !== 'APPROVER' && liveBot?.telegram?.getChatMember) {
                    try {
                        const m = await liveBot.telegram.getChatMember(chatId, Number(tgId));
                        isTelegramGroupAdmin = m && (m.status === 'creator' || m.status === 'administrator');
                    } catch { /* ignore */ }
                }
                canDelete = canAdminDeleteCustomerRecord({
                    isAdmin: identity.isAdmin,
                    memberRole: identity.memberRole,
                    isTelegramGroupAdmin
                });
                rows = rows.filter(row => canStaffEditCustomerRecord({
                    record: row,
                    telegramId: tgId,
                    memberRole: identity.memberRole,
                    isAdmin: identity.isAdmin || isTelegramGroupAdmin,
                    userNames: identity.userNames
                }));
            }

            res.json({
                success: true,
                can_delete: canDelete,
                records: rows.slice(0, 30).map(({ creator_telegram_id, ...row }) => ({
                    ...row,
                    phone: maskCustomerPhone(row.phone)
                }))
            });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    const maybeUploadEditMedia = (req, res, next) => {
        if (req.is('multipart/form-data') && botApp.locals?.uploadCustomerMedia) {
            return botApp.locals.uploadCustomerMedia.array('media_files', 20)(req, res, next);
        }
        return next();
    };
    botApp.post('/api/customer/request-edit/:id', maybeUploadEditMedia, authenticateTelegramMiniApp, async (req, res) => {
        const uploadedEditFiles = Array.isArray(req.files) ? req.files : [];
        try {
            if (await checkHandoverChat(pool, req.query.chat_id || req.body.chat_id)) {
                for (const f of uploadedEditFiles) { try { fs.unlinkSync(f.path); } catch {} }
                return res.status(409).json({ success: false, message: 'Mở lại Sửa / Xóa bàn giao để gửi duyệt tại nhóm bàn giao.' });
            }
            const recordId = req.params.id;
            const body = req.body || {};
            const editorName = String(body.telegram_name || body.consultant || 'Nhân viên').trim();
            const curRes = await pool.query(
                `SELECT cr.*, tg.telegram_group_id, tg.group_name, tg.approval_settings, tg.sales_sheet_id, tg.sync_routing,
                        e.telegram_id AS creator_telegram_id
                 FROM public.customer_records cr
                 JOIN public.telegram_groups tg ON tg.id = cr.group_id
                 LEFT JOIN public.employees e ON e.id = cr.creator_employee_id
                 WHERE cr.id = $1 LIMIT 1`,
                [recordId]
            );
            const cur = curRes.rows[0];
            if (!cur) return res.status(404).json({ success: false, message: 'Không tìm thấy phiếu xét duyệt cần sửa.' });
            if (cur.pending_edit_payload?.handoverKey) return res.status(409).json({ success: false, message: 'Phiếu đang chờ nhóm bàn giao duyệt.' });

            const targetGroupId = String(
                cur.sync_routing?.approval_group_id
                || (cur.telegram_group_id === cur.sync_routing?.reception_group_id ? (body.chat_id || cur.telegram_group_id) : cur.telegram_group_id)
            ).trim();

            // Nhân viên chỉ được tự sửa phiếu xét duyệt của mình (Admin / APPROVER sửa được tất cả)
            const identity = await resolveCustomerEditorIdentity(pool, body.chat_id || targetGroupId || cur.telegram_group_id, req.verifiedTelegramId, editorName);
            const canEdit = canStaffEditCustomerRecord({
                record: cur,
                telegramId: req.verifiedTelegramId,
                memberRole: identity.memberRole,
                isAdmin: identity.isAdmin,
                userNames: identity.userNames
            });
            if (!canEdit) {
                return res.status(403).json({
                    success: false,
                    message: 'Bạn chỉ được tự sửa phiếu xét duyệt của mình!'
                });
            }
            let targetApprovalSettings = cur.approval_settings;
            if (targetGroupId && targetGroupId !== String(cur.telegram_group_id)) {
                const tgRes = await pool.query(
                    `SELECT approval_settings FROM public.telegram_groups WHERE telegram_group_id = $1 LIMIT 1`,
                    [targetGroupId]
                ).catch(() => ({ rows: [] }));
                if (tgRes.rows[0]?.approval_settings) targetApprovalSettings = tgRes.rows[0].approval_settings;
            }
            const isSalesAutoApprove = targetApprovalSettings?.sales_approval !== 'MANUAL';

            const parseJson = (v, fb) => {
                if (!v) return fb;
                if (typeof v === 'object') return v;
                try { return JSON.parse(v); } catch { return fb; }
            };
            const bill = Number(body.bill_amount) || 0;
            const paid = Number(body.paid_amount) || 0;
            const debt = Math.max(0, bill - paid);
            const parsedPb = parseJson(body.payment_breakdown, cur.payment_breakdown || {});
            const parsedSplits = parseJson(body.revenue_splits, cur.revenue_splits || []);
            const netPaidEdit = computeNetRevenueAfterVat(paid, parsedPb);
            const normalizedSplits = parseRevenueSplits(parsedSplits, String(body.consultant || cur.consultant || '').trim(), netPaidEdit);
            const splitCheck = validateRevenueSplitsMatchNetPaid(normalizedSplits, netPaidEdit);
            if (!splitCheck.ok) {
                for (const f of uploadedEditFiles) { try { fs.unlinkSync(f.path); } catch (_) {} }
                return res.status(400).json({ success: false, message: splitCheck.message });
            }
            const cleanBodyPhone = isMaskedPhone(body.phone) ? '' : String(body.phone || '').trim();
            const payload = {
                customer_type: body.customer_type || cur.customer_type,
                tour_type: body.tour_type || cur.tour_type,
                customer_name: body.customer_name || cur.customer_name,
                phone: cleanBodyPhone || cur.phone,
                consultant: String(body.consultant || '').trim() || cur.consultant,
                service: body.service || cur.service,
                funnel: body.funnel ?? cur.funnel,
                doctor_name: body.doctor_name ?? cur.doctor_name,
                nurse_ktv: body.nurse_ktv ?? body.operator ?? cur.nurse_ktv,
                commitment: body.commitment ?? cur.commitment,
                warranty: body.warranty ?? cur.warranty,
                gift: body.gift ?? cur.gift,
                bill_amount: bill,
                paid_amount: paid,
                debt_amount: debt,
                debt_due_date: body.debt_due_date ?? cur.debt_due_date,
                payment_breakdown: parsedPb,
                revenue_splits: normalizedSplits,
                sales_note: body.sales_note ?? cur.sales_note
            };

            const { changes } = buildCustomerEditDiff(cur, payload);

            // Bổ sung ảnh/video mới khi sửa xét duyệt (upload Drive + nối vào media_urls + gửi album sang nhóm)
            let addedMediaCount = 0;
            if (uploadedEditFiles.length > 0) {
                const drive = botApp.locals?.drive;
                const notifier = botApp.locals?.notifier;
                const existingUrls = Array.isArray(cur.media_urls) ? [...cur.media_urls] : [];
                let driveFolderLink = cur.drive_folder_link || null;
                if (drive?.folderForCustomer && drive?.upload) {
                    try {
                        const folder = await drive.folderForCustomer(cur.customer_drive_folder_id, payload.phone || cur.phone, { groupName: cur.group_name });
                        if (folder?.webViewLink && !driveFolderLink) driveFolderLink = folder.webViewLink;
                        for (const file of uploadedEditFiles) {
                            const buf = fs.readFileSync(file.path);
                            const up = await drive.upload(buf, file.originalname || `edit_${Date.now()}.jpg`, file.mimetype || 'image/jpeg', folder?.id);
                            if (up?.webViewLink) existingUrls.push(up.webViewLink);
                            addedMediaCount += 1;
                        }
                        await pool.query(
                            `UPDATE public.customer_records
                             SET drive_folder_link = COALESCE(NULLIF($2, ''), drive_folder_link),
                                 media_urls = $3::jsonb
                             WHERE id = $1`,
                            [recordId, driveFolderLink || '', JSON.stringify(existingUrls)]
                        );
                    } catch (upErr) {
                        console.error('[Customer Edit Media Upload Error]:', upErr?.message || upErr);
                    }
                }
                if (notifier?.sendAlbum && targetGroupId) {
                    await notifier.sendAlbum(
                        targetGroupId,
                        uploadedEditFiles,
                        `📸 <b>Bổ sung ${uploadedEditFiles.length} ảnh khi sửa xét duyệt:</b> ${payload.customer_name || cur.customer_name}`
                    ).catch(() => {});
                }
                for (const f of uploadedEditFiles) { try { fs.unlinkSync(f.path); } catch {} }
                if (addedMediaCount > 0) {
                    changes.push({ field: 'media_urls', label: 'Ảnh bổ sung', before: `${(cur.media_urls || []).length} ảnh`, after: `+${addedMediaCount} ảnh mới` });
                }
            }
            await pool.query(
                `INSERT INTO public.customer_record_edit_logs
                    (record_id, telegram_group_id, editor_telegram_id, editor_name, changes, before_snapshot, after_snapshot)
                 VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb)`,
                [
                    recordId,
                    targetGroupId || cur.telegram_group_id,
                    String(req.verifiedTelegramId || ''),
                    editorName,
                    JSON.stringify(changes),
                    JSON.stringify({
                        customer_name: cur.customer_name,
                        consultant: cur.consultant,
                        service: cur.service,
                        doctor_name: cur.doctor_name,
                        nurse_ktv: cur.nurse_ktv || cur.operator,
                        bill_amount: Number(cur.bill_amount) || 0,
                        paid_amount: Number(cur.paid_amount) || 0,
                        debt_amount: Number(cur.debt_amount) || 0,
                        debt_due_date: cur.debt_due_date,
                        payment_breakdown: cur.payment_breakdown,
                        revenue_splits: cur.revenue_splits,
                        sales_note: cur.sales_note
                    }),
                    JSON.stringify(payload)
                ]
            ).catch(err => console.error('[Customer Edit Audit Log Error]:', err?.message || err));

            await pool.query(
                `UPDATE public.customer_records
                 SET pending_edit_payload = $2::jsonb, pending_edit_by = $3, pending_edit_at = NOW()
                 WHERE id = $1`,
                [recordId, JSON.stringify(payload), editorName]
            );

            const token = process.env.TELEGRAM_BOT_TOKEN;
            const fmt = n => {
                const v = Math.round(Number(n) || 0);
                if (v === 0) return '0';
                if (v >= 1_000_000) return `${String(Math.round((v / 1_000_000) * 100) / 100).replace('.', ',')}tr`;
                if (v >= 1_000) return `${String(Math.round((v / 1_000) * 10) / 10).replace('.', ',')}k`;
                return `${v}đ`;
            };

            if (isSalesAutoApprove) {
                let syncNote = '';
                const reviewer = botApp.locals?.reviewCustomerSales;
                if (reviewer?.approveEdit) {
                    const outcome = await reviewer.approveEdit({
                        recordId,
                        approverTelegramId: req.verifiedTelegramId || '',
                        approverName: editorName || 'Tự động duyệt'
                    });
                    if (outcome?.syncResult?.synced) {
                        syncNote = `\nĐã tự động cập nhật tab ${outcome.syncResult.sheetTitle || 'DT chi tiết ngày'} (dòng ${outcome.syncResult.rowNumber}).`;
                    }
                    botApp.locals?.refreshLiveSales?.().catch(() => {});
                } else {
                    await pool.query(
                        `UPDATE public.customer_records
                         SET bill_amount = $2, paid_amount = $3, debt_amount = $4,
                             service = COALESCE($5, service), sales_note = COALESCE($6, sales_note),
                             approval_status = 'APPROVED', approved_by_name = $7, approved_at = NOW(),
                             pending_edit_payload = NULL, pending_edit_by = NULL, pending_edit_at = NULL
                         WHERE id = $1`,
                        [recordId, bill, paid, debt, payload.service, payload.sales_note, editorName || 'Tự động duyệt']
                    );
                }

                if (token && targetGroupId) {
                    const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                    const diffBlock = changes.length > 0
                        ? `<b>Nội dung đã sửa (${changes.length} mục):</b>\n`
                          + changes.map(c => `• ${esc(c.label)}: ${esc(c.before)} -> <b>${esc(c.after)}</b>`).join('\n')
                          + '\n'
                        : '<i>(Không có trường dữ liệu thay đổi)</i>\n';
                    const text = `<b>ĐÃ TỰ ĐỘNG DUYỆT SỬA XÉT DUYỆT</b>\n`
                        + `<b>Người sửa:</b> ${esc(editorName)}\n`
                        + `<b>Khách hàng:</b> ${esc(payload.customer_name)} (${esc(maskCustomerPhone(payload.phone))})\n`
                        + diffBlock
                        + syncNote;

                    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            chat_id: targetGroupId,
                            parse_mode: 'HTML',
                            text
                        })
                    }).catch(() => {});
                }

                return res.json({
                    success: true,
                    auto_approved: true,
                    changes,
                    message: 'Đã tự động phê duyệt sửa xét duyệt, lưu lịch sử thay đổi & cập nhật Google Sheet!'
                });
            }

            // Chế độ duyệt thủ công: gửi thẻ yêu cầu duyệt sửa vào nhóm Telegram
            if (token && targetGroupId) {
                const text = `<b>YÊU CẦU SỬA BÁO CÁO XÉT DUYỆT</b>\n`
                    + `<b>Người đề xuất sửa:</b> ${editorName}\n`
                    + `<b>Khách hàng:</b> ${payload.customer_name} (${maskCustomerPhone(payload.phone)})\n`
                    + `<b>Dịch vụ:</b> ${payload.service}\n`
                    + `<b>Tổng bill:</b> ${fmt(cur.bill_amount)} -> <b>${fmt(bill)}</b>\n`
                    + `<b>Thực thu:</b> ${fmt(cur.paid_amount)} -> <b>${fmt(paid)}</b>\n`
                    + `<b>Còn nợ:</b> ${fmt(debt)}${payload.debt_due_date ? ` (Hạn: ${payload.debt_due_date})` : ''}\n`
                    + `<b>Ghi chú:</b> ${payload.sales_note || ''}\n\n`
                    + '<i>Chờ Quản trị viên hoặc Kế toán bấm duyệt để tự động cập nhật hệ thống & Google Sheet.</i>';

                await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        chat_id: targetGroupId,
                        parse_mode: 'HTML',
                        text,
                        reply_markup: {
                            inline_keyboard: [[
                                { text: 'Duyệt Sửa & Cập Nhật', callback_data: `cust_edit_approve:${recordId}` },
                                { text: 'Từ Chối Sửa', callback_data: `cust_edit_reject:${recordId}` }
                            ]]
                        }
                    })
                }).catch(() => {});
            }

            res.json({ success: true, auto_approved: false, message: 'Đã gửi yêu cầu sửa báo cáo, chờ Quản trị viên / Kế toán duyệt!' });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    botApp.post('/api/customer/delete-record/:id', authenticateTelegramMiniApp, async (req, res) => {
        try {
            if (await checkHandoverChat(pool, req.query.chat_id || req.body.chat_id)) {
                return res.status(409).json({ success: false, message: 'Mở lại Sửa / Xóa bàn giao để gửi duyệt tại nhóm bàn giao.' });
            }
            const recordId = req.params.id;
            const body = req.body || {};
            const actorName = String(body.telegram_name || 'Quản trị viên').trim();
            const reason = String(body.reason || '').trim();

            const curRes = await pool.query(
                `SELECT cr.*, cr.xmin::text AS version_id, tg.telegram_group_id, tg.group_name, tg.sales_sheet_id, tg.sync_routing,
                        e.telegram_id AS creator_telegram_id
                 FROM public.customer_records cr
                 JOIN public.telegram_groups tg ON tg.id = cr.group_id
                 LEFT JOIN public.employees e ON e.id = cr.creator_employee_id
                 WHERE cr.id = $1 LIMIT 1`,
                [recordId]
            );
            const cur = curRes.rows[0];
            if (!cur || (cur.approval_status === 'REJECTED' && cur.workflow_stage === 'DELETED')) {
                return res.status(404).json({ success: false, message: 'Không tìm thấy phiếu xét duyệt hoặc phiếu đã bị xóa trước đó.' });
            }
            if (!cur.version_id || body.revision !== `${cur.id}:${cur.version_id}` || cur.pending_edit_payload ||
                ![cur.telegram_group_id, cur.sync_routing?.approval_group_id].filter(Boolean).includes(String(body.chat_id))) {
                return res.status(409).json({ success: false, message: 'Phiếu đã thay đổi, đang chờ duyệt hoặc sai nhóm. Mở lại và chọn đúng phiếu.' });
            }
            if (cur.pending_edit_payload?.handoverKey) return res.status(409).json({ success: false, message: 'Phiếu đang chờ nhóm bàn giao duyệt.' });

            const targetGroupId = String(
                cur.sync_routing?.approval_group_id
                || body.chat_id
                || cur.telegram_group_id
            ).trim();
            const checkChatId = String(body.chat_id || targetGroupId || cur.telegram_group_id).trim();
            const identity = await resolveCustomerEditorIdentity(pool, checkChatId, req.verifiedTelegramId, actorName);
            let isTelegramGroupAdmin = false;
            const liveBot = botApp.locals?.bot;
            if (!identity.isAdmin && identity.memberRole !== 'APPROVER' && liveBot?.telegram?.getChatMember && checkChatId) {
                try {
                    const m = await liveBot.telegram.getChatMember(checkChatId, Number(req.verifiedTelegramId));
                    isTelegramGroupAdmin = m && (m.status === 'creator' || m.status === 'administrator');
                } catch { /* ignore */ }
            }

            const isAdminApprover = canAdminDeleteCustomerRecord({
                isAdmin: identity.isAdmin,
                memberRole: identity.memberRole,
                isTelegramGroupAdmin
            });
            const isOwnRecord = canStaffEditCustomerRecord({
                record: cur,
                telegramId: req.verifiedTelegramId,
                memberRole: identity.memberRole,
                isAdmin: isAdminApprover,
                userNames: identity.userNames
            });
            if (!isAdminApprover && !isOwnRecord) {
                return res.status(403).json({
                    success: false,
                    message: 'Bạn chỉ được gửi yêu cầu xóa phiếu xét duyệt của mình!'
                });
            }

            const fmt = n => {
                const v = Math.round(Number(n) || 0);
                if (v === 0) return '0';
                if (v >= 1_000_000) return `${String(Math.round((v / 1_000_000) * 100) / 100).replace('.', ',')}tr`;
                if (v >= 1_000) return `${String(Math.round((v / 1_000) * 10) / 10).replace('.', ',')}k`;
                return `${v}đ`;
            };

            // Nếu không phải Admin -> lưu yêu cầu chờ Admin phê duyệt trên nhóm Telegram
            if (!isAdminApprover) {
                const pendingPayload = {
                    __action: 'DELETE',
                    reason,
                    requested_by: actorName,
                    requested_by_telegram_id: String(req.verifiedTelegramId || ''),
                    target_group_id: targetGroupId || cur.telegram_group_id
                };
                const reserved = await pool.query(
                    `UPDATE public.customer_records
                     SET pending_edit_payload = $2::jsonb,
                         pending_edit_by = $3,
                         pending_edit_at = NOW()
                     WHERE id = $1 AND xmin::text = $4 RETURNING xmin::text AS version_id`,
                    [recordId, JSON.stringify(pendingPayload), actorName, cur.version_id]
                );
                const version = reserved.rows[0]?.version_id;
                if (!version) return res.status(409).json({ success: false, message: 'Phiếu đã thay đổi, hãy chọn lại.' });

                const token = process.env.TELEGRAM_BOT_TOKEN;
                if (token && targetGroupId) {
                    const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                    const text = `<b>YÊU CẦU XÓA PHIẾU XÉT DUYỆT (CHỜ ADMIN DUYỆT)</b>\n`
                        + `<b>Mã phiếu:</b> #${recordId.slice(0, 8)}\n`
                        + `<b>Người yêu cầu:</b> ${esc(actorName)}\n`
                        + `<b>Khách hàng:</b> ${esc(cur.customer_name)} (${esc(maskCustomerPhone(cur.phone))})\n`
                        + `<b>Dịch vụ:</b> ${esc(cur.service || '—')}\n`
                        + `<b>Số liệu:</b> Bill ${fmt(cur.bill_amount)} | Thực thu ${fmt(cur.paid_amount)} | Nợ ${fmt(cur.debt_amount)}`
                        + (reason ? `\n<b>Lý do xóa:</b> ${esc(reason)}` : '')
                        + '\n\n<i>Chỉ Admin / Quản trị viên mới có quyền bấm Duyệt Xóa.</i>';
                    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            chat_id: targetGroupId,
                            parse_mode: 'HTML',
                            text,
                            reply_markup: {
                                inline_keyboard: [[
                                    { text: 'Duyệt Xóa', callback_data: `cust_del_approve:${recordId}:${version}` },
                                    { text: 'Từ Chối', callback_data: `cust_del_reject:${recordId}:${version}` }
                                ]]
                            }
                        })
                    }).catch(() => {});
                }

                return res.json({
                    success: true,
                    pending_approval: true,
                    deleted: false,
                    message: 'Đã gửi yêu cầu xóa xét duyệt vào nhóm! Chờ Admin phê duyệt để xóa khỏi hệ thống & Google Sheet.'
                });
            }

            const removed = await pool.query(
                `UPDATE public.customer_records
                 SET approval_status = 'REJECTED',
                     workflow_stage = 'DELETED',
                     rejection_reason = $2,
                     sales_sheet_row_number = NULL,
                     pending_edit_payload = NULL,
                     pending_edit_by = NULL,
                     pending_edit_at = NULL
                 WHERE id = $1 AND xmin::text = $3`,
                [recordId, reason || `Xóa xét duyệt bởi ${actorName}`, cur.version_id]
            );
            if (!removed.rowCount) return res.status(409).json({ success: false, message: 'Phiếu đã thay đổi. Không xóa.' });
            let sheetClearedRow = null;
            let sheetIdToClear = cur.sales_sheet_id || null;
            if (!sheetIdToClear && targetGroupId && targetGroupId !== String(cur.telegram_group_id)) {
                const tgSheetRes = await pool.query(
                    `SELECT sales_sheet_id FROM public.telegram_groups WHERE telegram_group_id = $1 LIMIT 1`,
                    [targetGroupId]
                ).catch(() => ({ rows: [] }));
                sheetIdToClear = tgSheetRes.rows[0]?.sales_sheet_id || null;
            }
            const salesSheet = botApp.locals?.salesSheet;
            if (cur.sales_sheet_row_number && sheetIdToClear && salesSheet?.clearSyncedRow) {
                try {
                    const clr = await salesSheet.clearSyncedRow(sheetIdToClear, cur.sales_sheet_row_number, cur);
                    if (clr?.cleared) sheetClearedRow = cur.sales_sheet_row_number;
                } catch (sheetErr) {
                    console.error('[Customer Delete Sheet Clear Error]:', sheetErr?.message || sheetErr);
                }
            }
            if (sheetIdToClear && botApp.locals?.refreshLiveSales) {
                botApp.locals.refreshLiveSales(sheetIdToClear).catch(err => {
                    console.error('[Customer Delete RefreshLiveSales Error]:', err?.message || err);
                });
            }

            const deleteChange = [{
                field: 'DELETE',
                label: 'Xóa phiếu xét duyệt',
                before: `Bill ${fmt(cur.bill_amount)} | Thực thu ${fmt(cur.paid_amount)} | Nợ ${fmt(cur.debt_amount)}`,
                after: reason ? `ĐÃ XÓA (${reason})` : 'ĐÃ XÓA'
            }];
            await pool.query(
                `INSERT INTO public.customer_record_edit_logs
                    (record_id, telegram_group_id, editor_telegram_id, editor_name, changes, before_snapshot, after_snapshot)
                 VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb)`,
                [
                    recordId,
                    targetGroupId || cur.telegram_group_id,
                    String(req.verifiedTelegramId || ''),
                    actorName,
                    JSON.stringify(deleteChange),
                    JSON.stringify({
                        customer_name: cur.customer_name,
                        consultant: cur.consultant,
                        service: cur.service,
                        bill_amount: Number(cur.bill_amount) || 0,
                        paid_amount: Number(cur.paid_amount) || 0,
                        debt_amount: Number(cur.debt_amount) || 0,
                        revenue_splits: cur.revenue_splits
                    }),
                    JSON.stringify({ deleted: true, deleted_by: actorName, reason })
                ]
            ).catch(err => console.error('[Customer Delete Audit Log Error]:', err?.message || err));



            const token = process.env.TELEGRAM_BOT_TOKEN;
            if (token && targetGroupId) {
                const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                const sheetNote = sheetClearedRow ? `\nĐã tự động xóa dữ liệu dòng ${sheetClearedRow} trên Google Sheet.` : '';
                const text = `<b>ĐÃ XÓA PHIẾU XÉT DUYỆT</b>\n`
                    + `<b>Người xóa:</b> ${esc(actorName)}\n`
                    + `<b>Khách hàng:</b> ${esc(cur.customer_name)} (${esc(maskCustomerPhone(cur.phone))})\n`
                    + `<b>Dịch vụ:</b> ${esc(cur.service || '—')}\n`
                    + `<b>Số liệu đã xóa:</b> Bill ${fmt(cur.bill_amount)} | Thực thu ${fmt(cur.paid_amount)} | Nợ ${fmt(cur.debt_amount)}`
                    + (reason ? `\n<b>Lý do:</b> ${esc(reason)}` : '')
                    + sheetNote;
                await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ chat_id: targetGroupId, parse_mode: 'HTML', text })
                }).catch(() => {});
            }

            return res.json({
                success: true,
                deleted: true,
                sheet_cleared_row: sheetClearedRow,
                message: sheetClearedRow
                    ? `Đã xóa phiếu xét duyệt & xóa dữ liệu dòng ${sheetClearedRow} trên Google Sheet!`
                    : 'Đã xóa phiếu xét duyệt và lưu lịch sử thao tác!'
            });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    // Các route Web Admin trên tiến trình bot cũng phải dùng cùng session bảo mật
    // với API chính; danh tính và vai trò luôn lấy từ session trong database.
    const botAdminAuth = createAdminAuth({ pool });
    botApp.use('/api/admin', botAdminAuth.authenticateAdmin);
    botApp.use('/api/tk_group_settings', botAdminAuth.authenticateAdmin);
    botApp.use('/api/export', botAdminAuth.authenticateAdmin);

    return { corsOptions };
}
