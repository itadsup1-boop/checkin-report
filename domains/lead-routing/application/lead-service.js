/**
 * Application Service điều phối luồng khép kín:
 *   Page lấy số -> Chống trùng 7 ngày & tra lịch sử KH cũ -> Chia số Round-Robin cho Tele ON ca
 *   -> Tele bấm nút 1 chạm (Nhận số / Đã gọi / Chốt lịch hẹn / K nghe máy / Rác)
 *   -> Tự động đẩy lịch hẹn sang nhóm 2. BÁO HẸN + SLA nhắc 10p / thu hồi 20p
 *   -> Tự động đánh dấu ARRIVED khi Lễ tân đón khách & CONVERTED/BONG khi Xét duyệt.
 */
import {
    evaluateSlaAction,
    LEAD_STATUS,
    normalizeBranchCode,
    normalizePhoneDigits,
    pickNextTeleRoundRobin
} from '../domain/lead-rules.js';
import { maskCustomerPhone } from '../../../packages/shared/mask-phone.js';

function todayVN() {
    return new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
}

function formatCallablePhone(raw) {
    const digits = normalizePhoneDigits(raw);
    if (!digits) return String(raw || '').trim();
    if (digits.startsWith('84') && digits.length >= 10) return `+${digits}`;
    if (digits.startsWith('0') && digits.length >= 9) return `+84${digits.slice(1)}`;
    return digits;
}

function formatTeleMention(teleId, teleName, esc) {
    const label = esc(teleName || 'Tele');
    const cleanId = String(teleId || '').replace(/\D/g, '');
    if (cleanId) {
        return `<a href="tg://user?id=${cleanId}">${label}</a>`;
    }
    return `<b>${label}</b>`;
}

export function buildTeleLeadCardHtml(lead, escapeHtml) {
    const esc = escapeHtml || (s => String(s || ''));
    const statusLabel = {
        NEW: '🆕 Chờ chia Tele',
        ASSIGNED: '⏳ Chờ Tele nhận số',
        CLAIMED: '📞 Đã nhận số',
        CALLED: '✅ Đã gọi – Đang chăm',
        BOOKED: '📅 Đã chốt lịch hẹn',
        ARRIVED: '🛎️ Khách đã đến cơ sở',
        CONVERTED: '💰 Đã chốt bill',
        BONG: '⚠️ Khách bong',
        NO_ANSWER: '📵 Chưa nghe máy',
        JUNK: '🗑️ Số rác'
    }[lead.status] || lead.status;

    const callablePhone = formatCallablePhone(lead.phone);
    const lines = [
        `🎯 <b>SỐ MỚI [${esc(lead.lead_code)}] · Cơ sở ${esc(lead.branch_code)}</b>`,
        `👤 <b>Khách:</b> ${esc(lead.customer_name)}`,
        `📞 <b>Bấm gọi:</b> ${esc(callablePhone)}`,
        lead.source_page ? `📣 <b>Nguồn Page:</b> ${esc(lead.source_page)}` : '',
        lead.service_interest ? `💉 <b>Nhu cầu:</b> ${esc(lead.service_interest)}` : '',
        lead.is_returning_customer
            ? `🔁 <b>KHÁCH CŨ QUAY LẠI:</b> ${esc(lead.previous_visit_summary || 'Đã từng đến cơ sở')}`
            : '🆕 <b>Phân loại:</b> Khách mới',
        lead.assigned_tele_name
            ? `👩‍💼 <b>Tele phụ trách:</b> ${formatTeleMention(lead.assigned_tele_id, lead.assigned_tele_name, esc)}`
            : '⚠️ <b>Chưa có Tele online — cần Quản lý gán tay</b>',
        `📌 <b>Trạng thái:</b> ${statusLabel}`
    ].filter(Boolean);
    return lines.join('\n');
}

