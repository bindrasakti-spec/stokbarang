'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const router = express.Router();

const {
  primaryCfg,
  supabase,
  isSupabaseConfigured,
  isMapsConfigured,
  ensureSupabaseReady,
  formatSupabaseError,
  getRoleOverridesMap,
} = require('../services/supabase.service');
const {
  normalizeRole,
  getEffectivePermissions,
  getAllowedAreas,
} = require('../config/permissions');
const {
  JWT_SECRET,
  asyncHandler,
  authRateLimiter,
  authenticateToken,
  writeActivityLog,
} = require('../middleware/auth');

async function buildSessionContext(userRow) {
  const roleOverrides = await getRoleOverridesMap();
  const normalizedRole = normalizeRole(userRow.role);
  const permissions = getEffectivePermissions(userRow, roleOverrides);
  const areas = getAllowedAreas(userRow) || ['ALL'];
  const workspaceId = userRow.workspace_id || 1;

  let subscription = null;
  let workspace = null;
  let isPlatformAdmin = normalizedRole === 'superadmin';

  if (supabase) {
    try {
      const [wsRes, subRes, paRes] = await Promise.all([
        supabase.from('workspaces').select('id, name, owner_user_id, owner_email, is_active').eq('id', workspaceId).maybeSingle(),
        supabase
          .from('workspace_subscriptions')
          .select('*, subscription_plans(id, code, name, price_monthly, price_yearly, max_warehouses, max_users)')
          .eq('workspace_id', workspaceId)
          .maybeSingle(),
        supabase.from('platform_admins').select('id').ilike('username', userRow.username).maybeSingle(),
      ]);
      if (!wsRes.error && wsRes.data) workspace = wsRes.data;
      if (!subRes.error && subRes.data) subscription = subRes.data;
      if (!paRes.error && paRes.data) isPlatformAdmin = true;
    } catch {
      // SaaS tables optional
    }
  }

  return {
    user: {
      id: userRow.id,
      username: userRow.username,
      full_name: userRow.full_name || userRow.username,
      email: userRow.email || '',
      role: normalizedRole,
      raw_role: userRow.role,
      custom_role_name: userRow.custom_role_name || '',
      workspace_id: workspaceId,
      is_active: userRow.is_active !== false,
      permissions,
      areas,
      is_platform_admin: isPlatformAdmin,
      created_at: userRow.created_at,
    },
    workspace,
    subscription,
  };
}

router.get(
  '/health',
  asyncHandler(async (_req, res) => {
    let dbReady = false;
    let dbError = null;
    if (isSupabaseConfigured) {
      try {
        await ensureSupabaseReady();
        dbReady = true;
      } catch (err) {
        dbError = formatSupabaseError(err);
      }
    } else if (primaryCfg.isPlaceholder) {
      dbError = 'Isi SUPABASE_URL & SUPABASE_SERVICE_ROLE_KEY asli Anda di file .env (saat ini masih teks contoh).';
    }
    res.json({
      ok: true,
      app: 'Office Management System',
      supabaseConfigured: isSupabaseConfigured,
      mapsConfigured: isMapsConfigured,
      placeholderDetected: Boolean(primaryCfg.isPlaceholder),
      dbReady,
      dbError,
      timestamp: new Date().toISOString(),
    });
  })
);

router.post(
  '/auth/login',
  authRateLimiter,
  asyncHandler(async (req, res) => {
    if (!isSupabaseConfigured || !supabase) {
      const msg = primaryCfg.isPlaceholder
        ? 'SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY di file .env masih berisi contoh (PROJECT_ID_ANDA). Silakan isi kredensial Supabase asli Anda terlebih dahulu.'
        : 'Database Supabase belum dikonfigurasi';
      return res.status(503).json({ error: msg });
    }
    await ensureSupabaseReady();

    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');
    if (!username || !password) {
      return res.status(400).json({ error: 'Username dan password wajib diisi' });
    }

    const { data: userRow, error } = await supabase
      .from('users')
      .select('*')
      .ilike('username', username)
      .limit(1)
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!userRow) {
      return res.status(401).json({ error: 'Username atau password salah' });
    }
    if (userRow.is_active === false) {
      return res.status(403).json({ error: 'Akun Anda sedang dinonaktifkan oleh administrator' });
    }

    const valid = await bcrypt.compare(password, userRow.password_hash || '');
    if (!valid) {
      return res.status(401).json({ error: 'Username atau password salah' });
    }

    const ctx = await buildSessionContext(userRow);
    const token = jwt.sign(
      {
        id: ctx.user.id,
        username: ctx.user.username,
        full_name: ctx.user.full_name,
        role: ctx.user.role,
        workspace_id: ctx.user.workspace_id,
      },
      JWT_SECRET,
      { expiresIn: '6h' }
    );

    await writeActivityLog({
      user: ctx.user,
      module: 'system',
      workspace_id: ctx.user.workspace_id,
      action_type: 'LOGIN',
      target: ctx.user.username,
      detail: `Login ke Office Management System sebagai ${ctx.user.role}`,
    });

    res.json({
      ok: true,
      token,
      ...ctx,
    });
  })
);

