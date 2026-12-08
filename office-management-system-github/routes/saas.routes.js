'use strict';

const express = require('express');
const crypto = require('crypto');
const router = express.Router();

const {
  supabase,
  isSupabaseConfigured,
} = require('../services/supabase.service');
const {
  asyncHandler,
  authenticateToken,
  writeActivityLog,
} = require('../middleware/auth');
const { requirePermission } = require('../middleware/rbac');
const { normalizeRole } = require('../config/permissions');

async function isPlatformAdmin(username) {
  if (!supabase || !username) return false;
  try {
    const { data, error } = await supabase
      .from('platform_admins')
      .select('id')
      .ilike('username', username)
      .maybeSingle();
    return !error && Boolean(data);
  } catch {
    return false;
  }
}

function computeSubContext(ws, sub, plan) {
  const now = Date.now();
  const statusRaw = String(sub?.status || 'TRIAL').toUpperCase();
  const endTs = new Date(sub?.current_period_end || sub?.trial_ends_at || 0).getTime();
  const daysRemaining = Number.isFinite(endTs) && endTs > now
    ? Math.ceil((endTs - now) / 86400000)
    : 0;

  let effectiveStatus = statusRaw;
  if ((statusRaw === 'TRIAL' || statusRaw === 'ACTIVE') && endTs > 0 && endTs < now) {
    effectiveStatus = 'EXPIRED';
  }

  let trialNotice = null;
  if (effectiveStatus === 'TRIAL') {
    trialNotice = {
      level: daysRemaining <= 3 ? 'warning' : 'info',
      message: `Workspace Anda dalam masa Free Trial (tersisa ${daysRemaining} hari). Upgrade kapan saja untuk akses penuh tanpa gangguan.`,
    };
  } else if (effectiveStatus === 'EXPIRED') {
    trialNotice = {
      level: 'danger',
      message: 'Masa aktif paket / Free Trial Anda telah berakhir. Silakan lakukan perpanjangan langganan.',
    };
  }

  return {
    workspace: ws || null,
    subscription: sub || null,
    plan: plan || null,
    effective_status: effectiveStatus,
    days_remaining: daysRemaining,
    trial_notice: trialNotice,
  };
}

// Public: daftar paket (dikembalikan sebagai array agar 100% cocok dengan StokPintar frontend)
router.get(
  '/saas/plans',
  asyncHandler(async (_req, res) => {
    if (!isSupabaseConfigured || !supabase) {
      return res.json([]);
    }
    const { data, error } = await supabase
      .from('subscription_plans')
      .select('*')
      .eq('is_active', true)
      .order('sort_order', { ascending: true });
    if (error) return res.status(500).json({ error: error.message });
    res.json(data || []);
  })
);

const handleGetMySubscription = asyncHandler(async (req, res) => {
  if (!supabase) return res.status(503).json({ error: 'Database belum siap' });
  const wsId = req.user.workspace_id || 1;

  const [wsRes, subRes, usersCountRes, payRes, invRes] = await Promise.all([
    supabase.from('workspaces').select('*').eq('id', wsId).maybeSingle(),
    supabase.from('workspace_subscriptions').select('*, subscription_plans(*)').eq('workspace_id', wsId).maybeSingle(),
    supabase.from('users').select('id', { count: 'exact', head: true }).eq('workspace_id', wsId),
    supabase
      .from('subscription_payments')
      .select('*, subscription_plans(name)')
      .eq('workspace_id', wsId)
      .order('created_at', { ascending: false })
      .limit(20),
    supabase
      .from('subscription_invoices')
      .select('*')
      .eq('workspace_id', wsId)
      .order('issued_at', { ascending: false })
      .limit(20),
  ]);

  const sub = subRes.data || null;
  const plan = sub?.subscription_plans || null;
  const ctx = computeSubContext(wsRes.data, sub, plan);

  res.json({
    ...ctx,
    usage: {
      warehouses_used: sub?.warehouses_used || 1,
      max_warehouses: plan?.max_warehouses || 1,
      users_used: usersCountRes.count || 0,
      max_users: plan?.max_users || 3,
    },
    payments: payRes.data || [],
    invoices: invRes.data || [],
  });
});

