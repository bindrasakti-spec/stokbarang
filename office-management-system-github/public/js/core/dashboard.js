/**
 * OMS Unified Dashboard Overview — Ringkasan Inventory, ISP Maps, POP, Aktivitas Terbaru & Quick Access.
 */
(function (global) {
  'use strict';

  const OMS = (global.OMS = global.OMS || {});

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatRp(val) {
    return new Intl.NumberFormat('id-ID', {
      style: 'currency',
      currency: 'IDR',
      maximumFractionDigits: 0,
    }).format(Number(val || 0));
  }

  function formatTimeId(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function renderQuickAccess() {
    const wrap = document.getElementById('overview-quick-access');
    if (!wrap) return;

    const shortcuts = [
      {
        label: 'Buka Inventory',
        sub: 'Transaksi masuk & keluar',
        icon: '<i data-lucide="package"></i>',
        view: 'daily',
        perm: 'inventory.view',
        cls: 'qa-blue',
      },
      {
        label: 'Tambah Barang',
        sub: 'Master katalog & stok awal',
        icon: '<i data-lucide="plus-circle"></i>',
        view: 'master',
        action: () => {
          OMS.router.navigate('master').then(() => {
            document.getElementById('btn-open-item-modal')?.click();
          });
        },
        perm: 'inventory.create',
        cls: 'qa-emerald',
      },
      {
        label: 'Lihat Stok',
        sub: 'Stok Gudang & Resume',
        icon: '<i data-lucide="bar-chart-3"></i>',
        view: 'monthly',
        perm: 'inventory.view',
        cls: 'qa-indigo',
      },
      {
        label: 'Buka Network Map',
        sub: 'Peta POP, ODC, ODP & Kabel',
        icon: '<i data-lucide="map"></i>',
        view: 'maps-network',
        perm: 'maps.view',
        cls: 'qa-cyan',
      },
      {
        label: 'Inventory POP',
        sub: 'Router, OLT, Switch, UPS',
        icon: '<i data-lucide="server"></i>',
        view: 'pop-inventory',
        perm: 'pop.view',
        cls: 'qa-amber',
      },
      {
        label: 'User & Permission',
        sub: 'Kelola akun & hak akses',
        icon: '<i data-lucide="shield-check"></i>',
        view: 'users',
        perm: 'users.manage',
        cls: 'qa-slate',
      },
    ];

    const visible = shortcuts.filter((s) => OMS.auth.hasPermission(s.perm));
    if (visible.length === 0) {
      wrap.innerHTML = '<p class="text-muted text-sm">Tidak ada shortcut aktif untuk role ini.</p>';
      return;
    }

    wrap.innerHTML = visible
      .map(
        (s, idx) => `
        <button type="button" class="qa-card ${s.cls}" data-qa-idx="${idx}">
          <span class="qa-icon">${s.icon}</span>
          <span class="qa-text">
            <strong>${esc(s.label)}</strong>
            <small>${esc(s.sub)}</small>
          </span>
        </button>`
      )
      .join('');

    wrap.querySelectorAll('[data-qa-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = visible[Number(btn.getAttribute('data-qa-idx'))];
        if (!s) return;
        if (typeof s.action === 'function') s.action();
        else OMS.router.navigate(s.view);
      });
    });
  }

  function renderInventoryCard(inv) {
    const sec = document.getElementById('overview-inventory-section');
    const grid = document.getElementById('overview-inventory-kpis');
    const lowEl = document.getElementById('overview-low-stock-list');
    if (!sec || !grid) return;

    if (!inv || !OMS.auth.hasPermission('inventory.view')) {
      sec.classList.add('hidden');
      return;
    }
    sec.classList.remove('hidden');

    grid.innerHTML = `
      <div class="stat-card">
        <div class="stat-label">Total Jenis Barang</div>
        <div class="stat-value">${inv.totalItems ?? 0}</div>
        <div class="stat-meta">Nilai Aset: ${formatRp(inv.totalValue)}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Total Stok Gudang</div>
        <div class="stat-value">${inv.totalStock ?? 0}</div>
        <div class="stat-meta">GMDP: ${inv.totalCustomersGmdp ?? 0} &bull; GeNAP: ${inv.totalCustomersGenap ?? 0} Pelanggan</div>
      </div>
      <div class="stat-card stat-in">
        <div class="stat-label">Masuk Hari Ini</div>
        <div class="stat-value text-success">+${inv.inToday ?? 0}</div>
        <div class="stat-meta">Dismantle: +${inv.dismantleToday ?? 0}</div>
      </div>
      <div class="stat-card stat-out">
        <div class="stat-label">Keluar Hari Ini</div>
        <div class="stat-value text-danger">-${inv.outToday ?? 0}</div>
        <div class="stat-meta">Mutasi keluar hari ini</div>
      </div>
      <div class="stat-card ${(inv.lowStockCount || 0) > 0 ? 'stat-warning stat-card-alert' : 'stat-warning'}">
        <div class="stat-label">Stok Minimum / Habis</div>
        <div class="stat-value ${(inv.lowStockCount || 0) > 0 ? 'text-danger' : 'text-warning'}">${inv.lowStockCount ?? 0}</div>
        <div class="stat-meta">Perlu restock segera</div>
      </div>
    `;

    if (lowEl) {
      const list = Array.isArray(inv.lowStockItems) ? inv.lowStockItems : [];
      lowEl.innerHTML =
        list.length === 0
          ? '<span class="badge badge-in">Semua stok aman di atas batas minimum</span>'
          : list
              .map(
                (i) =>
                  `<span class="low-stock-pill"><strong>${esc(i.name)}</strong> (${i.current_stock}/${i.min_stock} ${esc(i.unit || 'Pcs')})</span>`
              )
              .join('');
    }
  }

  function renderMapsCard(maps, pop) {
    const sec = document.getElementById('overview-maps-section');
    const grid = document.getElementById('overview-maps-kpis');
    if (!sec || !grid) return;

    const canMaps = OMS.auth.hasPermission('maps.view');
    const canPop = OMS.auth.hasPermission('pop.view');
    if ((!canMaps && !canPop) || (!maps && !pop)) {
      sec.classList.add('hidden');
      return;
    }
    sec.classList.remove('hidden');

    const m = maps || {};
    const p = pop || {};

    grid.innerHTML = `
      ${
        canMaps
          ? `
        <div class="stat-card">
          <div class="stat-label">Total POP &amp; ODC</div>
          <div class="stat-value">${m.totalPops ?? 0} <span class="text-muted text-sm">/ ${m.totalOdcs ?? 0} ODC</span></div>
          <div class="stat-meta">Wilayah/Area: ${m.totalAreas ?? 0}</div>
        </div>
        <div class="stat-card stat-in">
          <div class="stat-label">Total ODP</div>
          <div class="stat-value text-success">${m.totalOdps ?? 0}</div>
          <div class="stat-meta">Jalur Kabel Fiber: ${m.totalCables ?? 0} segmen</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Pelanggan Terpetakan</div>
          <div class="stat-value">${m.totalCustomers ?? 0}</div>
          <div class="stat-meta text-success">Online: ${m.customersOnline ?? 0} &bull; Offline/LOS: ${m.customersOffline ?? 0}</div>
        </div>
        <div class="stat-card stat-dismantle">
          <div class="stat-label">Perangkat OLT</div>
          <div class="stat-value text-dismantle">${m.totalOlts ?? 0}</div>
          <div class="stat-meta">OLT Online: ${m.oltOnline ?? 0}</div>
        </div>`
          : ''
      }
      ${
        canPop
          ? `
        <div class="stat-card stat-warning">
          <div class="stat-label">Inventory Perangkat POP</div>
          <div class="stat-value text-warning">${p.totalDevices ?? 0}</div>
          <div class="stat-meta">Aktif: ${p.activeDevices ?? 0} &bull; Maint: ${p.maintenanceDevices ?? 0} &bull; Spare: ${p.spareDevices ?? 0}</div>
        </div>`
          : ''
      }
    `;
  }

  async function refresh() {
    const u = OMS.auth.getUser();
    const welcomeEl = document.getElementById('overview-welcome-name');
    if (welcomeEl && u) welcomeEl.textContent = u.full_name || u.username;

    renderQuickAccess();
    try {
      const data = await OMS.api.apiFetch('/api/dashboard/summary');
      renderInventoryCard(data.inventory);
      renderMapsCard(data.maps, data.pop);
      const syncEl = document.getElementById('overview-last-sync');
      if (syncEl) syncEl.textContent = `Diperbarui: ${formatTimeId(data.generatedAt)}`;
      if (typeof global.refreshLucideIcons === 'function') global.refreshLucideIcons();
    } catch (err) {
      if (typeof global.showToast === 'function') global.showToast(err.message, 'error');
      if (typeof global.refreshLucideIcons === 'function') global.refreshLucideIcons();
    }
  }

  OMS.dashboard = {
    refresh,
  };
})(window);
