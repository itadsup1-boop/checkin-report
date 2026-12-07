import { useState, useEffect, useCallback, useMemo } from 'react';
import axios from 'axios';
import {
  Send,
  Plus,
  Trash2,
  CheckCircle2,
  Clock,
  Users,
  RefreshCw,
  X,
  Zap,
  Search,
  Save,
  UserPlus
} from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL || '/api';

const REPORT_TYPES = [
  { value: 'telesale_team', label: 'Team Telesale (PNG)' },
  { value: 'lead_share', label: 'Thông báo chia số' },
  { value: 'sheet_sync', label: '📊 Đồng bộ Link Sheet/Excel (Chia số, Chia ca...)' },
  { value: 'branch_sales', label: 'Doanh số Cơ sở' },
  { value: 'attendance', label: 'Chấm công / Đi làm' }
];

const SCHEDULE_PRESETS = [
  { label: '07:00 · Hàng ngày', trigger_mode: 'FIXED_TIME', send_time: '07:00', interval_days: 1 },
  { label: '08:30 · Hàng ngày', trigger_mode: 'FIXED_TIME', send_time: '08:30', interval_days: 1 },
  { label: 'Sau check-out (19:00)', trigger_mode: 'AFTER_ALL_CHECKOUT', send_time: '19:00', interval_days: 1 },
  { label: '19:00 · Hàng ngày', trigger_mode: 'FIXED_TIME', send_time: '19:00', interval_days: 1 },
  { label: '19:00 · 3 ngày', trigger_mode: 'FIXED_TIME', send_time: '19:00', interval_days: 3 }
];

const CONTENT_PILLS = [
  { key: 'include_today', label: 'Hôm nay' },
  { key: 'include_month', label: 'Cả tháng' },
  { key: 'include_missing_reporters', label: 'Chưa báo cáo' },
  { key: 'include_violations', label: '🚨 Vi phạm & Cơ chế' },
  { key: 'include_leave_alerts', label: '🔔 Đơn nghỉ / Đi muộn' },
  { key: 'include_off_leave', label: 'OFF / Phép' },
  { key: 'include_lead_share', label: 'Kèm chia số' }
];

const DEFAULT_CONTENT = {
  include_today: true,
  include_month: true,
  include_missing_reporters: true,
  include_violations: true,
  include_leave_alerts: true,
  include_off_leave: true,
  include_lead_share: false,
  custom_note: ''
};

