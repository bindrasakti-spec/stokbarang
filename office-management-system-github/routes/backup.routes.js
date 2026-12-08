'use strict';

const express = require('express');
const router = express.Router();

const { supabase, isSupabaseConfigured } = require('../services/supabase.service');
const mailerService = require('../services/mailer.service');
const {
  asyncHandler,
  authenticateToken,
  writeActivityLog,
} = require('../middleware/auth');
const { requirePermission } = require('../middleware/rbac');

const SCHED_TARGET = 'BACKUP_EMAIL_SCHEDULE';

async function getScheduleRow(workspaceId = 1) {
  if (!isSupabaseConfigured || !supabase) return { enabled: false, frequency: 'daily', time_wib: '23:00', recipients: [] };
  try {
    const { data } = await supabase
      .from('activity_logs')
      .select('detail')
      .eq('workspace_id', workspaceId)
      .eq('target', SCHED_TARGET)
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data && data.detail) return JSON.parse(data.detail);
  } catch {
    // ignore
  }
  return { enabled: false, frequency: 'daily', day_of_week: 1, time_wib: '23:00', recipients: [] };
}

async function saveScheduleRow(user, workspaceId, sched) {
  if (!supabase) return;
  await supabase.from('activity_logs').delete().eq('workspace_id', workspaceId).eq('target', SCHED_TARGET);
  await supabase.from('activity_logs').insert({
    workspace_id: workspaceId,
    module: 'system',
    user_id: user?.id || null,
    username: user?.username || 'cron',
    full_name: user?.full_name || 'System Scheduler',
    role: user?.role || 'superadmin',
    action_type: 'SYSTEM',
    target: SCHED_TARGET,
    detail: JSON.stringify(sched),
  });
}

function isCronAuthorized(req) {
  const secret = String(process.env.CRON_SECRET || '').trim();
  const auth = String(req.headers.authorization || '');
  return Boolean(secret && auth === `Bearer ${secret}`);
}

router.get(
  '/full-export',
  authenticateToken,
  requirePermission('backup.manage'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const bundle = await mailerService.buildFullWorkspaceExport(wsId);
    const filename = `oms_backup_ws${wsId}_${new Date().toISOString().slice(0, 10)}.json`;
    await writeActivityLog({
      user: req.user,
      module: 'system',
      workspace_id: wsId,
      action_type: 'EXPORT',
      target: filename,
      detail: 'Unduh backup JSON terintegrasi (Inventory + ISP Maps + POP + RBAC)',
    });
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.json(bundle);
  })
);

router.get(
  '/schedule',
  authenticateToken,
  requirePermission('backup.manage'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const sched = await getScheduleRow(wsId);
    res.json({
      ...sched,
      smtp_password: sched.smtp_password ? '********' : '',
    });
  })
);

router.put(
  '/schedule',
  authenticateToken,
  requirePermission('backup.manage'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const prev = await getScheduleRow(wsId);
    const incomingPass = String(req.body?.smtp_password || '').trim();
    const next = {
      enabled: Boolean(req.body?.enabled),
      frequency: req.body?.frequency === 'weekly' ? 'weekly' : 'daily',
      day_of_week: Number(req.body?.day_of_week ?? 1),
      time_wib: String(req.body?.time_wib || '23:00'),
      smtp_sender: String(req.body?.smtp_sender || prev.smtp_sender || '').trim(),
      smtp_password: incomingPass && !/^\*+$/.test(incomingPass) ? incomingPass : (prev.smtp_password || ''),
      recipients: Array.isArray(req.body?.recipients) ? req.body.recipients : (prev.recipients || []),
      last_sent_date: prev.last_sent_date || null,
    };
    await saveScheduleRow(req.user, wsId, next);
    res.json({ ok: true, enabled: next.enabled });
  })
);

