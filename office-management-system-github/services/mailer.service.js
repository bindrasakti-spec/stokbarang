'use strict';

const https = require('https');
const http = require('http');
const net = require('net');
const { URL } = require('url');
const nodemailer = require('nodemailer');
const {
  supabase,
  mapsSupabase,
  isSupabaseConfigured,
  isMapsConfigured,
  loadBnmState,
} = require('./supabase.service');

function inferSmtpHostPort(userEmail) {
  const envHost = String(process.env.SMTP_HOST || '').trim();
  const envPort = parseInt(process.env.SMTP_PORT || '0', 10);
  if (envHost) {
    const port = envPort || 587;
    return { host: envHost, port, secure: process.env.SMTP_SECURE === 'true' || port === 465 };
  }
  const domain = String(userEmail || '').split('@')[1]?.toLowerCase() || '';
  if (domain === 'outlook.com' || domain === 'hotmail.com' || domain === 'live.com' || domain === 'office365.com') {
    return { host: 'smtp.office365.com', port: 587, secure: false };
  }
  if (domain === 'yahoo.com' || domain === 'ymail.com') {
    return { host: 'smtp.mail.yahoo.com', port: 465, secure: true };
  }
  return { host: 'smtp.gmail.com', port: 465, secure: true };
}

function createSmtpTransporter(overrides = {}) {
  const user = String(overrides.smtpUser || process.env.SMTP_USER || '').trim();
  const pass = String(overrides.smtpPass || process.env.SMTP_PASS || '').trim().replace(/\s+/g, '');
  if (!user || !pass) return null;

  const inferred = inferSmtpHostPort(user);
  const host = String(overrides.smtpHost || inferred.host).trim();
  const port = Number(overrides.smtpPort || inferred.port) || 465;
  const secure = overrides.smtpSecure !== undefined ? Boolean(overrides.smtpSecure) : (port === 465 || inferred.secure);

  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    tls: { rejectUnauthorized: false },
    connectionTimeout: 12000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
}

function sendViaResend({ to, subject, html, text, attachmentName, attachmentContent }) {
  return new Promise((resolve) => {
    const apiKey = String(process.env.RESEND_API_KEY || '').trim();
    if (!apiKey) return resolve({ ok: false, skipped: true, reason: 'RESEND_API_KEY belum dikonfigurasi' });

    const from = String(process.env.BACKUP_FROM_EMAIL || process.env.SMTP_FROM || 'Office Management System <onboarding@resend.dev>').trim();
    const payloadObj = {
      from,
      to: Array.isArray(to) ? to : [to],
      subject,
      html: html || `<pre>${text || ''}</pre>`,
      text: text || '',
    };
    if (attachmentName && attachmentContent) {
      payloadObj.attachments = [
        {
          filename: attachmentName,
          content: Buffer.from(attachmentContent, 'utf8').toString('base64'),
        },
      ];
    }

    const body = JSON.stringify(payloadObj);
    const req = https.request(
      'https://api.resend.com/emails',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => { raw += c; });
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve({ ok: true, provider: 'resend', response: raw });
          } else {
            resolve({ ok: false, provider: 'resend', reason: `Resend HTTP ${res.statusCode}: ${raw}` });
          }
        });
      }
    );
    req.on('error', (err) => resolve({ ok: false, provider: 'resend', reason: err.message }));
    req.setTimeout(12000, () => {
      req.destroy();
      resolve({ ok: false, provider: 'resend', reason: 'Timeout Resend API' });
    });
    req.write(body);
    req.end();
  });
}

/**
 * Kirim email menggunakan Nodemailer SMTP (utama) atau Resend HTTPS API (fallback).
 */
async function sendBackupEmail({ to, subject, html, text, attachmentName, attachmentContent, smtpUser, smtpPass, smtpHost, smtpPort }) {
  const recipient = String(to || process.env.BACKUP_EMAIL_TO || '').trim();
  if (!recipient) {
    return { ok: false, error: 'Alamat email tujuan backup belum diatur' };
  }

  const transporter = createSmtpTransporter({ smtpUser, smtpPass, smtpHost, smtpPort });
  if (transporter) {
    const senderAddr = String(smtpUser || process.env.SMTP_FROM || process.env.SMTP_USER || 'noreply@office-system.local').trim();
    const mailOptions = {
      from: senderAddr,
      to: recipient,
      subject,
      text: text || '',
      html: html || undefined,
      attachments: attachmentName && attachmentContent
        ? [{ filename: attachmentName, content: attachmentContent, contentType: 'application/json' }]
        : [],
    };
    try {
      const info = await transporter.sendMail(mailOptions);
      return { ok: true, provider: 'smtp', messageId: info.messageId };
    } catch (err) {
      // Jika SMTP gagal dan RESEND_API_KEY tersedia, coba fallback Resend
      const resendFallback = await sendViaResend({ to: recipient, subject, html, text, attachmentName, attachmentContent });
      if (resendFallback.ok) return resendFallback;
      return {
        ok: false,
        error: `Gagal mengirim email SMTP (${err.message || 'koneksi/auth SMTP gagal'}). Pastikan Gmail Pengirim & App Password 16 digit benar.`,
      };
    }
  }

  const resendRes = await sendViaResend({ to: recipient, subject, html, text, attachmentName, attachmentContent });
  if (resendRes.ok) return resendRes;

  return {
    ok: false,
    error: 'Konfigurasi email belum lengkap. Isi Email Pengirim (Gmail) & App Password pada Pengaturan Backup, atau setel SMTP_HOST/SMTP_USER/SMTP_PASS / RESEND_API_KEY di environment.',
    detail: resendRes.reason,
  };
}

