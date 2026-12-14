/**
 * Phần Lễ tân tiếp nhận khách mới — khớp 100% mẫu phiếu giấy
 * "PHÒNG KHÁM PTTM MEDITECH — HỒ SƠ KHÁCH HÀNG" + nút quét ảnh phiếu bằng AI OCR.
 */

import { h } from '../../../shared-ui/core/dom.js';
import { CUSTOMER_TYPES } from '../domain/record-rules.js';
import { prepareCustomerFile } from '../data/customer-media.js';
import { sendCustomerForm } from '../data/customer-repo.js';
import { card, sectionTitle, field, textInput, selectInput, comboSelect, row } from '../ui/components.js';

const GENDER_OPTIONS = [
    { value: 'Nữ', label: 'Nữ' },
    { value: 'Nam', label: 'Nam' },
    { value: 'Khác', label: 'Khác' }
];
const SOURCE_OPTIONS = ['Facebook', 'Vãng lai', 'Giới thiệu', 'TikTok', 'Khác'];

export function createOcrScannerBar({ chatId = '', onSelect, onFill, onError }) {
    const statusText = h('div', {
        class: 'file-count',
        style: { width: '100%', fontSize: '12.5px', lineHeight: '1.4' }
    }, 'Chụp ảnh trực tiếp hoặc tải ảnh phiếu giấy từ máy để AI tự động điền form.');

    // Tách riêng input Chụp ảnh (mobile mở camera) & Tải ảnh từ thư viện/máy tính
    const cameraInput = h('input', { type: 'file', accept: 'image/*', capture: 'environment', style: { display: 'none' } });
    const galleryInput = h('input', { type: 'file', accept: 'image/*', style: { display: 'none' } });

    const btnCamera = h('button', {
        type: 'button',
        class: 'btn-attach',
        style: { flex: '1', justifyContent: 'center' }
    }, '📷 Chụp ảnh phiếu');

    const btnUpload = h('button', {
        type: 'button',
        class: 'btn-attach',
        style: { flex: '1', justifyContent: 'center' },
        onClick: () => galleryInput.click()
    }, '🖼️ Tải ảnh lên');

    const previewImg = h('img', {
        alt: 'Ảnh phiếu giấy',
        style: {
            width: '100%',
            maxHeight: '260px',
            objectFit: 'contain',
            borderRadius: '10px',
            border: '1px solid rgba(148, 163, 184, 0.35)',
            background: 'rgba(15, 23, 42, 0.5)'
        }
    });
    const rescanBtn = h('button', {
        type: 'button',
        class: 'btn-attach',
        style: { padding: '6px 10px', fontSize: '12px' }
    }, '🔄 Quét lại ảnh này');
    const previewBox = h('div', {
        style: { display: 'none', width: '100%', marginTop: '6px', flexDirection: 'column', gap: '6px' }
    }, previewImg, h('div', { style: { display: 'flex', justifyContent: 'flex-end' } }, rescanBtn));

    // Khung camera trực tiếp trên Desktop / WebView hỗ trợ getUserMedia
    const videoEl = h('video', {
        autoplay: true,
        playsinline: true,
        muted: true,
        style: { width: '100%', maxHeight: '260px', borderRadius: '10px', background: '#000', objectFit: 'cover' }
    });
    const btnSnap = h('button', { type: 'button', class: 'btn btn-primary', style: { flex: '1', padding: '8px 12px', fontSize: '13px' } }, '📸 Chụp & Quét');
    const btnCloseCam = h('button', { type: 'button', class: 'btn-attach', style: { padding: '8px 12px', fontSize: '13px' } }, 'Đóng camera');
    const cameraBox = h('div', {
        style: { display: 'none', width: '100%', marginTop: '6px', flexDirection: 'column', gap: '8px' }
    }, videoEl, h('div', { style: { display: 'flex', gap: '8px' } }, btnSnap, btnCloseCam));

    let activeStream = null;
    let lastPreviewUrl = '';
    let lastFile = null;

    function stopCameraStream() {
        if (activeStream) {
            try { activeStream.getTracks().forEach(t => t.stop()); } catch { /* ignore */ }
            activeStream = null;
        }
        videoEl.srcObject = null;
        cameraBox.style.display = 'none';
    }

    async function processOcrFile(file) {
        if (!file) return;
        lastFile = file;
        if (lastPreviewUrl) {
            try { URL.revokeObjectURL(lastPreviewUrl); } catch { /* ignore */ }
        }
        lastPreviewUrl = URL.createObjectURL(file);
        previewImg.src = lastPreviewUrl;
        previewBox.style.display = 'flex';

        btnCamera.disabled = true;
        btnUpload.disabled = true;
        rescanBtn.disabled = true;
        statusText.textContent = 'Đang chuẩn bị ảnh phiếu…';
        try {
            onSelect?.(file);
            const fd = new FormData();
            fd.append('photo', await prepareCustomerFile(file));
            const resolvedChatId = String(chatId || new URLSearchParams(window.location.search).get('chat_id') || '').trim();
            if (resolvedChatId) fd.append('chat_id', resolvedChatId);
            const scan = () => sendCustomerForm('/api/customer/ocr-paper-form', fd, percent => {
                statusText.textContent = percent === 100
                    ? 'AI đang đọc phiếu giấy…'
                    : `Đang tải ảnh phiếu… ${percent}%`;
            });
            statusText.textContent = 'Đang tải ảnh phiếu…';
            const data = await scan().catch(async error => {
                if (error.cause !== 'scan-connection') throw error;
                statusText.textContent = 'Kết nối bị gián đoạn, đang thử quét lại…';
                await new Promise(resolve => setTimeout(resolve, 1000));
                return scan();
            });
            const filledCount = Object.values(data.fields || {}).filter(v => String(v || '').trim() !== '').length;
            if (!filledCount) throw new Error('AI chưa đọc được thông tin. Hãy thử ảnh rõ hơn hoặc nhập tay.');
            onFill(data.fields);
            statusText.textContent = `✅ Đã tự động điền ${filledCount} trường từ phiếu giấy — kiểm tra lại rồi bấm Lưu.`;
        } catch (err) {
            statusText.textContent = '⚠️ Chưa quét được phiếu. Bạn có thể nhập tay và gửi hồ sơ, hoặc bấm quét lại.';
            if (onError) onError(err.message);
        } finally {
            btnCamera.disabled = false;
            btnUpload.disabled = false;
            rescanBtn.disabled = false;
        }
    }

    btnCamera.addEventListener('click', async () => {
        const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
        if (isMobile || !navigator.mediaDevices?.getUserMedia) {
            cameraInput.click();
            return;
        }
        try {
            stopCameraStream();
            activeStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
            videoEl.srcObject = activeStream;
            cameraBox.style.display = 'flex';
            statusText.textContent = '📷 Đưa phiếu giấy vào khung hình rồi bấm "Chụp & Quét".';
        } catch {
            // Không có webcam hoặc bị từ chối quyền -> mở hộp thoại chọn ảnh trên máy
            galleryInput.click();
        }
    });

    btnCloseCam.addEventListener('click', stopCameraStream);

    btnSnap.addEventListener('click', () => {
        if (!videoEl.videoWidth || !videoEl.videoHeight) return;
        const canvas = document.createElement('canvas');
        canvas.width = videoEl.videoWidth;
        canvas.height = videoEl.videoHeight;
        canvas.getContext('2d').drawImage(videoEl, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(async (blob) => {
            stopCameraStream();
            if (!blob) return;
            const captured = new File([blob], `phieu_${Date.now()}.jpg`, { type: 'image/jpeg' });
            await processOcrFile(captured);
        }, 'image/jpeg', 0.92);
    });

    const onFileChange = (inp) => async () => {
        const file = inp.files?.[0];
        inp.value = '';
        if (file) await processOcrFile(file);
    };
    cameraInput.addEventListener('change', onFileChange(cameraInput));
    galleryInput.addEventListener('change', onFileChange(galleryInput));
    rescanBtn.addEventListener('click', () => {
        if (lastFile) processOcrFile(lastFile);
    });

    return h('div', { class: 'card' },
        sectionTitle('📷 Quét phiếu giấy (AI tự điền)'),
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
            h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, btnCamera, btnUpload),
            statusText,
            cameraBox,
            previewBox,
            cameraInput,
            galleryInput
        )
    );
}

