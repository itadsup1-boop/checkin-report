import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import {
  Building2,
  Bell,
  Send,
  Plus,
  Trash2,
  Save,
  ArrowUp,
  ArrowDown,
  Eye,
  EyeOff,
  CheckCircle2,
  Clock,
  CalendarOff,
  SlidersHorizontal,
  FileSpreadsheet,
  Copy,
  RefreshCw,
  Pencil,
  X,
  Upload,
  Filter,
  Search
} from 'lucide-react';
import BranchReportHistoricalImport from './BranchReportHistoricalImport.jsx';
import BranchReportKpiSection from './BranchReportKpiSection.jsx';

const API_URL = import.meta.env.VITE_API_URL || '/api';

const api = axios.create({ baseURL: API_URL });
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('admin_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

const FIELD_TYPE_OPTIONS = [
  { value: 'integer', label: 'Số lượng (Đón khách / SL — hỗ trợ 0.5)' },
  { value: 'currency', label: 'Tiền tệ VNĐ (Doanh số)' },
  { value: 'text', label: 'Văn bản' },
  { value: 'select', label: 'Danh sách chọn' }
];

function getTodayVN() {
  const now = new Date(Date.now() + 7 * 3600 * 1000);
  return now.toISOString().slice(0, 10);
}

function computePresetRange(preset) {
  const today = getTodayVN();
  const [y, m, d] = today.split('-').map(Number);
  if (preset === 'TODAY') return { start: today, end: today };
  if (preset === 'YESTERDAY') {
    const dt = new Date(Date.UTC(y, m - 1, d - 1));
    const yest = dt.toISOString().slice(0, 10);
    return { start: yest, end: yest };
  }
  if (preset === 'LAST_7_DAYS') {
    const dt = new Date(Date.UTC(y, m - 1, d - 6));
    return { start: dt.toISOString().slice(0, 10), end: today };
  }
  if (preset === 'LAST_MONTH') {
    const s = new Date(Date.UTC(y, m - 2, 1));
    const e = new Date(Date.UTC(y, m - 1, 0));
    return { start: s.toISOString().slice(0, 10), end: e.toISOString().slice(0, 10) };
  }
  if (preset === 'ALL_TIME') return { start: '2020-01-01', end: '2099-12-31' };
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    start: `${y}-${String(m).padStart(2, '0')}-01`,
    end: `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
  };
}

function fmtShortDate(iso) {
  const p = String(iso || '').slice(0, 10).split('-');
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : String(iso || '—');
}

function formatVal(val, type) {
  if (type === 'currency') return `${(Number(val) || 0).toLocaleString('vi-VN')}đ`;
  if (type === 'integer') return (Math.round((Number(val) || 0) * 100) / 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
  return String(val ?? '');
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

function FieldListEditor({ title, description, fields, onChange, allowEmpty = false }) {
  const [newLabel, setNewLabel] = useState('');
  const [newType, setNewType] = useState('currency');
  const [newOptions, setNewOptions] = useState('');
  const [editingKey, setEditingKey] = useState(null);

  const addField = () => {
    const label = newLabel.trim();
    if (!label) return;
    let baseKey = slugifyKey(label) || `field_${fields.length + 1}`;
    let key = baseKey;
    let idx = 2;
    const existingKeys = new Set(fields.map(f => f.key));
    while (existingKeys.has(key)) {
      key = `${baseKey}_${idx++}`;
    }
    const item = {
      key,
      label,
      type: newType,
      required: true,
      visible: true,
      order: fields.length + 1,
      ...(newType === 'select'
        ? { options: newOptions.split(',').map(s => s.trim()).filter(Boolean) }
        : {})
    };
    onChange([...fields, item]);
    setNewLabel('');
    setNewOptions('');
  };

  const move = (index, dir) => {
    const next = [...fields];
    const target = index + dir;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next.map((f, i) => ({ ...f, order: i + 1 })));
  };

  const updateAt = (index, patch) => {
    const next = fields.map((f, i) => (i === index ? { ...f, ...patch } : f));
    onChange(next);
  };

  const removeAt = (index) => {
    if (!allowEmpty && fields.length <= 1) return;
    const target = fields[index];
    if (!window.confirm(`Xóa trường "${target?.label || ''}" khỏi cấu hình form?\n(Dữ liệu lịch sử đã nộp vẫn được giữ nguyên. Nhớ bấm "Lưu cấu hình form" để áp dụng.)`)) {
      return;
    }
    if (editingKey === target?.key) setEditingKey(null);
    onChange(fields.filter((_, i) => i !== index).map((f, i) => ({ ...f, order: i + 1 })));
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
      <div className="mb-4">
        <h3 className="text-base font-bold text-slate-900">{title}</h3>
        <p className="text-xs text-slate-500 mt-0.5">{description}</p>
      </div>

      {fields.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5 text-center text-xs text-slate-500 mb-4">
          Chưa có trường nào. Thêm trường mới ở khung bên dưới.
        </div>
      ) : (
        <div className="space-y-2 mb-4">
          {fields.map((field, index) => (
            <div
              key={field.key}
              className={`flex flex-col gap-2 rounded-xl border p-3 sm:flex-row sm:items-center ${
                field.visible === false ? 'border-slate-200 bg-slate-50 opacity-65' : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex flex-1 flex-wrap items-center gap-2 min-w-0">
                <input
                  value={field.label}
                  onChange={e => updateAt(index, { label: e.target.value })}
                  className="min-w-[160px] flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm font-medium text-slate-800 outline-none focus:border-blue-500"
                />
                <select
                  value={field.type}
                  onChange={e => updateAt(index, { type: e.target.value })}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 outline-none focus:border-blue-500"
                >
                  {FIELD_TYPE_OPTIONS.map(opt => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={field.required !== false}
                    onChange={e => updateAt(index, { required: e.target.checked })}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Bắt buộc
                </label>
                <span className="font-mono text-[11px] text-slate-400">#{field.key}</span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => move(index, -1)}
                  disabled={index === 0}
                  className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                  title="Lên"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => move(index, 1)}
                  disabled={index === fields.length - 1}
                  className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                  title="Xuống"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setEditingKey(editingKey === field.key ? null : field.key)}
                  className={`rounded-lg border p-1.5 transition ${
                    editingKey === field.key
                      ? 'border-blue-400 bg-blue-50 text-blue-700'
                      : 'border-slate-200 text-slate-600 hover:bg-blue-50 hover:text-blue-600'
                  }`}
                  title="Sửa chi tiết trường"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => updateAt(index, { visible: field.visible === false })}
                  className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                  title={field.visible === false ? 'Hiện lại' : 'Ẩn khỏi form'}
                >
                  {field.visible === false ? <EyeOff className="h-3.5 w-3.5 text-amber-600" /> : <Eye className="h-3.5 w-3.5 text-emerald-600" />}
                </button>
                <button
                  type="button"
                  onClick={() => removeAt(index)}
                  disabled={!allowEmpty && fields.length <= 1}
                  className="rounded-lg border border-rose-200 bg-rose-50 p-1.5 text-rose-600 hover:bg-rose-100 disabled:opacity-40"
                  title="Xóa trường (dữ liệu lịch sử vẫn giữ nguyên)"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              {editingKey === field.key && (
                <div className="w-full basis-full mt-1 pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-slate-500">Mã trường:</span>
                  <code className="rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700">{field.key}</code>
                  {field.type === 'select' && (
                    <input
                      value={(field.options || []).join(', ')}
                      onChange={e => updateAt(index, { options: e.target.value.split(',').map(s => s.trim()).filter(Boolean) })}
                      placeholder="Các lựa chọn, cách nhau dấu phẩy..."
                      className="flex-1 min-w-[200px] rounded-lg border border-blue-200 bg-blue-50/40 px-2.5 py-1 text-xs outline-none focus:border-blue-500"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => setEditingKey(null)}
                    className="ml-auto rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-blue-700"
                  >
                    Xong
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-2 rounded-xl bg-slate-50 p-3 sm:flex-row sm:items-center">
        <input
          value={newLabel}
          onChange={e => setNewLabel(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addField(); } }}
          placeholder="Tên nội dung mới (VD: Khách tái khám, Chi phí cơ sở...)"
          className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500"
        />
        <select
          value={newType}
          onChange={e => setNewType(e.target.value)}
          className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 outline-none focus:border-blue-500"
        >
          {FIELD_TYPE_OPTIONS.map(opt => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>
        {newType === 'select' && (
          <input
            value={newOptions}
            onChange={e => setNewOptions(e.target.value)}
            placeholder="Các lựa chọn, cách nhau dấu phẩy"
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-blue-500"
          />
        )}
        <button
          type="button"
          onClick={addField}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-blue-700 transition"
        >
          <Plus className="h-3.5 w-3.5" />Thêm trường
        </button>
      </div>
    </div>
  );
}

export default function BranchReportManagement({ selectedGroupId, onSelectGroup }) {
  const [groups, setGroups] = useState([]);
  const [activeGroupId, setActiveGroupId] = useState('');
  const [timePreset, setTimePreset] = useState('TODAY');
  const [startDate, setStartDate] = useState(getTodayVN);
  const [endDate, setEndDate] = useState(getTodayVN);
  const reportDate = endDate;
  const [searchText, setSearchText] = useState('');
  const [staffFilter, setStaffFilter] = useState('ALL');
  const [positionFilter, setPositionFilter] = useState('ALL');
  const [sourceFilter, setSourceFilter] = useState('ALL');
  const [metricTypeFilter, setMetricTypeFilter] = useState('ALL');
  const [lastUpdated, setLastUpdated] = useState(null);
  const timerRef = useRef(null);
  const [subTab, setSubTab] = useState('overview'); // 'overview' | 'builder' | 'settings'
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [triggerBusy, setTriggerBusy] = useState('');
  const [message, setMessage] = useState(null);

  const [overview, setOverview] = useState(null);
  const [configDraft, setConfigDraft] = useState(null);
  const [newPosition, setNewPosition] = useState('');
  const [supplementDraft, setSupplementDraft] = useState({});
  const [adminNoteDraft, setAdminNoteDraft] = useState('');
  const [editingReport, setEditingReport] = useState(null);
  const [syncingSheet, setSyncingSheet] = useState(false);

  const notify = (type, text) => {
    setMessage({ type, text });
    setTimeout(() => setMessage(null), 4000);
  };

  const fetchOverview = useCallback(async (groupId = activeGroupId, sDate = startDate, eDate = endDate, silent = false) => {
    if (!groupId) {
      setOverview(null);
      setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    try {
      const res = await api.get('/admin/branch-report/overview', {
        params: {
          telegram_group_id: groupId,
          report_date: eDate,
          start_date: sDate,
          end_date: eDate
        }
      });
      setOverview(res.data);
      if (!silent) {
        setConfigDraft(res.data.config);
        setSupplementDraft(res.data.supplement?.supplement_values || {});
        setAdminNoteDraft(res.data.supplement?.admin_note || '');
      }
      setLastUpdated(new Date());
    } catch (err) {
      if (!silent) notify('error', `Lỗi tải dữ liệu báo cáo: ${err.response?.data?.error || err.message}`);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [activeGroupId, startDate, endDate]);

  useEffect(() => {
    let cancelled = false;
    api.get('/admin/branch-report/groups')
      .then(res => {
        if (cancelled) return;
        const list = res.data?.groups || [];
        setGroups(list);
        if (list.length > 0) {
          const matched = list.find(g => String(g.telegram_group_id) === String(selectedGroupId));
          setActiveGroupId(prev => {
            if (matched) return String(matched.telegram_group_id);
            if (prev && list.some(g => String(g.telegram_group_id) === String(prev))) return prev;
            return String(list[0].telegram_group_id);
          });
        } else {
          setActiveGroupId('');
        }
      })
      .catch(err => {
        if (!cancelled) {
          notify('error', `Lỗi tải danh sách nhóm cơ sở: ${err.response?.data?.error || err.message}`);
        }
      });
    return () => { cancelled = true; };
  }, [selectedGroupId]);

  useEffect(() => {
    let cancelled = false;
    if (!activeGroupId) {
      return undefined;
    }
    api.get('/admin/branch-report/overview', {
      params: {
        telegram_group_id: activeGroupId,
        report_date: endDate,
        start_date: startDate,
        end_date: endDate
      }
    })
      .then(res => {
        if (cancelled) return;
        setOverview(res.data);
        setConfigDraft(res.data.config);
        setSupplementDraft(res.data.supplement?.supplement_values || {});
        setAdminNoteDraft(res.data.supplement?.admin_note || '');
        setLastUpdated(new Date());
        setLoading(false);
      })
      .catch(err => {
        if (!cancelled) {
          notify('error', `Lỗi tải dữ liệu báo cáo: ${err.response?.data?.error || err.message}`);
          setLoading(false);
        }
      });
    return () => { cancelled = true; };
  }, [activeGroupId, startDate, endDate]);

  useEffect(() => {
    if (!activeGroupId || subTab !== 'overview') return undefined;
    timerRef.current = setInterval(() => {
      fetchOverview(activeGroupId, startDate, endDate, true);
    }, 15000);
    return () => clearInterval(timerRef.current);
  }, [activeGroupId, startDate, endDate, subTab, fetchOverview]);

  const saveConfig = async () => {
    if (!activeGroupId || !configDraft) return;
    setSaving(true);
    try {
      const res = await api.put('/admin/branch-report/config', {
        telegram_group_id: activeGroupId,
        staff_fields: configDraft.staff_fields,
        supplement_fields: configDraft.supplement_fields,
        positions: configDraft.positions,
        features: configDraft.features
      });
      setConfigDraft(res.data.config);
      notify('success', 'Đã lưu cấu hình biểu mẫu & lịch báo cáo!');
      fetchOverview();
    } catch (err) {
      notify('error', err.response?.data?.error || err.message);
    } finally {
      setSaving(false);
    }
  };

  const copyConfigToAll = async () => {
    const targets = groups
      .map(g => String(g.telegram_group_id))
      .filter(id => id !== String(activeGroupId));
    if (targets.length === 0) return;
    if (!window.confirm(`Sao chép cấu hình hiện tại sang ${targets.length} nhóm cơ sở khác?`)) return;
    setSaving(true);
    try {
      await api.post('/admin/branch-report/config/copy', {
        source_group_id: activeGroupId,
        target_group_ids: targets
      });
      notify('success', `Đã áp dụng cấu hình sang ${targets.length} nhóm cơ sở khác!`);
    } catch (err) {
      notify('error', err.response?.data?.error || err.message);
    } finally {
      setSaving(false);
    }
  };

  const saveSupplement = async () => {
    if (!activeGroupId) return;
    setSaving(true);
    try {
      await api.put('/admin/branch-report/supplement', {
        telegram_group_id: activeGroupId,
        report_date: reportDate,
        supplement_values: supplementDraft,
        admin_note: adminNoteDraft
      });
      notify('success', 'Đã lưu dữ liệu bổ sung tổng team!');
      fetchOverview();
    } catch (err) {
      notify('error', err.response?.data?.error || err.message);
    } finally {
      setSaving(false);
    }
  };

  const approveExemption = async (emp) => {
    const reason = window.prompt(`Nhập lý do duyệt nghỉ / miễn báo cáo cho ${emp.full_name} ngày ${reportDate}:`, 'Quản lý duyệt nghỉ');
    if (reason === null) return;
    try {
      await api.post('/admin/branch-report/exemptions', {
        telegram_group_id: activeGroupId,
        employee_id: emp.id,
        telegram_id: emp.telegram_id,
        staff_name: emp.full_name,
        report_date: reportDate,
        reason
      });
      notify('success', `Đã duyệt miễn báo cáo cho ${emp.full_name} ngày ${reportDate} (không ảnh hưởng dữ liệu Check-in).`);
      fetchOverview();
    } catch (err) {
      notify('error', err.response?.data?.error || err.message);
    }
  };

  const revokeExemption = async (exemptionId, name) => {
    if (!window.confirm(`Hủy duyệt miễn báo cáo cho ${name}?`)) return;
    try {
      await api.delete(`/admin/branch-report/exemptions/${exemptionId}`);
      notify('success', `Đã hủy miễn báo cáo cho ${name}.`);
      fetchOverview();
    } catch (err) {
      notify('error', err.response?.data?.error || err.message);
    }
  };

  const triggerBotAction = async (action) => {
    if (!activeGroupId) return;
    setTriggerBusy(action);
    try {
      const res = await api.post('/admin/branch-report/trigger', {
        telegram_group_id: activeGroupId,
        action,
        report_date: reportDate
      });
      if (res.data?.sent) {
        notify('success', action === 'reminder'
          ? `Đã gửi tin nhắn nhắc nộp cho ${res.data.missingCount} nhân sự lên nhóm!`
          : 'Đã gửi báo cáo tổng hợp cuối ngày lên nhóm Telegram!');
      } else {
        notify('info', res.data?.reason === 'all_submitted'
          ? 'Tất cả nhân sự đi làm hôm nay đã nộp báo cáo đủ!'
          : `Không gửi (${res.data?.reason || 'không có dữ liệu'}).`);
      }
    } catch (err) {
      notify('error', err.response?.data?.error || err.message);
    } finally {
      setTriggerBusy('');
    }
  };

  const deleteReport = async (id, name) => {
    if (!window.confirm(`Xóa báo cáo ngày ${reportDate} của ${name}?`)) return;
    try {
      await api.delete(`/admin/branch-report/reports/${id}`);
      notify('success', `Đã xóa báo cáo của ${name}.`);
      fetchOverview();
    } catch (err) {
      notify('error', err.response?.data?.error || err.message);
    }
  };

  const saveEditedReport = async () => {
    if (!editingReport) return;
    setSaving(true);
    try {
      await api.put(`/admin/branch-report/reports/${editingReport.id}`, {
        staff_name: editingReport.staff_name,
        position: editingReport.position,
        form_values: editingReport.form_values
      });
      setEditingReport(null);
      notify('success', 'Đã cập nhật báo cáo nhân viên!');
      fetchOverview();
    } catch (err) {
      notify('error', err.response?.data?.error || err.message);
    } finally {
      setSaving(false);
    }
  };

  const syncToGoogleSheet = async () => {
    if (!activeGroupId) return;
    setSyncingSheet(true);
    try {
      const res = await api.post('/admin/branch-report/sync-sheet', {
        telegram_group_id: activeGroupId,
        report_date: reportDate
      });
      notify('success', `Đã xuất Google Sheet "${res.data.sheetTitle || 'Báo cáo cơ sở'}" (${res.data.syncedReports || 0} báo cáo ngày + BC tổng tự động)!`);
    } catch (err) {
      notify('error', err.response?.data?.error || err.message);
    } finally {
      setSyncingSheet(false);
    }
  };

  const activeGroupObj = groups.find(g => String(g.telegram_group_id) === String(activeGroupId));
  const linkedSheetId = activeGroupObj?.customer_sheet_id || overview?.group?.customer_sheet_id || '';
  const linkedSheetUrl = linkedSheetId
    ? (linkedSheetId.startsWith('http') ? linkedSheetId : `https://docs.google.com/spreadsheets/d/${linkedSheetId}/edit`)
    : '';

  const staffFields = useMemo(
    () => (overview?.config?.staff_fields || []).filter(f => f.visible !== false),
    [overview?.config?.staff_fields]
  );
  const supplementFields = (overview?.config?.supplement_fields || []).filter(f => f.visible !== false);

  const allReports = useMemo(() => overview?.reports || [], [overview?.reports]);

  const staffOptions = useMemo(() => {
    const counts = new Map();
    for (const r of allReports) {
      const name = String(r.staff_name || '').trim();
      if (name) counts.set(name, (counts.get(name) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => a.value.localeCompare(b.value, 'vi'));
  }, [allReports]);

  const positionOptions = useMemo(() => {
    const counts = new Map();
    for (const r of allReports) {
      const pos = String(r.position || 'Chưa rõ').trim();
      counts.set(pos, (counts.get(pos) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => a.value.localeCompare(b.value, 'vi'));
  }, [allReports]);

  const sourceOptions = useMemo(() => {
    const counts = new Map([['Mini App', 0], ['Nhập Excel', 0]]);
    for (const r of allReports) {
      const src = r.source === 'IMPORT' ? 'Nhập Excel' : 'Mini App';
      counts.set(src, (counts.get(src) || 0) + 1);
    }
    return Array.from(counts.entries()).map(([value, count]) => ({ value, count }));
  }, [allReports]);

  const filteredReports = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return allReports.filter(r => {
      if (staffFilter !== 'ALL' && String(r.staff_name || '').trim() !== staffFilter) return false;
      if (positionFilter !== 'ALL' && String(r.position || 'Chưa rõ').trim() !== positionFilter) return false;
      const src = r.source === 'IMPORT' ? 'Nhập Excel' : 'Mini App';
      if (sourceFilter !== 'ALL' && src !== sourceFilter) return false;
      const fv = r.form_values || {};
      if (metricTypeFilter === 'NEW_CUST' && Number(fv.don_moi || 0) <= 0 && Number(fv.ds_moi || 0) <= 0) return false;
      if (metricTypeFilter === 'OLD_CUST' && Number(fv.don_cu || 0) <= 0 && Number(fv.ds_cu || 0) <= 0) return false;
      if (metricTypeFilter === 'SINGLE_VISIT' && Number(fv.ds_khach_1_lan || 0) <= 0) return false;
      if (metricTypeFilter === 'PACKAGE' && Number(fv.ds_khach_lieu_trinh || 0) <= 0) return false;
      if (q) {
        const hay = `${r.staff_name || ''} ${r.position || ''} ${r.report_date || ''} ${src}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allReports, searchText, staffFilter, positionFilter, sourceFilter, metricTypeFilter]);

  const filteredTotals = useMemo(() => {
    const fieldSums = {};
    let totalDon = 0;
    let totalDs = 0;
    for (const f of staffFields) {
      if (f.type === 'integer' || f.type === 'currency') fieldSums[f.key] = 0;
    }
    for (const r of filteredReports) {
      const fv = r.form_values || {};
      const cv = r.computed_values || {};
      for (const f of staffFields) {
        if (f.type === 'integer' || f.type === 'currency') {
          fieldSums[f.key] = (fieldSums[f.key] || 0) + Number(fv[f.key] || 0);
        }
      }
      if (metricTypeFilter === 'NEW_CUST') {
        totalDon += Number(fv.don_moi || 0);
        totalDs += Number(fv.ds_moi || 0);
      } else if (metricTypeFilter === 'OLD_CUST') {
        totalDon += Number(fv.don_cu || 0);
        totalDs += Number(fv.ds_cu || 0);
      } else if (metricTypeFilter === 'SINGLE_VISIT') {
        totalDon += Number(cv.tong_don ?? (Number(fv.don_moi || 0) + Number(fv.don_cu || 0)));
        totalDs += Number(fv.ds_khach_1_lan || 0);
      } else if (metricTypeFilter === 'PACKAGE') {
        totalDon += Number(cv.tong_don ?? (Number(fv.don_moi || 0) + Number(fv.don_cu || 0)));
        totalDs += Number(fv.ds_khach_lieu_trinh || 0);
      } else {
        totalDon += Number(cv.tong_don ?? (Number(fv.don_moi || 0) + Number(fv.don_cu || 0)));
        totalDs += Number(cv.tong_ds ?? (Number(fv.ds_moi || 0) + Number(fv.ds_cu || 0)));
      }
    }
    const donLabel = metricTypeFilter === 'NEW_CUST'
      ? 'Khách mới đón'
      : (metricTypeFilter === 'OLD_CUST' ? 'Khách cũ đón' : 'Tổng khách đón');
    const dsLabel = metricTypeFilter === 'NEW_CUST'
      ? 'Doanh số khách mới'
      : (metricTypeFilter === 'OLD_CUST'
        ? 'Doanh số khách cũ'
        : (metricTypeFilter === 'SINGLE_VISIT'
          ? 'DS khách 1 lần'
          : (metricTypeFilter === 'PACKAGE' ? 'DS khách liệu trình' : 'Tổng doanh số')));
    return { fieldSums, totalDon, totalDs, donLabel, dsLabel };
  }, [filteredReports, staffFields, metricTypeFilter]);

  const applyTimePreset = (preset) => {
    const range = computePresetRange(preset);
    setTimePreset(preset);
    setStartDate(range.start);
    setEndDate(range.end);
  };

  const resetFilters = () => {
    const range = computePresetRange('TODAY');
    setTimePreset('TODAY');
    setStartDate(range.start);
    setEndDate(range.end);
    setSearchText('');
    setStaffFilter('ALL');
    setPositionFilter('ALL');
    setSourceFilter('ALL');
    setMetricTypeFilter('ALL');
  };

  const hasActiveFilters = Boolean(
    searchText.trim()
    || staffFilter !== 'ALL'
    || positionFilter !== 'ALL'
    || sourceFilter !== 'ALL'
    || metricTypeFilter !== 'ALL'
    || timePreset !== 'TODAY'
  );

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900">
            <Building2 className="h-6 w-6 text-blue-600" />
            Báo cáo cơ sở
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Quản lý báo cáo đón khách & doanh số theo cơ sở, cấu hình nội dung động và đồng bộ lịch nghỉ an toàn.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={activeGroupId}
            onChange={e => {
              setActiveGroupId(e.target.value);
              if (onSelectGroup) onSelectGroup(e.target.value);
            }}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-800 shadow-2xs outline-none focus:border-blue-500"
          >
            {groups.length === 0 && <option value="">Chưa có nhóm Báo cáo cơ sở</option>}
            {groups.map(g => (
              <option key={g.telegram_group_id} value={g.telegram_group_id}>
                🏢 {g.group_name}
              </option>
            ))}
          </select>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700">
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
            Realtime{lastUpdated ? ` · ${lastUpdated.toLocaleTimeString('vi-VN')}` : ''}
          </span>

          <button
            type="button"
            onClick={() => fetchOverview()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />Tải lại
          </button>
        </div>
      </div>

      {message && (
        <div className={`rounded-xl border px-4 py-3 text-sm font-medium ${
          message.type === 'error'
            ? 'border-rose-200 bg-rose-50 text-rose-700'
            : message.type === 'info'
              ? 'border-blue-200 bg-blue-50 text-blue-700'
              : 'border-emerald-200 bg-emerald-50 text-emerald-700'
        }`}>
          {message.text}
        </div>
      )}

      {groups.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <Building2 className="mx-auto h-10 w-10 text-slate-400" />
          <h3 className="mt-3 text-base font-bold text-slate-800">Chưa có nhóm Telegram nào gắn vai trò Báo cáo cơ sở</h3>
          <p className="mt-1 text-sm text-slate-500">
            Thêm bot vào nhóm Telegram mới ➔ gõ <code>/start</code> trong nhóm ➔ vào tab <b>Cấu hình nhóm</b> và chọn vai trò <b>Báo cáo cơ sở</b>.
          </p>
        </div>
      ) : (
        <>
          {/* Sub-tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-2">
            <div className="no-scrollbar flex flex-nowrap gap-1.5 overflow-x-auto pb-0.5">
              {[
                { id: 'overview', label: 'Tổng hợp & Báo cáo ngày', icon: FileSpreadsheet },
                { id: 'import', label: 'Đồng bộ quá khứ', icon: Upload },
                { id: 'builder', label: 'Cấu hình nội dung', icon: SlidersHorizontal },
                { id: 'settings', label: 'Giờ nhắc & Lịch nghỉ', icon: Clock }
              ].map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSubTab(tab.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-bold transition ${
                    subTab === tab.id
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <tab.icon className="h-3.5 w-3.5" />{tab.label}
                </button>
              ))}
            </div>

            {subTab === 'overview' && (
              <div className="flex flex-wrap gap-2">
                {linkedSheetUrl && (
                  <a
                    href={linkedSheetUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-50"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    Mở Google Sheet
                  </a>
                )}
                <button
                  type="button"
                  disabled={syncingSheet}
                  onClick={syncToGoogleSheet}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500 bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  {syncingSheet ? 'Đang xuất Sheet…' : 'Xuất Google Sheet'}
                </button>
                <button
                  type="button"
                  disabled={Boolean(triggerBusy)}
                  onClick={() => triggerBotAction('reminder')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                >
                  <Bell className="h-3.5 w-3.5" />
                  {triggerBusy === 'reminder' ? 'Đang gửi…' : 'Gửi nhắc chưa nộp'}
                </button>
                <button
                  type="button"
                  disabled={Boolean(triggerBusy)}
                  onClick={() => triggerBotAction('summary')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  {triggerBusy === 'summary' ? 'Đang gửi…' : 'Gửi tổng hợp lên nhóm'}
                </button>
              </div>
            )}
          </div>

          {/* SUBTAB 1: OVERVIEW */}
          {subTab === 'overview' && overview && (
            <div className="space-y-5">
              {/* Standard Filter Bar */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5">
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs font-bold uppercase tracking-wide text-slate-600 mr-1">
                      <Filter className="h-3.5 w-3.5 text-blue-600" />
                      Lọc
                    </span>
                    {[
                      { key: 'TODAY', label: 'Hôm nay' },
                      { key: 'YESTERDAY', label: 'Hôm qua' },
                      { key: 'LAST_7_DAYS', label: '7 ngày' },
                      { key: 'THIS_MONTH', label: 'Tháng này' },
                      { key: 'LAST_MONTH', label: 'Tháng trước' },
                      { key: 'ALL_TIME', label: 'Tất cả' }
                    ].map(p => (
                      <button
                        key={p.key}
                        type="button"
                        onClick={() => applyTimePreset(p.key)}
                        className={`shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                          timePreset === p.key ? 'bg-blue-600 text-white shadow-xs' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="date"
                      value={startDate}
                      onChange={e => { setTimePreset('CUSTOM'); setStartDate(e.target.value); }}
                      className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700"
                    />
                    <span className="text-xs text-slate-400">→</span>
                    <input
                      type="date"
                      value={endDate}
                      onChange={e => { setTimePreset('CUSTOM'); setEndDate(e.target.value); }}
                      className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700"
                    />
                    {hasActiveFilters && (
                      <button
                        type="button"
                        onClick={resetFilters}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-100"
                      >
                        <X className="h-3 w-3" />Xóa lọc
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={searchText}
                      onChange={e => setSearchText(e.target.value)}
                      placeholder="Tìm nhân sự / vị trí..."
                      className="w-full rounded-lg border border-slate-200 py-1.5 pl-8 pr-3 text-xs text-slate-700 focus:border-blue-500 focus:outline-none"
                    />
                  </div>

                  <select
                    value={staffFilter}
                    onChange={e => setStaffFilter(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="ALL">Tất cả Nhân sự ({staffOptions.length})</option>
                    {staffOptions.map(opt => (
                      <option key={opt.value} value={opt.value}>{opt.value} ({opt.count})</option>
                    ))}
                  </select>

                  <select
                    value={positionFilter}
                    onChange={e => setPositionFilter(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="ALL">Tất cả Vị trí ({positionOptions.length})</option>
                    {positionOptions.map(opt => (
                      <option key={opt.value} value={opt.value}>{opt.value} ({opt.count})</option>
                    ))}
                  </select>

                  <select
                    value={sourceFilter}
                    onChange={e => setSourceFilter(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="ALL">Tất cả Nguồn ({sourceOptions.length})</option>
                    {sourceOptions.map(opt => (
                      <option key={opt.value} value={opt.value}>{opt.value} ({opt.count})</option>
                    ))}
                  </select>

                  <select
                    value={metricTypeFilter}
                    onChange={e => setMetricTypeFilter(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="ALL">Tất cả Loại doanh số</option>
                    <option value="NEW_CUST">Có khách mới / DS mới</option>
                    <option value="OLD_CUST">Có khách cũ / DS cũ</option>
                    <option value="SINGLE_VISIT">Có DS khách 1 lần</option>
                    <option value="PACKAGE">Có DS khách liệu trình</option>
                  </select>
                </div>
              </div>

              {/* KPI cards: ưu tiên chỉ số quan trọng nhất (Doanh số, Khách đón) sang trái, trạng thái nộp sang phải */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                <div className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4 col-span-2 sm:col-span-1">
                  <p className="text-xs font-semibold text-indigo-700">{filteredTotals.dsLabel}</p>
                  <p className="mt-1 text-xl font-extrabold text-indigo-900">
                    {formatVal(filteredTotals.totalDs, 'currency')}
                  </p>
                </div>
                <div className="rounded-2xl border border-blue-200 bg-blue-50/60 p-4">
                  <p className="text-xs font-semibold text-blue-700">{filteredTotals.donLabel}</p>
                  <p className="mt-1 text-2xl font-extrabold text-blue-900">
                    {formatVal(filteredTotals.totalDon, 'integer')}
                  </p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-white p-4">
                  <p className="text-xs font-semibold text-slate-500">Đã nộp báo cáo</p>
                  <p className="mt-1 text-2xl font-extrabold text-emerald-600">{filteredReports.length}</p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-white p-4">
                  <p className="text-xs font-semibold text-slate-500">Chưa nộp ({fmtShortDate(endDate)})</p>
                  <p className="mt-1 text-2xl font-extrabold text-rose-600">{overview.missingEmployees.length}</p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-white p-4">
                  <p className="text-xs font-semibold text-slate-500">Nghỉ / Miễn BC</p>
                  <p className="mt-1 text-2xl font-extrabold text-amber-600">{overview.exemptedEmployees.length}</p>
                </div>
              </div>

              {/* BC tổng tự động (1 khung gộp theo hàng — lũy kế tháng) & KPI nhân viên */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <div className="rounded-2xl border border-indigo-200 bg-white p-5 shadow-2xs">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-indigo-950">
                      🔒 BC tổng tự động (Tháng {overview.monthInfo?.monthLabel})
                    </h3>
                    <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[10px] font-bold text-indigo-700">
                      Lũy kế tự động
                    </span>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 divide-y divide-dashed divide-slate-200">
                    {(overview.monthlyAutoSummary?.rows || []).map(row => (
                      <div key={row.key} className="flex items-center justify-between py-2 text-xs">
                        <span className="font-semibold text-slate-600">{row.label}</span>
                        <span className="font-extrabold text-slate-900">{formatVal(row.value, row.type)}</span>
                      </div>
                    ))}
                  </div>
                  {overview.monthlyAutoSummary?.kpi?.isWarning && (
                    <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                      ⚠️ Warning KPI cơ sở: Đạt {overview.monthlyAutoSummary.kpi.progressPct}% (thiếu {formatVal(overview.monthlyAutoSummary.kpi.shortfall, 'currency')} so với tiến độ ngày {overview.monthInfo?.dayOfMonth}/{overview.monthInfo?.daysInMonth}).
                    </div>
                  )}
                  <p className="mt-2.5 text-[11px] text-slate-500">
                    Tự động cộng dồn từ báo cáo ngày của nhân viên. Khi Admin sửa bất kỳ báo cáo nào, số liệu này tự động cập nhật lại.
                  </p>
                </div>

                <BranchReportKpiSection
                  activeGroupId={activeGroupId}
                  monthInfo={overview.monthInfo}
                  reportDate={reportDate}
                  employeeKpiStatuses={overview.employeeKpiStatuses || []}
                  onChanged={() => fetchOverview()}
                  notify={notify}
                />
              </div>

              {/* Staff Reports Table */}
              <div className="rounded-2xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
                <div className="border-b border-slate-200 px-5 py-3.5 flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900">
                    Danh sách báo cáo nhân viên ({filteredReports.length})
                  </h3>
                  <span className="text-xs text-slate-500">
                    Kỳ: {fmtShortDate(startDate)} → {fmtShortDate(endDate)} · Hạn chốt: {overview.config?.features?.deadline_time || '19:00'}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-[11px] uppercase text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="px-4 py-3">Ngày</th>
                        <th className="px-4 py-3">Nhân viên</th>
                        <th className="px-4 py-3">Vị trí</th>
                        {staffFields.map(f => (
                          <th key={f.key} className="px-4 py-3 text-right">{f.label}</th>
                        ))}
                        <th className="px-4 py-3 text-right">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredReports.length === 0 ? (
                        <tr>
                          <td colSpan={staffFields.length + 4} className="px-4 py-8 text-center text-slate-400">
                            Không có báo cáo nào khớp với bộ lọc hiện tại.
                          </td>
                        </tr>
                      ) : (
                        <>
                          {filteredReports.map(r => (
                            <tr key={r.id} className="hover:bg-slate-50/70">
                              <td className="px-4 py-3 font-medium text-slate-600 whitespace-nowrap">
                                {fmtShortDate(r.report_date)}
                              </td>
                              <td className="px-4 py-3 font-semibold text-slate-900">
                                {r.staff_name}
                                {r.source === 'IMPORT' && (
                                  <span className="ml-1.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700">Nhập Excel</span>
                                )}
                              </td>
                              <td className="px-4 py-3 text-slate-600">{r.position || '—'}</td>
                              {staffFields.map(f => (
                                <td key={f.key} className="px-4 py-3 text-right font-medium text-slate-800">
                                  {formatVal(r.form_values?.[f.key], f.type)}
                                </td>
                              ))}
                              <td className="px-4 py-3 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => setEditingReport({
                                    ...r,
                                    form_values: { ...(r.form_values || {}) }
                                  })}
                                  className="mr-1.5 rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                                  title="Sửa báo cáo"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => deleteReport(r.id, r.staff_name)}
                                  className="rounded-lg border border-rose-200 bg-rose-50 p-1.5 text-rose-600 hover:bg-rose-100"
                                  title="Xóa báo cáo"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </td>
                            </tr>
                          ))}
                          {/* Total row */}
                          <tr className="bg-blue-50/70 font-bold text-slate-900 border-t-2 border-blue-200">
                            <td className="px-4 py-3" colSpan={3}>TỔNG CỘNG THEO BỘ LỌC ({filteredReports.length} báo cáo)</td>
                            {staffFields.map(f => (
                              <td key={f.key} className="px-4 py-3 text-right text-blue-900">
                                {(f.type === 'integer' || f.type === 'currency')
                                  ? formatVal(filteredTotals.fieldSums[f.key], f.type)
                                  : '—'}
                              </td>
                            ))}
                            <td className="px-4 py-3" />
                          </tr>
                        </>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Admin Team Supplement */}
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between mb-4">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">🧩 Bổ sung dữ liệu tổng team (Admin)</h3>
                    <p className="text-xs text-slate-500">
                      Các mục bổ sung sẽ tự động ghép vào Báo cáo tổng cuối ngày gửi lên nhóm Telegram.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={saveSupplement}
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" />{saving ? 'Đang lưu…' : 'Lưu bổ sung'}
                  </button>
                </div>

                {supplementFields.length === 0 ? (
                  <p className="text-xs text-slate-500 mb-3">
                    Chưa có trường bổ sung nào. Bạn có thể vào tab <b>Cấu hình nội dung</b> để tự thêm các trường bổ sung cho báo cáo tổng team.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 mb-3">
                    {supplementFields.map(f => (
                      <label key={f.key} className="block text-xs font-semibold text-slate-700">
                        {f.label}
                        <input
                          type={f.type === 'integer' ? 'number' : 'text'}
                          value={supplementDraft[f.key] ?? ''}
                          onChange={e => setSupplementDraft(prev => ({ ...prev, [f.key]: e.target.value }))}
                          placeholder={f.type === 'currency' ? 'VD: 5000000 hoặc 5tr' : ''}
                          className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-normal outline-none focus:border-blue-500"
                        />
                      </label>
                    ))}
                  </div>
                )}

                <label className="block text-xs font-semibold text-slate-700">
                  Ghi chú tổng kết của Quản lý (tùy chọn)
                  <textarea
                    rows={2}
                    value={adminNoteDraft}
                    onChange={e => setAdminNoteDraft(e.target.value)}
                    placeholder="Nhập ghi chú bổ sung cho báo cáo cuối ngày…"
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-normal outline-none focus:border-blue-500"
                  />
                </label>
              </div>

              {/* Missing & Exempted roster */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                  <h3 className="text-sm font-bold text-slate-900 mb-3">
                    ⚠️ Nhân sự chưa nộp báo cáo ({overview.missingEmployees.length})
                  </h3>
                  {overview.missingEmployees.length === 0 ? (
                    <p className="text-xs text-emerald-600 font-medium flex items-center gap-1.5">
                      <CheckCircle2 className="h-4 w-4" />Tất cả nhân sự đi làm hôm nay đã nộp báo cáo đủ!
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {overview.missingEmployees.map(emp => (
                        <div key={emp.id} className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2.5">
                          <div>
                            <p className="text-xs font-bold text-slate-800">{emp.full_name}</p>
                            <p className="text-[11px] text-slate-500">{emp.position || emp.role || 'Nhân viên'}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => approveExemption(emp)}
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-bold text-amber-800 hover:bg-amber-100"
                          >
                            <CalendarOff className="h-3.5 w-3.5" />Duyệt nghỉ / Miễn BC
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                  <h3 className="text-sm font-bold text-slate-900 mb-3">
                    🌴 Đang nghỉ / Miễn báo cáo ({overview.exemptedEmployees.length})
                  </h3>
                  {overview.exemptedEmployees.length === 0 ? (
                    <p className="text-xs text-slate-500">Không có nhân sự nghỉ trong ngày {reportDate}.</p>
                  ) : (
                    <div className="space-y-2">
                      {overview.exemptedEmployees.map(emp => (
                        <div key={`${emp.id}_${emp.exemption_id || 'tk'}`} className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
                          <div>
                            <p className="text-xs font-bold text-slate-800">{emp.full_name}</p>
                            <p className="text-[11px] text-slate-500">{emp.exempt_source}</p>
                          </div>
                          {emp.exemption_id ? (
                            <button
                              type="button"
                              onClick={() => revokeExemption(emp.exemption_id, emp.full_name)}
                              className="rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50"
                            >
                              Hủy miễn
                            </button>
                          ) : (
                            <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-bold text-blue-700">
                              Đồng bộ Check-in
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {subTab === 'import' && (
            <BranchReportHistoricalImport
              activeGroupId={activeGroupId}
              groupName={activeGroupObj?.group_name || 'Cơ sở'}
              linkedSheetUrl={linkedSheetUrl}
              onSyncedAndView={(targetDate) => {
                if (targetDate) {
                  setTimePreset('CUSTOM');
                  setStartDate(targetDate);
                  setEndDate(targetDate);
                }
                setSubTab('overview');
                fetchOverview(activeGroupId, targetDate || startDate, targetDate || endDate);
              }}
            />
          )}

          {/* SUBTAB 2: FORM BUILDER */}
          {subTab === 'builder' && configDraft && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-end gap-2">
                {groups.length > 1 && (
                  <button
                    type="button"
                    onClick={copyConfigToAll}
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Copy className="h-3.5 w-3.5" />Áp dụng cho tất cả nhóm cơ sở
                  </button>
                )}
                <button
                  type="button"
                  onClick={saveConfig}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />{saving ? 'Đang lưu…' : 'Lưu cấu hình form'}
                </button>
              </div>

              <FieldListEditor
                title="1. Nội dung Form báo cáo nhân viên (hiển thị trên Mini App)"
                description="Admin tự thêm, bớt, ẩn, đổi tên hoặc sắp xếp thứ tự. Xóa/ẩn trường không làm mất dữ liệu báo cáo lịch sử."
                fields={configDraft.staff_fields || []}
                onChange={next => setConfigDraft(prev => ({ ...prev, staff_fields: next }))}
                allowEmpty={false}
              />

              <FieldListEditor
                title="2. Nội dung Bổ sung báo cáo tổng team (chỉ Admin nhập trên trang quản trị)"
                description="Mặc định trống — Admin thêm bất kỳ chỉ số cấp cơ sở nào muốn cộng gộp vào bản tổng hợp cuối ngày."
                fields={configDraft.supplement_fields || []}
                onChange={next => setConfigDraft(prev => ({ ...prev, supplement_fields: next }))}
                allowEmpty={true}
              />

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                <h3 className="text-base font-bold text-slate-900">3. Danh sách Vị trí nhân viên</h3>
                <p className="text-xs text-slate-500 mt-0.5 mb-3">Hiển thị trong ô chọn Vị trí trên Mini App.</p>
                <div className="flex flex-wrap gap-2 mb-3">
                  {(configDraft.positions || []).map(pos => (
                    <span key={pos} className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
                      {pos}
                      <button
                        type="button"
                        onClick={() => setConfigDraft(prev => ({
                          ...prev,
                          positions: (prev.positions || []).filter(p => p !== pos)
                        }))}
                        className="text-slate-400 hover:text-rose-600"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex gap-2 max-w-md">
                  <input
                    value={newPosition}
                    onChange={e => setNewPosition(e.target.value)}
                    placeholder="Thêm vị trí mới…"
                    className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const clean = newPosition.trim();
                      if (!clean) return;
                      if (!(configDraft.positions || []).includes(clean)) {
                        setConfigDraft(prev => ({ ...prev, positions: [...(prev.positions || []), clean] }));
                      }
                      setNewPosition('');
                    }}
                    className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-slate-800"
                  >
                    Thêm
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* SUBTAB 3: TIME & SYNC SETTINGS */}
          {subTab === 'settings' && configDraft && (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs space-y-5">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-bold text-slate-900">Cài đặt khung giờ & đồng bộ</h3>
                  <p className="text-xs text-slate-500">Mặc định nhắc lúc 18:00 (trước 19:00 1 tiếng) và tự động tổng hợp lúc 19:00.</p>
                </div>
                <button
                  type="button"
                  onClick={saveConfig}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />{saving ? 'Đang lưu…' : 'Lưu cài đặt'}
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <label className="block text-xs font-semibold text-slate-700">
                  Giờ nhắc nhân viên chưa nộp
                  <input
                    type="time"
                    value={configDraft.features?.reminder_time || '18:00'}
                    onChange={e => setConfigDraft(prev => ({
                      ...prev,
                      features: { ...prev.features, reminder_time: e.target.value }
                    }))}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-500"
                  />
                </label>

                <label className="block text-xs font-semibold text-slate-700">
                  Hạn chốt báo cáo (hiển thị trên form)
                  <input
                    type="time"
                    value={configDraft.features?.deadline_time || '19:00'}
                    onChange={e => setConfigDraft(prev => ({
                      ...prev,
                      features: { ...prev.features, deadline_time: e.target.value }
                    }))}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-500"
                  />
                </label>

                <label className="block text-xs font-semibold text-slate-700">
                  Giờ bot tự gửi tổng hợp cuối ngày
                  <input
                    type="time"
                    value={configDraft.features?.summary_send_time || '19:00'}
                    onChange={e => setConfigDraft(prev => ({
                      ...prev,
                      features: { ...prev.features, summary_send_time: e.target.value }
                    }))}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-500"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 p-3.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={configDraft.features?.auto_reminder_enabled !== false}
                    onChange={e => setConfigDraft(prev => ({
                      ...prev,
                      features: { ...prev.features, auto_reminder_enabled: e.target.checked }
                    }))}
                    className="mt-0.5 rounded border-slate-300 text-blue-600"
                  />
                  <div>
                    <p className="text-xs font-bold text-slate-800">Tự động nhắc nhân viên chưa nộp báo cáo</p>
                    <p className="text-[11px] text-slate-500">Bot tự tag các nhân sự đi làm nhưng chưa nộp vào giờ nhắc.</p>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 p-3.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={configDraft.features?.auto_summary_enabled !== false}
                    onChange={e => setConfigDraft(prev => ({
                      ...prev,
                      features: { ...prev.features, auto_summary_enabled: e.target.checked }
                    }))}
                    className="mt-0.5 rounded border-slate-300 text-blue-600"
                  />
                  <div>
                    <p className="text-xs font-bold text-slate-800">Tự động gửi báo cáo tổng cuối ngày</p>
                    <p className="text-[11px] text-slate-500">Tổng hợp toàn bộ nhân viên + dữ liệu bổ sung Admin gửi lên nhóm.</p>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 p-3.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={configDraft.features?.auto_sync_timekeep_off !== false}
                    onChange={e => setConfigDraft(prev => ({
                      ...prev,
                      features: { ...prev.features, auto_sync_timekeep_off: e.target.checked }
                    }))}
                    className="mt-0.5 rounded border-slate-300 text-blue-600"
                  />
                  <div>
                    <p className="text-xs font-bold text-slate-800">Đồng bộ lịch nghỉ (OFF / Nghỉ phép) từ Check-in</p>
                    <p className="text-[11px] text-slate-500">Chỉ đọc 1 chiều, không chỉnh sửa dữ liệu Check-in; tự bỏ qua người nghỉ khi nhắc.</p>
                  </div>
                </label>

                <label className="block rounded-xl border border-slate-200 p-3.5 text-xs font-bold text-slate-800">
                  Chế độ kiểm tra chéo (DS khách 1 lần phải bằng DS khách liệu trình)
                  <select
                    value={configDraft.features?.cross_check_mode || 'WARN'}
                    onChange={e => setConfigDraft(prev => ({
                      ...prev,
                      features: { ...prev.features, cross_check_mode: e.target.value }
                    }))}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium outline-none"
                  >
                    <option value="WARN">Cảnh báo xác nhận (cho phép bấm xác nhận vẫn gửi)</option>
                    <option value="BLOCK">Bắt buộc khớp (chặn gửi nếu lệch)</option>
                    <option value="OFF">Tắt kiểm tra chéo</option>
                  </select>
                </label>
              </div>
            </div>
          )}
        </>
      )}

      {/* Edit Report Modal */}
      {editingReport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 mb-4">
              <h3 className="text-base font-bold text-slate-900">Sửa báo cáo: {editingReport.staff_name}</h3>
              <button type="button" onClick={() => setEditingReport(null)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-3 max-h-[65vh] overflow-y-auto pr-1">
              <label className="block text-xs font-semibold text-slate-700">
                Tên nhân viên
                <input
                  value={editingReport.staff_name}
                  onChange={e => setEditingReport(prev => ({ ...prev, staff_name: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
              </label>
              <label className="block text-xs font-semibold text-slate-700">
                Vị trí
                <input
                  value={editingReport.position || ''}
                  onChange={e => setEditingReport(prev => ({ ...prev, position: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
              </label>
              {staffFields.map(f => (
                <label key={f.key} className="block text-xs font-semibold text-slate-700">
                  {f.label}
                  <input
                    type={f.type === 'integer' ? 'number' : 'text'}
                    value={editingReport.form_values?.[f.key] ?? ''}
                    onChange={e => setEditingReport(prev => ({
                      ...prev,
                      form_values: { ...prev.form_values, [f.key]: e.target.value }
                    }))}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
              ))}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setEditingReport(null)} className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50">
                Hủy
              </button>
              <button type="button" onClick={saveEditedReport} disabled={saving} className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50">
                {saving ? 'Đang lưu…' : 'Lưu thay đổi'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
