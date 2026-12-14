import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { RefreshCw, Save, FileSpreadsheet, Users, Clock, ArrowRight, Filter, PhoneCall, Headphones } from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL || '/api';

const STATUS_BADGE = {
  NEW: ['Chờ chia', 'bg-slate-100 text-slate-700'],
  ASSIGNED: ['Đã chia · Chờ nhận', 'bg-amber-100 text-amber-800'],
  CLAIMED: ['Đã nhận số', 'bg-sky-100 text-sky-800'],
  CALLED: ['Đã gọi', 'bg-blue-100 text-blue-800'],
  BOOKED: ['Đã chốt hẹn', 'bg-indigo-100 text-indigo-800'],
  ARRIVED: ['Đã đến cơ sở', 'bg-violet-100 text-violet-800'],
  CONVERTED: ['Đã chốt bill', 'bg-emerald-100 text-emerald-800'],
  BONG: ['Khách bong', 'bg-rose-100 text-rose-700'],
  NO_ANSWER: ['K nghe máy', 'bg-orange-100 text-orange-800'],
  JUNK: ['Số rác', 'bg-slate-200 text-slate-500']
};

function getAuth() {
  const token = localStorage.getItem('admin_token') || '';
  return token ? { headers: { Authorization: `Bearer ${token}` } } : {};
}

