import { useEffect, useState } from 'react';
import { Download, RefreshCw, Send } from 'lucide-react';

let installPrompt;
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event;
});

export default function InstallApp({ dark = false }) {
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const [installed, setInstalled] = useState(Boolean(standalone));
  const [help, setHelp] = useState(false);
  useEffect(() => {
    function installedApp() {
      installPrompt = null;
      setInstalled(true);
    }
    window.addEventListener('appinstalled', installedApp);
    return () => window.removeEventListener('appinstalled', installedApp);
  }, []);

  async function install() {
    if (!installPrompt) {
      setHelp(value => !value);
      return;
    }
    const prompt = installPrompt;
    installPrompt = null;
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      setHelp(choice.outcome !== 'accepted');
    } catch {
      setHelp(true);
    }
  }

  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /Android/.test(navigator.userAgent);
  const instructions = ios
    ? 'Mở manager.adsup.vn bằng Safari. Chọn Chia sẻ → Thêm vào Màn hình chính → bật Mở dưới dạng ứng dụng web → Thêm.'
    : android
      ? 'Mở manager.adsup.vn bằng Chrome. Chọn ⋮ → Thêm vào màn hình chính → Cài đặt.'
      : 'Mở manager.adsup.vn bằng Chrome hoặc Edge. Nhấn biểu tượng cài đặt ở thanh địa chỉ hoặc tìm mục Cài đặt ứng dụng trong menu trình duyệt.';

  return (
    <div className={dark ? 'mb-3 text-sky-300' : 'mt-5 border-t border-slate-200 pt-3 text-blue-700'}>
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-sm font-semibold">
        {!installed && <button type="button" onClick={install} aria-expanded={help}
          className="inline-flex items-center gap-1.5 py-2 hover:underline">
          <Download size={16} /> Cài ứng dụng
        </button>}
        <a className="inline-flex items-center gap-1.5 py-2 hover:underline"
          href="https://t.me/baocao_kpi_adsup_bot" target="_blank" rel="noopener noreferrer">
          <Send size={16} /> Mở bot KPI
        </a>
        {import.meta.env.PROD && <button type="button"
          onClick={() => window.dispatchEvent(new Event('kpi-check-update'))}
          className="inline-flex items-center gap-1.5 py-2 hover:underline">
          <RefreshCw size={15} /> Kiểm tra cập nhật
        </button>}
      </div>
      {help && !installed && <p role="status" className="mt-1 text-sm font-normal leading-5">{instructions}</p>}
    </div>
  );
}
