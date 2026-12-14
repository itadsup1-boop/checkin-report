/**
 * Động cơ Phân phối đa nhóm (Multi-Group Fan-Out):
 * Từ 1 Phiếu Khách Hàng gốc duy nhất → tự động đồng bộ sang:
 *   1. Nhóm Bàn giao / Hồ sơ KH (`handover_group_id`)
 *   2. Nhóm Xét duyệt tiền (`approval_group_id`) kèm nút Duyệt / Từ chối
 *   3. Nhóm Báo cáo Doanh số (`sales_group_id`) + Google Sheet Doanh số realtime
 *   4. Nhóm Xuất Nhập Kho (`warehouse_group_id`) để báo thông tin xuất theo khách (không gắn nút xác nhận)
 */

import crypto from 'node:crypto';
import {
    APPROVAL_STATUS,
    buildApprovalCardHtml,
    computeNetRevenueAfterVat,
    fmtVnd,
    formatSheetDateVN,
    normalizeStaffName,
    parsePaymentBreakdown,
    parseRevenueSplits
} from '../domain/sales-rules.js';

import { maskCustomerPhone } from '../../../packages/shared/mask-phone.js';

/** Tự động tra danh sách hàng hóa/vật tư định mức trong Kho theo tên dịch vụ đã bán. */
async function lookupWarehouseItemsForService(pool, serviceName) {
    if (!pool || !String(serviceName || '').trim()) return [];
    try {
        const target = normalizeStaffName(serviceName);
        const srvRes = await pool.query(
            `SELECT id, service_name FROM public.tk_warehouse_services WHERE COALESCE(is_active, true) = true`
        );
        const matchedIds = srvRes.rows
            .filter(r => {
                const k = normalizeStaffName(r.service_name);
                return k && (target === k || target.includes(k) || k.includes(target));
            })
            .map(r => r.id);
        if (matchedIds.length === 0) return [];

        const itemRes = await pool.query(
            `SELECT p.product_name, p.barcode, p.base_unit, sp.default_quantity
             FROM public.tk_warehouse_service_products sp
             JOIN public.tk_products p ON p.id = sp.product_id
             WHERE sp.service_id = ANY($1::uuid[])
               AND COALESCE(sp.is_active, true) = true
               AND COALESCE(p.is_active, true) = true
             ORDER BY sp.display_order ASC, p.product_name ASC`,
            [matchedIds]
        );
        return itemRes.rows;
    } catch {
        return [];
    }
}