function buildMonthlyResumeSnapshot(items = [], transactions = []) {
  const monthSet = new Set([new Date().toISOString().slice(0, 7)]);
  (transactions || []).forEach((t) => {
    const m = String(t?.date || '').slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(m)) monthSet.add(m);
  });
  const sortedMonths = Array.from(monthSet).sort();
  const byMonth = {};
  sortedMonths.forEach((monthKey) => {
    const rows = (items || []).map((it) => {
      let openStock = Number(it.initial_stock || 0);
      let inQty = 0;
      let outQty = 0;
      (transactions || []).forEach((tx) => {
        if (String(tx.item_id) !== String(it.id)) return;
        const m = String(tx.date || '').slice(0, 7);
        const qty = Number(tx.quantity || 0);
        if (!m || !Number.isFinite(qty)) return;
        if (m < monthKey) {
          openStock += tx.type === 'IN' ? qty : -qty;
        } else if (m === monthKey) {
          if (tx.type === 'IN') inQty += qty;
          else if (tx.type === 'OUT') outQty += qty;
        }
      });
      return {
        item_id: it.id,
        sku: it.sku,
        name: it.name,
        unit: it.unit,
        opening_stock: openStock,
        in_qty: inQty,
        out_qty: outQty,
        closing_stock: openStock + inQty - outQty,
      };
    });
    byMonth[monthKey] = rows;
  });
  return byMonth;
}

/**
 * Kumpulkan seluruh data Inventory (barang, transaksi harian, resume bulanan, folder pelanggan) + ISP Maps + POP Devices.
 */
async function buildFullWorkspaceExport(workspaceId = 1) {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase belum dikonfigurasi');
  }

  const [
    itemsRes,
    txRes,
    custRes,
    custGenapRes,
    logsRes,
    folderSettRes,
    folderLogsRes,
    folderMManualRes,
    folderYManualRes,
    folderDelMRes,
    folderDelYRes,
    usersRes,
    rolesRes,
  ] = await Promise.all([
    supabase.from('items').select('*').eq('workspace_id', workspaceId).order('id', { ascending: true }),
    supabase.from('transactions').select('*').eq('workspace_id', workspaceId).order('id', { ascending: true }),
    supabase.from('customers').select('*').eq('workspace_id', workspaceId).order('id', { ascending: true }),
    supabase.from('customers_genap').select('*').eq('workspace_id', workspaceId).order('id', { ascending: true }),
    supabase.from('activity_logs').select('*').eq('workspace_id', workspaceId).order('id', { ascending: false }).limit(1500),
    supabase.from('folder_settings').select('*'),
    supabase.from('folder_logs').select('*').order('date', { ascending: false }),
    supabase.from('folder_monthly_manual').select('*'),
    supabase.from('folder_yearly_manual').select('*'),
    supabase.from('folder_deleted_months').select('*'),
    supabase.from('folder_deleted_years').select('*'),
    supabase.from('users').select('id, username, role, permissions, areas, is_active, custom_role_name, created_at').eq('workspace_id', workspaceId).order('id', { ascending: true }),
    supabase.from('roles').select('*').order('code', { ascending: true }),
  ]);

  const items = itemsRes.data || [];
  const itemById = new Map(items.map((it) => [String(it.id), it]));
  const transactions = (txRes.data || []).map((tx) => {
    const it = itemById.get(String(tx.item_id));
    return {
      ...tx,
      sku: tx.sku || it?.sku || '',
      item_name: tx.item_name || it?.name || '',
    };
  });
  const monthlyResume = buildMonthlyResumeSnapshot(items, transactions);

  const buildFolderBundle = (comp) => {
    const c = String(comp).toUpperCase();
    const sett = (folderSettRes.data || []).find((s) => String(s.company || '').toUpperCase() === c);
    const monthlyManual = {};
    (folderMManualRes.data || []).filter((m) => String(m.company || '').toUpperCase() === c).forEach((m) => {
      monthlyManual[m.month] = m;
    });
    const yearlyManual = {};
    (folderYManualRes.data || []).filter((y) => String(y.company || '').toUpperCase() === c).forEach((y) => {
      yearlyManual[y.year] = y;
    });
    return {
      base_customers: Number(sett?.base_customers || 0),
      customer_logs: (folderLogsRes.data || []).filter((l) => String(l.company || '').toUpperCase() === c),
      monthly_manual: monthlyManual,
      yearly_manual: yearlyManual,
      deleted_months: (folderDelMRes.data || []).filter((d) => String(d.company || '').toUpperCase() === c).map((d) => d.month),
      deleted_years: (folderDelYRes.data || []).filter((d) => String(d.company || '').toUpperCase() === c).map((d) => d.year),
    };
  };

  const folderGmdp = buildFolderBundle('GMDP');
  const folderGenap = buildFolderBundle('GENAP');

  let bnmState = null;
  let popDevices = [];
  let popMaintenance = [];
  if (isMapsConfigured && mapsSupabase) {
    try {
      const st = await loadBnmState(workspaceId);
      bnmState = st?.state || st?.data || null;
      const [pd, pm] = await Promise.all([
        mapsSupabase.from('pop_devices').select('*').order('id', { ascending: true }),
        mapsSupabase.from('pop_device_maintenance').select('*').order('id', { ascending: true }),
      ]);
      if (!pd.error) popDevices = pd.data || [];
      if (!pm.error) popMaintenance = pm.data || [];
    } catch {
      // Maps state optional
    }
  }

  return {
    exported_at: new Date().toISOString(),
    format: 'office-management-system-unified-v1',
    workspace_id: workspaceId,
    inventory_db: {
      items,
      transactions,
      users: usersRes.data || [],
    },
    inventory: {
      items,
      transactions,
      monthly_resume: monthlyResume,
      customers: custRes.data || [],
      customers_genap: custGenapRes.data || [],
      activity_logs: logsRes.data || [],
      folder_settings: folderSettRes.data || [],
      folder_logs: folderLogsRes.data || [],
      folder_monthly_manual: folderMManualRes.data || [],
      folder_yearly_manual: folderYManualRes.data || [],
    },
    folder_gmdp: folderGmdp,
    folder_genap: folderGenap,
    rbac: {
      users: usersRes.data || [],
      roles: rolesRes.data || [],
    },
    maps: {
      state: bnmState,
      pop_devices: popDevices,
      pop_device_maintenance: popMaintenance,
    },
    // Top-level aliases untuk kompatibilitas backward dengan import-merge Inventory lama
    items,
    transactions,
    monthly_resume: monthlyResume,
    customers: custRes.data || [],
    customers_genap: custGenapRes.data || [],
    activity_logs: logsRes.data || [],
    folder_settings: folderSettRes.data || [],
  };
}

