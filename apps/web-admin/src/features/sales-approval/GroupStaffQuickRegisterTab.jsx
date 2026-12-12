import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { CheckSquare, Pencil, Save, ShieldCheck, Trash2, UserPlus, X } from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL || '/api';
const authCfg = (extra = {}) => {
  const token = localStorage.getItem('admin_token') || '';
  return { ...extra, headers: { ...(extra.headers || {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) } };
};

const POSITIONS = ['Tư vấn', 'KTV', 'Bác sĩ', 'Lễ tân', 'CSKH', 'Kế toán', 'Quản lý', 'Nhân viên'];

const ROLE_OPTIONS = [
  { value: 'PENDING', label: '⏳ Chờ phân quyền', cls: 'border-amber-300 bg-amber-50 text-amber-800' },
  { value: 'REPORTER', label: '📝 Nhân viên báo cáo', cls: 'border-blue-300 bg-blue-50 text-blue-800' },
  { value: 'APPROVER', label: '✅ Người xét duyệt', cls: 'border-emerald-300 bg-emerald-50 text-emerald-800' },
  { value: 'VIEWER', label: '👁️ Chỉ xem', cls: 'border-slate-300 bg-slate-100 text-slate-600' },
  { value: 'BLOCKED', label: '⛔ Khóa tài khoản', cls: 'border-rose-300 bg-rose-50 text-rose-700' }
];

function emptyStaff(groupId = '') {
  return {
    id: null,
    group_id: groupId,
    full_name: '',
    telegram_id: '',
    employee_code: '',
    department: 'Cơ sở',
    position: 'Tư vấn'
  };
}

export default function GroupStaffQuickRegisterTab({ groups, forcedGroupId = '' }) {
  const [selectedGroupId, setSelectedGroupId] = useState(forcedGroupId || groups[0]?.id || '');
  const [groupMembers, setGroupMembers] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkPosition, setBulkPosition] = useState('');
  const [bulkRole, setBulkRole] = useState('REPORTER');
  const [employees, setEmployees] = useState([]);
  const [form, setForm] = useState(() => emptyStaff(forcedGroupId || groups[0]?.id || ''));
  const [busy, setBusy] = useState(false);
  const [savingId, setSavingId] = useState('');
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (forcedGroupId) {
      setSelectedGroupId(forcedGroupId);
      setForm(prev => ({ ...prev, group_id: forcedGroupId }));
      return;
    }
    if (!selectedGroupId && groups.length > 0) {
      const preferred = groups.find(g => g.bot_role === 'customer') || groups[0];
      setSelectedGroupId(preferred.id);
      setForm(prev => ({ ...prev, group_id: preferred.id }));
    }
  }, [groups, selectedGroupId, forcedGroupId]);

  const loadData = useCallback(async () => {
    try {
      const [empRes, memRes] = await Promise.all([
        axios.get(`${API_URL}/admin/sales-staff`, authCfg({ params: selectedGroupId ? { group_id: selectedGroupId } : {} })),
        selectedGroupId
          ? axios.get(`${API_URL}/admin/sales-staff/group-members`, authCfg({ params: { group_id: selectedGroupId } }))
          : Promise.resolve({ data: { members: [] } })
      ]);
      setEmployees(empRes.data?.employees || []);
      setGroupMembers((memRes.data?.members || []).map(m => ({
        ...m,
        display_name: m.display_name || m.full_name || '',
        position: m.position || 'Nhân viên',
        role: m.role || 'PENDING'
      })));
      setSelectedIds([]);
    } catch { /* ignore */ }
  }, [selectedGroupId]);

  useEffect(() => { loadData(); }, [loadData]);

  const notify = text => {
    setMsg(text);
    setTimeout(() => setMsg(''), 4000);
  };

  const patchMemberLocal = (telegramId, patch) => {
    setGroupMembers(prev => prev.map(m => (m.telegram_id === telegramId ? { ...m, ...patch } : m)));
  };

  const toggleSelect = tgId => {
    setSelectedIds(prev => (prev.includes(tgId) ? prev.filter(id => id !== tgId) : [...prev, tgId]));
  };

  const allSelected = groupMembers.length > 0 && selectedIds.length === groupMembers.length;
  const toggleSelectAll = () => {
    setSelectedIds(allSelected ? [] : groupMembers.map(m => m.telegram_id));
  };

  const handleSaveMemberRole = async member => {
    setSavingId(member.telegram_id);
    try {
      await axios.put(`${API_URL}/admin/sales-staff/group-members/role`, {
        group_id: selectedGroupId,
        telegram_id: member.telegram_id,
        username: member.username,
        full_name: member.full_name,
        display_name: member.display_name,
        position: member.position,
        role: member.role
      }, authCfg());
      notify(`Đã lưu & duyệt cho ${member.display_name || member.full_name || member.telegram_id} (${member.position})!`);
      await loadData();
    } catch (err) {
      notify(`Lỗi lưu: ${err.response?.data?.message || err.message}`);
    } finally {
      setSavingId('');
    }
  };

  const handleScanMembers = async () => {
    if (!selectedGroupId) return;
    setBusy(true);
    try {
      const res = await axios.post(`${API_URL}/admin/sales-staff/group-members/scan`, { group_id: selectedGroupId }, authCfg());
      const removed = res.data?.removed || 0;
      notify(
        `Đã quét xong: tìm thấy ${res.data?.found || 0} thành viên đang trong nhóm`
        + (removed > 0 ? ` · đã tự động gỡ ${removed} thành viên đã rời/bị xóa khỏi nhóm!` : '!')
      );
      await loadData();
    } catch (err) {
      notify(`Lỗi quét thành viên: ${err.response?.data?.message || err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleBulkApprove = async () => {
    if (selectedIds.length === 0) return;
    setBusy(true);
    try {
      const chosen = groupMembers.filter(m => selectedIds.includes(m.telegram_id));
      await axios.post(`${API_URL}/admin/sales-staff/group-members/bulk`, {
        group_id: selectedGroupId,
        members: chosen,
        role: bulkRole,
        position: bulkPosition || undefined
      }, authCfg());
      notify(`Đã duyệt & đăng ký thành công ${chosen.length} thành viên! Nhân sự không cần tự đăng ký nữa.`);
      await loadData();
    } catch (err) {
      notify(`Lỗi duyệt hàng loạt: ${err.response?.data?.message || err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteMembers = async tgIds => {
    if (!tgIds.length || !window.confirm(`Xóa ${tgIds.length} thành viên đã chọn khỏi nhóm này?`)) return;
    setBusy(true);
    try {
      await axios.delete(`${API_URL}/admin/sales-staff/group-members`, authCfg({
        data: { group_id: selectedGroupId, telegram_ids: tgIds }
      }));
      notify(`Đã xóa ${tgIds.length} thành viên khỏi nhóm.`);
      await loadData();
    } catch (err) {
      notify(`Lỗi xóa: ${err.response?.data?.message || err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async e => {
    e.preventDefault();
    setBusy(true);
    try {
      const payload = { ...form, group_id: form.group_id || selectedGroupId };
      if (form.id) {
        await axios.put(`${API_URL}/admin/sales-staff/${form.id}`, payload, authCfg());
        notify('Đã cập nhật thông tin nhân sự!');
      } else {
        await axios.post(`${API_URL}/admin/sales-staff`, payload, authCfg());
        notify('Đã thêm & đăng ký nhân sự vào nhóm!');
      }
      setForm(emptyStaff(selectedGroupId));
      await loadData();
    } catch (err) {
      notify(`Lỗi: ${err.response?.data?.message || err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleEdit = emp => {
    setForm({
      id: emp.id,
      group_id: emp.group_id || selectedGroupId,
      full_name: emp.full_name || '',
      telegram_id: emp.telegram_id || '',
      employee_code: emp.employee_code || '',
      department: emp.department || 'Cơ sở',
      position: emp.position || 'Tư vấn'
    });
  };

  const handleDelete = async id => {
    if (!window.confirm('Ngừng kích hoạt tài khoản nhân sự này?')) return;
    try {
      await axios.delete(`${API_URL}/admin/sales-staff/${id}`, authCfg());
      notify('Đã gỡ nhân sự.');
      await loadData();
    } catch (err) {
      notify(`Lỗi: ${err.response?.data?.message || err.message}`);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs leading-5 text-amber-950">
        <b>Đăng ký & duyệt thành viên theo lựa chọn:</b> Tích chọn các nick cần duyệt (hoặc sửa từng dòng), gán <b>Tên thật</b>, <b>Vị trí</b> và <b>Quyền hạn</b> rồi bấm <b>Duyệt & Đăng ký</b> — nhân sự được duyệt sẽ điền form ngay mà không cần tự đăng ký!
      </div>

      {msg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-medium text-emerald-800">{msg}</div>
      )}

      {/* Bảng tích chọn duyệt / phân quyền / gán tên & vị trí theo nick Telegram */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-blue-600" />
            <h3 className="text-sm font-bold text-slate-900">Thành viên trong nhóm Telegram ({groupMembers.length})</h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!forcedGroupId && (
              <select
                value={selectedGroupId}
                onChange={e => {
                  setSelectedGroupId(e.target.value);
                  setForm(p => ({ ...p, group_id: e.target.value }));
                }}
                className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-semibold"
              >
                {groups.map(g => <option key={g.id} value={g.id}>{g.group_name}</option>)}
              </select>
            )}
            <button
              type="button"
              disabled={busy || !selectedGroupId}
              onClick={handleScanMembers}
              className="rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              🔄 Quét thành viên từ Telegram
            </button>
          </div>
        </div>

        {/* Thanh thao tác hàng loạt khi tích chọn */}
        {selectedIds.length > 0 && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50/80 px-3 py-2">
            <span className="text-xs font-bold text-blue-900">Đã tích chọn {selectedIds.length} thành viên</span>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={bulkPosition}
                onChange={e => setBulkPosition(e.target.value)}
                className="rounded-lg border border-blue-200 bg-white px-2.5 py-1 text-xs font-medium"
              >
                <option value="">Giữ vị trí từng dòng</option>
                {POSITIONS.map(p => <option key={p} value={p}>Vị trí: {p}</option>)}
              </select>
              <select
                value={bulkRole}
                onChange={e => setBulkRole(e.target.value)}
                className="rounded-lg border border-blue-200 bg-white px-2.5 py-1 text-xs font-semibold"
              >
                {ROLE_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={handleBulkApprove}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <CheckSquare className="h-3.5 w-3.5" /> Duyệt & Đăng ký đã chọn
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleDeleteMembers(selectedIds)}
                className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
              >
                <Trash2 className="h-3.5 w-3.5" /> Xóa đã chọn
              </button>
            </div>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 text-[11px] font-bold uppercase text-slate-500">
              <tr>
                <th className="w-9 px-3 py-2.5">
                  <input type="checkbox" checked={allSelected} onChange={toggleSelectAll} className="h-4 w-4 rounded accent-blue-600" />
                </th>
                <th className="px-3 py-2.5">Nick Telegram gốc</th>
                <th className="px-3 py-2.5">Tên nhân sự thực tế</th>
                <th className="px-3 py-2.5">Vị trí / Vai trò</th>
                <th className="px-3 py-2.5">Quyền trong nhóm</th>
                <th className="px-3 py-2.5 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {groupMembers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-slate-400">
                    Chưa có nick nào trong nhóm này. Bấm nút "Đăng Ký & Phân Quyền Thành Viên" trong nhóm Telegram hoặc chờ thành viên nhắn tin.
                  </td>
                </tr>
              ) : groupMembers.map(m => {
                const roleMeta = ROLE_OPTIONS.find(r => r.value === m.role) || ROLE_OPTIONS[0];
                const checked = selectedIds.includes(m.telegram_id);
                return (
                  <tr key={m.telegram_id} className={checked ? 'bg-blue-50/40' : 'hover:bg-slate-50/70'}>
                    <td className="px-3 py-2">
                      <input type="checkbox" checked={checked} onChange={() => toggleSelect(m.telegram_id)} className="h-4 w-4 rounded accent-blue-600" />
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-semibold text-slate-800">{m.full_name || '—'}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {m.username ? `@${m.username} · ` : ''}{m.telegram_id}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <input
                        value={m.display_name || ''}
                        onChange={e => patchMemberLocal(m.telegram_id, { display_name: e.target.value })}
                        placeholder="Nhập tên thật..."
                        className="w-40 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <select
                        value={m.position || 'Nhân viên'}
                        onChange={e => patchMemberLocal(m.telegram_id, { position: e.target.value })}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium"
                      >
                        {POSITIONS.map(p => <option key={p} value={p}>{p}</option>)}
                      </select>
                    </td>
                    <td className="px-3 py-2">
                      <select
                        value={m.role || 'PENDING'}
                        onChange={e => patchMemberLocal(m.telegram_id, { role: e.target.value })}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${roleMeta.cls}`}
                      >
                        {ROLE_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                      </select>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={savingId === m.telegram_id}
                          onClick={() => handleSaveMemberRole(m)}
                          className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                        >
                          <Save className="h-3.5 w-3.5" /> Lưu
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDeleteMembers([m.telegram_id])}
                          className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-50"
                          title="Xóa thành viên khỏi nhóm"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Form thêm thủ công nhân sự */}
      <form onSubmit={handleSubmit} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">
            {form.id ? 'Sửa hồ sơ nhân sự' : 'Thêm thủ công nhân sự mới vào nhóm'}
          </h3>
          {form.id && (
            <button type="button" onClick={() => setForm(emptyStaff(selectedGroupId))} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-800">
              <X className="h-3.5 w-3.5" /> Hủy sửa
            </button>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <input
            required
            value={form.full_name}
            onChange={e => setForm(p => ({ ...p, full_name: e.target.value }))}
            placeholder="Họ tên nhân viên *"
            className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
          />
          <input
            value={form.telegram_id}
            onChange={e => setForm(p => ({ ...p, telegram_id: e.target.value }))}
            placeholder="Telegram ID (tuỳ chọn)"
            className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
          />
          <input
            value={form.employee_code}
            onChange={e => setForm(p => ({ ...p, employee_code: e.target.value }))}
            placeholder="Mã NV (tự tạo nếu trống)"
            className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
          />
          <select
            value={form.position}
            onChange={e => setForm(p => ({ ...p, position: e.target.value }))}
            className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
          >
            {POSITIONS.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700"
          >
            <UserPlus className="h-4 w-4" /> {form.id ? 'Lưu sửa' : 'Thêm nhân sự'}
          </button>
        </div>
      </form>

      {/* Danh sách nhân sự đã kích hoạt */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
        <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
          <thead className="bg-slate-50 text-[11px] font-bold uppercase text-slate-500">
            <tr>
              <th className="px-3 py-3">Mã NV</th>
              <th className="px-3 py-3">Họ tên</th>
              <th className="px-3 py-3">Telegram ID</th>
              <th className="px-3 py-3">Vị trí / Phòng</th>
              <th className="px-3 py-3 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {employees.length === 0 ? (
              <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-400">Chưa có nhân sự nào trong nhóm này.</td></tr>
            ) : employees.map(emp => (
              <tr key={emp.id} className="hover:bg-slate-50">
                <td className="px-3 py-2.5 font-mono text-slate-600">{emp.employee_code}</td>
                <td className="px-3 py-2.5 font-semibold text-slate-900">{emp.full_name}</td>
                <td className="px-3 py-2.5 font-mono text-slate-600">{emp.telegram_id || '—'}</td>
                <td className="px-3 py-2.5 text-slate-600">{emp.position} · {emp.department}</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right">
                  <button type="button" onClick={() => handleEdit(emp)} className="rounded-lg p-1.5 text-blue-600 hover:bg-blue-50" title="Sửa">
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button type="button" onClick={() => handleDelete(emp.id)} className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50" title="Gỡ">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
