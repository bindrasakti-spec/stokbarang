/**
 * OMS Core Router & Master Layout Controller — Navigasi sidebar, topbar breadcrumb, & lazy modules.
 */
(function (global) {
  'use strict';

  const OMS = (global.OMS = global.OMS || {});
  const SIDEBAR_COLLAPSED_KEY = 'oms_sidebar_collapsed';
  const LAST_VIEW_KEY = 'oms_last_view_v1';

  const VIEW_META = {
    overview: { module: 'Dashboard', title: 'Overview Operasional', subtitle: 'Ringkasan operasional Inventory, Pelanggan & Infrastruktur ISP Maps', perm: 'dashboard.view' },
    daily: { module: 'Inventory', title: 'Barang Masuk / Keluar Harian', subtitle: 'Catat transaksi barang masuk, dismantle & keluar secara real-time', perm: 'inventory.view' },
    monthly: { module: 'Inventory', title: 'Resume Bulanan Inventory', subtitle: 'Rekapitulasi stok awal, pergerakan bulanan & stok akhir', perm: 'inventory.view' },
    master: { module: 'Inventory', title: 'Data & Stok Barang', subtitle: 'Katalog master barang, stok gudang & batas minimum alert', perm: 'inventory.view' },
    customers: { module: 'Trafik Bisnis Pelanggan', title: 'Data Pelanggan (GMDP & GeNAP)', subtitle: 'Pemantauan trafik penambahan & berhenti pelanggan bulanan', perm: 'customers_folder.view' },
    gmdp: { module: 'Trafik Bisnis Pelanggan', title: 'Pelanggan GMDP', subtitle: 'Database trafik pelanggan bulanan & harian folder GMDP', perm: 'customers_folder.view' },
    genap: { module: 'Trafik Bisnis Pelanggan', title: 'Pelanggan GeNAP', subtitle: 'Database trafik pelanggan bulanan & harian folder GeNAP', perm: 'customers_folder.view' },
    'maps-network': { module: 'ISP Maps', title: 'Peta Infrastruktur Jaringan', subtitle: 'Peta POP, ODC, ODP, pelanggan, tiang & jalur kabel fiber optik', perm: 'maps.view' },
    'maps-assets': { module: 'ISP Maps', title: 'Database Aset Infrastruktur', subtitle: 'Kelola tabel aset infrastruktur jaringan, import & ekspor GIS', perm: 'maps.view' },
    'maps-areas': { module: 'ISP Maps', title: 'Scope Wilayah Kerja', subtitle: 'Pembagian peta & aset jaringan berdasarkan area kerja (Service Area / RBAC Scope)', perm: 'maps.view' },
    'maps-olt': { module: 'OLT Management', title: 'Cek Pelanggan', subtitle: 'Cek ONU & redaman RX optik pelanggan per OLT/PON dengan dukungan Custom CLI per OLT', perm: 'olt.view' },
    'pop-inventory': { module: 'ISP Maps', title: 'Inventory Perangkat POP', subtitle: 'Router, OLT, Switch, Server, UPS & perangkat pendukung POP', perm: 'pop.view' },
    'olt-dashboard': { module: 'OLT Management', title: 'Dashboard OLT', subtitle: 'Ringkasan status aktual perangkat OLT, POP, sesi CLI aktif & statistik multi-vendor', perm: 'olt_cli.view' },
    'olt-devices': { module: 'OLT Management', title: 'Daftar Perangkat OLT', subtitle: 'Tambah, edit, sync, atau hapus perangkat OLT (SNMP / HTTP / Telnet / SSH)', anyPerm: ['olt_cli.view', 'olt.manage'] },
    'olt-snmp': { module: 'OLT Management', title: 'SNMP OLT', subtitle: 'Tambah/kelola koneksi SNMP OLT (HSGQ & multi-vendor), uji UDP 161 & sinkronkan ke Cek Pelanggan', perm: 'olt_cli.view' },
    'olt-terminal': { module: 'OLT Management', title: 'Live Terminal CLI OLT', subtitle: 'Akses sesi interaktif SSH/Telnet asli langsung ke perangkat fisik OLT dari browser', perm: 'olt_cli.terminal' },
    'olt-brands': { module: 'OLT Management', title: 'Brand Management OLT', subtitle: 'Kelola merek OLT secara dinamis tanpa mengubah source code aplikasi', perm: 'olt_cli.view' },
    'olt-models': { module: 'OLT Management', title: 'Model & Firmware Profile OLT', subtitle: 'Kelola model perangkat, versi firmware, pola prompt & konfigurasi pagination CLI', perm: 'olt_cli.view' },
    'olt-commands': { module: 'OLT Management', title: 'CLI Command Library & Tester', subtitle: 'Kelola sintaks CLI asli per merek/model/firmware, parameter dinamis, versi & uji langsung', perm: 'olt_cli.view' },
    'olt-settings': { module: 'OLT Management', title: 'Connection Settings & Kategori CLI', subtitle: 'Kelola kategori perintah CLI, kebijakan timeout & keamanan koneksi perangkat', perm: 'olt_cli.view' },
    'olt-logs': { module: 'OLT Management', title: 'Command Execution & Connection Logs', subtitle: 'Audit riwayat koneksi SSH/Telnet dan eksekusi perintah CLI perangkat OLT', perm: 'olt_cli.logs' },
    'office-dashboard': { module: 'Inventaris Peralatan', title: 'Dashboard Aset Kantor', subtitle: 'Monitoring total peralatan, ketersediaan, peminjaman aktif & keterlambatan secara real-time', perm: 'office_assets.view' },
    'office-equipment': { module: 'Inventaris Peralatan', title: 'Data Peralatan Kantor', subtitle: 'Kelola master aset & peralatan kantor, kondisi, lokasi & dokumentasi', perm: 'office_assets.view' },
    'office-loans': { module: 'Inventaris Peralatan', title: 'Peminjaman & Pengembalian Barang', subtitle: 'Catat peminjaman peralatan kantor dengan PIC/peminjam dan proses pengembalian penuh/sebagian', perm: 'office_assets.view' },
    'office-history': { module: 'Inventaris Peralatan', title: 'Riwayat & Monitoring Peminjaman', subtitle: 'Pantau seluruh status peminjaman, keterlambatan & riwayat per karyawan', perm: 'office_assets.view' },
    'office-reports': { module: 'Inventaris Peralatan', title: 'Laporan Inventaris Peralatan', subtitle: 'Export laporan aset, peminjaman, keterlambatan & kerusakan ke Excel/CSV atau PDF', perm: 'office_assets.export' },
    'office-categories': { module: 'Inventaris Peralatan', title: 'Kategori Peralatan Kantor', subtitle: 'Kelola kategori peralatan elektronik, jaringan, fiber optic & alat kerja', perm: 'office_assets.view' },
    users: { module: 'Management', title: 'User & Role Permission', subtitle: 'Pengelolaan pengguna terpusat dan matriks hak akses per modul', perm: 'users.manage' },
    logs: { module: 'Management', title: 'Activity Log & Approval', subtitle: 'Riwayat aktivitas lintas modul & antrean persetujuan hapus data', perm: 'logs.view' },
    settings: { module: 'Settings', title: 'Pengaturan Sistem, Backup & Profil', subtitle: 'Keamanan akun, backup/import terpadu & notifikasi WhatsApp', perm: null },
    subscription: { module: 'Settings', title: 'Langganan & Paket Workspace', subtitle: 'Status langganan workspace, tagihan & invoice', perm: 'settings.manage' },
    'saas-admin': { module: 'Settings', title: 'Platform SaaS Admin', subtitle: 'Manajemen seluruh workspace pelanggan & verifikasi pembayaran', perm: null },
  };

  let currentView = 'overview';

  function getDefaultAllowedView() {
    if (OMS.auth.hasPermission('dashboard.view')) return 'overview';
    for (const [view, meta] of Object.entries(VIEW_META)) {
      if (Array.isArray(meta.anyPerm)) {
        if (OMS.auth.hasAnyPermission(meta.anyPerm)) return view;
      } else if (!meta.perm || OMS.auth.hasPermission(meta.perm)) {
        return view;
      }
    }
    return 'settings';
  }

  function updateBreadcrumb(viewName, extra = null) {
    const meta = VIEW_META[viewName] || { module: 'Workspace', title: viewName, subtitle: '' };
    let titleText = meta.title;
    if (extra?.folderLabel) {
      titleText = extra.folderLabel;
    } else if ((viewName === 'gmdp' || viewName === 'genap') && global.InventoryModule?.getFolderLabel) {
      titleText = global.InventoryModule.getFolderLabel(viewName.toUpperCase()) || meta.title;
    }
    const modEl = document.getElementById('breadcrumb-module');
    const curEl = document.getElementById('breadcrumb-current');
    const pageTitleEl = document.getElementById('page-title');
    const pageSubEl = document.getElementById('page-subtitle');
    if (modEl) modEl.textContent = meta.module;
    if (curEl) curEl.textContent = titleText;
    if (pageTitleEl) pageTitleEl.textContent = titleText;
    if (pageSubEl && meta.subtitle) pageSubEl.textContent = meta.subtitle;
  }

  function closeMobileDrawer() {
    document.getElementById('app-sidebar')?.classList.remove('mobile-open');
    document.getElementById('sidebar-backdrop')?.classList.add('hidden');
  }

  function openMobileDrawer() {
    document.getElementById('app-sidebar')?.classList.add('mobile-open');
    document.getElementById('sidebar-backdrop')?.classList.remove('hidden');
  }

  function syncSidebarCollapseState() {
    const collapsed = localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
    const sidebar = document.getElementById('app-sidebar');
    if (sidebar) sidebar.classList.toggle('is-collapsed', collapsed);
  }

  function toggleSidebarCollapse() {
    const sidebar = document.getElementById('app-sidebar');
    if (!sidebar) return;
    const next = !sidebar.classList.contains('is-collapsed');
    sidebar.classList.toggle('is-collapsed', next);
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
    if (currentView === 'maps-network' && global.BNMModule?.invalidateMapSize) {
      setTimeout(() => global.BNMModule.invalidateMapSize(), 260);
    }
  }

  async function navigate(viewName, extra = null) {
    const meta = VIEW_META[viewName];
    const denied = meta && (
      Array.isArray(meta.anyPerm)
        ? !OMS.auth.hasAnyPermission(meta.anyPerm)
        : (meta.perm && !OMS.auth.hasPermission(meta.perm))
    );
    if (denied) {
      if (typeof global.showToast === 'function') {
        global.showToast('Anda tidak memiliki izin membuka menu tersebut.', 'error');
      }
      viewName = getDefaultAllowedView();
    }

    currentView = viewName;
    try {
      sessionStorage.setItem(LAST_VIEW_KEY, JSON.stringify({ view: viewName, extra: extra || null }));
    } catch { /* ignore */ }
    closeMobileDrawer();

    // Tampilkan target view-section, sembunyikan view-section lainnya
    document.querySelectorAll('.main-content > .view-section').forEach((sec) => {
      const targetId = `view-${viewName}`;
      // GMDP / GENAP tetap berbagi view-customers di Inventory
      const isCustAlias = (viewName === 'gmdp' || viewName === 'genap') && sec.id === 'view-customers';
      sec.classList.toggle('hidden', sec.id !== targetId && !isCustAlias);
    });

    // Update active indicator di sidebar & mobile bottom nav
    const isCustomerChild = ['gmdp', 'genap', 'customers'].includes(viewName);
    const parentBtn = document.getElementById('btn-sidebar-trafik-pelanggan');
    const subMenu = document.getElementById('sidebar-trafik-pelanggan-menu');
    if (parentBtn) parentBtn.classList.toggle('has-active-child', isCustomerChild);
    if (isCustomerChild && subMenu && parentBtn) {
      subMenu.classList.remove('hidden');
      parentBtn.classList.add('is-open');
      parentBtn.setAttribute('aria-expanded', 'true');
    }

    const isOfficeAssetChild = viewName.startsWith('office-');
    const oaParentBtn = document.getElementById('btn-sidebar-office-assets');
    const oaSubMenu = document.getElementById('sidebar-office-assets-menu');
    if (oaParentBtn) oaParentBtn.classList.toggle('has-active-child', isOfficeAssetChild);
    if (isOfficeAssetChild && oaSubMenu && oaParentBtn) {
      oaSubMenu.classList.remove('hidden');
      oaParentBtn.classList.add('is-open');
      oaParentBtn.setAttribute('aria-expanded', 'true');
    }

    const isOltMgmtChild = viewName.startsWith('olt-') || viewName === 'maps-olt';
    const oltParentBtn = document.getElementById('btn-sidebar-olt-mgmt');
    const oltSubMenu = document.getElementById('sidebar-olt-mgmt-menu');
    if (oltParentBtn) oltParentBtn.classList.toggle('has-active-child', isOltMgmtChild);
    if (isOltMgmtChild && oltSubMenu && oltParentBtn) {
      oltSubMenu.classList.remove('hidden');
      oltParentBtn.classList.add('is-open');
      oltParentBtn.setAttribute('aria-expanded', 'true');
    }

    document.querySelectorAll('.nav-item[data-view], .mobile-bnav-item[data-view]').forEach((btn) => {
      const v = btn.getAttribute('data-view');
      const fCode = btn.getAttribute('data-folder-code');
      const activeFolder = extra?.folderCode || (viewName === 'gmdp' ? 'GMDP' : viewName === 'genap' ? 'GENAP' : null);
      const isFolderMatch = fCode && isCustomerChild && fCode === activeFolder;
      const isMapsTabMatch =
        btn.getAttribute('data-maps-tab') &&
        v === viewName &&
        (!extra?.assetTab || btn.getAttribute('data-maps-tab') === extra.assetTab);
      btn.classList.toggle(
        'active',
        isCustomerChild && fCode
          ? Boolean(isFolderMatch)
          : (extra?.assetTab ? Boolean(isMapsTabMatch) : v === viewName)
      );
    });

    updateBreadcrumb(viewName, extra);
    if (typeof global.refreshLucideIcons === 'function') global.refreshLucideIcons();

    // Dispatch lifecycle modul terkait
    if (viewName === 'overview' && OMS.dashboard?.refresh) {
      await OMS.dashboard.refresh();
    } else if (['daily', 'monthly', 'master', 'customers', 'gmdp', 'genap', 'subscription', 'saas-admin'].includes(viewName)) {
      if (global.InventoryModule?.onNavigate) {
        await global.InventoryModule.onNavigate(viewName, extra);
      }
    } else if (['maps-network', 'maps-assets', 'maps-areas', 'maps-olt', 'pop-inventory'].includes(viewName)) {
      if (global.BNMModule?.onNavigate) {
        await global.BNMModule.onNavigate(viewName, extra);
      }
    } else if (viewName.startsWith('office-')) {
      if (global.OfficeAssetsModule?.onNavigate) {
        await global.OfficeAssetsModule.onNavigate(viewName, extra);
      }
    } else if (viewName === 'olt-devices') {
      if (global.BNMModule?.onNavigate) {
        await global.BNMModule.onNavigate('maps-olt', extra);
      }
      if (global.OltManagementModule?.onNavigate) {
        await global.OltManagementModule.onNavigate(viewName, extra);
      }
    } else if (viewName.startsWith('olt-')) {
      if (global.OltManagementModule?.onNavigate) {
        await global.OltManagementModule.onNavigate(viewName, extra);
      }
    } else if (viewName === 'users') {
      if (OMS.users?.refresh) await OMS.users.refresh();
    } else if (viewName === 'logs') {
      if (global.InventoryModule?.onNavigate) await global.InventoryModule.onNavigate('logs');
      if (OMS.users?.refreshDeleteRequests) await OMS.users.refreshDeleteRequests();
    } else if (viewName === 'settings') {
      if (OMS.settings?.refresh) await OMS.settings.refresh();
      if (global.InventoryModule?.onNavigate) await global.InventoryModule.onNavigate('settings');
    }
  }

  function bindShellEvents() {
    document.getElementById('btn-sidebar-trafik-pelanggan')?.addEventListener('click', () => {
      const btn = document.getElementById('btn-sidebar-trafik-pelanggan');
      const menu = document.getElementById('sidebar-trafik-pelanggan-menu');
      if (!btn || !menu) return;
      const willOpen = menu.classList.contains('hidden');
      menu.classList.toggle('hidden', !willOpen);
      btn.classList.toggle('is-open', willOpen);
      btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });

    document.getElementById('btn-sidebar-office-assets')?.addEventListener('click', () => {
      const btn = document.getElementById('btn-sidebar-office-assets');
      const menu = document.getElementById('sidebar-office-assets-menu');
      if (!btn || !menu) return;
      const willOpen = menu.classList.contains('hidden');
      menu.classList.toggle('hidden', !willOpen);
      btn.classList.toggle('is-open', willOpen);
      btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });

    document.getElementById('btn-sidebar-olt-mgmt')?.addEventListener('click', () => {
      const btn = document.getElementById('btn-sidebar-olt-mgmt');
      const menu = document.getElementById('sidebar-olt-mgmt-menu');
      if (!btn || !menu) return;
      const willOpen = menu.classList.contains('hidden');
      menu.classList.toggle('hidden', !willOpen);
      btn.classList.toggle('is-open', willOpen);
      btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });

    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const v = btn.getAttribute('data-view');
        const assetTab = btn.getAttribute('data-maps-tab') || null;
        if (v) navigate(v, assetTab ? { assetTab } : null);
      });
    });

    document.getElementById('btn-toggle-sidebar')?.addEventListener('click', toggleSidebarCollapse);
    document.getElementById('btn-mobile-menu')?.addEventListener('click', openMobileDrawer);
    document.getElementById('btn-close-mobile-menu')?.addEventListener('click', closeMobileDrawer);
    document.getElementById('btn-bnav-more')?.addEventListener('click', openMobileDrawer);
    document.getElementById('sidebar-backdrop')?.addEventListener('click', closeMobileDrawer);
    document.getElementById('btn-logout')?.addEventListener('click', () => {
      if (confirm('Yakin ingin logout dari Office Management System?')) {
        OMS.auth.logout();
      }
    });

    // Global profile dropdown / quick theme
    syncSidebarCollapseState();
  }

  function getSavedView() {
    try {
      const raw = sessionStorage.getItem(LAST_VIEW_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const v = parsed?.view;
      if (!v || !VIEW_META[v]) return null;
      const meta = VIEW_META[v];
      if (meta.perm && !OMS.auth.hasPermission(meta.perm)) return null;
      if (v === 'saas-admin' && !OMS.auth.isPlatformAdmin?.()) return null;
      return { view: v, extra: parsed?.extra || null };
    } catch {
      return null;
    }
  }

  OMS.router = {
    getCurrentView: () => currentView,
    getDefaultAllowedView,
    getSavedView,
    navigate,
    bindShellEvents,
    openMobileDrawer,
    closeMobileDrawer,
  };
})(window);
