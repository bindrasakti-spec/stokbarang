const {
  normalizeRole,
  hasPermission,
  hasAnyPermission,
  canEditInventoryStock,
  canEditCustomersFolder
} = require('../config/permissions');

function requirePermission(perm) {
  return (req, res, next) => {
    if (!req.user || !hasPermission(req.user, perm)) {
      return res.status(403).json({
        error: `Akses ditolak: Izin "${perm}" diperlukan untuk tindakan ini.`
      });
    }
    next();
  };
}

function requireAnyPermission(perms = []) {
  return (req, res, next) => {
    if (!req.user || !hasAnyPermission(req.user, perms)) {
      return res.status(403).json({
        error: 'Akses ditolak: Anda tidak memiliki hak akses untuk fitur ini.'
      });
    }
    next();
  };
}

function requireSuperadmin(req, res, next) {
  if (!req.user || normalizeRole(req.user.role) !== 'superadmin') {
    return res.status(403).json({ error: 'Akses ditolak. Fitur ini hanya untuk Super Admin.' });
  }
  next();
}

function requireLogAccess(req, res, next) {
  if (!req.user || !hasPermission(req.user, 'logs.view')) {
    return res.status(403).json({ error: 'Akses ditolak. Log aktivitas hanya untuk role berizin.' });
  }
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user || !canEditInventoryStock(req.user)) {
    return res.status(403).json({ error: 'Akses ditolak untuk pengelolaan Stok Barang.' });
  }
  next();
}

function requireCustomersFolderEdit(req, res, next) {
  if (!req.user || !canEditCustomersFolder(req.user)) {
    return res.status(403).json({ error: 'Akses ditolak untuk mengubah folder pelanggan GMDP/GENAP.' });
  }
  next();
}

module.exports = {
  requirePermission,
  requireAnyPermission,
  requireSuperadmin,
  requireLogAccess,
  requireAdmin,
  requireCustomersFolderEdit
};