router.post(
  '/send-email',
  authenticateToken,
  requirePermission('backup.manage'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const recipients = Array.isArray(req.body?.recipients)
      ? req.body.recipients
      : String(req.body?.to || process.env.BACKUP_EMAIL_TO || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);

    if (recipients.length === 0) {
      return res.status(400).json({ error: 'Alamat email penerima backup wajib diisi' });
    }

    const sched = await getScheduleRow(wsId);
    const bundle = await mailerService.buildFullWorkspaceExport(wsId);
    const filename = `oms_backup_ws${wsId}_${new Date().toISOString().slice(0, 10)}.json`;
    const incomingPass = String(req.body?.smtp_password || '').trim();
    const mailRes = await mailerService.sendBackupEmail({
      to: recipients.join(', '),
      subject: `[Backup Office Management System] ${new Date().toISOString().slice(0, 10)}`,
      text: `Terlampir backup database Office Management System (Inventory: ${bundle.inventory.items.length} barang, Maps POP: ${bundle.maps.state?.pops?.length || 0}, ODP: ${bundle.maps.state?.odps?.length || 0}, Pelanggan: ${bundle.maps.state?.customers?.length || 0}).`,
      attachmentName: filename,
      attachmentContent: JSON.stringify(bundle, null, 2),
      smtpUser: String(req.body?.smtp_sender || sched.smtp_sender || '').trim(),
      smtpPass: incomingPass && !/^\*+$/.test(incomingPass) ? incomingPass : (sched.smtp_password || ''),
    });

    if (!mailRes.ok) {
      return res.status(502).json({ error: mailRes.error || 'Gagal mengirim email backup' });
    }

    await writeActivityLog({
      user: req.user,
      module: 'system',
      workspace_id: wsId,
      action_type: 'EXPORT',
      target: filename,
      detail: `Kirim backup terintegrasi ke ${recipients.join(', ')}`,
    });

    res.json({ ok: true, sent_to: recipients.length, provider: mailRes.provider });
  })
);

// Vercel Cron GET alias untuk /api/backup/email
router.get(
  '/email',
  asyncHandler(async (req, res) => {
    if (!isCronAuthorized(req)) {
      return res.status(401).json({ error: 'Unauthorized cron trigger' });
    }
    const out = await executeAllWorkspacesScheduledBackup();
    res.json(out);
  })
);

// Endpoint kompatibel BNM (/api/backup/email)
router.post(
  '/email',
  authenticateToken,
  requirePermission('backup.manage'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const to = String(req.body?.to || req.body?.email || process.env.BACKUP_EMAIL_TO || '').trim();
    if (!to) return res.status(400).json({ ok: false, error: 'Email tujuan wajib diisi' });

    const sched = await getScheduleRow(wsId);
    const bundle = await mailerService.buildFullWorkspaceExport(wsId);
    const filename = `oms_backup_ws${wsId}_${new Date().toISOString().slice(0, 10)}.json`;
    const statePayload = bundle.maps?.state || req.body?.state || {};
    const mailRes = await mailerService.sendBackupEmail({
      to,
      subject: `[Backup Terpadu OMS] ${new Date().toISOString().slice(0, 10)}`,
      text: `Terlampir backup terpadu Office Management System (Inventory: ${bundle.inventory.items.length} barang, ${bundle.inventory.transactions.length} transaksi, ISP Maps: ${(statePayload.pops || []).length} POP, ${(statePayload.odps || []).length} ODP, ${(statePayload.customers || []).length} Pelanggan).`,
      attachmentName: filename,
      attachmentContent: JSON.stringify(bundle, null, 2),
      smtpUser: sched.smtp_sender || '',
      smtpPass: sched.smtp_password || '',
    });

    if (!mailRes.ok) {
      return res.status(502).json({ ok: false, error: mailRes.error || 'Gagal mengirim email backup' });
    }

    await writeActivityLog({
      user: req.user,
      module: 'maps',
      workspace_id: wsId,
      action_type: 'EXPORT',
      target: filename,
      detail: `Kirim backup ISP Maps ke ${to}`,
    });

    res.json({ ok: true, provider: mailRes.provider });
  })
);