function authHeader() {
  const token = localStorage.getItem('admin_token');
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function inferReportTypeForGroup(group) {
  if (!group) return 'telesale_team';
  const role = String(group.bot_role || '').toLowerCase();
  const name = String(group.group_name || '').toLowerCase();
  if (role === 'telesale' || name.includes('telesale')) return 'telesale_team';
  if (role === 'branch_report' || name.includes('bcds') || name.includes('doanh số')) return 'branch_sales';
  if (name.includes('team page') || name.includes('chia số')) return 'lead_share';
  if (role === 'timekeep' || name.includes('check in') || name.includes('chấm công')) return 'attendance';
  return 'telesale_team';
}

export default function PersonalDmReportsManagement() {
  const [rules, setRules] = useState([]);
  const [groups, setGroups] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [refreshingSystem, setRefreshingSystem] = useState(false);
  const [refreshCategory, setRefreshCategory] = useState('all');
  const [testingId, setTestingId] = useState(null);
  const [notice, setNotice] = useState(null);

  // Người đang chọn để cấu hình
  const [selectedRecipientId, setSelectedRecipientId] = useState('');
  const [selectedRecipientLabel, setSelectedRecipientLabel] = useState('');
  const [draftItems, setDraftItems] = useState([]);
  const [dirty, setDirty] = useState(false);

  // Mặc định chung cho người đang chọn (chọn 1 lần, áp cho tất cả nhóm mới tích)
  const [defaultSchedule, setDefaultSchedule] = useState({
    trigger_mode: 'AFTER_ALL_CHECKOUT',
    send_time: '19:00',
    interval_days: 1
  });
  const [defaultContent, setDefaultContent] = useState(DEFAULT_CONTENT);

  // Thêm người/nhóm mới & tìm nhóm
  const [showAddPerson, setShowAddPerson] = useState(false);
  const [addTargetTab, setAddTargetTab] = useState('person'); // 'person' | 'group'
  const [contactSearch, setContactSearch] = useState('');
  const [manualId, setManualId] = useState('');
  const [manualLabel, setManualLabel] = useState('');
  const [groupSearch, setGroupSearch] = useState('');

  const loadData = useCallback(async (keepRecipientId = null) => {
    setLoading(true);
    try {
      const res = await axios.get(`${API_URL}/admin/personal-dm-reports`, {
        headers: authHeader()
      });
      const fetchedRules = res.data?.rules || [];
      setRules(fetchedRules);
      setGroups(res.data?.groups || []);
      setContacts(res.data?.contacts || []);

      // Chọn sẵn người đầu tiên nếu chưa chọn ai
      const fetchedGroups = res.data?.groups || [];
      const fetchedContacts = res.data?.contacts || [];
      const targetId = keepRecipientId || selectedRecipientId || fetchedRules[0]?.recipient_telegram_id || '';
      if (targetId) {
        const personRules = fetchedRules.filter(r => String(r.recipient_telegram_id) === String(targetId));
        const matchedGroup = fetchedGroups.find(g => String(g.telegram_group_id) === String(targetId));
        const matchedContact = fetchedContacts.find(c => String(c.telegram_id) === String(targetId));
        setSelectedRecipientId(String(targetId));
        setSelectedRecipientLabel(
          personRules[0]?.recipient_label
          || (matchedGroup ? `Nhóm: ${matchedGroup.group_name}` : null)
          || matchedContact?.full_name
          || `ID ${targetId}`
        );
        setDraftItems(personRules.map(r => ({
          id: r.id,
          source_group_id: String(r.source_group_id),
          source_group_name: r.source_group_name || '',
          report_type: r.report_type || 'telesale_team',
          trigger_mode: r.trigger_mode || 'FIXED_TIME',
          send_time: r.send_time || '19:00',
          interval_days: Number(r.interval_days) || 1,
          is_active: r.is_active !== false,
          content_options: { ...DEFAULT_CONTENT, ...(r.content_options || {}) },
          last_sent_date: r.last_sent_date
        })));
        if (personRules[0]) {
          setDefaultSchedule({
            trigger_mode: personRules[0].trigger_mode || 'FIXED_TIME',
            send_time: personRules[0].send_time || '19:00',
            interval_days: Number(personRules[0].interval_days) || 1
          });
          setDefaultContent({ ...DEFAULT_CONTENT, ...(personRules[0].content_options || {}) });
        }
        setDirty(false);
      }
    } catch (err) {
      setNotice({
        type: 'error',
        text: err.response?.data?.error || 'Không tải được cấu hình báo cáo cá nhân.'
      });
    } finally {
      setLoading(false);
    }
  }, [selectedRecipientId]);

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Gom danh sách nơi nhận duy nhất kèm danh sách tên nhóm đã gắn
  const recipientList = useMemo(() => {
    const groupNameMap = new Map(groups.map(g => [String(g.telegram_group_id), g.group_name]));
    const map = new Map();
    for (const r of rules) {
      const id = String(r.recipient_telegram_id || '').trim();
      if (!id) continue;
      if (!map.has(id)) {
        const isGroupTarget = id.startsWith('-') || groupNameMap.has(id);
        const resolvedLabel = r.recipient_label && !r.recipient_label.startsWith('ID ')
          ? r.recipient_label
          : (groupNameMap.get(id) ? `Nhóm: ${groupNameMap.get(id)}` : (r.recipient_label || `ID ${id}`));
        map.set(id, {
          telegram_id: id,
          label: resolvedLabel,
          isGroup: isGroupTarget,
          count: 0,
          activeCount: 0,
          groupNames: []
        });
      }
      const entry = map.get(id);
      entry.count += 1;
      if (r.is_active !== false) entry.activeCount += 1;
      const gName = r.source_group_name || groupNameMap.get(String(r.source_group_id)) || '';
      if (gName && !entry.groupNames.includes(gName)) {
        entry.groupNames.push(gName);
      }
    }
    if (selectedRecipientId && !map.has(String(selectedRecipientId))) {
      const id = String(selectedRecipientId);
      const isGroupTarget = id.startsWith('-') || groupNameMap.has(id);
      map.set(id, {
        telegram_id: id,
        label: selectedRecipientLabel || (groupNameMap.get(id) ? `Nhóm: ${groupNameMap.get(id)}` : `ID ${id}`),
        isGroup: isGroupTarget,
        count: draftItems.length,
        activeCount: draftItems.filter(i => i.is_active !== false).length,
        groupNames: Array.from(new Set(draftItems.map(i => i.source_group_name || groupNameMap.get(String(i.source_group_id))).filter(Boolean))),
        isNew: true
      });
    }
    return Array.from(map.values());
  }, [rules, groups, selectedRecipientId, selectedRecipientLabel, draftItems]);

  const handleSelectPerson = (person) => {
    if (dirty && !window.confirm('Bạn có thay đổi chưa lưu. Chuyển sang người khác sẽ bỏ qua thay đổi hiện tại?')) {
      return;
    }
    const personRules = rules.filter(r => String(r.recipient_telegram_id) === String(person.telegram_id));
    setSelectedRecipientId(String(person.telegram_id));
    setSelectedRecipientLabel(person.label || `ID ${person.telegram_id}`);
    setDraftItems(personRules.map(r => ({
      id: r.id,
      source_group_id: String(r.source_group_id),
      source_group_name: r.source_group_name || '',
      report_type: r.report_type || 'telesale_team',
      trigger_mode: r.trigger_mode || 'FIXED_TIME',
      send_time: r.send_time || '19:00',
      interval_days: Number(r.interval_days) || 1,
      is_active: r.is_active !== false,
      content_options: { ...DEFAULT_CONTENT, ...(r.content_options || {}) },
      last_sent_date: r.last_sent_date
    })));
    if (personRules[0]) {
      setDefaultSchedule({
        trigger_mode: personRules[0].trigger_mode || 'FIXED_TIME',
        send_time: personRules[0].send_time || '19:00',
        interval_days: Number(personRules[0].interval_days) || 1
      });
      setDefaultContent({ ...DEFAULT_CONTENT, ...(personRules[0].content_options || {}) });
    }
    setDirty(false);
    setNotice(null);
  };

  const handleAddPerson = (tgId, label) => {
    const cleanId = String(tgId || '').trim();
    if (!/^-?\d+$/.test(cleanId)) {
      setNotice({ type: 'error', text: 'Telegram ID chỉ gồm chữ số (vd: 5491701007 hoặc -5575470750).' });
      return;
    }
    const existingRules = rules.filter(r => String(r.recipient_telegram_id) === cleanId);
    const matchedGroup = groups.find(g => String(g.telegram_group_id) === cleanId);
    const resolvedLabel = String(label || '').trim()
      || existingRules[0]?.recipient_label
      || (matchedGroup ? `Nhóm: ${matchedGroup.group_name}` : `ID ${cleanId}`);

    setSelectedRecipientId(cleanId);
    setSelectedRecipientLabel(resolvedLabel);

    if (existingRules.length > 0) {
      setDraftItems(existingRules.map(r => ({
        id: r.id,
        source_group_id: String(r.source_group_id),
        source_group_name: r.source_group_name || '',
        report_type: r.report_type || 'telesale_team',
        trigger_mode: r.trigger_mode || 'FIXED_TIME',
        send_time: r.send_time || '19:00',
        interval_days: Number(r.interval_days) || 1,
        is_active: r.is_active !== false,
        content_options: { ...DEFAULT_CONTENT, ...(r.content_options || {}) },
        last_sent_date: r.last_sent_date
      })));
      setDirty(false);
    } else if (matchedGroup) {
      // Nếu vừa thêm 1 Nhóm Telegram làm nơi nhận -> tự tích sẵn chính nhóm đó để hiện ngay ô dán Link Sheet & nút Gửi thử!
      const inferredType = inferReportTypeForGroup(matchedGroup);
      const isSheetOrLead = inferredType === 'lead_share' || inferredType === 'sheet_sync';
      setDraftItems([{
        id: null,
        source_group_id: cleanId,
        source_group_name: matchedGroup.group_name,
        report_type: isSheetOrLead ? inferredType : 'sheet_sync',
        trigger_mode: 'FIXED_TIME',
        send_time: '07:00',
        interval_days: 1,
        is_active: true,
        content_options: {
          ...DEFAULT_CONTENT,
          watch_sheet_changes: true,
          watch_until_time: '08:30',
          sheet_mode: 'AUTO_TODAY_ROW'
        }
      }]);
      setDirty(true);
    } else {
      setDraftItems([]);
      setDirty(false);
    }

    setShowAddPerson(false);
    setManualId('');
    setManualLabel('');
    setContactSearch('');
    setNotice(null);
  };

  // Tích / bỏ tích 1 nhóm (chống trùng lặp tự động)
  const handleToggleGroup = (group) => {
    const gid = String(group.telegram_group_id);
    const exists = draftItems.some(i => String(i.source_group_id) === gid);
    if (exists) {
      setDraftItems(prev => prev.filter(i => String(i.source_group_id) !== gid));
    } else {
      setDraftItems(prev => [
        ...prev,
        {
          id: null,
          source_group_id: gid,
          source_group_name: group.group_name,
          report_type: inferReportTypeForGroup(group),
          trigger_mode: defaultSchedule.trigger_mode,
          send_time: defaultSchedule.send_time,
          interval_days: defaultSchedule.interval_days,
          is_active: true,
          content_options: { ...defaultContent }
        }
      ]);
    }
    setDirty(true);
  };

  // Thêm khung giờ thứ 2 cho cùng 1 nhóm (vd: 08:30 và 19:00), tự chọn giờ khác để không trùng
  const handleAddExtraSlotForGroup = (group) => {
    const gid = String(group.telegram_group_id);
    const existingForGroup = draftItems.filter(i => String(i.source_group_id) === gid);
    const usedTimes = new Set(existingForGroup.map(i => i.send_time));
    const candidateTime = ['08:30', '12:00', '18:00', '19:00', '21:00', '07:00'].find(t => !usedTimes.has(t)) || '20:00';
    setDraftItems(prev => [
      ...prev,
      {
        id: null,
        source_group_id: gid,
        source_group_name: group.group_name,
        report_type: existingForGroup[0]?.report_type || inferReportTypeForGroup(group),
        trigger_mode: 'FIXED_TIME',
        send_time: candidateTime,
        interval_days: defaultSchedule.interval_days,
        is_active: true,
        content_options: { ...defaultContent }
      }
    ]);
    setDirty(true);
  };

  const handleUpdateDraftIndex = (idx, patch) => {
    setDraftItems(prev => prev.map((item, i) => (i === idx ? { ...item, ...patch } : item)));
    setDirty(true);
  };

  const handleRemoveDraftIndex = (idx) => {
    setDraftItems(prev => prev.filter((_, i) => i !== idx));
    setDirty(true);
  };

  // Áp dụng ngay thay đổi giờ / nội dung chung cho toàn bộ lịch đã tích
  const updateScheduleForAll = (patch) => {
    setDefaultSchedule(prev => {
      const next = { ...prev, ...patch };
      setDraftItems(items => items.map(item => ({
        ...item,
        trigger_mode: next.trigger_mode,
        send_time: next.send_time,
        interval_days: next.interval_days
      })));
      return next;
    });
    setDirty(true);
  };

  const toggleContentPillForAll = (key) => {
    setDefaultContent(prev => {
      const nextVal = !prev[key];
      const next = { ...prev, [key]: nextVal };
      setDraftItems(items => items.map(item => ({
        ...item,
        content_options: { ...(item.content_options || {}), [key]: nextVal }
      })));
      return next;
    });
    setDirty(true);
  };

  // Quét lại dữ liệu mới nhất theo danh mục và gửi cập nhật các lịch đang bật
  const handleRefreshAllSystem = async () => {
    setRefreshingSystem(true);
    setNotice(null);
    try {
      const res = await axios.post(
        `${API_URL}/admin/personal-dm-reports/refresh-all`,
        { category: refreshCategory },
        { headers: authHeader() }
      );
      setNotice({ type: 'success', text: res.data?.message || 'Đã quét & cập nhật báo cáo hệ thống!' });
      await loadData(selectedRecipientId);
    } catch (err) {
      setNotice({ type: 'error', text: err.response?.data?.error || 'Quét cập nhật báo cáo hệ thống thất bại.' });
    } finally {
      setRefreshingSystem(false);
    }
  };

  // Gửi thử TẤT CẢ lịch đang tích của nơi nhận hiện tại (tự lưu trước nếu có thay đổi)
  const handleTestAllForCurrent = async () => {
    if (!selectedRecipientId || draftItems.length === 0) {
      setNotice({ type: 'error', text: 'Chưa có nhóm/lịch nào được tích chọn để gửi thử.' });
      return;
    }
    setTestingId('ALL');
    setNotice(null);
    try {
      let okCount = 0;
      const errors = [];
      for (const item of draftItems) {
        try {
          await axios.post(
            `${API_URL}/admin/personal-dm-reports/test-draft`,
            {
              recipient_telegram_id: selectedRecipientId,
              recipient_label: selectedRecipientLabel,
              source_group_id: item.source_group_id,
              source_group_name: item.source_group_name,
              report_type: item.report_type,
              trigger_mode: item.trigger_mode,
              send_time: item.send_time,
              interval_days: item.interval_days,
              content_options: item.content_options
            },
            { headers: authHeader() }
          );
          okCount += 1;
        } catch (err) {
          errors.push(`${item.source_group_name || item.source_group_id}: ${err.response?.data?.error || err.message}`);
        }
      }
      if (errors.length === 0) {
        setNotice({ type: 'success', text: `Đã gửi thử thành công ${okCount}/${draftItems.length} báo cáo tới ${selectedRecipientLabel}!` });
      } else {
        setNotice({ type: 'error', text: `Gửi thành công ${okCount}/${draftItems.length}. Lỗi: ${errors.join(' | ')}` });
      }
    } finally {
      setTestingId(null);
    }
  };

  const handleSavePerson = async () => {
    if (!selectedRecipientId) return;
    if (draftItems.length === 0) {
      const okDelete = window.confirm(`Bạn đang bỏ chọn tất cả nhóm cho "${selectedRecipientLabel}". Xác nhận xóa toàn bộ lịch gửi của nơi nhận này?`);
      if (!okDelete) return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const res = await axios.put(
        `${API_URL}/admin/personal-dm-reports/by-recipient/${encodeURIComponent(selectedRecipientId)}`,
        {
          recipient_label: selectedRecipientLabel,
          items: draftItems
        },
        { headers: authHeader() }
      );
      setNotice({ type: 'success', text: res.data?.message || 'Đã lưu cấu hình thành công!' });
      setDirty(false);
      await loadData(draftItems.length > 0 ? selectedRecipientId : null);
    } catch (err) {
      setNotice({ type: 'error', text: err.response?.data?.error || 'Lưu cấu hình thất bại.' });
    } finally {
      setSaving(false);
    }
  };

  const handleTestDraftOrRule = async (item, idx) => {
    const testKey = item.id || `draft-${idx}`;
    setTestingId(testKey);
    setNotice(null);
    try {
      let res;
      if (item.id && !dirty) {
        res = await axios.post(`${API_URL}/admin/personal-dm-reports/${item.id}/test`, {}, { headers: authHeader() });
      } else {
        res = await axios.post(
          `${API_URL}/admin/personal-dm-reports/test-draft`,
          {
            recipient_telegram_id: selectedRecipientId,
            recipient_label: selectedRecipientLabel,
            source_group_id: item.source_group_id,
            source_group_name: item.source_group_name,
            report_type: item.report_type,
            trigger_mode: item.trigger_mode,
            send_time: item.send_time,
            interval_days: item.interval_days,
            content_options: item.content_options
          },
          { headers: authHeader() }
        );
      }
      setNotice({ type: 'success', text: res.data?.message || 'Đã gửi thử thành công!' });
    } catch (err) {
      setNotice({ type: 'error', text: err.response?.data?.error || 'Gửi thử thất bại.' });
    } finally {
      setTestingId(null);
    }
  };

  const filteredContacts = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(c =>
      String(c.full_name || '').toLowerCase().includes(q)
      || String(c.telegram_id || '').includes(q)
      || String(c.role || '').toLowerCase().includes(q)
    );
  }, [contacts, contactSearch]);

  const filteredGroups = useMemo(() => {
    const q = groupSearch.trim().toLowerCase();
    const list = q
      ? groups.filter(g => String(g.group_name || '').toLowerCase().includes(q) || String(g.telegram_group_id || '').includes(q))
      : groups;
    // Đưa các nhóm đã tích lên đầu để dễ theo dõi
    const checkedIds = new Set(draftItems.map(i => String(i.source_group_id)));
    return [...list].sort((a, b) => {
      const aC = checkedIds.has(String(a.telegram_group_id)) ? 0 : 1;
      const bC = checkedIds.has(String(b.telegram_group_id)) ? 0 : 1;
      if (aC !== bC) return aC - bC;
      return String(a.group_name || '').localeCompare(String(b.group_name || ''), 'vi');
    });
  }, [groups, groupSearch, draftItems]);

  return (
    <div className="space-y-4">
      {/* Header gọn */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-xs">
        <div>
          <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Send className="h-5 w-5 text-blue-600" />
            Báo Cáo &amp; Thông Báo Tự Động (Cá Nhân &amp; Nhóm)
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Chọn <b>Người nhận</b> hoặc <b>Nhóm Telegram</b> bên trái → tích chọn nhóm báo cáo / dán <b>Link Google Sheet</b> (chia số, chia ca...) bên phải → bấm Lưu 1 lần.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex items-center rounded-xl border border-indigo-200 bg-indigo-50/70 p-0.5 shadow-xs">
            <select
              value={refreshCategory}
              onChange={(e) => setRefreshCategory(e.target.value)}
              disabled={refreshingSystem || loading}
              className="bg-transparent pl-2.5 pr-2 py-1.5 text-xs font-semibold text-indigo-900 focus:outline-none cursor-pointer"
              aria-label="Chọn danh mục cập nhật báo cáo"
            >
              <option value="all">Tất cả danh mục</option>
              <option value="attendance">🕒 Check-in / Check-out</option>
              <option value="revenue">💰 Báo cáo Doanh số</option>
              <option value="sale">📞 Báo cáo Sale</option>
              <option value="marketing">📣 Báo cáo Marketing</option>
            </select>
            <button
              type="button"
              onClick={handleRefreshAllSystem}
              disabled={refreshingSystem || loading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-indigo-700 active:scale-95 transition disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshingSystem ? 'animate-spin' : ''}`} />
              <span>{refreshingSystem ? 'Đang quét...' : 'Cập nhật báo cáo hệ thống'}</span>
            </button>
          </div>
          <button
            type="button"
            onClick={() => loadData(selectedRecipientId)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            <span>Tải lại</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-semibold flex items-center justify-between ${
            notice.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="opacity-70 hover:opacity-100">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Bố cục 2 cột theo Người Nhận */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* CỘT TRÁI: Danh sách Người Nhận */}
        <div className="lg:col-span-4 rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
          <div className="border-b border-slate-100 px-4 py-3 flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wide text-slate-600 flex items-center gap-1.5">
              <Users className="h-4 w-4 text-blue-600" />
              Nơi nhận ({recipientList.length})
            </span>
            <button
              type="button"
              onClick={() => setShowAddPerson(v => !v)}
              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-700"
            >
              <UserPlus className="h-3.5 w-3.5" />
              <span>Thêm cá nhân / nhóm</span>
            </button>
          </div>

          {/* Box thêm nhanh Cá nhân hoặc Nhóm Telegram */}
          {showAddPerson && (
            <div className="border-b border-blue-100 bg-blue-50/60 p-3 space-y-2.5 text-xs">
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-white p-1 border border-blue-200">
                <button
                  type="button"
                  onClick={() => { setAddTargetTab('person'); setContactSearch(''); }}
                  className={`rounded-md py-1 text-[11px] font-bold transition ${
                    addTargetTab === 'person' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  👤 Cá nhân ({contacts.length})
                </button>
                <button
                  type="button"
                  onClick={() => { setAddTargetTab('group'); setContactSearch(''); }}
                  className={`rounded-md py-1 text-[11px] font-bold transition ${
                    addTargetTab === 'group' ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  👥 Nhóm Telegram ({groups.length})
                </button>
              </div>

              <div className="relative">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2" />
                <input
                  type="text"
                  value={contactSearch}
                  onChange={(e) => setContactSearch(e.target.value)}
                  placeholder={addTargetTab === 'person' ? 'Tìm tên nhân sự hoặc ID...' : 'Tìm tên nhóm Telegram...'}
                  className="w-full rounded-lg border border-blue-200 bg-white pl-8 pr-3 py-1.5 text-xs focus:border-blue-500 focus:outline-none"
                />
              </div>

              {addTargetTab === 'person' ? (
                <div className="max-h-40 overflow-y-auto space-y-1">
                  {filteredContacts.slice(0, 15).map(c => (
                    <button
                      key={c.telegram_id}
                      type="button"
                      onClick={() => handleAddPerson(c.telegram_id, c.full_name)}
                      className="w-full flex items-center justify-between rounded-lg bg-white px-2.5 py-1.5 text-left border border-slate-200 hover:border-blue-400 hover:bg-blue-50 transition"
                    >
                      <span className="font-semibold text-slate-800 truncate">👤 {c.full_name}</span>
                      <span className="font-mono text-[10px] text-slate-500 shrink-0 ml-2">{c.telegram_id}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="max-h-40 overflow-y-auto space-y-1">
                  {groups
                    .filter(g => !contactSearch.trim() || String(g.group_name || '').toLowerCase().includes(contactSearch.trim().toLowerCase()) || String(g.telegram_group_id || '').includes(contactSearch.trim()))
                    .map(g => (
                      <button
                        key={g.telegram_group_id}
                        type="button"
                        onClick={() => handleAddPerson(g.telegram_group_id, `Nhóm: ${g.group_name}`)}
                        className="w-full flex items-center justify-between rounded-lg bg-white px-2.5 py-1.5 text-left border border-slate-200 hover:border-emerald-400 hover:bg-emerald-50 transition"
                      >
                        <span className="font-semibold text-slate-800 truncate">👥 {g.group_name}</span>
                        <span className="font-mono text-[10px] text-slate-500 shrink-0 ml-2">{g.telegram_group_id}</span>
                      </button>
                    ))}
                </div>
              )}

              <div className="border-t border-blue-200/70 pt-2 flex gap-1.5">
                <input
                  type="text"
                  value={manualId}
                  onChange={(e) => setManualId(e.target.value)}
                  placeholder="Hoặc nhập ID mới"
                  className="w-1/2 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-[11px]"
                />
                <input
                  type="text"
                  value={manualLabel}
                  onChange={(e) => setManualLabel(e.target.value)}
                  placeholder="Tên gợi nhớ"
                  className="w-1/2 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px]"
                />
                <button
                  type="button"
                  onClick={() => handleAddPerson(manualId, manualLabel)}
                  className="rounded-lg bg-blue-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-blue-700 shrink-0"
                >
                  OK
                </button>
              </div>
            </div>
          )}

          {/* Danh sách từng người */}
          <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
            {recipientList.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                Bấm <b>"Thêm người"</b> để chọn nick Telegram nhận báo cáo.
              </div>
            ) : (
              recipientList.map(person => {
                const isSelected = String(person.telegram_id) === String(selectedRecipientId);
                return (
                  <button
                    key={person.telegram_id}
                    type="button"
                    onClick={() => handleSelectPerson(person)}
                    className={`w-full px-4 py-3 text-left flex items-center justify-between gap-2 transition ${
                      isSelected ? 'bg-blue-50 border-l-4 border-blue-600' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5">
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold shrink-0 ${
                          person.isGroup ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-blue-800'
                        }`}>
                          {person.isGroup ? '👥 Nhóm' : '👤 Cá nhân'}
                        </span>
                        <span className="text-sm font-bold text-slate-900 truncate">{person.label}</span>
                      </div>
                      <div className="font-mono text-[10px] text-slate-400">ID: {person.telegram_id}</div>
                      {person.groupNames?.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {person.groupNames.map(gn => (
                            <span key={gn} className="rounded-md bg-slate-100 border border-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 truncate max-w-[180px]">
                              {gn}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold shrink-0 ${
                      person.count > 0 ? 'bg-blue-100 text-blue-800' : 'bg-slate-100 text-slate-500'
                    }`}>
                      {person.count} lịch
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* CỘT PHẢI: Tích chọn nhóm & khung giờ cho người đang chọn */}
        <div className="lg:col-span-8 space-y-4">
          {!selectedRecipientId ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center text-xs text-slate-500">
              Chọn 1 người ở cột bên trái (hoặc bấm <b>"Thêm người"</b>) để tích chọn các nhóm cần báo cáo.
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
              {/* Thanh tiêu đề người đang sửa + nút Lưu duy nhất */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <input
                    type="text"
                    value={selectedRecipientLabel}
                    onChange={(e) => { setSelectedRecipientLabel(e.target.value); setDirty(true); }}
                    className="text-base font-bold text-slate-900 border-b border-transparent hover:border-slate-300 focus:border-blue-500 focus:outline-none bg-transparent"
                  />
                  <span className="rounded-md bg-blue-50 px-2 py-0.5 font-mono text-xs font-semibold text-blue-700">
                    ID: {selectedRecipientId}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleTestAllForCurrent}
                    disabled={testingId === 'ALL' || draftItems.length === 0}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-blue-300 bg-blue-50 px-3.5 py-2 text-xs font-bold text-blue-700 hover:bg-blue-100 disabled:opacity-50"
                  >
                    <Send className="h-4 w-4" />
                    <span>{testingId === 'ALL' ? 'Đang gửi thử...' : `Gửi thử ngay (${draftItems.length})`}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSavePerson}
                    disabled={saving}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white shadow-xs transition ${
                      dirty ? 'bg-blue-600 hover:bg-blue-700' : 'bg-emerald-600 hover:bg-emerald-700'
                    } disabled:opacity-50`}
                  >
                    <Save className="h-4 w-4" />
                    <span>{saving ? 'Đang lưu...' : (dirty ? 'Lưu cấu hình' : 'Đã lưu · Lưu lại')}</span>
                  </button>
                </div>
              </div>

              {/* Khung giờ & Nội dung chung (chọn 1 lần, áp dụng nhanh) */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-slate-700 flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5 text-amber-600" />
                    Chọn nhanh Khung giờ &amp; Nội dung (tự đồng bộ ngay cho tất cả nhóm đã tích)
                  </span>
                </div>

                {/* Preset giờ 1 chạm */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {SCHEDULE_PRESETS.map((p, idx) => {
                    const active = defaultSchedule.trigger_mode === p.trigger_mode
                      && defaultSchedule.send_time === p.send_time
                      && Number(defaultSchedule.interval_days) === Number(p.interval_days);
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => updateScheduleForAll({
                          trigger_mode: p.trigger_mode,
                          send_time: p.send_time,
                          interval_days: p.interval_days
                        })}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold border transition ${
                          active
                            ? 'border-amber-600 bg-amber-600 text-white'
                            : 'border-amber-200 bg-white text-amber-900 hover:bg-amber-50'
                        }`}
                      >
                        <Zap className="h-3 w-3" />
                        <span>{p.label}</span>
                      </button>
                    );
                  })}
                  <input
                    type="time"
                    value={defaultSchedule.send_time}
                    onChange={(e) => updateScheduleForAll({ send_time: e.target.value })}
                    className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-bold"
                  />
                </div>

                {/* Nội dung báo cáo 1 chạm */}
                <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-200/70">
                  {CONTENT_PILLS.map(pill => {
                    const on = Boolean(defaultContent[pill.key]);
                    return (
                      <button
                        key={pill.key}
                        type="button"
                        onClick={() => toggleContentPillForAll(pill.key)}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold border transition ${
                          on
                            ? 'border-emerald-600 bg-emerald-600 text-white'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {on && <CheckCircle2 className="h-3 w-3" />}
                        <span>{pill.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Tìm & Tích chọn nhóm */}
              <div className="space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800">
                    Tích chọn nhóm cần báo cáo ({new Set(draftItems.map(i => String(i.source_group_id))).size} nhóm · {draftItems.length} lịch)
                  </span>
                  <div className="relative sm:w-64">
                    <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2" />
                    <input
                      type="text"
                      value={groupSearch}
                      onChange={(e) => setGroupSearch(e.target.value)}
                      placeholder="Tìm tên nhóm..."
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-3 py-1.5 text-xs focus:bg-white focus:border-blue-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                  {filteredGroups.map(group => {
                    const gid = String(group.telegram_group_id);
                    const groupDrafts = draftItems
                      .map((item, idx) => ({ item, idx }))
                      .filter(x => String(x.item.source_group_id) === gid);
                    const isChecked = groupDrafts.length > 0;

                    return (
                      <div
                        key={gid}
                        className={`rounded-xl border p-3 transition ${
                          isChecked ? 'border-blue-300 bg-blue-50/40' : 'border-slate-200 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex items-center gap-2.5 cursor-pointer min-w-0 flex-1">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => handleToggleGroup(group)}
                              className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 shrink-0"
                            />
                            <span className="text-xs font-bold text-slate-900 truncate">{group.group_name}</span>
                            <span className="font-mono text-[10px] text-slate-400 hidden sm:inline">{gid}</span>
                          </label>

                          {isChecked && (
                            <button
                              type="button"
                              onClick={() => handleAddExtraSlotForGroup(group)}
                              className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-white px-2 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-50 shrink-0"
                              title="Thêm thêm 1 khung giờ khác cho cùng nhóm này"
                            >
                              <Plus className="h-3 w-3" />
                              <span>Thêm giờ</span>
                            </button>
                          )}
                        </div>

                        {/* Các khung giờ đã chọn cho nhóm này */}
                        {isChecked && (
                          <div className="mt-2.5 pl-6 space-y-2">
                            {groupDrafts.map(({ item, idx }) => (
                              <div
                                key={`${gid}-${idx}`}
                                className="flex flex-wrap items-center gap-2 rounded-lg border border-blue-200/80 bg-white px-2.5 py-2 text-[11px]"
                              >
                                <select
                                  value={item.report_type}
                                  onChange={(e) => handleUpdateDraftIndex(idx, { report_type: e.target.value })}
                                  className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-semibold text-slate-800"
                                >
                                  {REPORT_TYPES.map(t => (
                                    <option key={t.value} value={t.value}>{t.label}</option>
                                  ))}
                                </select>

                                <select
                                  value={item.trigger_mode}
                                  onChange={(e) => handleUpdateDraftIndex(idx, { trigger_mode: e.target.value })}
                                  className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-slate-700"
                                >
                                  <option value="FIXED_TIME">Đúng giờ</option>
                                  <option value="AFTER_ALL_CHECKOUT">Sau check-out</option>
                                </select>

                                <input
                                  type="time"
                                  value={item.send_time}
                                  onChange={(e) => handleUpdateDraftIndex(idx, { send_time: e.target.value })}
                                  className="rounded-md border border-slate-200 bg-white px-2 py-1 font-bold text-slate-900"
                                />

                                <select
                                  value={item.interval_days}
                                  onChange={(e) => handleUpdateDraftIndex(idx, { interval_days: Number(e.target.value) })}
                                  className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-slate-700"
                                >
                                  <option value={1}>Hàng ngày</option>
                                  <option value={2}>2 ngày</option>
                                  <option value={3}>3 ngày</option>
                                  <option value={7}>7 ngày</option>
                                </select>

                                <div className="ml-auto flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleTestDraftOrRule(item, idx)}
                                    disabled={testingId === (item.id || `draft-${idx}`)}
                                    className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50"
                                  >
                                    <Send className="h-3 w-3" />
                                    <span>{testingId === (item.id || `draft-${idx}`) ? 'Đang gửi...' : 'Gửi thử'}</span>
                                  </button>
                                  {groupDrafts.length > 1 && (
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveDraftIndex(idx)}
                                      className="rounded-md p-1 text-rose-500 hover:bg-rose-50"
                                      title="Xóa khung giờ này"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </div>

                                {/* Nếu chọn Đồng bộ từ Link Sheet/Excel -> hiện ô dán link ngay dưới */}
                                {item.report_type === 'sheet_sync' && (
                                  <div className="w-full pt-2 mt-1 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-12 gap-2">
                                    <input
                                      type="text"
                                      value={item.content_options?.sheet_url || ''}
                                      onChange={(e) => handleUpdateDraftIndex(idx, {
                                        content_options: { ...(item.content_options || {}), sheet_url: e.target.value }
                                      })}
                                      placeholder="🔗 Dán Link Google Sheet (vd: https://docs.google.com/spreadsheets/d/.../edit?gid=...)"
                                      className="sm:col-span-6 rounded-md border border-emerald-300 bg-emerald-50/40 px-2.5 py-1.5 text-[11px] focus:bg-white focus:border-emerald-500 focus:outline-none"
                                    />
                                    <input
                                      type="text"
                                      value={item.content_options?.sheet_title || ''}
                                      onChange={(e) => handleUpdateDraftIndex(idx, {
                                        content_options: { ...(item.content_options || {}), sheet_title: e.target.value }
                                      })}
                                      placeholder="Tiêu đề (vd: LỊCH CHIA CA / CHIA SỐ)"
                                      className="sm:col-span-3 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[11px] focus:border-blue-500 focus:outline-none"
                                    />
                                    <select
                                      value={item.content_options?.sheet_mode || 'AUTO_TODAY_ROW'}
                                      onChange={(e) => handleUpdateDraftIndex(idx, {
                                        content_options: { ...(item.content_options || {}), sheet_mode: e.target.value }
                                      })}
                                      className="sm:col-span-3 rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] font-medium text-slate-700"
                                    >
                                      <option value="AUTO_TODAY_ROW">Đọc dòng ngày hôm nay</option>
                                      <option value="TABLE_RANGE">Đọc toàn bộ bảng</option>
                                    </select>
                                  </div>
                                )}

                                {(item.report_type === 'sheet_sync' || item.report_type === 'lead_share') && (
                                  <div className="w-full flex flex-wrap items-center gap-2 text-[11px] text-emerald-900 bg-emerald-50/60 border border-emerald-200/70 rounded-md px-2.5 py-1.5 mt-1">
                                    <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold">
                                      <input
                                        type="checkbox"
                                        checked={item.content_options?.watch_sheet_changes !== false}
                                        onChange={(e) => handleUpdateDraftIndex(idx, {
                                          content_options: { ...(item.content_options || {}), watch_sheet_changes: e.target.checked }
                                        })}
                                        className="rounded border-emerald-400 text-emerald-600 focus:ring-emerald-500"
                                      />
                                      <span>🔄 Tự động quét lại Sheet mỗi</span>
                                    </label>
                                    <select
                                      value={Number(item.content_options?.watch_interval_minutes) || 5}
                                      onChange={(e) => handleUpdateDraftIndex(idx, {
                                        content_options: { ...(item.content_options || {}), watch_interval_minutes: Number(e.target.value) }
                                      })}
                                      className="rounded border border-emerald-300 bg-white px-2 py-0.5 font-bold text-emerald-900"
                                    >
                                      <option value={1}>1 phút</option>
                                      <option value={5}>5 phút</option>
                                      <option value={10}>10 phút</option>
                                      <option value={15}>15 phút</option>
                                      <option value={30}>30 phút</option>
                                    </select>
                                    <span className="font-semibold">— gửi cập nhật ngay nếu có thay đổi trước</span>
                                    <input
                                      type="time"
                                      value={item.content_options?.watch_until_time || '08:30'}
                                      onChange={(e) => handleUpdateDraftIndex(idx, {
                                        content_options: { ...(item.content_options || {}), watch_until_time: e.target.value }
                                      })}
                                      className="rounded border border-emerald-300 bg-white px-2 py-0.5 font-bold text-emerald-900"
                                    />
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
