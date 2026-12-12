/**
 * Phần Hình ảnh / Video Khách hàng & Hóa đơn:
 * Hỗ trợ chụp ảnh trực tiếp (webcam Desktop hoặc camera điện thoại),
 * tải nhiều ảnh/video kèm xem trước thumbnail; bắt buộc ở nhóm Bàn giao & Hồ sơ KH.
 */

import { h, replaceChildren } from '../../../shared-ui/core/dom.js';
import { MEDIA_MODES, isDuplicateFile } from '../domain/record-rules.js';
import { MAX_MEDIA_FILES } from '../data/customer-repo.js';
import { card, sectionTitle, previewItem, VIDEO_THUMB } from '../ui/components.js';

export function createMediaSection({ required = false } = {}) {
    let files = [];
    const objectUrls = new Map();

    const previewGrid = h('div', { class: 'preview-container', style: { display: 'none' } });
    const counterLabel = h('span', { class: 'compact-media__count' },
        required ? 'Chưa có ảnh/video (bắt buộc ít nhất 1 tệp)' : 'Chưa chọn tệp');

    const cameraInput = h('input', {
        type: 'file',
        accept: 'image/*',
        capture: 'environment',
        style: { display: 'none' }
    });
    const galleryInput = h('input', {
        type: 'file',
        multiple: true,
        accept: 'image/*,video/*',
        style: { display: 'none' }
    });

    function addIncomingFiles(incoming = []) {
        let added = 0;
        for (const candidate of incoming) {
            if (!candidate) continue;
            if (files.length >= MAX_MEDIA_FILES) break;
            if (!isDuplicateFile(files, candidate)) {
                files.push(candidate);
                added += 1;
            }
        }
        if (added > 0) renderPreviews();
    }

    cameraInput.addEventListener('change', () => {
        addIncomingFiles(Array.from(cameraInput.files || []));
        cameraInput.value = '';
    });
    galleryInput.addEventListener('change', () => {
        addIncomingFiles(Array.from(galleryInput.files || []));
        galleryInput.value = '';
    });

    // Khung camera live fallback cho Telegram Desktop / WebView có webcam
    const videoEl = h('video', {
        autoplay: true,
        playsinline: true,
        muted: true,
        style: { width: '100%', maxHeight: '240px', borderRadius: '10px', background: '#000', objectFit: 'cover' }
    });
    const btnSnap = h('button', {
        type: 'button',
        class: 'btn btn-primary',
        style: { flex: '1', padding: '8px 12px', fontSize: '13px' }
    }, '📸 Chụp & Đính kèm');
    const btnCloseCam = h('button', {
        type: 'button',
        class: 'btn-attach',
        style: { padding: '8px 12px', fontSize: '13px' }
    }, 'Đóng camera');
    const cameraBox = h('div', {
        style: { display: 'none', width: '100%', marginTop: '8px', flexDirection: 'column', gap: '8px' }
    }, videoEl, h('div', { style: { display: 'flex', gap: '8px' } }, btnSnap, btnCloseCam));

    let activeStream = null;
    function stopCameraStream() {
        if (activeStream) {
            try { activeStream.getTracks().forEach(t => t.stop()); } catch { /* ignore */ }
            activeStream = null;
        }
        videoEl.srcObject = null;
        cameraBox.style.display = 'none';
    }

    function renderPreviews() {
        counterLabel.textContent = files.length > 0
            ? `✅ Đã chọn ${files.length} tệp`
            : (required ? 'Chưa có ảnh/video (bắt buộc ít nhất 1 tệp)' : 'Chưa chọn tệp');

        if (files.length === 0) {
            previewGrid.style.display = 'none';
            replaceChildren(previewGrid);
            return;
        }

        previewGrid.style.display = 'grid';
        const items = files.map((file, idx) => {
            const isVideo = String(file.type || '').startsWith('video/');
            let src = VIDEO_THUMB;
            if (!isVideo) {
                if (!objectUrls.has(file)) objectUrls.set(file, URL.createObjectURL(file));
                src = objectUrls.get(file);
            }
            return previewItem({
                src,
                isVideo,
                onRemove: () => {
                    const url = objectUrls.get(file);
                    if (url) {
                        try { URL.revokeObjectURL(url); } catch { /* ignore */ }
                        objectUrls.delete(file);
                    }
                    files = files.filter((_, i) => i !== idx);
                    renderPreviews();
                }
            });
        });
        replaceChildren(previewGrid, ...items);
    }

    const captureBtn = h('button', {
        type: 'button',
        class: 'btn-attach',
        style: { flex: '1', justifyContent: 'center' },
        onClick: async () => {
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
            } catch {
                galleryInput.click();
            }
        }
    }, '📷 Chụp ảnh KH');

    const uploadBtn = h('button', {
        type: 'button',
        class: 'btn-attach',
        style: { flex: '1', justifyContent: 'center' },
        onClick: () => galleryInput.click()
    }, '🖼️ Tải ảnh / Video');

    btnCloseCam.addEventListener('click', stopCameraStream);
    btnSnap.addEventListener('click', () => {
        if (!videoEl.videoWidth || !videoEl.videoHeight) return;
        const canvas = document.createElement('canvas');
        canvas.width = videoEl.videoWidth;
        canvas.height = videoEl.videoHeight;
        canvas.getContext('2d').drawImage(videoEl, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => {
            stopCameraStream();
            if (!blob) return;
            const captured = new File([blob], `khach_${Date.now()}.jpg`, { type: 'image/jpeg' });
            addIncomingFiles([captured]);
        }, 'image/jpeg', 0.92);
    });

    const headerLabel = required
        ? h('div', { class: 'section-title' }, '📷 Hình ảnh / Video Khách hàng ', h('span', { class: 'required' }, '* (Bắt buộc)'))
        : sectionTitle('📎 Hình ảnh / Hóa đơn đính kèm (tùy chọn)');

    const node = card(
        headerLabel,
        h('div', { class: 'field-hint', style: { marginBottom: '8px' } },
            required
                ? 'Vui lòng chụp hoặc tải ít nhất 1 ảnh tình trạng khách hàng / phiếu khám kèm theo.'
                : 'Có thể đính kèm thêm ảnh khách hàng hoặc hóa đơn.'
        ),
        h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '6px' } }, captureBtn, uploadBtn),
        counterLabel,
        cameraBox,
        previewGrid,
        cameraInput,
        galleryInput
    );

    return {
        node,
        addFile: (file) => addIncomingFiles([file]),
        getMode: () => MEDIA_MODES.MINI_APP,
        getFiles: () => files
    };
}