router.get('/saas/my-subscription', authenticateToken, handleGetMySubscription);
router.get('/saas/subscription', authenticateToken, handleGetMySubscription);

router.post(
  '/saas/checkout',
  authenticateToken,
  requirePermission('settings.manage'),
  asyncHandler(async (req, res) => {
    if (!supabase) return res.status(503).json({ error: 'Database belum siap' });
    const wsId = req.user.workspace_id || 1;
    const planCode = String(req.body?.plan_code || req.body?.planCode || 'business').trim();
    const billingCycle = req.body?.billing_cycle === 'yearly' || req.body?.billingCycle === 'yearly' ? 'yearly' : 'monthly';
    const paymentMethod = ['manual_transfer', 'midtrans', 'xendit'].includes(req.body?.payment_method)
      ? req.body.payment_method
      : 'manual_transfer';
    const proofNote = String(req.body?.proof_note || '').trim();

    const { data: plan, error: planErr } = await supabase
      .from('subscription_plans')
      .select('*')
      .eq('code', planCode)
      .maybeSingle();

    if (planErr || !plan) {
      return res.status(404).json({ error: 'Paket langganan tidak ditemukan' });
    }

    const amount = billingCycle === 'yearly'
      ? Number(plan.price_yearly || plan.price_monthly * 10 || 0)
      : Number(plan.price_monthly || 0);
    const orderId = `ORD-${wsId}-${Date.now()}`;
    const invoiceNum = `INV-${wsId}-${Date.now()}`;

    const { data: sub } = await supabase
      .from('workspace_subscriptions')
      .select('id')
      .eq('workspace_id', wsId)
      .maybeSingle();

    const { data: payment, error: payErr } = await supabase
      .from('subscription_payments')
      .insert({
        workspace_id: wsId,
        subscription_id: sub ? sub.id : null,
        plan_id: plan.id,
        order_id: orderId,
        amount,
        billing_cycle: billingCycle,
        payment_method: paymentMethod,
        proof_note: proofNote,
        status: amount === 0 ? 'PAID' : 'PENDING',
      })
      .select('*')
      .single();

    if (payErr) return res.status(500).json({ error: payErr.message });

    const { data: invoice } = await supabase
      .from('subscription_invoices')
      .insert({
        invoice_number: invoiceNum,
        workspace_id: wsId,
        payment_id: payment.id,
        plan_name: plan.name,
        billing_cycle: billingCycle,
        amount,
        status: amount === 0 ? 'PAID' : 'PENDING',
        paid_at: amount === 0 ? new Date().toISOString() : null,
      })
      .select('*')
      .single();

    await writeActivityLog({
      user: req.user,
      module: 'system',
      workspace_id: wsId,
      action_type: 'SYSTEM',
      target: orderId,
      detail: `Checkout paket ${plan.name} (${billingCycle}) senilai Rp ${amount}`,
    });

    res.status(201).json({
      ok: true,
      payment,
      invoice,
      plan,
      instructions: `Pesanan ${orderId} dibuat (Status: ${payment.status}). Silakan konfirmasi pembayaran ke Platform Admin.`,
    });
  })
);

