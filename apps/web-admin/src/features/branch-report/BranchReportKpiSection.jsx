import { useState } from 'react';
import axios from 'axios';
import { Eye, Pencil, Plus, Save, Trash2, X, ShieldCheck } from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL || '/api';

const api = axios.create({ baseURL: API_URL });
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('admin_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

function formatMoney(v) {
  return `${Math.round(Number(v) || 0).toLocaleString('vi-VN')}đ`;
}

function formatNum(v) {
  return (Math.round((Number(v) || 0) * 100) / 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
}

function slugifyKey(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

export default function BranchReportKpiSection({
  activeGroupId,
  monthInfo,
  reportDate,
  employeeKpiStatuses = [],
  onChanged,
  notify
}) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [addForm, setAddForm] = useState({
    staff_name: '',
    new_customer_tbb_target: '',
    new_customer_visit_target: '',
    old_customer_ds_target: '',
    require_new_kpi: false,
    require_old_kpi: false
  });
  const [saving, setSaving] = useState(false);
  const [busyTg, setBusyTg] = useState('');
  const [viewingEmp, setViewingEmp] = useState(null);
  const [editingModal, setEditingModal] = useState(null);

  const monthKey = monthInfo?.monthKey || reportDate.slice(0, 7);

  const calcPreview = (f) => {
    const tbb = Math.max(0, Number(f.new_customer_tbb_target) || 0);
    const visits = Math.max(0, Number(f.new_customer_visit_target) || 0);
    const newDs = Math.round(tbb * visits);
    const oldDs = Math.max(0, Math.round(Number(f.old_customer_ds_target) || 0));
    return { tbb, visits, newDs, oldDs, total: newDs + oldDs };
  };

  const handleAddSubmit = async (e) => {
    e.preventDefault();
    const staffName = addForm.staff_name.trim();
    if (!activeGroupId || !staffName) return;

    const p = calcPreview(addForm);
    if (addForm.require_new_kpi && (p.tbb <= 0 || p.visits <= 0)) {
      notify('error', 'Đang bật Bắt buộc KPI khách mới — vui lòng nhập TBB và Lượng khách tới (> 0).');
      return;
    }
    if (addForm.require_old_kpi && p.oldDs <= 0) {
      notify('error', 'Đang bật Bắt buộc KPI khách cũ — vui lòng nhập DS khách cũ (> 0).');
      return;
    }

    setSaving(true);
    try {
      const manualTgId = `manual_${slugifyKey(staffName) || Date.now()}`;
      await api.put('/admin/branch-report/kpi', {
        telegram_group_id: activeGroupId,
        telegram_id: manualTgId,
        staff_name: staffName,
        month_key: monthKey,
        monthly_kpi_target: p.total,
        new_customer_tbb_target: p.tbb,
        new_customer_visit_target: p.visits,
        new_customer_ds_target: p.newDs,
        old_customer_ds_target: p.oldDs,
        require_new_kpi: addForm.require_new_kpi,
        require_old_kpi: addForm.require_old_kpi
      });
      setAddForm({
        staff_name: '',
        new_customer_tbb_target: '',
        new_customer_visit_target: '',
        old_customer_ds_target: '',
        require_new_kpi: false,
        require_old_kpi: false
      });
      setShowAddForm(false);
      notify('success', `Đã thêm KPI tháng cho ${staffName}!`);
      if (onChanged) onChanged();
    } catch (err) {
      notify('error', err.response?.data?.error || err.message);
    } finally {
      setSaving(false);
    }
  };

  const openEditModal = (emp) => {
    const newSplit = emp.kpi?.split?.newCustomer || {};
    const oldSplit = emp.kpi?.split?.oldCustomer || {};
    setEditingModal({
      telegram_id: emp.telegram_id,
      isManualKpi: Boolean(emp.isManualKpi),
      staff_name: emp.full_name || '',
      new_customer_tbb_target: newSplit.tbbTarget ? String(newSplit.tbbTarget) : '',
      new_customer_visit_target: newSplit.visitTarget ? String(newSplit.visitTarget) : '',
      old_customer_ds_target: oldSplit.dsTarget ? String(oldSplit.dsTarget) : (emp.kpi?.monthlyKpiTarget && !newSplit.dsTarget ? String(emp.kpi.monthlyKpiTarget) : ''),
      require_new_kpi: Boolean(newSplit.required),
      require_old_kpi: Boolean(oldSplit.required)
    });
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editingModal || !activeGroupId) return;
    const p = calcPreview(editingModal);
    if (editingModal.require_new_kpi && (p.tbb <= 0 || p.visits <= 0)) {
      notify('error', 'Đang bật Bắt buộc KPI khách mới — vui lòng nhập cả TBB và Lượng khách tới (> 0).');
      return;
    }
    if (editingModal.require_old_kpi && p.oldDs <= 0) {
      notify('error', 'Đang bật Bắt buộc KPI khách cũ — vui lòng nhập DS khách cũ (> 0).');
      return;
    }

    setSaving(true);
    try {
      await api.put('/admin/branch-report/kpi', {
        telegram_group_id: activeGroupId,
        telegram_id: editingModal.telegram_id,
        staff_name: editingModal.staff_name.trim(),
        month_key: monthKey,
        monthly_kpi_target: p.total,
        new_customer_tbb_target: p.tbb,
        new_customer_visit_target: p.visits,
        new_customer_ds_target: p.newDs,
        old_customer_ds_target: p.oldDs,
        require_new_kpi: editingModal.require_new_kpi,
        require_old_kpi: editingModal.require_old_kpi
      });
      setEditingModal(null);
      notify('success', `Đã cập nhật KPI tháng cho ${editingModal.staff_name}!`);
      if (onChanged) onChanged();
    } catch (err) {
      notify('error', err.response?.data?.error || err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (emp) => {
    if (!activeGroupId) return;
    if (!window.confirm(`Xóa KPI tháng ${monthInfo?.monthLabel || ''} của ${emp.full_name}?`)) return;
    setBusyTg(emp.telegram_id);
    try {
      await api.delete('/admin/branch-report/kpi', {
        params: {
          telegram_group_id: activeGroupId,
          telegram_id: emp.telegram_id,
          month_key: monthKey
        }
      });
      notify('success', `Đã xóa KPI tháng của ${emp.full_name}.`);
      if (onChanged) onChanged();
    } catch (err) {
      notify('error', err.response?.data?.error || err.message);
    } finally {
      setBusyTg('');
    }
  };

  const addPreview = calcPreview(addForm);
  const editPreview = editingModal ? calcPreview(editingModal) : null;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs lg:col-span-2 space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            🎯 Chia KPI tháng nhân viên & Warning KPI (Tháng {monthInfo?.monthLabel} — {monthInfo?.daysInMonth} ngày)
          </h3>
          <p className="text-[11px] text-slate-500">
            Chia KPI tách biệt: <b>Khách mới</b> (TBB × Lượng khách tới) & <b>Khách cũ</b> (DS tổng). Đầy đủ Xem / Sửa / Xóa và điều kiện Bắt buộc.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAddForm(v => !v)}
          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-blue-700"
        >
          <Plus className="h-3.5 w-3.5" />
          {showAddForm ? 'Đóng khung thêm' : 'Thêm KPI nhân viên'}
        </button>
      </div>

      {/* Form thêm KPI mới */}
      {showAddForm && (
        <form onSubmit={handleAddSubmit} className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">Tên nhân viên *</label>
              <input
                type="text"
                value={addForm.staff_name}
                onChange={e => setAddForm(f => ({ ...f, staff_name: e.target.value }))}
                placeholder="VD: Nguyễn Văn A"
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                TBB khách mới (VNĐ) {addForm.require_new_kpi && <span className="text-rose-600">*</span>}
              </label>
              <input
                type="number"
                min="0"
                step="100000"
                value={addForm.new_customer_tbb_target}
                onChange={e => setAddForm(f => ({ ...f, new_customer_tbb_target: e.target.value }))}
                placeholder="VD: 5000000"
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Lượng khách mới tới {addForm.require_new_kpi && <span className="text-rose-600">*</span>}
              </label>
              <input
                type="number"
                min="0"
                step="0.5"
                value={addForm.new_customer_visit_target}
                onChange={e => setAddForm(f => ({ ...f, new_customer_visit_target: e.target.value }))}
                placeholder="VD: 20"
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                KPI DS khách cũ (VNĐ) {addForm.require_old_kpi && <span className="text-rose-600">*</span>}
              </label>
              <input
                type="number"
                min="0"
                step="100000"
                value={addForm.old_customer_ds_target}
                onChange={e => setAddForm(f => ({ ...f, old_customer_ds_target: e.target.value }))}
                placeholder="VD: 50000000"
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-blue-100">
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={addForm.require_new_kpi}
                  onChange={e => setAddForm(f => ({ ...f, require_new_kpi: e.target.checked }))}
                  className="rounded border-slate-300 text-blue-600"
                />
                Bắt buộc điền KPI khách mới
              </label>
              <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={addForm.require_old_kpi}
                  onChange={e => setAddForm(f => ({ ...f, require_old_kpi: e.target.checked }))}
                  className="rounded border-slate-300 text-blue-600"
                />
                Bắt buộc điền KPI khách cũ
              </label>
            </div>

            <div className="flex items-center gap-3">
              <span className="text-xs text-slate-600">
                DS mới: <b className="text-blue-700">{formatMoney(addPreview.newDs)}</b> · Tổng KPI: <b className="text-indigo-900">{formatMoney(addPreview.total)}</b>
              </span>
              <button
                type="submit"
                disabled={saving || !addForm.staff_name.trim()}
                className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? 'Đang lưu…' : 'Lưu KPI mới'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Bảng KPI tách Khách mới / Khách cũ */}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-[11px] uppercase text-slate-500 border-b border-slate-200">
            <tr>
              <th className="px-3 py-2.5">Nhân viên</th>
              <th className="px-3 py-2.5">KPI Khách mới (TBB × Khách tới)</th>
              <th className="px-3 py-2.5">KPI Khách cũ (DS tổng)</th>
              <th className="px-3 py-2.5 text-right">Tổng KPI / ngày</th>
              <th className="px-3 py-2.5 text-right">DS lũy kế</th>
              <th className="px-3 py-2.5 text-center">Trạng thái KPI</th>
              <th className="px-3 py-2.5 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {employeeKpiStatuses.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-slate-400">
                  Chưa có nhân sự trong nhóm cơ sở này. Bấm <b>Thêm KPI nhân viên</b> ở góc trên để tạo.
                </td>
              </tr>
            ) : (
              employeeKpiStatuses.map((emp) => {
                const newKpi = emp.kpi?.split?.newCustomer || {};
                const oldKpi = emp.kpi?.split?.oldCustomer || {};
                const isBusy = busyTg === emp.telegram_id;
                return (
                  <tr key={emp.telegram_id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2.5">
                      <p className="font-bold text-slate-800">
                        {emp.full_name}
                        {emp.isManualKpi && (
                          <span className="ml-1.5 rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-600">Tự thêm</span>
                        )}
                      </p>
                      <p className="text-[10px] text-slate-400">{emp.reportDaysCount} ngày đã nộp</p>
                    </td>

                    <td className="px-3 py-2.5">
                      {newKpi.dsTarget > 0 ? (
                        <div className="space-y-0.5">
                          <p className="font-bold text-blue-800">{formatMoney(newKpi.dsTarget)}</p>
                          <p className="text-[10px] text-slate-500">
                            TBB {formatMoney(newKpi.tbbTarget)} × {formatNum(newKpi.visitTarget)} khách
                          </p>
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400">Chưa đặt</span>
                      )}
                      {newKpi.required && (
                        <span className="mt-0.5 inline-flex items-center gap-0.5 rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-800">
                          <ShieldCheck className="h-2.5 w-2.5" />Bắt buộc
                        </span>
                      )}
                    </td>

                    <td className="px-3 py-2.5">
                      {oldKpi.dsTarget > 0 ? (
                        <p className="font-bold text-indigo-800">{formatMoney(oldKpi.dsTarget)}</p>
                      ) : (
                        <span className="text-[11px] text-slate-400">Chưa đặt</span>
                      )}
                      {oldKpi.required && (
                        <span className="mt-0.5 inline-flex items-center gap-0.5 rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-800">
                          <ShieldCheck className="h-2.5 w-2.5" />Bắt buộc
                        </span>
                      )}
                    </td>

                    <td className="px-3 py-2.5 text-right">
                      {emp.kpi?.monthlyKpiTarget > 0 ? (
                        <div>
                          <p className="font-bold text-slate-800">{formatMoney(emp.kpi.monthlyKpiTarget)}</p>
                          <p className="text-[10px] text-slate-500">{formatMoney(emp.kpi.dailyKpi)}/ngày</p>
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>

                    <td className="px-3 py-2.5 text-right">
                      <p className="font-bold text-indigo-900">{formatMoney(emp.tongDs)}</p>
                      <p className="text-[10px] text-slate-500">
                        M: {formatMoney(newKpi.actualDs)} · C: {formatMoney(oldKpi.actualDs)}
                      </p>
                    </td>

                    <td className="px-3 py-2.5 text-center">
                      {emp.kpi?.monthlyKpiTarget > 0 ? (
                        emp.kpi.isWarning ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-[11px] font-bold text-rose-700">
                            ⚠️ Warning KPI ({emp.kpi.progressPct}%)
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
                            ✅ Đạt ({emp.kpi.progressPct}%)
                          </span>
                        )
                      ) : (
                        <span className="text-[11px] text-slate-400">Chưa đặt KPI</span>
                      )}
                    </td>

                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setViewingEmp(emp)}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-indigo-50 hover:text-indigo-700"
                          title="Xem chi tiết KPI"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openEditModal(emp)}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-blue-50 hover:text-blue-600"
                          title="Sửa KPI & điều kiện bắt buộc"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy || (!emp.hasSavedKpi && !emp.kpi?.monthlyKpiTarget)}
                          onClick={() => handleDelete(emp)}
                          className="rounded-lg border border-rose-200 bg-rose-50 p-1.5 text-rose-600 hover:bg-rose-100 disabled:opacity-40"
                          title="Xóa KPI tháng"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Modal XEM chi tiết KPI cá nhân */}
      {viewingEmp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h4 className="text-base font-bold text-slate-900">👁️ Chi tiết KPI tháng {monthInfo?.monthLabel} — {viewingEmp.full_name}</h4>
                <p className="text-xs text-slate-500">Đã nộp {viewingEmp.reportDaysCount} ngày trong tháng (tiến độ ngày {monthInfo?.dayOfMonth}/{monthInfo?.daysInMonth})</p>
              </div>
              <button type="button" onClick={() => setViewingEmp(null)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
              <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-blue-900">Khách mới (TBB × Khách tới)</span>
                  {viewingEmp.kpi?.split?.newCustomer?.required && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">Bắt buộc</span>
                  )}
                </div>
                <p>TBB mục tiêu: <b>{formatMoney(viewingEmp.kpi?.split?.newCustomer?.tbbTarget)}</b></p>
                <p>TBB thực tế: <b>{formatMoney(viewingEmp.kpi?.split?.newCustomer?.actualTbb)}</b></p>
                <p>Khách mới tới: <b>{formatNum(viewingEmp.kpi?.split?.newCustomer?.actualVisits)} / {formatNum(viewingEmp.kpi?.split?.newCustomer?.visitTarget)}</b></p>
                <p>DS mới thực tế: <b>{formatMoney(viewingEmp.kpi?.split?.newCustomer?.actualDs)}</b></p>
                <p>KPI DS mới tháng: <b>{formatMoney(viewingEmp.kpi?.split?.newCustomer?.dsTarget)}</b></p>
              </div>

              <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-indigo-900">Khách cũ (DS tổng)</span>
                  {viewingEmp.kpi?.split?.oldCustomer?.required && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">Bắt buộc</span>
                  )}
                </div>
                <p>KPI DS cũ tháng: <b>{formatMoney(viewingEmp.kpi?.split?.oldCustomer?.dsTarget)}</b></p>
                <p>Cần đạt đến hôm nay: <b>{formatMoney(viewingEmp.kpi?.split?.oldCustomer?.expectedDsToDate)}</b></p>
                <p>DS cũ thực tế: <b>{formatMoney(viewingEmp.kpi?.split?.oldCustomer?.actualDs)}</b></p>
                <p>Tiến độ khách cũ: <b>{viewingEmp.kpi?.split?.oldCustomer?.progressPct ?? 100}%</b></p>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-1">
              <div className="flex justify-between"><span>Tổng KPI tháng:</span><b>{formatMoney(viewingEmp.kpi?.monthlyKpiTarget)}</b></div>
              <div className="flex justify-between"><span>KPI / ngày:</span><b>{formatMoney(viewingEmp.kpi?.dailyKpi)}</b></div>
              <div className="flex justify-between"><span>Tiến độ cần đạt đến hôm nay:</span><b>{formatMoney(viewingEmp.kpi?.expectedKpiToDate)}</b></div>
              <div className="flex justify-between"><span>Tổng DS lũy kế thực tế:</span><b className="text-indigo-900">{formatMoney(viewingEmp.tongDs)}</b></div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  const target = viewingEmp;
                  setViewingEmp(null);
                  openEditModal(target);
                }}
                className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700"
              >
                Sửa KPI này
              </button>
              <button type="button" onClick={() => setViewingEmp(null)} className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal SỬA KPI & Điều kiện Bắt buộc */}
      {editingModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleSaveEdit} className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h4 className="text-base font-bold text-slate-900">✏️ Sửa KPI tháng {monthInfo?.monthLabel}</h4>
              <button type="button" onClick={() => setEditingModal(null)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Nhân viên</label>
                <input
                  type="text"
                  value={editingModal.staff_name}
                  disabled={!editingModal.isManualKpi}
                  onChange={e => setEditingModal(m => ({ ...m, staff_name: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-800 disabled:bg-slate-100"
                />
              </div>

              {/* Khối KPI Khách mới */}
              <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-blue-900">1. KPI Khách mới (TBB × Lượng khách tới)</span>
                  <label className="inline-flex items-center gap-1.5 font-semibold text-amber-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editingModal.require_new_kpi}
                      onChange={e => setEditingModal(m => ({ ...m, require_new_kpi: e.target.checked }))}
                      className="rounded border-amber-400 text-amber-600"
                    />
                    Bắt buộc điền
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">TBB mục tiêu (VNĐ)</label>
                    <input
                      type="number"
                      min="0"
                      step="100000"
                      value={editingModal.new_customer_tbb_target}
                      onChange={e => setEditingModal(m => ({ ...m, new_customer_tbb_target: e.target.value }))}
                      placeholder="VD: 5000000"
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Lượng khách mới tới</label>
                    <input
                      type="number"
                      min="0"
                      step="0.5"
                      value={editingModal.new_customer_visit_target}
                      onChange={e => setEditingModal(m => ({ ...m, new_customer_visit_target: e.target.value }))}
                      placeholder="VD: 20"
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 outline-none focus:border-blue-500"
                    />
                  </div>
                </div>
                <p className="text-[11px] text-blue-800">
                  ➔ KPI DS khách mới tự tính: <b>{formatMoney(editPreview?.newDs)}</b>
                </p>
              </div>

              {/* Khối KPI Khách cũ */}
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-indigo-900">2. KPI Khách cũ (theo DS tổng nhân viên)</span>
                  <label className="inline-flex items-center gap-1.5 font-semibold text-amber-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editingModal.require_old_kpi}
                      onChange={e => setEditingModal(m => ({ ...m, require_old_kpi: e.target.checked }))}
                      className="rounded border-amber-400 text-amber-600"
                    />
                    Bắt buộc điền
                  </label>
                </div>
                <input
                  type="number"
                  min="0"
                  step="100000"
                  value={editingModal.old_customer_ds_target}
                  onChange={e => setEditingModal(m => ({ ...m, old_customer_ds_target: e.target.value }))}
                  placeholder="VD: 50000000"
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 outline-none focus:border-indigo-500"
                />
              </div>

              <div className="rounded-xl bg-slate-900 px-3.5 py-2.5 text-white flex items-center justify-between">
                <span className="font-semibold">TỔNG KPI THÁNG (Mới + Cũ):</span>
                <span className="text-sm font-extrabold">{formatMoney(editPreview?.total)}</span>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setEditingModal(null)} className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                Hủy
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? 'Đang lưu…' : 'Lưu thay đổi'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
