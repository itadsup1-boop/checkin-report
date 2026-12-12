import { useCallback, useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import {
  UserPlus,
  Shield,
  Trash2,
  Edit,
  X,
  CheckSquare,
  Square,
  CheckCircle2,
  Clock,
  Ban,
  Mail
} from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL || '/api';
const WAREHOUSE_ACCOUNTANT_ROLE = 'WAREHOUSE_ACCOUNTANT';
const RETAIL_MANAGER_ROLE = 'RETAIL_MANAGER';

const PERMISSION_MODULES = [
  {
    key: 'dashboard',
    label: '1. Tổng quan',
    items: [{ id: 'dashboard', label: 'Tổng quan' }]
  },
  {
    key: 'staff',
    label: '2. Nhân sự',
    items: [{ id: 'staff', label: 'Nhân sự' }]
  },
  {
    key: 'branch-report',
    label: '3. Cơ sở',
    items: [{ id: 'branch-report', label: 'Báo cáo cơ sở' }]
  },
  {
    key: 'warehouse',
    label: '4. Kho vận',
    items: [
      { id: 'warehouse-report', label: 'Báo cáo kho' },
      { id: 'warehouse', label: 'Mẫu dịch vụ kho' },
      { id: 'warehouse-config', label: 'Quản lý sản phẩm / Cấu hình kho' },
      { id: 'warehouse-pricing', label: 'Xem & Nhập đơn giá kho (chỉ Web Admin)' }
    ]
  },
  {
    key: 'accounting',
    label: '5. Kế toán',
    items: [{ id: 'accounting', label: 'Kế toán tổng hợp' }]
  },
  {
    key: 'attendance',
    label: '6. Check in / Công tác / Lịch',
    items: [
      { id: 'checkins', label: 'Check in' },
      { id: 'retail', label: 'Check-in thị trường' },
      { id: 'schedules', label: 'Lịch làm việc' },
      { id: 'leave', label: 'Nghỉ phép & Quỹ phép' },
      { id: 'holidays', label: 'Ngày nghỉ công ty' }
    ]
  },
  {
    key: 'settings',
    label: '7. Cấu hình nhóm',
    items: [{ id: 'settings', label: 'Cấu hình nhóm' }]
  },
  {
    key: 'penalties',
    label: '8. Phạt / Thưởng',
    items: [{ id: 'penalties', label: 'Danh mục phạt' }]
  },
  {
    key: 'sales',
    label: '9. Doanh số & Bảo mật KH',
    items: [
      { id: 'sales-approval', label: 'Xét duyệt Doanh số & Hồ sơ KH' },
      { id: 'telesale', label: 'Báo cáo Telesale / Ads' },
      { id: 'customer-phone-view-all', label: 'View All SĐT khách hàng & Xuất Excel full thông tin KH' }
    ]
  }
];

const ALL_PERMISSION_ITEMS = PERMISSION_MODULES.flatMap(m => m.items);
const ALL_MODULE_TAB_IDS = ALL_PERMISSION_ITEMS.map(i => i.id);
const TAB_LABEL_BY_ID = Object.fromEntries(ALL_PERMISSION_ITEMS.map(i => [i.id, i.label]));

function statusBadge(admin) {
  const st = String(admin.approval_status || 'APPROVED').toUpperCase();
  if (st === 'PENDING') {
    return { label: 'Chờ duyệt', cls: 'border-amber-200 bg-amber-50 text-amber-700', icon: Clock };
  }
  if (st === 'REJECTED' || admin.is_active === false) {
    return { label: 'Đã khóa / Từ chối', cls: 'border-rose-200 bg-rose-50 text-rose-700', icon: Ban };
  }
  return { label: 'Đang hoạt động', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700', icon: CheckCircle2 };
}

function roleLabel(role) {
  if (role === 'SUPER_ADMIN') return 'Super Admin';
  if (role === WAREHOUSE_ACCOUNTANT_ROLE) return 'Kế toán kho';
  if (role === RETAIL_MANAGER_ROLE) return 'Quản lý thị trường';
  return 'Admin phân quyền';
}

export default function AdminManagement({ groups = [] }) {
  const [admins, setAdmins] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editingAdmin, setEditingAdmin] = useState(null);
  const [toast, setToast] = useState(null);

  const [formData, setFormData] = useState({
    username: '',
    email: '',
    password: '',
    full_name: '',
    role: 'ADMIN',
    approval_status: 'APPROVED',
    is_active: true,
    allowed_tabs: [...ALL_MODULE_TAB_IDS],
    assigned_groups: []
  });

  const assignableGroups = formData.role === WAREHOUSE_ACCOUNTANT_ROLE
    ? groups.filter(group => group.bot_role === 'warehouse')
    : formData.role === RETAIL_MANAGER_ROLE
      ? groups.filter(group => group.bot_role === 'retail_checkin')
      : groups;

  const fetchAdmins = useCallback(async () => {
    setLoading(true);
    try {
      const res = await axios.get(`${API_URL}/admin/accounts`);
      setAdmins(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error('Lỗi khi tải danh sách admin:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const requestId = window.setTimeout(fetchAdmins, 0);
    return () => window.clearTimeout(requestId);
  }, [fetchAdmins]);

  const showToastMsg = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  const pendingAdmins = useMemo(
    () => admins.filter(a => String(a.approval_status || 'APPROVED').toUpperCase() === 'PENDING'),
    [admins]
  );

  const handleOpenAdd = () => {
    setEditingAdmin(null);
    setFormData({
      username: '',
      email: '',
      password: '',
      full_name: '',
      role: 'ADMIN',
      approval_status: 'APPROVED',
      is_active: true,
      allowed_tabs: [...ALL_MODULE_TAB_IDS],
      assigned_groups: []
    });
    setShowModal(true);
  };

  const handleOpenEdit = (admin, approveMode = false) => {
    setEditingAdmin(admin);
    const currentTabs = Array.isArray(admin.allowed_tabs)
      ? (approveMode && admin.allowed_tabs.length === 0 ? ['dashboard'] : admin.allowed_tabs)
      : [...ALL_MODULE_TAB_IDS];

    setFormData({
      username: admin.username,
      email: admin.email || (String(admin.username || '').includes('@') ? admin.username : ''),
      password: '',
      full_name: admin.full_name || '',
      role: admin.role || 'ADMIN',
      approval_status: approveMode ? 'APPROVED' : (admin.approval_status || 'APPROVED'),
      is_active: approveMode ? true : (admin.is_active !== false),
      allowed_tabs: currentTabs,
      assigned_groups: admin.assigned_groups || []
    });
    setShowModal(true);
  };

  const handleQuickReject = async (admin) => {
    if (!window.confirm(`Từ chối yêu cầu đăng ký của ${admin.full_name || admin.username}?`)) return;
    try {
      await axios.put(`${API_URL}/admin/accounts/${admin.id}`, {
        full_name: admin.full_name || admin.username,
        email: admin.email || admin.username,
        role: admin.role || 'ADMIN',
        approval_status: 'REJECTED',
        is_active: false,
        allowed_tabs: [],
        assigned_groups: []
      });
      showToastMsg(`Đã từ chối tài khoản ${admin.full_name || admin.username}.`);
      fetchAdmins();
    } catch (err) {
      alert(err.response?.data?.message || err.message);
    }
  };

  const isModuleSelected = (mod) => mod.items.every(i => formData.allowed_tabs.includes(i.id));

  const toggleModule = (mod) => {
    setFormData(prev => {
      const current = new Set(prev.allowed_tabs || []);
      const allOn = mod.items.every(i => current.has(i.id));
      if (allOn) {
        for (const i of mod.items) current.delete(i.id);
      } else {
        for (const i of mod.items) current.add(i.id);
      }
      return { ...prev, allowed_tabs: Array.from(current) };
    });
  };

  const toggleSingleTab = (tabId) => {
    setFormData(prev => {
      const current = new Set(prev.allowed_tabs || []);
      if (current.has(tabId)) current.delete(tabId);
      else current.add(tabId);
      return { ...prev, allowed_tabs: Array.from(current) };
    });
  };

  const toggleAllModules = () => {
    setFormData(prev => {
      const allSelected = ALL_MODULE_TAB_IDS.every(id => (prev.allowed_tabs || []).includes(id));
      return { ...prev, allowed_tabs: allSelected ? [] : [...ALL_MODULE_TAB_IDS] };
    });
  };

  const handleToggleGroup = (groupId) => {
    setFormData(prev => {
      const current = prev.assigned_groups || [];
      return current.includes(groupId)
        ? { ...prev, assigned_groups: current.filter(g => g !== groupId) }
        : { ...prev, assigned_groups: [...current, groupId] };
    });
  };

  const handleSelectAllGroups = () => {
    const allGroupIds = assignableGroups.map(g => g.telegram_group_id);
    if (formData.assigned_groups.length === allGroupIds.length) {
      setFormData(prev => ({ ...prev, assigned_groups: [] }));
    } else {
      setFormData(prev => ({ ...prev, assigned_groups: allGroupIds }));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (formData.approval_status === 'APPROVED') {
      if (formData.role === WAREHOUSE_ACCOUNTANT_ROLE && !formData.assigned_groups.length) {
        alert('Kế toán kho phải được gán ít nhất một nhóm Quản lý kho.');
        return;
      }
      if (formData.role === RETAIL_MANAGER_ROLE && !formData.assigned_groups.length) {
        alert('Quản lý thị trường phải được gán ít nhất một nhóm Check-in thị trường.');
        return;
      }
      if (formData.role === 'ADMIN' && (!formData.allowed_tabs || formData.allowed_tabs.length === 0)) {
        alert('Vui lòng chọn ít nhất 1 danh mục quản trị cho tài khoản này.');
        return;
      }
    }

    const payload = {
      ...formData,
      email: formData.email.trim().toLowerCase() || (formData.username.includes('@') ? formData.username.trim().toLowerCase() : ''),
      allowed_tabs: formData.role === 'SUPER_ADMIN' ? null : formData.allowed_tabs
    };

    try {
      if (editingAdmin) {
        await axios.put(`${API_URL}/admin/accounts/${editingAdmin.id}`, payload);
        showToastMsg('✅ Đã lưu phân quyền & trạng thái tài khoản!');
      } else {
        await axios.post(`${API_URL}/admin/accounts`, payload);
        showToastMsg('✅ Đã tạo tài khoản quản trị mới!');
      }
      setShowModal(false);
      fetchAdmins();
    } catch (err) {
      alert('Lỗi: ' + (err.response?.data?.message || err.message));
    }
  };

  const handleDelete = async (admin) => {
    if (!window.confirm(`Xóa vĩnh viễn tài khoản "${admin.full_name || admin.username}"?`)) return;
    try {
      await axios.delete(`${API_URL}/admin/accounts/${admin.id}`);
      showToastMsg('✅ Đã xóa tài khoản!');
      fetchAdmins();
    } catch (err) {
      alert('Lỗi: ' + (err.response?.data?.message || err.message));
    }
  };

  return (
    <div className="space-y-5">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-xl bg-slate-900 px-4 py-3 text-sm font-medium text-white shadow-xl">
          {toast}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-blue-100 p-2.5 text-blue-700">
            <Shield className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Tài khoản & Phân quyền</h1>
            <p className="text-xs sm:text-sm text-slate-500">
              Duyệt nhân viên đăng ký bằng Email, cấp quyền chi tiết theo từng danh mục (1→9) và từng nhóm Telegram.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleOpenAdd}
          className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-xs sm:text-sm font-bold text-white shadow-sm hover:bg-blue-700"
        >
          <UserPlus className="h-4 w-4" />
          Tạo tài khoản mới
        </button>
      </div>

      {/* PENDING EMAIL REGISTRATIONS */}
      {pendingAdmins.length > 0 && (
        <section className="rounded-2xl border border-amber-300 bg-amber-50/70 p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-bold text-amber-900">
              <Clock className="h-4 w-4 text-amber-600" />
              Yêu cầu đăng ký bằng Email chờ duyệt ({pendingAdmins.length})
            </h2>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {pendingAdmins.map(admin => (
              <div key={admin.id} className="flex flex-col justify-between gap-3 rounded-xl border border-amber-200 bg-white p-4 shadow-2xs">
                <div>
                  <p className="text-sm font-bold text-slate-900">{admin.full_name || admin.username}</p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-blue-700">
                    <Mail className="h-3.5 w-3.5" />
                    {admin.email || admin.username}
                  </p>
                  {admin.registration_note && (
                    <p className="mt-1.5 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs text-slate-600">
                      Ghi chú: {admin.registration_note}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenEdit(admin, true)}
                    className="flex-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                  >
                    Duyệt & Cấp quyền
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickReject(admin)}
                    className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-100"
                  >
                    Từ chối
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ACCOUNTS TABLE */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 px-5 py-3.5 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">Danh sách tài khoản ({admins.length})</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="border-b border-slate-100 bg-slate-50 text-[11px] uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Tài khoản / Email</th>
                <th className="px-4 py-3">Vai trò</th>
                <th className="px-4 py-3">Trạng thái</th>
                <th className="px-4 py-3">Quyền danh mục & Nhóm</th>
                <th className="px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-400">Đang tải danh sách…</td></tr>
              ) : admins.map(admin => {
                const badge = statusBadge(admin);
                const BadgeIcon = badge.icon;
                return (
                  <tr key={admin.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <p className="font-bold text-slate-900">{admin.full_name || admin.username}</p>
                      <p className="text-xs text-slate-500">{admin.email || admin.username}</p>
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
                        {roleLabel(admin.role)}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${badge.cls}`}>
                        <BadgeIcon className="h-3 w-3" />
                        {badge.label}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {admin.role === 'SUPER_ADMIN' ? (
                        <p className="font-semibold text-blue-700">Toàn bộ danh mục & nhóm</p>
                      ) : Array.isArray(admin.allowed_tabs) ? (
                        <div className="flex flex-wrap gap-1 max-w-[260px]">
                          {admin.allowed_tabs.length === 0 ? (
                            <span className="text-rose-600 font-semibold">Chưa cấp danh mục nào</span>
                          ) : (
                            admin.allowed_tabs.map(tid => (
                              <span key={tid} className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700">
                                {TAB_LABEL_BY_ID[tid] || tid}
                              </span>
                            ))
                          )}
                        </div>
                      ) : (
                        <p className="font-semibold text-slate-800">Mặc định theo vai trò</p>
                      )}
                      <p className="mt-1 text-[11px] text-slate-500">
                        Nhóm: {admin.role === 'SUPER_ADMIN' ? 'Tất cả nhóm' : `${(admin.assigned_groups || []).length} nhóm`}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {String(admin.approval_status || '').toUpperCase() === 'PENDING' && (
                        <button
                          type="button"
                          onClick={() => handleOpenEdit(admin, true)}
                          className="mr-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                        >
                          Duyệt & Cấp quyền
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleOpenEdit(admin, false)}
                        className="mr-1.5 inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                        title="Thêm / sửa danh mục được phân quyền"
                      >
                        <Edit className="h-3.5 w-3.5" />
                        Sửa quyền
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(admin)}
                        className="rounded-lg border border-rose-200 bg-rose-50 p-1.5 text-rose-600 hover:bg-rose-100"
                        title="Xóa tài khoản"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* ADD / EDIT / APPROVE MODAL */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-4 overflow-y-auto">
          <div className="my-auto w-full max-w-2xl rounded-2xl bg-white shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3 className="text-base font-bold text-slate-900">
                {editingAdmin ? `Phân quyền & duyệt: ${editingAdmin.full_name || editingAdmin.username}` : 'Tạo tài khoản quản trị mới'}
              </h3>
              <button type="button" onClick={() => setShowModal(false)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="max-h-[80dvh] overflow-y-auto p-5 space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">Tên đăng nhập *</label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(editingAdmin)}
                    value={formData.username}
                    onChange={e => setFormData({ ...formData, username: e.target.value, email: e.target.value.includes('@') ? e.target.value : formData.email })}
                    placeholder="lan@adsup.vn"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">Email đăng nhập (có thể sửa)</label>
                  <input
                    type="email"
                    value={formData.email}
                    onChange={e => setFormData({ ...formData, email: e.target.value })}
                    placeholder="ten@gmail.com"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">Họ và tên *</label>
                  <input
                    type="text"
                    required
                    value={formData.full_name}
                    onChange={e => setFormData({ ...formData, full_name: e.target.value })}
                    placeholder="Nguyễn Thị Lan"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">
                    {editingAdmin ? 'Đổi mật khẩu (bỏ trống nếu giữ nguyên)' : 'Mật khẩu *'}
                  </label>
                  <input
                    type="password"
                    required={!editingAdmin}
                    value={formData.password}
                    onChange={e => setFormData({ ...formData, password: e.target.value })}
                    placeholder="Tối thiểu 8 ký tự"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">Vai trò</label>
                  <select
                    value={formData.role}
                    onChange={e => setFormData({ ...formData, role: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium"
                  >
                    <option value="ADMIN">Admin phân quyền (Tùy chọn mục)</option>
                    <option value={WAREHOUSE_ACCOUNTANT_ROLE}>Kế toán kho</option>
                    <option value={RETAIL_MANAGER_ROLE}>Quản lý thị trường</option>
                    <option value="SUPER_ADMIN">Super Admin (Toàn quyền)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">Trạng thái duyệt</label>
                  <select
                    value={formData.approval_status}
                    onChange={e => setFormData({
                      ...formData,
                      approval_status: e.target.value,
                      is_active: e.target.value === 'APPROVED'
                    })}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium"
                  >
                    <option value="APPROVED">✅ Đã duyệt & Hoạt động</option>
                    <option value="PENDING">⏳ Chờ duyệt</option>
                    <option value="REJECTED">🚫 Khóa / Từ chối</option>
                  </select>
                </div>
              </div>

              {/* PER-MODULE & SUB-ITEM MENU PERMISSIONS */}
              {formData.role === 'ADMIN' && (
                <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-blue-900">
                      Thêm / sửa danh mục được phân quyền ({formData.allowed_tabs.length}/{ALL_MODULE_TAB_IDS.length} mục)
                    </span>
                    <button
                      type="button"
                      onClick={toggleAllModules}
                      className="text-xs font-bold text-blue-600 hover:underline"
                    >
                      {ALL_MODULE_TAB_IDS.every(id => formData.allowed_tabs.includes(id)) ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
                    </button>
                  </div>
                  <div className="space-y-2">
                    {PERMISSION_MODULES.map(mod => {
                      const allChecked = isModuleSelected(mod);
                      return (
                        <div key={mod.key} className="rounded-lg border border-slate-200 bg-white p-2.5">
                          <button
                            type="button"
                            onClick={() => toggleModule(mod)}
                            className="flex w-full items-center gap-2 text-left text-xs font-bold text-slate-800"
                          >
                            {allChecked
                              ? <CheckSquare className="h-4 w-4 shrink-0 text-blue-600" />
                              : <Square className="h-4 w-4 shrink-0 text-slate-400" />}
                            <span>{mod.label}</span>
                          </button>
                          {mod.items.length > 1 && (
                            <div className="mt-2 ml-6 flex flex-wrap gap-1.5">
                              {mod.items.map(sub => {
                                const subChecked = formData.allowed_tabs.includes(sub.id);
                                return (
                                  <button
                                    key={sub.id}
                                    type="button"
                                    onClick={() => toggleSingleTab(sub.id)}
                                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition ${
                                      subChecked
                                        ? 'border-blue-500 bg-blue-600 text-white'
                                        : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                                    }`}
                                  >
                                    {subChecked ? <CheckSquare className="h-3 w-3" /> : <Square className="h-3 w-3 text-slate-400" />}
                                    {sub.label}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* ASSIGNED TELEGRAM GROUPS */}
              {formData.role !== 'SUPER_ADMIN' && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-700">
                      Phân quyền nhóm Telegram ({formData.assigned_groups.length}/{assignableGroups.length})
                    </span>
                    <button
                      type="button"
                      onClick={handleSelectAllGroups}
                      className="text-xs font-bold text-blue-600 hover:underline"
                    >
                      {formData.assigned_groups.length === assignableGroups.length ? 'Bỏ chọn tất cả' : 'Chọn tất cả nhóm'}
                    </button>
                  </div>
                  <div className="grid max-h-44 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
                    {assignableGroups.map(group => {
                      const checked = formData.assigned_groups.includes(group.telegram_group_id);
                      return (
                        <button
                          key={group.telegram_group_id}
                          type="button"
                          onClick={() => handleToggleGroup(group.telegram_group_id)}
                          className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs font-medium transition ${
                            checked
                              ? 'border-emerald-500 bg-emerald-50 text-emerald-800'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {checked ? <CheckSquare className="h-3.5 w-3.5 shrink-0 text-emerald-600" /> : <Square className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
                          <span className="truncate">{group.group_name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-blue-600 px-5 py-2 text-xs font-bold text-white shadow-sm hover:bg-blue-700"
                >
                  {editingAdmin ? 'Lưu & Áp dụng quyền' : 'Tạo tài khoản'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
