import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Barcode,
  Calculator,
  Download,
  Filter,
  LayoutDashboard,
  Package,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Wallet,
  X
} from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL || '/api';

function adminHeaders() {
  const token = localStorage.getItem('admin_token');
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function fmtVnd(v) {
  return `${Math.round(Number(v) || 0).toLocaleString('vi-VN')}đ`;
}

function fmtNum(v) {
  return (Math.round((Number(v) || 0) * 100) / 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
}

function todayVN() {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

function computePresetRange(preset) {
  const today = todayVN();
  const [y, m, d] = today.split('-').map(Number);
  if (preset === 'TODAY') return { start: today, end: today };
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

export default function AccountingOverview({ groups = [], onNavigate, pricingOnly = false }) {
  // 3 tabs rõ ràng: 'overview' (Tổng hợp) | 'code_report' (Báo cáo Code hàng) | 'code_pricing' (Nhập giá Code đồng bộ Kho)
  const [activeSubTab, setActiveSubTab] = useState(pricingOnly ? 'code_pricing' : 'overview');
  const [timePreset, setTimePreset] = useState('THIS_MONTH');
  const [startDate, setStartDate] = useState(() => computePresetRange('THIS_MONTH').start);
  const [endDate, setEndDate] = useState(() => computePresetRange('THIS_MONTH').end);
  const [branch, setBranch] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [toast, setToast] = useState(null);

  const [accData, setAccData] = useState({
    summary: {},
    products: [],
    customerOrders: [],
    services: []
  });

  // Draft edits in Tab 3 (Nhập giá Code đồng bộ Kho)
  const [drafts, setDrafts] = useState({});
  const [pricingSearch, setPricingSearch] = useState('');
  const [pricingFilter, setPricingFilter] = useState('ALL');
  const [pricingCategory, setPricingCategory] = useState('ALL');

  // Add new Code hàng modal
  const [showAddCodeModal, setShowAddCodeModal] = useState(false);
  const [newCodeForm, setNewCodeForm] = useState({
    product_code: '',
    product_name: '',
    base_unit: 'cái',
    category_name: '',
    supplier_name: '',
    cost_price: '',
    sell_price: '',
    reorder_target: ''
  });

  // Tab 2 (Báo cáo Code hàng) filters & visual view
  const [codeReportSearch, setCodeReportSearch] = useState('');
  const [customerFilter, setCustomerFilter] = useState('ALL');
  const [codeProductFilter, setCodeProductFilter] = useState('ALL');
  const [codeStatusFilter, setCodeStatusFilter] = useState('ALL');
  const [codeSortBy, setCodeSortBy] = useState('EXPORT_QTY'); // 'EXPORT_QTY' | 'COST' | 'LOW_STOCK' | 'NEED_IMPORT'
  const [codeViewMode, setCodeViewMode] = useState('codes'); // 'codes' | 'customers' | 'calculator'

  // 1-Customer Cost Calculator
  const [selectedServiceId, setSelectedServiceId] = useState('');
  const [simItems, setSimItems] = useState([]);

  // Cross-group revenue summary (Tab 1 Overview)
  const [revSummary, setRevSummary] = useState({
    branchRevenue: 0,
    telesaleRevenue: 0,
    adsSpend: 0,
    customerBill: 0,
    customerPaid: 0,
    customerDebt: 0,
    penaltyTotal: 0,
    penaltyCount: 0,
    groupBreakdown: []
  });

  const notify = (type, text) => {
    setToast({ type, text });
    window.setTimeout(() => setToast(null), 3500);
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const relevantGroups = pricingOnly
        ? []
        : groups.filter(g => ['branch_report', 'telesale', 'customer', 'customer_record'].includes(g.bot_role));

      const qs = new URLSearchParams({ startDate, endDate, branch });
      const [accRes, penaltyRes, ...groupResults] = await Promise.all([
        fetch(`${API_URL}/admin/accounting/overview?${qs.toString()}`, { headers: adminHeaders() })
          .then(r => (r.ok ? r.json() : null))
          .catch(() => null),
        pricingOnly
          ? Promise.resolve(null)
          : fetch(`${API_URL}/admin/penalties/summary?startDate=${startDate}&endDate=${endDate}`, { headers: adminHeaders() })
            .then(r => (r.ok ? r.json() : null))
            .catch(() => null),
        ...relevantGroups.map(g =>
          fetch(
            `${API_URL}/admin/dashboard/group-overview?groupId=${encodeURIComponent(g.telegram_group_id)}&startDate=${startDate}&endDate=${endDate}`,
            { headers: adminHeaders() }
          ).then(r => (r.ok ? r.json() : null)).catch(() => null)
        )
      ]);

      if (accRes?.success) {
        setAccData({
          summary: accRes.summary || {},
          products: accRes.products || [],
          customerOrders: accRes.customerOrders || [],
          services: accRes.services || []
        });
        setDrafts({});
      }

      let branchRevenue = 0;
      let telesaleRevenue = 0;
      let adsSpend = 0;
      let customerBill = 0;
      let customerPaid = 0;
      let customerDebt = 0;
      const groupBreakdown = [];

      for (const data of groupResults) {
        if (!data || data.mode !== 'role_specific') continue;
        const items = data.recentItems || [];
        if (data.cardMode === 'branch_report') {
          const rev = items.reduce((s, i) => s + Number(i.metrics?.totalRev || 0), 0);
          branchRevenue += rev;
          groupBreakdown.push({ id: data.group?.telegram_group_id, name: data.group?.group_name, type: 'Doanh số cơ sở', count: items.length, amount: rev, tab: 'branch-report' });
        } else if (data.cardMode === 'telesale') {
          const rev = items.reduce((s, i) => s + Number(i.metrics?.revenue || 0), 0);
          telesaleRevenue += rev;
          groupBreakdown.push({ id: data.group?.telegram_group_id, name: data.group?.group_name, type: 'Doanh số Telesale', count: items.length, amount: rev, tab: 'telesale' });
        } else if (data.cardMode === 'telesale_ads') {
          const spend = items.reduce((s, i) => s + Number(i.metrics?.spend || 0), 0);
          adsSpend += spend;
          groupBreakdown.push({ id: data.group?.telegram_group_id, name: data.group?.group_name, type: 'Chi tiêu Ads', count: items.length, amount: spend, isExpense: true, tab: 'telesale' });
        } else if (data.cardMode === 'customer') {
          const bill = items.reduce((s, i) => s + Number(i.metrics?.bill || 0), 0);
          const paid = items.reduce((s, i) => s + Number(i.metrics?.paid || 0), 0);
          const debt = items.reduce((s, i) => s + Number(i.metrics?.debt || 0), 0);
          customerBill += bill;
          customerPaid += paid;
          customerDebt += debt;
          groupBreakdown.push({ id: data.group?.telegram_group_id, name: data.group?.group_name, type: 'Hồ sơ KH (Bill / Công nợ)', count: items.length, amount: bill, extra: debt > 0 ? `Nợ: ${fmtVnd(debt)}` : 'Đủ thanh toán', tab: 'dashboard' });
        }
      }

      setRevSummary({
        branchRevenue,
        telesaleRevenue,
        adsSpend,
        customerBill,
        customerPaid,
        customerDebt,
        penaltyTotal: Number(penaltyRes?.summary?.total_amount || 0),
        penaltyCount: Number(penaltyRes?.summary?.total_records || 0),
        groupBreakdown
      });
    } finally {
      setLoading(false);
    }
  }, [groups, startDate, endDate, branch]);

  useEffect(() => {
    const id = window.setTimeout(loadAll, 0);
    return () => window.clearTimeout(id);
  }, [loadAll]);

  const applyPreset = (preset) => {
    const r = computePresetRange(preset);
    setTimePreset(preset);
    setStartDate(r.start);
    setEndDate(r.end);
  };

  const productById = useMemo(
    () => new Map(accData.products.map(p => [p.id, p])),
    [accData.products]
  );

  // Live products merged with unsaved drafts
  const liveProducts = useMemo(() => accData.products.map(p => {
    const d = drafts[p.id];
    const productCode = d && d.product_code !== undefined ? d.product_code : (p.product_code || '');
    const categoryName = d && d.category_name !== undefined ? d.category_name : (p.category_name || '');
    const supplierName = d && d.supplier_name !== undefined ? d.supplier_name : (p.supplier_name || '');
    const costPrice = d && d.cost_price !== undefined ? Number(d.cost_price || 0) : p.cost_price;
    const sellPrice = d && d.sell_price !== undefined ? Number(d.sell_price || 0) : p.sell_price;
    const reorderTarget = d && d.reorder_target !== undefined ? Number(d.reorder_target || 0) : p.reorder_target;
    const safeStock = Math.max(0, p.active_stock);
    const needImportQty = reorderTarget > 0 ? Math.max(0, Math.round((reorderTarget - safeStock) * 100) / 100) : 0;
    return {
      ...p,
      product_code: productCode,
      category_name: categoryName,
      supplier_name: supplierName,
      cost_price: costPrice,
      sell_price: sellPrice,
      reorder_target: reorderTarget,
      stock_value: Math.round(safeStock * costPrice),
      imported_cost: Math.round(p.imported_qty * costPrice),
      customer_export_cost: Math.round(p.customer_export_qty * costPrice),
      customer_export_sell: Math.round(p.customer_export_qty * sellPrice),
      need_import_qty: needImportQty,
      need_import_cost: Math.round(needImportQty * costPrice),
      isDirty: Boolean(d)
    };
  }), [accData.products, drafts]);

  const categoryOptions = useMemo(() => (
    Array.from(new Set(liveProducts.map(p => String(p.category_name || '').trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'vi'))
  ), [liveProducts]);

  const supplierOptions = useMemo(() => (
    Array.from(new Set(liveProducts.map(p => String(p.supplier_name || '').trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'vi'))
  ), [liveProducts]);

  const packSpecOptions = useMemo(() => {
    const defaults = ['10 ống/hộp', '12 sợi/hộp', '36 sợi/hộp', '100 cái/hộp', '100 ống/hộp', '50 cái/hộp', '20 gói/hộp', '10 lọ/hộp'];
    const fromData = liveProducts.map(p => String(p.pack_spec || '').trim()).filter(Boolean);
    return Array.from(new Set([...fromData, ...defaults])).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [liveProducts]);

  const unitOptions = useMemo(() => {
    const defaults = ['Hộp', 'Thùng', 'Lốc', 'Vỉ', 'Gói', 'Chai', 'Lọ', 'Bộ', 'Cái', 'Ống', 'Sợi', 'Chiếc', 'ml', 'Tuýp'];
    const fromData = liveProducts.flatMap(p => [String(p.import_unit || '').trim(), String(p.base_unit || '').trim()]).filter(Boolean);
    return Array.from(new Set([...fromData, ...defaults]));
  }, [liveProducts]);

  const customerOptions = useMemo(() => {
    const counts = new Map();
    for (const o of accData.customerOrders) {
      const name = String(o.customer_name || 'Khách lẻ').trim();
      counts.set(name, (counts.get(name) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => a.value.localeCompare(b.value, 'vi'));
  }, [accData.customerOrders]);

  // Filtered products for Tab 3 (Nhập giá Code đồng bộ Kho)
  const filteredPricingProducts = useMemo(() => {
    const q = pricingSearch.trim().toLowerCase();
    return liveProducts.filter(p => {
      if (pricingFilter === 'NO_CODE' && p.product_code.trim()) return false;
      if (pricingFilter === 'HAS_CODE' && !p.product_code.trim()) return false;
      if (pricingFilter === 'UNPRICED' && p.cost_price > 0) return false;
      if (pricingFilter === 'PRICED' && p.cost_price <= 0) return false;
      if (pricingFilter === 'NEED_IMPORT' && p.need_import_qty <= 0) return false;
      if (pricingCategory !== 'ALL' && p.category_name.trim() !== pricingCategory) return false;
      if (q && !`${p.product_code} ${p.product_name} ${p.category_name} ${p.supplier_name}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [liveProducts, pricingSearch, pricingFilter, pricingCategory]);

  // Filtered Customer Orders for Tab 2 (Báo cáo Code hàng — lọc theo Cơ sở, Khách hàng, Mã Code/SP)
  const filteredCustomerOrders = useMemo(() => {
    const q = codeReportSearch.trim().toLowerCase();
    return accData.customerOrders.filter(o => {
      if (customerFilter !== 'ALL' && String(o.customer_name || 'Khách lẻ').trim() !== customerFilter) return false;
      if (codeProductFilter !== 'ALL' && !o.items.some(i => i.product_id === codeProductFilter)) return false;
      if (q) {
        const hay = `${o.order_code} ${o.customer_name} ${o.branch} ${o.items_summary}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [accData.customerOrders, customerFilter, codeProductFilter, codeReportSearch]);

  // Filtered Code Summary for Tab 2 (Báo cáo Code hàng)
  const filteredCodeSummary = useMemo(() => {
    const q = codeReportSearch.trim().toLowerCase();
    // If a specific customer is selected, aggregate quantities from that customer's orders!
    const customerQtyByProd = new Map();
    if (customerFilter !== 'ALL') {
      for (const o of filteredCustomerOrders) {
        for (const item of o.items) {
          customerQtyByProd.set(item.product_id, (customerQtyByProd.get(item.product_id) || 0) + Number(item.qty || 0));
        }
      }
    }
    return liveProducts
      .map(p => {
        if (customerFilter !== 'ALL') {
          const qty = customerQtyByProd.get(p.id) || 0;
          return {
            ...p,
            display_export_qty: qty,
            display_export_cost: Math.round(qty * p.cost_price),
            display_export_sell: Math.round(qty * p.sell_price)
          };
        }
        return {
          ...p,
          display_export_qty: p.customer_export_qty,
          display_export_cost: p.customer_export_cost,
          display_export_sell: p.customer_export_sell
        };
      })
      .filter(p => {
        if (customerFilter !== 'ALL' && p.display_export_qty <= 0) return false;
        if (codeProductFilter !== 'ALL' && p.id !== codeProductFilter) return false;
        if (codeStatusFilter === 'EXPORTED' && p.display_export_qty <= 0) return false;
        if (codeStatusFilter === 'NEED_IMPORT' && p.need_import_qty <= 0) return false;
        if (codeStatusFilter === 'UNPRICED' && p.cost_price > 0) return false;
        if (q && !`${p.product_code} ${p.product_name} ${p.category_name}`.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => {
        if (codeSortBy === 'COST') return b.display_export_cost - a.display_export_cost || b.display_export_qty - a.display_export_qty;
        if (codeSortBy === 'LOW_STOCK') return a.active_stock - b.active_stock;
        if (codeSortBy === 'NEED_IMPORT') return b.need_import_cost - a.need_import_cost || b.need_import_qty - a.need_import_qty;
        return b.display_export_qty - a.display_export_qty || b.display_export_cost - a.display_export_cost;
      });
  }, [liveProducts, customerFilter, filteredCustomerOrders, codeProductFilter, codeStatusFilter, codeReportSearch, codeSortBy]);

  const codeReportKpis = useMemo(() => {
    const totalQty = filteredCodeSummary.reduce((sum, p) => sum + p.display_export_qty, 0);
    const totalCost = filteredCodeSummary.reduce((sum, p) => sum + p.display_export_cost, 0);
    const totalSell = filteredCodeSummary.reduce((sum, p) => sum + p.display_export_sell, 0);
    const needImportCount = filteredCodeSummary.filter(p => p.need_import_qty > 0).length;
    const needImportCost = filteredCodeSummary.reduce((sum, p) => sum + p.need_import_cost, 0);
    const exportedCodes = filteredCodeSummary.filter(p => p.display_export_qty > 0).length;
    const orderCnt = filteredCustomerOrders.length;
    const avgCost = orderCnt > 0 ? Math.round(filteredCustomerOrders.reduce((s, o) => s + o.total_cost, 0) / orderCnt) : 0;
    return { totalQty, totalCost, totalSell, grossProfit: totalSell - totalCost, needImportCount, needImportCost, exportedCodes, orderCnt, avgCost };
  }, [filteredCodeSummary, filteredCustomerOrders]);

  const topExportChart = useMemo(() => {
    const rows = filteredCodeSummary.filter(p => p.display_export_qty > 0).slice(0, 8);
    const maxVal = Math.max(1, ...rows.map(r => r.display_export_qty));
    return rows.map(r => ({ ...r, pct: Math.max(6, Math.round((r.display_export_qty / maxVal) * 100)) }));
  }, [filteredCodeSummary]);

  const topCustomerChart = useMemo(() => {
    const map = new Map();
    for (const o of filteredCustomerOrders) {
      const key = String(o.customer_name || 'Khách lẻ').trim();
      if (!map.has(key)) map.set(key, { name: key, orders: 0, totalCost: 0, totalSell: 0, itemQty: 0 });
      const entry = map.get(key);
      entry.orders += 1;
      entry.totalCost += o.total_cost;
      entry.totalSell += o.total_sell;
      entry.itemQty += o.items.reduce((s, i) => s + Number(i.qty || 0), 0);
    }
    const rows = Array.from(map.values())
      .sort((a, b) => b.totalCost - a.totalCost || b.itemQty - a.itemQty)
      .slice(0, 8);
    const maxVal = Math.max(1, ...rows.map(r => (r.totalCost > 0 ? r.totalCost : r.itemQty)));
    return rows.map(r => ({
      ...r,
      pct: Math.max(8, Math.round(((r.totalCost > 0 ? r.totalCost : r.itemQty) / maxVal) * 100))
    }));
  }, [filteredCustomerOrders]);

  const liveInventoryTotals = useMemo(() => ({
    totalStockValue: liveProducts.reduce((s, p) => s + p.stock_value, 0),
    totalImportedCost: liveProducts.reduce((s, p) => s + p.imported_cost, 0),
    totalNeedImportQty: liveProducts.reduce((s, p) => s + p.need_import_qty, 0),
    totalNeedImportCost: liveProducts.reduce((s, p) => s + p.need_import_cost, 0)
  }), [liveProducts]);

  const updateDraft = (productId, field, rawVal) => {
    const base = productById.get(productId);
    const isText = ['product_code', 'category_name', 'supplier_name', 'invoice_name', 'product_name', 'pack_spec', 'import_unit', 'base_unit'].includes(field);
    const val = isText ? rawVal : (rawVal === '' ? '' : Math.max(0, Number(rawVal) || 0));
    setDrafts(prev => {
      const next = {
        product_code: prev[productId]?.product_code ?? base?.product_code ?? '',
        category_name: prev[productId]?.category_name ?? base?.category_name ?? '',
        supplier_name: prev[productId]?.supplier_name ?? base?.supplier_name ?? '',
        invoice_name: prev[productId]?.invoice_name ?? base?.invoice_name ?? '',
        product_name: prev[productId]?.product_name ?? base?.product_name ?? '',
        pack_spec: prev[productId]?.pack_spec ?? base?.pack_spec ?? '',
        import_unit: prev[productId]?.import_unit ?? base?.import_unit ?? 'Hộp',
        conversion_rate: prev[productId]?.conversion_rate ?? (Number(base?.conversion_rate) || 1),
        base_unit: prev[productId]?.base_unit ?? base?.base_unit ?? 'Cái',
        pack_price: prev[productId]?.pack_price ?? (Number(base?.pack_price) || 0),
        cost_price: prev[productId]?.cost_price ?? (Number(base?.cost_price) || 0),
        sell_price: prev[productId]?.sell_price ?? (Number(base?.sell_price) || 0),
        reorder_target: prev[productId]?.reorder_target ?? (Number(base?.reorder_target) || 0),
        [field]: val
      };
      // Tự động tính Đơn giá theo ĐVT nhỏ = Đơn giá (Hộp) / Quy đổi
      if (field === 'pack_price' || field === 'conversion_rate') {
        const pPrice = Number(next.pack_price) || 0;
        const rate = Math.max(1, Number(next.conversion_rate) || 1);
        if (pPrice > 0) {
          next.cost_price = Math.round((pPrice / rate) * 100) / 100;
        }
      }
      return { ...prev, [productId]: next };
    });
  };

  const dirtyCount = Object.keys(drafts).length;

  const saveAllDrafts = async () => {
    if (dirtyCount === 0) return;
    setSaving(true);
    try {
      const items = Object.entries(drafts).map(([product_id, val]) => ({
        product_id,
        product_code: String(val.product_code || '').trim(),
        category_name: String(val.category_name || '').trim(),
        supplier_name: String(val.supplier_name || '').trim(),
        invoice_name: String(val.invoice_name || '').trim(),
        product_name: String(val.product_name || '').trim(),
        pack_spec: String(val.pack_spec || '').trim(),
        import_unit: String(val.import_unit || '').trim(),
        conversion_rate: Math.max(1, Number(val.conversion_rate) || 1),
        base_unit: String(val.base_unit || '').trim(),
        pack_price: Number(val.pack_price || 0),
        cost_price: Number(val.cost_price || 0),
        sell_price: Number(val.sell_price || 0),
        reorder_target: Number(val.reorder_target || 0)
      }));
      const res = await fetch(`${API_URL}/admin/accounting/pricing/bulk`, {
        method: 'POST',
        headers: { ...adminHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ items })
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Không lưu được bảng giá');
      notify('success', `✅ Đã lưu & đồng bộ về Kho cho ${items.length} mã code hàng!`);
      await loadAll();
    } catch (err) {
      notify('error', `❌ ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleCreateProductCode = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch(`${API_URL}/admin/accounting/products`, {
        method: 'POST',
        headers: { ...adminHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify(newCodeForm)
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Không tạo được mã code hàng');
      notify('success', `✅ Đã thêm code hàng "${newCodeForm.product_name}" và đồng bộ sang Kho!`);
      setShowAddCodeModal(false);
      setNewCodeForm({
        product_code: '',
        product_name: '',
        base_unit: 'cái',
        category_name: '',
        supplier_name: '',
        cost_price: '',
        sell_price: '',
        reorder_target: ''
      });
      await loadAll();
    } catch (err) {
      notify('error', `❌ ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleExportExcel = async () => {
    setExporting(true);
    try {
      const qs = new URLSearchParams({ startDate, endDate, branch });
      const res = await fetch(`${API_URL}/admin/accounting/export?${qs.toString()}`, {
        headers: adminHeaders()
      });
      if (!res.ok) throw new Error('Không xuất được file Excel báo cáo kế toán.');
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `BaoCao_KeToan_CodeHang_${startDate}_${endDate}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      notify('success', '✅ Đã xuất file Excel báo cáo kế toán (3 sheet)!');
    } catch (err) {
      notify('error', `❌ ${err.message}`);
    } finally {
      setExporting(false);
    }
  };

  const loadServiceToSimulator = (svcId) => {
    setSelectedServiceId(svcId);
    const svc = accData.services.find(s => s.id === svcId);
    if (!svc) {
      setSimItems([]);
      return;
    }
    setSimItems(svc.items.map(i => ({ product_id: i.product_id, qty: i.default_quantity })));
  };

  const addSimRow = () => {
    const firstProd = liveProducts[0];
    if (!firstProd) return;
    setSimItems(prev => [...prev, { product_id: firstProd.id, qty: 1 }]);
  };

  const simTotals = useMemo(() => {
    let cost = 0;
    let sell = 0;
    for (const row of simItems) {
      const p = liveProducts.find(x => x.id === row.product_id);
      const qty = Number(row.qty || 0);
      if (p) {
        cost += qty * Number(p.cost_price || 0);
        sell += qty * Number(p.sell_price || 0);
      }
    }
    return { cost: Math.round(cost), sell: Math.round(sell), profit: Math.round(sell - cost) };
  }, [simItems, liveProducts]);

  const s = accData.summary || {};
  const totalRevenue = revSummary.branchRevenue + revSummary.telesaleRevenue;
  const topCostProducts = useMemo(
    () => [...liveProducts].filter(p => p.customer_export_qty > 0).sort((a, b) => b.customer_export_cost - a.customer_export_cost || b.customer_export_qty - a.customer_export_qty).slice(0, 8),
    [liveProducts]
  );

  return (
    <div className="space-y-5">
      {toast && (
        <div className={`fixed bottom-5 right-5 z-50 rounded-xl px-4 py-3 text-xs sm:text-sm font-semibold text-white shadow-xl ${
          toast.type === 'error' ? 'bg-rose-600' : 'bg-emerald-600'
        }`}>
          {toast.text}
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-emerald-100 p-2.5 text-emerald-700 shrink-0">
            <Calculator className="h-6 w-6" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
              {pricingOnly ? 'Nhập & Quản lý Đơn giá Kho' : 'Báo cáo Kế toán & Code hàng'}
            </h1>
            <p className="text-xs sm:text-sm text-slate-500">
              {pricingOnly
                ? 'Chỉ hiển thị trên Web Admin cho các tài khoản được phân quyền — đồng bộ 2 chiều với Kho.'
                : 'Tổng hợp Overview, Báo cáo Code hàng theo cơ sở / khách hàng & Nhập giá code đồng bộ 2 chiều với Kho.'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!pricingOnly && (
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={exporting}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              {exporting ? 'Đang xuất Excel…' : 'Xuất Excel (.xlsx)'}
            </button>
          )}
          <button
            type="button"
            onClick={loadAll}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Đồng bộ kho
          </button>
        </div>
      </div>

      {/* Period & Branch Filter Bar */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5">
            <span className="inline-flex shrink-0 items-center gap-1 text-xs font-bold uppercase tracking-wide text-slate-600 mr-1">
              <Filter className="h-3.5 w-3.5 text-blue-600" />
              Kỳ
            </span>
            {[
              { key: 'TODAY', label: 'Hôm nay' },
              { key: 'LAST_7_DAYS', label: '7 ngày' },
              { key: 'THIS_MONTH', label: 'Tháng này' },
              { key: 'LAST_MONTH', label: 'Tháng trước' },
              { key: 'ALL_TIME', label: 'Tất cả' }
            ].map(p => (
              <button
                key={p.key}
                type="button"
                onClick={() => applyPreset(p.key)}
                className={`shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                  timePreset === p.key ? 'bg-blue-600 text-white shadow-xs' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={branch}
              onChange={e => setBranch(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700"
            >
              <option value="ALL">Tất cả cơ sở (US + UK)</option>
              <option value="US">Cơ sở US (Meditech)</option>
              <option value="UK">Cơ sở UK</option>
            </select>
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
          </div>
        </div>
      </div>

      {/* 3 Sub-tabs rõ ràng (ẩn khi ở chế độ chỉ Nhập đơn giá kho) */}
      {!pricingOnly && (
        <div className="no-scrollbar flex flex-nowrap gap-1.5 sm:gap-2 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1.5 sm:p-2 shadow-sm">
          {[
            { id: 'overview', label: '1. Tổng hợp (Overview)', icon: LayoutDashboard },
            { id: 'code_report', label: `2. Báo cáo Code hàng (${accData.customerOrders.length} đơn)`, icon: Barcode },
            { id: 'code_pricing', label: `3. Nhập giá Code — Đồng bộ Kho (${accData.products.length} mã)`, icon: Package }
          ].map(t => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveSubTab(t.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs sm:px-4 sm:py-2.5 sm:text-sm font-bold transition ${
                  activeSubTab === t.id ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Icon className="h-4 w-4" />
                {t.label}
              </button>
            );
          })}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 1: TỔNG HỢP (OVERVIEW)                                             */}
      {/* ===================================================================== */}
      {activeSubTab === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-2.5 sm:gap-4 xl:grid-cols-4">
            <div className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-3.5 sm:p-5 shadow-sm min-w-0">
              <p className="truncate text-[11px] sm:text-xs font-semibold text-indigo-700">Chi phí vật tư / 1 khách</p>
              <p className="mt-1.5 sm:mt-2 truncate text-lg sm:text-2xl font-bold text-indigo-900">{fmtVnd(s.avgCostPerCustomer)}</p>
              <p className="mt-1 text-[11px] sm:text-xs text-slate-500">
                Xuất khách: {fmtVnd(s.totalExportedCost)} ({s.customerOrderCount || 0} khách)
              </p>
            </div>

            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-3.5 sm:p-5 shadow-sm min-w-0">
              <p className="truncate text-[11px] sm:text-xs font-semibold text-emerald-700">Tiền hàng đã nhập trong kỳ</p>
              <p className="mt-1.5 sm:mt-2 truncate text-lg sm:text-2xl font-bold text-emerald-900">{fmtVnd(liveInventoryTotals.totalImportedCost)}</p>
              <p className="mt-1 text-[11px] sm:text-xs text-slate-500">
                Giá trị tồn kho: {fmtVnd(liveInventoryTotals.totalStockValue)}
              </p>
            </div>

            <div className="rounded-2xl border border-amber-200 bg-amber-50/40 p-3.5 sm:p-5 shadow-sm min-w-0">
              <p className="truncate text-[11px] sm:text-xs font-semibold text-amber-700">Tiền hàng cần nhập thêm</p>
              <p className="mt-1.5 sm:mt-2 truncate text-lg sm:text-2xl font-bold text-amber-900">{fmtVnd(liveInventoryTotals.totalNeedImportCost)}</p>
              <p className="mt-1 text-[11px] sm:text-xs text-slate-500">
                SL cần nhập: {fmtNum(liveInventoryTotals.totalNeedImportQty)} · {s.pricedProducts || 0}/{s.totalProducts || 0} mã có giá
              </p>
            </div>

            <div className="rounded-2xl border border-blue-200 bg-blue-50/40 p-3.5 sm:p-5 shadow-sm min-w-0">
              <p className="truncate text-[11px] sm:text-xs font-semibold text-blue-700">Doanh thu / Chi Ads / Phạt</p>
              <p className="mt-1.5 sm:mt-2 truncate text-lg sm:text-2xl font-bold text-blue-900">{fmtVnd(totalRevenue)}</p>
              <p className="mt-1 text-[11px] sm:text-xs text-slate-500 line-clamp-2">
                Ads: {fmtVnd(revSummary.adsSpend)} · Công nợ: {fmtVnd(revSummary.customerDebt)} · Phạt: {fmtVnd(revSummary.penaltyTotal)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
                <div className="flex items-center gap-2">
                  <Wallet className="h-4 w-4 text-emerald-600" />
                  <h2 className="text-sm font-bold text-slate-900">Tổng hợp Thu / Chi theo nhóm ({revSummary.groupBreakdown.length})</h2>
                </div>
              </div>
              {revSummary.groupBreakdown.length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-400">Chưa có dữ liệu thu/chi trong kỳ.</div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {revSummary.groupBreakdown.map(row => (
                    <div key={row.id} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-slate-50">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-slate-900">{row.name}</p>
                        <p className="text-xs text-slate-500">{row.type} · {row.count} bản ghi{row.extra ? ` · ${row.extra}` : ''}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2.5">
                        <span className={`text-sm font-extrabold ${row.isExpense ? 'text-rose-600' : 'text-emerald-700'}`}>
                          {row.isExpense ? '-' : ''}{fmtVnd(row.amount)}
                        </span>
                        <button
                          type="button"
                          onClick={() => onNavigate?.(row.tab)}
                          className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-blue-600 hover:bg-blue-50"
                        >
                          Xem
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
                <div className="flex items-center gap-2">
                  <Barcode className="h-4 w-4 text-indigo-600" />
                  <h2 className="text-sm font-bold text-slate-900">Top Code hàng xuất nhiều trong kỳ</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSubTab('code_report')}
                  className="text-xs font-semibold text-blue-600 hover:underline"
                >
                  Xem báo cáo Code →
                </button>
              </div>
              {topCostProducts.length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-400">Chưa có vật tư xuất khách trong kỳ này.</div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {topCostProducts.map(p => (
                    <div key={p.id} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-slate-50">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-slate-900">
                          {p.product_code ? `[${p.product_code}] ` : ''}{p.product_name}
                        </p>
                        <p className="text-xs text-slate-500">
                          Xuất: {fmtNum(p.customer_export_qty)} {p.base_unit} · Tồn hiện tại: {fmtNum(p.active_stock)} · Giá code: {fmtVnd(p.cost_price)}
                        </p>
                      </div>
                      <span className="shrink-0 text-sm font-extrabold text-indigo-700">{fmtVnd(p.customer_export_cost)}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: BÁO CÁO CODE HÀNG (TRỰC QUAN — BIỂU ĐỒ + LỌC NHANH)           */}
      {/* ===================================================================== */}
      {activeSubTab === 'code_report' && (
        <div className="space-y-4">
          {/* 4 Thẻ KPI đồng bộ trực tiếp theo bộ lọc Code hàng */}
          <div className="grid grid-cols-2 gap-2.5 sm:gap-4 xl:grid-cols-4">
            <div className="rounded-2xl border border-amber-200 bg-amber-50/40 p-3.5 sm:p-4 shadow-sm min-w-0">
              <p className="truncate text-[11px] sm:text-xs font-semibold text-amber-700">SL Code xuất khách</p>
              <p className="mt-1 truncate text-xl sm:text-2xl font-extrabold text-amber-900">{fmtNum(codeReportKpis.totalQty)}</p>
              <p className="mt-1 text-[11px] text-slate-500">{codeReportKpis.exportedCodes} mã · {codeReportKpis.orderCnt} đơn khách</p>
            </div>
            <div className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-3.5 sm:p-4 shadow-sm min-w-0">
              <p className="truncate text-[11px] sm:text-xs font-semibold text-indigo-700">Tổng vốn Code xuất</p>
              <p className="mt-1 truncate text-xl sm:text-2xl font-extrabold text-indigo-900">{fmtVnd(codeReportKpis.totalCost)}</p>
              <p className="mt-1 text-[11px] text-slate-500">TB / 1 khách: {fmtVnd(codeReportKpis.avgCost)}</p>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-3.5 sm:p-4 shadow-sm min-w-0">
              <p className="truncate text-[11px] sm:text-xs font-semibold text-emerald-700">Giá bán & Lãi gộp</p>
              <p className="mt-1 truncate text-xl sm:text-2xl font-extrabold text-emerald-900">{fmtVnd(codeReportKpis.totalSell)}</p>
              <p className="mt-1 text-[11px] text-slate-500">Lãi gộp: {fmtVnd(codeReportKpis.grossProfit)}</p>
            </div>
            <div className="rounded-2xl border border-rose-200 bg-rose-50/40 p-3.5 sm:p-4 shadow-sm min-w-0">
              <p className="truncate text-[11px] sm:text-xs font-semibold text-rose-700">Tiền hàng cần nhập</p>
              <p className="mt-1 truncate text-xl sm:text-2xl font-extrabold text-rose-900">{fmtVnd(codeReportKpis.needImportCost)}</p>
              <p className="mt-1 text-[11px] text-slate-500">{codeReportKpis.needImportCount} mã dưới định mức tồn</p>
            </div>
          </div>

          {/* Thanh lọc trực quan + nút chọn nhanh trạng thái */}
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { key: 'ALL', label: `Tất cả (${liveProducts.length})` },
                  { key: 'EXPORTED', label: '🔥 Có xuất khách' },
                  { key: 'NEED_IMPORT', label: '⚠️ Cần nhập thêm' },
                  { key: 'UNPRICED', label: '❗ Chưa nhập giá' }
                ].map(pill => (
                  <button
                    key={pill.key}
                    type="button"
                    onClick={() => setCodeStatusFilter(pill.key)}
                    className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                      codeStatusFilter === pill.key
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>
              {(codeReportSearch || customerFilter !== 'ALL' || codeProductFilter !== 'ALL' || codeStatusFilter !== 'ALL') && (
                <button
                  type="button"
                  onClick={() => {
                    setCodeReportSearch('');
                    setCustomerFilter('ALL');
                    setCodeProductFilter('ALL');
                    setCodeStatusFilter('ALL');
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-100"
                >
                  <X className="h-3 w-3" />Xóa lọc
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={codeReportSearch}
                  onChange={e => setCodeReportSearch(e.target.value)}
                  placeholder="Tìm mã code / sản phẩm / khách..."
                  className="w-full rounded-lg border border-slate-200 py-1.5 pl-8 pr-3 text-xs text-slate-700 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <select
                value={customerFilter}
                onChange={e => setCustomerFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
              >
                <option value="ALL">👤 Tất cả Khách hàng ({customerOptions.length})</option>
                {customerOptions.map(c => (
                  <option key={c.value} value={c.value}>{c.value} ({c.count} đơn)</option>
                ))}
              </select>

              <select
                value={codeProductFilter}
                onChange={e => setCodeProductFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
              >
                <option value="ALL">🏷️ Tất cả Mã Code ({liveProducts.length})</option>
                {liveProducts.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.product_code ? `[${p.product_code}] ` : ''}{p.product_name}
                  </option>
                ))}
              </select>

              <select
                value={codeSortBy}
                onChange={e => setCodeSortBy(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
              >
                <option value="EXPORT_QTY">Sắp xếp: Xuất nhiều nhất</option>
                <option value="COST">Sắp xếp: Chi phí vốn cao nhất</option>
                <option value="LOW_STOCK">Sắp xếp: Tồn kho thấp nhất</option>
                <option value="NEED_IMPORT">Sắp xếp: Tiền cần nhập cao nhất</option>
              </select>
            </div>
          </div>

          {/* 2 Biểu đồ thanh ngang trực quan (bấm vào từng thanh để lọc nhanh!) */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-xs sm:text-sm font-bold text-slate-900">📊 Top Mã Code tiêu hao nhiều nhất</h3>
                <span className="text-[11px] text-slate-400">Bấm vào mã để lọc</span>
              </div>
              {topExportChart.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-400">Chưa có vật tư xuất khách trong kỳ lọc.</p>
              ) : (
                <div className="space-y-2.5">
                  {topExportChart.map(item => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setCodeProductFilter(prev => (prev === item.id ? 'ALL' : item.id))}
                      className={`block w-full rounded-xl p-2 text-left transition ${
                        codeProductFilter === item.id ? 'bg-blue-50 ring-1 ring-blue-300' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-bold text-slate-800">
                          {item.product_code ? <span className="mr-1 font-mono text-blue-600">[{item.product_code}]</span> : null}
                          {item.product_name}
                        </span>
                        <span className="shrink-0 font-bold text-slate-700">
                          {fmtNum(item.display_export_qty)} {item.base_unit}
                          {item.display_export_cost > 0 ? ` · ${fmtVnd(item.display_export_cost)}` : ''}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-blue-500 to-indigo-600 transition-all"
                          style={{ width: `${item.pct}%` }}
                        />
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-xs sm:text-sm font-bold text-slate-900">👤 Top Khách hàng dùng vật tư nhiều nhất</h3>
                <span className="text-[11px] text-slate-400">Bấm vào khách để lọc</span>
              </div>
              {topCustomerChart.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-400">Chưa có đơn khách hàng trong kỳ lọc.</p>
              ) : (
                <div className="space-y-2.5">
                  {topCustomerChart.map(c => (
                    <button
                      key={c.name}
                      type="button"
                      onClick={() => setCustomerFilter(prev => (prev === c.name ? 'ALL' : c.name))}
                      className={`block w-full rounded-xl p-2 text-left transition ${
                        customerFilter === c.name ? 'bg-emerald-50 ring-1 ring-emerald-300' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-bold text-slate-800">
                          {c.name} <span className="font-normal text-slate-400">({c.orders} đơn)</span>
                        </span>
                        <span className="shrink-0 font-bold text-emerald-700">
                          {c.totalCost > 0 ? fmtVnd(c.totalCost) : `${fmtNum(c.itemQty)} vật tư`}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-600 transition-all"
                          style={{ width: `${c.pct}%` }}
                        />
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Chuyển góc nhìn chi tiết gọn gàng (không phải cuộn dài 3 bảng liền nhau) */}
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-1.5">
            {[
              { key: 'codes', label: `🏷️ Bảng theo Mã Code (${filteredCodeSummary.length})` },
              { key: 'customers', label: `👤 Chi tiết theo Khách hàng (${filteredCustomerOrders.length} đơn)` },
              { key: 'calculator', label: '🧮 Dự tính chi phí 1 khách / dịch vụ' }
            ].map(v => (
              <button
                key={v.key}
                type="button"
                onClick={() => setCodeViewMode(v.key)}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  codeViewMode === v.key ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>

          {/* Góc nhìn 1: Bảng tổng hợp theo Mã Code hàng */}
          {codeViewMode === 'codes' && (
            <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
                <h2 className="text-sm font-bold text-slate-900">
                  Bảng tổng hợp Mã Code ({filteredCodeSummary.length} mã)
                  {customerFilter !== 'ALL' ? ` — Khách: ${customerFilter}` : ''}
                </h2>
                <span className="text-xs font-bold text-indigo-700">
                  Tổng vốn xuất: {fmtVnd(codeReportKpis.totalCost)}
                </span>
              </div>
              {/* Mobile Card View cho bảng Mã Code */}
              <div className="divide-y divide-slate-100 sm:hidden">
                {filteredCodeSummary.length === 0 ? (
                  <p className="px-4 py-8 text-center text-xs text-slate-400">Không có mã code hàng nào khớp bộ lọc.</p>
                ) : (
                  filteredCodeSummary.map(p => {
                    const stockTone = p.active_stock <= 0
                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                      : p.active_stock <= 5
                        ? 'bg-amber-50 text-amber-700 border-amber-200'
                        : 'bg-emerald-50 text-emerald-700 border-emerald-200';
                    return (
                      <div key={`m-${p.id}`} className="p-3.5 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-slate-900">
                              {p.product_code ? <span className="mr-1 font-mono text-xs text-blue-700">[{p.product_code}]</span> : null}
                              {p.product_name}
                            </p>
                            {p.category_name && <p className="text-[11px] text-slate-400">{p.category_name}</p>}
                          </div>
                          <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-bold ${stockTone}`}>
                            Tồn: {fmtNum(p.active_stock)}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-2 text-[11px]">
                          <div>
                            <p className="text-slate-400">Xuất khách</p>
                            <p className="font-bold text-amber-700">{fmtNum(p.display_export_qty)} {p.base_unit}</p>
                          </div>
                          <div>
                            <p className="text-slate-400">Vốn Code</p>
                            <p className="font-bold text-indigo-800">{fmtVnd(p.display_export_cost)}</p>
                          </div>
                          <div>
                            <p className="text-slate-400">Giá code/đv</p>
                            {p.cost_price > 0 ? (
                              <p className="font-bold text-slate-800">{fmtVnd(p.cost_price)}</p>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setPricingSearch(p.product_name);
                                  setActiveSubTab('code_pricing');
                                }}
                                className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800"
                              >
                                + Nhập giá
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
              <div className="hidden overflow-x-auto sm:block">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="px-3 py-3">Mã Code</th>
                      <th className="px-3 py-3">Sản phẩm</th>
                      <th className="px-3 py-3 text-right">Tồn kho ({branch === 'ALL' ? 'US+UK' : branch})</th>
                      <th className="px-3 py-3 text-right">SL Xuất khách</th>
                      <th className="px-3 py-3 text-right">Giá code</th>
                      <th className="px-3 py-3 text-right">Tổng vốn xuất</th>
                      <th className="px-3 py-3 text-right">Giá bán / Lãi</th>
                      <th className="px-3 py-3 text-right">Cần nhập</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredCodeSummary.length === 0 ? (
                      <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-400">Không có mã code hàng nào khớp bộ lọc.</td></tr>
                    ) : (
                      filteredCodeSummary.map(p => {
                        const stockTone = p.active_stock <= 0
                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                          : p.active_stock <= 5
                            ? 'bg-amber-50 text-amber-700 border-amber-200'
                            : 'bg-emerald-50 text-emerald-700 border-emerald-200';
                        return (
                          <tr key={p.id} className="hover:bg-slate-50/70">
                            <td className="px-3 py-2.5 font-mono text-xs font-bold text-blue-700 whitespace-nowrap">
                              {p.product_code || <span className="text-slate-400 font-sans font-normal">—</span>}
                            </td>
                            <td className="px-3 py-2.5">
                              <p className="font-bold text-slate-900">{p.product_name}</p>
                              {p.category_name && <p className="text-[10px] text-slate-400">{p.category_name}</p>}
                            </td>
                            <td className="px-3 py-2.5 text-right whitespace-nowrap">
                              <span className={`inline-block rounded-full border px-2 py-0.5 text-[11px] font-bold ${stockTone}`}>
                                {fmtNum(p.active_stock)} {p.base_unit}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-right font-bold text-amber-700">{fmtNum(p.display_export_qty)}</td>
                            <td className="px-3 py-2.5 text-right whitespace-nowrap">
                              {p.cost_price > 0 ? (
                                <span className="font-semibold text-slate-800">{fmtVnd(p.cost_price)}</span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPricingSearch(p.product_name);
                                    setActiveSubTab('code_pricing');
                                  }}
                                  className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800 hover:bg-amber-200"
                                >
                                  + Nhập giá
                                </button>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-right font-bold text-indigo-800 whitespace-nowrap">{fmtVnd(p.display_export_cost)}</td>
                            <td className="px-3 py-2.5 text-right whitespace-nowrap">
                              <p className="font-bold text-emerald-700">{fmtVnd(p.display_export_sell)}</p>
                              {p.display_export_sell > 0 && (
                                <p className="text-[10px] text-blue-600">Lãi: {fmtVnd(p.display_export_sell - p.display_export_cost)}</p>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-right whitespace-nowrap">
                              {p.need_import_qty > 0 ? (
                                <span className="font-bold text-rose-700">{fmtNum(p.need_import_qty)} ({fmtVnd(p.need_import_cost)})</span>
                              ) : <span className="text-slate-400">—</span>}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Góc nhìn 2: Chi tiết chi phí Code theo từng Khách hàng */}
          {codeViewMode === 'customers' && (
            <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
                <h2 className="text-sm font-bold text-slate-900">
                  Chi tiết chi phí Code theo từng Khách hàng ({filteredCustomerOrders.length} đơn)
                </h2>
                <span className="text-xs font-bold text-emerald-700">
                  TB / 1 khách: {fmtVnd(codeReportKpis.avgCost)}
                </span>
              </div>
              {/* Mobile Card View cho đơn khách hàng */}
              <div className="divide-y divide-slate-100 sm:hidden">
                {filteredCustomerOrders.length === 0 ? (
                  <p className="px-4 py-8 text-center text-xs text-slate-400">Không có đơn xuất khách nào khớp bộ lọc.</p>
                ) : (
                  filteredCustomerOrders.map(o => (
                    <div key={`mo-${o.order_id}`} className="p-3.5 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-slate-900">{o.customer_name}</p>
                          <p className="text-[11px] text-slate-500">{o.doc_date} · {o.order_code} · Cơ sở {o.branch}</p>
                        </div>
                        <span className="shrink-0 text-xs font-extrabold text-indigo-800">{fmtVnd(o.total_cost)}</span>
                      </div>
                      <p className="line-clamp-2 text-xs text-slate-600">{o.items_summary}</p>
                      <div className="flex items-center justify-between text-[11px] pt-0.5">
                        <span className="font-semibold text-emerald-700">Bán: {fmtVnd(o.total_sell)}</span>
                        <span className={`font-bold ${o.gross_profit >= 0 ? 'text-blue-700' : 'text-rose-600'}`}>
                          Lãi gộp: {fmtVnd(o.gross_profit)}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
              <div className="hidden overflow-x-auto sm:block">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="px-3 py-3">Ngày</th>
                      <th className="px-3 py-3">Mã đơn / Cơ sở</th>
                      <th className="px-3 py-3">Khách hàng</th>
                      <th className="px-3 py-3">Chi tiết Code vật tư xuất</th>
                      <th className="px-3 py-3 text-right">Chi phí vốn (Code)</th>
                      <th className="px-3 py-3 text-right">Giá bán</th>
                      <th className="px-3 py-3 text-right">Lãi gộp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredCustomerOrders.length === 0 ? (
                      <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">Không có đơn xuất khách nào khớp bộ lọc.</td></tr>
                    ) : (
                      filteredCustomerOrders.map(o => (
                        <tr key={o.order_id} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">{o.doc_date}</td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <p className="font-bold text-slate-900">{o.order_code}</p>
                            <p className="text-[10px] text-slate-400">Cơ sở {o.branch}</p>
                          </td>
                          <td className="px-3 py-2.5 font-semibold text-slate-900">{o.customer_name}</td>
                          <td className="px-3 py-2.5 max-w-xs truncate text-slate-600" title={o.items_summary}>{o.items_summary}</td>
                          <td className="px-3 py-2.5 text-right font-bold text-slate-900 whitespace-nowrap">{fmtVnd(o.total_cost)}</td>
                          <td className="px-3 py-2.5 text-right font-bold text-emerald-700 whitespace-nowrap">{fmtVnd(o.total_sell)}</td>
                          <td className={`px-3 py-2.5 text-right font-bold whitespace-nowrap ${o.gross_profit >= 0 ? 'text-blue-700' : 'text-rose-600'}`}>
                            {fmtVnd(o.gross_profit)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Góc nhìn 3: Công cụ dự tính chi phí 1 khách / 1 dịch vụ */}
          {codeViewMode === 'calculator' && (
            <section className="rounded-2xl border border-indigo-200 bg-white p-4 sm:p-5 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-indigo-950">🧮 Dự tính chi phí Code hàng cho 1 khách / 1 dịch vụ</h2>
                  <p className="text-xs text-slate-500">Chọn mẫu dịch vụ từ kho hoặc tự thêm code hàng để tính ngay giá vốn & lãi gộp cho 1 khách.</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={selectedServiceId}
                    onChange={e => loadServiceToSimulator(e.target.value)}
                    className="rounded-lg border border-indigo-200 bg-indigo-50/50 px-3 py-1.5 text-xs font-bold text-indigo-900"
                  >
                    <option value="">-- Chọn mẫu dịch vụ kho --</option>
                    {accData.services.map(svc => (
                      <option key={svc.id} value={svc.id}>{svc.service_name} ({svc.items.length} vật tư)</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={addSimRow}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700"
                  >
                    <Plus className="h-3.5 w-3.5" />Thêm vật tư
                  </button>
                </div>
              </div>
              {simItems.length > 0 && (
                <div className="space-y-2">
                  {simItems.map((row, idx) => {
                    const prod = liveProducts.find(p => p.id === row.product_id);
                    const lineCost = Math.round(Number(row.qty || 0) * Number(prod?.cost_price || 0));
                    const lineSell = Math.round(Number(row.qty || 0) * Number(prod?.sell_price || 0));
                    return (
                      <div key={`${row.product_id}-${idx}`} className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 text-xs">
                        <select
                          value={row.product_id}
                          onChange={e => setSimItems(prev => prev.map((it, i) => (i === idx ? { ...it, product_id: e.target.value } : it)))}
                          className="min-w-[180px] flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-semibold text-slate-800"
                        >
                          {liveProducts.map(p => (
                            <option key={p.id} value={p.id}>{p.product_code ? `[${p.product_code}] ` : ''}{p.product_name} (Code: {fmtVnd(p.cost_price)})</option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min="0"
                          step="0.5"
                          value={row.qty}
                          onChange={e => setSimItems(prev => prev.map((it, i) => (i === idx ? { ...it, qty: e.target.value } : it)))}
                          className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-right font-bold"
                        />
                        <span className="text-slate-500">{prod?.base_unit || 'cái'}</span>
                        <span className="font-bold text-slate-800">Vốn: {fmtVnd(lineCost)}</span>
                        <span className="font-bold text-emerald-700">Bán: {fmtVnd(lineSell)}</span>
                        <button
                          type="button"
                          onClick={() => setSimItems(prev => prev.filter((_, i) => i !== idx))}
                          className="rounded-lg border border-rose-200 bg-rose-50 p-1.5 text-rose-600 hover:bg-rose-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-indigo-50 px-4 py-3 text-xs sm:text-sm font-bold">
                    <span className="text-indigo-900">Chi phí vốn / 1 khách: {fmtVnd(simTotals.cost)}</span>
                    <span className="text-emerald-700">Giá bán / 1 khách: {fmtVnd(simTotals.sell)}</span>
                    <span className={simTotals.profit >= 0 ? 'text-blue-700' : 'text-rose-600'}>
                      Lãi gộp / 1 khách: {fmtVnd(simTotals.profit)}
                    </span>
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: QUẢN LÝ & NHẬP GIÁ CODE (ĐỒNG BỘ 2 CHIỀU VỚI KHO)              */}
      {/* ===================================================================== */}
      {activeSubTab === 'code_pricing' && (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-100 p-4">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
              <div className="relative flex-1 min-w-[180px] max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={pricingSearch}
                  onChange={e => setPricingSearch(e.target.value)}
                  placeholder="Tìm mã code / tên SP / NCC..."
                  className="w-full rounded-lg border border-slate-200 py-1.5 pl-8 pr-3 text-xs text-slate-700 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <select
                value={pricingFilter}
                onChange={e => setPricingFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
              >
                <option value="ALL">Tất cả ({liveProducts.length})</option>
                <option value="NO_CODE">Chưa có Mã Code ({liveProducts.filter(p => !p.product_code.trim()).length})</option>
                <option value="HAS_CODE">Đã có Mã Code ({liveProducts.filter(p => p.product_code.trim()).length})</option>
                <option value="UNPRICED">Chưa nhập giá code ({liveProducts.filter(p => p.cost_price <= 0).length})</option>
                <option value="PRICED">Đã có giá code ({liveProducts.filter(p => p.cost_price > 0).length})</option>
                <option value="NEED_IMPORT">Cần nhập thêm ({liveProducts.filter(p => p.need_import_qty > 0).length})</option>
              </select>
              {categoryOptions.length > 0 && (
                <select
                  value={pricingCategory}
                  onChange={e => setPricingCategory(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
                >
                  <option value="ALL">Tất cả Nhóm hàng ({categoryOptions.length})</option>
                  {categoryOptions.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAddCodeModal(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-bold text-blue-700 hover:bg-blue-100"
              >
                <Plus className="h-3.5 w-3.5" />Thêm Code hàng mới
              </button>
              <button
                type="button"
                onClick={saveAllDrafts}
                disabled={dirtyCount === 0 || saving}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-blue-700 disabled:opacity-40"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? 'Đang đồng bộ…' : `Lưu & Đồng bộ Kho (${dirtyCount})`}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-[1280px] w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-600">
                <tr>
                  <th className="px-3 py-3">Tên hàng hóa, dịch vụ trên hóa đơn</th>
                  <th className="px-3 py-3">Tên hàng hóa rút gọn</th>
                  <th className="px-3 py-3">Nhóm hàng / NCC</th>
                  <th className="px-3 py-3">Đơn vị tính</th>
                  <th className="px-3 py-3">ĐVT nhỏ nhất</th>
                  <th className="px-3 py-3">Quy cách hộp / Đóng gói</th>
                  <th className="px-3 py-3 text-right">Đơn giá (VNĐ)</th>
                  <th className="px-3 py-3 text-right">Đơn giá ĐVT nhỏ (VNĐ)</th>
                  <th className="px-3 py-3 text-right">Giá bán / Định mức</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredPricingProducts.map(p => (
                  <tr key={p.id} className={p.isDirty ? 'bg-blue-50/40' : 'hover:bg-slate-50/70'}>
                    <td className="px-3 py-2">
                      <input
                        type="text"
                        value={drafts[p.id]?.invoice_name ?? p.invoice_name ?? ''}
                        onChange={e => updateDraft(p.id, 'invoice_name', e.target.value)}
                        placeholder="Tên trên hóa đơn..."
                        className="w-full min-w-44 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                      />
                      <input
                        type="text"
                        value={drafts[p.id]?.product_code ?? p.product_code ?? ''}
                        onChange={e => updateDraft(p.id, 'product_code', e.target.value)}
                        placeholder="Mã code..."
                        className="mt-1 w-28 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] font-bold text-blue-700 focus:border-blue-500 focus:outline-none"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="text"
                        value={drafts[p.id]?.product_name ?? p.product_name ?? ''}
                        onChange={e => updateDraft(p.id, 'product_name', e.target.value)}
                        className="w-full min-w-40 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-bold text-slate-900 focus:border-blue-500 focus:outline-none"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-col gap-1">
                        <input
                          type="text"
                          list="acc-category-options"
                          value={drafts[p.id]?.category_name ?? p.category_name ?? ''}
                          onChange={e => updateDraft(p.id, 'category_name', e.target.value)}
                          placeholder="Chọn hoặc nhập nhóm hàng..."
                          className="w-36 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700 focus:border-blue-500 focus:outline-none"
                        />
                        <input
                          type="text"
                          list="acc-supplier-options"
                          value={drafts[p.id]?.supplier_name ?? p.supplier_name ?? ''}
                          onChange={e => updateDraft(p.id, 'supplier_name', e.target.value)}
                          placeholder="Chọn hoặc nhập NCC..."
                          className="w-36 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-500 focus:border-blue-500 focus:outline-none"
                        />
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="text"
                        list="acc-unit-options"
                        value={drafts[p.id]?.import_unit ?? p.import_unit ?? 'Hộp'}
                        onChange={e => updateDraft(p.id, 'import_unit', e.target.value)}
                        placeholder="Hộp"
                        className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-800 focus:border-blue-500 focus:outline-none"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="text"
                        list="acc-unit-options"
                        value={drafts[p.id]?.base_unit ?? p.base_unit ?? ''}
                        onChange={e => updateDraft(p.id, 'base_unit', e.target.value)}
                        placeholder="Ống / Sợi"
                        className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-800 focus:border-blue-500 focus:outline-none"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          list="acc-packspec-options"
                          value={drafts[p.id]?.pack_spec ?? p.pack_spec ?? ''}
                          onChange={e => updateDraft(p.id, 'pack_spec', e.target.value)}
                          placeholder="VD: 10 ống/hộp"
                          className="w-36 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 focus:border-blue-500 focus:outline-none"
                        />
                        <input
                          type="number"
                          min="1"
                          step="1"
                          title="Số lượng ĐVT nhỏ trong 1 hộp"
                          value={drafts[p.id]?.conversion_rate ?? (Number(p.conversion_rate) || 1)}
                          onChange={e => updateDraft(p.id, 'conversion_rate', e.target.value)}
                          className="w-16 rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-right text-xs font-bold text-blue-700"
                        />
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={drafts[p.id]?.pack_price ?? (Number(p.pack_price) || 0)}
                        onChange={e => updateDraft(p.id, 'pack_price', e.target.value)}
                        className="w-28 rounded-lg border border-slate-200 bg-white px-2 py-1 text-right text-xs font-bold text-slate-900 focus:border-blue-500 focus:outline-none"
                      />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={drafts[p.id]?.cost_price ?? (Number(p.cost_price) || 0)}
                        onChange={e => updateDraft(p.id, 'cost_price', e.target.value)}
                        className="w-28 rounded-lg border border-emerald-300 bg-emerald-50/40 px-2 py-1 text-right text-xs font-bold text-emerald-800 focus:border-blue-500 focus:outline-none"
                      />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="flex flex-col items-end gap-1">
                        <input
                          type="number"
                          min="0"
                          step="1000"
                          title="Giá bán (VNĐ)"
                          value={drafts[p.id]?.sell_price ?? (Number(p.sell_price) || 0)}
                          onChange={e => updateDraft(p.id, 'sell_price', e.target.value)}
                          className="w-24 rounded border border-slate-200 bg-white px-2 py-0.5 text-right text-[11px] font-bold text-emerald-700"
                        />
                        <input
                          type="number"
                          min="0"
                          step="1"
                          title="Định mức tồn tối thiểu"
                          value={drafts[p.id]?.reorder_target ?? (Number(p.reorder_target) || 0)}
                          onChange={e => updateDraft(p.id, 'reorder_target', e.target.value)}
                          className="w-20 rounded border border-slate-200 bg-white px-2 py-0.5 text-right text-[11px] font-semibold text-slate-600"
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <datalist id="acc-category-options">
              {categoryOptions.map(c => <option key={c} value={c} />)}
            </datalist>
            <datalist id="acc-supplier-options">
              {supplierOptions.map(s => <option key={s} value={s} />)}
            </datalist>
            <datalist id="acc-packspec-options">
              {packSpecOptions.map(ps => <option key={ps} value={ps} />)}
            </datalist>
            <datalist id="acc-unit-options">
              {unitOptions.map(u => <option key={u} value={u} />)}
            </datalist>
          </div>
        </section>
      )}

      {/* MODAL THÊM CODE HÀNG MỚI (ĐỒNG BỘ SANG KHO) */}
      {showAddCodeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3 className="text-base font-bold text-slate-900">Thêm Code hàng mới (Đồng bộ vào Kho)</h3>
              <button type="button" onClick={() => setShowAddCodeModal(false)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleCreateProductCode} className="p-5 space-y-3.5 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold text-slate-600">Mã Code hàng</label>
                  <input
                    type="text"
                    value={newCodeForm.product_code}
                    onChange={e => setNewCodeForm({ ...newCodeForm, product_code: e.target.value })}
                    placeholder="VD: FL-DEEP-01"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono font-bold text-blue-700"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-600">Đơn vị tính *</label>
                  <input
                    type="text"
                    required
                    value={newCodeForm.base_unit}
                    onChange={e => setNewCodeForm({ ...newCodeForm, base_unit: e.target.value })}
                    placeholder="cái / hộp / lọ / sợi"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-600">Tên sản phẩm *</label>
                <input
                  type="text"
                  required
                  value={newCodeForm.product_name}
                  onChange={e => setNewCodeForm({ ...newCodeForm, product_name: e.target.value })}
                  placeholder="VD: Filler Deep 1ml"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-medium"
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold text-slate-600">Nhóm hàng</label>
                  <input
                    type="text"
                    value={newCodeForm.category_name}
                    onChange={e => setNewCodeForm({ ...newCodeForm, category_name: e.target.value })}
                    placeholder="VD: Chỉ / Filler / Tiêu hao"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-600">Nhà cung cấp</label>
                  <input
                    type="text"
                    value={newCodeForm.supplier_name}
                    onChange={e => setNewCodeForm({ ...newCodeForm, supplier_name: e.target.value })}
                    placeholder="Tên nhà cung cấp..."
                    className="w-full rounded-xl border border-slate-200 px-3 py-2"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block font-semibold text-slate-600">Giá code (Vốn VNĐ)</label>
                  <input
                    type="number"
                    min="0"
                    value={newCodeForm.cost_price}
                    onChange={e => setNewCodeForm({ ...newCodeForm, cost_price: e.target.value })}
                    placeholder="0"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-right font-bold"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-600">Giá bán (VNĐ)</label>
                  <input
                    type="number"
                    min="0"
                    value={newCodeForm.sell_price}
                    onChange={e => setNewCodeForm({ ...newCodeForm, sell_price: e.target.value })}
                    placeholder="0"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-right font-bold text-emerald-700"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-600">Định mức tồn</label>
                  <input
                    type="number"
                    min="0"
                    value={newCodeForm.reorder_target}
                    onChange={e => setNewCodeForm({ ...newCodeForm, reorder_target: e.target.value })}
                    placeholder="0"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-right font-bold"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button type="button" onClick={() => setShowAddCodeModal(false)} className="rounded-xl border border-slate-200 px-4 py-2 font-bold text-slate-600">
                  Hủy
                </button>
                <button type="submit" disabled={saving} className="rounded-xl bg-blue-600 px-5 py-2 font-bold text-white hover:bg-blue-700 disabled:opacity-50">
                  {saving ? 'Đang lưu…' : 'Lưu & Đồng bộ Kho'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