export function buildHandoverProfileHtml(record, { escapeHtml, driveFolderLink = '' }) {
    const ktv = record.nurse_ktv || record.operator || '';
    const lines = [
        `<b>PHIẾU BÀN GIAO HỒ SƠ KHÁCH HÀNG (${escapeHtml(formatSheetDateVN(record.record_date))})</b>`,
        `<b>KH:</b> ${escapeHtml(record.customer_name)} (${record.customer_type === 'OLD' ? 'KC' : 'KM'}) | <b>SĐT:</b> ${escapeHtml(maskCustomerPhone(record.phone))}`,
        ...((record.cccd || record.dob || record.gender) ? [
            [record.cccd ? `<b>CCCD:</b> ${escapeHtml(record.cccd)}` : '', (record.dob || record.gender) ? `<b>NS:</b> ${escapeHtml([record.dob, record.gender].filter(Boolean).join(' - '))}` : ''].filter(Boolean).join(' | ')
        ] : []),
        ...((record.address || record.occupation) ? [
            [record.address ? `<b>Đ/c:</b> ${escapeHtml(record.address)}` : '', record.occupation ? `<b>Nghề:</b> ${escapeHtml(record.occupation)}` : ''].filter(Boolean).join(' | ')
        ] : []),
        ...((record.tele_name || record.funnel) ? [
            [record.tele_name ? `<b>Tele:</b> ${escapeHtml(record.tele_name)}` : '', record.funnel ? `<b>Nguồn:</b> ${escapeHtml(record.funnel)}` : ''].filter(Boolean).join(' | ')
        ] : []),
        ...(record.customer_condition ? [`<b>Tình trạng:</b> ${escapeHtml(record.customer_condition)}`] : []),
        '————————————',
        `<b>Dịch vụ:</b> ${escapeHtml(record.service || '—')}`,
        ...((record.consultant || record.doctor_name || ktv) ? [
            [record.consultant ? `<b>TV:</b> ${escapeHtml(record.consultant)}` : '', record.doctor_name ? `<b>BS:</b> ${escapeHtml(record.doctor_name)}` : '', ktv ? `<b>KTV:</b> ${escapeHtml(ktv)}` : ''].filter(Boolean).join(' | ')
        ] : []),
        ...((record.warranty || record.commitment || record.gift) ? [
            [record.warranty ? `<b>Bảo hành:</b> ${escapeHtml(record.warranty)}` : '', record.commitment ? `<b>Cam kết:</b> ${escapeHtml(record.commitment)}` : '', record.gift ? `<b>Tặng:</b> ${escapeHtml(record.gift)}` : ''].filter(Boolean).join(' | ')
        ] : []),
        ...(record.sales_note ? [`<b>Ghi chú:</b> ${escapeHtml(record.sales_note)}`] : []),
        '<i>KTV reply ảnh trước/sau làm trực tiếp vào phiếu này.</i>'
    ];
    return lines.join('\n');
}

export function buildWarehouseExportRequestHtml(record, { escapeHtml, warehouseItems = [] }) {
    const ktv = record.nurse_ktv || record.operator || '';
    const itemLines = warehouseItems.length > 0
        ? [
            '<b>Vật tư cần xuất:</b>',
            ...warehouseItems.map(it => {
                const code = it.barcode ? ` [${escapeHtml(it.barcode)}]` : '';
                const qty = Number(it.default_quantity) || 1;
                const unit = it.base_unit ? ` ${escapeHtml(it.base_unit)}` : '';
                return `- ${escapeHtml(it.product_name)}${code}: <b>${qty}${unit}</b>`;
            })
        ]
        : ['<i>(Chưa gắn định mức vật tư — xuất theo thực tế)</i>'];

    return [
        `<b>PHIẾU XUẤT KHO THEO KHÁCH (${escapeHtml(formatSheetDateVN(record.record_date))})</b>`,
        `<b>KH:</b> ${escapeHtml(record.customer_name)} (${record.customer_type === 'OLD' ? 'KC' : 'KM'}) | <b>SĐT:</b> ${escapeHtml(maskCustomerPhone(record.phone))}`,
        `<b>Dịch vụ:</b> ${escapeHtml(record.service || '—')}`,
        ...((record.doctor_name || ktv) ? [
            [record.doctor_name ? `<b>BS:</b> ${escapeHtml(record.doctor_name)}` : '', ktv ? `<b>KTV:</b> ${escapeHtml(ktv)}` : ''].filter(Boolean).join(' | ')
        ] : []),
        ...(record.gift ? [`<b>Quà tặng:</b> ${escapeHtml(record.gift)}`] : []),
        ...(record.sales_note ? [`<b>Ghi chú:</b> ${escapeHtml(record.sales_note)}`] : []),
        ...itemLines
    ].join('\n');
}