router.post(
  '/saas/webhook/midtrans',
  asyncHandler(async (req, res) => {
    if (!supabase) return res.status(503).json({ error: 'Database belum siap' });
    const orderId = String(req.body?.order_id || '').trim();
    const statusCode = String(req.body?.status_code || '');
    const grossAmount = String(req.body?.gross_amount || '');
    const signatureKey = String(req.body?.signature_key || '');
    const serverKey = String(process.env.MIDTRANS_SERVER_KEY || '').trim();

    if (serverKey) {
      const expected = crypto
        .createHash('sha512')
        .update(`${orderId}${statusCode}${grossAmount}${serverKey}`)
        .digest('hex');
      if (signatureKey !== expected) {
        return res.status(401).json({ error: 'Invalid Midtrans signature' });
      }
    }

    const txStatus = String(req.body?.transaction_status || '').toLowerCase();
    if (!orderId) return res.status(400).json({ error: 'order_id missing' });

    if (txStatus === 'settlement' || txStatus === 'capture') {
      const nowIso = new Date().toISOString();
      const { data: pay } = await supabase
        .from('subscription_payments')
        .update({ status: 'PAID', verified_by: 'midtrans', verified_at: nowIso, payment_gateway_ref: req.body?.transaction_id || '' })
        .eq('order_id', orderId)
        .select('*')
        .maybeSingle();

      if (pay) {
        await supabase.from('subscription_invoices').update({ status: 'PAID', paid_at: nowIso }).eq('payment_id', pay.id);
        const days = pay.billing_cycle === 'yearly' ? 365 : 30;
        const end = new Date(Date.now() + days * 86400 * 1000).toISOString();
        await supabase
          .from('workspace_subscriptions')
          .upsert({
            workspace_id: pay.workspace_id,
            plan_id: pay.plan_id,
            status: 'ACTIVE',
            billing_cycle: pay.billing_cycle || 'monthly',
            current_period_start: nowIso,
            current_period_end: end,
            updated_at: nowIso,
          }, { onConflict: 'workspace_id' });
      }
    }
    res.json({ ok: true });
  })
);

router.post(
  '/saas/webhook/xendit',
  asyncHandler(async (req, res) => {
    if (!supabase) return res.status(503).json({ error: 'Database belum siap' });
    const token = String(process.env.XENDIT_CALLBACK_TOKEN || '').trim();
    if (token && req.headers['x-callback-token'] !== token) {
      return res.status(401).json({ error: 'Invalid Xendit callback token' });
    }
    const externalId = String(req.body?.external_id || '').trim();
    const status = String(req.body?.status || '').toUpperCase();
    if (externalId && (status === 'PAID' || status === 'SETTLED')) {
      const nowIso = new Date().toISOString();
      const { data: pay } = await supabase
        .from('subscription_payments')
        .update({ status: 'PAID', verified_by: 'xendit', verified_at: nowIso, payment_gateway_ref: req.body?.id || '' })
        .eq('order_id', externalId)
        .select('*')
        .maybeSingle();

      if (pay) {
        await supabase.from('subscription_invoices').update({ status: 'PAID', paid_at: nowIso }).eq('payment_id', pay.id);
        const days = pay.billing_cycle === 'yearly' ? 365 : 30;
        const end = new Date(Date.now() + days * 86400 * 1000).toISOString();
        await supabase
          .from('workspace_subscriptions')
          .upsert({
            workspace_id: pay.workspace_id,
            plan_id: pay.plan_id,
            status: 'ACTIVE',
            billing_cycle: pay.billing_cycle || 'monthly',
            current_period_start: nowIso,
            current_period_end: end,
            updated_at: nowIso,
          }, { onConflict: 'workspace_id' });
      }
    }
    res.json({ ok: true });
  })
);

// ==================== PLATFORM ADMIN SAAS PANEL (/api/admin/saas/*) ====================
async function requirePlatformAdminMiddleware(req, res, next) {
  const ok = normalizeRole(req.user?.role) === 'superadmin' || (await isPlatformAdmin(req.user?.username));
  if (!ok) {
    return res.status(403).json({ error: 'Hanya Platform Admin / Super Admin yang dapat mengakses panel SaaS ini' });
  }
  next();
}

