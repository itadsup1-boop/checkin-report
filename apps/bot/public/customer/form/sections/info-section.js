/**
 * Phần 1 (Compact) — Thông tin khách hàng: xếp 2 cột gọn gàng,
 * ô Người báo cáo / Tư vấn tự động gợi ý danh sách thành viên trong nhóm.
 */

import { h } from '../../../shared-ui/core/dom.js';
import { CUSTOMER_TYPES } from '../domain/record-rules.js';
import { card, sectionTitle, field, textInput, selectInput, comboSelect, row } from '../ui/components.js';
import { formatMoney } from '../domain/record-rules.js';

function numInput(placeholder = '0') {
    const inp = textInput({ type: 'tel', placeholder, inputMode: 'numeric', pattern: '[0-9.,]*' });
    inp.addEventListener('input', () => { inp.value = formatMoney(inp.value); });
    return inp;
}

function buildFieldControl(def, options, placeholder) {
    if (def?.type === 'currency') return numInput('0');
    if (Array.isArray(options) && options.length > 0) return comboSelect({ options, placeholder });
    return textInput({ placeholder });
}

export function createInfoSection({ members = [], fieldOptions = {}, fieldDefs = {} } = {}) {
    const seen = new Set();
    const memberNames = [];
    for (const raw of [...(fieldOptions.consultant || []), ...members.map(m => m.name)]) {
        const clean = String(raw || '').trim();
        if (!clean || clean === '.' || seen.has(clean.toLowerCase())) continue;
        seen.add(clean.toLowerCase());
        memberNames.push(clean);
    }
    const consultantInput = memberNames.length > 0
        ? comboSelect({ options: memberNames, placeholder: 'Chọn hoặc nhập tên TV' })
        : textInput({ placeholder: 'Tên người báo cáo' });

    const phoneInput = textInput({ type: 'tel', placeholder: 'Số ĐT (5 số cuối hoặc 9–11 số)', inputMode: 'numeric', pattern: '[0-9*]*', maxLength: 15 });
    phoneInput.addEventListener('input', event => {
        const raw = phoneInput.value;
        if (raw.includes('*')) {
            if (event?.inputType && String(event.inputType).startsWith('insert') && event.data) {
                const insertedDigits = String(event.data).replace(/\D/g, '');
                if (insertedDigits && /^\*+\d+/.test(raw)) {
                    phoneInput.value = insertedDigits.slice(0, 11);
                    return;
                }
            }
            if (/^\*{3,}\d{0,11}$/.test(raw)) return;
        }
        phoneInput.value = raw.replace(/\D/g, '').slice(0, 11);
    });

    const inputs = {
        consultant: consultantInput,
        customerType: selectInput({ options: CUSTOMER_TYPES, value: 'NEW' }),
        customerName: textInput({ placeholder: 'VD: Lương Thị Lan' }),
        phone: phoneInput,
        address: textInput({ placeholder: 'Địa chỉ (tuỳ chọn)' }),
        service: buildFieldControl(fieldDefs.service, fieldOptions.service, 'Dịch vụ'),
        gift: buildFieldControl(fieldDefs.gift, fieldOptions.gift, 'Quà tặng')
    };

    const node = card(
        sectionTitle('1. Thông tin khách hàng'),
        row(
            field({ label: 'Tên khách hàng', required: true, input: inputs.customerName }),
            field({ label: 'Số ĐT', required: true, input: inputs.phone })
        ),
        row(
            field({ label: 'Dịch vụ', required: true, input: inputs.service }),
            field({ label: 'Loại khách', required: true, input: inputs.customerType })
        ),
        row(
            field({ label: 'Người báo cáo / TV', required: true, input: inputs.consultant }),
            field({ label: 'Tặng', input: inputs.gift })
        )
    );

    return {
        node,
        inputs,
        read: () => ({
            consultant: inputs.consultant.value.trim(),
            customer_type: inputs.customerType.value,
            customer_name: inputs.customerName.value.trim(),
            phone: inputs.phone.value.trim(),
            address: inputs.address.value.trim(),
            service: inputs.service.value.trim(),
            gift: inputs.gift.value.trim()
        })
    };
}