export function buildSalesBroadcastHtml(record, { escapeHtml }) {
    const splits = parseRevenueSplits(record.revenue_splits, record.consultant, computeNetRevenueAfterVat(record.paid_amount, record.payment_breakdown));
    const pb = parsePaymentBreakdown(record.payment_breakdown, record.paid_amount);
    const splitTxt = splits.map(s => `${escapeHtml(s.name)}${s.service ? ' · ' + escapeHtml(s.service) : ''}: ${fmtVnd(s.amount)}`).join(' | ') || escapeHtml(record.consultant || '—');
    const payParts = [];
    if (pb.cash > 0) payParts.push(`TM: ${fmtVnd(pb.cash)}`);
    if (pb.card > 0) payParts.push(`Quẹt: ${fmtVnd(pb.card)}`);
    if (pb.transfer_company > 0) payParts.push(`CK CTY: ${fmtVnd(pb.transfer_company)}`);
    if (pb.transfer_personal > 0) payParts.push(`CK CN: ${fmtVnd(pb.transfer_personal)}`);
    if (pb.installment > 0) payParts.push(`Trả góp: ${fmtVnd(pb.installment)}`);
    const debtDue = record.debt_due_date ? ` (Hạn: ${escapeHtml(record.debt_due_date)})` : '';
    return [
        `<b>BÁO CÁO DOANH SỐ (${escapeHtml(formatSheetDateVN(record.record_date))})</b>`,
        `<b>KH:</b> ${escapeHtml(record.customer_name)} (${record.customer_type === 'OLD' ? 'KC' : 'KM'}) | <b>SĐT:</b> ${escapeHtml(maskCustomerPhone(record.phone))}`,
        `<b>Dịch vụ:</b> ${escapeHtml(record.service || '—')}`,
        `<b>Bill:</b> ${fmtVnd(record.bill_amount)} | <b>Thực thu:</b> <b>${fmtVnd(record.paid_amount)}</b> | <b>Nợ:</b> ${fmtVnd(record.debt_amount)}${debtDue}`,
        ...(payParts.length > 0 ? [`<b>TT:</b> ${payParts.join(' · ')}`] : []),
        ...(pb.taxi_fee > 0 ? [`<b>Tiền xe:</b> ${fmtVnd(pb.taxi_fee)}`] : []),
        `<b>Chia DS:</b> ${splitTxt}`
    ].join('\n');
}

export function buildTourReportHtml(record, { escapeHtml }) {
    const ktv = record.nurse_ktv || record.operator || '';
    return [
        `<b>CÔNG TOUR KTV (${escapeHtml(formatSheetDateVN(record.record_date))})</b>`,
        `<b>KH:</b> ${escapeHtml(record.customer_name)} (${record.customer_type === 'OLD' ? 'KC' : 'KM'}) | <b>SĐT:</b> ${escapeHtml(maskCustomerPhone(record.phone))}`,
        `<b>Dịch vụ:</b> ${escapeHtml(record.service || '—')}`,
        ...((ktv || record.doctor_name) ? [
            [ktv ? `<b>KTV:</b> ${escapeHtml(ktv)}` : '', record.doctor_name ? `<b>BS:</b> ${escapeHtml(record.doctor_name)}` : ''].filter(Boolean).join(' | ')
        ] : [])
    ].join('\n');
}

function buildCustomerEditDeepLink(chatId, bot) {
    const token = process.env.TELEGRAM_BOT_TOKEN || '';
    const user = bot?.botInfo?.username || process.env.BOT_USERNAME || 'baocao_kpi_adsup_bot';
    const shortName = process.env.TELEGRAM_MINI_APP_SHORT_NAME || 'app';
    if (!token || !chatId) return '';
    const ts = Date.now();
    const sig = crypto.createHmac('sha256', token).update(`customeredit:${String(chatId)}:${ts}`).digest('hex');
    return `https://t.me/${user}/${shortName}?startapp=customeredit_${String(chatId)}_${ts}_${sig}`;
}