router.get(
  '/admin/saas/stats',
  authenticateToken,
  requirePlatformAdminMiddleware,
  asyncHandler(async (_req, res) => {
    const [wsRes, subRes, payRes] = await Promise.all([
      supabase.from('workspaces').select('id, created_at'),
      supabase.from('workspace_subscriptions').select('status, current_period_end, trial_ends_at, subscription_plans(price_monthly)'),
      supabase.from('subscription_payments').select('amount, status'),
    ]);

    const now = Date.now();
    const monthPrefix = new Date().toISOString().slice(0, 7);
    const workspaces = wsRes.data || [];
    const subs = subRes.data || [];
    const pays = payRes.data || [];

    const totalRevenue = pays.filter((p) => p.status === 'PAID').reduce((s, p) => s + Number(p.amount || 0), 0);
    const pendingPayments = pays.filter((p) => p.status === 'PENDING').length;

    let totalActive = 0;
    let totalPaid = 0;
    let totalTrial = 0;
    let totalExpired = 0;
    subs.forEach((s) => {
      const endTs = new Date(s.current_period_end || s.trial_ends_at || 0).getTime();
      if ((s.status === 'ACTIVE' || s.status === 'TRIAL') && endTs > 0 && endTs < now) totalExpired++;
      else if (s.status === 'ACTIVE') {
        totalActive++;
        if (Number(s.subscription_plans?.price_monthly || 0) > 0) totalPaid++;
      } else if (s.status === 'TRIAL') totalTrial++;
      else totalExpired++;
    });

    res.json({
      total_customers: workspaces.length,
      new_customers: workspaces.filter((w) => String(w.created_at || '').startsWith(monthPrefix)).length,
      total_active: totalActive,
      total_paid: totalPaid,
      total_trial: totalTrial,
      total_expired: totalExpired,
      total_revenue: totalRevenue,
      pending_payments: pendingPayments,
    });
  })
);

router.get(
  '/admin/saas/payments',
  authenticateToken,
  requirePlatformAdminMiddleware,
  asyncHandler(async (_req, res) => {
    const { data, error } = await supabase
      .from('subscription_payments')
      .select('*, workspaces(name, owner_email), subscription_plans(name)')
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) return res.status(500).json({ error: error.message });
    res.json(data || []);
  })
);

router.post(
  '/admin/saas/payments/:id/verify',
  authenticateToken,
  requirePlatformAdminMiddleware,
  asyncHandler(async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const decision = req.body?.decision === 'PAID' ? 'PAID' : 'FAILED';
    const nowIso = new Date().toISOString();

    const { data: pay, error } = await supabase
      .from('subscription_payments')
      .update({ status: decision, verified_by: req.user.username, verified_at: nowIso })
      .eq('id', id)
      .select('*')
      .single();

    if (error) return res.status(500).json({ error: error.message });

    await supabase
      .from('subscription_invoices')
      .update({ status: decision, paid_at: decision === 'PAID' ? nowIso : null })
      .eq('payment_id', pay.id);

    if (decision === 'PAID') {
      const days = pay.billing_cycle === 'yearly' ? 365 : 30;
      const end = new Date(Date.now() + days * 86400 * 1000).toISOString();
      await supabase
        .from('workspace_subscriptions')
        .upsert({
          workspace_id: pay.workspace_id,
          plan_id: pay.plan_id,
          status: 'ACTIVE',
          billing_cycle: pay.billing_cycle || 'monthly',
          current_period_start: nowIso,
          current_period_end: end,
          updated_at: nowIso,
        }, { onConflict: 'workspace_id' });
    }

    res.json({ ok: true, payment: pay });
  })
);

