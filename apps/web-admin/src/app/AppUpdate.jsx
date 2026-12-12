import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';

const build = Number(document.querySelector('meta[name="kpi-build"]')?.content);

async function readVersion() {
  const response = await fetch('/version.json?t=' + Date.now(), {
    cache: 'no-store', signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error('Version unavailable');
  const release = await response.json();
  if (!Number.isSafeInteger(release.build) || !['feature', 'patch', 'required'].includes(release.kind)) {
    throw new Error('Invalid version');
  }
  return release;
}

function reloadApp(release) {
  const url = new URL(window.location.href);
  url.searchParams.set('kpi_version', release.build);
  window.location.replace(url);
}

export default function AppUpdate() {
  const { pathname } = useLocation();
  const [release, setRelease] = useState(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [compact, setCompact] = useState(false);
  const [draftPage, setDraftPage] = useState(null);
  const dialog = useRef(null);
  const deferred = useRef(null);
  const required = release?.kind === 'required';
  const finishFirst = required && draftPage === pathname;

  useEffect(() => {
    let active = true;
    let checking = false;
    let edited = false;
    function onEdit() { edited = true; }
    async function check(event) {
      const manual = event?.type === 'kpi-check-update';
      if (checking || document.hidden) return;
      checking = true;
      if (manual) setStatus('Đang kiểm tra phiên bản…');
      try {
        const next = await readVersion();
        if (!active) return;
        if (next.build <= build) {
          setRelease(null);
          if (manual) setStatus('Đang dùng bản mới nhất · ' + next.version);
          return;
        }
        if (!manual && next.build === deferred.current) return;
        if (next.kind === 'patch' && !manual && !edited && !event &&
            new URLSearchParams(location.search).get('kpi_version') !== String(next.build)) {
          reloadApp(next);
          return;
        }
        setStatus('');
        if (manual) setCompact(false);
        setDraftPage(edited ? pathname : null);
        setRelease(next);
      } catch {
        if (manual && active) setStatus('Chưa kiểm tra được phiên bản. Hãy thử lại khi có mạng.');
      } finally {
        checking = false;
      }
    }
    document.addEventListener('input', onEdit, true);
    document.addEventListener('change', onEdit, true);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('online', check);
    window.addEventListener('kpi-check-update', check);
    const timer = window.setInterval(() => check({ type: 'timer' }), 300000);
    check();
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('input', onEdit, true);
      document.removeEventListener('change', onEdit, true);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('online', check);
      window.removeEventListener('kpi-check-update', check);
    };
  }, [pathname]);

  useEffect(() => {
    if (required && !finishFirst) dialog.current?.showModal();
  }, [required, finishFirst]);

  async function update() {
    setBusy(true);
    try {
      const next = await readVersion();
      if (next.build <= build) {
        setRelease(null);
        setStatus('Đang dùng bản mới nhất.');
        return;
      }
      reloadApp(next);
    } catch {
      setStatus('Không tải được bản mới. Hãy kiểm tra mạng và thử lại.');
    } finally {
      setBusy(false);
    }
  }

  if (!release && !status) return null;
  if (finishFirst && compact) {
    return <button type="button" onClick={() => setCompact(false)}
      className="fixed top-2 right-2 z-[9999] rounded-lg bg-blue-700 px-3 py-2 text-sm text-white">Cần cập nhật</button>;
  }
  const content = <>
    {release && <>
      <h2 id="update-title" className="text-base font-bold text-slate-950">
        {required ? 'Cần cập nhật ADSUP Agency' : 'Đã có bản cập nhật'}
      </h2>
      <p className="mt-1 text-xs text-slate-500">Phiên bản {release.version} · Giờ Việt Nam</p>
      <p className="mt-2 whitespace-pre-line text-sm">{release.notes}</p>
      <p className="mt-2 text-sm text-slate-600">Hãy lưu nội dung đang nhập trước khi cập nhật. Ứng dụng sẽ tải lại trang.</p>
    </>}
    {status && <p role="status" className="text-sm">{status}</p>}
    <div className="mt-3 flex justify-end gap-2">
      {finishFirst && <button type="button" onClick={() => setCompact(true)}>Nhập tiếp</button>}
      {!required && <button type="button" className="rounded-lg px-3 py-2 font-medium" onClick={() => {
        deferred.current = release?.build;
        setRelease(null);
        setStatus('');
      }}>{release ? 'Để sau' : 'Đóng'}</button>}
      {release && <button type="button" className="rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white"
        disabled={busy} onClick={update}>{busy ? 'Đang tải…' : 'Cập nhật ngay'}</button>}
    </div>
  </>;
  const card = 'w-[min(24rem,92vw)] rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-800 shadow-xl';
  if (required && !finishFirst) {
    return <dialog ref={dialog} aria-labelledby="update-title" onCancel={e => e.preventDefault()}
      className={card + ' m-auto backdrop:bg-slate-950/50'}>{content}</dialog>;
  }
  return <aside aria-live="polite" className={card + ' fixed right-[4vw] top-[max(1rem,env(safe-area-inset-top))] z-[9999] max-h-[50dvh] overflow-auto'}>{content}</aside>;
}
