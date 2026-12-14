/**
 * Điều phối Mini App hồ sơ khách hàng.
 *
 * Một biểu mẫu, ba phần: thông tin khách · thanh toán · ảnh minh chứng.
 * File này chỉ nối các phần lại, kiểm tra trước khi gửi, và gọi API.
 * Quy tắc nằm ở domain/, markup nằm ở ui/ và sections/.
 */

import { h, replaceChildren, el } from '../../shared-ui/core/dom.js';
import { initTelegram, isInsideTelegram, closeApp, getInitData } from '../../shared-ui/core/telegram.js';
import { checkRecord, todayLabel, formatMoney, MEDIA_MODES } from './domain/record-rules.js';
import { saveCustomerRecord, sendCustomerForm, getAuthParams, fetchGroupFormConfig, getTelegramUserId, getTelegramUserName } from './data/customer-repo.js';
import { createAlert, createProgressOverlay, successScreen, card, sectionTitle, field, textInput, comboSelect } from './ui/components.js';
import { createInfoSection } from './sections/info-section.js';
import { createMoneySection } from './sections/money-section.js';
import { createSalesSplitSection } from './sections/sales-split-section.js';
import { createMediaSection } from './sections/media-section.js';
import { prepareCustomerFile } from './data/customer-media.js';
import { createOcrScannerBar, createReceptionSection } from './sections/reception-section.js';

const mount = el('app');

function showError(message) {
    replaceChildren(mount,
        h('div', { class: 'card' },
            h('div', { class: 'section-title' }, 'Không mở được hồ sơ khách hàng'),
            h('div', { class: 'alert', style: { display: 'block' } }, message)
        )
    );
}

