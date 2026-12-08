'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const router = express.Router();

const {
  supabase,
  isSupabaseConfigured,
  getRoleOverridesMap,
} = require('../services/supabase.service');
const {
  ALL_PERMISSIONS,
  ROLE_DEFINITIONS,
  normalizeRole,
  getEffectivePermissions,
  getAllowedAreas,
} = require('../config/permissions');
const {
  asyncHandler,
  authenticateToken,
  writeActivityLog,
} = require('../middleware/auth');
const { requirePermission } = require('../middleware/rbac');

router.use(['/roles', '/users'], authenticateToken);

router.get(
  '/roles',
  requirePermission('users.manage'),
  asyncHandler(async (_req, res) => {
    const overrides = await getRoleOverridesMap();
    const { data: roleRows } = isSupabaseConfigured && supabase
      ? await supabase.from('roles').select('*').order('code', { ascending: true })
      : { data: [] };
    const dbRowByCode = new Map((roleRows || []).map((r) => [String(r.code).toLowerCase(), r]));

    const roles = Object.values(ROLE_DEFINITIONS).map((def) => {
      const dbRow = dbRowByCode.get(def.code);
      const ovPerms = overrides[def.code];
      return {
        code: def.code,
        name: dbRow?.name || def.name,
        description: dbRow?.description || def.description,
        is_system: true,
        default_permissions: Array.isArray(ovPerms) ? ovPerms : def.permissions,
        is_overridden: Boolean(ovPerms),
      };
    });

    (roleRows || []).forEach((r) => {
      const code = String(r.code || '').toLowerCase();
      if (!ROLE_DEFINITIONS[code]) {
        roles.push({
          code,
          name: r.name || code,
          description: r.description || '',
          is_system: Boolean(r.is_system),
          default_permissions: code === 'superadmin'
            ? [...ALL_PERMISSIONS]
            : (Array.isArray(r.default_permissions) ? r.default_permissions : []),
          is_overridden: code !== 'superadmin',
        });
      }
    });

    res.json({
      roles,
      allPermissions: ALL_PERMISSIONS,
    });
  })
);

router.put(
  '/roles/:code',
  requirePermission('roles.manage'),
  asyncHandler(async (req, res) => {
    if (!isSupabaseConfigured || !supabase) {
      return res.status(503).json({ error: 'Database belum dikonfigurasi' });
    }
    const code = normalizeRole(req.params.code);
    if (!ROLE_DEFINITIONS[code] && !/^[a-z0-9_]{2,32}$/.test(code)) {
      return res.status(400).json({ error: 'Kode role tidak valid' });
    }
    if (code === 'superadmin') {
      return res.status(400).json({ error: 'Hak akses default Super Admin tidak dapat dibatasi' });
    }

    const validPermKeys = new Set(ALL_PERMISSIONS);
    const rawPerms = req.body?.default_permissions || req.body?.permissions || [];
    const default_permissions = Array.isArray(rawPerms)
      ? [...new Set(rawPerms.filter((p) => validPermKeys.has(p)))]
      : [];
    const name = String(req.body?.name || ROLE_DEFINITIONS[code]?.name || code).trim();
    const description = String(req.body?.description || ROLE_DEFINITIONS[code]?.description || '').trim();

    const { data, error } = await supabase
      .from('roles')
      .upsert({
        code,
        name,
        description,
        default_permissions,
        is_system: Boolean(ROLE_DEFINITIONS[code]),
        updated_at: new Date().toISOString(),
      }, { onConflict: 'code' })
      .select('*')
      .single();

    if (error) return res.status(500).json({ error: error.message });

    await writeActivityLog({
      user: req.user,
      module: 'system',
      workspace_id: req.user.workspace_id,
      action_type: 'EDIT',
      target: `Role ${code}`,
      detail: `Perbarui default permission role ${code} (${default_permissions.length} izin)`,
    });

    res.json({ ok: true, role: data });
  })
);

router.get(
  '/users',
  requirePermission('users.manage'),
  asyncHandler(async (req, res) => {
    if (!isSupabaseConfigured || !supabase) {
      return res.status(503).json({ error: 'Database belum dikonfigurasi' });
    }
    const wsId = req.user.workspace_id || 1;
    const roleOverrides = await getRoleOverridesMap();

    const { data, error } = await supabase
      .from('users')
      .select('id, username, full_name, email, role, permissions, areas, is_active, custom_role_name, workspace_id, created_at')
      .eq('workspace_id', wsId)
      .order('id', { ascending: true });

    if (error) return res.status(500).json({ error: error.message });

    const users = (data || []).map((u) => ({
      id: u.id,
      username: u.username,
      full_name: u.full_name || u.username,
      email: u.email || '',
      role: normalizeRole(u.role),
      raw_role: u.role,
      custom_role_name: u.custom_role_name || '',
      is_active: u.is_active !== false,
      permissions: Array.isArray(u.permissions) ? u.permissions : [],
      effective_permissions: getEffectivePermissions(u, roleOverrides),
      areas: Array.isArray(u.areas) && u.areas.length > 0 ? u.areas : ['ALL'],
      allowed_areas: getAllowedAreas(u),
      workspace_id: u.workspace_id,
      created_at: u.created_at,
    }));

    // Kembalikan users + array compatibility
    res.json({ users, count: users.length });
  })
);