export default function LeadRoutingManagement({ groups = [] }) {
  const [month, setMonth] = useState(() => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7));
  const [branchFilter, setBranchFilter] = useState('ALL');
  const [funnel, setFunnel] = useState(null);
  const [rules, setRules] = useState([]);
  const [leads, setLeads] = useState([]);
  const [sipExtensions, setSipExtensions] = useState([]);
  const [pbxInfo, setPbxInfo] = useState({ pbx_domain: 'pbx.adsup.vn', pbx_wss_url: '' });
  const [callLogs, setCallLogs] = useState([]);
  const [busy, setBusy] = useState(false);
  const [polling, setPolling] = useState(false);
  const [notice, setNotice] = useState('');

  const flash = msg => {
    setNotice(msg);
    window.setTimeout(() => setNotice(''), 5000);
  };

  const loadAll = useCallback(async () => {
    try {
      const [fRes, rRes, lRes, extRes, callRes] = await Promise.all([
        axios.get(`${API_URL}/admin/leads/funnel`, { ...getAuth(), params: { month } }),
        axios.get(`${API_URL}/admin/leads/rules`, getAuth()),
        axios.get(`${API_URL}/admin/leads`, { ...getAuth(), params: { branch_code: branchFilter, limit: 100 } }),
        axios.get(`${API_URL}/admin/pbx/extensions`, getAuth()).catch(() => ({ data: {} })),
        axios.get(`${API_URL}/admin/pbx/calls`, { ...getAuth(), params: { limit: 50 } }).catch(() => ({ data: {} }))
      ]);
      setFunnel(fRes.data);
      setRules(rRes.data?.rules || []);
      setLeads(lRes.data?.leads || []);
      setSipExtensions(extRes.data?.extensions || []);
      setPbxInfo({ pbx_domain: extRes.data?.pbx_domain || 'pbx.adsup.vn', pbx_wss_url: extRes.data?.pbx_wss_url || '' });
      setCallLogs(callRes.data?.calls || []);
    } catch (err) {
      flash(`Lỗi tải dữ liệu: ${err.response?.data?.error || err.message}`);
    }
  }, [month, branchFilter]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const updateLocalRule = (branchCode, field, value) => {
    setRules(prev => prev.map(r => (r.branch_code === branchCode ? { ...r, [field]: value } : r)));
  };

  const saveRule = async rule => {
    setBusy(true);
    try {
      await axios.put(`${API_URL}/admin/leads/rules/${rule.branch_code}`, {
        sla_remind_minutes: Number(rule.sla_remind_minutes) || 10,
        sla_reassign_minutes: Number(rule.sla_reassign_minutes) || 20,
        tele_group_id: rule.tele_group_id || null,
        appointment_group_id: rule.appointment_group_id || null,
        reception_group_id: rule.reception_group_id || null,
        source_sheet_id: rule.source_sheet_id || '',
        source_sheet_tab: rule.source_sheet_tab || '',
        enabled: Boolean(rule.enabled)
      }, getAuth());
      flash(`✅ Đã lưu cấu hình tự động chia số cho cơ sở ${rule.branch_name}!`);
      await loadAll();
    } catch (err) {
      flash(`❌ Lỗi lưu cấu hình: ${err.response?.data?.error || err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handlePollSheetsNow = async () => {
    setPolling(true);
    try {
      const res = await axios.post(`${API_URL}/admin/leads/poll-sheets`, {}, getAuth());
      const list = res.data?.summary || [];
      if (list.length === 0) {
        flash('Chưa có cơ sở nào gắn link Google Sheet nguồn của Team Page.');
      } else {
        const msg = list.map(s => (s.ok ? `${s.branch}: +${s.imported} số mới, cập nhật ${s.updated}` : `${s.branch}: lỗi (${s.error})`)).join(' | ');
        flash(`✅ Quét Google Sheet xong — ${msg}`);
      }
      await loadAll();
    } catch (err) {
      flash(`❌ Lỗi quét Sheet: ${err.response?.data?.error || err.message}`);
    } finally {
      setPolling(false);
    }
  };

  const activeStats = branchFilter === 'US' ? funnel?.us : (branchFilter === 'UK' ? funnel?.uk : funnel?.all);
  const showUpRate = activeStats?.booked > 0 ? Math.round((activeStats.arrived / activeStats.booked) * 100) : 0;
  const closeRate = activeStats?.arrived > 0 ? Math.round((activeStats.converted / activeStats.arrived) * 100) : 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Phễu & Tự Động Chia Số (Page → Tele → Hẹn → Chốt)</h1>
          <p className="mt-1 text-sm text-slate-500">
            Tự đọc số mới từ Google Sheet của Team Page (mỗi 2 phút) hoặc lệnh <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">/lead</code> → tự chia xoay vòng cho Tele ON ca → SLA nhắc 10p / thu hồi 20p → ghi ngược trạng thái về Sheet.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input type="month" value={month} onChange={e => setMonth(e.target.value)} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm" />
          <select value={branchFilter} onChange={e => setBranchFilter(e.target.value)} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium">
            <option value="ALL">Tất cả cơ sở</option>
            <option value="US">MEDITECH (US)</option>
            <option value="UK">UK</option>
          </select>
          <button
            type="button"
            disabled={polling}
            onClick={handlePollSheetsNow}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow hover:bg-emerald-700 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${polling ? 'animate-spin' : ''}`} />
            {polling ? 'Đang quét Sheet…' : 'Quét Google Sheet & Chia số ngay'}
          </button>
        </div>
      </div>

      {notice && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-medium text-blue-800">{notice}</div>
      )}

      {/* KPI Phễu chuyển đổi */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <StatCard label="Tổng số Page" value={activeStats?.total_leads || 0} tone="slate" />
        <StatCard label="Tele đã liên hệ" value={activeStats?.contacted || 0} tone="sky" />
        <StatCard label="Chốt lịch hẹn" value={activeStats?.booked || 0} tone="indigo" />
        <StatCard label="Khách đến cơ sở" value={`${activeStats?.arrived || 0} (${showUpRate}%)`} tone="violet" />
        <StatCard label="Chốt bill" value={`${activeStats?.converted || 0} (${closeRate}%)`} tone="emerald" />
        <StatCard label="Thu hồi SLA" value={activeStats?.sla_reassignments || 0} tone="amber" />
      </div>

      {/* Cấu hình Rule & Google Sheet nguồn cho từng cơ sở */}
      <div className="grid gap-4 lg:grid-cols-2">
        {rules.map(rule => (
          <div key={rule.branch_code} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                  <FileSpreadsheet className="h-5 w-5 text-emerald-600" /> Cấu hình cơ sở {rule.branch_name}
                </h2>
                <p className="text-xs text-slate-500">Chia xoay vòng theo Tele đã check-in ON ca</p>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={Boolean(rule.enabled)}
                  onChange={e => updateLocalRule(rule.branch_code, 'enabled', e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300"
                />
                Đang bật
              </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold text-slate-600">Link / ID Google Sheet lấy số của Team Page</label>
                <input
                  type="text"
                  value={rule.source_sheet_id || ''}
                  onChange={e => updateLocalRule(rule.branch_code, 'source_sheet_id', e.target.value)}
                  placeholder="Dán link Google Sheet hoặc ID file..."
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">Tên Tab (tùy chọn)</label>
                <input
                  type="text"
                  value={rule.source_sheet_tab || ''}
                  onChange={e => updateLocalRule(rule.branch_code, 'source_sheet_tab', e.target.value)}
                  placeholder="Mặc định tab đầu"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">Nhóm chia số Tele</label>
                <select
                  value={rule.tele_group_id || ''}
                  onChange={e => updateLocalRule(rule.branch_code, 'tele_group_id', e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs"
                >
                  <option value="">— Chọn nhóm —</option>
                  {groups.map(g => <option key={g.telegram_group_id} value={g.telegram_group_id}>{g.group_name}</option>)}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">Nhóm Báo hẹn</label>
                <select
                  value={rule.appointment_group_id || ''}
                  onChange={e => updateLocalRule(rule.branch_code, 'appointment_group_id', e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs"
                >
                  <option value="">— Chọn nhóm —</option>
                  {groups.map(g => <option key={g.telegram_group_id} value={g.telegram_group_id}>{g.group_name}</option>)}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">Nhóm Lễ tân</label>
                <select
                  value={rule.reception_group_id || ''}
                  onChange={e => updateLocalRule(rule.branch_code, 'reception_group_id', e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs"
                >
                  <option value="">— Chọn nhóm —</option>
                  {groups.map(g => <option key={g.telegram_group_id} value={g.telegram_group_id}>{g.group_name}</option>)}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-end justify-between gap-3 pt-1">
              <div className="flex gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">SLA nhắc (phút)</label>
                  <input
                    type="number"
                    min="1"
                    value={rule.sla_remind_minutes}
                    onChange={e => updateLocalRule(rule.branch_code, 'sla_remind_minutes', e.target.value)}
                    className="w-24 rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">SLA thu hồi (phút)</label>
                  <input
                    type="number"
                    min="2"
                    value={rule.sla_reassign_minutes}
                    onChange={e => updateLocalRule(rule.branch_code, 'sla_reassign_minutes', e.target.value)}
                    className="w-24 rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => saveRule(rule)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white shadow hover:bg-blue-700 disabled:opacity-50"
              >
                <Save className="h-4 w-4" /> Lưu Rule {rule.branch_code}
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Bảng danh sách số gần nhất */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Users className="h-4 w-4 text-blue-600" /> Danh sách số gần nhất ({leads.length})
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 text-[11px] font-bold uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Mã Lead</th>
                <th className="px-4 py-3">Cơ sở</th>
                <th className="px-4 py-3">Khách hàng / SĐT</th>
                <th className="px-4 py-3">Nguồn / Dịch vụ</th>
                <th className="px-4 py-3">Tele phụ trách</th>
                <th className="px-4 py-3">Trạng thái</th>
                <th className="px-4 py-3 text-right">Thu hồi SLA</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {leads.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">Chưa có số nào. Dán link Google Sheet ở trên hoặc gõ /lead trong nhóm TEAM PAGE để bắt đầu.</td></tr>
              ) : leads.map(l => {
                const [stLabel, stClass] = STATUS_BADGE[l.status] || [l.status, 'bg-slate-100 text-slate-700'];
                return (
                  <tr key={l.id} className="hover:bg-slate-50">
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono font-semibold text-blue-700">{l.lead_code}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-bold text-slate-700">{l.branch_code}</td>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-900">{l.customer_name}</div>
                      <div className="font-mono text-[11px] text-slate-500">{l.phone}</div>
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">
                      <div>{l.source_page || '—'}</div>
                      {l.service_interest && <div className="text-[11px] text-slate-400">{l.service_interest}</div>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-medium text-slate-800">{l.assigned_tele_name || '—'}</td>
                    <td className="whitespace-nowrap px-4 py-2.5">
                      <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${stClass}`}>{stLabel}</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-slate-600">{l.reassign_count || 0}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Tổng đài SIP & Lịch sử ghi âm cuộc gọi */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5 py-3">
          <div className="flex items-center gap-2">
            <PhoneCall className="h-4 w-4 text-emerald-600" />
            <span className="text-sm font-bold text-slate-900">Tổng đài SIP & Lịch sử ghi âm cuộc gọi ({callLogs.length})</span>
          </div>
          <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${pbxInfo.pbx_wss_url ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
            {pbxInfo.pbx_wss_url ? `🟢 Đã nối ${pbxInfo.pbx_domain}` : `🟡 Chờ đấu nối VPS SIP (${pbxInfo.pbx_domain})`}
          </span>
        </div>

        {sipExtensions.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50/50 px-5 py-2.5 text-xs">
            <span className="font-semibold text-slate-600">Máy nhánh Tele:</span>
            {sipExtensions.map(ex => (
              <span key={ex.extension} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700">
                <span className="font-mono font-bold text-blue-700">{ex.extension}</span>
                <span>· {ex.tele_name}</span>
              </span>
            ))}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-left font-bold uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Thời gian</th>
                <th className="px-4 py-3">Tele / Máy nhánh</th>
                <th className="px-4 py-3">SĐT Khách / Mã số</th>
                <th className="px-4 py-3">Trạng thái</th>
                <th className="px-4 py-3 text-right">Thời lượng</th>
                <th className="px-4 py-3 text-right">File ghi âm</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {callLogs.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-7 text-center text-slate-400">Chưa có cuộc gọi nào. Khi nối VPS Tổng đài SIP Trunk, mọi cuộc gọi sẽ tự ghi âm và lưu link Google Drive tại đây.</td></tr>
              ) : callLogs.map(c => {
                const durMin = Math.floor((c.billsec || c.duration_sec || 0) / 60);
                const durSec = (c.billsec || c.duration_sec || 0) % 60;
                const answered = String(c.disposition || '').toUpperCase() === 'ANSWERED';
                return (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="whitespace-nowrap px-4 py-2.5 text-slate-600">
                      {c.started_at ? new Date(c.started_at).toLocaleString('vi-VN') : '—'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-medium text-slate-800">
                      {c.tele_name || '—'} {c.sip_extension ? <span className="font-mono text-[11px] text-slate-400">(Ext {c.sip_extension})</span> : ''}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-mono font-semibold text-slate-900">{c.customer_phone}</div>
                      {c.lead_code && <div className="font-mono text-[11px] text-blue-600">{c.lead_code}</div>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5">
                      <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${answered ? 'bg-emerald-100 text-emerald-800' : 'bg-orange-100 text-orange-800'}`}>
                        {answered ? 'Đã nghe máy' : (c.disposition || 'K nghe máy')}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-slate-700">
                      {durMin > 0 ? `${durMin}p ${durSec}s` : `${durSec}s`}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right">
                      {c.recording_url ? (
                        <a
                          href={c.recording_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-700"
                        >
                          <Headphones className="h-3.5 w-3.5" /> Nghe ghi âm
                        </a>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function StatCard({ label, value, tone = 'slate' }) {
  const styles = {
    slate: 'border-slate-200 bg-white text-slate-900',
    sky: 'border-sky-200 bg-sky-50/50 text-sky-900',
    indigo: 'border-indigo-200 bg-indigo-50/50 text-indigo-900',
    violet: 'border-violet-200 bg-violet-50/50 text-violet-900',
    emerald: 'border-emerald-200 bg-emerald-50/50 text-emerald-900',
    amber: 'border-amber-200 bg-amber-50/50 text-amber-900'
  }[tone] || 'border-slate-200 bg-white text-slate-900';
  return (
    <div className={`rounded-2xl border p-4 shadow-sm ${styles}`}>
      <p className="text-[11px] font-bold uppercase tracking-wide opacity-70">{label}</p>
      <p className="mt-1.5 text-2xl font-bold">{value}</p>
    </div>
  );
}