export function buildTeleLeadKeyboard(lead) {
    if ([LEAD_STATUS.BOOKED, LEAD_STATUS.ARRIVED, LEAD_STATUS.CONVERTED, LEAD_STATUS.JUNK].includes(lead.status)) {
        return { inline_keyboard: [] };
    }
    // Bước 1: Chỉ hiện 1 nút gọn duy nhất (chạm thẳng vào +84... ở trên để gọi trực tiếp)
    if (lead.status === LEAD_STATUS.ASSIGNED || lead.status === LEAD_STATUS.NEW) {
        return {
            inline_keyboard: [[
                { text: '❤️ Nhận gọi ngay (≤ 5 phút)', callback_data: `lead_act:claim:${lead.id}` }
            ]]
        };
    }
    // Bước 2: Sau khi đã bấm nhận gọi -> hiện gọn các nút chốt kết quả
    return {
        inline_keyboard: [
            [
                { text: '📅 Chốt hẹn HÔM NAY', callback_data: `lead_act:book_today:${lead.id}` },
                { text: '📅 Chốt hẹn NGÀY MAI', callback_data: `lead_act:book_tomorrow:${lead.id}` }
            ],
            [
                { text: '🆘 Nhờ Page hỗ trợ', callback_data: `lead_act:need_page:${lead.id}` },
                { text: '📞 Đang chăm / K nghe', callback_data: `lead_act:no_answer:${lead.id}` }
            ],
            [
                { text: '🗑️ Số rác', callback_data: `lead_act:junk:${lead.id}` }
            ]
        ]
    };
}

