/**
 * Pusat definisi Role & Permission RBAC untuk Office Management System.
 * Memetakan role existing Inventory (superadmin, admin, teknisi, spesial, viewer)
 * dan role existing ISP Maps (Owner, Supervisor, Teknisi) ke sistem terpusat.
 */

const ALL_PERMISSIONS = [
  // Dashboard & Global
  'dashboard.view',
  // Inventory Management
  'inventory.view',
  'inventory.create',
  'inventory.edit',
  'inventory.delete',
  'inventory.export',
  'inventory.reasons',
  // Pelanggan GMDP / GENAP (Folder Terpisah)
  'customers_folder.view',
  'customers_folder.edit',
  'customers_folder.delete',
  'customers_folder.export',
  // ISP Maps & GIS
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
  // OLT & POP Device Inventory
  'olt.view',
  'olt.sync',
  'olt.manage',
  // OLT CLI Management & Multi-Vendor Integration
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
  // Inventaris Peralatan Kantor (Office Assets & Equipment)
  'office_assets.view',
  'office_assets.create',
  'office_assets.edit',
  'office_assets.delete',
  'office_assets.loan',
  'office_assets.return',
  'office_assets.view_all_loans',
  'office_assets.export',
  // Management & System
  'users.manage',
  'roles.manage',
  'logs.view',
  'approvals.review',
  'backup.manage',
  'settings.manage'
];

const ROLE_DEFINITIONS = {
  superadmin: {
    code: 'superadmin',
    name: 'Super Admin',
    description: 'Akses penuh seluruh modul (Inventory, ISP Maps, POP, OLT, User, Role & Pengaturan Sistem).',
    permissions: [...ALL_PERMISSIONS]
  },
  admin_inventory: {
    code: 'admin_inventory',
    name: 'Admin Inventory',
    description: 'Mengelola Master Barang, Stok Masuk/Keluar, Resume Bulanan, Export, dan Folder Pelanggan.',
    permissions: [
      'dashboard.view',
      'inventory.view',
      'inventory.create',
      'inventory.edit',
      'inventory.delete',
      'inventory.export',
      'customers_folder.view',
      'customers_folder.edit',
      'customers_folder.delete',
      'customers_folder.export',
      'office_assets.view',
      'office_assets.create',
      'office_assets.edit',
      'office_assets.loan',
      'office_assets.return',
      'office_assets.view_all_loans',
      'office_assets.export',
      'logs.view'
    ]
  },
  admin_network: {
    code: 'admin_network',
    name: 'Admin Network',
    description: 'Mengelola ISP Maps, Scope Wilayah, Data Aset, OLT, Inventory POP, Import/Export GIS.',
    permissions: [
      'dashboard.view',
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
      'logs.view'
    ]
  },
  teknisi: {
    code: 'teknisi',
    name: 'Teknisi',
    description: 'Mengakses Stok Barang harian serta ISP Maps sesuai area tugas (Pelanggan, ODP, ODC, DropCore, Maintenance POP).',
    permissions: [
      'dashboard.view',
      'inventory.view',
      'inventory.create',
      'inventory.edit',
      'inventory.export',
      'maps.view',
      'maps.customer.edit',
      'maps.odp_odc.edit',
      'maps.dropcore.edit',
      'olt.view',
      'olt.sync',
      'olt_cli.view',
      'olt_cli.terminal',
      'olt_cli.execute',
      'pop.view',
      'pop.maintenance',
      'office_assets.view',
      'office_assets.loan'
    ]
  },
  staff_gudang: {
    code: 'staff_gudang',
    name: 'Staff Gudang',
    description: 'Mengelola mutasi barang masuk & keluar gudang, pantau stok minimum, dan export laporan stok.',
    permissions: [
      'dashboard.view',
      'inventory.view',
      'inventory.create',
      'inventory.edit',
      'inventory.export',
      'office_assets.view',
      'office_assets.create',
      'office_assets.edit',
      'office_assets.loan',
      'office_assets.return',
      'office_assets.view_all_loans',
      'office_assets.export'
    ]
  },
  admin: {
    code: 'admin',
    name: 'Admin Pelanggan',
    description: 'Melihat & mengedit folder data pelanggan.',
    permissions: [
      'dashboard.view',
      'customers_folder.view',
      'customers_folder.edit',
      'customers_folder.export',
      'office_assets.view',
      'office_assets.create',
      'office_assets.edit',
      'office_assets.loan',
      'office_assets.return',
      'office_assets.view_all_loans',
      'office_assets.export'
    ]
  },
  supervisor: {
    code: 'supervisor',
    name: 'Supervisor',
    description: 'Melihat dan mengedit seluruh modul serta kelola akun pengguna, namun tidak dapat menghapus atau mengubah akun Super Admin.',
    permissions: ALL_PERMISSIONS.filter((p) => p !== 'roles.manage')
  },
  spesial: {
    code: 'spesial',
    name: 'Spesial (Lihat Semua Kecuali User)',
    description: 'Hanya melihat seluruh modul operasional (Inventory, Pelanggan, Maps, OLT, POP, Log) tanpa akses kelola user.',
    permissions: [
      'dashboard.view',
      'inventory.view',
      'customers_folder.view',
      'maps.view',
      'olt.view',
      'olt_cli.view',
      'olt_cli.logs',
      'pop.view',
      'office_assets.view',
      'office_assets.view_all_loans',
      'logs.view'
    ]
  },
  viewer: {
    code: 'viewer',
    name: 'Viewer (Read-Only & Export)',
    description: 'Hanya melihat data Inventory & Peta Jaringan serta melakukan export laporan.',
    permissions: [
      'dashboard.view',
      'inventory.view',
      'inventory.export',
      'maps.view',
      'maps.export',
      'olt.view',
      'olt_cli.view',
      'pop.view',
      'pop.export',
      'office_assets.view',
      'office_assets.export'
    ]
  }
};