/**
 * Kirim pesan WhatsApp melalui Fonnte API atau Webhook eksternal.
 */
function sendWhatsAppMessage({ provider, fonnteToken, webhookUrl, target, message }) {
  return new Promise((resolve) => {
    const cleanTarget = String(target || '').trim();
    const cleanMsg = String(message || '').trim();
    if (!cleanTarget || !cleanMsg) {
      return resolve({ ok: false, error: 'Nomor/Target dan pesan WhatsApp wajib diisi' });
    }

    if (provider === 'webhook' && webhookUrl) {
      let parsed;
      try {
        parsed = new URL(webhookUrl);
      } catch {
        return resolve({ ok: false, error: 'URL Webhook tidak valid' });
      }
      const client = parsed.protocol === 'https:' ? https : http;
      const body = JSON.stringify({ target: cleanTarget, message: cleanMsg, source: 'office-management-system' });
      const req = client.request(
        parsed,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
        },
        (res) => {
          let raw = '';
          res.on('data', (c) => { raw += c; });
          res.on('end', () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, statusCode: res.statusCode, response: raw }));
        }
      );
      req.on('error', (err) => resolve({ ok: false, error: err.message }));
      req.setTimeout(10000, () => {
        req.destroy();
        resolve({ ok: false, error: 'Timeout menghubungi Webhook WhatsApp' });
      });
      req.write(body);
      req.end();
      return;
    }

    const token = String(fonnteToken || process.env.FONNTE_TOKEN || '').trim();
    if (!token) {
      return resolve({ ok: false, error: 'Token Fonnte belum dikonfigurasi' });
    }
    const form = new URLSearchParams({ target: cleanTarget, message: cleanMsg }).toString();
    const req = https.request(
      'https://api.fonnte.com/send',
      {
        method: 'POST',
        headers: {
          Authorization: token,
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(form),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => { raw += c; });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(raw);
            resolve({ ok: Boolean(parsed.status) || (res.statusCode >= 200 && res.statusCode < 300), response: parsed });
          } catch {
            resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, response: raw });
          }
        });
      }
    );
    req.on('error', (err) => resolve({ ok: false, error: err.message }));
    req.setTimeout(10000, () => {
      req.destroy();
      resolve({ ok: false, error: 'Timeout menghubungi Fonnte API' });
    });
    req.write(form);
    req.end();
  });
}

module.exports = {
  createSmtpTransporter,
  sendBackupEmail,
  buildFullWorkspaceExport,
  sendWhatsAppMessage,
  // Keep unused network imports out? Keep net/tls available if future raw SMTP needed
  _checkSmtpSocket: (host, port) => new Promise((r) => {
    const s = net.connect(port, host, () => { s.destroy(); r(true); });
    s.on('error', () => r(false));
  }),
};
