/**
 * OMS UI Preview & Offline HTML Monitoring Mock Engine.
 * Aktif HANYA pada mode preview (?preview=1, file:// setelah aktivasi, atau tombol Preview UI).
 * Tidak mengubah atau mengakses database Supabase produksi.
 */
(function (global) {
  'use strict';

  const OMS = (global.OMS = global.OMS || {});
  const PREVIEW_FLAG_KEY = 'oms_preview_mode';

  const ALL_PERMISSIONS = [
    'dashboard.view',
    'inventory.view',
    'inventory.create',
    'inventory.edit',
    'inventory.delete',
    'inventory.export',
    'inventory.reasons',
    'customers_folder.view',
    'customers_folder.edit',
    'customers_folder.delete',
    'customers_folder.export',
    'maps.view',
    'maps.customer.edit',
    'maps.odp_odc.edit',
    'maps.dropcore.edit',
    'maps.backbone.edit',
    'maps.area.manage',
    'maps.delete',
    'maps.import',
    'maps.export',
    'maps.icons',
    'olt.view',
    'olt.sync',
    'olt.manage',
    'olt_cli.view',
    'olt_cli.terminal',
    'olt_cli.execute',
    'olt_cli.config',
    'olt_cli.manage_brands',
    'olt_cli.manage_devices',
    'olt_cli.manage_commands',
    'olt_cli.logs',
    'pop.view',
    'pop.create',
    'pop.edit',
    'pop.delete',
    'pop.restore',
    'pop.maintenance',
    'pop.export',
    'office_assets.view',
    'office_assets.create',
    'office_assets.edit',
    'office_assets.delete',
    'office_assets.loan',
    'office_assets.return',
    'office_assets.view_all_loans',
    'office_assets.export',
    'users.manage',
    'roles.manage',
    'logs.view',
    'approvals.review',
    'backup.manage',
    'settings.manage',
  ];

  const today = new Date();
  const yyyy = today.getFullYear();
  const mm = String(today.getMonth() + 1).padStart(2, '0');
  const dd = String(today.getDate()).padStart(2, '0');
  const todayStr = `${yyyy}-${mm}-${dd}`;
  const curMonthStr = `${yyyy}-${mm}`;

  function createInitialStore() {
    const sampleItems = [
      { id: 1, sku: 'KBL-DC-01', name: 'Kabel Dropcore 1 Core (1000m)', category: 'Kabel Fiber', unit: 'Roll', current_stock: 14, min_stock: 4, price: 780000, notif_mode: 'auto' },
      { id: 2, sku: 'ODP-WALL-8', name: 'ODP Wall Splitter 1:8 SC/UPC', category: 'Perangkat Pasif', unit: 'Unit', current_stock: 22, min_stock: 5, price: 215000, notif_mode: 'auto' },
      { id: 3, sku: 'ONT-ZTE-F609', name: 'ONT Dual Band ZTE F609 v3', category: 'ONT / CPE', unit: 'Unit', current_stock: 3, min_stock: 6, price: 325000, notif_mode: 'auto' },
      { id: 4, sku: 'PC-SCUPC-3M', name: 'Patchcord SC-UPC to SC-UPC 3M', category: 'Aksesoris FO', unit: 'Pcs', current_stock: 65, min_stock: 15, price: 18000, notif_mode: 'auto' },
      { id: 5, sku: 'RTR-MT-750', name: 'MikroTik RB750Gr3 Hex', category: 'Router', unit: 'Unit', current_stock: 0, min_stock: 2, price: 950000, notif_mode: 'auto' },
      { id: 6, sku: 'TNG-BS-7M', name: 'Tiang Besi Jaringan 7 Meter', category: 'Material Lapangan', unit: 'Batang', current_stock: 18, min_stock: 5, price: 485000, notif_mode: 'auto' },
    ];

    const sampleTxs = [
      { id: 101, date: todayStr, item_id: 1, item_name: 'Kabel Dropcore 1 Core (1000m)', sku: 'KBL-DC-01', category: 'Kabel Fiber', unit: 'Roll', type: 'IN', quantity: 4, reason: 'Pembelian Supplier', total_sell_price: 0, notes: 'PO Gudang Pusat', user_name: 'Mode Preview UI' },
      { id: 102, date: todayStr, item_id: 3, item_name: 'ONT Dual Band ZTE F609 v3', sku: 'ONT-ZTE-F609', category: 'ONT / CPE', unit: 'Unit', type: 'IN', quantity: 2, reason: 'Dismantle Pelanggan', total_sell_price: 0, notes: 'Cabut perangkat eks pelanggan', user_name: 'Teknisi Lapangan' },
      { id: 103, date: todayStr, item_id: 2, item_name: 'ODP Wall Splitter 1:8 SC/UPC', sku: 'ODP-WALL-8', category: 'Perangkat Pasif', unit: 'Unit', type: 'OUT', quantity: 3, reason: 'Instalasi Baru', total_sell_price: 0, notes: 'Ekspansi Area Timur', user_name: 'Teknisi Lapangan' },
      { id: 104, date: todayStr, item_id: 4, item_name: 'Patchcord SC-UPC to SC-UPC 3M', sku: 'PC-SCUPC-3M', category: 'Aksesoris FO', unit: 'Pcs', type: 'OUT', quantity: 5, reason: 'Dijual ke Mitra', total_sell_price: 125000, notes: 'Penjualan langsung', user_name: 'Admin Inventory' },
    ];

    const buildFolderSummary = (company, base, inMult) => {
      const monthly = [];
      let running = base;
      for (let i = 1; i <= 12; i++) {
        const mStr = `${yyyy}-${String(i).padStart(2, '0')}`;
        const cIn = i <= today.getMonth() + 1 ? ((i * inMult) % 11) + 4 : 0;
        const cOut = i <= today.getMonth() + 1 ? (i % 3) + 1 : 0;
        const net = cIn - cOut;
        const open = running;
        running = open + net;
        monthly.push({
          month: mStr,
          opening_customers: open,
          customers_in: cIn,
          customers_out: cOut,
          net_growth: net,
          closing_customers: running,
          is_manual: false,
        });
      }
      const curM = monthly[today.getMonth()] || monthly[0];
      return {
        company,
        base_customers: base,
        month_in: curM.customers_in,
        month_out: curM.customers_out,
        current_total_customers: curM.closing_customers,
        monthly_traffic: monthly,
        yearly_traffic: [
          { year: String(yyyy - 2), opening_customers: Math.max(20, base - 95), customers_in: 54, customers_out: 14, net_growth: 40, closing_customers: Math.max(60, base - 55), is_manual: false },
          { year: String(yyyy - 1), opening_customers: Math.max(60, base - 55), customers_in: 68, customers_out: 13, net_growth: 55, closing_customers: base, is_manual: false },
          { year: String(yyyy), opening_customers: base, customers_in: monthly.reduce((s, r) => s + r.customers_in, 0), customers_out: monthly.reduce((s, r) => s + r.customers_out, 0), net_growth: curM.closing_customers - base, closing_customers: curM.closing_customers, is_manual: false },
        ],
        deleted_months: [],
        logs: [
          { id: 1, date: todayStr, type: 'IN', count: 2, category: 'Rumahan / FTTH', customer_info: `${company}-CUST-101 (Contoh)`, user_name: 'Mode Preview UI' },
          { id: 2, date: todayStr, type: 'OUT', count: 1, category: 'Pindah Alamat', customer_info: `${company}-CUST-088 (Contoh)`, user_name: 'Admin Pelanggan' },
        ],
      };
    };

    const mapsState = {
      areas: [
        {
          id: 'area-kota',
          name: 'Area Pusat Kota',
          code: 'KOTA',
          color: '#2563eb',
          polygon: [[-7.662, 109.644], [-7.662, 109.660], [-7.674, 109.660], [-7.674, 109.644]],
        },
        {
          id: 'area-selatan',
          name: 'Area Selatan',
          code: 'SLT',
          color: '#059669',
          polygon: [[-7.674, 109.644], [-7.674, 109.660], [-7.685, 109.660], [-7.685, 109.644]],
        },
      ],
      pops: [
        { id: 'pop-1', code: 'POP-UTAMA', name: 'POP NOC Kebumen', lat: -7.6675, lng: 109.6510, areaId: 'Area Pusat Kota', status: 'Online', address: 'Jl. Pahlawan No. 12' },
        { id: 'pop-2', code: 'POP-SELATAN', name: 'POP Relay Selatan', lat: -7.6780, lng: 109.6555, areaId: 'Area Selatan', status: 'Online', address: 'Jl. Tentara Pelajar' },
      ],
      odcs: [
        { id: 'odc-1', code: 'ODC-KT-01', name: 'ODC Alun-Alun 48C', lat: -7.6688, lng: 109.6538, areaId: 'Area Pusat Kota', capacity: 48, used: 24, status: 'Online' },
        { id: 'odc-2', code: 'ODC-SL-01', name: 'ODC Selatan 24C', lat: -7.6765, lng: 109.6502, areaId: 'Area Selatan', capacity: 24, used: 12, status: 'Online' },
      ],
      odps: [
        { id: 'odp-1', code: 'ODP-KT-01', name: 'ODP Jl. Pemuda 01', lat: -7.6696, lng: 109.6562, areaId: 'Area Pusat Kota', odcCode: 'ODC-KT-01', capacity: 8, usedPorts: 2, status: 'Online' },
        { id: 'odp-2', code: 'ODP-KT-02', name: 'ODP Jl. Merdeka 02', lat: -7.6658, lng: 109.6478, areaId: 'Area Pusat Kota', odcCode: 'ODC-KT-01', capacity: 8, usedPorts: 1, status: 'Online' },
        { id: 'odp-3', code: 'ODP-SL-01', name: 'ODP Selatan 01', lat: -7.6795, lng: 109.6525, areaId: 'Area Selatan', odcCode: 'ODC-SL-01', capacity: 8, usedPorts: 1, status: 'Online' },
      ],
      customers: [
        { id: 'cust-1', code: 'PLG-001', name: 'Budi Santoso', lat: -7.6704, lng: 109.6574, areaId: 'Area Pusat Kota', odpCode: 'ODP-KT-01', portNumber: 1, status: 'Online', rxPower: '-19.4 dBm', packageName: '30 Mbps' },
        { id: 'cust-2', code: 'PLG-002', name: 'Siti Aminah', lat: -7.6689, lng: 109.6578, areaId: 'Area Pusat Kota', odpCode: 'ODP-KT-01', portNumber: 2, status: 'Offline', rxPower: '-33.8 dBm', packageName: '20 Mbps' },
        { id: 'cust-3', code: 'PLG-003', name: 'Warung Maju', lat: -7.6650, lng: 109.6462, areaId: 'Area Pusat Kota', odpCode: 'ODP-KT-02', portNumber: 1, status: 'Online', rxPower: '-21.1 dBm', packageName: '50 Mbps' },
        { id: 'cust-4', code: 'PLG-004', name: 'Rina Wijaya', lat: -7.6808, lng: 109.6538, areaId: 'Area Selatan', odpCode: 'ODP-SL-01', portNumber: 1, status: 'Online', rxPower: '-20.2 dBm', packageName: '20 Mbps' },
      ],
      jointboxes: [
        { id: 'pole-1', code: 'TNG-01', name: 'Tiang Simpang Pemuda', lat: -7.6682, lng: 109.6525, areaId: 'Area Pusat Kota', status: 'Baik' },
        { id: 'pole-2', code: 'TNG-02', name: 'Tiang Simpang Selatan', lat: -7.6742, lng: 109.6528, areaId: 'Area Selatan', status: 'Baik' },
      ],
      cables: [
        { id: 'cbl-bb-1', name: 'BB-POP1-POP2', cableType: 'backbone', cores: 24, color: '#2563eb', fromCode: 'POP-UTAMA', toCode: 'POP-SELATAN', areaId: 'Area Pusat Kota', estLengthM: 1270, points: [[-7.6675, 109.6510], [-7.6742, 109.6528], [-7.6780, 109.6555]] },
        { id: 'cbl-dst-1', name: 'DST-ODC1-ODP1', cableType: 'distribution', cores: 12, color: '#f97316', fromCode: 'ODC-KT-01', toCode: 'ODP-KT-01', areaId: 'Area Pusat Kota', estLengthM: 280, points: [[-7.6688, 109.6538], [-7.6696, 109.6562]] },
        { id: 'cbl-dc-1', name: 'DC-ODP1-PLG1', cableType: 'dropcore', cores: 1, color: '#facc15', fromCode: 'ODP-KT-01', toCode: 'PLG-001', areaId: 'Area Pusat Kota', estLengthM: 160, points: [[-7.6696, 109.6562], [-7.6704, 109.6574]] },
      ],
      olts: [
        {
          id: 'olt-1',
          name: 'OLT Hioso EPON NOC',
          vendor: 'Hioso',
          ip: '192.168.10.2',
          port: 80,
          ponCount: 4,
          areaId: 'Area Pusat Kota',
          status: 'Online',
          lastSyncAt: new Date().toISOString(),
          onus: [
            { pon: '0/1/1', onuId: '1', name: 'PLG-001-Budi', mac: 'AA:BB:CC:11:22:01', rxPowerDbm: -19.4, status: 'Online' },
            { pon: '0/1/1', onuId: '2', name: 'PLG-002-Siti', mac: 'AA:BB:CC:11:22:02', rxPowerDbm: -33.8, status: 'LOS' },
            { pon: '0/1/2', onuId: '1', name: 'PLG-003-WarungMaju', mac: 'AA:BB:CC:11:22:03', rxPowerDbm: -21.1, status: 'Online' },
          ],
        },
      ],
      oltOdcLinks: [{ oltId: 'olt-1', odcCode: 'ODC-KT-01' }],
      customMarkerIcons: {},
      pendingApprovals: [],
      auditLogs: [],
    };

    const popDevices = [
      { id: 1, uid: 'pdev_1', pop_id: 'pop-1', device_name: 'Core Router CCR2004', category: 'Router', vendor: 'MikroTik', model: 'CCR2004-16G-2S+', serial_number: 'MT-CCR2004-991', management_ip: '10.10.1.1', management_port: 8291, inventory_status: 'Active', monitoring_status: 'Online', rack_position: 'Rack A - U2', room: 'Ruang NOC' },
      { id: 2, uid: 'pdev_2', pop_id: 'pop-1', device_name: 'OLT Hioso 4-PON Utama', category: 'OLT', vendor: 'Hioso', model: 'HA7304', serial_number: 'HS-7304-018', management_ip: '192.168.10.2', management_port: 80, inventory_status: 'Active', monitoring_status: 'Online', rack_position: 'Rack A - U4', room: 'Ruang NOC' },
      { id: 3, uid: 'pdev_3', pop_id: 'pop-2', device_name: 'Switch Distribusi 24P', category: 'Switch', vendor: 'Ruijie', model: 'RG-NBS3100', serial_number: 'RJ-3100-442', management_ip: '10.10.2.10', management_port: 80, inventory_status: 'Maintenance', monitoring_status: 'Offline', rack_position: 'Wall Rack 1', room: 'Shelter Selatan' },
      { id: 4, uid: 'pdev_4', pop_id: 'pop-1', device_name: 'UPS Online 3KVA Cadangan', category: 'UPS', vendor: 'APC', model: 'SRT3000XLI', serial_number: 'APC-3000-771', management_ip: '10.10.1.50', management_port: 161, inventory_status: 'Spare', monitoring_status: 'Unknown', rack_position: 'Rack B - Base', room: 'Gudang NOC' },
    ];

    const previewUser = {
      id: 1,
      username: 'preview_admin',
      full_name: 'Mode Preview UI',
      email: 'preview@officesystem.local',
      role: 'superadmin',
      custom_role_name: 'Preview Superadmin',
      workspace_id: 1,
      is_active: true,
      permissions: ALL_PERMISSIONS,
      areas: ['ALL'],
      is_platform_admin: true,
    };

    const roles = [
      { code: 'superadmin', name: 'Super Admin', description: 'Akses penuh seluruh modul & pengaturan sistem', is_system: true, default_permissions: ALL_PERMISSIONS },
      { code: 'supervisor', name: 'Supervisor', description: 'Lihat & edit semua modul termasuk user, tidak bisa hapus/ubah Super Admin', is_system: true, default_permissions: ALL_PERMISSIONS.filter((p) => p !== 'roles.manage') },
      { code: 'admin_inventory', name: 'Admin Inventory', description: 'Kelola stok barang, transaksi & laporan bulanan', is_system: true, default_permissions: ['dashboard.view', 'inventory.view', 'inventory.create', 'inventory.edit', 'inventory.delete', 'inventory.export', 'customers_folder.view', 'customers_folder.edit', 'customers_folder.delete', 'customers_folder.export', 'office_assets.view', 'office_assets.create', 'office_assets.edit', 'office_assets.loan', 'office_assets.return', 'office_assets.view_all_loans', 'office_assets.export', 'logs.view'] },
      { code: 'admin_network', name: 'Admin Network', description: 'Kelola peta ISP Maps, OLT & Inventory POP', is_system: true, default_permissions: ['dashboard.view', ...ALL_PERMISSIONS.filter((p) => p.startsWith('maps.') || p.startsWith('olt.') || p.startsWith('pop.')), 'logs.view'] },
      { code: 'teknisi', name: 'Teknisi Lapangan', description: 'Input mutasi stok & pasang/edit pelanggan area terbatas', is_system: true, default_permissions: ['dashboard.view', 'inventory.view', 'inventory.create', 'inventory.edit', 'inventory.export', 'maps.view', 'maps.customer.edit', 'maps.odp_odc.edit', 'maps.dropcore.edit', 'olt.view', 'olt.sync', 'pop.view', 'pop.maintenance', 'office_assets.view', 'office_assets.loan'] },
      { code: 'staff_gudang', name: 'Staff Gudang', description: 'Kelola mutasi barang masuk & keluar gudang', is_system: true, default_permissions: ['dashboard.view', 'inventory.view', 'inventory.create', 'inventory.edit', 'inventory.export', 'office_assets.view', 'office_assets.create', 'office_assets.edit', 'office_assets.loan', 'office_assets.return', 'office_assets.view_all_loans', 'office_assets.export'] },
      { code: 'admin', name: 'Admin Pelanggan', description: 'Lihat & edit folder pelanggan', is_system: true, default_permissions: ['dashboard.view', 'customers_folder.view', 'customers_folder.edit', 'customers_folder.export', 'office_assets.view', 'office_assets.create', 'office_assets.edit', 'office_assets.loan', 'office_assets.return', 'office_assets.view_all_loans', 'office_assets.export'] },
      { code: 'spesial', name: 'Spesial (Lihat Semua Kecuali User)', description: 'Hanya melihat semua modul kecuali kelola user', is_system: true, default_permissions: ['dashboard.view', 'inventory.view', 'customers_folder.view', 'maps.view', 'olt.view', 'pop.view', 'office_assets.view', 'office_assets.view_all_loans', 'logs.view'] },
      { code: 'viewer', name: 'Viewer (Read-Only)', description: 'Melihat data dan ekspor laporan tanpa ubah data', is_system: true, default_permissions: ['dashboard.view', 'inventory.view', 'inventory.export', 'maps.view', 'maps.export', 'olt.view', 'pop.view', 'pop.export', 'office_assets.view', 'office_assets.export'] },
    ];

    const rolePerm = (code) => roles.find((r) => r.code === code)?.default_permissions || [];
    const users = [
      previewUser,
      { id: 2, username: 'admin_gudang', full_name: 'Rudi Gudang', email: 'gudang@officesystem.local', role: 'admin_inventory', custom_role_name: '', is_active: true, permissions: [], effective_permissions: rolePerm('admin_inventory'), areas: ['ALL'], workspace_id: 1 },
      { id: 3, username: 'teknisi_kota', full_name: 'Andi Teknisi', email: 'andi@officesystem.local', role: 'teknisi', custom_role_name: '', is_active: true, permissions: [], effective_permissions: rolePerm('teknisi'), areas: ['Area Pusat Kota'], workspace_id: 1 },
    ];

    const plans = [
      { id: 1, code: 'starter', name: 'Starter', price_monthly: 0, price_yearly: 0, max_warehouses: 1, max_users: 5, description: 'Uji coba gratis 10 hari penuh', features: ['1 Gudang', 'Maks 5 User', 'Inventory + ISP Maps Terintegrasi'], is_recommended: false },
      { id: 2, code: 'growth', name: 'Growth ISP', price_monthly: 249000, price_yearly: 2390000, max_warehouses: 3, max_users: 20, description: 'Paling populer untuk tim ISP berkembang', features: ['3 Gudang & Multi-Area', 'Maks 20 User + RBAC', 'Monitor OLT & POP Inventory', 'Backup Email Otomatis'], is_recommended: true },
      { id: 3, code: 'enterprise', name: 'Enterprise', price_monthly: 599000, price_yearly: 5750000, max_warehouses: 10, max_users: 100, description: 'Operasional skala besar & multi-cabang', features: ['10 Gudang', '100 User & Custom Role', 'Notifikasi WA & Backup Harian', 'Prioritas Support'], is_recommended: false },
    ];

    const logs = [
      { id: 1, username: 'preview_admin', full_name: 'Mode Preview UI', role: 'superadmin', module: 'system', action_type: 'LOGIN', target: 'Preview HTML/Web', detail: 'Masuk ke Mode Preview UI (data contoh non-produksi)', created_at: new Date().toISOString() },
      { id: 2, username: 'admin_gudang', full_name: 'Rudi Gudang', role: 'admin_inventory', module: 'inventory', action_type: 'EDIT', target: 'KBL-DC-01', detail: 'Menambah 4 Roll Kabel Dropcore 1 Core', created_at: new Date().toISOString() },
      { id: 3, username: 'teknisi_kota', full_name: 'Andi Teknisi', role: 'teknisi', module: 'maps', action_type: 'EDIT', target: 'ODP-KT-01', detail: 'Memetakan 2 pelanggan di Area Pusat Kota', created_at: new Date().toISOString() },
    ];

    return {
      user: previewUser,
      items: sampleItems,
      transactions: sampleTxs,
      gmdp: buildFolderSummary('GMDP', 240, 3),
      genap: buildFolderSummary('GENAP', 165, 2),
      mapsState,
      popDevices,
      roles,
      users,
      deleteRequests: [],
      logs,
      plans,
      backupSchedule: { enabled: true, frequency: 'daily', day_of_week: 1, time_wib: '23:00' },
      waSettings: { enabled: false, wa_numbers: '081234567890', notify_on_zero_only: false, wa_provider: 'fonnte' },
    };
  }

  let store = createInitialStore();
  let origApiFetch = null;
  let active = false;

  function clone(v) {
    return JSON.parse(JSON.stringify(v));
  }

  function buildMonthlyReport(monthStr) {
    const items = store.items.map((it) => {
      const txs = store.transactions.filter((t) => Number(t.item_id) === Number(it.id) && (!monthStr || String(t.date || '').startsWith(monthStr)));
      let regIn = 0;
      let dismIn = 0;
      let installOut = 0;
      let soldOut = 0;
      let dmgOut = 0;
      txs.forEach((t) => {
        const q = Number(t.quantity || 0);
        if (t.type === 'IN') {
          if (/dismantle/i.test(t.reason || '')) dismIn += q;
          else regIn += q;
        } else {
          if (/dijual|jual/i.test(t.reason || '')) soldOut += q;
          else if (/rusak/i.test(t.reason || '')) dmgOut += q;
          else installOut += q;
        }
      });
      const totalIn = regIn + dismIn;
      const totalOut = installOut + soldOut + dmgOut;
      const closing = Number(it.current_stock || 0);
      const opening = Math.max(0, closing - totalIn + totalOut);
      return {
        item_id: it.id,
        sku: it.sku,
        name: it.name,
        category: it.category,
        unit: it.unit,
        opening_stock: opening,
        dismantle_in_count: dismIn,
        total_in: totalIn,
        install_count: installOut,
        sold_count: soldOut,
        damaged_count: dmgOut,
        total_out: totalOut,
        net_change: totalIn - totalOut,
        closing_stock: closing,
      };
    });

    const reasonMap = new Map();
    store.transactions.forEach((t) => {
      const key = `${t.type}:${t.reason}`;
      const cur = reasonMap.get(key) || { type: t.type, reason: t.reason, total_quantity: 0, tx_count: 0 };
      cur.total_quantity += Number(t.quantity || 0);
      cur.tx_count += 1;
      reasonMap.set(key, cur);
    });

    const totals = items.reduce(
      (acc, r) => ({
        opening_stock: acc.opening_stock + r.opening_stock,
        dismantle_in_count: acc.dismantle_in_count + r.dismantle_in_count,
        total_in: acc.total_in + r.total_in,
        install_count: acc.install_count + r.install_count,
        sold_count: acc.sold_count + r.sold_count,
        damaged_count: acc.damaged_count + r.damaged_count,
        total_out: acc.total_out + r.total_out,
        closing_stock: acc.closing_stock + r.closing_stock,
      }),
      { opening_stock: 0, dismantle_in_count: 0, total_in: 0, install_count: 0, sold_count: 0, damaged_count: 0, total_out: 0, closing_stock: 0 }
    );

    return {
      month: monthStr || curMonthStr,
      items,
      reasons: Array.from(reasonMap.values()),
      daily: [{
        date: todayStr,
        tx_count: store.transactions.length,
        total_in: store.transactions.filter((t) => t.type === 'IN').reduce((s, t) => s + Number(t.quantity || 0), 0),
        dismantle_in: store.transactions.filter((t) => t.type === 'IN' && /dismantle/i.test(t.reason || '')).reduce((s, t) => s + Number(t.quantity || 0), 0),
        total_out: store.transactions.filter((t) => t.type === 'OUT').reduce((s, t) => s + Number(t.quantity || 0), 0),
      }],
      totals,
    };
  }

  function buildDashboardSummary() {
    const lowItems = store.items.filter((i) => Number(i.current_stock || 0) <= Number(i.min_stock || 0));
    const totalStock = store.items.reduce((s, i) => s + Number(i.current_stock || 0), 0);
    const totalValue = store.items.reduce((s, i) => s + Number(i.current_stock || 0) * Number(i.price || 0), 0);
    const m = store.mapsState;
    const onlineCust = (m.customers || []).filter((c) => !/offline|los/i.test(c.status || '')).length;
    return {
      ok: true,
      generatedAt: new Date().toISOString(),
      inventory: {
        totalItems: store.items.length,
        totalStock,
        totalValue,
        inToday: 4,
        dismantleToday: 2,
        outToday: 8,
        lowStockCount: lowItems.length,
        lowStockItems: lowItems,
        totalCustomersGmdp: store.gmdp.current_total_customers,
        totalCustomersGenap: store.genap.current_total_customers,
      },
      maps: {
        totalPops: m.pops.length,
        totalOdcs: m.odcs.length,
        totalOdps: m.odps.length,
        totalCustomers: m.customers.length,
        customersOnline: onlineCust,
        customersOffline: m.customers.length - onlineCust,
        totalCables: m.cables.length,
        totalOlts: m.olts.length,
        oltOnline: m.olts.length,
        totalAreas: m.areas.length,
      },
      pop: {
        totalDevices: store.popDevices.length,
        activeDevices: store.popDevices.filter((d) => d.inventory_status === 'Active').length,
        maintenanceDevices: store.popDevices.filter((d) => d.inventory_status === 'Maintenance').length,
        spareDevices: store.popDevices.filter((d) => d.inventory_status === 'Spare').length,
      },
      recentActivities: clone(store.logs),
    };
  }

  async function mockApiFetch(rawUrl, options = {}) {
    const method = String(options.method || 'GET').toUpperCase();
    const [pathOnly, queryStr] = String(rawUrl || '').split('?');
    const params = new URLSearchParams(queryStr || '');
    let body = {};
    if (options.body && typeof options.body === 'string') {
      try { body = JSON.parse(options.body); } catch { body = {}; }
    }

    if (pathOnly === '/api/health') {
      return { ok: true, app: 'Office Management System (Preview)', supabaseConfigured: false, dbReady: false, preview: true };
    }
    if (pathOnly === '/api/auth/me') {
      return { user: clone(store.user), workspace: { id: 1, name: 'Workspace Preview UI', is_active: true }, subscription: { status: 'active', subscription_plans: store.plans[1] } };
    }
    if (pathOnly === '/api/dashboard/summary') return buildDashboardSummary();

    if (pathOnly === '/api/items' && method === 'GET') return clone(store.items);
    if (pathOnly === '/api/items' && method === 'POST') {
      const nextId = Math.max(0, ...store.items.map((i) => i.id)) + 1;
      const item = { id: nextId, sku: body.sku || `SKU-${nextId}`, name: body.name || 'Barang Baru', category: body.category || 'Lainnya', unit: body.unit || 'Pcs', current_stock: Number(body.current_stock || 0), min_stock: Number(body.min_stock || 0), price: Number(body.price || 0), notif_mode: body.notif_mode || 'auto' };
      store.items.unshift(item);
      return clone(item);
    }
    if (/^\/api\/items\/\d+\/notif-mode$/.test(pathOnly)) return { ok: true };
    if (/^\/api\/items\/\d+$/.test(pathOnly) && method === 'PUT') {
      const id = Number(pathOnly.split('/').pop());
      const idx = store.items.findIndex((i) => i.id === id);
      if (idx >= 0) store.items[idx] = { ...store.items[idx], ...body };
      return clone(store.items[idx] || {});
    }
    if (/^\/api\/items\/\d+$/.test(pathOnly) && method === 'DELETE') {
      const id = Number(pathOnly.split('/').pop());
      store.items = store.items.filter((i) => i.id !== id);
      return { ok: true };
    }

    if (pathOnly === '/api/transactions' && method === 'GET') return clone(store.transactions);
    if (pathOnly === '/api/transactions' && method === 'POST') {
      const it = store.items.find((i) => i.id === Number(body.item_id));
      const qty = Number(body.quantity || 1);
      if (it) it.current_stock = body.type === 'IN' ? it.current_stock + qty : Math.max(0, it.current_stock - qty);
      const tx = { id: Date.now(), date: body.date || todayStr, item_id: Number(body.item_id), item_name: it?.name || 'Barang', sku: it?.sku || '-', unit: it?.unit || 'Pcs', type: body.type || 'IN', quantity: qty, reason: body.reason || 'Preview', total_sell_price: Number(body.total_sell_price || 0), notes: body.notes || '', user_name: 'Mode Preview UI' };
      store.transactions.unshift(tx);
      return clone(tx);
    }
    if (/^\/api\/transactions\/\d+$/.test(pathOnly) && method === 'DELETE') {
      const id = Number(pathOnly.split('/').pop());
      store.transactions = store.transactions.filter((t) => t.id !== id);
      return { ok: true };
    }

    if (pathOnly === '/api/reports/monthly') return buildMonthlyReport(params.get('month'));

    const folderCfgMatch = pathOnly === '/api/customer-folders';
    if (folderCfgMatch) {
      store.customerFolders = store.customerFolders || [
        { code: 'GMDP', label: 'Pelanggan GMDP', icon: 'building-2', isSystem: true },
        { code: 'GENAP', label: 'Pelanggan GeNAP', icon: 'network', isSystem: true },
      ];
      if (method === 'POST') {
        const action = String(body?.action || 'rename').toLowerCase();
        const label = String(body?.label || '').trim();
        if (action === 'rename') {
          const code = String(body?.code || '').trim().toUpperCase();
          store.customerFolders = store.customerFolders.map((f) => (f.code === code && label ? { ...f, label } : f));
        } else if (action === 'add' && label) {
          const base = label.replace(/^Pelanggan\s+/i, '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 20) || `CUST_${Date.now().toString().slice(-4)}`;
          let code = base;
          let i = 2;
          while (store.customerFolders.some((f) => f.code === code)) code = `${base.slice(0, 19)}_${i++}`;
          const newF = { code, label, icon: 'folder-kanban', isSystem: false };
          store.customerFolders.push(newF);
          store[code.toLowerCase()] = buildFolderSummary(code, 0, 1);
          return { ok: true, folder: newF, folders: clone(store.customerFolders) };
        }
        return { ok: true, folders: clone(store.customerFolders) };
      }
      return { folders: clone(store.customerFolders) };
    }

    const folderMatch = pathOnly.match(/^\/api\/folder\/([A-Z0-9_-]+)\/(summary|logs|base|monthly-manual|yearly-manual)/i);
    if (folderMatch) {
      const fKey = folderMatch[1].toLowerCase();
      if (!store[fKey]) store[fKey] = buildFolderSummary(folderMatch[1].toUpperCase(), 0, 1);
      if (folderMatch[2] === 'summary') return clone(store[fKey]);
      return { ok: true, ...clone(store[fKey]) };
    }

    if (pathOnly === '/api/state') {
      if (method === 'POST') {
        store.mapsState = { ...store.mapsState, ...(body.state || body.data || body) };
        return { ok: true, updatedAt: new Date().toISOString() };
      }
      return {
        ok: true,
        configured: true,
        updatedAt: new Date().toISOString(),
        state: clone(store.mapsState),
        data: clone(store.mapsState),
        rbac: { role: 'superadmin', uiRole: 'Super Admin', permissions: ALL_PERMISSIONS, areas: ['ALL'], username: 'preview_admin' },
      };
    }

    if (pathOnly === '/api/pop-devices') {
      if (method === 'POST') {
        if (body.action === 'delete' || body.action === 'permanent_delete') {
          store.popDevices = store.popDevices.filter((d) => String(d.id) !== String(body.id) && String(d.uid) !== String(body.uid));
          return { ok: true };
        }
        if (body.action === 'update') {
          store.popDevices = store.popDevices.map((d) => (String(d.id) === String(body.id) ? { ...d, ...body.data } : d));
          return { ok: true };
        }
        const dev = { id: Date.now(), uid: `pdev_${Date.now()}`, ...body.data, ...body };
        store.popDevices.unshift(dev);
        return { ok: true, device: dev };
      }
      return { ok: true, configured: true, tablesReady: true, devices: clone(store.popDevices), maintenance: [], history: [] };
    }

    if (pathOnly === '/api/roles') return { roles: clone(store.roles), allPermissions: ALL_PERMISSIONS };
    const rolePutMatch = pathOnly.match(/^\/api\/roles\/([a-z0-9_]+)$/i);
    if (rolePutMatch && method === 'PUT') {
      const code = rolePutMatch[1].toLowerCase();
      const nextPerms = Array.isArray(body?.default_permissions) ? body.default_permissions : [];
      store.roles = (store.roles || []).map((r) => (r.code === code ? { ...r, default_permissions: nextPerms } : r));
      store.users = (store.users || []).map((u) => {
        if (u.role === code && (!Array.isArray(u.permissions) || u.permissions.length === 0)) {
          return { ...u, effective_permissions: nextPerms };
        }
        return u;
      });
      return { ok: true };
    }
    if (pathOnly === '/api/users') {
      if (method === 'POST') {
        const roleDef = (store.roles || []).find((r) => r.code === body?.role);
        const rawPerms = Array.isArray(body?.permissions) ? body.permissions : [];
        const eff = rawPerms.includes('__NONE__')
          ? []
          : (rawPerms.length > 0 ? rawPerms : (roleDef?.default_permissions || []));
        const newU = {
          id: Date.now(),
          username: body?.username || 'user',
          full_name: body?.full_name || body?.username || 'User',
          email: body?.email || '',
          role: body?.role || 'teknisi',
          custom_role_name: body?.custom_role_name || '',
          areas: body?.areas || ['ALL'],
          is_active: body?.is_active !== false,
          permissions: rawPerms,
          effective_permissions: eff,
        };
        store.users.push(newU);
        return { ok: true, user: newU };
      }
      return { users: clone(store.users), count: store.users.length };
    }
    const userPwMatch = pathOnly.match(/^\/api\/users\/(\d+)\/password$/);
    if (userPwMatch && method === 'PUT') return { ok: true };
    const userIdMatch = pathOnly.match(/^\/api\/users\/(\d+)$/);
    if (userIdMatch) {
      const uid = Number(userIdMatch[1]);
      if (method === 'DELETE') {
        store.users = (store.users || []).filter((u) => Number(u.id) !== uid);
        return { ok: true };
      }
      if (method === 'PUT') {
        store.users = (store.users || []).map((u) => {
          if (Number(u.id) !== uid) return u;
          const nextRole = body?.role || u.role;
          const roleDef = (store.roles || []).find((r) => r.code === nextRole);
          const rawPerms = Array.isArray(body?.permissions) ? body.permissions : (u.permissions || []);
          const eff = nextRole === 'superadmin'
            ? [...ALL_PERMISSIONS]
            : (rawPerms.includes('__NONE__') ? [] : (rawPerms.length > 0 ? rawPerms : (roleDef?.default_permissions || [])));
          return { ...u, ...body, role: nextRole, permissions: rawPerms, effective_permissions: eff };
        });
        return { ok: true };
      }
    }
    if (pathOnly === '/api/delete-requests') return { requests: clone(store.deleteRequests), pending_count: store.deleteRequests.length };
    if (pathOnly === '/api/logs') return clone(store.logs);
    if (pathOnly === '/api/backup/schedule') return clone(store.backupSchedule);
    if (pathOnly === '/api/notifications/whatsapp') return clone(store.waSettings);
    if (pathOnly === '/api/saas/plans') return clone(store.plans);
    if (pathOnly === '/api/saas/public-display') {
      if (method === 'PUT') {
        store.showPublicPlans = body?.show_on_login !== false;
        return { ok: true, show_on_login: store.showPublicPlans };
      }
      return { show_on_login: store.showPublicPlans !== false };
    }
    if (pathOnly === '/api/saas/my-subscription') return { workspace: { id: 1, name: 'Workspace Preview UI', is_active: true }, subscription: { status: 'active', billing_cycle: 'monthly', subscription_plans: store.plans[1] }, payments: [] };
    if (pathOnly.startsWith('/api/olt-management')) {
      if (!store.oltMgmt) {
        store.oltMgmt = {
          brands: [
            { id: 1, name: 'ZTE', code: 'ZTE', manufacturer: 'ZTE Corporation', description: 'OLT ZTE GPON/EPON', status: 'active' },
            { id: 2, name: 'C-DATA', code: 'CDATA', manufacturer: 'C-DATA Technology', description: 'OLT C-DATA FD Series', status: 'active' },
            { id: 3, name: 'Hioso', code: 'HIOSO', manufacturer: 'Hioso / HSGQ', description: 'OLT Hioso & HSGQ Series', status: 'active' },
            { id: 4, name: 'Huawei', code: 'HUAWEI', manufacturer: 'Huawei Technologies', description: 'OLT Huawei MA5600/MA5800', status: 'active' },
            { id: 5, name: 'Fiberhome', code: 'FIBERHOME', manufacturer: 'FiberHome', description: 'OLT Fiberhome AN Series', status: 'active' },
          ],
          models: [],
          firmwareProfiles: [],
          devices: [],
          categories: [
            { id: 1, category_name: 'System Information', description: 'Informasi sistem & uptime', status: 'active' },
            { id: 2, category_name: 'ONU / ONT Information', description: 'Daftar & detail ONU/ONT', status: 'active' },
            { id: 3, category_name: 'Optical Power', description: 'Pembacaan daya optik', status: 'active' },
            { id: 4, category_name: 'Custom Commands', description: 'Perintah kustom', status: 'active' },
          ],
          commands: [],
          executionLogs: [],
          connectionLogs: [],
        };
      }
      const om = store.oltMgmt;
      if (pathOnly === '/api/olt-management/bootstrap') {
        return {
          ...clone(om),
          activeSessions: [],
          stats: { totalOlt: om.devices.length, onlineOlt: 0, offlineOlt: 0, notConnectedOlt: om.devices.length, totalPop: 0, totalBrands: om.brands.length, totalModels: om.models.length, totalCommands: om.commands.length, activeSessionsCount: 0 },
        };
      }
      if (pathOnly.includes('/sessions/') || pathOnly.includes('/test-connection') || pathOnly.includes('/tester/run')) {
        throw new Error('Mode Preview UI tidak menjalankan simulasi CLI. Hubungkan ke server backend OMS untuk koneksi langsung ke perangkat OLT fisik.');
      }
      if (pathOnly === '/api/olt-management/brands' && method === 'POST') {
        const id = Math.max(0, ...om.brands.map((x) => x.id)) + 1;
        om.brands.push({ id, ...body });
        return { brand: { id, ...body } };
      }
      return { ok: true };
    }
    if (pathOnly.startsWith('/api/office-assets')) {
      if (!store.officeAssets) {
        store.officeAssets = {
          categories: [
            { id: 1, name: 'OTDR & OPM', description: 'Alat ukur optik jaringan fiber' },
            { id: 2, name: 'Laptop & Komputer', description: 'Perangkat komputasi kantor' },
            { id: 3, name: 'Tangga & Peralatan Teknisi', description: 'Peralatan kerja lapangan' },
          ],
          assets: [
            { id: 1, asset_code: 'INV-OTDR-01', name: 'OTDR Yokogawa AQ1210', category_id: 1, category_name: 'OTDR & OPM', brand: 'Yokogawa', model: 'AQ1210A', serial_number: 'YK-99210', total_quantity: 4, available_quantity: 3, location: 'Ruang NOC', condition: 'baik', purchase_date: '2025-05-10', description: 'Unit kalibrasi resmi' },
            { id: 2, asset_code: 'INV-LPT-02', name: 'Laptop Teknisi ThinkPad T14', category_id: 2, category_name: 'Laptop & Komputer', brand: 'Lenovo', model: 'T14 Gen 3', serial_number: 'LN-44102', total_quantity: 5, available_quantity: 4, location: 'Kantor Pusat', condition: 'baik', purchase_date: '2025-08-12', description: 'Untuk konfigurasi OLT & Mikrotik' },
            { id: 3, asset_code: 'INV-TNG-03', name: 'Tangga Teleskopik 5.2M', category_id: 3, category_name: 'Tangga & Peralatan Teknisi', brand: 'Krisbow', model: '5.2M', serial_number: '', total_quantity: 6, available_quantity: 6, location: 'Gudang', condition: 'baik', purchase_date: '2025-01-20', description: '' },
          ],
          loans: [
            {
              id: 1, loan_number: 'LN-PREVIEW-001', borrower_user_id: 1, borrower_name: 'Teknisi Lapangan',
              loan_date: todayStr, due_date: todayStr, purpose: 'Pengecekan jalur ODP Timur', status: 'dipinjam', approved_by_name: 'Mode Preview UI',
              items: [{ id: 1, loan_id: 1, asset_id: 1, asset_code_snapshot: 'INV-OTDR-01', asset_name_snapshot: 'OTDR Yokogawa AQ1210', quantity: 1, returned_quantity: 0 }],
            },
          ],
          logs: [
            { id: 1, asset_id: 1, user_name: 'Mode Preview UI', activity_type: 'LOAN_CREATE', description: 'Peminjaman LN-PREVIEW-001: 1 unit OTDR Yokogawa AQ1210', created_at: new Date().toISOString() },
          ],
        };
      }
      const oa = store.officeAssets;
      if (pathOnly === '/api/office-assets/bootstrap') {
        const totalUnits = oa.assets.reduce((s, a) => s + Number(a.total_quantity || 0), 0);
        const availableUnits = oa.assets.filter((a) => a.condition === 'baik').reduce((s, a) => s + Number(a.available_quantity || 0), 0);
        const active = oa.loans.filter((l) => l.status !== 'dikembalikan');
        const borrowedUnits = active.reduce((s, l) => s + l.items.reduce((x, it) => x + (it.quantity - it.returned_quantity), 0), 0);
        return {
          categories: clone(oa.categories),
          assets: clone(oa.assets),
          loans: clone(oa.loans),
          activityLogs: clone(oa.logs),
          users: [{ id: 1, username: 'preview', full_name: 'Mode Preview UI', role: 'superadmin' }],
          stats: {
            totalUnits,
            availableUnits,
            borrowedUnits,
            overdueCount: active.filter((l) => l.status === 'terlambat').length,
            conditionSummary: { baik: totalUnits, rusak: 0, perbaikan: 0, hilang: 0 },
            monthlyLoans: [{ month: curMonthStr, count: oa.loans.length }],
          },
        };
      }
      if (pathOnly === '/api/office-assets/reports') {
        const sp = new URL('http://x' + url).searchParams;
        const rt = sp.get('reportType') || 'all_assets';
        const catId = sp.get('categoryId') ? Number(sp.get('categoryId')) : null;
        const loc = String(sp.get('location') || '').trim().toLowerCase();
        const startD = String(sp.get('startDate') || '').slice(0, 10);
        const endD = String(sp.get('endDate') || '').slice(0, 10);
        let assets = oa.assets.slice();
        if (catId) assets = assets.filter((a) => Number(a.category_id) === catId);
        if (loc) assets = assets.filter((a) => String(a.location || '').toLowerCase().includes(loc));
        const inPer = (d) => (!startD || String(d || '').slice(0, 10) >= startD) && (!endD || String(d || '').slice(0, 10) <= endD);
        let rows = assets;
        if (rt === 'available_assets') rows = assets.filter((a) => a.condition === 'baik' && Number(a.available_quantity || 0) > 0);
        else if (rt === 'damaged_assets') rows = assets.filter((a) => a.condition !== 'baik');
        else if (rt === 'borrowed_assets') rows = oa.loans.filter((l) => l.status !== 'dikembalikan' && inPer(l.loan_date));
        else if (rt === 'overdue_assets') rows = oa.loans.filter((l) => l.status === 'terlambat' && inPer(l.loan_date));
        else if (rt === 'loans_by_employee' || rt === 'return_history') rows = oa.loans.filter((l) => inPer(l.loan_date));
        return { reportType: rt, rows: clone(rows) };
      }
      if (pathOnly === '/api/office-assets/assets' && method === 'POST') {
        const nextId = Math.max(0, ...oa.assets.map((x) => x.id)) + 1;
        const cat = oa.categories.find((c) => Number(c.id) === Number(body?.category_id));
        const created = { id: nextId, ...body, category_name: cat?.name || 'Lainnya', available_quantity: body?.condition === 'baik' ? Number(body?.total_quantity || 1) : 0 };
        oa.assets.unshift(created);
        oa.logs.unshift({ id: Date.now(), asset_id: nextId, user_name: 'Mode Preview UI', activity_type: 'ASSET_CREATE', description: `Tambah peralatan ${created.name} (${created.asset_code})`, created_at: new Date().toISOString() });
        return { asset: clone(created) };
      }
      if (pathOnly.startsWith('/api/office-assets/assets/')) {
        const aid = Number(pathOnly.split('/').pop());
        const found = oa.assets.find((x) => x.id === aid);
        if (method === 'GET') {
          const loanHistory = [];
          oa.loans.forEach((l) => {
            (l.items || []).forEach((it) => {
              if (Number(it.asset_id) === aid) loanHistory.push({ ...it, loan: l });
            });
          });
          return { asset: clone(found), activityLogs: clone(oa.logs.filter((l) => Number(l.asset_id) === aid)), loanHistory: clone(loanHistory) };
        }
        if (method === 'PUT' && found) {
          const borrowed = Math.max(0, Number(found.total_quantity || 0) - Number(found.available_quantity || 0));
          const cat = oa.categories.find((c) => Number(c.id) === Number(body?.category_id));
          Object.assign(found, body);
          if (cat) found.category_name = cat.name;
          found.available_quantity = found.condition === 'baik' ? Math.max(0, Number(found.total_quantity || 0) - borrowed) : 0;
          oa.logs.unshift({ id: Date.now(), asset_id: aid, user_name: 'Mode Preview UI', activity_type: 'ASSET_UPDATE', description: `Update peralatan ${found.name} (${found.asset_code})`, created_at: new Date().toISOString() });
          return { asset: clone(found) };
        }
        if (method === 'DELETE') {
          const hasTx = oa.loans.some((l) => (l.items || []).some((it) => Number(it.asset_id) === aid));
          if (hasTx) throw new Error('Barang sudah memiliki riwayat transaksi peminjaman dan tidak dapat dihapus.');
          oa.assets = oa.assets.filter((x) => x.id !== aid);
          return { ok: true };
        }
      }
      if (pathOnly === '/api/office-assets/loans' && method === 'POST') {
        const asset = oa.assets.find((x) => x.id === Number(body?.asset_id));
        const qty = Number(body?.quantity || 1);
        if (!asset || asset.condition !== 'baik' || asset.available_quantity < qty) {
          throw new Error('Stok barang tersedia tidak mencukupi untuk dipinjam.');
        }
        asset.available_quantity -= qty;
        const lid = Math.max(0, ...oa.loans.map((x) => x.id)) + 1;
        const ln = `LN-PREVIEW-${String(lid).padStart(3, '0')}`;
        oa.loans.unshift({
          id: lid, loan_number: ln, borrower_user_id: body.borrower_user_id, borrower_name: body.borrower_name || 'Teknisi',
          loan_date: body.loan_date, due_date: body.due_date, purpose: body.purpose, status: 'dipinjam', approved_by_name: 'Mode Preview UI',
          items: [{ id: lid * 10, loan_id: lid, asset_id: asset.id, asset_code_snapshot: asset.asset_code, asset_name_snapshot: asset.name, quantity: qty, returned_quantity: 0 }],
        });
        oa.logs.unshift({ id: Date.now(), asset_id: asset.id, user_name: 'Mode Preview UI', activity_type: 'LOAN_CREATE', description: `Peminjaman ${ln}: ${qty} unit ${asset.name}`, created_at: new Date().toISOString() });
        return { loan_id: lid, loan_number: ln };
      }
      if (pathOnly.endsWith('/return') && method === 'POST') {
        const lid = Number(pathOnly.split('/')[4]);
        const loan = oa.loans.find((x) => x.id === lid);
        const it = loan?.items?.find((x) => x.id === Number(body?.loan_item_id));
        if (loan && it) {
          const rQty = Number(body?.return_quantity || 1);
          it.returned_quantity += rQty;
          loan.status = it.returned_quantity >= it.quantity ? 'dikembalikan' : 'sebagian_kembali';
          const asset = oa.assets.find((x) => x.id === it.asset_id);
          if (asset) {
            if (body?.return_condition === 'baik') {
              asset.available_quantity = Math.min(asset.total_quantity, asset.available_quantity + rQty);
            } else if (asset.total_quantity <= rQty) {
              asset.condition = body.return_condition;
            }
          }
          oa.logs.unshift({ id: Date.now(), asset_id: it.asset_id, user_name: 'Mode Preview UI', activity_type: 'LOAN_RETURN', description: `Pengembalian ${loan.loan_number}: ${rQty} unit ${it.asset_name_snapshot} (${body?.return_condition})`, created_at: new Date().toISOString() });
        }
        return { ok: true };
      }
      if (pathOnly === '/api/office-assets/categories' && method === 'POST') {
        const cid = Math.max(0, ...oa.categories.map((x) => x.id)) + 1;
        const created = { id: cid, name: body?.name || '', description: body?.description || '' };
        oa.categories.push(created);
        return { category: clone(created) };
      }
      if (pathOnly.startsWith('/api/office-assets/categories/')) {
        const cid = Number(pathOnly.split('/').pop());
        const found = oa.categories.find((c) => Number(c.id) === cid);
        if (method === 'PUT' && found) {
          found.name = body?.name || found.name;
          found.description = body?.description ?? found.description;
          oa.assets.forEach((a) => { if (Number(a.category_id) === cid) a.category_name = found.name; });
          return { category: clone(found) };
        }
        if (method === 'DELETE') {
          if (oa.assets.some((a) => Number(a.category_id) === cid)) {
            throw new Error('Kategori masih digunakan oleh data peralatan.');
          }
          oa.categories = oa.categories.filter((c) => Number(c.id) !== cid);
          return { ok: true };
        }
      }
      return { ok: true };
    }
    if (pathOnly === '/api/admin/saas/stats') return { totalWorkspaces: 3, activeSubscriptions: 2, pendingPayments: 0, totalRevenue: 498000 };
    if (pathOnly === '/api/admin/saas/customers') return [{ id: 1, name: 'Workspace Preview UI', owner_email: 'preview@officesystem.local', is_active: true, plan_name: 'Growth ISP' }];
    if (pathOnly === '/api/admin/saas/payments') return [];
    if (pathOnly === '/api/admin/saas/plans') {
      if (method === 'POST') {
        const nextId = Math.max(0, ...store.plans.map((p) => Number(p.id) || 0)) + 1;
        const created = { id: nextId, ...body, is_active: body?.is_active !== false };
        store.plans.push(created);
        return { ok: true, plan: clone(created) };
      }
      return clone(store.plans);
    }
    if (pathOnly.startsWith('/api/admin/saas/plans/')) {
      const planId = Number(pathOnly.split('/').pop());
      if (method === 'PUT') {
        const idx = store.plans.findIndex((p) => Number(p.id) === planId);
        if (idx >= 0) store.plans[idx] = { ...store.plans[idx], ...body };
        return { ok: true, plan: clone(store.plans[idx] || null) };
      }
      if (method === 'DELETE') {
        store.plans = store.plans.filter((p) => Number(p.id) !== planId);
        return { ok: true, message: 'Paket berhasil dihapus' };
      }
    }
    if (pathOnly === '/api/database/export' || pathOnly === '/api/backup/full-export') {
      return {
        exported_at: new Date().toISOString(),
        preview: true,
        inventory_db: { items: store.items, transactions: store.transactions },
        items: store.items,
        transactions: store.transactions,
        maps: store.mapsState,
      };
    }
    if (pathOnly === '/api/maps/import-backup' && method === 'POST') {
      const incoming = body?.backup || body || {};
      const keys = ['pops', 'odcs', 'odps', 'customers', 'cables', 'poles', 'jointboxes', 'olts', 'areas'];
      if (body?.mode === 'replace') {
        store.mapsState = { ...store.mapsState, ...incoming };
      } else {
        keys.forEach((k) => {
          const curArr = Array.isArray(store.mapsState[k]) ? store.mapsState[k] : [];
          const incArr = Array.isArray(incoming[k]) ? incoming[k] : [];
          if (!incArr.length) return;
          const byId = new Map(curArr.map((item) => [String(item?.id || item?.code || Math.random()), item]));
          incArr.forEach((item) => {
            const key = String(item?.id || item?.code || `${k}-${Math.random()}`);
            byId.set(key, { ...(byId.get(key) || {}), ...item });
          });
          store.mapsState[k] = Array.from(byId.values());
        });
      }
      return {
        ok: true,
        stats: {
          customers: { total: (store.mapsState.customers || []).length },
          odps: { total: (store.mapsState.odps || []).length },
        },
      };
    }
    if (pathOnly === '/api/database/import-merge' && method === 'POST') {
      const inv = body?.inventory_db || body?.inventory || body || {};
      const existingSkus = new Set((store.items || []).map((x) => String(x.sku || '').toUpperCase()));
      let addedItems = 0;
      let skippedItems = 0;
      (Array.isArray(inv.items) ? inv.items : []).forEach((it) => {
        const sku = String(it?.sku || '').trim().toUpperCase();
        if (!sku || !it?.name || existingSkus.has(sku)) {
          skippedItems++;
          return;
        }
        existingSkus.add(sku);
        store.items.push({ id: Date.now() + addedItems, ...it, sku });
        addedItems++;
      });
      const addedTxs = Array.isArray(inv.transactions) ? inv.transactions.length : 0;
      return {
        ok: true,
        added_items: addedItems,
        skipped_items: skippedItems,
        added_transactions: addedTxs,
        skipped_transactions: 0,
        added_customer_logs: 0,
      };
    }

    return { ok: true, message: 'Aksi disimulasikan di Mode Preview UI (data contoh lokal).' };
  }

  function hasPreviewQuery() {
    try {
      const qs = new URLSearchParams(global.location.search || '');
      return qs.get('preview') === '1' || global.location.hash === '#preview';
    } catch {
      return false;
    }
  }

  function isActive() {
    try {
      return active || sessionStorage.getItem(PREVIEW_FLAG_KEY) === '1';
    } catch {
      return active;
    }
  }

  function enable() {
    active = true;
    store = createInitialStore();
    try {
      sessionStorage.setItem(PREVIEW_FLAG_KEY, '1');
    } catch {}

    if (!origApiFetch && OMS.api && typeof OMS.api.apiFetch === 'function') {
      origApiFetch = OMS.api.apiFetch;
    }
    if (OMS.api) {
      OMS.api.apiFetch = mockApiFetch;
    }
    if (OMS.auth && typeof OMS.auth.setSession === 'function') {
      OMS.auth.setSession({
        token: 'preview-ui-token',
        user: clone(store.user),
        workspace: { id: 1, name: 'Workspace Preview UI', is_active: true },
        subscription: { status: 'active', subscription_plans: store.plans[1] },
      });
    }
    document.getElementById('preview-mode-pill')?.classList.remove('hidden');
    document.getElementById('btn-exit-preview-mode')?.classList.remove('hidden');
  }

  function disable() {
    active = false;
    try {
      sessionStorage.removeItem(PREVIEW_FLAG_KEY);
      if (hasPreviewQuery() && global.history && typeof global.history.replaceState === 'function') {
        const cleanUrl = `${global.location.pathname || ''}`;
        global.history.replaceState(null, '', cleanUrl || './index.html');
      }
    } catch {}

    if (origApiFetch && OMS.api) {
      OMS.api.apiFetch = origApiFetch;
    }
    document.getElementById('preview-mode-pill')?.classList.add('hidden');
    document.getElementById('btn-exit-preview-mode')?.classList.add('hidden');
  }

  OMS.preview = {
    hasPreviewQuery,
    isFileProtocol: () => global.location.protocol === 'file:',
    isActive,
    enable,
    disable,
    getPlans: () => clone(store.plans),
  };
})(window);