async function start(mode) {
    initTelegram();

    const { chatId, action } = getAuthParams();
    if (!chatId || !isInsideTelegram()) {
        showError('Vui lòng mở Mini App từ nút "Điền Thông Tin Khách Hàng" trong Telegram '
            + 'để hệ thống xác thực được phiên làm việc.');
        return;
    }

    const { form: formConfig, members, isReceptionGroup, isHandoverGroup, isProfileGroup, salesAutoApprove, handoverReview } = await fetchGroupFormConfig(chatId);
    const requireCustomerMedia = Boolean(formConfig?.require_invoice_media || isHandoverGroup || isProfileGroup);
    const showMediaAtTop = Boolean(isHandoverGroup || isProfileGroup);
    let recentRecords = [];
    let canDeleteRecords = false;
    let receptionQueue = [];
    let editingRecordId = null;
    let selectedReceptionId = null;
    let scanRecordId = null;
    let activeMode = isReceptionGroup ? 'reception' : 'handover'; // 'handover' | 'reception'
    const isScanEntry = action === 'customerscan'
        || new URLSearchParams(window.location.search).get('action') === 'customerscan';
    const isEditEntry = mode ? mode === 'edit' : (action === 'customeredit'
        || new URLSearchParams(window.location.search).get('action') === 'customeredit');
    const reviewing = handoverReview && isEditEntry;
    const isDeleteEntry = action === 'customerdelete'
        || new URLSearchParams(window.location.search).get('action') === 'customerdelete';
    const currentTgId = getTelegramUserId();
    const currentTgName = getTelegramUserName();
    const buildRecentUrl = (q = '') => {
        const qs = new URLSearchParams({ chat_id: chatId });
        if (currentTgId) qs.set('telegram_id', String(currentTgId));
        if (currentTgName) qs.set('telegram_name', currentTgName);
        if (q) qs.set('q', q);
        return `/api/customer/recent-records?${qs.toString()}`;
    };
    async function handoverRequest(kind, fields = {}) {
        const { ts, sig } = getAuthParams();
        const record = recentRecords.find(r => r.id === editingRecordId);
        const res = await fetch('/api/customer/handover-review/' + kind, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-telegram-init-data': getInitData() },
            body: JSON.stringify({ ...fields, chat_id: chatId, action, ts, sig, id: editingRecordId, revision: record?.revision })
        });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.message || 'Không tải được phiếu bàn giao.');
        return data;
    }
    if (reviewing) {
        recentRecords = (await handoverRequest('list')).records;
    } else {
        const [rr, rq] = await Promise.all([
            handoverReview ? null : fetch(buildRecentUrl()).then(r => r.json()).catch(() => null),
            fetch(`/api/customer/reception-queue?chat_id=${encodeURIComponent(chatId)}`).then(r => r.json()).catch(() => null)
        ]);
        if (rr?.success && Array.isArray(rr.records)) recentRecords = rr.records;
        if (rr?.can_delete === true) canDeleteRecords = true;
        if (handoverReview && !rq?.success) throw new Error('Chưa tải được danh sách lễ tân. Vui lòng mở lại form.');
        if (rq?.success && Array.isArray(rq.records)) receptionQueue = rq.records;
    }
    const requireInvoiceMedia = Boolean(formConfig?.require_invoice_media);
    const customFieldDefs = (formConfig?.fields || []).filter(f => f.visible !== false && String(f.key || '').startsWith('custom_'));
    const customInputs = new Map();
    let customCardNode = null;
    if (customFieldDefs.length > 0) {
        const nodes = [sectionTitle('Thông tin bổ sung theo nhóm')];
        for (const def of customFieldDefs) {
            let inp;
            if (def.type === 'currency') {
                inp = textInput({ placeholder: '0', inputMode: 'numeric' });
                inp.addEventListener('input', () => { inp.value = formatMoney(inp.value); });
            } else if (Array.isArray(def.options) && def.options.length > 0) {
                inp = comboSelect({ options: def.options, placeholder: def.placeholder || def.label });
            } else {
                inp = textInput({ placeholder: def.placeholder || `Nhập ${def.label}` });
            }
            customInputs.set(def.key, { label: def.label, input: inp });
            nodes.push(field({ label: `${def.icon || '☘️'} ${def.label}`, required: Boolean(def.required), input: inp }));
        }
        customCardNode = card(...nodes);
    }

    const alert = createAlert();
    const overlay = createProgressOverlay();
    const fieldOptions = {};
    const fieldDefs = {};
    let servicePriceMap = {};
    for (const def of (formConfig?.fields || [])) {
        if (def.key) fieldDefs[def.key] = def;
        if (def.key && Array.isArray(def.options) && def.options.length > 0) {
            fieldOptions[def.key] = def.options;
        }
        if (def.key === 'service' && def.price_map && typeof def.price_map === 'object') {
            servicePriceMap = def.price_map;
        }
    }

    const info = createInfoSection({ members, fieldOptions, fieldDefs });
    const money = createMoneySection({ members, fieldOptions, fieldDefs });
    const approvalForm = !isReceptionGroup && !isHandoverGroup && !isProfileGroup && !handoverReview;
    const salesSplit = createSalesSplitSection({ members, fieldOptions, fieldDefs, approvalForm,
        serviceInput: info.inputs.service, paidInput: money.inputs.paid, consultantInput: info.inputs.consultant });
    const media = createMediaSection({ required: requireCustomerMedia });
    const reception = createReceptionSection({ chatId, members, fieldOptions, fieldDefs, currentTgId, currentTgName });

    // Khối chuyên biệt cho nhóm Hồ Sơ Khách Hàng (22. MEDITECH HỒ SƠ KH): CHỈ Bác sĩ + KTV + Bảo hành + Cam kết + Ghi chú (KHÔNG tiền, KHÔNG doanh số!)
    let profileMedicalCard = null;
    let profileInputs = null;
    if (isProfileGroup) {
        const docOpts = fieldOptions.doctor_name || members.map(m => m.name).filter(n => /bs|bác sĩ/i.test(n));
        const ktvOpts = fieldOptions.nurse_ktv || members.map(m => m.name).filter(Boolean);
        const warrOpts = fieldOptions.warranty || ['3 tháng', '6 tháng', '1 năm', '2 năm', '3 năm', '5 năm'];
        const commOpts = fieldOptions.commitment || [];
        profileInputs = {
            doctorName: docOpts.length > 0 ? comboSelect({ options: docOpts, placeholder: 'Bác sĩ thực hiện' }) : textInput({ placeholder: 'Bác sĩ thực hiện' }),
            nurseKtv: ktvOpts.length > 0 ? comboSelect({ options: ktvOpts, placeholder: 'KTV / Điều dưỡng' }) : textInput({ placeholder: 'KTV / Điều dưỡng' }),
            warranty: warrOpts.length > 0 ? comboSelect({ options: warrOpts, placeholder: 'Chế độ bảo hành' }) : textInput({ placeholder: 'Chế độ bảo hành' }),
            commitment: commOpts.length > 0 ? comboSelect({ options: commOpts, placeholder: 'Cam kết dịch vụ' }) : textInput({ placeholder: 'Cam kết dịch vụ' }),
            salesNote: textInput({ placeholder: 'Ghi chú chuyên môn / tình trạng sau làm...' })
        };
        profileMedicalCard = card(
            sectionTitle('2. Thông tin Bác sĩ & Chế độ bảo hành'),
            h('div', { class: 'form-row' },
                field({ label: 'Bác sĩ thực hiện', input: profileInputs.doctorName }),
                field({ label: 'KTV thực hiện', input: profileInputs.nurseKtv })
            ),
            h('div', { class: 'form-row' },
                field({ label: 'Chế độ bảo hành', input: profileInputs.warranty }),
                field({ label: 'Cam kết', input: profileInputs.commitment })
            ),
            field({ label: 'Ghi chú hồ sơ', input: profileInputs.salesNote })
        );
    }

    const ocrBar = createOcrScannerBar({
        chatId,
        onSelect: file => {
            alert.hide();
            scanRecordId = selectedReceptionId;
            if (activeMode !== 'reception' && !editingRecordId) media.addFile(file);
        },
        onFill: f => {
            if (submitButton.disabled || scanRecordId !== selectedReceptionId) {
                throw new Error('Hồ sơ đã thay đổi hoặc đang gửi. Hãy kiểm tra lại thông tin trước khi quét lại.');
            }
            if (activeMode === 'reception') {
                reception.applyOcr(f);
            } else {
                const fillIfEmpty = (input, val) => {
                    if (!input || !val) return;
                    if (String(input.value || '').trim()) return;
                    input.value = val;
                };
                fillIfEmpty(info.inputs.customerName, f.customer_name);
                if (f.phone) {
                    const curPhone = String(info.inputs.phone.value || '').trim();
                    const ocrDigits = String(f.phone).replace(/\D/g, '');
                    // Nếu đã liên kết phiếu Lễ tân hoặc đã có SĐT, giữ nguyên SĐT gốc, không cho OCR ghi đè
                    if (!curPhone && ocrDigits.length >= 4) {
                        info.inputs.phone.value = ocrDigits;
                    }
                }
                fillIfEmpty(info.inputs.address, f.address);
                fillIfEmpty(info.inputs.consultant, f.consultant);
                fillIfEmpty(info.inputs.service, f.service);
                fillIfEmpty(salesSplit.inputs?.funnel, f.funnel);
                fillIfEmpty(salesSplit.inputs?.doctorName, f.doctor_name);
                fillIfEmpty(salesSplit.inputs?.salesNote, f.sales_note);
                if (profileInputs) {
                    fillIfEmpty(profileInputs.doctorName, f.doctor_name);
                    fillIfEmpty(profileInputs.salesNote, f.sales_note);
                }
            }
            if (isReceptionGroup && isScanEntry && typeof revealScannedForm === 'function') {
                revealScannedForm();
            }
        },
        onError: msg => alert.show(msg)
    });

    function setControlValue(el, val) {
        if (!el) return;
        if (val == null || String(val).trim() === '') {
            el.value = '';
            return;
        }
        const v = String(val).trim();
        if (el.tagName === 'SELECT') {
            const exists = Array.from(el.options).some(o => o.value === v);
            if (!exists) el.appendChild(h('option', { value: v }, v));
            el.value = v;
        } else {
            el.value = v;
        }
    }

    // Hàng đợi khách Lễ tân vừa tiếp nhận -> Tư vấn chọn 1 chạm để tự điền sẵn toàn bộ thông tin
    let receptionPickCard = null;
    let rqSelect = null;
    let showAllFilledInProfile = false;
    const filledSummaryBox = h('div', {
        style: {
            display: 'none',
            marginTop: '8px',
            padding: '8px 10px',
            borderRadius: '10px',
            background: 'rgba(6, 182, 212, 0.1)',
            border: '1px solid rgba(6, 182, 212, 0.25)',
            fontSize: '12px',
            lineHeight: '1.5',
            color: '#e2e8f0'
        }
    });

    function applyMissingOnlyVisibility(rec) {
        if (!isProfileGroup) return;
        const fieldPairs = [
            { el: info.inputs.consultant, val: rec?.consultant },
            { el: info.inputs.customerType, val: rec?.customer_type },
            { el: info.inputs.customerName, val: rec?.customer_name },
            { el: info.inputs.phone, val: rec?.phone },
            { el: info.inputs.service, val: rec?.service },
            { el: info.inputs.gift, val: rec?.gift },
            { el: profileInputs?.doctorName, val: rec?.doctor_name },
            { el: profileInputs?.nurseKtv, val: rec?.nurse_ktv },
            { el: profileInputs?.warranty, val: rec?.warranty },
            { el: profileInputs?.commitment, val: rec?.commitment }
        ];
        for (const item of fieldPairs) {
            if (!item.el) continue;
            const grp = item.el.closest ? item.el.closest('.form-group') : null;
            if (!grp) continue;
            const hasVal = Boolean(rec && String(item.val || '').trim());
            grp.style.display = (!showAllFilledInProfile && hasVal) ? 'none' : '';
        }
        // Ẩn cả card Thông tin khách hàng nếu tất cả field trong đó đã được điền sẵn
        const infoGroups = Array.from(info.node.querySelectorAll('.form-group'));
        const anyInfoVisible = infoGroups.some(g => g.style.display !== 'none');
        info.node.style.display = anyInfoVisible ? '' : 'none';

        if (rec) {
            const parts = [
                `KH: ${rec.customer_name || '—'} (${rec.customer_type === 'OLD' ? 'Khách cũ' : 'Khách mới'})`,
                rec.phone ? `SĐT: ${rec.phone}` : '',
                rec.consultant ? `TV: ${rec.consultant}` : '',
                rec.tele_name ? `Tele: ${rec.tele_name}` : '',
                rec.service ? `DV: ${rec.service}` : '',
                rec.doctor_name ? `BS: ${rec.doctor_name}` : '',
                rec.nurse_ktv ? `KTV: ${rec.nurse_ktv}` : '',
                rec.warranty ? `BH: ${rec.warranty}` : ''
            ].filter(Boolean);
            const toggleBtn = h('button', {
                type: 'button',
                style: {
                    marginTop: '6px',
                    fontSize: '11.5px',
                    fontWeight: '700',
                    color: '#22d3ee',
                    textDecoration: 'underline',
                    display: 'block'
                },
                onClick: () => {
                    showAllFilledInProfile = !showAllFilledInProfile;
                    applyMissingOnlyVisibility(rec);
                }
            }, showAllFilledInProfile ? 'Thu gọn (chỉ hiện mục chưa điền)' : 'Xem / sửa tất cả thông tin đã điền');
            replaceChildren(filledSummaryBox,
                h('div', { style: { fontWeight: '700', color: '#67e8f9', marginBottom: '2px' } }, 'Thông tin đã có từ trước (tự động giữ nguyên):'),
                h('div', {}, parts.join(' · ')),
                toggleBtn
            );
            filledSummaryBox.style.display = 'block';
        } else {
            filledSummaryBox.style.display = 'none';
        }
    }

    function applyCustomerRecordToForm(rec, { forceCustomerType = null, preserveTypedPhone = false } = {}) {
        if (!rec) return;
        setControlValue(info.inputs.customerName, rec.customer_name);
        if (!preserveTypedPhone || !String(info.inputs.phone.value || '').trim()) {
            setControlValue(info.inputs.phone, rec.phone);
        }
        setControlValue(info.inputs.address, rec.address);
        setControlValue(info.inputs.customerType, forceCustomerType || rec.customer_type || 'NEW');
        setControlValue(info.inputs.consultant, rec.consultant);
        setControlValue(info.inputs.service, rec.service);
        if (approvalForm) {
            salesSplit.setValues({ customer_type: rec.customer_type });
            for (const input of [money.inputs.bill, money.inputs.paid]) {
                if (!input) continue;
                input.value = '';
                input.dispatchEvent(new Event('input'));
            }
        }
        setControlValue(info.inputs.gift, rec.gift);
        if (salesSplit.inputs?.funnel) setControlValue(salesSplit.inputs.funnel, rec.funnel);
        if (salesSplit.inputs?.doctorName) setControlValue(salesSplit.inputs.doctorName, rec.doctor_name);
        if (salesSplit.inputs?.salesNote) setControlValue(salesSplit.inputs.salesNote, rec.sales_note);
        if (profileInputs) {
            setControlValue(profileInputs.doctorName, rec.doctor_name);
            setControlValue(profileInputs.nurseKtv, rec.nurse_ktv);
            setControlValue(profileInputs.warranty, rec.warranty);
            setControlValue(profileInputs.commitment, rec.commitment);
            setControlValue(profileInputs.salesNote, rec.sales_note);
        }
        salesSplit.syncTourFromCustomerType(info.inputs.customerType.value);
    }

    function renderLookupMatchList(container, matches = [], { emptyText = '', preserveTypedPhone = false } = {}) {
        replaceChildren(container);
        if (!matches || matches.length === 0) {
            if (emptyText) {
                container.style.display = 'block';
                container.appendChild(h('div', { class: 'field-hint', style: { padding: '4px 2px' } }, emptyText));
            } else {
                container.style.display = 'none';
            }
            return;
        }
        container.style.display = 'flex';
        for (const rec of matches) {
            const queueRec = receptionQueue.find(r => r.id === rec.id) || null;
            const dateBadge = rec.is_today ? 'Hôm nay' : (rec.record_date_vn ? rec.record_date_vn.split('-').reverse().join('/') : 'Quá khứ');
            const detail = [
                rec.phone || '',
                rec.service ? `DV: ${rec.service}` : '',
                rec.consultant ? `TV: ${rec.consultant}` : '',
                `${dateBadge}${rec.visit_count > 1 ? ` · ${rec.visit_count} lần` : ''}`
            ].filter(Boolean).join(' · ');

            const pickItemBtn = h('button', {
                type: 'button',
                style: {
                    width: '100%',
                    textAlign: 'left',
                    padding: '8px 10px',
                    borderRadius: '10px',
                    border: '1px solid rgba(56, 189, 248, 0.35)',
                    background: 'rgba(15, 23, 42, 0.65)',
                    color: '#f8fafc',
                    cursor: 'pointer'
                },
                onClick: () => {
                    if (queueRec && rqSelect) {
                        rqSelect.value = queueRec.id;
                        rqSelect.dispatchEvent(new Event('change'));
                    } else {
                        selectedReceptionId = null;
                        editingRecordId = null;
                        if (rqSelect) rqSelect.value = '';
                        if (!isProfileGroup) submitButton.textContent = handoverReview ? 'Bàn giao khách mới' : 'GỬI BÁO CÁO XÉT DUYỆT';
                        applyCustomerRecordToForm(rec, {
                            forceCustomerType: rec.is_today ? (rec.customer_type || 'NEW') : 'OLD',
                            preserveTypedPhone
                        });
                        applyMissingOnlyVisibility(null);
                    }
                    container.style.display = 'none';
                }
            },
                h('div', { style: { fontSize: '13px', fontWeight: '700', color: '#38bdf8' } },
                    `🔁 ${rec.customer_name || 'Khách hàng'}`,
                    rec.is_today ? '' : ' (Khách cũ quá khứ)'
                ),
                h('div', { style: { fontSize: '11.5px', color: '#cbd5e1', marginTop: '2px' } }, detail)
            );
            container.appendChild(pickItemBtn);
        }
    }

    if (!isReceptionGroup) {
        if (receptionQueue.length > 0) {
            rqSelect = h('select', { class: 'form-control' },
                h('option', { value: '' }, handoverReview ? 'Nhập khách mới ngoài danh sách' : `— Chọn khách Lễ tân vừa tiếp nhận (${receptionQueue.length} khách) —`),
                ...receptionQueue.map(rec => h('option', { value: rec.id },
                    `${rec.customer_name} · ${rec.phone || 'Chưa có SĐT'}${rec.consultant ? ` (TV: ${rec.consultant})` : ''}`
                ))
            );
            rqSelect.addEventListener('change', () => {
                selectedReceptionId = rqSelect.value || null;
                const rec = receptionQueue.find(r => r.id === selectedReceptionId);
                if (!rec) {
                    if (handoverReview || approvalForm) applyCustomerRecordToForm({ customer_type: 'NEW' });
                    if (!isProfileGroup) submitButton.textContent = handoverReview ? 'Bàn giao khách mới' : 'GỬI BÁO CÁO XÉT DUYỆT';
                    applyMissingOnlyVisibility(null);
                    return;
                }
                editingRecordId = null;
                if (!isProfileGroup) submitButton.textContent = 'BÀN GIAO & ĐỒNG BỘ TẤT CẢ NHÓM';
                applyCustomerRecordToForm(rec);
                applyMissingOnlyVisibility(rec);
            });
        }

        const searchInput = textInput({
            placeholder: 'Gõ SĐT (từ 3 số) hoặc tên KH để lấy thông tin cũ...',
            inputMode: 'search'
        });
        const searchResultsBox = h('div', {
            style: { display: 'none', flexDirection: 'column', gap: '6px', marginTop: '8px' }
        });
        let searchTimer = null;
        searchInput.addEventListener('input', () => {
            clearTimeout(searchTimer);
            const q = searchInput.value.trim();
            searchResultsBox.style.display = 'none';
            const digits = q.replace(/\D/g, '');
            if (digits.length < 3 && q.length < 2) {
                searchResultsBox.style.display = 'none';
                replaceChildren(searchResultsBox);
                return;
            }
            searchTimer = setTimeout(async () => {
                try {
                    const res = await fetch(`/api/customer/lookup-phone?chat_id=${encodeURIComponent(chatId)}&q=${encodeURIComponent(q)}`);
                    const data = await res.json();
                    if (searchInput.value.trim() !== q || !data?.success) return;
                    renderLookupMatchList(searchResultsBox, data.matches || [], {
                        emptyText: 'Không tìm thấy khách hàng khớp SĐT/tên này trong lịch sử.'
                    });
                } catch { /* ignore */ }
            }, 300);
        });

        receptionPickCard = card(
            sectionTitle(isProfileGroup
                ? 'Khách hàng cần bổ sung hồ sơ & Tra cứu SĐT'
                : 'Khách trong ngày & Tra cứu SĐT quá khứ'),
            ...(rqSelect ? [
                field({
                    label: isProfileGroup
                        ? 'Khách Lễ tân vừa tiếp nhận — chọn để tự động điền sẵn'
                        : 'Khách Lễ tân vừa tiếp nhận hôm nay (chọn nhanh)',
                    input: rqSelect
                })
            ] : []),
            field({
                label: '🔍 Tìm thêm theo Số ĐT / Tên khách (tự động cập nhật thông tin quá khứ)',
                input: searchInput
            }),
            searchResultsBox,
            filledSummaryBox
        );
    }

    // Tra cứu tự động khi gõ trực tiếp vào ô Số ĐT * ở mục Thông tin khách hàng
    if (!isReceptionGroup && !reviewing && info.inputs?.phone) {
        const phoneWrap = info.inputs.phone.closest?.('.form-group') || info.inputs.phone.parentElement;
        const phoneSuggestBox = h('div', {
            style: { display: 'none', flexDirection: 'column', gap: '6px', marginTop: '6px' }
        });
        if (phoneWrap) phoneWrap.appendChild(phoneSuggestBox);

        let phoneLookupTimer = null;
        info.inputs.phone.addEventListener('input', () => {
            clearTimeout(phoneLookupTimer);
            phoneSuggestBox.style.display = 'none';
            const digits = String(info.inputs.phone.value || '').replace(/\D/g, '');
            if (digits.length < 4) {
                phoneSuggestBox.style.display = 'none';
                replaceChildren(phoneSuggestBox);
                return;
            }
            phoneLookupTimer = setTimeout(async () => {
                try {
                    const res = await fetch(`/api/customer/lookup-phone?chat_id=${encodeURIComponent(chatId)}&phone=${encodeURIComponent(digits)}`);
                    const data = await res.json();
                    if (String(info.inputs.phone.value).replace(/\D/g, '') !== digits) return;
                    if (!data?.success || !Array.isArray(data.matches) || data.matches.length === 0) {
                        phoneSuggestBox.style.display = 'none';
                        return;
                    }
                    renderLookupMatchList(phoneSuggestBox, data.matches.slice(0, 4), {
                        preserveTypedPhone: digits.length >= 9
                    });
                } catch { /* ignore */ }
            }, 350);
        });
    }

    // Khi chọn Dịch vụ / Sản phẩm có cấu hình đơn giá, tự động điền vào Tổng bill
    const serviceEl = info.inputs.service.querySelector ? info.inputs.service.querySelector('select') : info.inputs.service;
    if (serviceEl) {
        serviceEl.addEventListener('change', () => {
            const chosen = info.inputs.service.value;
            const price = Number(servicePriceMap[chosen]) || 0;
            if (price > 0 && money.inputs?.bill) {
                money.inputs.bill.value = price.toLocaleString('vi-VN');
                money.inputs.bill.dispatchEvent(new Event('input'));
            }
        });
    }

    info.inputs.customerType.addEventListener('change', () => {
        salesSplit.syncTourFromCustomerType(info.inputs.customerType.value);
    });

    const submitButton = h('button', {
        class: 'btn btn-primary', type: 'submit'
    }, handoverReview ? 'Bàn giao khách mới' : 'GỬI BÁO CÁO XÉT DUYỆT');

    // Phiếu xét duyệt chỉ lấy khách được chọn, không đoán theo thứ tự tiếp nhận.
    const launchPayload = globalThis.Telegram?.WebApp?.initDataUnsafe?.start_param || new URLSearchParams(location.search).get('payload') || '';
    const linkedId = handoverReview && !mode && !reviewing ? launchPayload.split('_')[4] : null;
    if (linkedId && !receptionQueue.some(r => r.id === linkedId)) {
        alert.show('Phiếu này đã xử lý hoặc không còn trong danh sách. Hãy kiểm tra trong Sửa / Xóa bàn giao.');
        submitButton.disabled = true;
    } else if (!approvalForm && !isReceptionGroup && !isEditEntry && !isDeleteEntry && rqSelect && receptionQueue.length > 0) {
        rqSelect.value = linkedId || receptionQueue[0].id;
        rqSelect.dispatchEvent(new Event('change'));
    }

    const editSearchInput = textInput({
        placeholder: reviewing ? 'Tìm phiếu bàn giao theo tên hoặc SĐT' : isDeleteEntry
            ? 'Gõ tên khách hoặc SĐT để tìm phiếu xét duyệt cần xóa...'
            : 'Gõ tên khách hoặc SĐT để tìm phiếu xét duyệt của bạn...',
        inputMode: 'search'
    });
    const editSelect = h('select', { class: 'form-control' });
    const populateEditSelect = (list = [], keepSelectedId = '') => {
        replaceChildren(
            editSelect,
            h('option', { value: '' }, reviewing
                ? (list.length ? 'Chọn phiếu bàn giao' : 'Không tìm thấy phiếu bàn giao')
                : (isEditEntry || isDeleteEntry)
                ? (list.length > 0
                    ? `— Chọn phiếu xét duyệt (${list.length}) —`
                    : '— Không tìm thấy phiếu xét duyệt phù hợp —')
                : '➕ Tạo báo cáo xét duyệt mới'),
            ...list.map(rec => h('option', { value: rec.id, disabled: reviewing && rec.pending },
                reviewing && rec.pending ? '[Chờ duyệt] ' : '',
                `${String(rec.record_date || '').slice(0, 10)} · ${rec.customer_name} (${rec.phone || 'Chưa có SĐT'}) · ${rec.service || '—'} · ${(Number(rec.paid_amount) || 0).toLocaleString('vi-VN')}đ · #${rec.id.slice(0, 8)}`
            ))
        );
        if (keepSelectedId && list.some(r => r.id === keepSelectedId)) {
            editSelect.value = keepSelectedId;
        }
    };
    populateEditSelect(recentRecords);

    let editSearchTimer = null;
    editSearchInput.addEventListener('input', () => {
        clearTimeout(editSearchTimer);
        const q = editSearchInput.value.trim();
        editSelect.value = '';
        editSelect.dispatchEvent(new Event('change'));
        recentRecords = [];
        populateEditSelect([]);
        editSearchTimer = setTimeout(async () => {
            try {
                const data = reviewing ? await handoverRequest('list', { q }) : await (await fetch(buildRecentUrl(q))).json();
                if (editSearchInput.value.trim() !== q) return;
                if (!data?.success || !Array.isArray(data.records)) return;
                recentRecords = data.records;
                populateEditSelect(recentRecords);
            } catch (error) { if (reviewing) alert.show(error.message); }
        }, 280);
    });

    // Khối Xóa xét duyệt (Admin xóa thẳng; Nhân viên gửi yêu cầu chờ Admin phê duyệt)
    const deleteReasonInput = textInput({ placeholder: 'Lý do xóa (VD: Nhập trùng / sai số liệu)...' });
    const confirmDeleteBtn = h('button', {
        type: 'button',
        class: 'btn',
        style: {
            background: '#dc2626',
            color: '#fff',
            padding: '10px 14px',
            fontSize: '13px',
            fontWeight: '700',
            borderRadius: '10px',
            border: 'none',
            flex: '1'
        }
    }, canDeleteRecords ? 'Xác nhận xóa' : 'Gửi yêu cầu xóa (Chờ Admin duyệt)');
    const cancelDeleteBtn = h('button', {
        type: 'button',
        class: 'btn btn-outline',
        style: { padding: '10px 14px', fontSize: '13px', flex: '0.7' }
    }, 'Hủy');
    const deleteSummary = h('strong', { style: { display: 'block', marginBottom: '10px' } });
    let deleteTarget = null;
    const deleteConfirmBox = h('div', {
        style: {
            display: 'none',
            marginTop: '10px',
            padding: '10px',
            borderRadius: '10px',
            background: 'rgba(220, 38, 38, 0.12)',
            border: '1px solid rgba(248, 113, 113, 0.45)'
        }
    },
        h('div', { style: { fontSize: '12px', fontWeight: '700', color: '#fca5a5', marginBottom: '6px' } },
            reviewing ? 'Gửi yêu cầu xóa bàn giao cho quản trị viên hoặc chủ nhóm duyệt?' : canDeleteRecords
                ? 'Xác nhận xóa phiếu xét duyệt này? (Gỡ khỏi báo cáo & Google Sheet, có lưu lịch sử)'
                : 'Gửi yêu cầu xóa phiếu xét duyệt này? (Cần Admin phê duyệt trên nhóm Telegram mới xóa)'),
        deleteSummary,
        deleteReasonInput,
        h('div', { style: { display: 'flex', gap: '8px', marginTop: '8px' } }, confirmDeleteBtn, cancelDeleteBtn)
    );
    const openDeleteBtn = h('button', {
        type: 'button',
        class: 'btn btn-outline',
        style: {
            display: 'none',
            flex: '0.85',
            borderColor: 'rgba(248, 113, 113, 0.65)',
            color: '#fca5a5',
            fontWeight: '700'
        },
        onClick: () => {
            deleteConfirmBox.style.display = deleteConfirmBox.style.display === 'block' ? 'none' : 'block';
        }
    }, reviewing ? 'Yêu cầu xóa' : 'Xóa xét duyệt');
    cancelDeleteBtn.addEventListener('click', () => {
        deleteConfirmBox.style.display = 'none';
    });
    confirmDeleteBtn.addEventListener('click', async () => {
        const target = deleteTarget;
        if (!target || target.id !== editingRecordId || target.id !== editSelect.value ||
            !recentRecords.includes(target) || selectedReceptionId ||
            info.inputs.customerName.value.trim() !== String(target.customer_name || '').trim() ||
            info.inputs.phone.value.trim() !== String(target.phone || '').trim()) {
            alert.show('Thông tin khách đã thay đổi. Chọn lại đúng phiếu trước khi xóa.');
            return;
        }
        alert.hide();
        confirmDeleteBtn.disabled = true;
        submitButton.disabled = true;
        overlay.show();
        try {
            if (reviewing) {
                const data = await handoverRequest('delete', { reason: deleteReasonInput.value.trim() });
                replaceChildren(mount, successScreen({ title: 'Đã gửi yêu cầu xóa', description: data.message, onClose: closeApp }));
                return;
            }
            const { chatId: cid, ts, sig, action: authAction } = getAuthParams();
            const initData = getInitData();
            const headers = { 'Content-Type': 'application/json' };
            if (initData) headers['x-telegram-init-data'] = initData;
            const res = await fetch(`/api/customer/delete-record/${encodeURIComponent(target.id)}`, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    chat_id: cid,
                    ts,
                    sig,
                    action: authAction || (isDeleteEntry ? 'customerdelete' : (isEditEntry ? 'customeredit' : 'customer')),
                    telegram_name: currentTgName || 'Quản trị viên',
                    revision: target.revision,
                    reason: deleteReasonInput.value.trim()
                })
            });
            const data = await res.json();
            overlay.hide();
            if (!res.ok || !data?.success) throw new Error(data?.message || 'Không thể xóa phiếu xét duyệt');
            replaceChildren(mount, successScreen({
                description: data.message || 'Đã xóa phiếu xét duyệt thành công!',
                onClose: () => closeApp()
            }));
        } catch (err) {
            overlay.hide();
            confirmDeleteBtn.disabled = false;
            submitButton.disabled = false;
            alert.show(err.message);
        }
    });

    const syncDeleteBtnVisibility = () => {
        deleteTarget = recentRecords.find(r => r.id === editingRecordId && r.id === editSelect.value) || null;
        const r = deleteTarget;
        deleteSummary.textContent = r ? `#${r.id.slice(0, 8)} · ${String(r.record_date || '').slice(0, 10)} · ${r.customer_name} · ${r.phone || 'Chưa có SĐT'} · ${r.service || '—'} · Bill ${Number(r.bill_amount || 0).toLocaleString('vi-VN')}đ · Đã thu ${Number(r.paid_amount || 0).toLocaleString('vi-VN')}đ` : '';
        deleteReasonInput.value = '';
        if (isDeleteEntry) {
            openDeleteBtn.style.display = 'none';
            deleteConfirmBox.style.display = editingRecordId ? 'block' : 'none';
            return;
        }
        deleteConfirmBox.style.display = 'none';
        openDeleteBtn.style.display = editingRecordId ? 'block' : 'none';
    };

    editSelect.addEventListener('change', () => {
        editingRecordId = editSelect.value || null;
        if (editingRecordId) {
            selectedReceptionId = null;
            if (rqSelect) rqSelect.value = '';
        }
        syncDeleteBtnVisibility();
        if (reviewing || isEditEntry || isDeleteEntry) submitButton.disabled = !editingRecordId;
        submitButton.textContent = reviewing ? 'Lưu & đăng bàn giao' : editingRecordId
            ? 'Cập nhật xét duyệt'
            : 'GỬI BÁO CÁO XÉT DUYỆT';
        submitButton.style.flex = editingRecordId ? '1.15' : '1';
        const rec = recentRecords.find(r => r.id === editingRecordId);
        if (reviewing) {
            for (const node of [info.node, money.node, salesSplit.node, customCardNode]) {
                if (node) node.hidden = !rec;
            }
        }
        if (!rec) return;
        if (reviewing) {
            setControlValue(info.inputs.address, rec.address || '');
            for (const item of customInputs.values()) item.input.value = rec.custom_fields?.[item.label] || '';
        }
        setControlValue(info.inputs.consultant, rec.consultant || '');
        setControlValue(info.inputs.customerType, rec.customer_type || 'NEW');
        setControlValue(info.inputs.customerName, rec.customer_name || '');
        setControlValue(info.inputs.phone, rec.phone || '');
        setControlValue(info.inputs.service, rec.service || '');
        setControlValue(info.inputs.gift, rec.gift || '');
        if (money.inputs?.bill) {
            money.inputs.bill.value = Number(rec.bill_amount) > 0 ? formatMoney(rec.bill_amount) : '0';
        }
        if (money.inputs?.paid) {
            money.inputs.paid.value = Number(rec.paid_amount) > 0 ? formatMoney(rec.paid_amount) : '0';
            money.inputs.paid.dispatchEvent(new Event('input'));
        }
        if (money.inputs?.warranty) setControlValue(money.inputs.warranty, rec.warranty || '');
        if (money.inputs?.operator) setControlValue(money.inputs.operator, rec.nurse_ktv || rec.operator || '');
        if (typeof salesSplit.setValues === 'function') {
            salesSplit.setValues(rec);
        }
    });
    if (reviewing || isEditEntry || isDeleteEntry) {
        editSelect.value = '';
        editSelect.dispatchEvent(new Event('change'));
    }
    const editModeCard = (isEditEntry || isDeleteEntry)
        ? card(
            sectionTitle(reviewing ? 'Sửa / Xóa bàn giao' : isDeleteEntry
                ? (canDeleteRecords ? 'Xóa xét duyệt (Admin)' : 'Yêu cầu xóa xét duyệt (Chờ Admin phê duyệt)')
                : 'Sửa xét duyệt (chọn khách hoặc tìm theo SĐT)'),
            field({
                label: 'Tìm theo tên khách hoặc số điện thoại',
                input: editSearchInput
            }),
            field({
                label: reviewing ? 'Sửa sẽ tự duyệt và đăng lên nhóm. Xóa cần quản trị viên hoặc chủ nhóm duyệt.' : isDeleteEntry
                    ? (canDeleteRecords
                        ? 'Chọn phiếu xét duyệt cần xóa — hệ thống gỡ khỏi báo cáo, xóa dòng Google Sheet & lưu lịch sử'
                        : 'Chọn phiếu xét duyệt của bạn cần xóa — yêu cầu sẽ gửi lên nhóm chờ Admin phê duyệt')
                    : (salesAutoApprove
                        ? 'Chọn phiếu xét duyệt của bạn để chỉnh sửa — hệ thống tự động phê duyệt & lưu lịch sử đã sửa'
                        : 'Chọn tạo mới hoặc sửa báo cáo đã nộp (chờ QTV/Kế toán duyệt)'),
                input: editSelect
            })
        )
        : null;

    let receptionForwardToGroups = true;

    async function submit(event) {
        if ((isEditEntry || isDeleteEntry) && !editingRecordId) {
            event.preventDefault();
            return;
        }
        event.preventDefault();
        if (submitButton.disabled) return;
        if (reviewing && !editingRecordId) return;
        alert.hide();

        if (activeMode === 'reception') {
            const payload = reception.read();
            if (!payload.customer_name) {
                alert.show('⚠️ Vui lòng nhập Họ và tên khách hàng!');
                return;
            }
            const phoneDigits = String(payload.phone || '').replace(/\D/g, '');
            if (phoneDigits.length < 4 || phoneDigits.length > 11) {
                alert.show('⚠️ Vui lòng nhập Số điện thoại khách hàng (4–11 chữ số, ví dụ 5 số cuối hoặc SĐT đầy đủ)!');
                return;
            }
            payload.phone = phoneDigits;
            submitButton.disabled = true;
            if (saveOnlyButton) saveOnlyButton.disabled = true;
            overlay.show();
            try {
                const res = await fetch('/api/customer/reception-intake', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'x-telegram-init-data': getInitData() },
                    body: JSON.stringify({
                        ...payload,
                        chat_id: chatId,
                        forward_to_groups: receptionForwardToGroups,
                        submitted_by_id: currentTgId || null,
                        submitted_by_name: currentTgName || null
                    })
                });
                const data = await res.json();
                overlay.hide();
                if (!res.ok || !data?.success) throw new Error(data?.message || 'Lỗi lưu tiếp nhận Lễ tân');
                const tourSummary = data?.tour_recorded && Array.isArray(data?.tour_ktv_names) && data.tour_ktv_names.length > 0
                    ? ` Đã tính ${data.tour_credit} công tour cho KTV: ${data.tour_ktv_names.join(', ')}.`
                    : '';
                const desc = (receptionForwardToGroups && data?.forwarded_group_name
                    ? `Đã ghi nhận hồ sơ "${payload.customer_name}" — đã chuyển sang nhóm ${data.forwarded_group_name}.`
                    : `Đã ghi nhận hồ sơ "${payload.customer_name}" vào hệ thống.`) + tourSummary;
                replaceChildren(mount, successScreen({
                    description: desc,
                    onClose: () => closeApp()
                }));
            } catch (err) {
                overlay.hide();
                submitButton.disabled = false;
                if (saveOnlyButton) saveOnlyButton.disabled = false;
                alert.show(err.message);
            }
            return;
        }

        const customFieldsPayload = {};
        for (const [k, item] of customInputs.entries()) {
            const val = item.input.value.trim();
            if (val) customFieldsPayload[item.label] = val;
        }
        if (approvalForm && selectedReceptionId) {
            const selected = receptionQueue.find(r => r.id === selectedReceptionId);
            const identity = v => String(v || '').trim().replace(/\s+/g, ' ').toLowerCase();
            if (!selected || rqSelect?.value !== selectedReceptionId ||
                (selected.customer_name && identity(info.inputs.customerName.value) !== identity(selected.customer_name)) ||
                (selected.phone && String(selected.phone).replace(/\D/g, '') !== info.inputs.phone.value.replace(/\D/g, ''))) {
                alert.show('Tên hoặc số điện thoại khác phiếu lễ tân. Chọn lại đúng khách hoặc bỏ chọn để nhập mới.');
                return;
            }
        }
        if (approvalForm && salesSplit.missingAllocation()) {
            alert.show('Chọn người hưởng doanh số. Nếu chỉ có một người, chọn tên rồi bấm 100%.');
            salesSplit.node.scrollIntoView?.({ block: 'center' });
            return;
        }
        if (!isProfileGroup && !salesSplit.validate()) {
            alert.show('Mỗi dòng chia cần có nhân sự, dịch vụ và số tiền lớn hơn 0. Xóa dòng không dùng.');
            salesSplit.node.scrollIntoView?.({ block: 'center' });
            return;
        }
        const fields = isProfileGroup
            ? {
                ...info.read(),
                doctor_name: profileInputs?.doctorName.value.trim() || '',
                nurse_ktv: profileInputs?.nurseKtv.value.trim() || '',
                operator: profileInputs?.nurseKtv.value.trim() || '',
                warranty: profileInputs?.warranty.value.trim() || '',
                commitment: profileInputs?.commitment.value.trim() || '',
                sales_note: profileInputs?.salesNote.value.trim() || '',
                bill_amount: 0,
                paid_amount: 0,
                debt_amount: 0
            }
            : {
                ...info.read(),
                ...money.read(),
                ...salesSplit.read(),
                ...(Object.keys(customFieldsPayload).length > 0 ? { custom_fields: JSON.stringify(customFieldsPayload) } : {})
            };
        const verdict = checkRecord({
            phone: fields.phone,
            mediaMode: media.getMode(),
            fileCount: media.getFiles().length,
            allowEmptyMedia: Boolean(!requireCustomerMedia || editingRecordId)
        });
        if (!verdict.ok) {
            alert.show(verdict.message);
            if (media.getFiles().length === 0 && requireCustomerMedia) {
                media.node.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
            }
            return;
        }

        // Kiểm tra các trường được tích "Bắt buộc" trên Web Admin (nhóm Hồ sơ KH không kiểm tra trường tiền)
        const moneyKeys = new Set(['bill_amount', 'paid_amount', 'debt_amount']);
        for (const def of (formConfig?.fields || [])) {
            if (!def.required || def.visible === false) continue;
            if (isProfileGroup && moneyKeys.has(def.key)) continue;
            const key = def.key;
            if (key.startsWith('custom_')) {
                const entry = customInputs.get(key);
                if (entry && !entry.input.value.trim()) {
                    alert.show(`⚠️ Vui lòng nhập "${def.label}"!`);
                    return;
                }
            } else if (key in fields) {
                const val = fields[key];
                if (val === '' || val === null || val === undefined) {
                    alert.show(`⚠️ Vui lòng nhập "${def.label}"!`);
                    return;
                }
            }
        }

        const submittingReceptionId = selectedReceptionId;
        const submittingEditId = editingRecordId;
        submitButton.disabled = true;
        overlay.show();
        try {
            if (editingRecordId) {
                if (reviewing) {
                    const data = await handoverRequest('edit', fields);
                    replaceChildren(mount, successScreen({ title: 'Đã cập nhật bàn giao', description: data.message, onClose: closeApp }));
                    return;
                }
                const { chatId: cid, ts, sig, action: authAction } = getAuthParams();
                const initData = getInitData();
                const editFiles = [];
                for (const file of media.getFiles()) {
                    overlay.show(`Đang chuẩn bị ảnh bổ sung ${editFiles.length + 1}/${media.getFiles().length}…`);
                    editFiles.push(await prepareCustomerFile(file));
                }
                overlay.show();
                const editPayload = {
                    ...fields,
                    chat_id: cid,
                    ts,
                    sig,
                    action: authAction || (isDeleteEntry ? 'customerdelete' : (isEditEntry ? 'customeredit' : 'customer')),
                    telegram_name: globalThis.Telegram?.WebApp?.initDataUnsafe?.user?.first_name || ''
                };
                let res;
                if (editFiles.length > 0) {
                    const fd = new FormData();
                    for (const [k, v] of Object.entries(editPayload)) {
                        if (v !== undefined && v !== null) fd.append(k, String(v));
                    }
                    for (const f of editFiles) fd.append('media_files', f);
                    const headers = {};
                    if (initData) headers['x-telegram-init-data'] = initData;
                    res = await fetch(`/api/customer/request-edit/${encodeURIComponent(submittingEditId)}`, {
                        method: 'POST',
                        headers,
                        body: fd
                    });
                } else {
                    const headers = { 'Content-Type': 'application/json' };
                    if (initData) headers['x-telegram-init-data'] = initData;
                    res = await fetch(`/api/customer/request-edit/${encodeURIComponent(submittingEditId)}`, {
                        method: 'POST',
                        headers,
                        body: JSON.stringify(editPayload)
                    });
                }
                const data = await res.json();
                overlay.hide();
                if (!res.ok || !data?.success) throw new Error(data?.message || 'Lỗi gửi yêu cầu sửa');
                replaceChildren(mount, successScreen({
                    description: data?.auto_approved
                        ? 'Đã tự động phê duyệt sửa xét duyệt, lưu lịch sử thay đổi và cập nhật Google Sheet!'
                        : 'Đã gửi yêu cầu sửa xét duyệt vào nhóm! Khi Quản trị viên hoặc Kế toán bấm duyệt, hệ thống & Google Sheet sẽ tự động cập nhật.',
                    onClose: () => closeApp()
                }));
                return;
            }
            const files = [];
            for (const file of media.getFiles()) {
                overlay.show(`Đang chuẩn bị tệp ${files.length + 1}/${media.getFiles().length}…`);
                files.push(await prepareCustomerFile(file));
            }
            overlay.show();
            if (submittingReceptionId) {
                const fd = new FormData();
                fd.append('chat_id', chatId);
                if (handoverReview) {
                    const { ts, sig } = getAuthParams();
                    fd.append('ts', ts);
                    fd.append('sig', sig);
                    fd.append('action', action);
                }
                for (const [k, v] of Object.entries(fields)) {
                    if (v !== undefined && v !== null) fd.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
                }
                for (const file of files) {
                    fd.append('media_files', file);
                }
                const data = await sendCustomerForm(
                    `/api/customer/complete-handover/${encodeURIComponent(submittingReceptionId)}`,
                    fd,
                    percent => overlay.set(percent),
                    getInitData()
                );
                overlay.hide();
                const sentNames = Array.isArray(data?.fanOut?.sentGroupNames) ? data.fanOut.sentGroupNames : [];
                const handoverDesc = sentNames.length > 0
                    ? `Đã ghi nhận hồ sơ. Hệ thống đang xử lý gửi đến các nhóm: ${sentNames.join(', ')}.`
                    : 'Đã ghi nhận hồ sơ vào hệ thống.';
                replaceChildren(mount, successScreen({
                    description: handoverDesc,
                    onClose: () => closeApp()
                }));
                return;
            }
            const result = await saveCustomerRecord({
                fields,
                files,
                mediaMode: media.getMode(),
                onProgress: percent => overlay.set(percent)
            });
            overlay.hide();
            showSuccess(result.media_mode);
        } catch (error) {
            overlay.hide();
            submitButton.disabled = false;
            alert.show(error.message);
        }
    }

    function showSuccess(mediaMode) {
        // Chế độ reply còn việc phải làm tiếp trong nhóm, nên câu kết khác nhau.
        const description = mediaMode === MEDIA_MODES.TELEGRAM_REPLY
            ? 'Đã tạo hồ sơ. Hãy đóng Mini App, quay lại nhóm và reply ảnh/video vào tin nhắn Bot vừa gửi.'
            : 'Thông tin khách hàng đã được ghi nhận và đang được đồng bộ lên Google Sheets và Google Drive.';
        replaceChildren(mount, successScreen({ description, onClose: () => closeApp() }));
    }

    const headerTitle = handoverReview ? 'BÀN GIAO KHÁCH NỘI KHOA' : isReceptionGroup
        ? (formConfig?.form_name || 'TIẾP NHẬN THÔNG TIN KHÁCH HÀNG')
        : (isProfileGroup ? 'HỒ SƠ KHÁCH HÀNG' : (formConfig?.form_name || 'FORM BÁO CÁO XÉT DUYỆT'));
    document.title = headerTitle;
    const headerSub = handoverReview ? 'Ngày ' + todayLabel() : isReceptionGroup
        ? `Ngày ${todayLabel()} · Nhập Form hoặc chụp phiếu giấy để đồng bộ dữ liệu tổng`
        : (isProfileGroup
            ? `Ngày ${todayLabel()} · Thông tin KH · Ảnh/Video · Bác sĩ · Bảo hành`
            : `Ngày ${todayLabel()} · Báo cáo tiền & Xét duyệt doanh số`);

    const handoverWrap = h('div', { style: { display: isReceptionGroup ? 'none' : '' } },
        ...((isEditEntry || isDeleteEntry) && !isProfileGroup && editModeCard ? [editModeCard] : []),
        ...(!isDeleteEntry && !reviewing && showMediaAtTop ? [media.node, ocrBar] : []),
        ...(receptionPickCard && !isEditEntry && !isDeleteEntry ? [receptionPickCard] : []),
        ...(!handoverReview && !isEditEntry && !isDeleteEntry && !isProfileGroup && editModeCard ? [editModeCard] : []),
        ...(!isDeleteEntry ? [
            info.node,
            ...(isProfileGroup
                ? [profileMedicalCard]
                : [money.node, salesSplit.node, ...(customCardNode ? [customCardNode] : [])]),
            ...(!showMediaAtTop ? [media.node] : [])
        ] : [])
    );
    if (isDeleteEntry) {
        submitButton.style.display = 'none';
    }
    const bongButton = isProfileGroup
        ? h('button', {
            type: 'button',
            class: 'btn btn-outline',
            style: { flex: '0.65', borderColor: 'rgba(244, 63, 94, 0.5)', color: '#fda4af' },
            onClick: async () => {
                if (!selectedReceptionId) {
                    alert.show('Vui lòng chọn khách hàng trong danh sách Lễ tân trước khi đánh dấu Khách bong!');
                    return;
                }
                const reason = (profileInputs?.salesNote?.value || '').trim();
                bongButton.disabled = true;
                submitButton.disabled = true;
                overlay.show();
                try {
                    const res = await fetch(`/api/customer/mark-bong/${encodeURIComponent(selectedReceptionId)}`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            chat_id: chatId,
                            actor_name: info.inputs.consultant?.value?.trim() || 'Nhân viên',
                            reason
                        })
                    });
                    const data = await res.json();
                    overlay.hide();
                    if (!res.ok || !data?.success) throw new Error(data?.message || 'Không thể đánh dấu Khách bong');
                    replaceChildren(mount, successScreen({
                        description: `Đã ghi nhận Khách bong cho "${data.record?.customer_name || ''}".`,
                        onClose: () => closeApp()
                    }));
                } catch (err) {
                    overlay.hide();
                    bongButton.disabled = false;
                    submitButton.disabled = false;
                    alert.show(err.message);
                }
            }
        }, 'Khách bong')
        : null;
    if (isProfileGroup) {
        submitButton.textContent = 'LƯU HỒ SƠ KHÁCH HÀNG';
        submitButton.style.flex = '1.35';
    }
    const receptionWrap = h('div', { style: { display: isReceptionGroup ? '' : 'none' } }, reception.node);
    const saveOnlyButton = isReceptionGroup
        ? h('button', {
            type: 'button',
            class: 'btn btn-outline',
            style: { flex: '0.85' },
            onClick: () => {
                receptionForwardToGroups = false;
                formEl.requestSubmit();
            }
        }, 'Lưu thông tin')
        : null;
    if (isReceptionGroup) {
        submitButton.textContent = 'Lưu & Đẩy sang các nhóm';
        submitButton.style.flex = '1.35';
        submitButton.addEventListener('click', () => { receptionForwardToGroups = true; });
    }

    const btnHandoverMode = h('button', {
        type: 'button',
        class: 'btn btn-primary',
        style: { flex: '1', padding: '8px', fontSize: '12px' },
        onClick: () => setMode('handover')
    }, '📋 Tư vấn bàn giao & Xét duyệt');
    const btnReceptionMode = h('button', {
        type: 'button',
        class: 'btn-attach',
        style: { flex: '1', padding: '8px', fontSize: '12px', justifyContent: 'center' },
        onClick: () => setMode('reception')
    }, '🛎️ Lễ tân tiếp nhận (KH mới)');

    function setMode(mode) {
        activeMode = mode;
        alert.hide();
        handoverWrap.style.display = mode === 'handover' ? '' : 'none';
        receptionWrap.style.display = mode === 'reception' ? '' : 'none';
        btnHandoverMode.className = mode === 'handover' ? 'btn btn-primary' : 'btn-attach';
        btnReceptionMode.className = mode === 'reception' ? 'btn btn-primary' : 'btn-attach';
        submitButton.textContent = mode === 'reception'
            ? '🛎️ LƯU TIẾP NHẬN & CHUYỂN TƯ VẤN'
            : (selectedReceptionId ? 'BÀN GIAO & ĐỒNG BỘ TẤT CẢ NHÓM' : 'GỬI BÁO CÁO XÉT DUYỆT');
    }

    const modeSwitcher = h('div', { class: 'card', style: { display: 'flex', gap: '8px', padding: '8px' } },
        btnHandoverMode, btnReceptionMode
    );

    const submitRowNode = isReceptionGroup
        ? h('div', { class: 'submit-row', style: { display: 'flex', gap: '8px' } }, saveOnlyButton, submitButton)
        : (isProfileGroup
            ? h('div', { class: 'submit-row', style: { display: 'flex', gap: '8px' } }, bongButton, submitButton)
            : h('div', { class: 'submit-row', style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
                deleteConfirmBox,
                h('div', { style: { display: 'flex', gap: '8px', width: '100%' } }, openDeleteBtn, submitButton)
            ));

    const formEl = h('form', {
        onSubmit: submit,
        style: (isReceptionGroup && isScanEntry) ? { display: 'none' } : undefined
    },
        handoverWrap,
        receptionWrap,
        submitRowNode
    );

    const manualFallbackWrap = (isReceptionGroup && isScanEntry)
        ? h('div', { style: { textAlign: 'center', margin: '4px 0 8px' } },
            h('button', {
                type: 'button',
                style: {
                    background: 'none', border: 'none', color: '#38bdf8',
                    fontSize: '12px', textDecoration: 'underline', cursor: 'pointer'
                },
                onClick: () => revealScannedForm()
            }, 'Hoặc bỏ qua quét, mở form nhập tay')
        )
        : null;

    function revealScannedForm() {
        formEl.style.display = '';
        if (manualFallbackWrap) manualFallbackWrap.style.display = 'none';
        formEl.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    }

    const showOcrStandalone = (isReceptionGroup && isScanEntry) || (isScanEntry && !showMediaAtTop);

    replaceChildren(mount,
        h('div', { class: 'header' },
            h('div', { class: 'header__title' }, headerTitle),
            h('div', { class: 'header__date' }, headerSub)
        ),
        handoverReview ? h('div', { class: 'form-grid-2' },
            ...['new', 'edit'].map(tab => {
                const selected = reviewing === (tab === 'edit');
                return h('button', {
                    type: 'button', class: selected ? 'btn btn-primary' : 'btn-attach',
                    'aria-pressed': String(selected),
                    onClick: () => {
                        if (!selected) start(tab).catch(error => alert.show(error.message));
                    }
                }, tab === 'new' ? 'Bàn giao khách mới' : 'Sửa / Xóa bàn giao');
            })
        ) : null,
        ...(showOcrStandalone ? [ocrBar] : []),
        ...(manualFallbackWrap ? [manualFallbackWrap] : []),
        alert.node,
        formEl,
        overlay.node
    );
}

start().catch(err => {
    showError(`Lỗi mở hồ sơ khách hàng: ${err?.message || 'Vui lòng đóng và mở lại.'}`);
});