function normalizeRole(role) {
  const r = String(role || 'teknisi').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (r === 'owner' || r === 'super_admin') return 'superadmin';
  if (r === 'staff') return 'staff_gudang';
  if (Object.prototype.hasOwnProperty.call(ROLE_DEFINITIONS, r)) return r;
  return 'teknisi';
}

function getDefaultPermissionsForRole(role, roleOverridesMap = null) {
  const norm = normalizeRole(role);
  if (roleOverridesMap && Array.isArray(roleOverridesMap[norm])) {
    return [...new Set(roleOverridesMap[norm].filter((p) => ALL_PERMISSIONS.includes(p)))];
  }
  const def = ROLE_DEFINITIONS[norm] || ROLE_DEFINITIONS.teknisi;
  return [...def.permissions];
}

function getEffectivePermissions(user, roleOverridesMap = null) {
  if (!user) return [];
  const norm = normalizeRole(user.role);
  if (norm === 'superadmin') return [...ALL_PERMISSIONS];
  if (user._permissionsResolved === true) {
    return Array.isArray(user.permissions)
      ? [...new Set(user.permissions.filter((p) => ALL_PERMISSIONS.includes(p)))]
      : [];
  }
  if (Array.isArray(user.permissions) && user.permissions.includes('__NONE__')) {
    return [];
  }
  const explicit = Array.isArray(user.permissions) ? user.permissions.filter((p) => ALL_PERMISSIONS.includes(p)) : [];
  if (explicit.length > 0) {
    return [...new Set(explicit)];
  }
  return getDefaultPermissionsForRole(norm, roleOverridesMap);
}

function hasPermission(user, perm, roleOverridesMap = null) {
  if (!user) return false;
  if (normalizeRole(user.role) === 'superadmin') return true;
  return getEffectivePermissions(user, roleOverridesMap).includes(perm);
}

function hasAnyPermission(user, perms = [], roleOverridesMap = null) {
  if (!user) return false;
  if (normalizeRole(user.role) === 'superadmin') return true;
  const eff = new Set(getEffectivePermissions(user, roleOverridesMap));
  return perms.some((p) => eff.has(p));
}

function getAllowedAreas(user) {
  if (!user) return [];
  const norm = normalizeRole(user.role);
  if (norm === 'superadmin' || norm === 'spesial') return null; // null = semua wilayah
  const areas = Array.isArray(user.areas) ? user.areas.map((a) => String(a || '').trim()).filter(Boolean) : [];
  if (areas.length === 0 || areas.includes('ALL')) return null;
  return areas;
}

function toBnmUiRole(role) {
  const norm = normalizeRole(role);
  if (norm === 'superadmin') return 'owner';
  if (norm === 'supervisor' || norm === 'admin_network' || norm === 'spesial') return 'supervisor';
  return 'teknisi';
}

function needsDeleteApproval(user) {
  const norm = normalizeRole(user && user.role);
  if (norm === 'superadmin' || norm === 'supervisor' || norm === 'admin_inventory' || norm === 'admin_network') {
    return false;
  }
  return norm === 'teknisi' || norm === 'admin' || norm === 'staff_gudang';
}

function canEditInventoryStock(user) {
  return hasAnyPermission(user, ['inventory.create', 'inventory.edit']);
}

function canEditCustomersFolder(user) {
  return hasPermission(user, 'customers_folder.edit');
}

function mapLegacyBnmPermissions(legacyPerms = [], legacyRole = 'Teknisi') {
  const norm = normalizeRole(legacyRole);
  const base = new Set(getDefaultPermissionsForRole(norm));
  if (!Array.isArray(legacyPerms)) return [...base];
  const permSet = new Set(legacyPerms.map((p) => String(p || '').trim()));
  if (permSet.has('data.import')) base.add('maps.import');
  if (permSet.has('data.export')) base.add('maps.export');
  if (permSet.has('odp.edit') || permSet.has('odp_odc.edit')) base.add('maps.odp_odc.edit');
  if (permSet.has('customer.edit') || permSet.has('customer.add_edit')) base.add('maps.customer.edit');
  if (permSet.has('dropcore.edit')) base.add('maps.dropcore.edit');
  if (permSet.has('olt.manage')) base.add('olt.manage');
  if (permSet.has('area.manage')) base.add('maps.area.manage');
  if (permSet.has('audit.view')) base.add('logs.view');
  if (permSet.has('map.full')) {
    base.add('maps.backbone.edit');
    base.add('maps.delete');
    base.add('maps.icons');
    base.add('approvals.review');
  }
  return [...base];
}

function canViewDeviceSecrets(user) {
  const r = normalizeRole(user && user.role);
  return r === 'superadmin' || r === 'supervisor';
}

module.exports = {
  ALL_PERMISSIONS,
  ROLE_DEFINITIONS,
  normalizeRole,
  getDefaultPermissionsForRole,
  getEffectivePermissions,
  hasPermission,
  hasAnyPermission,
  getAllowedAreas,
  toBnmUiRole,
  needsDeleteApproval,
  canEditInventoryStock,
  canEditCustomersFolder,
  canViewDeviceSecrets,
  mapLegacyBnmPermissions
};