const DEFAULT_RECEPTION_OPTIONS = {
    address: ['Hà Nội', 'TP.HCM', 'Hải Phòng', 'Bắc Ninh', 'Hưng Yên', 'Quảng Ninh', 'Hải Dương', 'Vĩnh Phúc', 'Thanh Hóa', 'Nghệ An'],
    occupation: ['Kinh doanh tự do', 'Nhân viên văn phòng', 'Chủ doanh nghiệp', 'Công chức / Viên chức', 'Giáo viên', 'Y tế / Dược', 'Nội trợ', 'Sinh viên'],
    funnel: ['Facebook', 'Vãng lai', 'Giới thiệu', 'TikTok', 'Zalo / Hotline'],
    doctor_name: ['BS Trung', 'BS Ngọc', 'BS Phúc'],
    service: ['Đính cơ', 'Căng chỉ', 'Sửa sẹo', 'Căng da', 'Hút mỡ', 'Nâng cung', 'Combo']
};

function mergeUnique(...lists) {
    const seen = new Set();
    const out = [];
    for (const list of lists) {
        for (const raw of (list || [])) {
            const v = String(raw || '').trim();
            if (!v) continue;
            const k = v.toLowerCase();
            if (!seen.has(k)) { seen.add(k); out.push(v); }
        }
    }
    return out;
}

