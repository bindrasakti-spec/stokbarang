/**
 * Office Asset & Equipment Management Module (Inventaris Peralatan Kantor)
 * Terintegrasi dengan OMS Core Auth, Router, API & RBAC.
 */
(function (global) {
  'use strict';

  const OMS = (global.OMS = global.OMS || {});
  const PAGE_SIZE = 15;

  const state = {
    initialized: false,
    loaded: false,
    loading: false,
    categories: [],
    assets: [],
    loans: [],
    activityLogs: [],
    users: [],
    stats: {
      totalUnits: 0,
      availableUnits: 0,
      borrowedUnits: 0,
      overdueCount: 0,
      conditionSummary: { baik: 0, rusak: 0, perbaikan: 0, hilang: 0 },
      monthlyLoans: [],
    },
    equipPage: 1,
    historyPage: 1,
    reportRows: [],
  };

  function esc(v) {
    return String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toast(msg, type = 'success') {
    if (typeof global.showToast === 'function') global.showToast(msg, type);
  }

  function todayIso() {
    return new Date().toISOString().slice(0, 10);
  }

  function addDaysIso(days) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
  }

  function daysBetween(startIso, endIso) {
    const a = new Date(`${String(startIso || todayIso()).slice(0, 10)}T00:00:00`);
    const b = new Date(`${String(endIso || todayIso()).slice(0, 10)}T00:00:00`);
    return Math.round((b - a) / 86400000);
  }

  function conditionBadge(cond) {
    const c = String(cond || 'baik').toLowerCase();
    if (c === 'baik') return '<span class="badge badge-in">Baik</span>';
    if (c === 'perbaikan') return '<span class="badge badge-info">Perbaikan</span>';
    if (c === 'hilang') return '<span class="badge badge-out">Hilang</span>';
    return '<span class="badge badge-out">Rusak</span>';
  }

  function loanStatusBadge(status) {
    const s = String(status || 'dipinjam').toLowerCase();
    if (s === 'dikembalikan') return '<span class="badge badge-in">Dikembalikan</span>';
    if (s === 'terlambat') return '<span class="badge badge-out">Terlambat</span>';
    if (s === 'sebagian_kembali') return '<span class="badge badge-info">Sebagian Kembali</span>';
    return '<span class="badge" style="background:#fef3c7;color:#92400e;">Dipinjam</span>';
  }

  async function fetchBootstrap(force = false) {
    if (state.loading) return;
    if (state.loaded && !force) return;
    state.loading = true;
    try {
      const data = await OMS.api.apiFetch('/api/office-assets/bootstrap');
      state.categories = Array.isArray(data?.categories) ? data.categories : [];
      state.assets = Array.isArray(data?.assets) ? data.assets : [];
      state.loans = Array.isArray(data?.loans) ? data.loans : [];
      state.activityLogs = Array.isArray(data?.activityLogs) ? data.activityLogs : [];
      state.users = Array.isArray(data?.users) ? data.users : [];
      if (data?.stats) state.stats = data.stats;
      state.loaded = true;
      updateOverdueBadge();
    } catch (err) {
      toast(err.message || 'Gagal memuat data inventaris peralatan kantor.', 'error');
    } finally {
      state.loading = false;
    }
  }

  function updateOverdueBadge() {
    const badge = document.getElementById('sidebar-oa-overdue-badge');
    if (!badge) return;
    const cnt = Number(state.stats?.overdueCount || 0);
    badge.textContent = String(cnt);
    badge.classList.toggle('hidden', cnt <= 0);
  }

  function populateCategoryDropdowns() {
    const opts = state.categories
      .map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`)
      .join('');
    ['oa-equip-cat-filter', 'oa-hist-cat'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      const prev = el.value || 'ALL';
      el.innerHTML = `<option value="ALL">Semua Kategori</option>${opts}`;
      if (prev) el.value = prev;
    });
    const repCat = document.getElementById('oa-report-cat');
    if (repCat) {
      const prev = repCat.value || '';
      repCat.innerHTML = `<option value="">Semua Kategori</option>${opts}`;
      repCat.value = prev;
    }
    const modalCat = document.getElementById('oaAssetCategory');
    if (modalCat) {
      const prev = modalCat.value || '';
      modalCat.innerHTML = `<option value="">-- Pilih Kategori --</option>${opts}`;
      if (prev) modalCat.value = prev;
    }
  }

  function updateOaCatDropdownLabel() {
    const lbl = document.getElementById('oa-cat-dropdown-label');
    if (!lbl) return;
    const all = document.querySelectorAll('.oa-dash-cat-cb');
    const checked = document.querySelectorAll('.oa-dash-cat-cb:checked');
    if (all.length === 0 || checked.length === 0 || checked.length === all.length) {
      lbl.textContent = 'Semua Kategori';
    } else if (checked.length === 1) {
      lbl.textContent = checked[0].value;
    } else {
      lbl.textContent = `${checked.length} Kategori`;
    }
  }

  function populateDashboardCategoryCheckboxes() {
    const wrap = document.getElementById('oa-category-checkboxes');
    if (!wrap) return;
    const prevChecked = new Set(Array.from(document.querySelectorAll('.oa-dash-cat-cb:checked')).map((c) => c.value));
    const catNames = [...new Set([
      ...state.categories.map((c) => String(c.name || '').trim()).filter(Boolean),
      ...state.assets.map((a) => String(a.category_name || 'Lainnya').trim()).filter(Boolean),
    ])].sort((a, b) => a.localeCompare(b));

    wrap.innerHTML = catNames.map((name) => {
      const isChecked = prevChecked.size === 0 || prevChecked.has(name);
      return `<label class="cat-dropdown-item"><input type="checkbox" class="oa-dash-cat-cb" value="${esc(name)}" ${isChecked ? 'checked' : ''} /> <span>${esc(name)}</span></label>`;
    }).join('');

    wrap.querySelectorAll('.oa-dash-cat-cb').forEach((cb) => {
      cb.addEventListener('change', () => {
        updateOaCatDropdownLabel();
        renderDashboardCategoryGrid();
      });
    });
    updateOaCatDropdownLabel();
  }

  function renderDashboardCategoryGrid() {
    const container = document.getElementById('oa-category-stock-grid');
    if (!container) return;
    const checkedCats = Array.from(document.querySelectorAll('.oa-dash-cat-cb:checked')).map((cb) => cb.value);
    const kw = (document.getElementById('oa-category-search')?.value || '').trim().toLowerCase();

    const filtered = state.assets.filter((a) => {
      const cat = String(a.category_name || 'Lainnya').trim();
      const matchCat = checkedCats.length === 0 || checkedCats.includes(cat);
      const matchKw = !kw || cat.toLowerCase().includes(kw) || String(a.name || '').toLowerCase().includes(kw) || String(a.asset_code || '').toLowerCase().includes(kw);
      return matchCat && matchKw;
    });

    if (filtered.length === 0) {
      container.innerHTML = '<p class="text-muted">Belum ada data peralatan pada filter kategori ini.</p>';
      return;
    }

    const map = {};
    filtered.forEach((a) => {
      const c = String(a.category_name || 'Lainnya').trim();
      if (!map[c]) map[c] = { category: c, total: 0, available: 0, items: [] };
      map[c].total += Number(a.total_quantity || 0);
      if (a.condition === 'baik') map[c].available += Number(a.available_quantity || 0);
      map[c].items.push(a);
    });

    const colors = ['#2563eb', '#16a34a', '#7c3aed', '#0d9488', '#d97706', '#dc2626'];
    container.innerHTML = Object.values(map)
      .sort((a, b) => a.category.localeCompare(b.category))
      .map((c, idx) => `
        <div class="category-stock-card" style="border-left-color:${colors[idx % colors.length]};">
          <div class="category-stock-header">
            <span class="category-stock-name">&#127991;&#65039; ${esc(c.category)}</span>
            <span class="badge badge-info">${c.available} tersedia</span>
          </div>
          <div class="category-stock-total" style="color:${colors[idx % colors.length]};">${c.total.toLocaleString('id-ID')} <span style="font-size:12px;color:#64748b;">Unit</span></div>
          <div class="category-stock-items">
            ${c.items.map((i) => `<div class="category-stock-item-row" style="cursor:pointer;" onclick="OfficeAssetsModule.openDetail(${i.id})" title="Klik untuk lihat detail ${esc(i.name)}"><span>${esc(i.name)}</span><strong>${i.available_quantity}/${i.total_quantity} Unit</strong></div>`).join('')}
          </div>
        </div>`)
      .join('');
  }

  function renderDashboard() {
    const st = state.stats || {};
    const setTxt = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(val ?? 0);
    };
    setTxt('oa-kpi-total', st.totalUnits || 0);
    setTxt('oa-kpi-available', st.availableUnits || 0);
    setTxt('oa-kpi-borrowed', st.borrowedUnits || 0);
    setTxt('oa-kpi-overdue', st.overdueCount || 0);

    populateDashboardCategoryCheckboxes();
    renderDashboardCategoryGrid();

    const chartEl = document.getElementById('oa-monthly-chart');
    if (chartEl) {
      const series = Array.isArray(st.monthlyLoans) ? st.monthlyLoans : [];
      const maxV = Math.max(1, ...series.map((x) => Number(x.count || 0)));
      chartEl.innerHTML = series.length === 0
        ? '<p class="text-muted text-sm">Belum ada data grafik peminjaman.</p>'
        : `<div style="display:flex;align-items:flex-end;gap:12px;height:140px;padding-top:12px;">
            ${series.map((x) => {
              const h = Math.max(8, Math.round((Number(x.count || 0) / maxV) * 105));
              return `<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:4px;">
                <span style="font-size:11px;font-weight:700;color:#1e293b;">${x.count}</span>
                <div style="width:100%;max-width:44px;height:${h}px;background:#2563eb;border-radius:6px 6px 2px 2px;"></div>
                <span style="font-size:11px;color:#64748b;">${esc(x.month)}</span>
              </div>`;
            }).join('')}
          </div>`;
    }

    const condEl = document.getElementById('oa-condition-summary');
    if (condEl) {
      const cs = st.conditionSummary || {};
      const total = Math.max(1, Number(st.totalUnits || 0));
      const rows = [
        { label: 'Baik', count: cs.baik || 0, color: '#16a34a' },
        { label: 'Rusak', count: cs.rusak || 0, color: '#dc2626' },
        { label: 'Dalam Perbaikan', count: cs.perbaikan || 0, color: '#2563eb' },
        { label: 'Hilang', count: cs.hilang || 0, color: '#64748b' },
      ];
      condEl.innerHTML = rows.map((r) => {
        const pct = Math.round((r.count / total) * 100);
        return `<div style="margin-bottom:10px;">
          <div class="flex-between" style="font-size:12.5px;margin-bottom:4px;">
            <span>${r.label}</span>
            <strong>${r.count} unit (${pct}%)</strong>
          </div>
          <div style="width:100%;height:7px;background:#e2e8f0;border-radius:999px;overflow:hidden;">
            <div style="width:${pct}%;height:100%;background:${r.color};"></div>
          </div>
        </div>`;
      }).join('');
    }

    const activeBody = document.getElementById('oa-dash-active-tbody');
    if (activeBody) {
      const activeLoans = state.loans.filter((l) => l.status !== 'dikembalikan').slice(0, 8);
      activeBody.innerHTML = activeLoans.length === 0
        ? '<tr><td colspan="5" class="text-center text-muted">Tidak ada barang yang sedang dipinjam.</td></tr>'
        : activeLoans.map((l) => {
            const firstItem = (l.items || [])[0] || {};
            const rem = Math.max(0, Number(firstItem.quantity || 0) - Number(firstItem.returned_quantity || 0));
            return `<tr>
              <td><code>${esc(l.loan_number)}</code></td>
              <td><strong>${esc(l.borrower_name)}</strong></td>
              <td>${esc(firstItem.asset_name_snapshot || '-')} (${rem} unit)</td>
              <td>${esc(l.due_date)}</td>
              <td>${loanStatusBadge(l.status)}</td>
            </tr>`;
          }).join('');
    }

    const actList = document.getElementById('oa-dash-activity-list');
    if (actList) {
      const logs = state.activityLogs.slice(0, 12);
      actList.innerHTML = logs.length === 0
        ? '<p class="text-muted text-sm">Belum ada aktivitas tercatat.</p>'
        : logs.map((a) => `
          <div style="padding:8px 0;border-bottom:1px solid #f1f5f9;font-size:12.5px;">
            <div class="flex-between">
              <strong>${esc(a.user_name || '-')}</strong>
              <span class="text-muted" style="font-size:11px;">${esc(String(a.created_at || '').slice(0, 16).replace('T', ' '))}</span>
            </div>
            <div style="color:#334155;margin-top:2px;">${esc(a.description)}</div>
          </div>`).join('');
    }
  }

  function renderEquipment() {
    populateCategoryDropdowns();
    const tbody = document.getElementById('oa-equip-tbody');
    if (!tbody) return;

    const kw = (document.getElementById('oa-equip-search')?.value || '').trim().toLowerCase();
    const catF = document.getElementById('oa-equip-cat-filter')?.value || 'ALL';
    const condF = document.getElementById('oa-equip-cond-filter')?.value || 'ALL';
    const locF = (document.getElementById('oa-equip-loc-filter')?.value || '').trim().toLowerCase();

    const filtered = state.assets.filter((a) => {
      if (catF !== 'ALL' && String(a.category_id || '') !== String(catF)) return false;
      if (condF !== 'ALL' && String(a.condition || '') !== condF) return false;
      if (locF && !String(a.location || '').toLowerCase().includes(locF)) return false;
      if (kw) {
        const hay = [a.asset_code, a.name, a.brand, a.model, a.serial_number, a.location, a.category_name].join(' ').toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });

    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (state.equipPage > totalPages) state.equipPage = totalPages;
    const start = (state.equipPage - 1) * PAGE_SIZE;
    const pageRows = filtered.slice(start, start + PAGE_SIZE);

    const canEdit = OMS.auth.hasPermission('office_assets.edit');
    const canDel = OMS.auth.hasPermission('office_assets.delete');
    const canLoan = OMS.auth.hasPermission('office_assets.loan');

    tbody.innerHTML = pageRows.length === 0
      ? '<tr><td colspan="7" class="text-center text-muted">Belum ada data peralatan pada filter ini.</td></tr>'
      : pageRows.map((a) => `
        <tr>
          <td><code>${esc(a.asset_code)}</code></td>
          <td>
            <strong>${esc(a.name)}</strong>
            <div class="text-sm text-muted">${esc([a.brand, a.model, a.serial_number ? `SN: ${a.serial_number}` : ''].filter(Boolean).join(' • ') || '-')}</div>
          </td>
          <td>${esc(a.category_name || '-')}</td>
          <td>${esc(a.location || '-')}</td>
          <td><strong>${a.available_quantity}</strong> / ${a.total_quantity} unit</td>
          <td>${conditionBadge(a.condition)}</td>
          <td>
            <div class="btn-group">
              <button type="button" class="btn btn-xs btn-outline" onclick="OfficeAssetsModule.openDetail(${a.id})">Detail</button>
              ${canLoan && a.condition === 'baik' && a.available_quantity > 0 ? `<button type="button" class="btn btn-xs btn-primary" onclick="OfficeAssetsModule.quickLoan(${a.id})">Pinjam</button>` : ''}
              ${canEdit ? `<button type="button" class="btn-icon-edit" onclick="OfficeAssetsModule.openAssetModal(${a.id})">Edit</button>` : ''}
              ${canDel ? `<button type="button" class="btn-icon-danger" onclick="OfficeAssetsModule.deleteAsset(${a.id})">Hapus</button>` : ''}
            </div>
          </td>
        </tr>`).join('');

    renderPagination('oa-equip-pagination', state.equipPage, totalPages, filtered.length, (p) => {
      state.equipPage = p;
      renderEquipment();
    });
  }

  function renderPagination(elId, page, totalPages, totalItems, onPage) {
    const el = document.getElementById(elId);
    if (!el) return;
    el.innerHTML = `
      <span class="text-muted">Menampilkan halaman ${page} dari ${totalPages} (${totalItems} data)</span>
      <div class="btn-group">
        <button type="button" class="btn btn-xs btn-outline" ${page <= 1 ? 'disabled' : ''} data-pg="${page - 1}">&laquo; Prev</button>
        <button type="button" class="btn btn-xs btn-outline" ${page >= totalPages ? 'disabled' : ''} data-pg="${page + 1}">Next &raquo;</button>
      </div>`;
    el.querySelectorAll('button[data-pg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextP = Number(btn.getAttribute('data-pg'));
        if (nextP >= 1 && nextP <= totalPages) onPage(nextP);
      });
    });
  }

  function nowTimeHm() {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function renderLoanAssetOptions(preserveSelected = true, autoSelectSingle = false) {
    const assetSel = document.getElementById('oa-loan-asset');
    if (!assetSel) return;
    const prev = preserveSelected ? assetSel.value : '';
    const kw = (document.getElementById('oa-loan-asset-search')?.value || '').trim().toLowerCase();
    const availAssets = state.assets.filter((a) => {
      if (a.condition !== 'baik' || Number(a.available_quantity || 0) <= 0) return false;
      if (!kw) return true;
      return [a.asset_code, a.name, a.category, a.serial_number, a.location]
        .some((v) => String(v || '').toLowerCase().includes(kw));
    });

    if (availAssets.length === 0) {
      assetSel.innerHTML = '<option value="">-- Barang tidak ditemukan / tidak tersedia --</option>';
    } else {
      assetSel.innerHTML = availAssets
        .map((a) => `<option value="${a.id}">${esc(a.asset_code)} — ${esc(a.name)} (Tersedia: ${a.available_quantity})</option>`)
        .join('');
      if (autoSelectSingle && availAssets.length === 1) {
        assetSel.value = String(availAssets[0].id);
      } else if (prev && availAssets.some((a) => String(a.id) === String(prev))) {
        assetSel.value = prev;
      }
    }
    updateLoanStockHint();
  }

  function renderLoansView() {
    const giverInp = document.getElementById('oa-loan-giver');
    const userHidden = document.getElementById('oa-loan-borrower');

    renderLoanAssetOptions(true, false);

    const me = OMS.auth.getUser ? OMS.auth.getUser() : null;
    if (giverInp) giverInp.value = me ? (me.full_name || me.username || '-') : '-';
    if (userHidden) userHidden.value = me?.id ? String(me.id) : '';

    renderReturnsView();
  }

  function updateLoanStockHint() {
    const assetId = Number(document.getElementById('oa-loan-asset')?.value || 0);
    const hint = document.getElementById('oa-loan-stock-hint');
    const qtyInp = document.getElementById('oa-loan-qty');
    const asset = state.assets.find((a) => Number(a.id) === assetId);
    if (asset && hint) {
      hint.textContent = `Stok tersedia: ${asset.available_quantity} dari ${asset.total_quantity} unit • Lokasi: ${asset.location || '-'}`;
      if (qtyInp) qtyInp.max = String(asset.available_quantity);
    } else if (hint) {
      hint.textContent = 'Pilih peralatan yang berstatus Baik dan memiliki stok tersedia.';
    }
  }

  function renderReturnsView() {
    const tbody = document.getElementById('oa-loans-returns-tbody');
    if (!tbody) return;
    const kw = (document.getElementById('oa-return-search')?.value || '').trim().toLowerCase();
    const canReturn = OMS.auth.hasPermission('office_assets.return');

    const activeLoans = state.loans.filter((l) => l.status !== 'dikembalikan');
    const activeCount = document.getElementById('oa-active-loan-count');
    if (activeCount) activeCount.textContent = `${activeLoans.length} Aktif`;

    const rows = [];
    activeLoans.forEach((l) => {
      (l.items || []).forEach((it) => {
        const rem = Math.max(0, Number(it.quantity || 0) - Number(it.returned_quantity || 0));
        if (rem <= 0) return;
        if (kw) {
          const hay = [l.loan_number, l.borrower_name, it.asset_name_snapshot, it.asset_code_snapshot].join(' ').toLowerCase();
          if (!hay.includes(kw)) return;
        }
        rows.push({ loan: l, item: it, remaining: rem });
      });
    });

    tbody.innerHTML = rows.length === 0
      ? '<tr><td colspan="7" class="text-center text-muted">Belum ada peminjaman aktif yang perlu dikembalikan.</td></tr>'
      : rows.map(({ loan, item, remaining }) => {
          const durationDays = Math.max(0, daysBetween(loan.loan_date, todayIso()));
          const overdueDays = loan.due_date ? daysBetween(loan.due_date, todayIso()) : 0;
          const lateHtml = overdueDays > 0
            ? `<span class="badge badge-out">Terlambat ${overdueDays} hari</span>`
            : `<span class="badge badge-in">${durationDays} hari (Dipinjam)</span>`;
          return `<tr style="${overdueDays > 0 ? 'background:#fff1f2;' : ''}">
            <td><code>${esc(loan.loan_number)}</code></td>
            <td><strong>${esc(loan.borrower_name)}</strong></td>
            <td><strong>${esc(item.asset_name_snapshot)}</strong><div class="text-sm text-muted">${esc(item.asset_code_snapshot)}</div></td>
            <td><strong>${remaining}</strong> dari ${item.quantity} unit</td>
            <td>${esc(loan.loan_date)}${loan.due_date ? `<div class="text-sm text-muted">Batas: ${esc(loan.due_date)}</div>` : ''}</td>
            <td>${lateHtml}</td>
            <td>
              ${canReturn ? `<button type="button" class="btn btn-xs btn-primary" onclick="OfficeAssetsModule.openReturnModal(${loan.id}, ${item.id})">&#8617; Pengembalian</button>` : '<span class="text-muted text-sm">Hanya Admin</span>'}
            </td>
          </tr>`;
        }).join('');
  }

  function renderHistoryView() {
    populateCategoryDropdowns();
    const tbody = document.getElementById('oa-history-tbody');
    if (!tbody) return;
    const scopeNote = document.getElementById('oa-history-scope-note');
    if (scopeNote) {
      scopeNote.textContent = OMS.auth.hasPermission('office_assets.view_all_loans')
        ? 'Menampilkan seluruh transaksi karyawan'
        : 'Menampilkan transaksi peminjaman Anda sendiri';
    }

    const kw = (document.getElementById('oa-hist-search')?.value || '').trim().toLowerCase();
    const catF = document.getElementById('oa-hist-cat')?.value || 'ALL';
    const statusF = document.getElementById('oa-hist-status')?.value || 'ALL';
    const fromF = document.getElementById('oa-hist-date-from')?.value || '';
    const toF = document.getElementById('oa-hist-date-to')?.value || '';
    const locF = (document.getElementById('oa-hist-loc')?.value || '').trim().toLowerCase();

    const assetMap = new Map(state.assets.map((a) => [Number(a.id), a]));
    const flat = [];
    state.loans.forEach((l) => {
      if (statusF !== 'ALL' && l.status !== statusF) return;
      if (fromF && String(l.loan_date) < fromF) return;
      if (toF && String(l.loan_date) > toF) return;
      (l.items || []).forEach((it) => {
        const asset = assetMap.get(Number(it.asset_id));
        if (catF !== 'ALL' && String(asset?.category_id || '') !== String(catF)) return;
        if (locF && !String(asset?.location || '').toLowerCase().includes(locF)) return;
        if (kw) {
          const hay = [l.loan_number, l.borrower_name, it.asset_name_snapshot, it.asset_code_snapshot, l.purpose].join(' ').toLowerCase();
          if (!hay.includes(kw)) return;
        }
        flat.push({ loan: l, item: it });
      });
    });

    const totalPages = Math.max(1, Math.ceil(flat.length / PAGE_SIZE));
    if (state.historyPage > totalPages) state.historyPage = totalPages;
    const start = (state.historyPage - 1) * PAGE_SIZE;
    const pageRows = flat.slice(start, start + PAGE_SIZE);

    tbody.innerHTML = pageRows.length === 0
      ? '<tr><td colspan="8" class="text-center text-muted">Tidak ada riwayat peminjaman sesuai filter.</td></tr>'
      : pageRows.map(({ loan, item }) => {
        const latestRet = Array.isArray(item.return_history) && item.return_history.length > 0
          ? item.return_history[0].return_date
          : (loan.actual_return_date || '');
        return `
        <tr style="${loan.status === 'terlambat' ? 'background:#fff1f2;' : ''}">
          <td><code>${esc(loan.loan_number)}</code></td>
          <td><strong>${esc(loan.borrower_name)}</strong></td>
          <td>${esc(item.asset_name_snapshot)} <span class="text-muted text-sm">(${esc(item.asset_code_snapshot)})</span></td>
          <td>${item.returned_quantity || 0} / ${item.quantity}</td>
          <td>${esc(loan.loan_date || '-')}</td>
          <td>${esc(latestRet || '-')}</td>
          <td>${loanStatusBadge(loan.status)}</td>
          <td>${esc(loan.approved_by_name || '-')}</td>
        </tr>`;
      }).join('');

    renderPagination('oa-history-pagination', state.historyPage, totalPages, flat.length, (p) => {
      state.historyPage = p;
      renderHistoryView();
    });
  }

  function renderCategoriesView() {
    const tbody = document.getElementById('oa-categories-tbody');
    if (!tbody) return;
    const canEdit = OMS.auth.hasPermission('office_assets.edit');
    const canDel = OMS.auth.hasPermission('office_assets.delete');
    const counts = new Map();
    state.assets.forEach((a) => counts.set(Number(a.category_id), (counts.get(Number(a.category_id)) || 0) + 1));

    tbody.innerHTML = state.categories.length === 0
      ? '<tr><td colspan="4" class="text-center text-muted">Belum ada kategori.</td></tr>'
      : state.categories.map((c) => `
        <tr>
          <td><strong>${esc(c.name)}</strong></td>
          <td>${esc(c.description || '-')}</td>
          <td>${counts.get(Number(c.id)) || 0} item</td>
          <td>
            <div class="btn-group">
              ${canEdit ? `<button type="button" class="btn-icon-edit" onclick="OfficeAssetsModule.openCategoryModal(${c.id})">Edit</button>` : ''}
              ${canDel ? `<button type="button" class="btn-icon-danger" onclick="OfficeAssetsModule.deleteCategory(${c.id})">Hapus</button>` : ''}
            </div>
          </td>
        </tr>`).join('');
  }

  async function runReport() {
    populateCategoryDropdowns();
    const type = document.getElementById('oa-report-type')?.value || 'all_assets';
    const catId = document.getElementById('oa-report-cat')?.value || '';
    const loc = document.getElementById('oa-report-loc')?.value.trim() || '';
    const start = document.getElementById('oa-report-start')?.value || '';
    const end = document.getElementById('oa-report-end')?.value || '';

    const params = new URLSearchParams({ reportType: type });
    if (catId) params.set('categoryId', catId);
    if (loc) params.set('location', loc);
    if (start) params.set('startDate', start);
    if (end) params.set('endDate', end);

    try {
      const res = await OMS.api.apiFetch(`/api/office-assets/reports?${params.toString()}`);
      const rows = Array.isArray(res?.rows) ? res.rows : [];
      state.reportRows = rows;
      renderReportTable(type, rows);
    } catch (err) {
      toast(err.message || 'Gagal memuat laporan.', 'error');
    }
  }

  function renderReportTable(type, rows) {
    const thead = document.getElementById('oa-report-thead');
    const tbody = document.getElementById('oa-report-tbody');
    if (!thead || !tbody) return;
    const isLoanReport = ['borrowed_assets', 'overdue_assets', 'loans_by_employee', 'return_history'].includes(type);

    if (isLoanReport) {
      thead.innerHTML = '<tr><th>ID Transaksi</th><th>Peminjam</th><th>Barang</th><th>Tgl Pinjam</th><th>Batas Kembali</th><th>Status</th></tr>';
      tbody.innerHTML = rows.length === 0
        ? '<tr><td colspan="6" class="text-center text-muted">Tidak ada data laporan pada filter ini.</td></tr>'
        : rows.map((l) => {
            const itemsTxt = (l.items || []).map((i) => `${i.asset_name_snapshot} (${i.returned_quantity || 0}/${i.quantity})`).join(', ');
            return `<tr>
              <td><code>${esc(l.loan_number)}</code></td>
              <td>${esc(l.borrower_name)}</td>
              <td>${esc(itemsTxt || '-')}</td>
              <td>${esc(l.loan_date)}</td>
              <td>${esc(l.due_date)}</td>
              <td>${loanStatusBadge(l.status)}</td>
            </tr>`;
          }).join('');
    } else {
      thead.innerHTML = '<tr><th>Kode</th><th>Nama Barang</th><th>Kategori</th><th>Lokasi</th><th>Tersedia / Total</th><th>Kondisi</th></tr>';
      tbody.innerHTML = rows.length === 0
        ? '<tr><td colspan="6" class="text-center text-muted">Tidak ada data laporan pada filter ini.</td></tr>'
        : rows.map((a) => `<tr>
            <td><code>${esc(a.asset_code)}</code></td>
            <td><strong>${esc(a.name)}</strong></td>
            <td>${esc(a.category_name || '-')}</td>
            <td>${esc(a.location || '-')}</td>
            <td>${a.available_quantity} / ${a.total_quantity}</td>
            <td>${conditionBadge(a.condition)}</td>
          </tr>`).join('');
    }
  }

  function exportReportCsv() {
    const type = document.getElementById('oa-report-type')?.value || 'all_assets';
    const isLoanReport = ['borrowed_assets', 'overdue_assets', 'loans_by_employee', 'return_history'].includes(type);
    const rows = state.reportRows || [];
    if (rows.length === 0) return toast('Tidak ada data laporan untuk diekspor.', 'error');

    const csvEsc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [];
    if (isLoanReport) {
      lines.push(['ID Transaksi', 'Peminjam', 'Barang', 'Tgl Pinjam', 'Batas Kembali', 'Status'].map(csvEsc).join(','));
      rows.forEach((l) => {
        const itemsTxt = (l.items || []).map((i) => `${i.asset_name_snapshot} (${i.returned_quantity || 0}/${i.quantity})`).join('; ');
        lines.push([l.loan_number, l.borrower_name, itemsTxt, l.loan_date, l.due_date, l.status].map(csvEsc).join(','));
      });
    } else {
      lines.push(['Kode Aset', 'Nama Barang', 'Kategori', 'Merek', 'Model', 'Lokasi', 'Tersedia', 'Total', 'Kondisi'].map(csvEsc).join(','));
      rows.forEach((a) => {
        lines.push([a.asset_code, a.name, a.category_name, a.brand, a.model, a.location, a.available_quantity, a.total_quantity, a.condition].map(csvEsc).join(','));
      });
    }

    const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `laporan-peralatan-${type}-${todayIso()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast('Laporan CSV/Excel berhasil diunduh.');
  }

  function openAssetModal(id = null) {
    populateCategoryDropdowns();
    const modal = document.getElementById('oaAssetModal');
    const title = document.getElementById('oaAssetModalTitle');
    const form = document.getElementById('oaAssetForm');
    if (!modal || !form) return;
    form.reset();
    const item = id ? state.assets.find((a) => Number(a.id) === Number(id)) : null;
    document.getElementById('oaAssetId').value = item ? item.id : '';
    if (title) title.textContent = item ? 'Edit Peralatan Kantor' : 'Tambah Peralatan Kantor';
    if (item) {
      document.getElementById('oaAssetCode').value = item.asset_code || '';
      document.getElementById('oaAssetName').value = item.name || '';
      document.getElementById('oaAssetCategory').value = item.category_id || '';
      document.getElementById('oaAssetCondition').value = item.condition || 'baik';
      document.getElementById('oaAssetBrand').value = item.brand || '';
      document.getElementById('oaAssetModel').value = item.model || '';
      document.getElementById('oaAssetSn').value = item.serial_number || '';
      document.getElementById('oaAssetTotalQty').value = item.total_quantity ?? 1;
      document.getElementById('oaAssetLocation').value = item.location || '';
      document.getElementById('oaAssetPurchaseDate').value = item.purchase_date || '';
      document.getElementById('oaAssetImageUrl').value = item.image_url || '';
      document.getElementById('oaAssetDesc').value = item.description || '';
    }
    modal.classList.remove('hidden');
  }

  async function openDetail(id) {
    const modal = document.getElementById('oaAssetDetailModal');
    const body = document.getElementById('oaAssetDetailBody');
    const title = document.getElementById('oaDetailModalTitle');
    if (!modal || !body) return;
    body.innerHTML = '<p class="text-muted">Memuat detail peralatan...</p>';
    modal.classList.remove('hidden');

    try {
      const res = await OMS.api.apiFetch(`/api/office-assets/assets/${id}`);
      const a = res?.asset || state.assets.find((x) => Number(x.id) === Number(id));
      if (!a) return;
      if (title) title.textContent = `${a.asset_code} — ${a.name}`;
      const logs = Array.isArray(res?.activityLogs) ? res.activityLogs : [];
      const loans = Array.isArray(res?.loanHistory) ? res.loanHistory : [];
      body.innerHTML = `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-bottom:14px;">
          <div><strong>Kode Aset:</strong> <code>${esc(a.asset_code)}</code></div>
          <div><strong>Merek / Model:</strong> ${esc([a.brand, a.model].filter(Boolean).join(' ') || '-')}</div>
          <div><strong>Serial Number:</strong> ${esc(a.serial_number || '-')}</div>
          <div><strong>Stok:</strong> ${a.available_quantity} tersedia / ${a.total_quantity} total</div>
          <div><strong>Lokasi:</strong> ${esc(a.location || '-')}</div>
          <div><strong>Kondisi:</strong> ${conditionBadge(a.condition)}</div>
          <div><strong>Tgl Beli:</strong> ${esc(a.purchase_date || '-')}</div>
        </div>
        ${a.image_url ? `<div style="margin-bottom:12px;"><img src="${esc(a.image_url)}" alt="${esc(a.name)}" style="max-height:160px;border-radius:8px;border:1px solid #e2e8f0;" /></div>` : ''}
        ${a.description ? `<div style="background:#f8fafc;padding:10px;border-radius:8px;margin-bottom:14px;white-space:pre-line;"><strong>Keterangan:</strong>\n${esc(a.description)}</div>` : ''}
        <h4 style="margin:10px 0 6px;">Riwayat Peminjaman Barang (${loans.length})</h4>
        <div class="table-responsive" style="max-height:180px;overflow-y:auto;margin-bottom:14px;">
          <table class="table table-sm"><thead><tr><th>No. Transaksi</th><th>Peminjam</th><th>Pinjam/Kembali</th><th>Tgl</th><th>Status</th></tr></thead>
          <tbody>${loans.length === 0 ? '<tr><td colspan="5" class="text-muted text-center">Belum pernah dipinjam.</td></tr>' : loans.map((it) => `<tr><td><code>${esc(it.loan?.loan_number || '-')}</code></td><td>${esc(it.loan?.borrower_name || '-')}</td><td>${it.returned_quantity || 0}/${it.quantity}</td><td>${esc(it.loan?.loan_date || '-')}</td><td>${loanStatusBadge(it.loan?.status)}</td></tr>`).join('')}</tbody></table>
        </div>
        <h4 style="margin:10px 0 6px;">Log Aktivitas Barang (${logs.length})</h4>
        <div style="max-height:150px;overflow-y:auto;font-size:12px;">
          ${logs.length === 0 ? '<p class="text-muted">Belum ada log aktivitas.</p>' : logs.map((l) => `<div style="padding:5px 0;border-bottom:1px solid #f1f5f9;"><b>${esc(l.user_name)}</b>: ${esc(l.description)} <span class="text-muted">(${esc(String(l.created_at || '').slice(0, 10))})</span></div>`).join('')}
        </div>`;
    } catch (err) {
      body.innerHTML = `<p class="text-muted">${esc(err.message || 'Gagal memuat detail.')}</p>`;
    }
  }

  function openReturnModal(loanId, itemId) {
    const loan = state.loans.find((l) => Number(l.id) === Number(loanId));
    const item = loan?.items?.find((it) => Number(it.id) === Number(itemId));
    if (!loan || !item) return;
    const remaining = Math.max(1, Number(item.quantity || 0) - Number(item.returned_quantity || 0));

    document.getElementById('oaReturnLoanId').value = loan.id;
    document.getElementById('oaReturnItemId').value = item.id;
    document.getElementById('oaReturnQty').value = remaining;
    document.getElementById('oaReturnQty').max = remaining;
    document.getElementById('oaReturnCondition').value = 'baik';
    document.getElementById('oaReturnNotes').value = '';
    document.getElementById('oaReturnSummaryBox').innerHTML = `
      <div><strong>No. Transaksi:</strong> ${esc(loan.loan_number)}</div>
      <div><strong>Peminjam:</strong> ${esc(loan.borrower_name)}</div>
      <div><strong>Barang:</strong> ${esc(item.asset_name_snapshot)} (${esc(item.asset_code_snapshot)})</div>
      <div><strong>Belum Kembali:</strong> ${remaining} dari ${item.quantity} unit</div>`;
    document.getElementById('oaReturnModal')?.classList.remove('hidden');
  }

  function openCategoryModal(id = null) {
    const cat = id ? state.categories.find((c) => Number(c.id) === Number(id)) : null;
    document.getElementById('oaCategoryId').value = cat ? cat.id : '';
    document.getElementById('oaCategoryName').value = cat ? cat.name : '';
    document.getElementById('oaCategoryDesc').value = cat ? cat.description : '';
    document.getElementById('oaCategoryModalTitle').textContent = cat ? 'Edit Kategori Peralatan' : 'Tambah Kategori Peralatan';
    document.getElementById('oaCategoryModal')?.classList.remove('hidden');
  }

  function bindEvents() {
    if (state.initialized) return;
    state.initialized = true;

    document.getElementById('btn-oa-refresh-equip')?.addEventListener('click', async () => {
      await fetchBootstrap(true);
      renderEquipment();
      toast('Data peralatan diperbarui.');
    });
    document.getElementById('btn-oa-add-asset')?.addEventListener('click', () => openAssetModal(null));
    document.getElementById('btn-oa-add-cat')?.addEventListener('click', () => openCategoryModal(null));

    // Dashboard Peralatan per Kategori controls (positioned fixed under trigger button)
    const positionOaDropdownMenu = (btn, menu) => {
      if (!btn || !menu) return;
      const rect = btn.getBoundingClientRect();
      const menuW = Math.max(245, rect.width);
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - menuW - 12));
      menu.style.top = `${Math.round(rect.bottom + 6)}px`;
      menu.style.left = `${Math.round(left)}px`;
    };
    const oaCatBtn = document.getElementById('btn-oa-cat-dropdown');
    const oaCatMenu = document.getElementById('oa-category-dropdown-menu');
    oaCatBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!oaCatMenu) return;
      const willShow = oaCatMenu.classList.contains('hidden');
      document.querySelectorAll('.cat-dropdown-menu').forEach((m) => { if (m !== oaCatMenu) m.classList.add('hidden'); });
      if (willShow) positionOaDropdownMenu(oaCatBtn, oaCatMenu);
      oaCatMenu.classList.toggle('hidden');
    });
    document.addEventListener('click', (e) => {
      if (oaCatMenu && !oaCatMenu.contains(e.target) && oaCatBtn && !oaCatBtn.contains(e.target)) {
        oaCatMenu.classList.add('hidden');
      }
    });
    document.getElementById('btn-oa-cat-check-all')?.addEventListener('click', () => {
      document.querySelectorAll('.oa-dash-cat-cb').forEach((cb) => { cb.checked = true; });
      updateOaCatDropdownLabel();
      renderDashboardCategoryGrid();
    });
    document.getElementById('btn-oa-cat-uncheck-all')?.addEventListener('click', () => {
      document.querySelectorAll('.oa-dash-cat-cb').forEach((cb) => { cb.checked = false; });
      updateOaCatDropdownLabel();
      renderDashboardCategoryGrid();
    });
    document.getElementById('oa-category-search')?.addEventListener('input', renderDashboardCategoryGrid);
    document.getElementById('btn-toggle-oa-cat')?.addEventListener('click', (e) => {
      const body = document.getElementById('oa-category-stock-body');
      if (!body) return;
      const hidden = body.classList.toggle('hidden');
      e.currentTarget.innerHTML = hidden ? '&#128065;&#65039; Tampilkan' : '&#128065;&#65039; Sembunyikan';
    });

    ['oa-equip-search', 'oa-equip-cat-filter', 'oa-equip-cond-filter', 'oa-equip-loc-filter'].forEach((id) => {
      document.getElementById(id)?.addEventListener('input', () => { state.equipPage = 1; renderEquipment(); });
      document.getElementById(id)?.addEventListener('change', () => { state.equipPage = 1; renderEquipment(); });
    });

    document.getElementById('oa-loan-asset-search')?.addEventListener('input', () => renderLoanAssetOptions(true, true));
    document.getElementById('oa-loan-asset')?.addEventListener('change', updateLoanStockHint);
    document.getElementById('oa-return-search')?.addEventListener('input', renderReturnsView);

    ['oa-hist-search', 'oa-hist-cat', 'oa-hist-status', 'oa-hist-date-from', 'oa-hist-date-to', 'oa-hist-loc'].forEach((id) => {
      document.getElementById(id)?.addEventListener('input', () => { state.historyPage = 1; renderHistoryView(); });
      document.getElementById(id)?.addEventListener('change', () => { state.historyPage = 1; renderHistoryView(); });
    });

    document.getElementById('btn-oa-run-report')?.addEventListener('click', runReport);
    document.getElementById('oa-report-type')?.addEventListener('change', runReport);
    document.getElementById('oa-report-cat')?.addEventListener('change', runReport);
    document.getElementById('btn-oa-export-csv')?.addEventListener('click', exportReportCsv);
    document.getElementById('btn-oa-export-pdf')?.addEventListener('click', () => global.print());

    // Modal close buttons & backdrop click
    ['oaAssetModal', 'oaAssetDetailModal', 'oaReturnModal', 'oaCategoryModal'].forEach((mId) => {
      const mEl = document.getElementById(mId);
      mEl?.addEventListener('click', (e) => {
        if (e.target === mEl) mEl.classList.add('hidden');
      });
    });
    document.getElementById('btnCloseOaAssetModal')?.addEventListener('click', () => document.getElementById('oaAssetModal')?.classList.add('hidden'));
    document.getElementById('btnCancelOaAssetModal')?.addEventListener('click', () => document.getElementById('oaAssetModal')?.classList.add('hidden'));
    document.getElementById('btnCloseOaDetailModal')?.addEventListener('click', () => document.getElementById('oaAssetDetailModal')?.classList.add('hidden'));
    document.getElementById('btnCloseOaReturnModal')?.addEventListener('click', () => document.getElementById('oaReturnModal')?.classList.add('hidden'));
    document.getElementById('btnCancelOaReturnModal')?.addEventListener('click', () => document.getElementById('oaReturnModal')?.classList.add('hidden'));
    document.getElementById('btnCloseOaCategoryModal')?.addEventListener('click', () => document.getElementById('oaCategoryModal')?.classList.add('hidden'));
    document.getElementById('btnCancelOaCategoryModal')?.addEventListener('click', () => document.getElementById('oaCategoryModal')?.classList.add('hidden'));

    // Submit Asset Form
    document.getElementById('oaAssetForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('oaAssetId')?.value;
      const payload = {
        asset_code: document.getElementById('oaAssetCode')?.value.trim(),
        name: document.getElementById('oaAssetName')?.value.trim(),
        category_id: document.getElementById('oaAssetCategory')?.value || null,
        condition: document.getElementById('oaAssetCondition')?.value || 'baik',
        brand: document.getElementById('oaAssetBrand')?.value.trim(),
        model: document.getElementById('oaAssetModel')?.value.trim(),
        serial_number: document.getElementById('oaAssetSn')?.value.trim(),
        total_quantity: parseInt(document.getElementById('oaAssetTotalQty')?.value || '1', 10),
        location: document.getElementById('oaAssetLocation')?.value.trim(),
        purchase_date: document.getElementById('oaAssetPurchaseDate')?.value || '',
        image_url: document.getElementById('oaAssetImageUrl')?.value.trim(),
        description: document.getElementById('oaAssetDesc')?.value.trim(),
      };
      try {
        if (id) {
          await OMS.api.apiFetch(`/api/office-assets/assets/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
          toast('Data peralatan berhasil diperbarui.');
        } else {
          await OMS.api.apiFetch('/api/office-assets/assets', { method: 'POST', body: JSON.stringify(payload) });
          toast('Peralatan baru berhasil ditambahkan.');
        }
        document.getElementById('oaAssetModal')?.classList.add('hidden');
        await fetchBootstrap(true);
        renderEquipment();
        renderDashboard();
      } catch (err) {
        toast(err.message || 'Gagal menyimpan peralatan.', 'error');
      }
    });

    // Submit Loan Form (anti double-submit)
    document.getElementById('oa-loan-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const assetId = Number(document.getElementById('oa-loan-asset')?.value || 0);
      const qty = parseInt(document.getElementById('oa-loan-qty')?.value || '1', 10);
      const picName = (document.getElementById('oa-loan-pic')?.value || '').trim();
      const assetObj = state.assets.find((a) => Number(a.id) === assetId);
      if (!assetId || !assetObj) return toast('Pilih barang tersedia terlebih dahulu.', 'error');
      if (!picName) return toast('Nama PIC / orang yang meminjam wajib diisi.', 'error');
      if (!Number.isFinite(qty) || qty <= 0 || qty > Number(assetObj.available_quantity || 0)) {
        return toast(`Jumlah pinjam harus antara 1 sampai ${assetObj.available_quantity} unit.`, 'error');
      }
      const btn = document.getElementById('btn-oa-submit-loan');
      if (btn) btn.disabled = true;
      try {
        const userSel = document.getElementById('oa-loan-borrower');
        const borrowerId = userSel?.value ? Number(userSel.value) : null;
        const payload = {
          asset_id: assetId,
          quantity: qty,
          borrower_user_id: borrowerId,
          borrower_name: picName,
          loan_date: `${todayIso()} ${nowTimeHm()}`.trim(),
          due_date: '',
          purpose: document.getElementById('oa-loan-purpose')?.value.trim(),
        };
        const res = await OMS.api.apiFetch('/api/office-assets/loans', { method: 'POST', body: JSON.stringify(payload) });
        toast(`Peminjaman ${res.loan_number || ''} berhasil dicatat!`);
        document.getElementById('oa-loan-purpose').value = '';
        if (document.getElementById('oa-loan-pic')) document.getElementById('oa-loan-pic').value = '';
        await fetchBootstrap(true);
        renderLoansView();
        renderDashboard();
      } catch (err) {
        toast(err.message || 'Gagal mencatat peminjaman.', 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    // Submit Return Form
    document.getElementById('oaReturnForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btnSubmitOaReturn');
      if (btn) btn.disabled = true;
      try {
        const loanId = document.getElementById('oaReturnLoanId')?.value;
        const payload = {
          loan_item_id: Number(document.getElementById('oaReturnItemId')?.value),
          return_quantity: parseInt(document.getElementById('oaReturnQty')?.value || '1', 10),
          return_date: `${todayIso()} ${nowTimeHm()}`.trim(),
          return_condition: document.getElementById('oaReturnCondition')?.value || 'baik',
          notes: document.getElementById('oaReturnNotes')?.value.trim(),
        };
        await OMS.api.apiFetch(`/api/office-assets/loans/${loanId}/return`, { method: 'POST', body: JSON.stringify(payload) });
        toast('Pengembalian barang berhasil dikonfirmasi!');
        document.getElementById('oaReturnModal')?.classList.add('hidden');
        await fetchBootstrap(true);
        renderReturnsView();
        renderHistoryView();
        renderDashboard();
      } catch (err) {
        toast(err.message || 'Gagal memproses pengembalian.', 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    // Submit Category Form
    document.getElementById('oaCategoryForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('oaCategoryId')?.value;
      const payload = {
        name: document.getElementById('oaCategoryName')?.value.trim(),
        description: document.getElementById('oaCategoryDesc')?.value.trim(),
      };
      try {
        if (id) {
          await OMS.api.apiFetch(`/api/office-assets/categories/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
          toast('Kategori berhasil diperbarui.');
        } else {
          await OMS.api.apiFetch('/api/office-assets/categories', { method: 'POST', body: JSON.stringify(payload) });
          toast('Kategori baru berhasil ditambahkan.');
        }
        document.getElementById('oaCategoryModal')?.classList.add('hidden');
        await fetchBootstrap(true);
        renderCategoriesView();
      } catch (err) {
        toast(err.message || 'Gagal menyimpan kategori.', 'error');
      }
    });
  }

  async function onNavigate(viewName) {
    bindEvents();
    await fetchBootstrap(!state.loaded);
    if (viewName === 'office-dashboard') renderDashboard();
    else if (viewName === 'office-equipment') renderEquipment();
    else if (viewName === 'office-loans' || viewName === 'office-returns') renderLoansView();
    else if (viewName === 'office-history') renderHistoryView();
    else if (viewName === 'office-reports') await runReport();
    else if (viewName === 'office-categories') renderCategoriesView();
    if (typeof global.refreshLucideIcons === 'function') global.refreshLucideIcons();
  }

  function quickLoan(assetId) {
    OMS.router.navigate('office-loans').then(() => {
      const sel = document.getElementById('oa-loan-asset');
      if (sel) sel.value = String(assetId);
      updateLoanStockHint();
    });
  }

  async function deleteAsset(id) {
    if (!confirm('Hapus data peralatan ini?')) return;
    try {
      await OMS.api.apiFetch(`/api/office-assets/assets/${id}`, { method: 'DELETE' });
      toast('Peralatan berhasil dihapus.');
      await fetchBootstrap(true);
      renderEquipment();
      renderDashboard();
    } catch (err) {
      toast(err.message || 'Gagal menghapus peralatan.', 'error');
    }
  }

  async function deleteCategory(id) {
    if (!confirm('Hapus kategori peralatan ini?')) return;
    try {
      await OMS.api.apiFetch(`/api/office-assets/categories/${id}`, { method: 'DELETE' });
      toast('Kategori berhasil dihapus.');
      await fetchBootstrap(true);
      renderCategoriesView();
    } catch (err) {
      toast(err.message || 'Gagal menghapus kategori.', 'error');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindEvents);
  } else {
    bindEvents();
  }

  global.OfficeAssetsModule = {
    onNavigate,
    openAssetModal,
    openDetail,
    openReturnModal,
    openCategoryModal,
    quickLoan,
    deleteAsset,
    deleteCategory,
  };
})(window);
