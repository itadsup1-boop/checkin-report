import { useCallback, useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { CheckCircle2, FileSpreadsheet, Pencil, Plus, Settings2, Split, Trash2, UserPlus, X, XCircle } from 'lucide-react';
import SalesFormBuilderTab from './SalesFormBuilderTab.jsx';
import GroupStaffQuickRegisterTab from './GroupStaffQuickRegisterTab.jsx';

const API_URL = import.meta.env.VITE_API_URL || '/api';

function getAuthConfig(extra = {}) {
  const token = localStorage.getItem('admin_token') || '';
  return {
    ...extra,
    headers: {
      ...(extra.headers || {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    }
  };
}

const fmtVnd = n => `${(Number(n) || 0).toLocaleString('vi-VN')}đ`;

function emptyFormState(groupId = '') {
  return {
    id: null,
    group_id: groupId,
    record_date: new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10),
    customer_type: 'NEW',
    tour_type: 'KM',
    customer_name: '',
    phone: '',
    service: '',
    funnel: '',
    doctor_name: '',
    nurse_ktv: '',
    commitment: '',
    warranty: '',
    taxi_fee: '',
    gift: '',
    bill_amount: '',
    paid_amount: '',
    debt_due_date: '',
    pay_cash: '',
    pay_card: '',
    pay_transfer_company: '',
    pay_transfer_personal: '',
    sales_note: '',
    revenue_splits: [{ name: '', amount: '' }],
    auto_approve: false
  };
}

export default function SalesApprovalManagement({ initialGroups = [], selectedTelegramGroupId = '', mode = 'sales' }) {
  const initialTab = mode === 'members' ? 'staff' : (mode === 'forms' ? 'builder' : 'records');
  const [activeTab, setActiveTab] = useState(initialTab);
  useEffect(() => {
    setActiveTab(mode === 'members' ? 'staff' : (mode === 'forms' ? 'builder' : 'records'));
  }, [mode]);
  const [groups, setGroups] = useState(initialGroups);
  const [defaultFields, setDefaultFields] = useState([]);
  const [filterGroupId, setFilterGroupId] = useState('');
  const [filterMonth, setFilterMonth] = useState(() => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 7));
  const [filterStatus, setFilterStatus] = useState('ALL');
  const [filterStaff, setFilterStaff] = useState('');
  const [records, setRecords] = useState([]);
  const [splitModalRecord, setSplitModalRecord] = useState(null);
  const [splitRows, setSplitRows] = useState([{ name: '', amount: '' }]);
  const [canViewFullPhone, setCanViewFullPhone] = useState(false);
  const [exportingFull, setExportingFull] = useState(false);
  const [summary, setSummary] = useState({ total_revenue: 0, new_revenue: 0, old_revenue: 0, total_debt: 0, count: 0 });
  const [modalOpen, setModalOpen] = useState(false);
  const [draft, setDraft] = useState(() => emptyFormState());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const flash = msg => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 4000);
  };

  useEffect(() => {
    if (Array.isArray(initialGroups) && initialGroups.length > 0 && groups.length === 0) {
      setGroups(initialGroups);
    }
  }, [initialGroups, groups.length]);

  useEffect(() => {
    if (!selectedTelegramGroupId || groups.length === 0) return;
    const match = groups.find(g => String(g.telegram_group_id) === String(selectedTelegramGroupId));
    if (match) setFilterGroupId(match.id);
  }, [selectedTelegramGroupId, groups]);

  const loadGroups = useCallback(async () => {
    try {
      const res = await axios.get(`${API_URL}/admin/sales-forms/groups`, getAuthConfig());
      const list = res.data?.groups || [];
      if (list.length > 0) setGroups(list);
      setDefaultFields(res.data?.default_fields || []);
      if (!filterGroupId && list.length > 0) {
        const byHeader = selectedTelegramGroupId && list.find(g => String(g.telegram_group_id) === String(selectedTelegramGroupId));
        const preferred = byHeader || list.find(g => String(g.telegram_group_id) === '-1002204365419') || list.find(g => g.bot_role === 'customer') || list[0];
        if (preferred) setFilterGroupId(preferred.id);
      }
    } catch {
      if (initialGroups.length > 0) setGroups(initialGroups);
    }
  }, [filterGroupId, initialGroups, selectedTelegramGroupId]);

  const loadRecords = useCallback(async () => {
    try {
      const res = await axios.get(`${API_URL}/admin/sales-records`, getAuthConfig({
        params: {
          ...(filterGroupId ? { group_id: filterGroupId } : {}),
          month: filterMonth,
          status: filterStatus
        }
      }));
      setRecords(res.data?.records || []);
      setCanViewFullPhone(Boolean(res.data?.can_view_full_phone));
      setSummary(res.data?.summary || { total_revenue: 0, new_revenue: 0, old_revenue: 0, total_debt: 0, count: 0 });
    } catch { /* ignore */ }
  }, [filterGroupId, filterMonth, filterStatus]);

  useEffect(() => { loadGroups(); }, [loadGroups]);
  useEffect(() => { loadRecords(); }, [loadRecords]);

  const openCreateModal = () => {
    setDraft(emptyFormState(filterGroupId || groups[0]?.id || ''));
    setModalOpen(true);
  };

  const openEditModal = rec => {
    const pb = rec.payment_breakdown || {};
    const splits = Array.isArray(rec.revenue_splits) && rec.revenue_splits.length > 0
      ? rec.revenue_splits.map(s => ({ name: s.name || '', amount: String(s.amount || '') }))
      : [{ name: rec.consultant || '', amount: String(rec.paid_amount || '') }];

    setDraft({
      id: rec.id,
      group_id: rec.group_id,
      record_date: String(rec.record_date || '').slice(0, 10),
      customer_type: rec.customer_type || 'NEW',
      tour_type: rec.tour_type || (rec.customer_type === 'OLD' ? 'KC' : 'KM'),
      customer_name: rec.customer_name || '',
      phone: rec.phone || '',
      service: rec.service || '',
      funnel: rec.funnel || '',
      doctor_name: rec.doctor_name || '',
      nurse_ktv: rec.nurse_ktv || rec.operator || '',
      commitment: rec.commitment || '',
      warranty: rec.warranty || '',
      taxi_fee: String(pb.taxi_fee || ''),
      gift: rec.gift || '',
      bill_amount: String(rec.bill_amount || ''),
      paid_amount: String(rec.paid_amount || ''),
      debt_due_date: rec.debt_due_date || '',
      pay_cash: String(pb.cash || ''),
      pay_card: String(pb.card || ''),
      pay_transfer_company: String(pb.transfer_company || ''),
      pay_transfer_personal: String(pb.transfer_personal || ''),
      sales_note: rec.sales_note || '',
      revenue_splits: splits,
      auto_approve: false
    });
    setModalOpen(true);
  };

  const handleSaveRecord = async e => {
    e.preventDefault();
    setBusy(true);
    try {
      const payload = {
        group_id: draft.group_id,
        record_date: draft.record_date,
        customer_type: draft.customer_type,
        tour_type: draft.tour_type,
        customer_name: draft.customer_name,
        phone: draft.phone,
        service: draft.service,
        funnel: draft.funnel,
        doctor_name: draft.doctor_name,
        nurse_ktv: draft.nurse_ktv,
        operator: draft.nurse_ktv,
        commitment: draft.commitment,
        warranty: draft.warranty,
        gift: draft.gift,
        bill_amount: Number(draft.bill_amount) || 0,
        paid_amount: Number(draft.paid_amount) || 0,
        debt_due_date: draft.debt_due_date,
        sales_note: draft.sales_note,
        payment_breakdown: {
          cash: Number(draft.pay_cash) || 0,
          card: Number(draft.pay_card) || 0,
          transfer_company: Number(draft.pay_transfer_company) || 0,
          transfer_personal: Number(draft.pay_transfer_personal) || 0,
          taxi_fee: Number(draft.taxi_fee) || 0
        },
        revenue_splits: draft.revenue_splits
          .map(s => ({ name: s.name.trim(), amount: Number(s.amount) || 0 }))
          .filter(s => s.name && s.amount > 0),
        auto_approve: draft.auto_approve
      };

      if (draft.id) {
        await axios.put(`${API_URL}/admin/sales-records/${draft.id}`, payload);
        flash('Đã cập nhật báo cáo xét duyệt!');
      } else {
        await axios.post(`${API_URL}/admin/sales-records`, payload);
        flash(draft.auto_approve ? 'Đã thêm & duyệt đồng bộ lên Sheet!' : 'Đã thêm báo cáo xét duyệt mới!');
      }
      setModalOpen(false);
      await loadRecords();
    } catch (err) {
      flash(`Lỗi: ${err.response?.data?.message || err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteRecord = async id => {
    if (!window.confirm('Xóa báo cáo xét duyệt này?')) return;
    try {
      await axios.delete(`${API_URL}/admin/sales-records/${id}`);
      flash('Đã xóa báo cáo.');
      await loadRecords();
    } catch (err) {
      flash(`Lỗi xóa: ${err.response?.data?.message || err.message}`);
    }
  };

  const handleApprove = async id => {
    setBusy(true);
    try {
      await axios.post(`${API_URL}/admin/sales-records/${id}/approve`);
      flash('Đã duyệt & đồng bộ lên Google Sheet Doanh số!');
      await loadRecords();
    } catch (err) {
      flash(`Lỗi duyệt: ${err.response?.data?.message || err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleExportFullCustomers = async () => {
    setExportingFull(true);
    try {
      const qs = new URLSearchParams({
        ...(filterGroupId ? { group_id: filterGroupId } : {}),
        month: filterMonth,
        status: filterStatus
      });
      const token = localStorage.getItem('admin_token');
      const res = await fetch(`${API_URL}/admin/sales-records/export-full?${qs.toString()}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || 'Không có quyền xuất full thông tin KH.');
      }
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ThongTinKhachHang_Full_${filterMonth}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      flash('Đã xuất file Excel đầy đủ thông tin khách hàng!');
    } catch (err) {
      flash(`Lỗi xuất Excel: ${err.message}`);
    } finally {
      setExportingFull(false);
    }
  };

  const handleReject = async id => {
    const reason = window.prompt('Lý do từ chối (có thể để trống):') ?? '';
    try {
      await axios.post(`${API_URL}/admin/sales-records/${id}/reject`, { reason });
      flash('Đã từ chối hồ sơ.');
      await loadRecords();
    } catch (err) {
      flash(`Lỗi từ chối: ${err.response?.data?.message || err.message}`);
    }
  };

  const normStaff = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ').trim();

  const getRecordSplits = r => {
    if (Array.isArray(r.revenue_splits) && r.revenue_splits.length > 0) {
      return r.revenue_splits
        .map(s => ({ name: String(s?.name || '').trim(), amount: Number(s?.amount || 0), service: s?.service || '' }))
        .filter(s => s.name && s.amount > 0);
    }
    const fallbackName = String(r.consultant || '').trim();
    const fallbackAmt = Number(r.paid_amount || 0);
    return fallbackName && fallbackAmt > 0 ? [{ name: fallbackName, amount: fallbackAmt, service: '' }] : [];
  };

  const staffOptions = useMemo(() => {
    const map = new Map();
    for (const r of records) {
      for (const s of getRecordSplits(r)) {
        const key = normStaff(s.name);
        if (key && !map.has(key)) map.set(key, s.name);
      }
    }
    return [...map.values()].sort((a, b) => a.localeCompare(b, 'vi'));
  }, [records]);

  const visibleRecords = useMemo(() => {
    if (!filterStaff) return records;
    const target = normStaff(filterStaff);
    return records.filter(r => getRecordSplits(r).some(s => normStaff(s.name) === target));
  }, [records, filterStaff]);

  const selectedStaffStats = useMemo(() => {
    if (!filterStaff) return null;
    const target = normStaff(filterStaff);
    let totalShare = 0;
    let approvedShare = 0;
    let count = 0;
    for (const r of visibleRecords) {
      const share = getRecordSplits(r)
        .filter(s => normStaff(s.name) === target)
        .reduce((acc, s) => acc + s.amount, 0);
      if (share > 0) {
        count += 1;
        totalShare += share;
        if ((r.approval_status || 'PENDING') === 'APPROVED') approvedShare += share;
      }
    }
    return { name: filterStaff, count, totalShare, approvedShare };
  }, [visibleRecords, filterStaff]);

  const openQuickSplit = r => {
    const existing = getRecordSplits(r);
    setSplitModalRecord(r);
    setSplitRows(
      existing.length > 0
        ? existing.map(s => ({ name: s.name, amount: String(s.amount) }))
        : [{ name: r.consultant || '', amount: String(Number(r.paid_amount || 0) || '') }]
    );
  };

  const distributeSplitEvenly = () => {
    if (!splitModalRecord) return;
    const paid = Math.round(Number(splitModalRecord.paid_amount || 0));
    const validCount = Math.max(1, splitRows.length);
    const base = Math.floor(paid / validCount);
    const rem = paid - base * validCount;
    setSplitRows(prev => prev.map((row, idx) => ({ ...row, amount: String(base + (idx === 0 ? rem : 0)) })));
  };

  const handleSaveQuickSplit = async () => {
    if (!splitModalRecord) return;
    const cleaned = splitRows
      .map(s => ({ name: String(s.name || '').trim(), amount: Math.round(Number(String(s.amount || '').replace(/[^\d.-]/g, '')) || 0) }))
      .filter(s => s.name && s.amount > 0);
    if (cleaned.length === 0) {
      flash('Vui lòng nhập ít nhất 1 nhân sự và số tiền > 0.');
      return;
    }
    setBusy(true);
    try {
      await axios.put(
        `${API_URL}/admin/sales-records/${splitModalRecord.id}`,
        { revenue_splits: cleaned, consultant: cleaned[0].name },
        getAuthConfig()
      );
      flash(`Đã lưu chia doanh số cho "${splitModalRecord.customer_name}" (${cleaned.length} nhân sự) & đồng bộ Sheet!`);
      setSplitModalRecord(null);
      await loadRecords();
    } catch (err) {
      flash(`Lỗi lưu chia DS: ${err.response?.data?.message || err.message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {activeTab === 'staff'
              ? 'Phân Quyền & Quản Lý Thành Viên Nhóm'
              : activeTab === 'builder'
                ? 'Cấu Hình Form Báo Cáo Cho Từng Nhóm'
                : 'Xét Duyệt Báo Cáo Doanh Số'}
          </h1>
          <p className="text-xs text-slate-500">
            {activeTab === 'staff'
              ? 'Quét thành viên Telegram, duyệt & đăng ký hộ, gán tên thật, vị trí và tự động gỡ khi thành viên rời nhóm (áp dụng cho tất cả các nhóm).'
              : activeTab === 'builder'
                ? 'Tạo / Sửa / Xóa form báo cáo, tích chọn bắt buộc từng trường và đồng bộ thẳng lên bất kỳ nhóm Telegram nào.'
                : 'Theo dõi, thêm / sửa / xóa và duyệt báo cáo doanh số đồng bộ tự động lên Google Sheets.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {activeTab === 'records' && canViewFullPhone && (
            <button
              type="button"
              onClick={handleExportFullCustomers}
              disabled={exportingFull}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
            >
              <FileSpreadsheet className="h-4 w-4" />
              {exportingFull ? 'Đang xuất Excel…' : 'Xuất Excel Full KH (View All)'}
            </button>
          )}
          <div className="flex rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
          <button
            type="button"
            onClick={() => setActiveTab('records')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
              activeTab === 'records' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <FileSpreadsheet className="h-4 w-4" /> Xét duyệt & CRUD Báo cáo
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('builder')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
              activeTab === 'builder' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Settings2 className="h-4 w-4" /> Tạo & Sửa Form nhóm Tele
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('staff')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
              activeTab === 'staff' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <UserPlus className="h-4 w-4" /> Đăng ký nhân sự hộ
          </button>
          </div>
        </div>
      </div>

      {notice && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-sm font-medium text-blue-800">{notice}</div>
      )}

      {activeTab === 'builder' ? (
        <SalesFormBuilderTab groups={groups} defaultFields={defaultFields} onGroupsChanged={loadGroups} />
      ) : activeTab === 'staff' ? (
        <GroupStaffQuickRegisterTab groups={groups} />
      ) : (
        <div className="space-y-4">
          {/* Bộ lọc + Nút thêm mới */}
          <div className="flex flex-wrap items-end justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap gap-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-500">Nhóm cơ sở</label>
                <select value={filterGroupId} onChange={e => setFilterGroupId(e.target.value)} className="rounded-xl border border-slate-300 px-3 py-2 text-sm">
                  <option value="">Tất cả nhóm</option>
                  {groups.map(g => <option key={g.id} value={g.id}>{g.group_name}</option>)}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-500">Tháng</label>
                <input type="month" value={filterMonth} onChange={e => setFilterMonth(e.target.value)} className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-500">Trạng thái</label>
                <select value={filterStatus} onChange={e => setFilterStatus(e.target.value)} className="rounded-xl border border-slate-300 px-3 py-2 text-sm">
                  <option value="ALL">Tất cả</option>
                  <option value="PENDING">⏳ Chờ duyệt</option>
                  <option value="APPROVED">✅ Đã duyệt</option>
                  <option value="REJECTED">❌ Từ chối</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-500">Lọc theo nhân viên</label>
                <select value={filterStaff} onChange={e => setFilterStaff(e.target.value)} className="rounded-xl border border-indigo-300 bg-indigo-50/40 px-3 py-2 text-sm font-medium text-slate-800">
                  <option value="">Tất cả nhân viên ({staffOptions.length})</option>
                  {staffOptions.map(name => <option key={name} value={name}>{name}</option>)}
                </select>
              </div>
            </div>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white shadow hover:bg-blue-700"
            >
              <Plus className="h-4 w-4" /> Tạo báo cáo xét duyệt
            </button>
          </div>

          {/* 4 thẻ KPI tổng hợp tháng */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard label="Doanh số tổng (Thực thu)" value={fmtVnd(summary.total_revenue)} tone="blue" />
            <KpiCard label="Doanh số mới (KM)" value={fmtVnd(summary.new_revenue)} tone="emerald" />
            <KpiCard label="Doanh số cũ (KC)" value={fmtVnd(summary.old_revenue)} tone="violet" />
            <KpiCard label="Tổng công nợ" value={fmtVnd(summary.total_debt)} tone="amber" />
          </div>

          {/* Thống kê riêng khi đang lọc 1 nhân viên */}
          {selectedStaffStats && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-200 bg-indigo-50 px-5 py-3.5 text-sm">
              <div className="flex flex-wrap items-center gap-4">
                <span className="font-bold text-indigo-900">👤 {selectedStaffStats.name}</span>
                <span className="text-indigo-700">Số phiếu tham gia: <b>{selectedStaffStats.count}</b></span>
                <span className="text-indigo-700">Phần doanh số được chia (đã duyệt): <b className="text-base text-emerald-700">{fmtVnd(selectedStaffStats.approvedShare)}</b></span>
                {selectedStaffStats.totalShare !== selectedStaffStats.approvedShare && (
                  <span className="text-xs text-slate-600">(Tổng gồm chờ duyệt: {fmtVnd(selectedStaffStats.totalShare)})</span>
                )}
              </div>
              <button type="button" onClick={() => setFilterStaff('')} className="rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100">
                Bỏ lọc NV
              </button>
            </div>
          )}

          {/* Bảng danh sách hồ sơ */}
          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-bold uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-3">Ngày</th>
                  <th className="px-3 py-3">Khách hàng</th>
                  <th className="px-3 py-3">Dịch vụ / Phễu</th>
                  <th className="px-3 py-3">BS / KTV</th>
                  <th className="px-3 py-3 text-right">Bill / Thực thu</th>
                  <th className="px-3 py-3">Chia doanh thu</th>
                  <th className="px-3 py-3">Trạng thái</th>
                  <th className="px-3 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleRecords.length === 0 ? (
                  <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-400">Chưa có báo cáo nào trong bộ lọc này.</td></tr>
                ) : visibleRecords.map(r => {
                  const status = r.approval_status || 'PENDING';
                  const splits = Array.isArray(r.revenue_splits) ? r.revenue_splits : [];
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="whitespace-nowrap px-3 py-2.5 font-medium text-slate-700">{String(r.record_date || '').slice(0, 10)}</td>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-slate-900">{r.customer_name}</div>
                        <div className="text-[11px] text-slate-500">{r.phone} · {r.customer_type === 'OLD' ? 'Khách cũ' : 'Khách mới'}</div>
                      </td>
                      <td className="max-w-[220px] px-3 py-2.5">
                        <div className="truncate font-medium text-slate-800" title={r.service}>{r.service}</div>
                        {r.funnel && <div className="text-[11px] text-slate-500">Phễu: {r.funnel}</div>}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">
                        {r.doctor_name && <div>BS: {r.doctor_name}</div>}
                        {(r.nurse_ktv || r.operator) && <div>KTV: {r.nurse_ktv || r.operator}</div>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right">
                        <div className="font-bold text-slate-900">{fmtVnd(r.paid_amount)}</div>
                        <div className="text-[11px] text-slate-500">Bill: {fmtVnd(r.bill_amount)} · Nợ: {fmtVnd(r.debt_amount)}</div>
                      </td>
                      <td className="px-3 py-2.5 text-slate-700">
                        {splits.length > 0
                          ? splits.map((s, i) => <div key={i}>{s.name}: <b>{fmtVnd(s.amount)}</b></div>)
                          : (r.consultant || '—')}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          status === 'APPROVED' ? 'bg-emerald-100 text-emerald-800'
                            : status === 'REJECTED' ? 'bg-rose-100 text-rose-700'
                              : 'bg-amber-100 text-amber-800'
                        }`}>
                          {status === 'APPROVED' ? 'Đã duyệt' : status === 'REJECTED' ? 'Từ chối' : 'Chờ duyệt'}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          {status === 'PENDING' && (
                            <>
                              <button type="button" disabled={busy} onClick={() => handleApprove(r.id)} className="rounded-lg p-1.5 text-emerald-600 hover:bg-emerald-50" title="Duyệt & Đồng bộ Sheet">
                                <CheckCircle2 className="h-4 w-4" />
                              </button>
                              <button type="button" disabled={busy} onClick={() => handleReject(r.id)} className="rounded-lg p-1.5 text-amber-600 hover:bg-amber-50" title="Từ chối">
                                <XCircle className="h-4 w-4" />
                              </button>
                            </>
                          )}
                          <button type="button" onClick={() => openQuickSplit(r)} className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100" title="Chia doanh số nhanh">
                            <Split className="h-3.5 w-3.5" /> Chia DS
                          </button>
                          <button type="button" onClick={() => openEditModal(r)} className="rounded-lg p-1.5 text-blue-600 hover:bg-blue-50" title="Sửa">
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button type="button" onClick={() => handleDeleteRecord(r.id)} className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50" title="Xóa">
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
      )}

      {/* Modal Chia Doanh Số nhanh */}
      {splitModalRecord && (() => {
        const paidTarget = Math.round(Number(splitModalRecord.paid_amount || 0));
        const splitSum = splitRows.reduce((acc, s) => acc + Math.round(Number(String(s.amount || '').replace(/[^\d.-]/g, '')) || 0), 0);
        const diff = paidTarget - splitSum;
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <div className="w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
                <div>
                  <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
                    <Split className="h-5 w-5 text-indigo-600" /> Chia doanh số — {splitModalRecord.customer_name}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Thực thu: <b className="text-slate-900">{fmtVnd(paidTarget)}</b> · Ngày {String(splitModalRecord.record_date || '').slice(0, 10)}
                  </p>
                </div>
                <button type="button" onClick={() => setSplitModalRecord(null)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="space-y-3 p-5">
                <datalist id="sales-staff-suggestions">
                  {staffOptions.map(n => <option key={n} value={n} />)}
                </datalist>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase text-slate-500">Danh sách nhân sự hưởng doanh số</span>
                  <div className="flex gap-1.5">
                    <button type="button" onClick={distributeSplitEvenly} className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-100">
                      Chia đều
                    </button>
                    <button type="button" onClick={() => setSplitRows(prev => [...prev, { name: '', amount: '' }])} className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100">
                      + Thêm người
                    </button>
                  </div>
                </div>
                <div className="space-y-2">
                  {splitRows.map((row, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <input
                        list="sales-staff-suggestions"
                        value={row.name}
                        onChange={e => setSplitRows(prev => prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))}
                        placeholder="Tên nhân viên (chọn hoặc nhập)"
                        className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-indigo-500"
                      />
                      <input
                        type="number"
                        value={row.amount}
                        onChange={e => setSplitRows(prev => prev.map((x, i) => (i === idx ? { ...x, amount: e.target.value } : x)))}
                        placeholder="Số tiền (VNĐ)"
                        className="w-36 rounded-xl border border-slate-300 px-3 py-2 text-right font-mono text-sm outline-none focus:border-indigo-500"
                      />
                      {splitRows.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setSplitRows(prev => prev.filter((_, i) => i !== idx))}
                          className="rounded-lg p-2 text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                <div className={`rounded-xl px-3.5 py-2.5 text-xs font-semibold ${diff === 0 ? 'border border-emerald-200 bg-emerald-50 text-emerald-800' : 'border border-amber-200 bg-amber-50 text-amber-800'}`}>
                  Tổng chia: {fmtVnd(splitSum)} · {diff === 0 ? '✓ Khớp 100% thực thu' : (diff > 0 ? `⚠ Còn thiếu ${fmtVnd(diff)}` : `⚠ Vượt thực thu ${fmtVnd(Math.abs(diff))}`)}
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setSplitModalRecord(null)} className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                    Hủy
                  </button>
                  <button type="button" disabled={busy} onClick={handleSaveQuickSplit} className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white shadow hover:bg-indigo-700 disabled:opacity-50">
                    {busy ? 'Đang lưu…' : 'Lưu chia DS & Đồng bộ Sheet'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal Thêm / Sửa FORM BÁO CÁO XÉT DUYỆT */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleSaveRecord} className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-slate-900">
                {draft.id ? 'Sửa FORM BÁO CÁO XÉT DUYỆT' : 'Tạo mới FORM BÁO CÁO XÉT DUYỆT'}
              </h2>
              <button type="button" onClick={() => setModalOpen(false)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Nhóm cơ sở">
                <select required value={draft.group_id} onChange={e => setDraft(p => ({ ...p, group_id: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm">
                  {groups.map(g => <option key={g.id} value={g.id}>{g.group_name}</option>)}
                </select>
              </Field>
              <Field label="Ngày">
                <input type="date" required value={draft.record_date} onChange={e => setDraft(p => ({ ...p, record_date: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </Field>
              <Field label="Loại khách">
                <select
                  value={draft.customer_type}
                  onChange={e => setDraft(p => ({ ...p, customer_type: e.target.value, tour_type: e.target.value === 'OLD' ? 'KC' : 'KM' }))}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="NEW">Khách mới (KM)</option>
                  <option value="OLD">Khách cũ (KC)</option>
                </select>
              </Field>
              <Field label="Tên khách hàng *">
                <input required value={draft.customer_name} onChange={e => setDraft(p => ({ ...p, customer_name: e.target.value }))} placeholder="VD: Lương Thị Lan" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </Field>
              <Field label="Số ĐT">
                <input value={draft.phone} onChange={e => setDraft(p => ({ ...p, phone: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </Field>
              <Field label="Dịch vụ">
                <input value={draft.service} onChange={e => setDraft(p => ({ ...p, service: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </Field>
              <Field label="Phễu">
                <input value={draft.funnel} onChange={e => setDraft(p => ({ ...p, funnel: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </Field>
              <Field label="Bs thực hiện">
                <input value={draft.doctor_name} onChange={e => setDraft(p => ({ ...p, doctor_name: e.target.value }))} placeholder="VD: BS Tuệ Linh" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </Field>
              <Field label="KTV thực hiện">
                <input value={draft.nurse_ktv} onChange={e => setDraft(p => ({ ...p, nurse_ktv: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </Field>
              <Field label="Cam kết">
                <input value={draft.commitment} onChange={e => setDraft(p => ({ ...p, commitment: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </Field>
              <Field label="Bảo hành">
                <input value={draft.warranty} onChange={e => setDraft(p => ({ ...p, warranty: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </Field>
              <Field label="Tiền xe đi - về">
                <input type="number" value={draft.taxi_fee} onChange={e => setDraft(p => ({ ...p, taxi_fee: e.target.value }))} placeholder="0" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </Field>
              <Field label="Tặng">
                <input value={draft.gift} onChange={e => setDraft(p => ({ ...p, gift: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </Field>
              <Field label="Tổng bill (VNĐ)">
                <input type="number" required value={draft.bill_amount} onChange={e => setDraft(p => ({ ...p, bill_amount: e.target.value }))} placeholder="4000000" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </Field>
              <Field label="Thực thu (VNĐ)">
                <input type="number" required value={draft.paid_amount} onChange={e => setDraft(p => ({ ...p, paid_amount: e.target.value }))} placeholder="4000000" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </Field>
              <Field label="Hạn TT nợ (nếu còn nợ)">
                <input value={draft.debt_due_date} onChange={e => setDraft(p => ({ ...p, debt_due_date: e.target.value }))} placeholder="VD: 15/12/2026" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </Field>
              <Field label="Tiền mặt">
                <input type="number" value={draft.pay_cash} onChange={e => setDraft(p => ({ ...p, pay_cash: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </Field>
              <Field label="Quẹt">
                <input type="number" value={draft.pay_card} onChange={e => setDraft(p => ({ ...p, pay_card: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </Field>
              <Field label="CKCT">
                <input type="number" value={draft.pay_transfer_company} onChange={e => setDraft(p => ({ ...p, pay_transfer_company: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </Field>
              <Field label="CK CN">
                <input type="number" value={draft.pay_transfer_personal} onChange={e => setDraft(p => ({ ...p, pay_transfer_personal: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </Field>
            </div>

            {/* Chia doanh thu nhiều nhân sự */}
            <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700">Chia doanh thu (nhiều nhân sự)</span>
                <button
                  type="button"
                  onClick={() => setDraft(p => ({ ...p, revenue_splits: [...p.revenue_splits, { name: '', amount: '' }] }))}
                  className="inline-flex items-center gap-1 rounded-lg bg-blue-100 px-2.5 py-1 text-xs font-semibold text-blue-700"
                >
                  <Plus className="h-3.5 w-3.5" /> Thêm người
                </button>
              </div>
              <div className="space-y-2">
                {draft.revenue_splits.map((s, idx) => (
                  <div key={idx} className="flex gap-2">
                    <input
                      value={s.name}
                      onChange={e => setDraft(p => ({ ...p, revenue_splits: p.revenue_splits.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)) }))}
                      placeholder="Tên nhân sự (VD: Huệ tvv)"
                      className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="number"
                      value={s.amount}
                      onChange={e => setDraft(p => ({ ...p, revenue_splits: p.revenue_splits.map((x, i) => (i === idx ? { ...x, amount: e.target.value } : x)) }))}
                      placeholder="Số tiền (VNĐ)"
                      className="w-40 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => setDraft(p => ({ ...p, revenue_splits: p.revenue_splits.filter((_, i) => i !== idx) }))}
                      className="rounded-lg px-2 text-rose-500 hover:bg-rose-100"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-3">
              <Field label="Ghi chú">
                <input value={draft.sales_note} onChange={e => setDraft(p => ({ ...p, sales_note: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </Field>
            </div>

            {!draft.id && (
              <label className="mt-3 inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={draft.auto_approve}
                  onChange={e => setDraft(p => ({ ...p, auto_approve: e.target.checked }))}
                  className="h-4 w-4 rounded"
                />
                Duyệt ngay và tự động đồng bộ lên Google Sheet Doanh số
              </label>
            )}

            <div className="mt-5 flex justify-end gap-2 border-t border-slate-200 pt-3">
              <button type="button" onClick={() => setModalOpen(false)} className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-600">Hủy</button>
              <button type="submit" disabled={busy} className="rounded-xl bg-blue-600 px-5 py-2 text-xs font-semibold text-white hover:bg-blue-700">
                {draft.id ? 'Lưu thay đổi' : 'Tạo báo cáo'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function KpiCard({ label, value, tone }) {
  const map = {
    blue: 'border-blue-100 bg-blue-50/70 text-blue-900',
    emerald: 'border-emerald-100 bg-emerald-50/70 text-emerald-900',
    violet: 'border-violet-100 bg-violet-50/70 text-violet-900',
    amber: 'border-amber-100 bg-amber-50/70 text-amber-900'
  };
  return (
    <div className={`rounded-2xl border p-4 shadow-sm ${map[tone] || map.blue}`}>
      <p className="text-[11px] font-semibold uppercase opacity-75">{label}</p>
      <p className="mt-1 text-lg font-extrabold">{value}</p>
    </div>
  );
}

function Field({ label, children }) {
  return (
    <div>
      <label className="mb-1 block text-xs font-semibold text-slate-600">{label}</label>
      {children}
    </div>
  );
}
