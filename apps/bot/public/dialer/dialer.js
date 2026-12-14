(async function initDialer() {
    const tg = window.Telegram?.WebApp;
    if (tg) {
        tg.ready();
        tg.expand();
    }

    const qs = new URLSearchParams(window.location.search);
    const leadId = qs.get('lead_id') || '';
    const phoneParam = qs.get('phone') || '';
    const extParam = qs.get('ext') || '';
    const tgUser = tg?.initDataUnsafe?.user || null;
    const tgId = qs.get('tg_id') || (tgUser?.id ? String(tgUser.id) : '');
    const tgName = tgUser ? [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ') : '';

    const elExt = document.getElementById('extLabel');
    const elBadge = document.getElementById('pbxBadge');
    const elName = document.getElementById('custName');
    const elPhone = document.getElementById('custPhone');
    const elMeta = document.getElementById('custMeta');
    const elTimer = document.getElementById('callTimer');
    const elRec = document.getElementById('recBadge');
    const elStatus = document.getElementById('statusMsg');
    const elOutcomes = document.getElementById('outcomeBox');
    const btnCall = document.getElementById('btnCall');
    const btnMute = document.getElementById('btnMute');
    const btnHangup = document.getElementById('btnHangup');
    const btnSim = document.getElementById('btnSimFallback');
    const remoteAudio = document.getElementById('remoteAudio');

    let config = null;
    let userAgent = null;
    let inviter = null;
    let muted = false;
    let timerInt = null;
    let startMs = 0;

    function fmtPhone(p) {
        const d = String(p || '').replace(/\D/g, '');
        if (d.startsWith('0') && d.length >= 9) return `+84${d.slice(1)}`;
        if (d.startsWith('84') && d.length >= 10) return `+${d}`;
        return d || '—';
    }

    function setTimer(running) {
        if (timerInt) clearInterval(timerInt);
        if (!running) return;
        startMs = Date.now();
        elTimer.textContent = '00:00';
        timerInt = setInterval(() => {
            const sec = Math.floor((Date.now() - startMs) / 1000);
            const m = String(Math.floor(sec / 60)).padStart(2, '0');
            const s = String(sec % 60).padStart(2, '0');
            elTimer.textContent = `${m}:${s}`;
        }, 500);
    }

    function setCallUi(inCall) {
        btnCall.classList.toggle('hidden', inCall);
        btnMute.classList.toggle('hidden', !inCall);
        btnHangup.classList.toggle('hidden', !inCall);
        elRec.classList.toggle('on', inCall);
    }

    async function loadConfig() {
        const params = new URLSearchParams();
        if (leadId) params.set('lead_id', leadId);
        if (tgId) params.set('tg_id', tgId);
        if (extParam) params.set('ext', extParam);

        const res = await fetch(`/api/pbx/dialer-config?${params.toString()}`);
        config = await res.json();

        const targetPhone = config.lead?.phone || phoneParam;
        elName.textContent = config.lead?.customer_name || 'Khách hàng';
        elPhone.textContent = fmtPhone(targetPhone);
        elMeta.textContent = [
            config.lead?.lead_code,
            config.lead?.service_interest,
            config.lead?.source_page
        ].filter(Boolean).join(' · ');

        elExt.textContent = config.extension
            ? `Máy nhánh ${config.extension} · ${config.tele_name || ''}`
            : 'Chưa gắn máy nhánh SIP';

        if (targetPhone) {
            btnSim.href = `tel:${fmtPhone(targetPhone)}`;
            btnSim.classList.remove('hidden');
        }
        if (config.lead?.id) {
            elOutcomes.classList.remove('hidden');
        }

        if (!config.pbx_ready) {
            elBadge.textContent = 'Chờ đấu nối SIP Trunk';
            elBadge.className = 'pill warn';
            btnCall.disabled = true;
            elStatus.textContent = 'Tổng đài Asterisk chưa gắn đầu số SIP Trunk. Tạm thời bấm nút gọi SIM dự phòng bên dưới.';
            return;
        }

        elBadge.textContent = '🟢 Tổng đài sẵn sàng';
        elBadge.className = 'pill ready';
        elStatus.textContent = 'Bấm nút xanh để gọi ngay — hệ thống tự ghi âm 2 chiều.';
    }

    async function startWebRtcCall() {
        if (!config?.pbx_ready || !window.SIP) {
            elStatus.textContent = 'Chưa tải được module gọi WebRTC (SIP.js).';
            return;
        }
        const rawPhone = String(config.lead?.phone || phoneParam).replace(/\D/g, '');
        if (!rawPhone) return;

        try {
            btnCall.disabled = true;
            elBadge.textContent = 'Đang quay số...';
            elBadge.className = 'pill calling';
            elStatus.textContent = 'Đang kết nối tổng đài... (nếu máy hỏi quyền Micro, hãy bấm Cho phép)';

            const uri = window.SIP.UserAgent.makeURI(`sip:${config.extension}@${config.sip_domain}`);
            userAgent = new window.SIP.UserAgent({
                uri,
                transportOptions: { server: config.wss_url },
                authorizationUsername: config.extension,
                authorizationPassword: config.sip_password,
                displayName: config.tele_name || config.extension
            });
            await userAgent.start();

            const target = window.SIP.UserAgent.makeURI(`sip:${rawPhone}@${config.sip_domain}`);
            inviter = new window.SIP.Inviter(userAgent, target, {
                sessionDescriptionHandlerOptions: { constraints: { audio: true, video: false } }
            });

            inviter.stateChange.addListener((state) => {
                if (state === window.SIP.SessionState.Establishing) {
                    elBadge.textContent = '🔔 Đang đổ chuông...';
                    setCallUi(true);
                } else if (state === window.SIP.SessionState.Established) {
                    elBadge.textContent = '🔊 Đang đàm thoại';
                    elStatus.textContent = 'Cuộc gọi đang được ghi âm tự động.';
                    setTimer(true);
                    const pc = inviter.sessionDescriptionHandler?.peerConnection;
                    if (pc) {
                        const stream = new MediaStream();
                        pc.getReceivers().forEach(r => { if (r.track) stream.addTrack(r.track); });
                        remoteAudio.srcObject = stream;
                        remoteAudio.play().catch(() => {});
                    }
                } else if (state === window.SIP.SessionState.Terminated) {
                    setTimer(false);
                    setCallUi(false);
                    btnCall.disabled = false;
                    elBadge.textContent = 'Đã kết thúc cuộc gọi';
                    elBadge.className = 'pill ready';
                    elStatus.textContent = 'File ghi âm sẽ tự động lưu lên Google Drive. Chọn kết quả cuộc gọi bên dưới!';
                }
            });

            await inviter.invite();
        } catch (err) {
            console.error(err);
            setCallUi(false);
            btnCall.disabled = false;
            elBadge.textContent = 'Lỗi kết nối';
            elBadge.className = 'pill warn';
            elStatus.textContent = `Không gọi được qua tổng đài: ${err?.message || err}`;
        }
    }

    btnCall.addEventListener('click', startWebRtcCall);

    btnHangup.addEventListener('click', async () => {
        try {
            if (inviter) {
                if (inviter.state === window.SIP.SessionState.Established) await inviter.bye();
                else await inviter.cancel();
            }
        } catch (_) {}
    });

    btnMute.addEventListener('click', () => {
        const pc = inviter?.sessionDescriptionHandler?.peerConnection;
        if (!pc) return;
        muted = !muted;
        pc.getSenders().forEach(s => { if (s.track && s.track.kind === 'audio') s.track.enabled = !muted; });
        btnMute.classList.toggle('active', muted);
        btnMute.textContent = muted ? '🔊 Bật Mic' : '🔇 Tắt Mic';
    });

    document.querySelectorAll('[data-act]').forEach(btn => {
        btn.addEventListener('click', async () => {
            if (!config?.lead?.id) return;
            const action = btn.getAttribute('data-act');
            btn.disabled = true;
            try {
                const res = await fetch('/api/pbx/lead-outcome', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        lead_id: config.lead.id,
                        action,
                        actor_tg_id: tgId || null,
                        actor_name: tgName || config.tele_name || 'Tele'
                    })
                });
                const data = await res.json();
                elStatus.textContent = data.message || 'Đã lưu kết quả cuộc gọi!';
            } catch (err) {
                elStatus.textContent = `Lỗi lưu kết quả: ${err.message}`;
            } finally {
                btn.disabled = false;
            }
        });
    });

    loadConfig().catch(err => {
        elStatus.textContent = `Lỗi tải cấu hình: ${err.message}`;
    });
})();
