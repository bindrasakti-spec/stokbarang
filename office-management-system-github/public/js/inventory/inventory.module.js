/**
 * OMS Inventory Module — Mengintegrasikan seluruh fitur Inventory Management System (StokPintar),
 * Folder Pelanggan (GMDP & GENAP), Resume Bulanan, Notifikasi Stok/WA, Backup & SaaS.
 * 100% terhubung ke OMS.api (JWT Bearer) dan OMS.auth (RBAC).
 */
(function (global) {
  'use strict';

  const OMS = (global.OMS = global.OMS || {});

  const DEFAULT_STOCK_REASONS = [
    'Restok',
    'Pembelian',
    'Dismantle',
    'Pemasangan',
    'Maintenance',
    'Dijual',
    'Dipinjam',
    'Rusak / Hilang',
    'Lainnya',
  ];
  let stockReasons = [...DEFAULT_STOCK_REASONS];
  let draftStockReasons = [];

  const CUSTOMER_CATEGORIES = {
    IN: ['Pemasangan Baru', 'Migrasi / Reaktivasi', 'Pindah Paket', 'Promo / Kolektif', 'Lainnya'],
    OUT: ['Berhenti / Putus', 'Menunggak / Isolir', 'Pindah Alamat', 'Dismantle Perangkat', 'Lainnya'],
  };

  let cachedItems = [];
  let cachedDailyTransactions = [];
  let cachedDailyStatTransactions = [];
  let cachedDailyMonthItems = null;
  let currentDailyFilterMonth = '';
  let currentMonthlyReport = null;
  let activeCustomerFolder = 'GMDP';
  let currentCustomerSummary = null;
  const CUSTOMER_FOLDERS_KEY = 'oms_customer_folders_v1';
  const DEFAULT_CUSTOMER_FOLDERS = [
    { code: 'GMDP', label: 'Pelanggan GMDP', icon: 'building-2', isSystem: true },
    { code: 'GENAP', label: 'Pelanggan GeNAP', icon: 'network', isSystem: true },
  ];
  let customerFolders = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem(CUSTOMER_FOLDERS_KEY) || 'null');
      return Array.isArray(saved) && saved.length ? saved : DEFAULT_CUSTOMER_FOLDERS.map((f) => ({ ...f }));
    } catch {
      return DEFAULT_CUSTOMER_FOLDERS.map((f) => ({ ...f }));
    }
  })();

  function getFolderMeta(code) {
    const clean = String(code || 'GMDP').trim().toUpperCase();
    return customerFolders.find((f) => String(f.code).toUpperCase() === clean) || { code: clean, label: `Pelanggan ${clean}`, icon: 'folder-kanban', isSystem: false };
  }

  function saveCustomerFoldersLocal(list) {
    customerFolders = Array.isArray(list) && list.length ? list : DEFAULT_CUSTOMER_FOLDERS.map((f) => ({ ...f }));
    try {
      localStorage.setItem(CUSTOMER_FOLDERS_KEY, JSON.stringify(customerFolders));
    } catch {}
  }

  async function loadCustomerFolders() {
    if (!OMS.auth.hasPermission('customers_folder.view')) return;
    try {
      const res = await api('/api/customer-folders');
      if (Array.isArray(res?.folders) && res.folders.length) {
        saveCustomerFoldersLocal(res.folders);
      }
    } catch {}
    renderCustomerFoldersSidebar();
  }

  function renderCustomerFoldersSidebar() {
    const listEl = document.getElementById('sidebar-customer-folders-list');
    if (!listEl) return;
    const canEdit = canEditCustomersFolder();
    const curView = OMS.router?.getCurrentView?.() || '';
    const isCustView = ['gmdp', 'genap', 'customers'].includes(curView);

    listEl.innerHTML = customerFolders.map((f) => {
      const code = String(f.code || '').toUpperCase();
      const viewAttr = code === 'GMDP' ? 'gmdp' : (code === 'GENAP' ? 'genap' : 'customers');
      const isActive = isCustView && activeCustomerFolder === code;
      const iconName = f.icon || (code === 'GMDP' ? 'building-2' : (code === 'GENAP' ? 'network' : 'folder-kanban'));
      const editBtn = canEdit
        ? `<button type="button" class="sidebar-sub-edit-btn" data-rename-folder="${esc(code)}" title="Ganti nama">&#9998;</button>`
        : '';
      return `<div class="sidebar-sub-row">
        <button type="button" class="nav-item nav-sub-item${isActive ? ' active' : ''}" data-view="${viewAttr}" data-folder-code="${esc(code)}" data-perm="customers_folder.view" data-tooltip="${esc(f.label)}">
          <span class="nav-icon"><i data-lucide="${esc(iconName)}"></i></span>
          <span class="nav-label">${esc(f.label)}</span>
        </button>${editBtn}
      </div>`;
    }).join('');

    if (typeof global.refreshLucideIcons === 'function') global.refreshLucideIcons();
  }
  let cachedActivityLogs = [];
  let cachedSaasPlans = [];
  let currentSubscriptionCtx = null;
  let publicBillingCycle = 'monthly';
  let customerBillingCycle = 'monthly';
  let selectedCheckoutPlanCode = null;
  let pendingLoginStockAlert = false;
  let backupScheduleTimer = null;
  let waQrPollTimer = null;
  let initialized = false;

  const tablePagination = {
    tx: { page: 1, pageSize: '20' },
    monthlyItems: { page: 1, pageSize: '20' },
    items: { page: 1, pageSize: '20' },
  };

  const BACKUP_EMAILS_KEY = 'stokpintar_backup_emails_v1';

  // ==================== HELPERS ====================
  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function toast(msg, type = 'success') {
    if (typeof global.showToast === 'function') global.showToast(msg, type);
  }

  function api(url, opts) {
    return OMS.api.apiFetch(url, opts);
  }

  function getUser() {
    return OMS.auth.getUser();
  }

  function getTodayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function getCurrentMonthStr() {
    return getTodayStr().slice(0, 7);
  }

  function formatDateID(dateStr) {
    if (!dateStr || !dateStr.includes('-')) return dateStr || '-';
    const [y, m, d] = dateStr.split('-');
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    return `${d} ${months[Number(m) - 1] || m} ${y}`;
  }

  function formatMonthNameID(monthStr) {
    if (!monthStr || !monthStr.includes('-')) return monthStr || '-';
    const [y, m] = monthStr.split('-');
    const months = [
      'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
      'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
    ];
    return `${months[Number(m) - 1] || m} ${y}`;
  }

  function formatLogDateTimeID(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString('id-ID', {
      day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
  }

  function formatRupiah(amount) {
    return `Rp ${Math.round(Number(amount || 0)).toLocaleString('id-ID')}`;
  }

  function isDismantleReason(reason) {
    return /dismantle|cabut|bongkar|tarik\s*ulang/i.test(String(reason || ''));
  }

  function shouldNotifyItem(item) {
    const mode = item?.notif_mode || 'all';
    if (mode === 'none' || mode === 'off') return false;
    const stock = Number(item?.current_stock || 0);
    const min = Number(item?.min_stock || 0);
    if (mode === 'zero_only') return stock <= 0;
    return stock <= min;
  }

  function canAccessStock() {
    return OMS.auth.hasPermission('inventory.view');
  }

  function canEditOnlyStock() {
    return OMS.auth.hasPermission('inventory.edit');
  }

  function canDeleteStock() {
    return OMS.auth.hasPermission('inventory.delete');
  }

  function canEditStock() {
    return OMS.auth.hasAnyPermission(['inventory.create', 'inventory.edit', 'inventory.delete']);
  }

  function canEditCustomersFolder() {
    return OMS.auth.hasPermission('customers_folder.edit');
  }

  function canDeleteCustomersFolder() {
    return OMS.auth.hasPermission('customers_folder.delete');
  }

  function canManageUsers() {
    return OMS.auth.hasPermission('users.manage');
  }

  function paginateRows(rows, key) {
    const cfg = tablePagination[key] || { page: 1, pageSize: '20' };
    const total = rows.length;
    if (cfg.pageSize === 'ALL') {
      return { items: rows, page: 1, totalPages: 1, total };
    }
    const size = Math.max(1, parseInt(cfg.pageSize, 10) || 20);
    const totalPages = Math.max(1, Math.ceil(total / size));
    const page = Math.min(Math.max(1, cfg.page), totalPages);
    cfg.page = page;
    const start = (page - 1) * size;
    return { items: rows.slice(start, start + size), page, totalPages, total };
  }

  function renderTablePagination(containerId, key, info, onRender) {
    const container = document.getElementById(containerId);
    if (!container) return;
    if (!info || !info.total || info.totalPages <= 1) {
      container.innerHTML = info?.total ? `<small class="text-muted">Menampilkan ${info.total} data</small>` : '';
      return;
    }
    container.innerHTML = `
      <div class="flex-between" style="margin-top:8px; gap:8px;">
        <small class="text-muted">Halaman ${info.page} dari ${info.totalPages} (${info.total} data)</small>
        <div class="btn-group">
          <button type="button" class="btn btn-xs btn-outline" data-pg-prev ${info.page <= 1 ? 'disabled' : ''}>← Sebelumnya</button>
          <button type="button" class="btn btn-xs btn-outline" data-pg-next ${info.page >= info.totalPages ? 'disabled' : ''}>Berikutnya →</button>
        </div>
      </div>
    `;
    container.querySelector('[data-pg-prev]')?.addEventListener('click', () => {
      if (tablePagination[key].page > 1) {
        tablePagination[key].page--;
        onRender();
      }
    });
    container.querySelector('[data-pg-next]')?.addEventListener('click', () => {
      if (tablePagination[key].page < info.totalPages) {
        tablePagination[key].page++;
        onRender();
      }
    });
  }

  // ==================== BACKUP EMAIL SETTINGS (LOCAL PREF) ====================
  function getBackupEmailSettings() {
    try {
      const raw = localStorage.getItem(BACKUP_EMAILS_KEY);
      if (raw) return JSON.parse(raw);
    } catch { /* ignore */ }
    return { emails: [], smtp_sender: '', smtp_password: '', last_sent_info: '' };
  }

  function saveBackupEmailSettings(obj) {
    localStorage.setItem(BACKUP_EMAILS_KEY, JSON.stringify(obj));
  }

  // ==================== LOW STOCK BELL & MODAL ====================
  function canSeeApprovalAlerts(u = getUser()) {
    if (!u) return false;
    const role = String(u.role || '').toLowerCase();
    return role === 'superadmin' || role === 'supervisor' || OMS.auth.hasPermission('approvals.review');
  }

  global.openApprovalQueueFromNotif = function () {
    document.getElementById('low-stock-popover')?.classList.add('hidden');
    document.getElementById('login-stock-alert-modal')?.classList.add('hidden');
    OMS.router.navigate('logs');
  };

  function showLoginStockAlertModal(lowItems = [], pendingApprovals = []) {
    const modal = document.getElementById('login-stock-alert-modal');
    const listEl = document.getElementById('login-stock-alert-list');
    const zeroBadge = document.getElementById('login-alert-zero-badge');
    const lowBadge = document.getElementById('login-alert-low-badge');
    const hasLow = Array.isArray(lowItems) && lowItems.length > 0;
    const hasApprovals = Array.isArray(pendingApprovals) && pendingApprovals.length > 0;
    if (!modal || !listEl || (!hasLow && !hasApprovals)) return;

    const sorted = [...(lowItems || [])].sort((a, b) => Number(a.current_stock || 0) - Number(b.current_stock || 0));
    const zeroCount = sorted.filter((i) => Number(i.current_stock || 0) <= 0).length;
    const lowCount = sorted.length - zeroCount;

    if (zeroBadge) {
      zeroBadge.classList.toggle('hidden', !hasLow);
      zeroBadge.textContent = `🚨 Stok Habis (0): ${zeroCount} Barang`;
    }
    if (lowBadge) {
      lowBadge.classList.toggle('hidden', !hasLow);
      lowBadge.textContent = `⚠️ Stok Menipis: ${lowCount} Barang`;
    }

    const approvalHtml = hasApprovals
      ? `
        <div style="margin-bottom:12px; padding:10px 12px; border-radius:8px; background:#eff6ff; border:1px solid #bfdbfe;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px;">
            <strong style="color:#1e40af;">📋 Antrean Persetujuan Hapus Data (${pendingApprovals.length})</strong>
            <button type="button" class="btn btn-xs btn-primary" onclick="openApprovalQueueFromNotif()">Buka Antrean</button>
          </div>
          ${pendingApprovals.slice(0, 6).map((r) => `
            <div style="display:flex; justify-content:space-between; align-items:center; padding:5px 0; border-top:1px solid #dbeafe; font-size:13px;">
              <div>
                <strong>${esc(r.full_name || r.username)}</strong> (${esc(r.role)})
                <div class="text-muted text-sm"><code>${esc(r.entity)}</code> — ${esc(r.label)}</div>
              </div>
              <span class="badge badge-warning">PENDING</span>
            </div>
          `).join('')}
        </div>`
      : '';

    const stockHtml = sorted
      .map((item) => {
        const isZero = Number(item.current_stock || 0) <= 0;
        return `
          <div class="notif-item" style="cursor:default; display:flex; justify-content:space-between; align-items:center; padding:8px 0; border-bottom:1px solid #f1f5f9;">
            <div>
              <div><strong>${esc(item.name)}</strong></div>
              <div class="text-muted text-sm">${esc(item.sku)} • ${esc(item.category || 'Lainnya')}</div>
            </div>
            <div style="text-align:right;">
              <span class="badge ${isZero ? 'badge-out' : 'badge-warning'}">${isZero ? 'Habis (0)' : `Sisa ${item.current_stock} ${esc(item.unit)}`}</span>
              <div class="text-muted text-sm">Min: ${item.min_stock} ${esc(item.unit)}</div>
            </div>
          </div>`;
      })
      .join('');

    listEl.innerHTML = approvalHtml + stockHtml;
    modal.classList.remove('hidden');
  }

  function updateLowStockNotifications(items) {
    const lowItems = canAccessStock() ? (items || []).filter((i) => shouldNotifyItem(i)) : [];
    const pendingApprovals = canSeeApprovalAlerts() ? (OMS.users?.getPendingDeleteRequests?.() || []) : [];
    const totalAlerts = lowItems.length + pendingApprovals.length;
    const notifBell = document.getElementById('btn-low-stock-notif');
    const notifCount = document.getElementById('notif-low-count');
    const popoverBadge = document.getElementById('notif-popover-badge');
    const popoverList = document.getElementById('low-stock-popover-list');

    if (notifBell) notifBell.classList.toggle('has-alerts', totalAlerts > 0);
    if (notifCount) {
      notifCount.classList.toggle('hidden', totalAlerts === 0);
      notifCount.textContent = String(totalAlerts);
    }
    if (popoverBadge) {
      const parts = [];
      if (pendingApprovals.length > 0) parts.push(`${pendingApprovals.length} Persetujuan`);
      if (lowItems.length > 0 || pendingApprovals.length === 0) parts.push(`${lowItems.length} Barang`);
      popoverBadge.textContent = parts.join(' • ');
      popoverBadge.className = `badge ${totalAlerts > 0 ? 'badge-warning' : 'badge-in'}`;
    }
    if (popoverList) {
      if (totalAlerts === 0) {
        popoverList.innerHTML = `<div class="text-muted text-sm" style="padding:8px;">✅ Semua stok barang aman &amp; tidak ada antrean persetujuan.</div>`;
      } else {
        const approvalRows = pendingApprovals.map((r) => `
          <button type="button" class="notif-item" style="width:100%; display:flex; justify-content:space-between; text-align:left; background:#eff6ff; border:none; border-bottom:1px solid #dbeafe; padding:8px 6px; cursor:pointer;" onclick="openApprovalQueueFromNotif()">
            <div>
              <div><strong>📋 Persetujuan Hapus: ${esc(r.label)}</strong></div>
              <div class="text-muted text-sm">Oleh ${esc(r.full_name || r.username)} • <code>${esc(r.entity)}</code></div>
            </div>
            <div style="text-align:right;">
              <span class="badge badge-warning">PENDING</span>
            </div>
          </button>`).join('');

        const stockRows = lowItems
          .map((item) => {
            const isZero = Number(item.current_stock || 0) <= 0;
            const safeSku = String(item.sku || '').replace(/'/g, "\\'");
            return `
              <button type="button" class="notif-item" style="width:100%; display:flex; justify-content:space-between; text-align:left; background:none; border:none; border-bottom:1px solid #f1f5f9; padding:8px 4px; cursor:pointer;" onclick="openLowStockItem('${safeSku}')">
                <div>
                  <div><strong>${esc(item.name)}</strong></div>
                  <div class="text-muted text-sm">${esc(item.sku)} • ${esc(item.category)}</div>
                </div>
                <div style="text-align:right;">
                  <span class="badge ${isZero ? 'badge-out' : 'badge-warning'}">${isZero ? 'Habis (0)' : `Sisa ${item.current_stock}`}</span>
                  <div class="text-muted text-sm">Min: ${item.min_stock}</div>
                </div>
              </button>`;
          })
          .join('');

        popoverList.innerHTML = approvalRows + stockRows;
      }
    }

    if (pendingLoginStockAlert) {
      pendingLoginStockAlert = false;
      if ((canAccessStock() && lowItems.length > 0) || pendingApprovals.length > 0) {
        showLoginStockAlertModal(lowItems, pendingApprovals);
      }
    }
  }

  global.openLowStockItem = function (sku) {
    document.getElementById('low-stock-popover')?.classList.add('hidden');
    const searchEl = document.getElementById('search-item');
    if (searchEl) searchEl.value = sku || '';
    OMS.router.navigate('master');
  };

  // ==================== CATEGORY HELPERS ====================
  function populateCategoryFilterSelect(selectId, items) {
    const select = document.getElementById(selectId);
    if (!select) return;
    const prev = select.value || 'ALL';
    const cats = Array.from(new Set((items || []).map((i) => (i.category || 'Lainnya').trim()).filter(Boolean))).sort();
    select.innerHTML = '<option value="ALL">Semua Kategori</option>';
    cats.forEach((c) => {
      const opt = document.createElement('option');
      opt.value = c;
      opt.textContent = c;
      select.appendChild(opt);
    });
    select.value = prev !== 'ALL' && cats.includes(prev) ? prev : 'ALL';
  }

  function updateCategoryDropdownLabel(checkboxClass, labelId) {
    const el = document.getElementById(labelId);
    if (!el) return;
    const checked = Array.from(document.querySelectorAll(`.${checkboxClass}:checked`)).map((cb) => cb.value);
    if (checked.length === 0) el.textContent = 'Semua Kategori';
    else if (checked.length === 1) el.textContent = `${checked[0]} ✓`;
    else el.textContent = `${checked.length} Kategori Dipilih`;
  }

  function populateCategoryCheckboxList({ containerId, checkboxClass, labelId, bodyId, toggleBtnId, items, onRender }) {
    const container = document.getElementById(containerId);
    if (!container) return;
    const prev = new Set(Array.from(document.querySelectorAll(`.${checkboxClass}:checked`)).map((cb) => cb.value));
    const cats = Array.from(new Set((items || []).map((i) => (i.category || 'Lainnya').trim()).filter(Boolean))).sort();
    if (cats.length === 0) {
      container.innerHTML = '<div class="text-muted text-sm" style="padding:8px;">Belum ada kategori.</div>';
      updateCategoryDropdownLabel(checkboxClass, labelId);
      return;
    }
    container.innerHTML = cats
      .map(
        (cat) => `
        <label class="cat-dropdown-item">
          <span>${esc(cat)}</span>
          <input type="checkbox" class="${checkboxClass}" value="${esc(cat)}" ${prev.has(cat) ? 'checked' : ''} />
        </label>`
      )
      .join('');
    container.querySelectorAll(`.${checkboxClass}`).forEach((cb) => {
      cb.addEventListener('change', () => {
        updateCategoryDropdownLabel(checkboxClass, labelId);
        if (document.querySelectorAll(`.${checkboxClass}:checked`).length > 0) {
          document.getElementById(bodyId)?.classList.remove('hidden');
          const tBtn = document.getElementById(toggleBtnId);
          if (tBtn) tBtn.textContent = '🙈 Sembunyikan';
        }
        onRender();
      });
    });
    updateCategoryDropdownLabel(checkboxClass, labelId);
  }

  function renderCategoryStockGrid(containerId, items) {
    const container = document.getElementById(containerId);
    if (!container) return;
    if (!items || items.length === 0) {
      container.innerHTML = `<p class="text-muted">Belum ada data barang.</p>`;
      return;
    }
    const map = {};
    items.forEach((it) => {
      const c = (it.category || 'Lainnya').trim();
      if (!map[c]) map[c] = { category: c, total: 0, items: [] };
      map[c].total += Number(it.current_stock ?? it.closing_stock ?? 0);
      map[c].items.push(it);
    });
    const colors = ['#2563eb', '#16a34a', '#7c3aed', '#0d9488', '#d97706', '#dc2626'];
    container.innerHTML = Object.values(map)
      .sort((a, b) => a.category.localeCompare(b.category))
      .map(
        (c, idx) => `
        <div class="category-stock-card" style="border-left-color:${colors[idx % colors.length]};">
          <div class="category-stock-header"><span class="category-stock-name">🏷️ ${esc(c.category)}</span></div>
          <div class="category-stock-total" style="color:${colors[idx % colors.length]};">${c.total.toLocaleString('id-ID')} <span style="font-size:12px;color:#64748b;">Unit</span></div>
          <div class="category-stock-items">
            ${c.items.map((i) => `<div class="category-stock-item-row"><span>${esc(i.name)}</span><strong>${i.current_stock ?? i.closing_stock ?? 0} ${esc(i.unit)}</strong></div>`).join('')}
          </div>
        </div>`
      )
      .join('');
  }

  // ==================== VIEW 1: DAILY TRANSACTIONS ====================
  function updateSellTotalHint() {
    const hint = document.getElementById('tx-sell-total-hint');
    if (!hint) return;
    const qty = Math.max(0, parseFloat(document.getElementById('tx-quantity')?.value) || 0);
    const price = Math.max(0, parseFloat(document.getElementById('tx-sell-price')?.value) || 0);
    hint.innerHTML = `Total Penjualan: <strong>${formatRupiah(qty * price)}</strong>`;
  }

  function updateSellPriceFieldVisibility() {
    const group = document.getElementById('tx-sell-price-group');
    const reasonEl = document.getElementById('tx-reason');
    const priceInput = document.getElementById('tx-sell-price');
    if (!group || !reasonEl) return;
    const isSold = String(reasonEl.value || '').toLowerCase() === 'dijual';
    group.classList.toggle('hidden', !isSold);
    if (!isSold && priceInput) priceInput.value = '';
    updateSellTotalHint();
  }

  function populateReasonOptions(mode) {
    const select = document.getElementById('tx-reason');
    if (!select) return;
    const prev = select.value;
    const list = stockReasons.length > 0 ? stockReasons : DEFAULT_STOCK_REASONS;
    select.innerHTML = list.map((r) => `<option value="${esc(r)}">${esc(r)}</option>`).join('');
    if (prev && list.includes(prev)) {
      select.value = prev;
    } else if (mode === 'IN' && list.includes('Restok')) select.value = 'Restok';
    else if (mode === 'DISMANTLE' && list.includes('Dismantle')) select.value = 'Dismantle';
    else if (mode === 'OUT' && list.includes('Pemasangan')) select.value = 'Pemasangan';
    else if (list.length > 0) select.value = list[0];
    updateSellPriceFieldVisibility();
  }

  async function loadStockReasons() {
    const manageBtn = document.getElementById('btn-manage-tx-reasons');
    if (manageBtn) manageBtn.classList.toggle('hidden', !canManageTxReasons());
    try {
      const res = await api('/api/inventory/reasons');
      if (Array.isArray(res?.reasons) && res.reasons.length > 0) {
        stockReasons = res.reasons;
        const mode = document.querySelector('input[name="tx-type"]:checked')?.value || 'IN';
        populateReasonOptions(mode);
      }
    } catch (_) {
      // fallback to defaults
    }
  }

  function renderTxReasonsList() {
    const listEl = document.getElementById('txReasonsList');
    if (!listEl) return;
    listEl.innerHTML = draftStockReasons.map((r, idx) => `
      <div style="display:flex;align-items:center;gap:6px;">
        <input type="text" class="tx-reason-edit-input" data-idx="${idx}" value="${esc(r)}" maxlength="60" style="flex:1;" />
        <button type="button" class="btn btn-xs btn-outline tx-reason-del-btn" data-idx="${idx}" title="Hapus pilihan" ${draftStockReasons.length <= 1 ? 'disabled' : ''}>&#128465;</button>
      </div>
    `).join('');

    listEl.querySelectorAll('.tx-reason-edit-input').forEach((inp) => {
      inp.addEventListener('input', (e) => {
        const i = Number(e.target.getAttribute('data-idx'));
        draftStockReasons[i] = e.target.value;
      });
    });
    listEl.querySelectorAll('.tx-reason-del-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        if (draftStockReasons.length <= 1) return toast('Minimal harus ada 1 pilihan alasan.', 'error');
        const i = Number(e.currentTarget.getAttribute('data-idx'));
        draftStockReasons.splice(i, 1);
        renderTxReasonsList();
      });
    });
  }

  function canManageTxReasons() {
    const u = OMS.auth.getUser ? OMS.auth.getUser() : null;
    const r = String(u?.role || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
    return Boolean(
      (OMS.auth.isSuperadmin && OMS.auth.isSuperadmin()) ||
      r === 'supervisor' ||
      OMS.auth.hasPermission('inventory.reasons')
    );
  }

  function openTxReasonsModal() {
    if (!canManageTxReasons()) {
      return toast('Akses ditolak: Hanya Super Admin, Supervisor, atau role dengan izin kelola alasan yang dapat mengubah pilihan.', 'error');
    }
    draftStockReasons = [...stockReasons];
    const newInp = document.getElementById('txReasonNewInput');
    if (newInp) newInp.value = '';
    renderTxReasonsList();
    document.getElementById('txReasonsModal')?.classList.remove('hidden');
  }

  function updateSelectedTxStockHint() {
    const hint = document.getElementById('tx-item-stock-hint');
    const sel = document.getElementById('tx-item');
    if (!hint || !sel) return;
    const it = cachedItems.find((i) => Number(i.id) === Number(sel.value));
    hint.textContent = it ? `Stok gudang saat ini: ${it.current_stock} ${it.unit} (Minimum: ${it.min_stock})` : '';
  }

  function renderTxItemOptions(preserveSelected = true, autoSelectSingle = false) {
    const sel = document.getElementById('tx-item');
    if (!sel) return;
    const prev = preserveSelected ? sel.value : '';
    const keyword = (document.getElementById('tx-item-search')?.value || '').trim().toLowerCase();
    const filtered = cachedItems.filter((i) => {
      if (!keyword) return true;
      return (
        (i.sku || '').toLowerCase().includes(keyword) ||
        (i.name || '').toLowerCase().includes(keyword) ||
        (i.category || '').toLowerCase().includes(keyword)
      );
    });

    if (filtered.length === 0) {
      sel.innerHTML = '<option value="">-- Barang tidak ditemukan --</option>';
    } else {
      const placeholder = keyword ? `-- Pilih Barang (${filtered.length} ditemukan) --` : '-- Pilih Barang --';
      sel.innerHTML = `<option value="">${placeholder}</option>` + filtered
        .map((i) => `<option value="${i.id}">[${esc(i.sku)}] ${esc(i.name)} — Stok: ${i.current_stock} ${esc(i.unit)}</option>`)
        .join('');
    }

    if (autoSelectSingle && keyword && filtered.length === 1) {
      sel.value = String(filtered[0].id);
    } else if (prev && filtered.some((i) => String(i.id) === String(prev))) {
      sel.value = prev;
    }
    updateSelectedTxStockHint();
  }

  function renderDailyCategoryStockView() {
    const badge = document.getElementById('total-all-stock-badge');
    const sourceItems = cachedDailyMonthItems !== null ? cachedDailyMonthItems : cachedItems;
    const checkedCats = Array.from(document.querySelectorAll('.daily-cat-cb:checked')).map((cb) => cb.value);
    const kw = (document.getElementById('daily-category-search')?.value || '').trim().toLowerCase();
    const filtered = sourceItems.filter((item) => {
      const cat = (item.category || 'Lainnya').trim();
      const matchCat = checkedCats.length === 0 || checkedCats.includes(cat);
      const matchKw = !kw || cat.toLowerCase().includes(kw) || (item.name || '').toLowerCase().includes(kw);
      return matchCat && matchKw;
    });
    const totalUnits = filtered.reduce((s, i) => s + Number(i.current_stock || 0), 0);
    if (badge) badge.textContent = `Total Fisik: ${totalUnits.toLocaleString('id-ID')} Unit`;
    renderCategoryStockGrid('daily-category-stock-grid', filtered);
  }

  function renderDailyStatsCards() {
    const catFilter = document.getElementById('daily-stats-category-filter')?.value || 'ALL';
    const filterMonth = document.getElementById('filter-date')?.value || '';
    const itemCatMap = new Map(cachedItems.map((it) => [Number(it.id), (it.category || 'Lainnya').trim()]));

    const filteredTx = (cachedDailyStatTransactions || []).filter((t) => {
      if (catFilter === 'ALL') return true;
      return (itemCatMap.get(Number(t.item_id)) || 'Lainnya') === catFilter;
    });

    let inQty = 0, inCount = 0, dismQty = 0, dismCount = 0, outQty = 0, outCount = 0;
    filteredTx.forEach((t) => {
      if (t.type === 'IN') {
        inQty += Number(t.quantity || 0);
        inCount++;
        if (isDismantleReason(t.reason)) {
          dismQty += Number(t.quantity || 0);
          dismCount++;
        }
      } else {
        outQty += Number(t.quantity || 0);
        outCount++;
      }
    });

    const scopeLabel = filterMonth ? formatMonthNameID(filterMonth) : 'Semua Bulan';
    const lowCount = cachedItems.filter((i) => shouldNotifyItem(i) && (catFilter === 'ALL' || (i.category || 'Lainnya').trim() === catFilter)).length;

    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('stat-today-in', `+${inQty}`);
    set('stat-today-in-tx', `${inCount} transaksi (${scopeLabel})`);
    set('stat-today-dismantle', `+${dismQty}`);
    set('stat-today-dismantle-tx', `${dismCount} dismantle (${scopeLabel})`);
    set('stat-today-out', `-${outQty}`);
    set('stat-today-out-tx', `${outCount} transaksi (${scopeLabel})`);
    set('stat-low-stock', String(lowCount));
  }

  function getFilteredDailyTransactions() {
    const kw = (document.getElementById('filter-tx-search')?.value || '').trim().toLowerCase();
    return cachedDailyTransactions.filter((t) => {
      if (!kw) return true;
      return (
        (t.item_name || '').toLowerCase().includes(kw) ||
        (t.sku || '').toLowerCase().includes(kw) ||
        (t.reason || '').toLowerCase().includes(kw) ||
        (t.notes || '').toLowerCase().includes(kw) ||
        (t.user_name || '').toLowerCase().includes(kw)
      );
    });
  }

  global.updateBulkDeleteTxUI = function () {
    const allCbs = Array.from(document.querySelectorAll('.tx-select-cb'));
    const checked = allCbs.filter((cb) => cb.checked);
    const cnt = document.getElementById('selected-tx-count');
    const btn = document.getElementById('btn-bulk-delete-tx');
    const selAll = document.getElementById('select-all-tx');
    if (cnt) cnt.textContent = String(checked.length);
    if (btn) btn.disabled = checked.length === 0;
    if (selAll) {
      selAll.checked = allCbs.length > 0 && checked.length === allCbs.length;
      selAll.indeterminate = checked.length > 0 && checked.length < allCbs.length;
    }
  };

  function renderDailyTransactionsTable() {
    const tbody = document.getElementById('tx-table-body');
    if (!tbody) return;
    const rows = getFilteredDailyTransactions();
    const allowDelete = canDeleteStock();

    if (rows.length === 0) {
      tbody.innerHTML = `<tr><td colspan="${allowDelete ? 8 : 6}" class="text-center text-muted">Belum ada transaksi stok sesuai filter.</td></tr>`;
      renderTablePagination('tx-pagination', 'tx', { total: 0 }, renderDailyTransactionsTable);
      global.updateBulkDeleteTxUI();
      return;
    }

    const pageInfo = paginateRows(rows, 'tx');
    tbody.innerHTML = pageInfo.items
      .map((t) => {
        const isDism = t.type === 'IN' && isDismantleReason(t.reason);
        const badgeCls = isDism ? 'badge-dismantle' : t.type === 'IN' ? 'badge-in' : 'badge-out';
        const badgeTxt = isDism ? '🔧 DISMANTLE' : t.type === 'IN' ? '📥 MASUK' : '📤 KELUAR';
        const qtyCls = isDism ? 'text-dismantle' : t.type === 'IN' ? 'text-success' : 'text-danger';
        return `
          <tr>
            <td class="${allowDelete ? '' : 'hidden'} text-center"><input type="checkbox" class="tx-select-cb" value="${t.id}" onchange="updateBulkDeleteTxUI()" /></td>
            <td><strong>${formatDateID(t.date)}</strong></td>
            <td><div><strong>${esc(t.item_name)}</strong></div><div class="text-muted text-sm">${esc(t.sku)}</div></td>
            <td><span class="badge ${badgeCls}">${badgeTxt}</span></td>
            <td><strong class="${qtyCls}">${t.type === 'IN' ? '+' : '-'}${t.quantity} ${esc(t.unit)}</strong></td>
            <td>
              <div>${esc(t.reason)}</div>
              ${String(t.reason || '').toLowerCase().includes('dijual') && Number(t.total_sell_price || 0) > 0
                ? `<div class="text-sm text-success"><strong>${formatRupiah(t.total_sell_price)}</strong></div>`
                : ''}
            </td>
            <td><div>${esc(t.notes || '-')}</div><div class="text-muted text-sm">Oleh: ${esc(t.user_name || '-')}</div></td>
            <td class="${allowDelete ? '' : 'hidden'}"><button type="button" class="btn-icon-danger" onclick="handleDeleteTx(${t.id})">Hapus</button></td>
          </tr>`;
      })
      .join('');
    renderTablePagination('tx-pagination', 'tx', pageInfo, renderDailyTransactionsTable);
    global.updateBulkDeleteTxUI();
  }

  function populateYearSelect(selectId, targetYear) {
    const sel = document.getElementById(selectId);
    if (!sel) return;
    const curY = new Date().getFullYear();
    sel.innerHTML = '';
    for (let y = curY - 4; y <= curY + 2; y++) {
      const opt = document.createElement('option');
      opt.value = String(y);
      opt.textContent = String(y);
      sel.appendChild(opt);
    }
    sel.value = String(targetYear || curY);
  }

  async function refreshDailyView() {
    if (!canAccessStock()) return;
    try {
      const filterMonth = document.getElementById('filter-date')?.value || '';
      const filterType = document.getElementById('filter-type')?.value || 'ALL';

      const fmSel = document.getElementById('filter-month-select');
      const fySel = document.getElementById('filter-year-select');
      if (filterMonth && filterMonth.includes('-')) {
        const [fy, fm] = filterMonth.split('-');
        if (fmSel) fmSel.value = fm;
        if (fySel) fySel.value = fy;
      } else if (fmSel) {
        fmSel.value = '';
      }

      const params = new URLSearchParams();
      if (filterMonth) params.set('month', filterMonth);
      if (filterType && filterType !== 'ALL') params.set('type', filterType);

      const statParams = new URLSearchParams();
      if (filterMonth) statParams.set('month', filterMonth);

      const [itemsData, allTxs, statTxs] = await Promise.all([
        api('/api/items'),
        api(`/api/transactions?${params.toString()}`),
        filterType === 'ALL' ? Promise.resolve(null) : api(`/api/transactions?${statParams.toString()}`),
      ]);

      cachedItems = Array.isArray(itemsData) ? itemsData : [];
      cachedDailyTransactions = Array.isArray(allTxs) ? allTxs : [];
      cachedDailyStatTransactions = filterType === 'ALL' ? cachedDailyTransactions : (Array.isArray(statTxs) ? statTxs : []);
      currentDailyFilterMonth = filterMonth || '';

      renderTxItemOptions(true);

      if (currentDailyFilterMonth) {
        if (cachedDailyStatTransactions.length === 0) {
          cachedDailyMonthItems = [];
        } else {
          const rep = await api(`/api/reports/monthly?month=${encodeURIComponent(currentDailyFilterMonth)}`);
          cachedDailyMonthItems = (rep.items || []).map((r) => ({
            id: r.item_id, sku: r.sku, name: r.name, category: r.category, unit: r.unit,
            current_stock: Number(r.closing_stock || 0),
          }));
        }
      } else {
        cachedDailyMonthItems = null;
      }

      populateCategoryFilterSelect('daily-stats-category-filter', cachedItems);
      populateCategoryCheckboxList({
        containerId: 'daily-category-checkboxes',
        checkboxClass: 'daily-cat-cb',
        labelId: 'daily-cat-dropdown-label',
        bodyId: 'daily-category-stock-body',
        toggleBtnId: 'btn-toggle-daily-cat',
        items: cachedDailyMonthItems !== null ? cachedDailyMonthItems : cachedItems,
        onRender: renderDailyCategoryStockView,
      });
      renderDailyCategoryStockView();
      renderDailyStatsCards();
      updateLowStockNotifications(cachedItems);

      const lowItems = cachedItems.filter((i) => shouldNotifyItem(i));
      const banner = document.getElementById('low-stock-banner');
      if (banner) {
        banner.classList.toggle('hidden', lowItems.length === 0);
        const listEl = document.getElementById('low-stock-list');
        if (listEl) {
          listEl.textContent = lowItems.map((i) => `${i.name} (Sisa ${i.current_stock} ${i.unit}, Min ${i.min_stock})`).join(' • ');
        }
      }

      renderDailyTransactionsTable();
    } catch (err) {
      toast(err.message || 'Gagal memuat data harian Inventory.', 'error');
      const tbody = document.getElementById('tx-table-body');
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="8" class="text-center text-danger">${esc(err.message)}</td></tr>`;
      }
    }
  }

  global.handleDeleteTx = async function (id) {
    if (!canDeleteStock()) return toast('Akses ditolak: Izin inventory.delete diperlukan.', 'error');
    if (!confirm('Hapus transaksi ini? Stok barang akan disesuaikan kembali secara otomatis.')) return;
    try {
      const res = await api(`/api/transactions/${id}`, { method: 'DELETE' });
      if (res?.pending_approval) {
        toast(res.message || 'Permintaan hapus dikirim — menunggu persetujuan Superadmin.');
      } else {
        toast('Transaksi berhasil dihapus dan stok diperbarui.');
        await refreshDailyView();
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  // ==================== VIEW 2: MONTHLY RESUME ====================
  function renderMonthlyCategoryStockView() {
    if (!currentMonthlyReport) return;
    const allItems = currentMonthlyReport.items || [];
    const checkedCats = Array.from(document.querySelectorAll('.monthly-cat-cb:checked')).map((cb) => cb.value);
    const kw = (document.getElementById('monthly-category-search')?.value || '').trim().toLowerCase();
    const filtered = allItems.filter((item) => {
      const cat = (item.category || 'Lainnya').trim();
      return (checkedCats.length === 0 || checkedCats.includes(cat)) && (!kw || cat.toLowerCase().includes(kw) || (item.name || '').toLowerCase().includes(kw));
    });
    const totalClose = filtered.reduce((s, i) => s + Number(i.closing_stock || 0), 0);
    const badge = document.getElementById('monthly-total-stock-badge');
    if (badge) badge.textContent = `Total Stok Akhir (${formatMonthNameID(currentMonthlyReport.month)}): ${totalClose.toLocaleString('id-ID')} Unit`;
    renderCategoryStockGrid('monthly-category-stock-grid', filtered);
  }

  function renderMonthlyItemsTable() {
    if (!currentMonthlyReport) return;
    const tbody = document.getElementById('monthly-items-tbody');
    if (!tbody) return;
    const kw = (document.getElementById('search-monthly-item')?.value || '').trim().toLowerCase();
    const rows = (currentMonthlyReport.items || []).filter((r) =>
      !kw || (r.sku || '').toLowerCase().includes(kw) || (r.name || '').toLowerCase().includes(kw) || (r.category || '').toLowerCase().includes(kw)
    );
    if (rows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="13" class="text-center text-muted">Tidak ada barang sesuai filter.</td></tr>';
      renderTablePagination('monthly-items-pagination', 'monthlyItems', { total: 0 }, renderMonthlyItemsTable);
      return;
    }
    const pageInfo = paginateRows(rows, 'monthlyItems');
    tbody.innerHTML = pageInfo.items
      .map((r) => {
        const dism = r.dismantle_in_count || 0;
        const regIn = r.total_in - dism;
        const netStr = r.net_change > 0 ? `+${r.net_change}` : `${r.net_change}`;
        const netCls = r.net_change > 0 ? 'text-success' : r.net_change < 0 ? 'text-danger' : '';
        return `
          <tr>
            <td><code>${esc(r.sku)}</code></td>
            <td><strong>${esc(r.name)}</strong> <span class="text-muted text-sm">(${esc(r.unit)})</span></td>
            <td>${esc(r.category)}</td>
            <td class="text-right">${r.opening_stock}</td>
            <td class="text-right text-success">+${regIn}</td>
            <td class="text-right text-dismantle">+${dism}</td>
            <td class="text-right text-success"><strong>+${r.total_in}</strong></td>
            <td class="text-right">${r.install_count || 0}</td>
            <td class="text-right">${r.sold_count || 0}</td>
            <td class="text-right">${r.damaged_count || 0}</td>
            <td class="text-right text-danger"><strong>-${r.total_out}</strong></td>
            <td class="text-right ${netCls}">${netStr}</td>
            <td class="text-right"><strong>${r.closing_stock} ${esc(r.unit)}</strong></td>
          </tr>`;
      })
      .join('');
    renderTablePagination('monthly-items-pagination', 'monthlyItems', pageInfo, renderMonthlyItemsTable);
  }

  async function refreshMonthlyView() {
    if (!canAccessStock()) return;
    try {
      const monthEl = document.getElementById('report-month');
      const month = monthEl?.value || getCurrentMonthStr();
      if (monthEl && !monthEl.value) monthEl.value = month;
      const [y, m] = month.split('-');
      populateYearSelect('report-year-select', y);
      const mSel = document.getElementById('report-month-select');
      const ySel = document.getElementById('report-year-select');
      if (mSel) mSel.value = m;
      if (ySel) ySel.value = y;

      const report = await api(`/api/reports/monthly?month=${encodeURIComponent(month)}`);
      currentMonthlyReport = report;

      const u = getUser();
      const lbl = document.getElementById('print-period-label');
      const meta = document.getElementById('print-meta-label');
      if (lbl) lbl.textContent = `Resume Bulanan: ${formatMonthNameID(month)}`;
      if (meta) meta.textContent = `Dicetak oleh: ${u?.full_name || '-'} pada ${formatDateID(getTodayStr())}`;

      populateCategoryCheckboxList({
        containerId: 'monthly-category-checkboxes',
        checkboxClass: 'monthly-cat-cb',
        labelId: 'monthly-cat-dropdown-label',
        bodyId: 'monthly-category-stock-body',
        toggleBtnId: 'btn-toggle-monthly-cat',
        items: report.items || [],
        onRender: renderMonthlyCategoryStockView,
      });
      renderMonthlyCategoryStockView();

      const reasonContainer = document.getElementById('reason-breakdown-container');
      if (reasonContainer) {
        if (!report.reasons || report.reasons.length === 0) {
          reasonContainer.innerHTML = `<p class="text-muted">Belum ada mutasi stok pada ${formatMonthNameID(month)}.</p>`;
        } else {
          const maxQ = Math.max(...report.reasons.map((r) => r.total_quantity), 1);
          reasonContainer.innerHTML = report.reasons
            .map((r) => {
              const pct = Math.round((r.total_quantity / maxQ) * 100);
              const isIn = r.type === 'IN';
              const isDism = isIn && isDismantleReason(r.reason);
              const cls = isDism ? 'badge-dismantle' : isIn ? 'badge-in' : 'badge-out';
              const bar = isDism ? 'dismantle' : isIn ? 'in' : 'out';
              return `
                <div class="reason-item">
                  <div class="reason-header">
                    <span><span class="badge ${cls}">${isDism ? 'DISMANTLE (+)' : isIn ? 'MASUK (+)' : 'KELUAR (-)'}</span> <strong>${esc(r.reason)}</strong> (${r.tx_count}x)</span>
                    <strong>${isIn ? '+' : '-'}${r.total_quantity} unit</strong>
                  </div>
                  <div class="progress-track"><div class="progress-fill ${bar}" style="width:${pct}%"></div></div>
                </div>`;
            })
            .join('');
        }
      }

      const dailyTbody = document.getElementById('daily-summary-tbody');
      if (dailyTbody) {
        dailyTbody.innerHTML = (!report.daily || report.daily.length === 0)
          ? '<tr><td colspan="6" class="text-center text-muted">Tidak ada aktivitas di bulan ini.</td></tr>'
          : report.daily.map((d) => {
              const dism = d.dismantle_in || 0;
              const regIn = d.total_in - dism;
              const net = d.total_in - d.total_out;
              return `<tr>
                <td><strong>${formatDateID(d.date)}</strong></td>
                <td>${d.tx_count}x</td>
                <td class="text-success">+${regIn}</td>
                <td class="text-dismantle">+${dism}</td>
                <td class="text-danger">-${d.total_out}</td>
                <td><strong>${net >= 0 ? `+${net}` : net}</strong></td>
              </tr>`;
            }).join('');
      }

      renderMonthlyItemsTable();
      const t = report.totals || {};
      const tfoot = document.getElementById('monthly-items-tfoot');
      if (tfoot) {
        const tNet = Number(t.total_in || 0) - Number(t.total_out || 0);
        const tDism = Number(t.dismantle_in_count || 0);
        tfoot.innerHTML = `<tr>
          <td colspan="3"><strong>TOTAL (${formatMonthNameID(month)})</strong></td>
          <td class="text-right"><strong>${t.opening_stock || 0}</strong></td>
          <td class="text-right text-success"><strong>+${Number(t.total_in || 0) - tDism}</strong></td>
          <td class="text-right text-dismantle"><strong>+${tDism}</strong></td>
          <td class="text-right text-success"><strong>+${t.total_in || 0}</strong></td>
          <td class="text-right"><strong>${t.install_count || 0}</strong></td>
          <td class="text-right"><strong>${t.sold_count || 0}</strong></td>
          <td class="text-right"><strong>${t.damaged_count || 0}</strong></td>
          <td class="text-right text-danger"><strong>-${t.total_out || 0}</strong></td>
          <td class="text-right"><strong>${tNet >= 0 ? `+${tNet}` : tNet}</strong></td>
          <td class="text-right"><strong>${t.closing_stock || 0}</strong></td>
        </tr>`;
      }
    } catch (err) {
      toast(err.message || 'Gagal memuat resume bulanan.', 'error');
    }
  }

  // ==================== VIEW 3: MASTER ITEMS ====================
  global.updateBulkDeleteItemsUI = function () {
    const allCbs = Array.from(document.querySelectorAll('.item-select-cb'));
    const checked = allCbs.filter((cb) => cb.checked);
    const cnt = document.getElementById('selected-items-count');
    const btn = document.getElementById('btn-bulk-delete-items');
    const selAll = document.getElementById('select-all-items');
    if (cnt) cnt.textContent = String(checked.length);
    if (btn) btn.disabled = checked.length === 0;
    if (selAll) {
      selAll.checked = allCbs.length > 0 && checked.length === allCbs.length;
      selAll.indeterminate = checked.length > 0 && checked.length < allCbs.length;
    }
  };

  function renderItemsTable() {
    const tbody = document.getElementById('items-table-body');
    if (!tbody) return;
    const kw = (document.getElementById('search-item')?.value || '').trim().toLowerCase();
    const catFilter = document.getElementById('items-category-filter')?.value || 'ALL';
    const allowEdit = canEditOnlyStock();
    const allowDelete = canDeleteStock();
    const hasActions = allowEdit || allowDelete;

    const filtered = cachedItems.filter((i) => {
      const cat = (i.category || 'Lainnya').trim();
      return (catFilter === 'ALL' || cat === catFilter) &&
        (!kw || (i.sku || '').toLowerCase().includes(kw) || (i.name || '').toLowerCase().includes(kw) || cat.toLowerCase().includes(kw));
    });

    if (filtered.length === 0) {
      const cols = 8 + (allowDelete ? 1 : 0) + (hasActions ? 1 : 0);
      tbody.innerHTML = `<tr><td colspan="${cols}" class="text-center text-muted">Tidak ada barang ditemukan.</td></tr>`;
      renderTablePagination('items-pagination', 'items', { total: 0 }, renderItemsTable);
      global.updateBulkDeleteItemsUI();
      return;
    }

    const pageInfo = paginateRows(filtered, 'items');
    tbody.innerHTML = pageInfo.items
      .map((item) => {
        const badge = Number(item.current_stock) <= 0
          ? '<span class="badge badge-out">Habis (0)</span>'
          : Number(item.current_stock) <= Number(item.min_stock)
          ? '<span class="badge badge-warning">Menipis</span>'
          : '<span class="badge badge-in">Aman</span>';
        const nm = item.notif_mode || 'all';
        const notifCtrl = allowEdit
          ? `<select class="sa-plan-input" onchange="handleChangeItemNotifMode(${item.id}, this.value)">
              <option value="all" ${nm === 'all' ? 'selected' : ''}>🔔 Habis &amp; Min</option>
              <option value="zero_only" ${nm === 'zero_only' ? 'selected' : ''}>🚨 Hanya Habis</option>
              <option value="none" ${nm === 'none' || nm === 'off' ? 'selected' : ''}>🔕 Nonaktif</option>
            </select>`
          : `<span class="badge badge-info">${esc(nm)}</span>`;
        return `
          <tr>
            <td class="${allowDelete ? '' : 'hidden'} text-center"><input type="checkbox" class="item-select-cb" value="${item.id}" onchange="updateBulkDeleteItemsUI()" /></td>
            <td><code>${esc(item.sku)}</code></td>
            <td><strong>${esc(item.name)}</strong></td>
            <td>${esc(item.category)}</td>
            <td>${esc(item.unit)}</td>
            <td class="text-right">${item.min_stock} ${esc(item.unit)}</td>
            <td class="text-right"><strong>${item.current_stock} ${esc(item.unit)}</strong></td>
            <td>${badge}</td>
            <td>${notifCtrl}</td>
            <td class="${hasActions ? '' : 'hidden'}">
              ${allowEdit ? `<button type="button" class="btn-icon-edit" onclick="openItemModal(${item.id})">Edit</button>` : ''}
              ${allowDelete ? `<button type="button" class="btn-icon-danger" onclick="handleDeleteItem(${item.id})">Hapus</button>` : ''}
            </td>
          </tr>`;
      })
      .join('');
    renderTablePagination('items-pagination', 'items', pageInfo, renderItemsTable);
    global.updateBulkDeleteItemsUI();
  }

  async function refreshItemsView() {
    if (!canAccessStock()) return;
    try {
      cachedItems = await api('/api/items');
      updateLowStockNotifications(cachedItems);
      populateCategoryFilterSelect('items-category-filter', cachedItems);
      renderItemsTable();
    } catch (err) {
      toast(err.message || 'Gagal memuat master barang.', 'error');
      const tbody = document.getElementById('items-table-body');
      if (tbody) tbody.innerHTML = `<tr><td colspan="10" class="text-center text-danger">${esc(err.message)}</td></tr>`;
    }
  }

  global.openItemModal = function (itemId = null) {
    const modal = document.getElementById('item-modal');
    const form = document.getElementById('item-form');
    if (!modal || !form) return;
    form.reset();
    if (itemId) {
      const it = cachedItems.find((i) => Number(i.id) === Number(itemId));
      if (!it) return;
      document.getElementById('item-modal-title').textContent = `Edit Barang: ${it.sku}`;
      document.getElementById('item-id').value = it.id;
      document.getElementById('item-sku').value = it.sku;
      document.getElementById('item-name').value = it.name;
      document.getElementById('item-category').value = it.category;
      document.getElementById('item-unit').value = it.unit;
      document.getElementById('item-min-stock').value = it.min_stock;
      document.getElementById('item-price').value = it.price || 0;
      const ns = document.getElementById('item-notif-mode');
      if (ns) ns.value = (it.notif_mode === 'off' ? 'none' : it.notif_mode) || 'all';
      document.getElementById('initial-stock-group')?.classList.add('hidden');
    } else {
      document.getElementById('item-modal-title').textContent = 'Tambah Barang Baru';
      document.getElementById('item-id').value = '';
      document.getElementById('initial-stock-group')?.classList.remove('hidden');
    }
    modal.classList.remove('hidden');
  };

  global.handleDeleteItem = async function (id) {
    if (!canDeleteStock()) return toast('Akses ditolak: Izin inventory.delete diperlukan.', 'error');
    if (!confirm('Hapus barang ini beserta seluruh riwayat transaksinya?')) return;
    try {
      const res = await api(`/api/items/${id}`, { method: 'DELETE' });
      if (res?.pending_approval) toast(res.message);
      else { toast('Barang berhasil dihapus.'); await refreshItemsView(); }
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  global.handleChangeItemNotifMode = async function (id, notif_mode) {
    try {
      const normalized = notif_mode === 'off' ? 'none' : (notif_mode || 'all');
      await api(`/api/items/${id}/notif-mode`, { method: 'PUT', body: JSON.stringify({ notif_mode: normalized }) });
      const t = cachedItems.find((i) => Number(i.id) === Number(id));
      if (t) t.notif_mode = normalized;
      updateLowStockNotifications(cachedItems);
      renderDailyStatsCards();
      toast('Preferensi notifikasi barang disimpan.');
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  // ==================== VIEW 4: CUSTOMERS FOLDER (GMDP & GENAP) ====================
  function populateCustomerCategoryOptions(type) {
    const sel = document.getElementById('cust-category');
    if (!sel) return;
    const opts = CUSTOMER_CATEGORIES[type] || CUSTOMER_CATEGORIES.IN;
    sel.innerHTML = opts.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  }

  function renderCustomerTrafficCharts(data, focusMonth, focusYear) {
    const monthlyEl = document.getElementById('customer-traffic-chart');
    if (monthlyEl) {
      const mRows = data.monthly_traffic || [];
      const maxVal = Math.max(1, ...mRows.map((m) => Math.max(Number(m.customers_in || 0), Number(m.customers_out || 0))));
      const shortNames = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
      monthlyEl.innerHTML = mRows.length === 0
        ? '<p class="text-muted text-sm">Belum ada data trafik bulanan pada tahun ini.</p>'
        : mRows.map((m) => {
            const mIdx = Math.max(0, Number(String(m.month || '').slice(5, 7)) - 1);
            const inCount = Number(m.customers_in || 0);
            const outCount = Number(m.customers_out || 0);
            const net = Number(m.net_growth || 0);
            const inH = inCount > 0 ? Math.max(10, Math.round((inCount / maxVal) * 86)) : 4;
            const outH = outCount > 0 ? Math.max(10, Math.round((outCount / maxVal) * 86)) : 4;
            const isSel = m.month === focusMonth;
            return `
              <div class="traffic-month-card clickable ${isSel ? 'active-month' : ''}" onclick="selectCustomerMonth('${esc(m.month)}')">
                <span class="traffic-total-pill">${m.closing_customers}</span>
                <div class="traffic-bars-wrap">
                  <div class="t-bar-group"><span class="t-bar-val text-success">${inCount > 0 ? `+${inCount}` : '0'}</span><div class="t-bar in" style="height:${inH}px"></div></div>
                  <div class="t-bar-group"><span class="t-bar-val text-danger">${outCount > 0 ? `-${outCount}` : '0'}</span><div class="t-bar out" style="height:${outH}px"></div></div>
                </div>
                <span class="traffic-net-label ${net >= 0 ? 'text-success' : 'text-danger'}">${net >= 0 ? `+${net}` : net}</span>
                <span class="traffic-month-name">${shortNames[mIdx] || m.month}</span>
              </div>`;
          }).join('');
    }

    const yearlyEl = document.getElementById('customer-yearly-chart');
    if (yearlyEl) {
      const yRows = data.yearly_traffic || [];
      const maxY = Math.max(1, ...yRows.map((y) => Math.max(Number(y.customers_in || 0), Number(y.customers_out || 0))));
      yearlyEl.innerHTML = yRows.length === 0
        ? '<p class="text-muted text-sm">Belum ada data tahunan.</p>'
        : yRows.map((y) => {
            const inCount = Number(y.customers_in || 0);
            const outCount = Number(y.customers_out || 0);
            const net = Number(y.net_growth || 0);
            const inH = inCount > 0 ? Math.max(12, Math.round((inCount / maxY) * 86)) : 4;
            const outH = outCount > 0 ? Math.max(12, Math.round((outCount / maxY) * 86)) : 4;
            const isSel = String(y.year) === String(focusYear);
            return `
              <div class="yearly-traffic-card ${isSel ? 'active-year' : ''}" onclick="selectCustomerYear('${esc(y.year)}')">
                <div class="yearly-title">Tahun ${esc(y.year)}</div>
                <span class="traffic-total-pill">Akhir: ${y.closing_customers}</span>
                <div class="traffic-bars-wrap">
                  <div class="t-bar-group"><span class="t-bar-val text-success">+${inCount}</span><div class="t-bar in yearly-bar" style="height:${inH}px"></div></div>
                  <div class="t-bar-group"><span class="t-bar-val text-danger">-${outCount}</span><div class="t-bar out yearly-bar" style="height:${outH}px"></div></div>
                </div>
                <div class="traffic-net-label ${net >= 0 ? 'text-success' : 'text-danger'}">Net: ${net >= 0 ? `+${net}` : net}</div>
                <div class="yearly-sub-pill">Awal tahun: ${y.opening_customers}</div>
              </div>`;
          }).join('');
    }
  }

  async function refreshCustomersView() {
    if (!OMS.auth.hasPermission('customers_folder.view')) return;
    try {
      const monthEl = document.getElementById('cust-month');
      const month = monthEl?.value || getCurrentMonthStr();
      if (monthEl && !monthEl.value) monthEl.value = month;
      const year = month.slice(0, 4);
      populateYearSelect('cust-year-select', year);

      const gmdpMeta = getFolderMeta('GMDP');
      const genapMeta = getFolderMeta('GENAP');
      const activeMeta = getFolderMeta(activeCustomerFolder);
      const gmdpBtn = document.getElementById('btn-switch-folder-gmdp');
      const genapBtn = document.getElementById('btn-switch-folder-genap');
      if (gmdpBtn) {
        gmdpBtn.textContent = `Buka ${gmdpMeta.label.replace(/^Pelanggan\s+/i, '') || 'GMDP'}`;
        gmdpBtn.classList.toggle('btn-primary', activeCustomerFolder === 'GMDP');
        gmdpBtn.classList.toggle('btn-outline', activeCustomerFolder !== 'GMDP');
      }
      if (genapBtn) {
        genapBtn.textContent = `Buka ${genapMeta.label.replace(/^Pelanggan\s+/i, '') || 'GeNAP'}`;
        genapBtn.classList.toggle('btn-primary', activeCustomerFolder === 'GENAP');
        genapBtn.classList.toggle('btn-outline', activeCustomerFolder !== 'GENAP');
      }
      const customSwitchEl = document.getElementById('folder-custom-switch-list');
      if (customSwitchEl) {
        const customFolders = customerFolders.filter((f) => f.code !== 'GMDP' && f.code !== 'GENAP');
        customSwitchEl.innerHTML = customFolders.map((f) => {
          const isAct = activeCustomerFolder === f.code;
          const shortLbl = f.label.replace(/^Pelanggan\s+/i, '') || f.code;
          return `<button type="button" class="btn ${isAct ? 'btn-primary' : 'btn-outline'} btn-sm" data-switch-custom-folder="${esc(f.code)}">Buka ${esc(shortLbl)}</button>`;
        }).join('');
      }

      const bannerEl = document.getElementById('folder-identity-banner');
      if (bannerEl) bannerEl.classList.toggle('folder-genap', activeCustomerFolder === 'GENAP');
      const codeBadge = document.getElementById('folder-code-badge');
      if (codeBadge) {
        codeBadge.className = `badge ${activeCustomerFolder === 'GENAP' ? 'badge-genap' : 'badge-gmdp'}`;
      }

      const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
      set('active-folder-banner', activeCustomerFolder);
      set('folder-title-heading', activeMeta.label);
      set('cust-chart-scope', activeMeta.label.replace(/^Pelanggan\s+/i, '') || activeCustomerFolder);
      set('cust-chart-year', year);
      set('cust-yearly-chart-scope', activeMeta.label.replace(/^Pelanggan\s+/i, '') || activeCustomerFolder);
      renderCustomerFoldersSidebar();

      const data = await api(`/api/folder/${activeCustomerFolder}/summary?year=${encodeURIComponent(year)}&month=${encodeURIComponent(month)}`);
      currentCustomerSummary = data;

      set('base-folder-label', String(data.base_customers || 0));
      set('cust-month-in', `+${data.month_in || 0}`);
      set('cust-month-out', `-${data.month_out || 0}`);
      set('cust-total-badge', String(data.current_total_customers || 0));

      renderCustomerTrafficCharts(data, month, year);

      const allowEdit = canEditCustomersFolder();
      const allowDel = canDeleteCustomersFolder();
      const filterDate = document.getElementById('cust-filter-date')?.value || '';
      const filterType = document.getElementById('cust-filter-type')?.value || 'ALL';
      const logs = (data.logs || []).filter((l) => (!filterDate || l.date === filterDate) && (filterType === 'ALL' || l.type === filterType));

      const logsTbody = document.getElementById('cust-logs-tbody');
      if (logsTbody) {
        logsTbody.innerHTML = logs.length === 0
          ? '<tr><td colspan="7" class="text-center text-muted">Belum ada log pelanggan.</td></tr>'
          : logs.slice(0, 100).map((l) => `<tr>
              <td>${formatDateID(l.date)}</td>
              <td><span class="badge ${l.type === 'IN' ? 'badge-in' : 'badge-out'}">${l.type === 'IN' ? '+ MASUK' : '- KELUAR'}</span></td>
              <td><strong>${l.count}</strong></td>
              <td>${esc(l.category)}</td>
              <td>${esc(l.customer_info || '-')}</td>
              <td>${esc(l.user_name || '-')}</td>
              <td>${allowDel ? `<button type="button" class="btn-icon-danger" onclick="handleDeleteCustLog(${l.id})">Hapus</button>` : '-'}</td>
            </tr>`).join('');
      }

      const monthlyTbody = document.getElementById('cust-monthly-tbody');
      if (monthlyTbody) {
        monthlyTbody.innerHTML = (data.monthly_traffic || []).map((m) => {
          const net = m.net_growth;
          return `<tr>
            <td><a href="#" onclick="selectCustomerMonth('${m.month}'); return false;"><strong>${formatMonthNameID(m.month)}</strong></a> ${m.is_manual ? '<span class="badge badge-info">Manual</span>' : ''}</td>
            <td class="text-right">${m.opening_customers}</td>
            <td class="text-right text-success">+${m.customers_in}</td>
            <td class="text-right text-danger">-${m.customers_out}</td>
            <td class="text-right"><strong>${net >= 0 ? `+${net}` : net}</strong></td>
            <td class="text-right"><strong>${m.closing_customers}</strong></td>
            <td>${allowEdit || allowDel ? `${allowEdit ? `<button type="button" class="btn-icon-edit" onclick="editManualMonth('${m.month}')">Edit</button>` : ''} ${allowDel ? `<button type="button" class="btn-icon-danger" onclick="deleteCustomerMonth('${m.month}')">Sembunyikan</button>` : ''}` : '-'}</td>
          </tr>`;
        }).join('');
      }

      const yearlyTbody = document.getElementById('cust-yearly-tbody');
      if (yearlyTbody) {
        yearlyTbody.innerHTML = (data.yearly_traffic || []).map((y) => `<tr>
          <td><a href="#" onclick="selectCustomerYear('${y.year}'); return false;"><strong>${y.year}</strong></a> ${y.is_manual ? '<span class="badge badge-info">Manual</span>' : ''}</td>
          <td class="text-right">${y.opening_customers}</td>
          <td class="text-right text-success">+${y.customers_in}</td>
          <td class="text-right text-danger">-${y.customers_out}</td>
          <td class="text-right"><strong>${y.net_growth >= 0 ? `+${y.net_growth}` : y.net_growth}</strong></td>
          <td class="text-right"><strong>${y.closing_customers}</strong></td>
          <td>${allowEdit ? `<button type="button" class="btn-icon-edit" onclick="editManualYear('${y.year}')">Edit</button>` : '-'}</td>
        </tr>`).join('');
      }

      const delWrap = document.getElementById('cust-deleted-months-wrap');
      if (delWrap) {
        const dm = data.deleted_months || [];
        delWrap.innerHTML = dm.length > 0 && allowEdit
          ? `<div class="text-sm text-muted">Bulan disembunyikan: ${dm.map((m) => `<button type="button" class="btn btn-xs btn-outline" onclick="restoreCustomerMonth('${m}')">Pulihkan ${m}</button>`).join(' ')}</div>`
          : '';
      }
    } catch (err) {
      toast(err.message || 'Gagal memuat data pelanggan folder.', 'error');
    }
  }

  global.selectCustomerYear = (y) => {
    const mm = (document.getElementById('cust-month')?.value || getCurrentMonthStr()).slice(5, 7);
    document.getElementById('cust-month').value = `${y}-${mm}`;
    refreshCustomersView();
  };
  global.selectCustomerMonth = (m) => {
    document.getElementById('cust-month').value = m;
    refreshCustomersView();
  };
  global.handleDeleteCustLog = async (id) => {
    if (!canDeleteCustomersFolder()) return toast('Akses ditolak: Izin customers_folder.delete diperlukan.', 'error');
    if (!confirm('Hapus riwayat pelanggan ini?')) return;
    await api(`/api/folder/${activeCustomerFolder}/logs/${id}`, { method: 'DELETE' });
    toast('Log pelanggan dihapus.');
    await refreshCustomersView();
  };
  global.editManualMonth = (mStr) => {
    const [y, m] = mStr.split('-');
    const cur = (currentCustomerSummary?.monthly_traffic || []).find((x) => x.month === mStr);
    document.getElementById('mm-year').value = y;
    document.getElementById('mm-month').value = Number(m);
    document.getElementById('mm-opening').value = cur ? cur.opening_customers : '';
    document.getElementById('mm-in').value = cur ? cur.customers_in : 0;
    document.getElementById('mm-out').value = cur ? cur.customers_out : 0;
    document.getElementById('mm-notes').value = cur?.notes || '';
    document.getElementById('manual-month-modal')?.classList.remove('hidden');
  };
  global.deleteCustomerMonth = async (m) => {
    if (!canDeleteCustomersFolder()) return toast('Akses ditolak: Izin customers_folder.delete diperlukan.', 'error');
    if (!confirm(`Sembunyikan bulan ${m}?`)) return;
    await api(`/api/folder/${activeCustomerFolder}/months/${m}`, { method: 'DELETE' });
    await refreshCustomersView();
  };
  global.restoreCustomerMonth = async (m) => {
    await api(`/api/folder/${activeCustomerFolder}/months/restore`, { method: 'POST', body: JSON.stringify({ month: m }) });
    await refreshCustomersView();
  };
  global.editManualYear = (yStr) => {
    const cur = (currentCustomerSummary?.yearly_traffic || []).find((x) => x.year === yStr);
    document.getElementById('my-year').value = yStr;
    document.getElementById('my-opening').value = cur ? cur.opening_customers : '';
    document.getElementById('my-in').value = cur ? cur.customers_in : '';
    document.getElementById('my-out').value = cur ? cur.customers_out : '';
    document.getElementById('my-notes').value = cur?.notes || '';
    document.getElementById('manual-year-modal')?.classList.remove('hidden');
  };

  // ==================== VIEW 5: LOGS ====================
  function renderLogsTable() {
    const tbody = document.getElementById('logs-table-body');
    if (!tbody) return;
    const kw = (document.getElementById('log-search')?.value || '').trim().toLowerCase();
    const filtered = (cachedActivityLogs || []).filter((l) =>
      !kw || (l.username || '').toLowerCase().includes(kw) || (l.full_name || '').toLowerCase().includes(kw) ||
      (l.target || '').toLowerCase().includes(kw) || (l.detail || '').toLowerCase().includes(kw)
    );
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = String(v); };
    set('log-stat-total', filtered.length);
    set('log-stat-login', filtered.filter((l) => l.action_type === 'LOGIN').length);
    set('log-stat-edit', filtered.filter((l) => l.action_type === 'EDIT').length);
    set('log-stat-export', filtered.filter((l) => l.action_type === 'EXPORT').length);

    tbody.innerHTML = filtered.length === 0
      ? '<tr><td colspan="6" class="text-center text-muted">Belum ada log aktivitas sesuai filter.</td></tr>'
      : filtered.map((l) => `<tr>
          <td class="text-sm">${formatLogDateTimeID(l.created_at)}</td>
          <td><strong>${esc(l.full_name || l.username)}</strong><div class="text-muted text-sm">@${esc(l.username)}</div></td>
          <td><span class="badge badge-info">${esc(l.module || 'inventory')}</span> <span class="badge">${esc(l.role)}</span></td>
          <td><span class="badge badge-warning">${esc(l.action_type)}</span></td>
          <td><strong>${esc(l.target)}</strong></td>
          <td class="text-sm">${esc(l.detail)}</td>
        </tr>`).join('');
  }

  async function refreshLogsView() {
    if (!OMS.auth.hasPermission('logs.view')) return;
    try {
      const mod = document.getElementById('filter-log-module')?.value || 'ALL';
      const act = document.getElementById('log-filter-action')?.value || 'ALL';
      const date = document.getElementById('log-filter-date')?.value || '';
      const p = new URLSearchParams();
      if (mod !== 'ALL') p.set('module', mod);
      if (act !== 'ALL') p.set('action_type', act);
      if (date) p.set('date', date);
      cachedActivityLogs = await api(`/api/logs?${p.toString()}`);
      renderLogsTable();
    } catch (err) {
      toast(err.message || 'Gagal memuat activity log.', 'error');
    }
  }

  // ==================== BACKUP, SCHEDULER & WHATSAPP ====================
  function renderBackupEmailsList() {
    const settings = getBackupEmailSettings();
    const emails = settings.emails || [];
    const cnt = document.getElementById('backup-email-count');
    if (cnt) cnt.textContent = String(emails.length);
    const checkAll = document.getElementById('check-all-backup-emails');
    if (checkAll) checkAll.checked = emails.length > 0 && emails.every((e) => e.selected);
    const tbody = document.getElementById('backup-emails-tbody');
    if (!tbody) return;
    tbody.innerHTML = emails.length === 0
      ? '<tr><td colspan="4" class="text-center text-muted">Belum ada email tujuan.</td></tr>'
      : emails.map((e) => `<tr>
          <td><input type="checkbox" ${e.selected ? 'checked' : ''} onchange="handleToggleBackupEmail(${e.id}, this.checked)" /></td>
          <td>${esc(e.label)}</td>
          <td><code>${esc(e.email)}</code></td>
          <td><button type="button" class="btn-icon-danger" onclick="handleDeleteBackupEmail(${e.id})">Hapus</button></td>
        </tr>`).join('');
  }

  global.handleToggleBackupEmail = (id, checked) => {
    const s = getBackupEmailSettings();
    s.emails = (s.emails || []).map((e) => (e.id === id ? { ...e, selected: checked } : e));
    saveBackupEmailSettings(s);
    renderBackupEmailsList();
  };
  global.handleDeleteBackupEmail = (id) => {
    const s = getBackupEmailSettings();
    s.emails = (s.emails || []).filter((e) => e.id !== id);
    saveBackupEmailSettings(s);
    renderBackupEmailsList();
  };

  async function loadAndRenderBackupSchedule() {
    if (!OMS.auth.hasPermission('backup.manage')) return;
    try {
      const sched = await api('/api/backup/schedule');
      const f = document.getElementById('backup-schedule-frequency');
      const d = document.getElementById('backup-schedule-day');
      const dg = document.getElementById('backup-schedule-day-group');
      const t = document.getElementById('backup-schedule-time');
      const en = document.getElementById('backup-schedule-enabled');
      const senderEl = document.getElementById('smtp-sender-email');
      const passEl = document.getElementById('smtp-app-password');
      if (f) f.value = sched.frequency || 'daily';
      if (d) d.value = String(sched.day_of_week ?? 1);
      if (dg) dg.classList.toggle('hidden', (sched.frequency || 'daily') !== 'weekly');
      if (t) t.value = sched.time_wib || '23:00';
      if (en) en.checked = Boolean(sched.enabled);
      if (senderEl && sched.smtp_sender) senderEl.value = sched.smtp_sender;
      if (passEl && sched.smtp_password) passEl.placeholder = '•••••••• (App Password tersimpan)';
      const st = document.getElementById('backup-schedule-status');
      if (st) {
        const lastInfo = sched.last_sent_date ? ` • Terakhir kirim: ${sched.last_sent_date}` : '';
        st.textContent = sched.enabled
          ? `✅ Jadwal Aktif (${sched.frequency === 'weekly' ? 'Mingguan' : 'Harian'}, ${sched.time_wib || '23:00'} WIB)${lastInfo}`
          : `Jadwal otomatis belum aktif.${lastInfo}`;
      }
    } catch { /* ignore */ }
  }

  async function loadAndRenderWaSettings() {
    if (!canManageUsers()) return;
    try {
      const data = await api('/api/notifications/whatsapp');
      const numEl = document.getElementById('wa-notif-numbers');
      const scEl = document.getElementById('wa-notif-scope');
      const pvEl = document.getElementById('wa-notif-provider');
      const enEl = document.getElementById('wa-notif-enabled');
      const badge = document.getElementById('wa-notif-status-badge');
      if (numEl && data.wa_numbers !== undefined) numEl.value = data.wa_numbers;
      if (scEl) scEl.value = data.notify_on_zero_only === false ? 'low' : 'zero';
      if (pvEl && data.wa_provider) pvEl.value = data.wa_provider;
      if (enEl) enEl.checked = Boolean(data.enabled);
      if (badge) {
        badge.textContent = data.enabled ? 'Aktif Otomatis' : 'Nonaktif';
        badge.className = `badge ${data.enabled ? 'badge-in' : 'badge-info'}`;
      }
    } catch { /* ignore */ }
  }

  // ==================== SAAS & PLANS ====================
  async function loadPublicPlans() {
    try {
      if (global.location?.protocol === 'file:' || OMS.preview?.isActive?.()) {
        if (typeof OMS.preview?.getPlans === 'function') {
          cachedSaasPlans = OMS.preview.getPlans();
          renderPricingCards('public-plans-grid', publicBillingCycle, true);
        }
        return;
      }
      const res = await fetch('/api/saas/plans', { cache: 'no-store' });
      if (res.ok) {
        cachedSaasPlans = await res.json();
        renderPricingCards('public-plans-grid', publicBillingCycle, true);
      }
    } catch { /* ignore */ }
  }

  function renderPricingCards(containerId, cycle, isPublic) {
    const container = document.getElementById(containerId);
    if (!container) return;
    if (!cachedSaasPlans.length) {
      container.innerHTML = '<p class="text-muted text-sm">Memuat paket...</p>';
      return;
    }
    container.innerHTML = cachedSaasPlans
      .map((p) => {
        const price = cycle === 'yearly' ? Number(p.price_yearly || 0) : Number(p.price_monthly || 0);
        const cta = isPublic
          ? `<button type="button" class="btn btn-primary btn-block" onclick="document.getElementById('btn-show-register')?.click()">Coba Gratis 10 Hari</button>`
          : `<button type="button" class="btn btn-primary btn-block" onclick="selectPlanForCheckout('${esc(p.code)}')">Pilih ${esc(p.name)}</button>`;
        return `<div class="pricing-card ${p.is_recommended ? 'recommended' : ''}">
          <h3>${esc(p.name)}</h3>
          <div class="pricing-price">${formatRupiah(price)} <span>${cycle === 'yearly' ? '/tahun' : '/bulan'}</span></div>
          <p class="text-muted text-sm">${esc(p.description || '')}</p>
          <ul class="pricing-features">${(p.features || []).map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
          ${cta}
        </div>`;
      })
      .join('');
  }

  global.selectPlanForCheckout = (code) => {
    selectedCheckoutPlanCode = code;
    const plan = cachedSaasPlans.find((p) => p.code === code);
    const form = document.getElementById('checkout-form');
    if (!plan || !form) return;
    const amt = customerBillingCycle === 'yearly' ? plan.price_yearly : plan.price_monthly;
    document.getElementById('co-plan-name').textContent = plan.name;
    document.getElementById('co-cycle-label').textContent = customerBillingCycle === 'yearly' ? 'Tahunan' : 'Bulanan';
    document.getElementById('co-amount').textContent = formatRupiah(amt);
    form.classList.remove('hidden');
  };

  async function refreshSubscriptionView() {
    const visSel = document.getElementById('sub-login-visibility-select');
    if (visSel) {
      try {
        const cachedVis = localStorage.getItem('oms_show_public_plans') !== '0';
        visSel.value = cachedVis ? 'show' : 'hide';
        const vRes = await api('/api/saas/public-display');
        if (typeof vRes?.show_on_login === 'boolean') {
          visSel.value = vRes.show_on_login ? 'show' : 'hide';
          OMS.applyPublicPlansVisibility?.(vRes.show_on_login);
        }
      } catch {}
    }
    try {
      const [subData, plans] = await Promise.all([
        api('/api/saas/my-subscription'),
        fetch('/api/saas/plans', { cache: 'no-store' }).then((r) => r.json()),
      ]);
      currentSubscriptionCtx = subData;
      cachedSaasPlans = Array.isArray(plans) ? plans : [];
      renderPricingCards('sub-plans-grid', customerBillingCycle, false);

      const sub = subData.subscription || {};
      const plan = subData.plan || {};
      document.getElementById('sub-plan-name').textContent = `${plan.name || 'Workspace Utama'} (${sub.billing_cycle || 'trial'})`;
      document.getElementById('sub-days-left').textContent = `${subData.days_remaining || 0} Hari Tersisa`;
      document.getElementById('sub-status-badge-wrap').innerHTML = `<span class="badge badge-in">${esc(subData.effective_status)}</span> • ${esc(subData.workspace?.name || '')}`;
      const usage = subData.usage || { warehouses_used: 1, max_warehouses: 1, users_used: 1, max_users: 3 };
      document.getElementById('sub-warehouses-usage').textContent = `${usage.warehouses_used} / ${usage.max_warehouses >= 999 ? '∞' : usage.max_warehouses}`;
      document.getElementById('sub-users-usage').textContent = `${usage.users_used} / ${usage.max_users >= 999 ? '∞' : usage.max_users}`;
      document.getElementById('sub-payments-tbody').innerHTML = (subData.payments || []).length === 0
        ? '<tr><td colspan="4" class="text-center text-muted">Belum ada pembayaran.</td></tr>'
        : subData.payments.map((p) => `<tr><td><code>${esc(p.order_id)}</code></td><td>${esc(p.subscription_plans?.name || '-')}</td><td>${formatRupiah(p.amount)}</td><td><span class="badge">${esc(p.status)}</span></td></tr>`).join('');
      document.getElementById('sub-invoices-tbody').innerHTML = (subData.invoices || []).length === 0
        ? '<tr><td colspan="4" class="text-center text-muted">Belum ada invoice.</td></tr>'
        : subData.invoices.map((i) => `<tr><td><code>${esc(i.invoice_number)}</code></td><td>${esc(i.plan_name)}</td><td>${formatRupiah(i.amount)}</td><td><span class="badge">${esc(i.status)}</span></td></tr>`).join('');

      const msPlan = document.getElementById('ms-plan-code');
      if (msPlan && cachedSaasPlans.length > 0) {
        msPlan.innerHTML = cachedSaasPlans.map((p) => `<option value="${esc(p.code)}">${esc(p.name)}</option>`).join('');
        if (plan.code) msPlan.value = plan.code;
        const pObj = cachedSaasPlans.find((p) => p.code === msPlan.value);
        if (pObj) {
          document.getElementById('ms-price-monthly').value = pObj.price_monthly || 0;
          document.getElementById('ms-price-yearly').value = pObj.price_yearly || 0;
        }
      }
      if (document.getElementById('ms-billing-cycle')) document.getElementById('ms-billing-cycle').value = sub.billing_cycle || 'monthly';
      if (document.getElementById('ms-status')) document.getElementById('ms-status').value = subData.effective_status || 'ACTIVE';
      if (document.getElementById('ms-start-date')) document.getElementById('ms-start-date').value = String(sub.current_period_start || sub.trial_started_at || getTodayStr()).slice(0, 10);
      if (document.getElementById('ms-end-date')) document.getElementById('ms-end-date').value = String(sub.current_period_end || sub.trial_ends_at || getTodayStr()).slice(0, 10);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function refreshSaasAdminView() {
    if (!OMS.auth.isPlatformAdmin()) return;
    try {
      const [stats, payments, customers, plans] = await Promise.all([
        api('/api/admin/saas/stats'),
        api('/api/admin/saas/payments'),
        api('/api/admin/saas/customers'),
        api('/api/admin/saas/plans'),
      ]);
      const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = String(v); };
      set('sa-stat-customers', stats.total_customers || 0);
      set('sa-stat-active', stats.total_active || 0);
      set('sa-stat-trial', stats.total_trial || 0);
      set('sa-stat-revenue', formatRupiah(stats.total_revenue || 0));

      document.getElementById('sa-payments-tbody').innerHTML = (payments || []).map((p) => `<tr>
        <td><code>${esc(p.order_id)}</code></td><td>${esc(p.workspaces?.name || '-')}</td><td>${esc(p.subscription_plans?.name || '-')}</td>
        <td>${formatRupiah(p.amount)}</td><td>${esc(p.payment_method)}</td><td><span class="badge">${esc(p.status)}</span></td>
        <td>${p.status === 'PENDING' ? `<button type="button" class="btn-icon-edit" onclick="verifyAdminPayment(${p.id}, 'PAID')">Setujui</button>` : '-'}</td>
      </tr>`).join('');
      document.getElementById('sa-customers-tbody').innerHTML = (customers || []).map((c) => `<tr>
        <td><strong>${esc(c.name)}</strong></td><td>${esc(c.plan_name)}</td><td><span class="badge">${esc(c.sub_status)}</span></td>
        <td>${c.users_count}</td><td>-</td>
        <td><button type="button" class="btn-icon-danger" onclick="toggleWorkspaceStatus(${c.id})">${c.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button></td>
      </tr>`).join('');
      cachedSaasPlans = Array.isArray(plans) ? plans : [];
      document.getElementById('sa-plans-tbody').innerHTML = cachedSaasPlans.length === 0
        ? '<tr><td colspan="7" class="text-center text-muted">Belum ada paket harga terdaftar.</td></tr>'
        : cachedSaasPlans.map((p) => `<tr>
          <td><code>${esc(p.code)}</code></td>
          <td><strong>${esc(p.name)}</strong>${p.is_recommended ? ' <span class="badge badge-info">Recommended</span>' : ''}${p.is_active === false ? ' <span class="badge badge-out">Nonaktif</span>' : ''}</td>
          <td>${formatRupiah(p.price_monthly)}</td>
          <td>${formatRupiah(p.price_yearly)}</td>
          <td>${p.max_warehouses}</td>
          <td>${p.max_users}</td>
          <td>
            <button type="button" class="btn-icon-edit" onclick="editSaasAdminPlan(${p.id})">Edit</button>
            <button type="button" class="btn-icon-danger" onclick="deleteSaasAdminPlan(${p.id}, '${esc(p.name)}')">Hapus</button>
          </td>
        </tr>`).join('');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  global.verifyAdminPayment = async (id, decision) => {
    await api(`/api/admin/saas/payments/${id}/verify`, { method: 'POST', body: JSON.stringify({ decision }) });
    toast('Pembayaran diverifikasi.');
    await refreshSaasAdminView();
  };
  global.toggleWorkspaceStatus = async (wsId) => {
    await api(`/api/admin/saas/customers/${wsId}/toggle`, { method: 'PUT' });
    await refreshSaasAdminView();
  };
  function openSaasAdminPlanForm(planObj = null) {
    const form = document.getElementById('sa-plan-form');
    if (!form) return;
    form.reset();
    document.getElementById('sa-plan-edit-id').value = planObj ? String(planObj.id) : '';
    document.getElementById('sa-plan-form-title').textContent = planObj ? `Edit Paket Harga — ${planObj.name}` : 'Tambah Paket Harga Baru';
    const codeEl = document.getElementById('sa-plan-code');
    if (codeEl) {
      codeEl.value = planObj ? (planObj.code || '') : '';
      codeEl.disabled = Boolean(planObj);
    }
    document.getElementById('sa-plan-name').value = planObj ? (planObj.name || '') : '';
    document.getElementById('sa-plan-monthly').value = planObj ? Number(planObj.price_monthly || 0) : 0;
    document.getElementById('sa-plan-yearly').value = planObj ? Number(planObj.price_yearly || 0) : 0;
    document.getElementById('sa-plan-wh').value = planObj ? Number(planObj.max_warehouses || 1) : 1;
    document.getElementById('sa-plan-users').value = planObj ? Number(planObj.max_users || 5) : 5;
    document.getElementById('sa-plan-features').value = planObj && Array.isArray(planObj.features) ? planObj.features.join(', ') : '';
    document.getElementById('sa-plan-recommended').checked = Boolean(planObj?.is_recommended);
    document.getElementById('sa-plan-active').checked = planObj ? planObj.is_active !== false : true;
    form.classList.remove('hidden');
    form.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  global.editSaasAdminPlan = (id) => {
    const pObj = cachedSaasPlans.find((p) => Number(p.id) === Number(id));
    if (!pObj) return;
    openSaasAdminPlanForm(pObj);
  };
  global.deleteSaasAdminPlan = async (id, name) => {
    if (!confirm(`Hapus paket harga "${name}"?`)) return;
    try {
      await api(`/api/admin/saas/plans/${id}`, { method: 'DELETE' });
      toast(`Paket harga "${name}" dihapus.`);
      await refreshSaasAdminView();
      await loadPublicPlans();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  // ==================== CSV EXPORTS ====================
  function downloadCsvFile(filename, headers, rows) {
    const lines = [headers.join(','), ...rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))];
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  // ==================== BIND EVENTS ONCE ====================
  function bindEvents() {
    if (initialized) return;
    initialized = true;

    const curMonth = getCurrentMonthStr();
    if (document.getElementById('tx-date')) document.getElementById('tx-date').value = getTodayStr();
    if (document.getElementById('report-month')) document.getElementById('report-month').value = curMonth;
    if (document.getElementById('cust-date')) document.getElementById('cust-date').value = getTodayStr();
    if (document.getElementById('cust-month')) document.getElementById('cust-month').value = curMonth;
    populateYearSelect('filter-year-select', curMonth.slice(0, 4));
    populateReasonOptions('IN');
    populateCustomerCategoryOptions('IN');

    // Low stock popover toggle
    document.getElementById('btn-low-stock-notif')?.addEventListener('click', (e) => {
      e.stopPropagation();
      document.getElementById('low-stock-popover')?.classList.toggle('hidden');
    });
    document.addEventListener('click', (e) => {
      const pop = document.getElementById('low-stock-popover');
      const bell = document.getElementById('btn-low-stock-notif');
      if (pop && !pop.contains(e.target) && bell && !bell.contains(e.target)) pop.classList.add('hidden');
    });

    // Tx radios & form
    document.querySelectorAll('input[name="tx-type"]').forEach((r) => {
      r.addEventListener('change', (e) => {
        const val = e.target.value;
        document.getElementById('label-tx-in')?.classList.toggle('active', val === 'IN');
        document.getElementById('label-tx-dismantle')?.classList.toggle('active', val === 'DISMANTLE');
        document.getElementById('label-tx-out')?.classList.toggle('active', val === 'OUT');
        populateReasonOptions(val);
      });
    });
    document.getElementById('tx-item-search')?.addEventListener('input', () => renderTxItemOptions(true, true));
    document.getElementById('tx-item')?.addEventListener('change', updateSelectedTxStockHint);
    document.getElementById('tx-reason')?.addEventListener('change', updateSellPriceFieldVisibility);
    document.getElementById('btn-manage-tx-reasons')?.addEventListener('click', openTxReasonsModal);
    document.getElementById('btnCloseTxReasonsModal')?.addEventListener('click', () => document.getElementById('txReasonsModal')?.classList.add('hidden'));
    document.getElementById('btnCancelTxReasonsModal')?.addEventListener('click', () => document.getElementById('txReasonsModal')?.classList.add('hidden'));
    document.getElementById('btnAddTxReason')?.addEventListener('click', () => {
      const inp = document.getElementById('txReasonNewInput');
      const val = String(inp?.value || '').trim().slice(0, 60);
      if (!val) return toast('Masukkan nama alasan / kategori baru.', 'error');
      if (draftStockReasons.some((r) => r.trim().toLowerCase() === val.toLowerCase())) {
        return toast('Pilihan alasan tersebut sudah ada.', 'error');
      }
      draftStockReasons.push(val);
      if (inp) inp.value = '';
      renderTxReasonsList();
    });
    document.getElementById('txReasonNewInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        document.getElementById('btnAddTxReason')?.click();
      }
    });
    document.getElementById('btnResetTxReasons')?.addEventListener('click', () => {
      draftStockReasons = [...DEFAULT_STOCK_REASONS];
      renderTxReasonsList();
    });
    document.getElementById('btnSaveTxReasons')?.addEventListener('click', async () => {
      const cleaned = [];
      const seen = new Set();
      for (const item of draftStockReasons) {
        const v = String(item || '').trim().slice(0, 60);
        if (!v || seen.has(v.toLowerCase())) continue;
        seen.add(v.toLowerCase());
        cleaned.push(v);
      }
      if (cleaned.length === 0) return toast('Minimal harus ada 1 pilihan alasan.', 'error');
      try {
        const res = await api('/api/inventory/reasons', {
          method: 'PUT',
          body: JSON.stringify({ reasons: cleaned }),
        });
        stockReasons = Array.isArray(res?.reasons) && res.reasons.length ? res.reasons : cleaned;
        const mode = document.querySelector('input[name="tx-type"]:checked')?.value || 'IN';
        populateReasonOptions(mode);
        document.getElementById('txReasonsModal')?.classList.add('hidden');
        toast('Pilihan alasan mutasi berhasil disimpan.');
      } catch (err) {
        toast(err.message, 'error');
      }
    });
    document.getElementById('tx-quantity')?.addEventListener('input', updateSellTotalHint);
    document.getElementById('tx-sell-price')?.addEventListener('input', updateSellTotalHint);

    document.getElementById('tx-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const mode = document.querySelector('input[name="tx-type"]:checked')?.value || 'IN';
      const type = mode === 'OUT' ? 'OUT' : 'IN';
      const item_id = Number(document.getElementById('tx-item').value);
      const quantity = parseInt(document.getElementById('tx-quantity').value, 10);
      const reason = document.getElementById('tx-reason').value;
      const date = document.getElementById('tx-date').value;
      const notes = document.getElementById('tx-notes').value;
      const sell_price = parseFloat(document.getElementById('tx-sell-price')?.value || '0') || 0;
      const btn = document.getElementById('btn-tx-submit');
      if (btn) btn.disabled = true;
      try {
        await api('/api/transactions', {
          method: 'POST',
          body: JSON.stringify({ item_id, type, quantity, reason, date, notes, sell_price, total_sell_price: sell_price * quantity }),
        });
        toast('Transaksi stok berhasil dicatat!');
        document.getElementById('tx-quantity').value = '1';
        document.getElementById('tx-notes').value = '';
        await refreshDailyView();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    // Daily filters (sync month & year dropdowns <-> filter-date)
    const syncDailyFilterDropdowns = () => {
      const fd = document.getElementById('filter-date');
      const fm = document.getElementById('filter-month-select')?.value || '';
      const fy = document.getElementById('filter-year-select')?.value || curMonth.slice(0, 4);
      if (fd) fd.value = fm ? `${fy}-${fm}` : '';
      refreshDailyView();
    };
    document.getElementById('filter-month-select')?.addEventListener('change', syncDailyFilterDropdowns);
    document.getElementById('filter-year-select')?.addEventListener('change', () => {
      if (document.getElementById('filter-month-select')?.value) syncDailyFilterDropdowns();
    });
    document.getElementById('filter-date')?.addEventListener('change', refreshDailyView);
    document.getElementById('filter-type')?.addEventListener('change', refreshDailyView);
    document.getElementById('filter-tx-search')?.addEventListener('input', () => { tablePagination.tx.page = 1; renderDailyTransactionsTable(); });
    document.getElementById('btn-daily-all-dates')?.addEventListener('click', () => {
      const fd = document.getElementById('filter-date');
      const fm = document.getElementById('filter-month-select');
      if (fd) fd.value = '';
      if (fm) fm.value = '';
      refreshDailyView();
    });
    document.getElementById('select-all-tx')?.addEventListener('change', (e) => {
      document.querySelectorAll('.tx-select-cb').forEach((cb) => { cb.checked = e.target.checked; });
      global.updateBulkDeleteTxUI();
    });
    document.getElementById('btn-bulk-delete-tx')?.addEventListener('click', async () => {
      if (!canDeleteStock()) return toast('Akses ditolak: Izin inventory.delete diperlukan.', 'error');
      const ids = Array.from(document.querySelectorAll('.tx-select-cb:checked')).map((cb) => Number(cb.value));
      if (!ids.length || !confirm(`Hapus ${ids.length} transaksi terpilih?`)) return;
      const res = await api('/api/transactions/bulk-delete', { method: 'POST', body: JSON.stringify({ ids }) });
      toast(res?.pending_approval ? res.message : 'Transaksi terpilih berhasil dihapus.');
      await refreshDailyView();
    });
    document.getElementById('btn-export-daily-excel')?.addEventListener('click', () => {
      if (!OMS.auth.hasPermission('inventory.export')) return toast('Akses ditolak: Izin inventory.export diperlukan.', 'error');
      const rows = getFilteredDailyTransactions();
      downloadCsvFile(`Riwayat_Transaksi_Harian_${getTodayStr()}.csv`, ['Tanggal', 'SKU', 'Barang', 'Tipe', 'Jumlah', 'Satuan', 'Alasan', 'Catatan', 'Petugas'],
        rows.map((t) => [t.date, t.sku, t.item_name, t.type, t.quantity, t.unit, t.reason, t.notes, t.user_name]));
    });

    // Daily & Monthly category dropdown toggle (positioned fixed under trigger button)
    const positionDropdownMenu = (btn, menu) => {
      if (!btn || !menu) return;
      const rect = btn.getBoundingClientRect();
      const menuW = Math.max(245, rect.width);
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - menuW - 12));
      menu.style.top = `${Math.round(rect.bottom + 6)}px`;
      menu.style.left = `${Math.round(left)}px`;
    };
    const wireCatPanel = (btnId, menuId, allId, noneId, cbClass, lblId, bodyId, togId, searchId, onRender) => {
      const btnEl = document.getElementById(btnId);
      const menuEl = document.getElementById(menuId);
      btnEl?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!menuEl) return;
        const willShow = menuEl.classList.contains('hidden');
        document.querySelectorAll('.cat-dropdown-menu').forEach((m) => { if (m !== menuEl) m.classList.add('hidden'); });
        if (willShow) positionDropdownMenu(btnEl, menuEl);
        menuEl.classList.toggle('hidden');
      });
      document.addEventListener('click', (e) => {
        if (menuEl && !menuEl.contains(e.target) && btnEl && !btnEl.contains(e.target)) {
          menuEl.classList.add('hidden');
        }
      });
      document.getElementById(allId)?.addEventListener('click', () => {
        document.querySelectorAll(`.${cbClass}`).forEach((cb) => { cb.checked = true; });
        updateCategoryDropdownLabel(cbClass, lblId);
        document.getElementById(bodyId)?.classList.remove('hidden');
        onRender();
      });
      document.getElementById(noneId)?.addEventListener('click', () => {
        document.querySelectorAll(`.${cbClass}`).forEach((cb) => { cb.checked = false; });
        updateCategoryDropdownLabel(cbClass, lblId);
        onRender();
      });
      document.getElementById(togId)?.addEventListener('click', () => {
        const b = document.getElementById(bodyId);
        if (!b) return;
        b.classList.toggle('hidden');
        if (!b.classList.contains('hidden')) onRender();
      });
      document.getElementById(searchId)?.addEventListener('input', () => {
        document.getElementById(bodyId)?.classList.remove('hidden');
        onRender();
      });
    };
    wireCatPanel('btn-daily-cat-dropdown', 'daily-category-dropdown-menu', 'btn-daily-cat-check-all', 'btn-daily-cat-uncheck-all', 'daily-cat-cb', 'daily-cat-dropdown-label', 'daily-category-stock-body', 'btn-toggle-daily-cat', 'daily-category-search', renderDailyCategoryStockView);
    wireCatPanel('btn-monthly-cat-dropdown', 'monthly-category-dropdown-menu', 'btn-monthly-cat-check-all', 'btn-monthly-cat-uncheck-all', 'monthly-cat-cb', 'monthly-cat-dropdown-label', 'monthly-category-stock-body', 'btn-toggle-monthly-cat', 'monthly-category-search', renderMonthlyCategoryStockView);
    document.getElementById('daily-stats-category-filter')?.addEventListener('change', renderDailyStatsCards);

    // Monthly controls
    document.getElementById('report-month')?.addEventListener('change', refreshMonthlyView);
    const syncMonthlySel = () => {
      const m = document.getElementById('report-month-select')?.value;
      const y = document.getElementById('report-year-select')?.value;
      if (m && y) document.getElementById('report-month').value = `${y}-${m}`;
      refreshMonthlyView();
    };
    document.getElementById('report-month-select')?.addEventListener('change', syncMonthlySel);
    document.getElementById('report-year-select')?.addEventListener('change', syncMonthlySel);
    document.getElementById('search-monthly-item')?.addEventListener('input', () => { tablePagination.monthlyItems.page = 1; renderMonthlyItemsTable(); });
    document.getElementById('monthly-items-page-size')?.addEventListener('change', (e) => { tablePagination.monthlyItems.pageSize = e.target.value; renderMonthlyItemsTable(); });
    document.getElementById('btn-export-csv')?.addEventListener('click', () => {
      if (!OMS.auth.hasPermission('inventory.export')) return toast('Akses ditolak: Izin inventory.export diperlukan.', 'error');
      if (!currentMonthlyReport) return;
      downloadCsvFile(`Resume_Bulanan_${currentMonthlyReport.month}.csv`, ['SKU', 'Nama', 'Kategori', 'Awal', 'Masuk', 'Keluar', 'Net', 'Akhir'],
        (currentMonthlyReport.items || []).map((r) => [r.sku, r.name, r.category, r.opening_stock, r.total_in, r.total_out, r.net_change, r.closing_stock]));
    });
    document.getElementById('btn-print-report')?.addEventListener('click', () => window.print());

    // Master items modal & table
    document.getElementById('search-item')?.addEventListener('input', () => { tablePagination.items.page = 1; renderItemsTable(); });
    document.getElementById('items-category-filter')?.addEventListener('change', () => { tablePagination.items.page = 1; renderItemsTable(); });
    document.getElementById('items-page-size')?.addEventListener('change', (e) => { tablePagination.items.pageSize = e.target.value; renderItemsTable(); });
    document.getElementById('btn-open-item-modal')?.addEventListener('click', () => global.openItemModal());
    document.getElementById('btn-close-item-modal')?.addEventListener('click', () => document.getElementById('item-modal')?.classList.add('hidden'));
    document.getElementById('btn-cancel-item')?.addEventListener('click', () => document.getElementById('item-modal')?.classList.add('hidden'));
    document.getElementById('select-all-items')?.addEventListener('change', (e) => {
      document.querySelectorAll('.item-select-cb').forEach((cb) => { cb.checked = e.target.checked; });
      global.updateBulkDeleteItemsUI();
    });
    document.getElementById('btn-bulk-delete-items')?.addEventListener('click', async () => {
      if (!canDeleteStock()) return toast('Akses ditolak: Izin inventory.delete diperlukan.', 'error');
      const ids = Array.from(document.querySelectorAll('.item-select-cb:checked')).map((cb) => Number(cb.value));
      if (!ids.length || !confirm(`Hapus ${ids.length} barang terpilih?`)) return;
      const res = await api('/api/items/bulk-delete', { method: 'POST', body: JSON.stringify({ ids }) });
      toast(res?.pending_approval ? res.message : 'Barang terpilih dihapus.');
      await refreshItemsView();
    });
    document.getElementById('item-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('item-id').value;
      const payload = {
        sku: document.getElementById('item-sku').value,
        name: document.getElementById('item-name').value,
        category: document.getElementById('item-category').value,
        unit: document.getElementById('item-unit').value,
        min_stock: Number(document.getElementById('item-min-stock').value || 0),
        price: Number(document.getElementById('item-price').value || 0),
        initial_stock: Number(document.getElementById('item-initial-stock').value || 0),
      };
      try {
        const saved = id
          ? await api(`/api/items/${id}`, { method: 'PUT', body: JSON.stringify(payload) })
          : await api('/api/items', { method: 'POST', body: JSON.stringify(payload) });
        const nMode = document.getElementById('item-notif-mode')?.value;
        if (saved?.id && nMode) await api(`/api/items/${saved.id}/notif-mode`, { method: 'PUT', body: JSON.stringify({ notif_mode: nMode }) });
        document.getElementById('item-modal')?.classList.add('hidden');
        toast('Data barang berhasil disimpan!');
        await refreshItemsView();
        await refreshDailyView();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // Customers GMDP/GENAP & Dynamic Sidebar Folders
    document.getElementById('btn-switch-folder-gmdp')?.addEventListener('click', () => OMS.router.navigate('gmdp', { folderCode: 'GMDP', folderLabel: getFolderMeta('GMDP').label }));
    document.getElementById('btn-switch-folder-genap')?.addEventListener('click', () => OMS.router.navigate('genap', { folderCode: 'GENAP', folderLabel: getFolderMeta('GENAP').label }));
    document.getElementById('folder-custom-switch-list')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-switch-custom-folder]');
      if (!btn) return;
      const code = btn.getAttribute('data-switch-custom-folder');
      OMS.router.navigate('customers', { folderCode: code, folderLabel: getFolderMeta(code).label });
    });

    document.getElementById('sidebar-customer-folders-list')?.addEventListener('click', async (e) => {
      const renameBtn = e.target.closest('[data-rename-folder]');
      if (renameBtn) {
        e.stopPropagation();
        const code = renameBtn.getAttribute('data-rename-folder');
        const curMeta = getFolderMeta(code);
        const nextLabel = prompt('Ganti nama sidebar pelanggan:', curMeta.label);
        if (!nextLabel || !nextLabel.trim() || nextLabel.trim() === curMeta.label) return;
        try {
          const res = await api('/api/customer-folders', {
            method: 'POST',
            body: JSON.stringify({ action: 'rename', code, label: nextLabel.trim() }),
          });
          if (Array.isArray(res?.folders)) saveCustomerFoldersLocal(res.folders);
          renderCustomerFoldersSidebar();
          const curView = OMS.router.getCurrentView();
          if (['gmdp', 'genap', 'customers'].includes(curView)) {
            await refreshCustomersView();
            const titleEl = document.getElementById('page-title');
            const curEl = document.getElementById('breadcrumb-current');
            if (activeCustomerFolder === code) {
              if (titleEl) titleEl.textContent = nextLabel.trim();
              if (curEl) curEl.textContent = nextLabel.trim();
            }
          }
          toast('Nama sidebar pelanggan berhasil diperbarui.');
        } catch (err) {
          toast(err.message, 'error');
        }
        return;
      }

      const navBtn = e.target.closest('.nav-sub-item[data-folder-code]');
      if (navBtn) {
        const code = navBtn.getAttribute('data-folder-code');
        const targetView = navBtn.getAttribute('data-view') || 'customers';
        OMS.router.navigate(targetView, { folderCode: code, folderLabel: getFolderMeta(code).label });
      }
    });

    document.getElementById('btn-add-customer-folder')?.addEventListener('click', async () => {
      const label = prompt('Masukkan nama menu pelanggan baru (contoh: Pelanggan VIP):');
      if (!label || !label.trim()) return;
      try {
        const res = await api('/api/customer-folders', {
          method: 'POST',
          body: JSON.stringify({ action: 'add', label: label.trim() }),
        });
        if (Array.isArray(res?.folders)) saveCustomerFoldersLocal(res.folders);
        const addedCode = res?.folder?.code;
        renderCustomerFoldersSidebar();
        toast(`Menu "${label.trim()}" ditambahkan ke Trafik Bisnis Pelanggan.`);
        if (addedCode) {
          OMS.router.navigate('customers', { folderCode: addedCode, folderLabel: label.trim() });
        }
      } catch (err) {
        toast(err.message, 'error');
      }
    });
    document.querySelectorAll('input[name="cust-type"]').forEach((r) => {
      r.addEventListener('change', (e) => {
        document.getElementById('label-cust-in')?.classList.toggle('active', e.target.value === 'IN');
        document.getElementById('label-cust-out')?.classList.toggle('active', e.target.value === 'OUT');
        populateCustomerCategoryOptions(e.target.value);
      });
    });
    document.getElementById('cust-month')?.addEventListener('change', refreshCustomersView);
    document.getElementById('cust-year-select')?.addEventListener('change', (e) => {
      const mm = (document.getElementById('cust-month')?.value || curMonth).slice(5, 7);
      document.getElementById('cust-month').value = `${e.target.value}-${mm}`;
      refreshCustomersView();
    });
    document.getElementById('cust-filter-date')?.addEventListener('change', refreshCustomersView);
    document.getElementById('cust-filter-type')?.addEventListener('change', refreshCustomersView);
    document.getElementById('btn-cust-all-dates')?.addEventListener('click', () => {
      document.getElementById('cust-filter-date').value = '';
      document.getElementById('cust-filter-type').value = 'ALL';
      refreshCustomersView();
    });
    document.getElementById('btn-set-base-customers')?.addEventListener('click', async () => {
      const cur = document.getElementById('base-folder-label')?.textContent || '0';
      const next = prompt(`Pelanggan Awal ${activeCustomerFolder}:`, cur);
      if (next === null) return;
      await api(`/api/folder/${activeCustomerFolder}/base`, { method: 'PUT', body: JSON.stringify({ base_customers: Number(next) }) });
      toast('Pelanggan awal diperbarui.');
      await refreshCustomersView();
    });
    document.getElementById('cust-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      await api(`/api/folder/${activeCustomerFolder}/logs`, {
        method: 'POST',
        body: JSON.stringify({
          type: document.querySelector('input[name="cust-type"]:checked')?.value || 'IN',
          date: document.getElementById('cust-date').value,
          count: Number(document.getElementById('cust-count').value || 1),
          category: document.getElementById('cust-category').value,
          customer_info: document.getElementById('cust-info').value,
        }),
      });
      toast(`Log pelanggan ${activeCustomerFolder} disimpan!`);
      document.getElementById('cust-info').value = '';
      await refreshCustomersView();
    });
    document.getElementById('btn-open-month-modal')?.addEventListener('click', () => document.getElementById('manual-month-modal')?.classList.remove('hidden'));
    document.getElementById('btn-close-month-modal')?.addEventListener('click', () => document.getElementById('manual-month-modal')?.classList.add('hidden'));
    document.getElementById('btn-cancel-month-modal')?.addEventListener('click', () => document.getElementById('manual-month-modal')?.classList.add('hidden'));
    document.getElementById('manual-month-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const mKey = `${document.getElementById('mm-year').value}-${String(document.getElementById('mm-month').value).padStart(2, '0')}`;
      await api(`/api/folder/${activeCustomerFolder}/monthly-manual`, {
        method: 'POST',
        body: JSON.stringify({
          month: mKey,
          manual_opening: document.getElementById('mm-opening').value,
          manual_in: document.getElementById('mm-in').value,
          manual_out: document.getElementById('mm-out').value,
          notes: document.getElementById('mm-notes').value,
        }),
      });
      document.getElementById('manual-month-modal')?.classList.add('hidden');
      toast('Bulan manual disimpan.');
      await refreshCustomersView();
    });
    document.getElementById('btn-open-year-modal')?.addEventListener('click', () => document.getElementById('manual-year-modal')?.classList.remove('hidden'));
    document.getElementById('btn-close-year-modal')?.addEventListener('click', () => document.getElementById('manual-year-modal')?.classList.add('hidden'));
    document.getElementById('btn-cancel-year-modal')?.addEventListener('click', () => document.getElementById('manual-year-modal')?.classList.add('hidden'));
    document.getElementById('manual-year-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      await api(`/api/folder/${activeCustomerFolder}/yearly-manual`, {
        method: 'POST',
        body: JSON.stringify({
          year: document.getElementById('my-year').value,
          manual_opening: document.getElementById('my-opening').value,
          manual_in: document.getElementById('my-in').value,
          manual_out: document.getElementById('my-out').value,
          notes: document.getElementById('my-notes').value,
        }),
      });
      document.getElementById('manual-year-modal')?.classList.add('hidden');
      toast('Tahun manual disimpan.');
      await refreshCustomersView();
    });
    document.getElementById('btn-export-cust-csv')?.addEventListener('click', () => {
      if (!OMS.auth.hasPermission('customers_folder.export')) return toast('Akses ditolak: Izin customers_folder.export diperlukan.', 'error');
      if (!currentCustomerSummary) return;
      downloadCsvFile(`Pelanggan_${activeCustomerFolder}_${currentCustomerSummary.year}.csv`, ['Bulan', 'Awal', 'Masuk', 'Keluar', 'Net', 'Akhir'],
        (currentCustomerSummary.monthly_traffic || []).map((m) => [m.month, m.opening_customers, m.customers_in, m.customers_out, m.net_growth, m.closing_customers]));
    });
    document.getElementById('btn-export-cust-yearly-csv')?.addEventListener('click', () => {
      if (!OMS.auth.hasPermission('customers_folder.export')) return toast('Akses ditolak: Izin customers_folder.export diperlukan.', 'error');
      if (!currentCustomerSummary) return;
      downloadCsvFile(`Pelanggan_Tahunan_${activeCustomerFolder}.csv`, ['Tahun', 'Awal', 'Masuk', 'Keluar', 'Net', 'Akhir'],
        (currentCustomerSummary.yearly_traffic || []).map((y) => [y.year, y.opening_customers, y.customers_in, y.customers_out, y.net_growth, y.closing_customers]));
    });
    document.getElementById('btn-print-cust')?.addEventListener('click', () => window.print());

    // Activity logs filters
    document.getElementById('log-search')?.addEventListener('input', renderLogsTable);
    document.getElementById('filter-log-module')?.addEventListener('change', refreshLogsView);
    document.getElementById('log-filter-action')?.addEventListener('change', refreshLogsView);
    document.getElementById('log-filter-date')?.addEventListener('change', refreshLogsView);
    document.getElementById('btn-refresh-logs')?.addEventListener('click', refreshLogsView);
    document.getElementById('btn-export-logs-csv')?.addEventListener('click', () => {
      if (!OMS.auth.hasPermission('logs.view')) return toast('Akses ditolak: Izin logs.view diperlukan.', 'error');
      downloadCsvFile(`Log_Aktivitas_${getTodayStr()}.csv`, ['Waktu', 'Modul', 'User', 'Aksi', 'Target', 'Detail'],
        cachedActivityLogs.map((l) => [l.created_at, l.module, l.username, l.action_type, l.target, l.detail]));
    });

    // Helper ekspor terpadu untuk lampiran email (Backup & Import sudah disatukan di settings.js)
    const exportInvJson = async (prefix) => {
      const data = await api('/api/backup/full-export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${prefix}_${getTodayStr()}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      toast('Backup database terpadu berhasil diunduh.');
    };

    // Email backup list & SMTP/Gmail/Mailto & Scheduler
    document.getElementById('backup-email-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const label = document.getElementById('backup-email-label').value.trim();
      const email = document.getElementById('backup-email-address').value.trim();
      const s = getBackupEmailSettings();
      s.emails = s.emails || [];
      s.emails.push({ id: Date.now(), label, email, selected: true });
      saveBackupEmailSettings(s);
      e.target.reset();
      renderBackupEmailsList();
    });
    document.getElementById('check-all-backup-emails')?.addEventListener('change', (e) => {
      const s = getBackupEmailSettings();
      s.emails = (s.emails || []).map((x) => ({ ...x, selected: e.target.checked }));
      saveBackupEmailSettings(s);
      renderBackupEmailsList();
    });
    document.getElementById('btn-send-backup-smtp')?.addEventListener('click', async () => {
      const btn = document.getElementById('btn-send-backup-smtp');
      const emails = (getBackupEmailSettings().emails || []).filter((e) => e.selected).map((e) => e.email);
      if (!emails.length) return toast('Centang minimal 1 email penerima.', 'error');
      const smtp_sender = document.getElementById('smtp-sender-email')?.value.trim() || '';
      const smtp_password = document.getElementById('smtp-app-password')?.value.trim() || '';
      const origTxt = btn?.textContent || '';
      if (btn) { btn.disabled = true; btn.textContent = '⏳ Mengirim...'; }
      try {
        const res = await api('/api/backup/send-email', {
          method: 'POST',
          body: JSON.stringify({ recipients: emails, smtp_sender, smtp_password }),
        });
        toast(`Backup berhasil dikirim ke ${res.sent_to} email!`);
      } catch (err) {
        toast(err.message || 'Gagal mengirim email backup.', 'error');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = origTxt; }
      }
    });
    document.getElementById('btn-send-backup-gmail')?.addEventListener('click', async () => {
      const emails = (getBackupEmailSettings().emails || []).filter((e) => e.selected).map((e) => e.email);
      if (!emails.length) return toast('Centang minimal 1 email penerima.', 'error');
      await exportInvJson('Backup_Email_Attachment');
      window.open(`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(emails.join(','))}&su=${encodeURIComponent('[BACKUP OMS]')}`, '_blank');
    });
    document.getElementById('btn-send-backup-mailto')?.addEventListener('click', async () => {
      const emails = (getBackupEmailSettings().emails || []).filter((e) => e.selected).map((e) => e.email);
      if (!emails.length) return toast('Centang minimal 1 email penerima.', 'error');
      await exportInvJson('Backup_Email_Attachment');
      window.location.href = `mailto:${emails.join(',')}?subject=${encodeURIComponent('[BACKUP OMS]')}`;
    });
    document.getElementById('backup-schedule-frequency')?.addEventListener('change', (e) => {
      document.getElementById('backup-schedule-day-group')?.classList.toggle('hidden', e.target.value !== 'weekly');
    });
    const saveSched = () => {
      const recipients = (getBackupEmailSettings().emails || []).filter((e) => e.selected).map((e) => e.email);
      return api('/api/backup/schedule', {
        method: 'PUT',
        body: JSON.stringify({
          enabled: Boolean(document.getElementById('backup-schedule-enabled')?.checked),
          frequency: document.getElementById('backup-schedule-frequency')?.value || 'daily',
          day_of_week: Number(document.getElementById('backup-schedule-day')?.value || 1),
          time_wib: document.getElementById('backup-schedule-time')?.value || '23:00',
          smtp_sender: document.getElementById('smtp-sender-email')?.value || '',
          smtp_password: document.getElementById('smtp-app-password')?.value || '',
          recipients,
        }),
      });
    };
    document.getElementById('btn-save-backup-schedule')?.addEventListener('click', async () => {
      try {
        await saveSched();
        toast('Jadwal backup otomatis disimpan!');
        await loadAndRenderBackupSchedule();
      } catch (err) {
        toast(err.message || 'Gagal menyimpan jadwal backup.', 'error');
      }
    });
    document.getElementById('btn-test-backup-schedule')?.addEventListener('click', async () => {
      const btn = document.getElementById('btn-test-backup-schedule');
      const emails = (getBackupEmailSettings().emails || []).filter((e) => e.selected).map((e) => e.email);
      if (!emails.length) return toast('Centang minimal 1 email penerima di atas terlebih dahulu.', 'error');
      const origTxt = btn?.textContent || '';
      if (btn) { btn.disabled = true; btn.textContent = '⏳ Menguji Kirim...'; }
      try {
        await saveSched();
        const r = await api('/api/backup/run-scheduled', { method: 'POST', body: JSON.stringify({ force: true }) });
        toast(`Uji kirim backup sukses ke ${r.sent_to} email (${r.provider || 'smtp'})!`);
        await loadAndRenderBackupSchedule();
      } catch (err) {
        toast(err.message || 'Uji kirim backup gagal.', 'error');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = origTxt; }
      }
    });

    // WA Notifications
    document.getElementById('wa-notif-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      await api('/api/notifications/whatsapp', {
        method: 'POST',
        body: JSON.stringify({
          enabled: Boolean(document.getElementById('wa-notif-enabled')?.checked),
          notify_on_zero_only: (document.getElementById('wa-notif-scope')?.value || 'zero') === 'zero',
          wa_provider: document.getElementById('wa-notif-provider')?.value || 'fonnte',
          wa_numbers: document.getElementById('wa-notif-numbers')?.value || '',
          wa_api_token: document.getElementById('wa-notif-token')?.value || '',
        }),
      });
      toast('Pengaturan WhatsApp disimpan.');
      await loadAndRenderWaSettings();
    });
    document.getElementById('btn-test-wa-notif')?.addEventListener('click', async () => {
      const r = await api('/api/notifications/whatsapp/test', {
        method: 'POST',
        body: JSON.stringify({
          wa_provider: document.getElementById('wa-notif-provider')?.value || 'fonnte',
          wa_numbers: document.getElementById('wa-notif-numbers')?.value || '',
          wa_api_token: document.getElementById('wa-notif-token')?.value || '',
        }),
      });
      toast(`Pesan uji WA terkirim ke ${r.sent_to} nomor!`);
    });
    document.getElementById('btn-manual-wa-notif')?.addEventListener('click', () => {
      const low = cachedItems.filter((i) => shouldNotifyItem(i));
      const msg = encodeURIComponent(`*LAPORAN STOK MINIMUM*\n${low.map((i) => `- [${i.sku}] ${i.name}: ${i.current_stock}/${i.min_stock} ${i.unit}`).join('\n') || 'Semua stok aman'}`);
      window.open(`https://api.whatsapp.com/send?text=${msg}`, '_blank');
    });
    const callWaAction = (action) => api(`/api/notifications/whatsapp/${action}`, {
      method: 'POST',
      body: JSON.stringify({
        wa_provider: document.getElementById('wa-notif-provider')?.value || 'fonnte',
        wa_api_token: document.getElementById('wa-notif-token')?.value || '',
      }),
    });
    document.getElementById('btn-wa-show-qr')?.addEventListener('click', async () => {
      const r = await callWaAction('qr');
      if (r.qr_src) {
        document.getElementById('wa-qr-image').src = r.qr_src;
        document.getElementById('wa-qr-box')?.classList.remove('hidden');
      } else if (r.connected) toast(`WhatsApp sudah terhubung (${r.device})`);
    });
    document.getElementById('btn-wa-close-qr')?.addEventListener('click', () => {
      if (waQrPollTimer) clearInterval(waQrPollTimer);
      document.getElementById('wa-qr-box')?.classList.add('hidden');
    });
    document.getElementById('btn-wa-check-status')?.addEventListener('click', async () => {
      const r = await callWaAction('status');
      toast(r.connected ? `WA Terhubung (${r.device || 'OK'})` : 'WA belum terhubung.', r.connected ? 'success' : 'error');
    });

    // SaaS Register, Billing Toggle & Checkout
    document.querySelectorAll('.billing-toggle-btn[data-cycle]').forEach((b) => {
      b.addEventListener('click', () => {
        publicBillingCycle = b.getAttribute('data-cycle') || 'monthly';
        document.querySelectorAll('.billing-toggle-btn[data-cycle]').forEach((x) => x.classList.toggle('active', x === b));
        renderPricingCards('public-plans-grid', publicBillingCycle, true);
      });
    });
    document.querySelectorAll('.billing-toggle-btn[data-sub-cycle]').forEach((b) => {
      b.addEventListener('click', () => {
        customerBillingCycle = b.getAttribute('data-sub-cycle') || 'monthly';
        document.querySelectorAll('.billing-toggle-btn[data-sub-cycle]').forEach((x) => x.classList.toggle('active', x === b));
        renderPricingCards('sub-plans-grid', customerBillingCycle, false);
      });
    });
    document.getElementById('register-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            company_name: document.getElementById('reg-company').value,
            full_name: document.getElementById('reg-fullname').value,
            email: document.getElementById('reg-email').value,
            username: document.getElementById('reg-username').value,
            password: document.getElementById('reg-password').value,
          }),
        });
        OMS.auth.setSession({ token: res.token, user: res.user, workspace: res.workspace, subscription: res.subscription });
        toast(res.message || 'Workspace SaaS berhasil dibuat!');
        await global.enterUnifiedApp();
      } catch (err) {
        const errBox = document.getElementById('register-error');
        if (errBox) { errBox.textContent = err.message; errBox.classList.remove('hidden'); }
      }
    });
    document.getElementById('checkout-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!selectedCheckoutPlanCode) return;
      const res = await api('/api/saas/checkout', {
        method: 'POST',
        body: JSON.stringify({
          plan_code: selectedCheckoutPlanCode,
          billing_cycle: customerBillingCycle,
          payment_method: document.getElementById('co-method').value,
          proof_note: document.getElementById('co-note').value,
        }),
      });
      document.getElementById('checkout-form')?.classList.add('hidden');
      toast(res.instructions || 'Order dibuat.');
      await refreshSubscriptionView();
    });
    document.getElementById('btn-cancel-checkout')?.addEventListener('click', () => document.getElementById('checkout-form')?.classList.add('hidden'));
    document.getElementById('btn-save-sub-login-visibility')?.addEventListener('click', async () => {
      const val = document.getElementById('sub-login-visibility-select')?.value || 'show';
      const showOnLogin = val !== 'hide';
      try {
        await api('/api/saas/public-display', {
          method: 'PUT',
          body: JSON.stringify({ show_on_login: showOnLogin }),
        });
        OMS.applyPublicPlansVisibility?.(showOnLogin);
        toast(showOnLogin ? 'Paket Langganan akan ditampilkan di awal login.' : 'Paket Langganan disembunyikan dari awal login.');
      } catch (err) {
        toast(err.message, 'error');
      }
    });
    document.getElementById('btn-trial-upgrade')?.addEventListener('click', () => OMS.router.navigate('subscription'));
    document.getElementById('btn-refresh-saas-admin')?.addEventListener('click', refreshSaasAdminView);
    document.getElementById('btn-sa-add-plan')?.addEventListener('click', () => openSaasAdminPlanForm(null));
    document.getElementById('btn-sa-cancel-plan')?.addEventListener('click', () => {
      document.getElementById('sa-plan-form')?.classList.add('hidden');
      document.getElementById('sa-plan-edit-id').value = '';
    });
    document.getElementById('sa-plan-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const editId = document.getElementById('sa-plan-edit-id')?.value.trim();
      const features = (document.getElementById('sa-plan-features')?.value || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const payload = {
        code: document.getElementById('sa-plan-code')?.value.trim().toLowerCase(),
        name: document.getElementById('sa-plan-name')?.value.trim(),
        price_monthly: Number(document.getElementById('sa-plan-monthly')?.value || 0),
        price_yearly: Number(document.getElementById('sa-plan-yearly')?.value || 0),
        max_warehouses: Number(document.getElementById('sa-plan-wh')?.value || 1),
        max_users: Number(document.getElementById('sa-plan-users')?.value || 5),
        features,
        is_recommended: Boolean(document.getElementById('sa-plan-recommended')?.checked),
        is_active: Boolean(document.getElementById('sa-plan-active')?.checked),
      };
      try {
        if (editId) {
          await api(`/api/admin/saas/plans/${editId}`, { method: 'PUT', body: JSON.stringify(payload) });
          toast(`Paket harga "${payload.name}" diperbarui!`);
        } else {
          await api('/api/admin/saas/plans', { method: 'POST', body: JSON.stringify(payload) });
          toast(`Paket harga "${payload.name}" ditambahkan!`);
        }
        document.getElementById('sa-plan-form')?.classList.add('hidden');
        document.getElementById('sa-plan-edit-id').value = '';
        await refreshSaasAdminView();
        await loadPublicPlans();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
    document.getElementById('btn-toggle-sub-add-plan')?.addEventListener('click', () => document.getElementById('sub-add-plan-form')?.classList.toggle('hidden'));
    document.getElementById('ms-plan-code')?.addEventListener('change', (e) => {
      const pObj = cachedSaasPlans.find((p) => p.code === e.target.value);
      if (pObj) {
        document.getElementById('ms-price-monthly').value = pObj.price_monthly || 0;
        document.getElementById('ms-price-yearly').value = pObj.price_yearly || 0;
      }
    });
    document.getElementById('manual-sub-edit-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const wsId = getUser()?.workspace_id || 1;
      const code = document.getElementById('ms-plan-code').value;
      const planObj = cachedSaasPlans.find((p) => p.code === code);
      if (planObj) {
        await api(`/api/admin/saas/plans/${planObj.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            name: planObj.name,
            price_monthly: Number(document.getElementById('ms-price-monthly').value || planObj.price_monthly),
            price_yearly: Number(document.getElementById('ms-price-yearly').value || planObj.price_yearly),
            max_warehouses: planObj.max_warehouses,
            max_users: planObj.max_users,
            is_recommended: planObj.is_recommended,
            is_active: planObj.is_active !== false,
          }),
        });
      }
      await api(`/api/admin/saas/subscriptions/${wsId}`, {
        method: 'PUT',
        body: JSON.stringify({
          plan_code: code,
          billing_cycle: document.getElementById('ms-billing-cycle').value,
          status: document.getElementById('ms-status').value,
          current_period_start: document.getElementById('ms-start-date').value,
          current_period_end: document.getElementById('ms-end-date').value,
          notes: document.getElementById('ms-notes').value || 'Update manual admin',
        }),
      });
      toast('Langganan & harga paket diperbarui!');
      await refreshSubscriptionView();
    });
    document.getElementById('sub-add-plan-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      await api('/api/admin/saas/plans', {
        method: 'POST',
        body: JSON.stringify({
          code: document.getElementById('sub-new-plan-code').value,
          name: document.getElementById('sub-new-plan-name').value,
          price_monthly: Number(document.getElementById('sub-new-plan-monthly').value),
          price_yearly: Number(document.getElementById('sub-new-plan-yearly').value),
          max_warehouses: Number(document.getElementById('sub-new-plan-wh').value),
          max_users: Number(document.getElementById('sub-new-plan-users').value),
        }),
      });
      e.target.reset();
      toast('Paket baru ditambahkan.');
      await refreshSubscriptionView();
    });
    document.getElementById('btn-delete-selected-plan')?.addEventListener('click', async () => {
      const pObj = cachedSaasPlans.find((p) => p.code === document.getElementById('ms-plan-code')?.value);
      if (!pObj || !confirm(`Hapus paket "${pObj.name}"?`)) return;
      await api(`/api/admin/saas/plans/${pObj.id}`, { method: 'DELETE' });
      toast('Paket dihapus.');
      await refreshSubscriptionView();
    });
    document.getElementById('btn-delete-current-sub')?.addEventListener('click', async () => {
      const wsId = getUser()?.workspace_id || 1;
      if (!confirm('Hapus data langganan workspace ini?')) return;
      await api(`/api/admin/saas/subscriptions/${wsId}`, { method: 'DELETE' });
      toast('Langganan dihapus.');
      await refreshSubscriptionView();
    });
  }

  global.InventoryModule = {
    getFolderLabel(code) {
      return getFolderMeta(code).label;
    },
    async init() {
      bindEvents();
      await loadPublicPlans();
    },
    async onUserSessionReady(_user, opts = {}) {
      bindEvents();
      pendingLoginStockAlert = Boolean(opts?.isFreshLogin);
      await loadCustomerFolders();
      if (canSeeApprovalAlerts(_user) && OMS.users?.refreshDeleteRequests) {
        try {
          await OMS.users.refreshDeleteRequests();
        } catch { /* ignore */ }
      }
      if (canAccessStock()) {
        try {
          cachedItems = await api('/api/items');
          updateLowStockNotifications(cachedItems);
          await loadStockReasons();
        } catch { /* ignore */ }
      } else if (canSeeApprovalAlerts(_user)) {
        updateLowStockNotifications([]);
      }
      if (OMS.auth.hasPermission('backup.manage') && !backupScheduleTimer) {
        backupScheduleTimer = setInterval(() => {
          api('/api/backup/run-scheduled', { method: 'POST', body: JSON.stringify({ force: false }) }).catch(() => {});
        }, 120000);
      }
    },
    refreshNotificationBadge() {
      updateLowStockNotifications(cachedItems);
    },
    async onNavigate(viewName, extra = null) {
      if (viewName === 'daily') await Promise.all([refreshDailyView(), loadStockReasons()]);
      else if (viewName === 'monthly') await refreshMonthlyView();
      else if (viewName === 'master') await refreshItemsView();
      else if (viewName === 'customers' || viewName === 'gmdp' || viewName === 'genap') {
        if (extra?.folderCode) activeCustomerFolder = String(extra.folderCode).toUpperCase();
        else if (viewName === 'gmdp') activeCustomerFolder = 'GMDP';
        else if (viewName === 'genap') activeCustomerFolder = 'GENAP';
        await loadCustomerFolders();
        await refreshCustomersView();
      } else if (viewName === 'logs') await refreshLogsView();
      else if (viewName === 'settings') {
        renderBackupEmailsList();
        await Promise.all([loadAndRenderBackupSchedule(), loadAndRenderWaSettings()]);
      } else if (viewName === 'subscription') await refreshSubscriptionView();
      else if (viewName === 'saas-admin') await refreshSaasAdminView();
    },
  };
})(window);
