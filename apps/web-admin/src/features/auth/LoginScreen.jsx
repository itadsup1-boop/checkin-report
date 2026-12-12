import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import InstallApp from '../../app/InstallApp.jsx';
import { Lock, User, Mail, ArrowRight, CheckCircle2, FileText } from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL || '/api';

export default function LoginScreen({ onLogin }) {
  const [mode, setMode] = useState('login'); // 'login' | 'register'
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('google_error') || (params.get('google_status') === 'rejected' ? (params.get('google_msg') || '') : '');
  });
  const [successMsg, setSuccessMsg] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const st = params.get('google_status');
    return (st === 'pending' || st === 'pending_new') ? (params.get('google_msg') || '') : '';
  });
  const [loading, setLoading] = useState(false);
  const [googleClientId, setGoogleClientId] = useState('');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has('google_error') || params.has('google_status') || params.has('google_msg')) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  const handleGoogleCredential = useCallback(async (response) => {
    const credential = response?.credential;
    if (!credential) return;
    setError('');
    setSuccessMsg('');
    setLoading(true);
    try {
      const res = await axios.post(`${API_URL}/admin/auth/google`, { credential });
      if (res.data?.success && res.data?.token) {
        localStorage.setItem('admin_token', res.data.token);
        localStorage.setItem('admin_token_expires_at', res.data.expires_at || '');
        if (res.data.user) {
          localStorage.setItem('admin_user', JSON.stringify(res.data.user));
        }
        onLogin(res.data.user);
        return;
      }
      if (res.data?.pending) {
        setSuccessMsg(res.data.message || 'Đã gửi yêu cầu đăng ký bằng Gmail! Vui lòng chờ Super Admin duyệt.');
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Không thể đăng nhập bằng Google lúc này.');
    } finally {
      setLoading(false);
    }
  }, [onLogin]);

  useEffect(() => {
    let cancelled = false;
    axios.get(`${API_URL}/admin/auth/google-config`)
      .then(res => {
        if (cancelled) return;
        const { enabled, clientId } = res.data || {};
        if (enabled && clientId) {
          setGoogleClientId(clientId);
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!googleClientId) return undefined;
    let cancelled = false;

    const initGoogle = () => {
      if (cancelled || !window.google?.accounts?.id) return;
      window.google.accounts.id.initialize({
        client_id: googleClientId,
        callback: handleGoogleCredential,
        auto_select: false,
        cancel_on_tap_outside: false,
        use_fedcm_for_prompt: true
      });
      window.google.accounts.id.prompt();
    };

    if (window.google?.accounts?.id) {
      initGoogle();
    } else {
      const existingScript = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
      if (existingScript) {
        existingScript.addEventListener('load', initGoogle, { once: true });
      } else {
        const script = document.createElement('script');
        script.src = 'https://accounts.google.com/gsi/client';
        script.async = true;
        script.defer = true;
        script.onload = initGoogle;
        document.head.appendChild(script);
      }
    }

    return () => {
      cancelled = true;
      try {
        window.google?.accounts?.id?.cancel();
      } catch {
        // Ignore Google One Tap cancel errors on unmount
      }
    };
  }, [googleClientId, handleGoogleCredential]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    setLoading(true);

    try {
      const res = await axios.post(`${API_URL}/admin/login`, { username, password });
      if (res.data.success) {
        localStorage.setItem('admin_token', res.data.token);
        localStorage.setItem('admin_token_expires_at', res.data.expires_at || '');
        if (res.data.user) {
          localStorage.setItem('admin_user', JSON.stringify(res.data.user));
        }
        onLogin(res.data.user);
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Có lỗi xảy ra khi đăng nhập');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    if (password !== confirmPassword) {
      setError('Mật khẩu nhập lại không khớp.');
      return;
    }
    setLoading(true);
    try {
      const res = await axios.post(`${API_URL}/admin/register`, {
        full_name: fullName.trim(),
        email: email.trim().toLowerCase(),
        password,
        note: note.trim()
      });
      if (res.data.success) {
        setSuccessMsg(res.data.message || 'Đăng ký thành công! Vui lòng chờ Super Admin duyệt.');
        setFullName('');
        setEmail('');
        setPassword('');
        setConfirmPassword('');
        setNote('');
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Không thể đăng ký tài khoản lúc này.');
    } finally {
      setLoading(false);
    }
  };

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setError('');
    setSuccessMsg('');
  };

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-slate-100 p-4">
      <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 sm:p-8 shadow-xl">
        <div className="mb-6 text-center">
          <img
            src="/logo-adsup.jpg"
            alt="ADSUP Agency"
            className="mx-auto mb-3.5 h-20 w-20 rounded-2xl object-cover shadow-lg shadow-blue-500/20 ring-1 ring-slate-200"
          />
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">ADSUP Agency</h2>
          <p className="mt-1 text-sm text-slate-500">Hệ thống quản trị nhân sự, kho vận & KPI</p>
        </div>

        {googleClientId && (
          <div className="mb-5 space-y-2.5">
            <a
              href={`${API_URL}/admin/auth/google/start`}
              className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 shadow-2xs transition hover:bg-slate-50 active:scale-[0.99]"
            >
              <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64z" />
                <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.29v3.1A12 12 0 0 0 12 24z" />
                <path fill="#FBBC05" d="M5.29 14.29A7.2 7.2 0 0 1 4.91 12c0-.79.14-1.56.38-2.29v-3.1H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.39l4-3.1z" />
                <path fill="#EA4335" d="M12 4.75c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.61l4 3.1C6.23 6.86 8.88 4.75 12 4.75z" />
              </svg>
              <span>Tiếp tục với Google (Gmail trên trình duyệt)</span>
            </a>
            <p className="text-center text-[11px] text-slate-500">
              Chọn nhanh Gmail có sẵn trên máy — chưa có tài khoản sẽ tự gửi đăng ký chờ duyệt
            </p>
            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-slate-200" />
              <span className="mx-3 shrink-0 text-[11px] font-medium text-slate-400">hoặc dùng mật khẩu</span>
              <div className="flex-grow border-t border-slate-200" />
            </div>
          </div>
        )}

        <div className="mb-5 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => switchMode('login')}
            className={`rounded-lg py-2 text-xs font-bold transition ${
              mode === 'login' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Đăng nhập
          </button>
          <button
            type="button"
            onClick={() => switchMode('register')}
            className={`rounded-lg py-2 text-xs font-bold transition ${
              mode === 'register' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Đăng ký bằng Email
          </button>
        </div>

        {error && (
          <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-center text-xs sm:text-sm font-medium text-rose-700">
            {error}
          </div>
        )}

        {successMsg && (
          <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs sm:text-sm font-medium text-emerald-800">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 mt-0.5" />
            <div>
              <p>{successMsg}</p>
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="mt-2 text-xs font-bold text-blue-700 underline"
              >
                Quay lại trang Đăng nhập
              </button>
            </div>
          </div>
        )}

        {mode === 'login' ? (
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="mb-1.5 ml-1 block text-xs font-semibold text-slate-600">Email hoặc Tên đăng nhập</label>
              <div className="relative">
                <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5">
                  <User className="h-4 w-4 text-slate-400" />
                </div>
                <input
                  type="text"
                  required
                  autoComplete="username"
                  className="w-full rounded-xl border border-slate-200 bg-white py-3 pl-10 pr-4 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  placeholder="email@adsup.vn hoặc tên đăng nhập..."
                  value={username}
                  onChange={e => setUsername(e.target.value)}
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 ml-1 block text-xs font-semibold text-slate-600">Mật khẩu</label>
              <div className="relative">
                <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5">
                  <Lock className="h-4 w-4 text-slate-400" />
                </div>
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  className="w-full rounded-xl border border-slate-200 bg-white py-3 pl-10 pr-4 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  placeholder="••••••••"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-3 text-sm font-bold text-white shadow-lg shadow-blue-500/25 transition hover:bg-blue-700 disabled:opacity-50"
            >
              {loading ? 'Đang đăng nhập…' : (<>Đăng nhập <ArrowRight className="h-4 w-4" /></>)}
            </button>
          </form>
        ) : (
          <form onSubmit={handleRegister} className="space-y-3.5">
            <div>
              <label className="mb-1 ml-1 block text-xs font-semibold text-slate-600">Họ và tên *</label>
              <div className="relative">
                <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5">
                  <User className="h-4 w-4 text-slate-400" />
                </div>
                <input
                  type="text"
                  required
                  className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  placeholder="Nguyễn Văn A"
                  value={fullName}
                  onChange={e => setFullName(e.target.value)}
                />
              </div>
            </div>

            <div>
              <label className="mb-1 ml-1 block text-xs font-semibold text-slate-600">Email đăng nhập *</label>
              <div className="relative">
                <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5">
                  <Mail className="h-4 w-4 text-slate-400" />
                </div>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  placeholder="ten@adsup.vn"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 ml-1 block text-xs font-semibold text-slate-600">Mật khẩu *</label>
                <div className="relative">
                  <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5">
                    <Lock className="h-4 w-4 text-slate-400" />
                  </div>
                  <input
                    type="password"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-3 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                    placeholder="Tối thiểu 8 ký tự"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 ml-1 block text-xs font-semibold text-slate-600">Nhập lại mật khẩu *</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  className="w-full rounded-xl border border-slate-200 bg-white py-2.5 px-3.5 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  placeholder="Nhập lại mật khẩu"
                  value={confirmPassword}
                  onChange={e => setConfirmPassword(e.target.value)}
                />
              </div>
            </div>

            <div>
              <label className="mb-1 ml-1 block text-xs font-semibold text-slate-600">Bộ phận / Ghi chú xin cấp quyền</label>
              <div className="relative">
                <div className="pointer-events-none absolute left-3.5 top-3">
                  <FileText className="h-4 w-4 text-slate-400" />
                </div>
                <input
                  type="text"
                  className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  placeholder="VD: Quản lý kho UK / Kế toán cơ sở..."
                  value={note}
                  onChange={e => setNote(e.target.value)}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3 text-sm font-bold text-white shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-700 disabled:opacity-50"
            >
              {loading ? 'Đang gửi đăng ký…' : (<>Gửi đăng ký chờ duyệt <ArrowRight className="h-4 w-4" /></>)}
            </button>
          </form>
        )}
        <InstallApp />
      </div>
    </div>
  );
}