router.post(
  '/users',
  requirePermission('users.manage'),
  asyncHandler(async (req, res) => {
    if (!isSupabaseConfigured || !supabase) {
      return res.status(503).json({ error: 'Database belum dikonfigurasi' });
    }
    const wsId = req.user.workspace_id || 1;
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');
    const fullName = String(req.body?.full_name || username).trim();
    const email = String(req.body?.email || '').trim();
    const role = normalizeRole(req.body?.role || 'teknisi');
    const customRoleName = String(req.body?.custom_role_name || '').trim();
    const validPermKeys = new Set(ALL_PERMISSIONS);
    const rawPerms = Array.isArray(req.body?.permissions) ? req.body.permissions : [];
    const permissions = rawPerms.includes('__NONE__')
      ? ['__NONE__']
      : [...new Set(rawPerms.filter((p) => validPermKeys.has(p)))];
    const areas = Array.isArray(req.body?.areas) && req.body.areas.length > 0
      ? req.body.areas.map((a) => String(a).trim()).filter(Boolean)
      : ['ALL'];
    const isActive = req.body?.is_active !== false;

    if (!username || password.length < 4) {
      return res.status(400).json({ error: 'Username dan password minimal 4 karakter wajib diisi' });
    }
    if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username)) {
      return res.status(400).json({ error: 'Username hanya boleh berisi huruf, angka, titik, garis bawah, atau strip (3-40 karakter)' });
    }
    if (!ROLE_DEFINITIONS[role]) {
      return res.status(400).json({ error: `Role '${role}' tidak dikenali` });
    }
    if (role === 'superadmin' && normalizeRole(req.user.role) !== 'superadmin') {
      return res.status(403).json({ error: 'Hanya Super Admin yang dapat membuat akun Super Admin' });
    }

    const { data: existing } = await supabase
      .from('users')
      .select('id')
      .ilike('username', username)
      .maybeSingle();
    if (existing) {
      return res.status(409).json({ error: `Username '${username}' sudah digunakan` });
    }

    const password_hash = await bcrypt.hash(password, 10);
    const { data, error } = await supabase
      .from('users')
      .insert({
        username,
        password_hash,
        full_name: fullName,
        email,
        role,
        custom_role_name: customRoleName,
        permissions,
        areas,
        is_active: isActive,
        workspace_id: wsId,
      })
      .select('id, username, full_name, email, role, permissions, areas, is_active, custom_role_name, workspace_id, created_at')
      .single();

    if (error) return res.status(500).json({ error: error.message });

    await writeActivityLog({
      user: req.user,
      module: 'system',
      workspace_id: wsId,
      action_type: 'EDIT',
      target: username,
      detail: `Tambah pengguna ${username} (${fullName}) dengan role ${role}`,
    });

    res.status(201).json({ ok: true, user: data });
  })
);

router.put(
  '/users/:id',
  requirePermission('users.manage'),
  asyncHandler(async (req, res) => {
    if (!isSupabaseConfigured || !supabase) {
      return res.status(503).json({ error: 'Database belum dikonfigurasi' });
    }
    const id = parseInt(req.params.id, 10);
    const wsId = req.user.workspace_id || 1;
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'ID user tidak valid' });

    const { data: target, error: fetchErr } = await supabase
      .from('users')
      .select('*')
      .eq('id', id)
      .eq('workspace_id', wsId)
      .maybeSingle();

    if (fetchErr) return res.status(500).json({ error: fetchErr.message });
    if (!target) return res.status(404).json({ error: 'Pengguna tidak ditemukan' });

    if (normalizeRole(target.role) === 'superadmin' && normalizeRole(req.user.role) !== 'superadmin') {
      return res.status(403).json({ error: 'Hanya Super Admin yang dapat mengubah akun Super Admin' });
    }

    const nextRole = req.body?.role ? normalizeRole(req.body.role) : normalizeRole(target.role);
    if (nextRole === 'superadmin' && normalizeRole(target.role) !== 'superadmin' && normalizeRole(req.user.role) !== 'superadmin') {
      return res.status(403).json({ error: 'Hanya Super Admin yang dapat menetapkan role Super Admin' });
    }
    const nextActive = req.body?.is_active !== undefined ? Boolean(req.body.is_active) : (target.is_active !== false);

    if (normalizeRole(target.role) === 'superadmin' && (nextRole !== 'superadmin' || !nextActive)) {
      const { count } = await supabase
        .from('users')
        .select('id', { count: 'exact', head: true })
        .eq('workspace_id', wsId)
        .eq('role', 'superadmin')
        .neq('is_active', false);
      if ((count || 0) <= 1) {
        return res.status(400).json({ error: 'Tidak dapat menonaktifkan atau menurunkan Super Admin aktif terakhir' });
      }
    }

    const patch = {
      role: nextRole,
      is_active: nextActive,
    };
    if (req.body?.full_name !== undefined) {
      patch.full_name = String(req.body.full_name || target.username).trim();
    }
    if (req.body?.email !== undefined) {
      patch.email = String(req.body.email || '').trim();
    }
    if (req.body?.custom_role_name !== undefined) {
      patch.custom_role_name = String(req.body.custom_role_name || '').trim();
    }
    if (req.body?.permissions !== undefined && Array.isArray(req.body.permissions)) {
      const validPermKeys = new Set(ALL_PERMISSIONS);
      patch.permissions = req.body.permissions.includes('__NONE__')
        ? ['__NONE__']
        : [...new Set(req.body.permissions.filter((p) => validPermKeys.has(p)))];
    }
    if (req.body?.areas !== undefined && Array.isArray(req.body.areas)) {
      const cleanAreas = req.body.areas.map((a) => String(a).trim()).filter(Boolean);
      patch.areas = cleanAreas.length > 0 ? cleanAreas : ['ALL'];
    }

    const { data, error } = await supabase
      .from('users')
      .update(patch)
      .eq('id', id)
      .select('id, username, full_name, email, role, permissions, areas, is_active, custom_role_name, workspace_id, created_at')
      .single();

    if (error) return res.status(500).json({ error: error.message });

    await writeActivityLog({
      user: req.user,
      module: 'system',
      workspace_id: wsId,
      action_type: 'EDIT',
      target: target.username,
      detail: `Perbarui akun ${target.username} (role: ${nextRole}, aktif: ${nextActive})`,
    });

    res.json({ ok: true, user: data });
  })
);