// Workspace Trial Registration (/api/auth/register — dipakai form Register SaaS Inventory)
router.post(
  '/auth/register',
  authRateLimiter,
  asyncHandler(async (req, res) => {
    if (!isSupabaseConfigured || !supabase) {
      const msg = primaryCfg.isPlaceholder
        ? 'SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY di file .env masih berisi contoh (PROJECT_ID_ANDA). Silakan isi kredensial Supabase asli Anda terlebih dahulu.'
        : 'Database Supabase belum dikonfigurasi';
      return res.status(503).json({ error: msg });
    }
    await ensureSupabaseReady();

    const companyName = String(req.body?.company_name || req.body?.companyName || '').trim();
    const fullName = String(req.body?.full_name || req.body?.fullName || companyName).trim();
    const email = String(req.body?.email || '').trim();
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');

    if (!companyName || !username || password.length < 4) {
      return res.status(400).json({
        error: 'Nama perusahaan, username, dan password (minimal 4 karakter) wajib diisi',
      });
    }

    const { data: existingUser } = await supabase
      .from('users')
      .select('id')
      .ilike('username', username)
      .maybeSingle();
    if (existingUser) {
      return res.status(409).json({ error: 'Username sudah terdaftar, silakan pilih username lain' });
    }

    const { data: workspace, error: wsErr } = await supabase
      .from('workspaces')
      .insert({
        name: companyName,
        owner_email: email || '',
        is_active: true,
      })
      .select('*')
      .single();

    if (wsErr) return res.status(500).json({ error: wsErr.message });

    const password_hash = await bcrypt.hash(password, 10);
    const { data: userRow, error: usrErr } = await supabase
      .from('users')
      .insert({
        username,
        password_hash,
        full_name: fullName || username,
        email,
        role: 'superadmin',
        workspace_id: workspace.id,
        is_active: true,
        areas: ['ALL'],
        permissions: [],
      })
      .select('*')
      .single();

    if (usrErr) {
      await supabase.from('workspaces').delete().eq('id', workspace.id);
      return res.status(500).json({ error: usrErr.message });
    }

    await supabase.from('workspaces').update({ owner_user_id: userRow.id }).eq('id', workspace.id);

    const now = new Date();
    const trialEnds = new Date(now.getTime() + 10 * 86400 * 1000);
    const { data: trialPlan } = await supabase
      .from('subscription_plans')
      .select('*')
      .eq('code', 'business')
      .maybeSingle();

    await supabase.from('workspace_subscriptions').insert({
      workspace_id: workspace.id,
      plan_id: trialPlan ? trialPlan.id : null,
      status: 'TRIAL',
      billing_cycle: 'trial',
      trial_started_at: now.toISOString(),
      trial_ends_at: trialEnds.toISOString(),
      current_period_start: now.toISOString(),
      current_period_end: trialEnds.toISOString(),
      warehouses_used: 1,
    });

    const ctx = await buildSessionContext(userRow);
    const token = jwt.sign(
      {
        id: ctx.user.id,
        username: ctx.user.username,
        full_name: ctx.user.full_name,
        role: ctx.user.role,
        workspace_id: ctx.user.workspace_id,
      },
      JWT_SECRET,
      { expiresIn: '6h' }
    );

    await writeActivityLog({
      user: ctx.user,
      module: 'system',
      workspace_id: workspace.id,
      action_type: 'SYSTEM',
      target: companyName,
      detail: `Registrasi workspace baru "${companyName}" (Trial 10 hari)`,
    });

    res.status(201).json({
      ok: true,
      token,
      message: 'Selamat datang! Akun workspace berhasil dibuat dengan Free Trial 10 hari.',
      ...ctx,
    });
  })
);

router.get(
  '/auth/me',
  authenticateToken,
  asyncHandler(async (req, res) => {
    if (!supabase) return res.status(503).json({ error: 'Database belum siap' });
    const { data: userRow, error } = await supabase
      .from('users')
      .select('*')
      .eq('id', req.user.id)
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!userRow || userRow.is_active === false) {
      return res.status(401).json({ error: 'Akun tidak aktif atau tidak ditemukan' });
    }

    const ctx = await buildSessionContext(userRow);
    res.json({ ok: true, ...ctx });
  })
);

router.post(
  '/auth/logout',
  authenticateToken,
  asyncHandler(async (req, res) => {
    await writeActivityLog({
      user: req.user,
      module: 'system',
      workspace_id: req.user.workspace_id,
      action_type: 'LOGIN',
      target: req.user.username,
      detail: 'Logout dari sistem',
    });
    res.json({ ok: true });
  })
);

router.post(
  '/auth/change-password',
  authenticateToken,
  asyncHandler(async (req, res) => {
    if (!supabase) return res.status(503).json({ error: 'Database belum siap' });
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 4) {
      return res.status(400).json({ error: 'Password baru minimal 4 karakter' });
    }

    const { data: userRow, error } = await supabase
      .from('users')
      .select('id, username, full_name, password_hash, workspace_id, role')
      .eq('id', req.user.id)
      .maybeSingle();
    if (error || !userRow) return res.status(404).json({ error: 'Pengguna tidak ditemukan' });

    const valid = await bcrypt.compare(currentPassword, userRow.password_hash || '');
    if (!valid) return res.status(401).json({ error: 'Password saat ini salah' });

    const password_hash = await bcrypt.hash(newPassword, 10);
    const { error: updErr } = await supabase
      .from('users')
      .update({ password_hash })
      .eq('id', userRow.id);
    if (updErr) return res.status(500).json({ error: updErr.message });

    await writeActivityLog({
      user: req.user,
      module: 'system',
      workspace_id: userRow.workspace_id,
      action_type: 'EDIT',
      target: userRow.username,
      detail: 'Mengubah password akun sendiri',
    });
    res.json({ ok: true, message: 'Password berhasil diperbarui' });
  })
);

module.exports = router;