router.get(
  '/admin/saas/customers',
  authenticateToken,
  requirePlatformAdminMiddleware,
  asyncHandler(async (_req, res) => {
    const [wsRes, subRes, usersRes] = await Promise.all([
      supabase.from('workspaces').select('*').order('id', { ascending: true }),
      supabase.from('workspace_subscriptions').select('*, subscription_plans(code, name)'),
      supabase.from('users').select('id, workspace_id'),
    ]);

    const subByWs = new Map((subRes.data || []).map((s) => [Number(s.workspace_id), s]));
    const usersByWs = new Map();
    (usersRes.data || []).forEach((u) => {
      const ws = Number(u.workspace_id || 1);
      usersByWs.set(ws, (usersByWs.get(ws) || 0) + 1);
    });

    const customers = (wsRes.data || []).map((w) => {
      const sub = subByWs.get(Number(w.id)) || null;
      return {
        ...w,
        subscription: sub,
        plan_code: sub?.subscription_plans?.code || 'starter',
        plan_name: sub?.subscription_plans?.name || '-',
        sub_status: sub?.status || 'TRIAL',
        users_count: usersByWs.get(Number(w.id)) || 0,
      };
    });
    res.json(customers);
  })
);

router.put(
  '/admin/saas/customers/:wsId/toggle',
  authenticateToken,
  requirePlatformAdminMiddleware,
  asyncHandler(async (req, res) => {
    const wsId = parseInt(req.params.wsId, 10);
    const { data: ws } = await supabase.from('workspaces').select('id, is_active').eq('id', wsId).maybeSingle();
    if (!ws) return res.status(404).json({ error: 'Workspace tidak ditemukan' });
    const nextActive = !ws.is_active;
    const { error } = await supabase.from('workspaces').update({ is_active: nextActive }).eq('id', wsId);
    if (error) return res.status(500).json({ error: error.message });
    res.json({ ok: true, is_active: nextActive });
  })
);

router.put(
  '/admin/saas/subscriptions/:wsId',
  authenticateToken,
  requirePlatformAdminMiddleware,
  asyncHandler(async (req, res) => {
    const wsId = parseInt(req.params.wsId, 10);
    const planCode = String(req.body?.plan_code || '').trim();
    const { data: plan } = planCode
      ? await supabase.from('subscription_plans').select('id, code').eq('code', planCode).maybeSingle()
      : { data: null };

    const { data: currentSub } = await supabase.from('workspace_subscriptions').select('*').eq('workspace_id', wsId).maybeSingle();
    const nowIso = new Date().toISOString();
    let startIso = req.body?.current_period_start ? new Date(req.body.current_period_start).toISOString() : (currentSub?.current_period_start || nowIso);
    let endIso = req.body?.current_period_end ? new Date(`${req.body.current_period_end}T23:59:59Z`).toISOString() : currentSub?.current_period_end;

    if (req.body?.extend_days) {
      const baseMs = Math.max(Date.now(), new Date(endIso || Date.now()).getTime());
      endIso = new Date(baseMs + Number(req.body.extend_days) * 86400 * 1000).toISOString();
    }

    const patch = {
      workspace_id: wsId,
      plan_id: plan ? plan.id : (currentSub?.plan_id || null),
      status: req.body?.status || 'ACTIVE',
      billing_cycle: req.body?.billing_cycle || currentSub?.billing_cycle || 'monthly',
      current_period_start: startIso,
      current_period_end: endIso || new Date(Date.now() + 30 * 86400 * 1000).toISOString(),
      updated_at: nowIso,
    };

    const { data, error } = await supabase
      .from('workspace_subscriptions')
      .upsert(patch, { onConflict: 'workspace_id' })
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });

    await supabase.from('subscription_audit_logs').insert({
      workspace_id: wsId,
      actor_user_id: req.user.id,
      actor_username: req.user.username,
      action: 'MANUAL_UPDATE',
      old_status: currentSub?.status || '',
      new_status: patch.status,
      new_plan_code: planCode,
      notes: String(req.body?.notes || ''),
    });

    res.json({ ok: true, subscription: data });
  })
);

