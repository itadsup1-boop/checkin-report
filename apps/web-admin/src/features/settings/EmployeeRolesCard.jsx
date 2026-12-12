import { useEffect, useState } from 'react';
import axios from 'axios';
import { Briefcase, Eye, EyeOff, Pencil, Plus, Trash2, Check, X, ShieldAlert } from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL || '/api';

const api = axios.create({ baseURL: API_URL });
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('admin_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export default function EmployeeRolesCard() {
  const [roles, setRoles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editingName, setEditingName] = useState('');
  const [notice, setNotice] = useState(null);

  const showNotice = (type, text) => {
    setNotice({ type, text });
    window.setTimeout(() => setNotice(null), 3500);
  };

  useEffect(() => {
    let cancelled = false;
    api.get('/admin/employee-roles')
      .then((res) => {
        if (!cancelled) {
          setRoles(res.data?.roles || []);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          showNotice('error', err.response?.data?.error || 'Không tải được danh sách chức vụ.');
          setLoading(false);
        }
      });
    return () => { cancelled = true; };
  }, []);

  const reloadRoles = async () => {
    const res = await api.get('/admin/employee-roles');
    setRoles(res.data?.roles || []);
  };

  const handleAdd = async (e) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      await api.post('/admin/employee-roles', { name: trimmed });
      setNewName('');
      await reloadRoles();
      showNotice('success', `Đã thêm chức vụ "${trimmed}" vào form đăng ký.`);
    } catch (err) {
      showNotice('error', err.response?.data?.error || err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleActive = async (role) => {
    setBusy(true);
    try {
      await api.put(`/admin/employee-roles/${role.id}`, { is_active: !role.is_active });
      await reloadRoles();
      showNotice('success', role.is_active
        ? `Đã ẩn chức vụ "${role.name}" khỏi form tự đăng ký.`
        : `Đã bật hiển thị chức vụ "${role.name}" trên form tự đăng ký.`);
    } catch (err) {
      showNotice('error', err.response?.data?.error || err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRename = async (role) => {
    const trimmed = editingName.trim();
    if (!trimmed || trimmed === role.name) {
      setEditingId(null);
      return;
    }
    setBusy(true);
    try {
      await api.put(`/admin/employee-roles/${role.id}`, { name: trimmed });
      setEditingId(null);
      await reloadRoles();
      showNotice('success', `Đã đổi tên thành "${trimmed}".`);
    } catch (err) {
      showNotice('error', err.response?.data?.error || err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (role) => {
    if (!window.confirm(`Xóa chức vụ "${role.name}" khỏi danh sách tự đăng ký?\n(Hồ sơ nhân sự cũ đã đăng ký chức vụ này vẫn được giữ nguyên.)`)) {
      return;
    }
    setBusy(true);
    try {
      await api.delete(`/admin/employee-roles/${role.id}`);
      await reloadRoles();
      showNotice('success', `Đã xóa chức vụ "${role.name}".`);
    } catch (err) {
      showNotice('error', err.response?.data?.error || err.message);
    } finally {
      setBusy(false);
    }
  };

  const activeCount = roles.filter((r) => r.is_active).length;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
            <Briefcase className="h-5 w-5 text-blue-600" />
            Danh mục chức vụ tự đăng ký (Toàn hệ thống)
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Nhân viên khi bấm <b>Đăng ký tài khoản</b> trên Telegram Mini App sẽ chọn từ danh sách đang bật bên dưới ({activeCount}/{roles.length} đang hiển thị).
          </p>
        </div>
      </div>

      {notice && (
        <div className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
          notice.type === 'error'
            ? 'border-rose-200 bg-rose-50 text-rose-700'
            : 'border-emerald-200 bg-emerald-50 text-emerald-700'
        }`}>
          {notice.text}
        </div>
      )}

      <form onSubmit={handleAdd} className="flex flex-col gap-2 sm:flex-row">
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Nhập tên chức vụ mới (VD: Lễ tân, Bác sĩ, Tư vấn viên, Trưởng ca...)"
          maxLength={80}
          className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 focus:bg-white"
        />
        <button
          type="submit"
          disabled={busy || !newName.trim()}
          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          Thêm chức vụ
        </button>
      </form>

      {loading ? (
        <div className="py-4 text-center text-xs text-slate-400">Đang tải danh sách chức vụ...</div>
      ) : (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {roles.map((role) => (
            <div
              key={role.id}
              className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition ${
                role.is_active
                  ? 'border-slate-200 bg-slate-50/70'
                  : 'border-dashed border-slate-200 bg-slate-50/30 opacity-65'
              }`}
            >
              <div className="min-w-0 flex-1">
                {editingId === role.id ? (
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={editingName}
                      onChange={(e) => setEditingName(e.target.value)}
                      autoFocus
                      maxLength={80}
                      className="w-full rounded-lg border border-blue-400 bg-white px-2 py-1 text-xs font-semibold text-slate-900 outline-none"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleSaveRename(role)}
                      className="rounded-lg bg-blue-600 p-1 text-white hover:bg-blue-700"
                      title="Lưu"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="rounded-lg border border-slate-200 bg-white p-1 text-slate-500 hover:bg-slate-100"
                      title="Hủy"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <span className={`truncate text-sm font-semibold ${role.is_active ? 'text-slate-800' : 'text-slate-400 line-through'}`}>
                      {role.name}
                    </span>
                    <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                      role.is_system
                        ? 'bg-slate-200/80 text-slate-600'
                        : 'bg-blue-100 text-blue-700'
                    }`}>
                      {role.is_system ? 'Mặc định' : 'Tự thêm'}
                    </span>
                  </div>
                )}
              </div>

              {editingId !== role.id && (
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleToggleActive(role)}
                    className={`rounded-lg p-1.5 transition ${
                      role.is_active
                        ? 'text-emerald-600 hover:bg-emerald-50'
                        : 'text-slate-400 hover:bg-slate-100'
                    }`}
                    title={role.is_active ? 'Đang hiện trên form đăng ký (bấm để ẩn)' : 'Đang ẩn (bấm để hiện lại)'}
                  >
                    {role.is_active ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setEditingId(role.id);
                      setEditingName(role.name);
                    }}
                    className="rounded-lg p-1.5 text-slate-500 hover:bg-blue-50 hover:text-blue-600"
                    title="Đổi tên chức vụ"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleDelete(role)}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    title="Xóa chức vụ"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <p className="flex items-center gap-1.5 text-[11px] text-slate-400">
        <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-500" />
        Admin có thể thêm, sửa tên, ẩn/hiện hoặc xóa tất cả các chức vụ (hồ sơ nhân sự cũ vẫn giữ nguyên). Chỉ chặn thêm vai trò quản trị hệ thống (Admin) vào form tự đăng ký.
      </p>
    </section>
  );
}