router.put(
  '/users/:id/password',
  requirePermission('users.manage'),
  asyncHandler(async (req, res) => {
    if (!isSupabaseConfigured || !supabase) {
      return res.status(503).json({ error: 'Database belum dikonfigurasi' });
    }
    const id = parseInt(req.params.id, 10);
    const wsId = req.user.workspace_id || 1;
    const newPassword = String(req.body?.password || req.body?.newPassword || '');
    if (!Number.isFinite(id) || newPassword.length < 4) {
      return res.status(400).json({ error: 'Password baru minimal 4 karakter' });
    }

    const { data: target } = await supabase
      .from('users')
      .select('id, username, role')
      .eq('id', id)
      .eq('workspace_id', wsId)
      .maybeSingle();
    if (!target) return res.status(404).json({ error: 'Pengguna tidak ditemukan' });
    if (normalizeRole(target.role) === 'superadmin' && normalizeRole(req.user.role) !== 'superadmin') {
      return res.status(403).json({ error: 'Hanya Super Admin yang dapat mereset password akun Super Admin' });
    }

    const password_hash = await bcrypt.hash(newPassword, 10);
    const { error } = await supabase.from('users').update({ password_hash }).eq('id', id);
    if (error) return res.status(500).json({ error: error.message });

    await writeActivityLog({
      user: req.user,
      module: 'system',
      workspace_id: wsId,
      action_type: 'EDIT',
      target: target.username,
      detail: `Reset password pengguna ${target.username}`,
    });

    res.json({ ok: true, message: `Password ${target.username} berhasil direset` });
  })
);

router.delete(
  '/users/:id',
  requirePermission('users.manage'),
  asyncHandler(async (req, res) => {
    if (!isSupabaseConfigured || !supabase) {
      return res.status(503).json({ error: 'Database belum dikonfigurasi' });
    }
    const id = parseInt(req.params.id, 10);
    const wsId = req.user.workspace_id || 1;
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'ID user tidak valid' });
    if (Number(id) === Number(req.user.id)) {
      return res.status(400).json({ error: 'Anda tidak dapat menghapus akun Anda sendiri' });
    }

    const { data: target } = await supabase
      .from('users')
      .select('id, username, role')
      .eq('id', id)
      .eq('workspace_id', wsId)
      .maybeSingle();
    if (!target) return res.status(404).json({ error: 'Pengguna tidak ditemukan' });

    if (normalizeRole(target.role) === 'superadmin') {
      if (normalizeRole(req.user.role) !== 'superadmin') {
        return res.status(403).json({ error: 'Hanya Super Admin yang dapat menghapus akun Super Admin' });
      }
      const { count } = await supabase
        .from('users')
        .select('id', { count: 'exact', head: true })
        .eq('workspace_id', wsId)
        .eq('role', 'superadmin');
      if ((count || 0) <= 1) {
        return res.status(400).json({ error: 'Super Admin terakhir tidak dapat dihapus' });
      }
    }

    const { error } = await supabase.from('users').delete().eq('id', id);
    if (error) return res.status(500).json({ error: error.message });

    await writeActivityLog({
      user: req.user,
      module: 'system',
      workspace_id: wsId,
      action_type: 'EDIT',
      target: target.username,
      detail: `Menghapus pengguna ${target.username}`,
    });

    res.json({ ok: true, id });
  })
);

module.exports = router;