export async function fanOutCustomerRecord({
    recordId,
    record,
    sourceGroupId,
    routing = {},
    bot,
    notifier,
    pool,
    escapeHtml,
    driveFolderLink = '',
    files = [],
    alreadyPostedInSourceGroup = false,
    alreadySentApprovalInSourceGroup = false,
    salesAutoApprove = null,
    salesSheetRowNumber = null
}) {
    if (!routing || !routing.enabled) return { fannedOut: false, sentTargets: [], sentGroupNames: [] };
    const src = String(sourceGroupId || '');
    const sentTargets = [];
    const sentGroupIds = [];
    const hasRevenue = (Number(record.bill_amount) || 0) > 0 || (Number(record.paid_amount) || 0) > 0;

    // 1. Nhóm Bàn giao (11.) & Nhóm Hồ sơ KH (22.) — kèm ảnh khách hàng nếu có + nút KTV hoàn tất hồ sơ
    const profileTargets = Array.from(new Set([
        routing.auto_sync_handover !== false ? String(routing.handover_group_id || '').trim() : '',
        routing.auto_sync_profile !== false ? String(routing.profile_group_id || '').trim() : ''
    ].filter(tg => tg && !(alreadyPostedInSourceGroup && tg === src))));

    for (const targetTg of profileTargets) {
        try {
            const html = buildHandoverProfileHtml(record, { escapeHtml });
            const kb = {
                inline_keyboard: [
                    [{ text: 'KTV Đã đón khách & Hoàn tất Hồ sơ KH', callback_data: `cust_ktv_done:${recordId}` }],
                    [{ text: 'Khách bong', callback_data: `cust_bong:${recordId}` }]
                ]
            };
            const firstPhoto = Array.isArray(files) && files.length === 1 && !String(files[0]?.mimetype || '').startsWith('video')
                ? files[0]
                : null;

            if (firstPhoto && bot?.telegram?.sendPhoto && html.length <= 1024) {
                const sent = await bot.telegram.sendPhoto(targetTg, { source: firstPhoto.path }, {
                    caption: html,
                    parse_mode: 'HTML',
                    reply_markup: kb
                });
                if (pool && sent?.message_id) {
                    await pool.query(
                        `UPDATE public.customer_records SET telegram_message_id = COALESCE(telegram_message_id, $2) WHERE id = $1`,
                        [recordId, sent.message_id]
                    ).catch(() => {});
                }
            } else if (Array.isArray(files) && files.length > 0 && typeof notifier.sendAlbum === 'function') {
                await notifier.sendAlbum(targetTg, files, `<b>Ảnh KH:</b> ${escapeHtml(record.customer_name || '')}`).catch(() => {});
                if (bot?.telegram?.sendMessage) {
                    const sent = await bot.telegram.sendMessage(targetTg, html, {
                        parse_mode: 'HTML',
                        reply_markup: kb
                    });
                    if (pool && sent?.message_id) {
                        await pool.query(
                            `UPDATE public.customer_records SET telegram_message_id = COALESCE(telegram_message_id, $2) WHERE id = $1`,
                            [recordId, sent.message_id]
                        ).catch(() => {});
                    }
                } else {
                    await notifier.sendHtml(targetTg, html);
                }
            } else if (bot?.telegram?.sendMessage) {
                const sent = await bot.telegram.sendMessage(targetTg, html, {
                    parse_mode: 'HTML',
                    reply_markup: kb
                });
                if (pool && sent?.message_id) {
                    await pool.query(
                        `UPDATE public.customer_records SET telegram_message_id = COALESCE(telegram_message_id, $2) WHERE id = $1`,
                        [recordId, sent.message_id]
                    ).catch(() => {});
                }
            } else {
                await notifier.sendHtml(targetTg, html);
            }
            sentTargets.push(targetTg === String(routing.profile_group_id || '') ? 'profile' : 'handover');
            sentGroupIds.push(targetTg);
        } catch (err) {
            console.error(`[FanOut Profile/Handover ${targetTg} Error]:`, err?.message || err);
        }
    }

    // 2. Nhóm Xét duyệt tiền — luôn hiện thông tin khách; chỉ tự động duyệt & đồng bộ bảng Doanh số khi phát sinh tiền (bill > 0 hoặc thực thu > 0)
    const approvalTg = String(routing.approval_group_id || '').trim();
    if (routing.auto_sync_approval !== false && approvalTg && !(alreadySentApprovalInSourceGroup && approvalTg === src)) {
        try {
            if (Array.isArray(files) && files.length > 0 && typeof notifier.sendAlbum === 'function') {
                await notifier.sendAlbum(approvalTg, files, `<b>Ảnh KH / Hóa đơn:</b> ${escapeHtml(record.customer_name || '')}`).catch(() => {});
            }
            if (!hasRevenue) {
                const zeroCardHtml = buildApprovalCardHtml(record, { escapeHtml, status: APPROVAL_STATUS.PENDING });
                const zeroNote = '\nKhách chưa phát sinh thu mới (0đ) — chưa đồng bộ bảng Doanh số.';
                const editUrl = buildCustomerEditDeepLink(approvalTg, bot);
                if (bot?.telegram?.sendMessage && editUrl) {
                    await bot.telegram.sendMessage(approvalTg, zeroCardHtml + zeroNote, {
                        parse_mode: 'HTML',
                        disable_web_page_preview: true,
                        reply_markup: {
                            inline_keyboard: [[{ text: 'Sửa xét duyệt', url: editUrl }]]
                        }
                    });
                } else if (typeof notifier.sendHtml === 'function') {
                    await notifier.sendHtml(approvalTg, zeroCardHtml + zeroNote);
                } else if (bot?.telegram?.sendMessage) {
                    await bot.telegram.sendMessage(approvalTg, zeroCardHtml + zeroNote, { parse_mode: 'HTML', disable_web_page_preview: true });
                }
            } else {
                let isApprovalAuto = typeof salesAutoApprove === 'boolean'
                    ? salesAutoApprove
                    : record.approval_status === APPROVAL_STATUS.APPROVED;
                if (typeof salesAutoApprove !== 'boolean' && pool) {
                    const ag = await pool.query(
                        `SELECT approval_settings FROM public.telegram_groups WHERE telegram_group_id = $1 LIMIT 1`,
                        [approvalTg]
                    ).catch(() => ({ rows: [] }));
                    if (ag.rows[0]?.approval_settings) {
                        isApprovalAuto = ag.rows[0].approval_settings.sales_approval !== 'MANUAL';
                    }
                }
                if (isApprovalAuto) {
                    const autoActor = record.approved_by_name || record.consultant || 'Tự động duyệt';
                    if (pool && record.approval_status !== APPROVAL_STATUS.APPROVED) {
                        await pool.query(
                            `UPDATE public.customer_records
                             SET approval_status = 'APPROVED',
                                 approved_by_name = COALESCE(NULLIF(approved_by_name, ''), $2),
                                 approved_at = COALESCE(approved_at, NOW())
                             WHERE id = $1`,
                            [recordId, autoActor]
                        ).catch(() => {});
                    }
                    const rowNum = salesSheetRowNumber ?? record.sales_sheet_row_number ?? null;
                    const cardHtml = buildApprovalCardHtml(record, {
                        escapeHtml,
                        status: APPROVAL_STATUS.APPROVED,
                        actorName: autoActor,
                        rowNumber: rowNum
                    });
                    const note = rowNum ? `\nĐã tự động duyệt & đồng bộ bảng Doanh số (dòng ${rowNum}).` : '\nĐã tự động duyệt & đồng bộ hệ thống.';
                    const editUrl = buildCustomerEditDeepLink(approvalTg, bot);
                    if (bot?.telegram?.sendMessage && editUrl) {
                        await bot.telegram.sendMessage(approvalTg, cardHtml + note, {
                            parse_mode: 'HTML',
                            disable_web_page_preview: true,
                            reply_markup: {
                                inline_keyboard: [[{ text: 'Sửa xét duyệt', url: editUrl }]]
                            }
                        });
                    } else if (typeof notifier.sendHtml === 'function') {
                        await notifier.sendHtml(approvalTg, cardHtml + note);
                    } else if (bot?.telegram?.sendMessage) {
                        await bot.telegram.sendMessage(approvalTg, cardHtml + note, { parse_mode: 'HTML', disable_web_page_preview: true });
                    }
                } else {
                    const cardHtml = buildApprovalCardHtml(record, { escapeHtml, status: APPROVAL_STATUS.PENDING });
                    await notifier.sendApprovalCard(approvalTg, cardHtml, recordId);
                }
            }
            sentTargets.push('approval');
            sentGroupIds.push(approvalTg);
        } catch (err) {
            console.error('[FanOut Approval Error]:', err?.message || err);
        }
    }

    // 3. Nhóm Báo cáo Doanh số — CHỈ đẩy sang nhóm phân tích sales riêng, KHÔNG đẩy thông tin từng khách vào nhóm BCDS cơ sở (branch_report)
    const salesTg = String(routing.sales_group_id || '').trim();
    if (hasRevenue && routing.auto_sync_sales !== false && salesTg && salesTg !== src) {
        try {
            let isBranchReportTarget = false;
            if (pool) {
                const targetRes = await pool.query(
                    `SELECT bot_role FROM public.telegram_groups WHERE telegram_group_id = $1 LIMIT 1`,
                    [salesTg]
                ).catch(() => ({ rows: [] }));
                isBranchReportTarget = targetRes.rows[0]?.bot_role === 'branch_report';
            }
            if (!isBranchReportTarget) {
                const html = buildSalesBroadcastHtml(record, { escapeHtml });
                await notifier.sendHtml(salesTg, html);
                sentTargets.push('sales');
                sentGroupIds.push(salesTg);
            }
        } catch (err) {
            console.error('[FanOut Sales Error]:', err?.message || err);
        }
    }

    // 4. Nhóm Xuất Nhập Kho (kèm tự động danh sách hàng hóa/vật tư định mức — chỉ gửi thông tin, không gắn nút xác nhận)
    const whTg = String(routing.warehouse_group_id || '').trim();
    if (routing.auto_sync_warehouse !== false && whTg && bot?.telegram?.sendMessage) {
        try {
            const warehouseItems = await lookupWarehouseItemsForService(pool, record.service);
            const html = buildWarehouseExportRequestHtml(record, { escapeHtml, warehouseItems });
            await bot.telegram.sendMessage(whTg, html, {
                parse_mode: 'HTML'
            });
            sentTargets.push('warehouse');
            sentGroupIds.push(whTg);
        } catch (err) {
            console.error('[FanOut Warehouse Error]:', err?.message || err);
        }
    }

    // 5. Nhóm KTV Báo Công Tour (chỉ gửi thông tin, không gắn nút xác nhận hoàn thành tour)
    const tourTg = String(routing.tour_group_id || '').trim();
    if (routing.auto_sync_tour !== false && tourTg && bot?.telegram?.sendMessage) {
        try {
            const html = buildTourReportHtml(record, { escapeHtml });
            await bot.telegram.sendMessage(tourTg, html, {
                parse_mode: 'HTML'
            });
            sentTargets.push('tour');
            sentGroupIds.push(tourTg);
        } catch (err) {
            console.error('[FanOut Tour Error]:', err?.message || err);
        }
    }

    let sentGroupNames = [];
    if (pool && sentGroupIds.length > 0) {
        try {
            const uniqueIds = Array.from(new Set(sentGroupIds));
            const gRes = await pool.query(
                `SELECT telegram_group_id, group_name FROM public.telegram_groups WHERE telegram_group_id = ANY($1::text[])`,
                [uniqueIds]
            );
            const nameById = new Map(gRes.rows.map(r => [String(r.telegram_group_id), String(r.group_name || r.telegram_group_id)]));
            sentGroupNames = uniqueIds.map(id => nameById.get(id) || id);
        } catch { /* ignore */ }
    }

    return { fannedOut: true, sentTargets, sentGroupNames };
}