router.delete(
  '/admin/saas/subscriptions/:wsId',
  authenticateToken,
  requirePlatformAdminMiddleware,
  asyncHandler(async (req, res) => {
    const wsId = parseInt(req.params.wsId, 10);
    const { error } = await supabase.from('workspace_subscriptions').delete().eq('workspace_id', wsId);
    if (error) return res.status(500).json({ error: error.message });
    res.json({ ok: true, message: 'Langganan berhasil dihapus' });
  })
);

router.get(
  '/admin/saas/plans',
  authenticateToken,
  requirePlatformAdminMiddleware,
  asyncHandler(async (_req, res) => {
    const { data, error } = await supabase.from('subscription_plans').select('*').order('sort_order', { ascending: true });
    if (error) return res.status(500).json({ error: error.message });
    res.json(data || []);
  })
);

router.post(
  '/admin/saas/plans',
  authenticateToken,
  requirePlatformAdminMiddleware,
  asyncHandler(async (req, res) => {
    const { data, error } = await supabase
      .from('subscription_plans')
      .insert({
        code: String(req.body?.code || '').trim().toLowerCase(),
        name: String(req.body?.name || '').trim(),
        price_monthly: Number(req.body?.price_monthly || 0),
        price_yearly: Number(req.body?.price_yearly || 0),
        max_warehouses: Number(req.body?.max_warehouses || 1),
        max_users: Number(req.body?.max_users || 3),
        features: Array.isArray(req.body?.features) ? req.body.features : [],
        is_recommended: Boolean(req.body?.is_recommended),
        is_active: req.body?.is_active !== false,
      })
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });
    res.status(201).json({ ok: true, plan: data });
  })
);

router.put(
  '/admin/saas/plans/:id',
  authenticateToken,
  requirePlatformAdminMiddleware,
  asyncHandler(async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const { data, error } = await supabase
      .from('subscription_plans')
      .update({
        name: req.body?.name,
        price_monthly: Number(req.body?.price_monthly || 0),
        price_yearly: Number(req.body?.price_yearly || 0),
        max_warehouses: Number(req.body?.max_warehouses || 1),
        max_users: Number(req.body?.max_users || 3),
        ...(Array.isArray(req.body?.features) ? { features: req.body.features } : {}),
        is_recommended: Boolean(req.body?.is_recommended),
        is_active: req.body?.is_active !== false,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });
    res.json({ ok: true, plan: data });
  })
);

router.delete(
  '/admin/saas/plans/:id',
  authenticateToken,
  requirePlatformAdminMiddleware,
  asyncHandler(async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const { error } = await supabase.from('subscription_plans').delete().eq('id', id);
    if (error) return res.status(500).json({ error: error.message });
    res.json({ ok: true, message: 'Paket berhasil dihapus' });
  })
);

router.get(
  '/saas/public-display',
  asyncHandler(async (_req, res) => {
    if (!isSupabaseConfigured || !supabase) return res.json({ show_on_login: true });
    try {
      const { data } = await supabase
        .from('activity_logs')
        .select('detail')
        .eq('action_type', 'SYSTEM')
        .eq('target', 'PUBLIC_PLANS_VISIBILITY')
        .order('id', { ascending: false })
        .limit(1)
        .maybeSingle();
      const parsed = data?.detail ? JSON.parse(data.detail) : null;
      return res.json({ show_on_login: parsed?.show_on_login !== false });
    } catch {
      return res.json({ show_on_login: true });
    }
  })
);

router.put(
  '/saas/public-display',
  authenticateToken,
  requirePermission('settings.manage'),
  asyncHandler(async (req, res) => {
    const showOnLogin = req.body?.show_on_login !== false;
    await writeActivityLog({
      user: req.user,
      module: 'system',
      workspace_id: req.user.workspace_id || 1,
      action_type: 'SYSTEM',
      target: 'PUBLIC_PLANS_VISIBILITY',
      detail: JSON.stringify({ show_on_login: showOnLogin }),
    });
    res.json({ ok: true, show_on_login: showOnLogin });
  })
);

module.exports = router;
