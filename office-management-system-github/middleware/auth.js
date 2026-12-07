'use strict';

const jwt = require('jsonwebtoken');
const { getJwtSecret } = require('../config/env');
const {
  getEffectivePermissions,
  getAllowedAreas,
  normalizeRole,
} = require('../config/permissions');
const {
  supabase,
  isSupabaseConfigured,
  getRoleOverridesMap,
} = require('../services/supabase.service');

const JWT_SECRET = getJwtSecret();

function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

// Rate limiter untuk login & register (proteksi brute-force)
const authRateMap = new Map();
function authRateLimiter(req, res, next) {
  const ip = req.ip || req.headers['x-forwarded-for'] || 'unknown';
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const maxAttempts = 20;
  const entry = authRateMap.get(ip) || { count: 0, resetAt: now + windowMs };
  if (now > entry.resetAt) {
    entry.count = 0;
    entry.resetAt = now + windowMs;
  }
  entry.count += 1;
  authRateMap.set(ip, entry);
  if (authRateMap.size > 2000) authRateMap.clear();

  if (entry.count > maxAttempts) {
    return res.status(429).json({
      error: 'Terlalu banyak percobaan login/daftar dari IP ini. Silakan coba lagi dalam 15 menit.',
    });
  }
  next();
}

function authenticateToken(req, res, next) {
  const authHeader = req.headers.authorization;
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) {
    return res.status(401).json({ error: 'Sesi login tidak ditemukan. Silakan login kembali.' });
  }
  jwt.verify(token, JWT_SECRET, async (err, decoded) => {
    if (err || !decoded) {
      return res.status(401).json({
        error: 'Token tidak valid atau telah berakhir. Silakan login kembali.',
        code: 'TOKEN_EXPIRED',
      });
    }
    if (decoded.is_active === false) {
      return res.status(403).json({ error: 'Akun Anda sedang dinonaktifkan oleh Superadmin.' });
    }

    // Jika Supabase aktif dan token punya user id, hidrasi role, permissions override, & area scope terkini dari DB
    if (isSupabaseConfigured && supabase && decoded.id) {
      try {
        const [{ data: userRow }, roleOverrides] = await Promise.all([
          supabase
            .from('users')
            .select('id, username, full_name, role, workspace_id, permissions, areas, is_active, custom_role_name')
            .eq('id', decoded.id)
            .maybeSingle(),
          getRoleOverridesMap(),
        ]);

        if (!userRow) {
          return res.status(401).json({ error: 'Akun pengguna tidak ditemukan. Silakan login ulang.' });
        }
        if (userRow.is_active === false) {
          return res.status(403).json({ error: 'Akun Anda sedang dinonaktifkan oleh Superadmin.' });
        }

        const effectivePerms = getEffectivePermissions(userRow, roleOverrides);
        const allowedAreas = getAllowedAreas(userRow);
        req.user = {
          id: userRow.id,
          username: userRow.username,
          full_name: userRow.full_name || userRow.username,
          role: normalizeRole(userRow.role),
          raw_role: userRow.role,
          custom_role_name: userRow.custom_role_name || '',
          workspace_id: userRow.workspace_id || 1,
          permissions: effectivePerms,
          _permissionsResolved: true,
          areas: allowedAreas || ['ALL'],
          is_active: true,
        };
        return next();
      } catch {
        // Fallback ke klaim JWT jika query gagal sesaat
      }
    }

    req.user = {
      ...decoded,
      role: normalizeRole(decoded.role),
      permissions: getEffectivePermissions(decoded),
      areas: Array.isArray(decoded.areas) ? decoded.areas : ['ALL'],
    };
    next();
  });
}

let lastLogCleanupAt = 0;
const LOG_RETENTION_MONTHS = 2;
const LOG_CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;
const PROTECTED_LOG_TARGETS = ['ITEM_NOTIF_PREFS', 'BACKUP_EMAIL_SCHEDULE', 'WA_LOW_STOCK_SETTINGS', 'DELETE_REQUEST'];

async function cleanupOldActivityLogs(force = false) {
  if (!isSupabaseConfigured || !supabase) return;
  const now = Date.now();
  if (!force && now - lastLogCleanupAt < LOG_CLEANUP_INTERVAL_MS) return;
  lastLogCleanupAt = now;
  try {
    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - LOG_RETENTION_MONTHS);
    await supabase
      .from('activity_logs')
      .delete()
      .lt('created_at', cutoff.toISOString())
      .not('target', 'in', `(${PROTECTED_LOG_TARGETS.join(',')})`);
  } catch {
    // Non-fatal cleanup
  }
}

const VALID_LOG_ACTIONS = new Set(['LOGIN', 'EDIT', 'EXPORT', 'APPROVAL', 'SYNC', 'SYSTEM']);

async function writeActivityLog({ user, action_type, target, detail, module = 'inventory', workspace_id = null }) {
  if (!isSupabaseConfigured || !supabase || !user) return;
  const wsId = Number(workspace_id || user.workspace_id || 1);
  const normalizedAction = VALID_LOG_ACTIONS.has(String(action_type || '').toUpperCase())
    ? String(action_type).toUpperCase()
    : 'SYSTEM';

  const baseRow = {
    user_id: user.id || null,
    username: user.username || '-',
    full_name: user.full_name || user.username || '-',
    role: user.role || '-',
    action_type: normalizedAction,
    target: String(target || ''),
    detail: String(detail || ''),
  };

  try {
    await cleanupOldActivityLogs(false);
    const { error } = await supabase.from('activity_logs').insert({
      ...baseRow,
      workspace_id: wsId,
      module: String(module || 'inventory'),
    });
    if (error) {
      await supabase.from('activity_logs').insert(baseRow);
    }
  } catch {
    // Jangan gagalkan request utama bila insert log gagal
  }
}

module.exports = {
  JWT_SECRET,
  asyncHandler,
  authRateLimiter,
  authenticateToken,
  cleanupOldActivityLogs,
  writeActivityLog,
};