export function createLeadService({ repository, pool, bot, escapeHtml }) {
    const esc = escapeHtml || (s => String(s || ''));

    async function intakeLead({
        phone,
        customerName,
        branchCode = 'US',
        sourcePage = '',
        serviceInterest = '',
        notes = '',
        createdByTgId = null,
        createdByName = ''
    }) {
        const phoneDigits = normalizePhoneDigits(phone);
        if (phoneDigits.length < 8 || phoneDigits.length > 12) {
            return { ok: false, code: 'INVALID_PHONE', message: 'Số điện thoại không hợp lệ (cần 8–11 chữ số).' };
        }
        const branch = normalizeBranchCode(branchCode);
        const { activeLead, previousCustomer } = await repository.lookupPhoneHistory(phoneDigits);
        if (activeLead) {
            return {
                ok: false,
                code: 'DUPLICATE_ACTIVE_LEAD',
                existing: activeLead,
                message: `Số này đã được cấp (${activeLead.lead_code}) cho Tele ${activeLead.assigned_tele_name || 'chưa gán'} (${activeLead.status}). Không cấp trùng!`
            };
        }

        const rule = await repository.getRuleByBranch(branch);
        const today = todayVN();
        let assignedTele = null;
        if (rule?.enabled && rule?.tele_group_id) {
            const candidates = await repository.findEligibleTeleCandidates(rule.tele_group_id, today);
            assignedTele = pickNextTeleRoundRobin(candidates, rule.last_assigned_tele_id);
        }

        const prevSummary = previousCustomer
            ? `Lần gần nhất ${previousCustomer.record_date} · DV: ${previousCustomer.service || '—'} · TV: ${previousCustomer.consultant || '—'}`
            : null;

        const lead = await repository.createLead({
            branchCode: branch,
            customerName: String(customerName || '').trim() || `Khách ${phoneDigits.slice(-5)}`,
            phone: phoneDigits,
            phoneDigits,
            sourcePage,
            serviceInterest,
            notes,
            isReturningCustomer: Boolean(previousCustomer),
            previousVisitSummary: prevSummary,
            createdByTgId,
            createdByName,
            assignedTeleId: assignedTele?.telegram_id || null,
            assignedTeleName: assignedTele?.name || null
        }, today);

        if (assignedTele) {
            await repository.setLastAssignedTele(branch, assignedTele.telegram_id);
        }

        // Gửi thẻ số sang nhóm Tele (00. BC TELESALE) + nhắn trực tiếp cho Tele được chia số
        if (bot?.telegram?.sendMessage && rule?.tele_group_id) {
            const html = buildTeleLeadCardHtml(lead, esc);
            const keyboard = buildTeleLeadKeyboard(lead);
            try {
                const sent = await bot.telegram.sendMessage(rule.tele_group_id, html, {
                    parse_mode: 'HTML',
                    reply_markup: keyboard
                });
                await repository.updateLeadStatus(lead.id, { teleMessageId: sent.message_id });
            } catch (err) {
                console.error('[LeadRouting] Send tele group error:', err?.message || err);
            }
            if (assignedTele?.telegram_id) {
                bot.telegram.sendMessage(assignedTele.telegram_id, html, {
                    parse_mode: 'HTML',
                    reply_markup: keyboard
                }).catch(() => {});
            }
        }

        return { ok: true, lead, assignedTele };
    }

    async function handleTeleAction({ leadId, action, actorTgId, actorName }) {
        const lead = await repository.findById(leadId);
        if (!lead) return { ok: false, message: 'Không tìm thấy mã số này.' };

        const now = new Date();
        let updated = lead;
        let alertText = 'Đã cập nhật.';

        if (action === 'claim') {
            updated = await repository.updateLeadStatus(lead.id, { status: LEAD_STATUS.CLAIMED, claimedAt: now });
            alertText = `📞 ${actorName} đã nhận số ${lead.lead_code}.`;
        } else if (action === 'called') {
            updated = await repository.updateLeadStatus(lead.id, { status: LEAD_STATUS.CALLED, claimedAt: lead.claimed_at || now, calledAt: now });
            alertText = `✅ Đã ghi nhận đã gọi khách ${lead.customer_name}.`;
        } else if (action === 'no_answer') {
            updated = await repository.updateLeadStatus(lead.id, { status: LEAD_STATUS.NO_ANSWER, claimedAt: lead.claimed_at || now, calledAt: now });
            alertText = `📵 Đã đánh dấu chưa nghe máy — hãy gọi lại sau 2 giờ.`;
        } else if (action === 'need_page') {
            updated = await repository.updateLeadStatus(lead.id, { claimedAt: lead.claimed_at || now });
            const rule = await repository.getRuleByBranch(lead.branch_code);
            if (bot?.telegram?.sendMessage && rule?.page_group_id) {
                const pageTag = lead.created_by_name ? ` (<b>${esc(lead.created_by_name)}</b>)` : '';
                const helpMsg = [
                    `🆘 <b>TELE NHỜ PAGE HỖ TRỢ [${esc(lead.lead_code)}]</b>`,
                    `👤 <b>Khách:</b> ${esc(lead.customer_name)} | <b>SĐT:</b> ${esc(lead.phone)}`,
                    lead.source_page ? `📣 <b>Nguồn:</b> ${esc(lead.source_page)}` : '',
                    `👩‍💼 <b>Tele yêu cầu:</b> ${esc(actorName || lead.assigned_tele_name || 'Tele')}`,
                    `📌 Nhờ bạn Page${pageTag} nhắn mồi / gửi thêm thông tin hỗ trợ khách giúp Tele gọi lại ngay!`
                ].filter(Boolean).join('\n');
                await bot.telegram.sendMessage(rule.page_group_id, helpMsg, { parse_mode: 'HTML' }).catch(() => {});
            }
            alertText = `🆘 Đã gửi yêu cầu nhờ Team Page hỗ trợ cho mã ${lead.lead_code}!`;
        } else if (action === 'junk') {
            updated = await repository.updateLeadStatus(lead.id, { status: LEAD_STATUS.JUNK, claimedAt: lead.claimed_at || now });
            alertText = `🗑️ Đã đánh dấu số rác.`;
        } else if (action === 'book_today' || action === 'book_tomorrow') {
            const offsetDays = action === 'book_tomorrow' ? 1 : 0;
            const apptDate = new Date(Date.now() + (7 + offsetDays * 24) * 3600000).toISOString().slice(0, 10);
            const rule = await repository.getRuleByBranch(lead.branch_code);
            let appointmentId = null;

            // Tự động ghi vào bảng lịch hẹn `customer_appointments` + đẩy sang nhóm 2. BÁO HẸN
            if (rule?.appointment_group_id && pool) {
                try {
                    const ins = await pool.query(
                        `INSERT INTO public.customer_appointments
                         (group_id, telegram_user_id, created_by_name, customer_name, phone, service, appointment_date, appointment_time, notes, status)
                         VALUES ($1, $2, $3, $4, $5, $6, $7::date, '09:00', $8, 'PENDING')
                         RETURNING id`,
                        [
                            String(rule.appointment_group_id),
                            actorTgId ? Number(actorTgId) || null : null,
                            actorName || lead.assigned_tele_name || 'Tele',
                            lead.customer_name,
                            lead.phone,
                            lead.service_interest || 'Tư vấn dịch vụ',
                            apptDate,
                            `[${lead.lead_code}] Nguồn: ${lead.source_page || 'Page'}`
                        ]
                    );
                    appointmentId = ins.rows[0]?.id || null;
                } catch (apptErr) {
                    console.error('[LeadRouting] Insert appointment error:', apptErr?.message || apptErr);
                }

                if (bot?.telegram?.sendMessage) {
                    const apptHtml = [
                        `📅 <b>LỊCH HẸN KHÁCH MỚI TỪ TELE [${esc(lead.lead_code)}]</b>`,
                        `👤 <b>Khách:</b> ${esc(lead.customer_name)} | <b>SĐT:</b> ${esc(maskCustomerPhone(lead.phone))}`,
                        `🗓️ <b>Ngày hẹn:</b> ${apptDate.split('-').reverse().join('/')} · Cơ sở <b>${esc(lead.branch_code)}</b>`,
                        lead.service_interest ? `💉 <b>Dịch vụ:</b> ${esc(lead.service_interest)}` : '',
                        `👩‍💼 <b>Tele chốt hẹn:</b> ${esc(actorName || lead.assigned_tele_name || '—')}`,
                        lead.source_page ? `📣 <b>Nguồn:</b> ${esc(lead.source_page)}` : ''
                    ].filter(Boolean).join('\n');
                    await bot.telegram.sendMessage(rule.appointment_group_id, apptHtml, { parse_mode: 'HTML' }).catch(() => {});
                }
            }

            updated = await repository.updateLeadStatus(lead.id, {
                status: LEAD_STATUS.BOOKED,
                claimedAt: lead.claimed_at || now,
                calledAt: lead.called_at || now,
                bookedAt: now,
                appointmentDate: apptDate,
                appointmentId
            });
            alertText = `📅 Đã chốt lịch ngày ${apptDate.split('-').reverse().join('/')} & đẩy sang nhóm Báo hẹn!`;
        }

        return { ok: true, lead: updated, message: alertText };
    }

    async function runSlaSweep() {
        const openLeads = await repository.findOpenAssignedLeads();
        if (!openLeads.length) return { reminded: 0, reassigned: 0 };
        const rules = new Map((await repository.listRules()).map(r => [r.branch_code, r]));
        const today = todayVN();
        let reminded = 0;
        let reassigned = 0;

        for (const lead of openLeads) {
            const rule = rules.get(lead.branch_code);
            if (!rule?.enabled) continue;
            const action = evaluateSlaAction(lead, rule);
            if (action === 'REMIND') {
                await repository.markSlaReminded(lead.id);
                reminded += 1;
                if (bot?.telegram?.sendMessage && rule.tele_group_id) {
                    const teleMention = formatTeleMention(lead.assigned_tele_id, lead.assigned_tele_name || 'Tele', esc);
                    const msg = `⏰ <b>NHẮC SLA (${rule.sla_remind_minutes}p):</b> Số <code>${esc(lead.lead_code)}</code> (${esc(lead.customer_name)}) giao cho ${teleMention} chưa bấm Nhận số! Quá ${rule.sla_reassign_minutes}p hệ thống sẽ tự thu hồi.`;
                    await bot.telegram.sendMessage(rule.tele_group_id, msg, { parse_mode: 'HTML' }).catch(() => {});
                }
            } else if (action === 'REASSIGN' && rule.tele_group_id) {
                const candidates = await repository.findEligibleTeleCandidates(rule.tele_group_id, today);
                const nextTele = pickNextTeleRoundRobin(candidates, lead.assigned_tele_id, lead.assigned_tele_id);
                if (!nextTele) continue;
                const oldName = lead.assigned_tele_name || 'Tele cũ';
                const updated = await repository.reassignLead(lead.id, nextTele);
                await repository.setLastAssignedTele(lead.branch_code, nextTele.telegram_id);
                reassigned += 1;
                if (bot?.telegram?.sendMessage) {
                    const oldMention = formatTeleMention(lead.assigned_tele_id, oldName, esc);
                    const newMention = formatTeleMention(nextTele.telegram_id, nextTele.name, esc);
                    const msg = `🔄 <b>TỰ ĐỘNG THU HỒI SLA (${rule.sla_reassign_minutes}p):</b> Số <code>${esc(lead.lead_code)}</code> chuyển từ ${oldMention} → ${newMention}.\n\n` + buildTeleLeadCardHtml(updated, esc);
                    await bot.telegram.sendMessage(rule.tele_group_id, msg, {
                        parse_mode: 'HTML',
                        reply_markup: buildTeleLeadKeyboard(updated)
                    }).catch(() => {});
                    bot.telegram.sendMessage(nextTele.telegram_id, msg, {
                        parse_mode: 'HTML',
                        reply_markup: buildTeleLeadKeyboard(updated)
                    }).catch(() => {});
                }
            }
        }
        return { reminded, reassigned };
    }

    async function sendMorningAppointmentDigest() {
        if (!bot?.telegram?.sendMessage || !pool) return;
        const today = todayVN();
        const rules = await repository.listRules();
        for (const rule of rules) {
            if (!rule.enabled || !rule.reception_group_id || !rule.appointment_group_id) continue;
            const appts = await pool.query(
                `SELECT customer_name, phone, service, appointment_time, created_by_name
                 FROM public.customer_appointments
                 WHERE group_id = $1 AND appointment_date = $2::date AND COALESCE(status, 'PENDING') NOT IN ('CANCELLED')
                 ORDER BY appointment_time ASC, id ASC`,
                [String(rule.appointment_group_id), today]
            ).catch(() => ({ rows: [] }));
            if (!appts.rows.length) continue;
            const lines = appts.rows.map((a, i) =>
                `${i + 1}. <b>${esc(a.customer_name)}</b> (${esc(maskCustomerPhone(a.phone))}) · ${esc(a.appointment_time || '—')} · ${esc(a.service || 'Tư vấn')} · Tele: ${esc(a.created_by_name || '—')}`
            );
            const html = `🌅 <b>DANH SÁCH KHÁCH HẸN HÔM NAY (${today.split('-').reverse().join('/')}) — ${esc(rule.branch_name)}</b>\n\n` + lines.join('\n');
            await bot.telegram.sendMessage(rule.reception_group_id, html, { parse_mode: 'HTML' }).catch(() => {});
        }
    }

    return {
        intakeLead,
        handleTeleAction,
        runSlaSweep,
        sendMorningAppointmentDigest,
        linkArrivalByPhone: repository.linkArrivalByPhone,
        markOutcomeByCustomerRecord: repository.markOutcomeByCustomerRecord
    };
}
