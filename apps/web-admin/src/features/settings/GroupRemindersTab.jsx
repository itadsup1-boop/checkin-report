import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { AlertTriangle, Bell, Clock, Pencil, Plus, Power, Save, Send, Trash2, Users, X } from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL || '/api';
const authCfg = (extra = {}) => {
  const token = localStorage.getItem('admin_token') || '';
  return { ...extra, headers: { ...(extra.headers || {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) } };
};

const DAYS = [
  { v: 1, l: 'T2' }, { v: 2, l: 'T3' }, { v: 3, l: 'T4' },
  { v: 4, l: 'T5' }, { v: 5, l: 'T6' }, { v: 6, l: 'T7' }, { v: 7, l: 'CN' }
];
const POSITIONS = ['Tư vấn', 'KTV', 'Bác sĩ', 'Lễ tân', 'CSKH', 'Kế toán', 'Quản lý', 'Nhân viên'];

const RULE_TYPES = [
  { value: 'REMINDER', label: '📌 Nhắc việc', badge: 'bg-blue-100 text-blue-800' },
  { value: 'WARNING', label: '⚠️ Cảnh báo', badge: 'bg-amber-100 text-amber-800' },
  { value: 'SUMMARY', label: '📊 Báo cáo tự động', badge: 'bg-emerald-100 text-emerald-800' },
  { value: 'RECONCILE', label: '⚖️ Đối soát chênh lệch', badge: 'bg-purple-100 text-purple-800' },
  { value: 'DEBT_REMINDER', label: '💳 Nhắc thu công nợ đến hạn', badge: 'bg-rose-100 text-rose-800' },
  { value: 'MISSING_REPORT', label: '🚨 Cảnh báo đi làm chưa nộp báo cáo', badge: 'bg-orange-100 text-orange-800' }
];

const DEFAULT_RECONCILE_CONFIG = {
  source_tab: 'DT chi tiết ngày',
  bot_tab: 'DT TỰ ĐỘNG (BOT)',
  only_alert_on_diff: false,
  min_diff_vnd: 0
};

function emptyDraft() {
  return {
    id: null,
    rule_type: 'REMINDER',
    title: '',
    message: '',
    schedule_time: '18:00',
    days_of_week: [1, 2, 3, 4, 5, 6, 7],
    target_mode: 'ALL',
    target_positions: [],
    target_telegram_ids: [],
    is_active: true,
    config: { ...DEFAULT_RECONCILE_CONFIG }
  };
}

export default function GroupRemindersTab({ groupId, groupName }) {
  const [rules, setRules] = useState([]);
  const [members, setMembers] = useState([]);
  const [draft, setDraft] = useState(() => emptyDraft());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const notify = text => {
    setMsg(text);
    setTimeout(() => setMsg(''), 4000);
  };

  const loadAll = useCallback(async () => {
    if (!groupId) return;
    try {
      const [rulesRes, memRes] = await Promise.all([
        axios.get(`${API_URL}/admin/group-reminders`, authCfg({ params: { group_id: groupId } })),
        axios.get(`${API_URL}/admin/sales-staff/group-members`, authCfg({ params: { group_id: groupId } }))
      ]);
      setRules(rulesRes.data?.rules || []);
      setMembers(memRes.data?.members || []);
    } catch { /* ignore */ }
  }, [groupId]);

  useEffect(() => {
    setDraft(emptyDraft());
    loadAll();
  }, [loadAll]);

  const toggleDay = d => {
    setDraft(p => ({
      ...p,
      days_of_week: p.days_of_week.includes(d)
        ? p.days_of_week.filter(x => x !== d)
        : [...p.days_of_week, d].sort((a, b) => a - b)
    }));
  };

  const togglePosition = pos => {
    setDraft(p => ({
      ...p,
      target_positions: p.target_positions.includes(pos)
        ? p.target_positions.filter(x => x !== pos)
        : [...p.target_positions, pos]
    }));
  };

  const toggleMember = tgId => {
    setDraft(p => ({
      ...p,
      target_telegram_ids: p.target_telegram_ids.includes(tgId)
        ? p.target_telegram_ids.filter(x => x !== tgId)
        : [...p.target_telegram_ids, tgId]
    }));
  };

  const handleSubmit = async e => {
    e.preventDefault();
    if (!groupId) return;
    setBusy(true);
    try {
      const payload = { ...draft, group_id: groupId };
      if (draft.id) {
        await axios.put(`${API_URL}/admin/group-reminders/${draft.id}`, payload, authCfg());
        notify('Đã cập nhật lịch nhắc / cảnh báo!');
      } else {
        await axios.post(`${API_URL}/admin/group-reminders`, payload, authCfg());
        notify('Đã thêm lịch nhắc / cảnh báo tự động!');
      }
      setDraft(emptyDraft());
      await loadAll();
    } catch (err) {
      notify(`Lỗi: ${err.response?.data?.message || err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleEdit = r => {
    setDraft({
      id: r.id,
      rule_type: r.rule_type || 'REMINDER',
      title: r.title || '',
      message: r.message || '',
      schedule_time: String(r.schedule_time || '18:00').slice(0, 5),
      days_of_week: Array.isArray(r.days_of_week) ? r.days_of_week.map(Number) : [1, 2, 3, 4, 5, 6, 7],
      target_mode: r.target_mode || 'ALL',
      target_positions: Array.isArray(r.target_positions) ? r.target_positions : [],
      target_telegram_ids: Array.isArray(r.target_telegram_ids) ? r.target_telegram_ids.map(String) : [],
      is_active: r.is_active !== false,
      config: { ...DEFAULT_RECONCILE_CONFIG, ...(r.config || {}) }
    });
  };

  const handleToggleActive = async r => {
    try {
      await axios.put(`${API_URL}/admin/group-reminders/${r.id}`, { is_active: !r.is_active }, authCfg());
      await loadAll();
    } catch (err) {
      notify(`Lỗi: ${err.response?.data?.message || err.message}`);
    }
  };

  const handleDelete = async id => {
    if (!window.confirm('Xóa lịch nhắc / cảnh báo này?')) return;
    try {
      await axios.delete(`${API_URL}/admin/group-reminders/${id}`, authCfg());
      notify('Đã xóa lịch nhắc.');
      await loadAll();
    } catch (err) {
      notify(`Lỗi xóa: ${err.response?.data?.message || err.message}`);
    }
  };

  const handleTestSend = async id => {
    setBusy(true);
    try {
      const res = await axios.post(`${API_URL}/admin/group-reminders/${id}/test-send`, {}, authCfg());
      notify(res.data?.message || 'Đã gửi thử tin nhắn vào nhóm Telegram!');
    } catch (err) {
      notify(`Lỗi gửi thử: ${err.response?.data?.message || err.message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {msg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-medium text-emerald-800">{msg}</div>
      )}

      {/* Form Thêm / Sửa lịch Nhắc việc & Cảnh báo */}
      <form onSubmit={handleSubmit} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Bell className="h-4 w-4 text-blue-600" />
            {draft.id ? `Sửa lịch nhắc — ${groupName}` : `Thêm lịch Nhắc việc / Cảnh báo tự động — ${groupName}`}
          </h3>
          {draft.id && (
            <button type="button" onClick={() => setDraft(emptyDraft())} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-800">
              <X className="h-3.5 w-3.5" /> Hủy sửa
            </button>
          )}
        </div>

        <div className="grid gap-3 md:grid-cols-12">
          <div className="md:col-span-3">
            <label className="mb-1 block text-xs font-semibold text-slate-600">Loại hạng mục</label>
            <select
              value={draft.rule_type}
              onChange={e => {
                const nextType = e.target.value;
                const defaultTitles = {
                  RECONCILE: 'Đối soát chênh lệch Xét duyệt ↔ Doanh số cuối ngày',
                  DEBT_REMINDER: 'Nhắc thu công nợ khách hàng đến hạn',
                  MISSING_REPORT: 'Cảnh báo nhân sự đi làm chưa nộp báo cáo'
                };
                const defaultTimes = { RECONCILE: '21:30', DEBT_REMINDER: '09:30', MISSING_REPORT: '18:30' };
                setDraft(p => ({
                  ...p,
                  rule_type: nextType,
                  schedule_time: defaultTimes[nextType] && !p.id ? defaultTimes[nextType] : p.schedule_time,
                  title: defaultTitles[nextType] && !p.title ? defaultTitles[nextType] : p.title,
                  message: defaultTitles[nextType] && !p.message ? 'Tự động quét kiểm soát chéo theo lịch đã cấu hình.' : p.message
                }));
              }}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold"
            >
              {RULE_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </div>
          <div className="md:col-span-5">
            <label className="mb-1 block text-xs font-semibold text-slate-600">Tiêu đề nhắc / cảnh báo *</label>
            <input
              required
              value={draft.title}
              onChange={e => setDraft(p => ({ ...p, title: e.target.value }))}
              placeholder="VD: Nhắc nộp báo cáo doanh số cuối ngày"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
          <div className="md:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-600">Thời gian gửi *</label>
            <input
              type="time"
              required
              value={draft.schedule_time}
              onChange={e => setDraft(p => ({ ...p, schedule_time: e.target.value }))}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold"
            />
          </div>
          <div className="md:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-600">Nhắc cho ai</label>
            <select
              value={draft.target_mode}
              onChange={e => setDraft(p => ({ ...p, target_mode: e.target.value }))}
              className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs font-semibold"
            >
              <option value="ALL">👥 Cả nhóm</option>
              <option value="POSITION">🏷️ Theo vị trí</option>
              <option value="SPECIFIC">👤 Chọn đích danh</option>
            </select>
          </div>
        </div>

        {/* Chọn ngày trong tuần */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs font-semibold text-slate-500">Ngày lặp:</span>
          {DAYS.map(d => {
            const active = draft.days_of_week.includes(d.v);
            return (
              <button
                key={d.v}
                type="button"
                onClick={() => toggleDay(d.v)}
                className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                  active ? 'bg-blue-600 text-white' : 'border border-slate-200 bg-slate-50 text-slate-500 hover:bg-slate-100'
                }`}
              >
                {d.l}
              </button>
            );
          })}
        </div>

        {/* Chọn vị trí hoặc chọn đích danh thành viên */}
        {draft.target_mode === 'POSITION' && (
          <div className="rounded-xl border border-blue-100 bg-blue-50/40 p-3">
            <p className="mb-2 text-xs font-bold text-blue-900">Chọn các vị trí sẽ được @tag nhắc:</p>
            <div className="flex flex-wrap gap-1.5">
              {POSITIONS.map(pos => {
                const picked = draft.target_positions.includes(pos);
                return (
                  <button
                    key={pos}
                    type="button"
                    onClick={() => togglePosition(pos)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                      picked ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-300 bg-white text-slate-700'
                    }`}
                  >
                    {pos}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {draft.target_mode === 'SPECIFIC' && (
          <div className="rounded-xl border border-emerald-100 bg-emerald-50/40 p-3">
            <p className="mb-2 text-xs font-bold text-emerald-900">Chọn đích danh thành viên cần nhắc ({members.length} thành viên):</p>
            <div className="flex flex-wrap gap-1.5">
              {members.length === 0 ? (
                <span className="text-xs text-slate-500">Chưa có thành viên trong nhóm. Hãy quét ở tab Nhân viên & Phân quyền trước.</span>
              ) : members.map(m => {
                const picked = draft.target_telegram_ids.includes(String(m.telegram_id));
                const label = m.display_name || m.full_name || m.username || m.telegram_id;
                return (
                  <button
                    key={m.telegram_id}
                    type="button"
                    onClick={() => toggleMember(String(m.telegram_id))}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                      picked ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-300 bg-white text-slate-700'
                    }`}
                  >
                    {label}{m.position && m.position !== 'Nhân viên' ? ` (${m.position})` : ''}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {draft.rule_type === 'RECONCILE' && (
          <div className="space-y-2.5 rounded-xl border border-purple-200 bg-purple-50/50 p-3">
            <p className="text-xs font-bold text-purple-900">⚖️ Cấu hình Đối soát chênh lệch (1 lần/ngày — xuất tab “ĐỐI SOÁT CHÊNH LỆCH (BOT)”)</p>
            <div className="grid gap-2.5 md:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-purple-800">Tab Doanh số Kế toán cần so khớp</label>
                <input
                  value={draft.config?.source_tab || ''}
                  onChange={e => setDraft(p => ({ ...p, config: { ...(p.config || {}), source_tab: e.target.value } }))}
                  placeholder="DT chi tiết ngày"
                  className="w-full rounded-lg border border-purple-200 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-purple-800">Tab Xét duyệt tự động (Bot)</label>
                <input
                  value={draft.config?.bot_tab || ''}
                  onChange={e => setDraft(p => ({ ...p, config: { ...(p.config || {}), bot_tab: e.target.value } }))}
                  placeholder="DT TỰ ĐỘNG (BOT)"
                  className="w-full rounded-lg border border-purple-200 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-purple-800">Ngưỡng lệch tối thiểu (VNĐ)</label>
                <input
                  type="number"
                  min={0}
                  value={draft.config?.min_diff_vnd ?? 0}
                  onChange={e => setDraft(p => ({ ...p, config: { ...(p.config || {}), min_diff_vnd: Number(e.target.value) || 0 } }))}
                  className="w-full rounded-lg border border-purple-200 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-purple-900">
              <input
                type="checkbox"
                checked={Boolean(draft.config?.only_alert_on_diff)}
                onChange={e => setDraft(p => ({ ...p, config: { ...(p.config || {}), only_alert_on_diff: e.target.checked } }))}
                className="h-3.5 w-3.5 rounded text-purple-600"
              />
              Chỉ gửi cảnh báo vào nhóm Telegram khi phát hiện có chênh lệch
            </label>
          </div>
        )}

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-600">
            {['RECONCILE', 'DEBT_REMINDER', 'MISSING_REPORT'].includes(draft.rule_type) ? 'Ghi chú mô tả (tùy chọn)' : 'Nội dung tin nhắn gửi vào nhóm *'}
          </label>
          <textarea
            required={!['RECONCILE', 'DEBT_REMINDER', 'MISSING_REPORT'].includes(draft.rule_type)}
            rows={2}
            value={draft.message}
            onChange={e => setDraft(p => ({ ...p, message: e.target.value }))}
            placeholder="VD: Các bạn hoàn thành báo cáo xét duyệt trước 19:00 nhé!"
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
          />
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white shadow hover:bg-blue-700 disabled:opacity-50"
          >
            {draft.id ? <><Save className="h-4 w-4" /> Lưu thay đổi</> : <><Plus className="h-4 w-4" /> Thêm lịch nhắc / cảnh báo</>}
          </button>
        </div>
      </form>

      {/* Danh sách lịch đã cấu hình */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-900">
          <Clock className="h-4 w-4 text-blue-600" />
          Danh sách lịch Nhắc việc & Cảnh báo của nhóm ({rules.length})
        </h3>

        {rules.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 py-8 text-center text-xs text-slate-400">
            Nhóm này chưa có lịch nhắc việc / cảnh báo nào. Hãy thêm mới ở khung phía trên!
          </div>
        ) : (
          <div className="space-y-2.5">
            {rules.map(r => {
              const meta = RULE_TYPES.find(t => t.value === r.rule_type) || RULE_TYPES[0];
              const daysText = (r.days_of_week || []).length === 7
                ? 'Hằng ngày'
                : (r.days_of_week || []).map(d => DAYS.find(x => x.v === Number(d))?.l).filter(Boolean).join(', ');
              const targetText = r.target_mode === 'ALL'
                ? 'Cả nhóm'
                : r.target_mode === 'POSITION'
                  ? `Vị trí: ${(r.target_positions || []).join(', ') || '—'}`
                  : `Đích danh ${(r.target_telegram_ids || []).length} người`;

              return (
                <div key={r.id} className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 ${r.is_active ? 'border-slate-200 bg-white' : 'border-slate-100 bg-slate-50 opacity-60'}`}>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${meta.badge}`}>{meta.label}</span>
                      <span className="font-mono text-xs font-extrabold text-slate-900">⏰ {String(r.schedule_time || '').slice(0, 5)}</span>
                      <span className="text-[11px] text-slate-500">({daysText})</span>
                      <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                        <Users className="h-3 w-3" /> {targetText}
                      </span>
                    </div>
                    <div className="text-xs font-bold text-slate-900">{r.title}</div>
                    <div className="text-xs text-slate-600">{r.message}</div>
                    {r.rule_type === 'RECONCILE' && (
                      <div className="text-[11px] font-medium text-purple-700">
                        So khớp: <b>{r.config?.bot_tab || 'DT TỰ ĐỘNG (BOT)'}</b> ↔ <b>{r.config?.source_tab || 'DT chi tiết ngày'}</b>
                        {r.config?.only_alert_on_diff ? ' · Chỉ báo khi có lệch' : ' · Luôn gửi báo cáo hằng ngày'}
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button type="button" onClick={() => handleToggleActive(r)} className={`rounded-lg p-1.5 ${r.is_active ? 'text-emerald-600 hover:bg-emerald-50' : 'text-slate-400 hover:bg-slate-200'}`} title={r.is_active ? 'Đang bật (bấm để tắt)' : 'Đang tắt (bấm để bật)'}>
                      <Power className="h-4 w-4" />
                    </button>
                    <button type="button" disabled={busy} onClick={() => handleTestSend(r.id)} className="rounded-lg p-1.5 text-cyan-600 hover:bg-cyan-50" title={r.rule_type === 'RECONCILE' ? 'Chạy đối soát & gửi báo cáo vào nhóm ngay' : 'Gửi thử vào nhóm ngay'}>
                      <Send className="h-4 w-4" />
                    </button>
                    <button type="button" onClick={() => handleEdit(r)} className="rounded-lg p-1.5 text-blue-600 hover:bg-blue-50" title="Sửa">
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button type="button" onClick={() => handleDelete(r.id)} className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50" title="Xóa">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