export function createReceptionSection({ chatId, members = [], fieldOptions = {}, fieldDefs = {}, currentTgId = null, currentTgName = '' } = {}) {
    const memberLabels = members.map(m => m.name).filter(Boolean);
    const isKtvPosition = (pos) => /ktv|kỹ thuật viên|ky thuat vien/i.test(String(pos || ''));
    const ktvMembers = members.filter(m => isKtvPosition(m.position));
    const ktvOptions = mergeUnique(ktvMembers.map(m => m.name), memberLabels);
    const currentKtvMember = currentTgId
        ? ktvMembers.find(m => String(m.telegram_id || '') === String(currentTgId))
        : null;
    const opts = (key, extra = []) => {
        if (fieldDefs[key]) {
            const configured = Array.isArray(fieldDefs[key].options) ? fieldDefs[key].options : [];
            return mergeUnique(configured, extra);
        }
        return mergeUnique(fieldOptions[key] || DEFAULT_RECEPTION_OPTIONS[key] || [], extra);
    };
    const makeComboOrText = (key, placeholder, extra = []) => {
        const list = opts(key, extra);
        return list.length > 0 ? comboSelect({ options: list, placeholder }) : textInput({ placeholder });
    };

    const phoneInput = textInput({ type: 'tel', placeholder: 'Số điện thoại (5 số cuối hoặc 9–11 số) *', inputMode: 'numeric', pattern: '[0-9]*', maxLength: 11 });
    phoneInput.addEventListener('input', () => {
        phoneInput.value = phoneInput.value.replace(/\D/g, '').slice(0, 11);
    });

    const cccdInput = textInput({ type: 'tel', placeholder: 'Mã CCCD (chỉ số)', inputMode: 'numeric', pattern: '[0-9]*', maxLength: 12 });
    cccdInput.addEventListener('input', () => {
        cccdInput.value = cccdInput.value.replace(/\D/g, '').slice(0, 12);
    });

    const dobInput = textInput({ type: 'tel', placeholder: 'DD/MM/YYYY', inputMode: 'numeric', pattern: '[0-9/]*', maxLength: 10 });
    dobInput.addEventListener('input', () => {
        const d = dobInput.value.replace(/\D/g, '').slice(0, 8);
        dobInput.value = d.length > 4 ? `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}` : (d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d);
    });

    const inputs = {
        customerName: textInput({ placeholder: 'Họ và tên khách hàng *' }),
        phone: phoneInput,
        cccd: cccdInput,
        dob: dobInput,
        gender: selectInput({ options: GENDER_OPTIONS, value: 'Nữ' }),
        customerType: selectInput({ options: CUSTOMER_TYPES, value: 'NEW' }),
        address: makeComboOrText('address', 'Địa chỉ'),
        occupation: makeComboOrText('occupation', 'Nghề nghiệp'),
        consultant: makeComboOrText('consultant', 'Chọn Tư vấn viên', memberLabels),
        teleName: makeComboOrText('tele_name', 'Chọn Tele', memberLabels),
        funnel: makeComboOrText('funnel', 'Nguồn khách'),
        doctorName: makeComboOrText('doctor_name', 'Chọn Bác sĩ thực hiện', memberLabels.filter(n => /bs|bác sĩ/i.test(n))),
        ktvPrimary: ktvOptions.length > 0
            ? comboSelect({ options: ktvOptions, placeholder: 'Chọn KTV đón khách (tính công tour)' })
            : textInput({ placeholder: 'Tên KTV đón khách (tính công tour)' }),
        ktvSecondary: ktvOptions.length > 0
            ? comboSelect({ options: ktvOptions, placeholder: 'KTV đi cùng (nếu có, chia 0.5)' })
            : textInput({ placeholder: 'KTV đi cùng (tùy chọn)' }),
        condition: makeComboOrText('customer_condition', 'Mô tả tình trạng hiện tại của khách hàng...'),
        service: makeComboOrText('service', 'Dịch vụ dự kiến'),
        note: textInput({ placeholder: 'Ghi chú lễ tân...' })
    };

    const lookupBanner = h('div', {
        style: {
            display: 'none', padding: '8px 10px', borderRadius: '10px',
            fontSize: '12px', fontWeight: '600', marginBottom: '6px'
        }
    });

    let lookupTimer = null;
    async function runPhoneLookup(rawPhone) {
        const digits = String(rawPhone || '').replace(/\D/g, '');
        if (digits.length < 7) {
            lookupBanner.style.display = 'none';
            return;
        }
        try {
            const res = await fetch(`/api/customer/lookup-phone?chat_id=${encodeURIComponent(chatId)}&phone=${encodeURIComponent(digits)}`);
            const data = await res.json();
            if (!data?.success) return;
            lookupBanner.style.display = 'block';
            if (data.todayDuplicate) {
                lookupBanner.style.background = 'rgba(245, 158, 11, 0.18)';
                lookupBanner.style.color = '#fbbf24';
                lookupBanner.textContent = `⚠️ Khách "${data.todayDuplicate.customer_name}" ĐÃ CÓ PHIẾU HÔM NAY (${data.todayDuplicate.workflow_stage === 'RECEPTION' ? 'Chờ tư vấn' : 'Đã bàn giao'}) — không tạo trùng!`;
                return;
            }
            if (data.isReturning && data.latest) {
                const prev = data.latest;
                inputs.customerType.value = 'OLD';
                if (!inputs.customerName.value.trim() && prev.customer_name) inputs.customerName.value = prev.customer_name;
                if (!inputs.cccd.value.trim() && prev.cccd) inputs.cccd.value = prev.cccd;
                if (!inputs.dob.value.trim() && prev.dob) inputs.dob.value = prev.dob;
                if (!inputs.address.value.trim() && prev.address) inputs.address.value = prev.address;
                if (!inputs.occupation.value.trim() && prev.occupation) inputs.occupation.value = prev.occupation;
                if (!inputs.teleName.value.trim() && prev.tele_name) inputs.teleName.value = prev.tele_name;
                lookupBanner.style.background = 'rgba(16, 185, 129, 0.16)';
                lookupBanner.style.color = '#34d399';
                lookupBanner.textContent = `🔁 KHÁCH CŨ QUAY LẠI (đã đến ${data.visitCount} lần · gần nhất: ${prev.service || '—'}) — đã tự chuyển Khách cũ & điền sẵn hồ sơ!`;
            } else {
                inputs.customerType.value = 'NEW';
                lookupBanner.style.background = 'rgba(56, 189, 248, 0.14)';
                lookupBanner.style.color = '#38bdf8';
                lookupBanner.textContent = '🆕 KHÁCH MỚI (chưa có lịch sử trên hệ thống).';
            }
        } catch { /* ignore */ }
    }

    inputs.phone.addEventListener('input', () => {
        clearTimeout(lookupTimer);
        lookupTimer = setTimeout(() => runPhoneLookup(inputs.phone.value), 450);
    });

    const node = card(
        sectionTitle('🛎️ Lễ tân tiếp nhận — Hồ sơ Khách hàng (nhập 1 lần)'),
        lookupBanner,
        row(
            field({ label: 'Họ và tên', required: true, input: inputs.customerName }),
            field({ label: 'Số ĐT', required: true, input: inputs.phone })
        ),
        field({ label: 'Dịch vụ dự kiến', input: inputs.service }),
        row(
            field({ label: 'Loại khách', input: inputs.customerType }),
            field({ label: 'Nguồn khách', input: inputs.funnel })
        ),
        row(
            field({ label: 'Chuyển Tư vấn', input: inputs.consultant }),
            field({ label: 'Bác sĩ thực hiện', input: inputs.doctorName })
        ),
        row(
            field({ label: 'KTV đón khách (tính công tour)', input: inputs.ktvPrimary }),
            field({ label: 'KTV đi cùng (chia 0.5)', input: inputs.ktvSecondary })
        ),
        row(
            field({ label: 'Tele', input: inputs.teleName }),
            field({ label: 'Giới tính', input: inputs.gender })
        ),
        field({ label: 'Tình trạng của khách hàng', input: inputs.condition }),
        row(
            field({ label: 'Ngày sinh', input: inputs.dob }),
            field({ label: 'Mã CCCD', input: inputs.cccd })
        ),
        row(
            field({ label: 'Địa chỉ', input: inputs.address }),
            field({ label: 'Nghề nghiệp', input: inputs.occupation })
        ),
        field({ label: 'Ghi chú', input: inputs.note })
    );

    const setSmartValue = (ctrl, val) => {
        if (!ctrl || val === undefined || val === null || String(val).trim() === '') return;
        const v = String(val).trim();
        const selectEl = ctrl.tagName === 'SELECT' ? ctrl : (ctrl.querySelector ? ctrl.querySelector('select') : null);
        if (selectEl) {
            const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().trim();
            const target = norm(v);
            const matched = Array.from(selectEl.options).find(o => o.value && (norm(o.value) === target || norm(o.value).includes(target) || target.includes(norm(o.value))));
            if (matched) {
                ctrl.value = matched.value;
            } else {
                const opt = document.createElement('option');
                opt.value = v;
                opt.textContent = v;
                selectEl.appendChild(opt);
                ctrl.value = v;
            }
        } else {
            ctrl.value = v;
        }
    };

    if (currentKtvMember?.name) {
        setSmartValue(inputs.ktvPrimary, currentKtvMember.name);
    }

    const fillIfEmpty = (ctrl, val) => {
        if (!ctrl || !val) return;
        if (String(ctrl.value || '').trim()) return;
        setSmartValue(ctrl, val);
    };

    const applyOcr = (f = {}) => {
        fillIfEmpty(inputs.customerName, f.customer_name);
        fillIfEmpty(inputs.phone, f.phone);
        fillIfEmpty(inputs.cccd, f.cccd);
        fillIfEmpty(inputs.dob, f.dob);
        if (f.gender && ['Nữ', 'Nam', 'Khác'].includes(f.gender) && !inputs.gender.value) inputs.gender.value = f.gender;
        fillIfEmpty(inputs.address, f.address);
        fillIfEmpty(inputs.occupation, f.occupation);
        fillIfEmpty(inputs.consultant, f.consultant);
        fillIfEmpty(inputs.teleName, f.tele_name);
        fillIfEmpty(inputs.funnel, f.funnel);
        fillIfEmpty(inputs.doctorName, f.doctor_name);
        fillIfEmpty(inputs.condition, f.customer_condition);
        fillIfEmpty(inputs.service, f.service);
        fillIfEmpty(inputs.note, f.sales_note);
        if (f.phone && !String(inputs.phone.value || '').trim()) runPhoneLookup(f.phone);
        else if (inputs.phone.value) runPhoneLookup(inputs.phone.value);
    };

    return {
        node,
        inputs,
        applyOcr,
        read: () => ({
            customer_name: inputs.customerName.value.trim(),
            phone: inputs.phone.value.trim(),
            cccd: inputs.cccd.value.trim(),
            dob: inputs.dob.value.trim(),
            gender: inputs.gender.value,
            customer_type: inputs.customerType.value,
            address: inputs.address.value.trim(),
            occupation: inputs.occupation.value.trim(),
            consultant: inputs.consultant.value.trim(),
            tele_name: inputs.teleName.value.trim(),
            funnel: inputs.funnel.value.trim(),
            doctor_name: inputs.doctorName.value.trim(),
            ktv_names: mergeUnique([inputs.ktvPrimary.value.trim(), inputs.ktvSecondary.value.trim()]),
            customer_condition: inputs.condition.value.trim(),
            service: inputs.service.value.trim(),
            sales_note: inputs.note.value.trim()
        })
    };
}