async function executeScheduledBackup(wsId, force, reqUser) {
  const sched = await getScheduleRow(wsId);
  if (!force && !sched.enabled) return { success: false, skipped: true, reason: 'Jadwal tidak aktif' };

  const nowWib = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const todayWib = nowWib.toISOString().slice(0, 10);
  const nowHhMm = nowWib.toISOString().slice(11, 16);
  const nowDayWib = nowWib.getUTCDay();

  if (!force) {
    if (sched.last_sent_date === todayWib) {
      return { success: false, skipped: true, reason: 'Sudah dikirim hari ini' };
    }
    if (sched.frequency === 'weekly' && nowDayWib !== Number(sched.day_of_week ?? 1)) {
      return { success: false, skipped: true, reason: 'Belum hari jadwal mingguan' };
    }
    const targetHhMm = /^\d{2}:\d{2}$/.test(String(sched.time_wib || '').trim()) ? String(sched.time_wib).trim() : '23:00';
    if (nowHhMm < targetHhMm) {
      return { success: false, skipped: true, reason: `Menunggu jam jadwal (${targetHhMm} WIB)` };
    }
  }

  const recipients = Array.isArray(sched.recipients) && sched.recipients.length > 0
    ? sched.recipients
    : (process.env.BACKUP_EMAIL_TO ? [process.env.BACKUP_EMAIL_TO] : []);
  if (recipients.length === 0) {
    return { success: false, error: 'Belum ada penerima email backup terjadwal (centang minimal 1 email penerima).' };
  }

  const bundle = await mailerService.buildFullWorkspaceExport(wsId);
  const filename = `oms_scheduled_backup_${todayWib}.json`;
  const mailRes = await mailerService.sendBackupEmail({
    to: recipients.join(', '),
    subject: `[${force ? 'Uji Backup OMS' : 'Auto Backup OMS'}] ${todayWib}`,
    text: `Backup otomatis harian/mingguan Office Management System pada ${todayWib} ${nowHhMm} WIB (Inventory: ${bundle.inventory.items.length} barang, Maps POP: ${bundle.maps.state?.pops?.length || 0}, ODP: ${bundle.maps.state?.odps?.length || 0}, Pelanggan: ${bundle.maps.state?.customers?.length || 0}).`,
    attachmentName: filename,
    attachmentContent: JSON.stringify(bundle, null, 2),
    smtpUser: sched.smtp_sender || '',
    smtpPass: sched.smtp_password || '',
  });

  if (!mailRes.ok) {
    return { success: false, error: mailRes.error };
  }

  if (!force) {
    sched.last_sent_date = todayWib;
    await saveScheduleRow(reqUser, wsId, sched);
  }
  await writeActivityLog({
    user: reqUser || { username: 'scheduler', role: 'superadmin' },
    module: 'system',
    workspace_id: wsId,
    action_type: 'EXPORT',
    target: filename,
    detail: `${force ? 'Uji kirim' : 'Backup otomatis terjadwal'} dikirim ke ${recipients.join(', ')} (${mailRes.provider})`,
  });
  return { success: true, sent_to: recipients.length, provider: mailRes.provider };
}

async function executeAllWorkspacesScheduledBackup() {
  if (!isSupabaseConfigured || !supabase) return { success: false, skipped: true, reason: 'Supabase belum dikonfigurasi' };
  const { data } = await supabase
    .from('activity_logs')
    .select('workspace_id')
    .eq('target', SCHED_TARGET);
  const wsIds = Array.from(new Set((data || []).map((r) => Number(r.workspace_id || 1)).filter(Boolean)));
  if (wsIds.length === 0) wsIds.push(1);
  const results = [];
  for (const wsId of wsIds) {
    try {
      const r = await executeScheduledBackup(wsId, false, { username: 'auto-scheduler', role: 'superadmin' });
      results.push({ workspace_id: wsId, ...r });
    } catch (err) {
      results.push({ workspace_id: wsId, success: false, error: err.message });
    }
  }
  return { ok: true, results };
}

router.post(
  '/run-scheduled',
  authenticateToken,
  requirePermission('backup.manage'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const out = await executeScheduledBackup(wsId, Boolean(req.body?.force), req.user);
    if (out.error) return res.status(502).json({ error: out.error });
    res.json(out);
  })
);

const handleCronBackup = asyncHandler(async (req, res) => {
  if (!isCronAuthorized(req)) {
    return res.status(401).json({ error: 'Unauthorized cron trigger' });
  }
  const out = await executeAllWorkspacesScheduledBackup();
  res.json(out);
});

// Vercel Cron endpoint (autentikasi Bearer CRON_SECRET atau user backup.manage)
router.get('/cron', handleCronBackup);

module.exports = router;
module.exports.executeScheduledBackup = executeScheduledBackup;
module.exports.executeAllWorkspacesScheduledBackup = executeAllWorkspacesScheduledBackup;
module.exports.handleCronBackup = handleCronBackup;
