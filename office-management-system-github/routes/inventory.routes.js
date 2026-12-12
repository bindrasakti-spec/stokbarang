'use strict';

const express = require('express');
const https = require('https');
const http = require('http');
const router = express.Router();

const {
  supabase,
  isSupabaseConfigured,
} = require('../services/supabase.service');
const mailerService = require('../services/mailer.service');
const {
  normalizeRole,
  hasPermission,
  needsDeleteApproval,
} = require('../config/permissions');
const {
  asyncHandler,
  authenticateToken,
  writeActivityLog,
} = require('../middleware/auth');
const {
  requirePermission,
  requireAnyPermission,
  requireLogAccess,
  requireSuperadmin,
} = require('../middleware/rbac');

const INTERNAL_CONFIG_TARGETS = new Set([
  'ITEM_NOTIF_PREFS',
  'BACKUP_EMAIL_SCHEDULE',
  'WA_LOW_STOCK_SETTINGS',
  'STOCK_MUTATION_REASONS',
]);

const DEFAULT_STOCK_REASONS = [
  'Restok',
  'Pembelian',
  'Dismantle',
  'Pemasangan',
  'Maintenance',
  'Dijual',
  'Dipinjam',
  'Rusak / Hilang',
  'Lainnya',
];

function isDismantleReason(reason) {
  return /dismantle|cabut|bongkar|tarik\s*ulang/i.test(String(reason || ''));
}

async function getConfigJsonFromLogs(workspaceId, targetKey, fallbackObj) {
  if (!supabase) return fallbackObj;
  try {
    const { data } = await supabase
      .from('activity_logs')
      .select('detail')
      .eq('workspace_id', workspaceId)
      .eq('target', targetKey)
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data && data.detail) {
      return JSON.parse(data.detail);
    }
  } catch {
    // ignore parse error
  }
  return fallbackObj;
}

async function saveConfigJsonToLogs(user, workspaceId, targetKey, obj) {
  if (!supabase) return;
  await supabase
    .from('activity_logs')
    .delete()
    .eq('workspace_id', workspaceId)
    .eq('target', targetKey);

  await supabase.from('activity_logs').insert({
    workspace_id: workspaceId,
    module: 'system',
    user_id: user.id || null,
    username: user.username || 'system',
    full_name: user.full_name || user.username || 'System',
    role: user.role || 'superadmin',
    action_type: 'SYSTEM',
    target: targetKey,
    detail: JSON.stringify(obj),
  });
}

async function enqueueDeleteRequest(user, entity, label, payload) {
  const wsId = user.workspace_id || 1;
  const reqObj = {
    status: 'PENDING',
    entity,
    label,
    payload: payload || {},
    resolved_by: null,
    resolved_at: null,
  };
  const { data, error } = await supabase
    .from('activity_logs')
    .insert({
      workspace_id: wsId,
      module: 'inventory',
      user_id: user.id || null,
      username: user.username || '-',
      full_name: user.full_name || user.username || '-',
      role: user.role || '-',
      action_type: 'APPROVAL',
      target: 'DELETE_REQUEST',
      detail: JSON.stringify(reqObj),
    })
    .select('id')
    .single();
  if (error) throw new Error(error.message);
  return {
    pending_approval: true,
    request_id: data.id,
    message: 'Permintaan hapus data telah dikirim dan menunggu persetujuan Superadmin.',
  };
}

function validateCompanyFolder(rawComp) {
  const comp = String(rawComp || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  return /^[A-Z0-9_-]{2,24}$/.test(comp) ? comp : null;
}

const DEFAULT_CUSTOMER_FOLDERS = [
  { code: 'GMDP', label: 'Pelanggan GMDP', icon: 'building-2', isSystem: true },
  { code: 'GENAP', label: 'Pelanggan GeNAP', icon: 'network', isSystem: true },
];

async function triggerLowStockWaIfNeeded(wsId, updatedItem) {
  try {
    const waCfg = await getConfigJsonFromLogs(wsId, 'WA_LOW_STOCK_SETTINGS', { enabled: false });
    if (!waCfg.enabled || !waCfg.wa_numbers) return;
    const itemPrefs = await getConfigJsonFromLogs(wsId, 'ITEM_NOTIF_PREFS', {});
    const mode = itemPrefs[String(updatedItem.id)] || 'all';
    if (mode === 'off' || mode === 'none') return;

    const stock = Number(updatedItem.current_stock || 0);
    const minStock = Number(updatedItem.min_stock || 0);
    if (stock > minStock) return;
    if (mode === 'zero_only' && stock > 0) return;
    if (waCfg.notify_on_zero_only !== false && mode !== 'always' && stock > 0) return;

    const numbers = String(waCfg.wa_numbers || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (numbers.length === 0) return;

    const statusTag = stock <= 0 ? 'HABIS (0)' : `MENIPIS (${stock}/${minStock})`;
    const msg = `⚠️ *PERINGATAN STOK ${statusTag}*\nBarang: [${updatedItem.sku}] ${updatedItem.name}\nSisa Stok: *${stock} ${updatedItem.unit}*\nMinimum: ${minStock} ${updatedItem.unit}`;

    for (const num of numbers.slice(0, 5)) {
      await mailerService.sendWhatsAppMessage({
        provider: waCfg.wa_provider || 'fonnte',
        fonnteToken: waCfg.wa_api_token,
        webhookUrl: waCfg.wa_api_token,
        target: num,
        message: msg,
      });
    }
  } catch {
    // Non-fatal WA notification
  }
}

router.use(
  ['/items', '/transactions', '/reports', '/folder', '/delete-requests', '/logs', '/database', '/notifications', '/inventory'],
  authenticateToken
);

// ==================== MASTER BARANG (/api/items) ====================
router.get(
  '/items',
  requirePermission('inventory.view'),
  asyncHandler(async (req, res) => {
    if (!isSupabaseConfigured || !supabase) return res.json([]);
    const wsId = req.user.workspace_id || 1;
    const [{ data: items, error }, notifPrefs] = await Promise.all([
      supabase.from('items').select('*').eq('workspace_id', wsId).order('name', { ascending: true }),
      getConfigJsonFromLogs(wsId, 'ITEM_NOTIF_PREFS', {}),
    ]);
    if (error) return res.status(500).json({ error: error.message });

    const enriched = (items || []).map((it) => {
      const rawMode = notifPrefs[String(it.id)] || 'all';
      return {
        ...it,
        notif_mode: rawMode === 'off' ? 'none' : rawMode,
      };
    });
    res.json(enriched);
  })
);

router.post(
  '/items',
  requirePermission('inventory.create'),
  asyncHandler(async (req, res) => {
    if (!supabase) return res.status(503).json({ error: 'Database belum siap' });
    const wsId = req.user.workspace_id || 1;
    const sku = String(req.body?.sku || '').trim().toUpperCase();
    const name = String(req.body?.name || '').trim();
    const category = String(req.body?.category || 'Lainnya').trim();
    const unit = String(req.body?.unit || 'Pcs').trim();
    const minStock = Math.max(0, parseInt(req.body?.min_stock ?? '5', 10) || 0);
    const price = Math.max(0, parseFloat(req.body?.price ?? '0') || 0);
    const initialStock = Math.max(0, parseInt(req.body?.initial_stock ?? '0', 10) || 0);

    if (!sku || !name) {
      return res.status(400).json({ error: 'Kode SKU dan Nama Barang wajib diisi' });
    }

    const { data: dup } = await supabase.from('items').select('id').ilike('sku', sku).maybeSingle();
    if (dup) {
      return res.status(409).json({ error: `Kode SKU '${sku}' sudah digunakan` });
    }

    const { data: item, error } = await supabase
      .from('items')
      .insert({
        workspace_id: wsId,
        sku,
        name,
        category,
        unit,
        min_stock: minStock,
        price,
        initial_stock: initialStock,
        current_stock: initialStock,
      })
      .select('*')
      .single();

    if (error) return res.status(500).json({ error: error.message });

    await writeActivityLog({
      user: req.user,
      module: 'inventory',
      workspace_id: wsId,
      action_type: 'EDIT',
      target: `${sku} - ${name}`,
      detail: `Tambah barang baru (${category}), stok awal: ${initialStock} ${unit}`,
    });

    res.status(201).json(item);
  })
);

router.put(
  '/items/:id',
  requirePermission('inventory.edit'),
  asyncHandler(async (req, res) => {
    if (!supabase) return res.status(503).json({ error: 'Database belum siap' });
    const id = parseInt(req.params.id, 10);
    const wsId = req.user.workspace_id || 1;
    const { data: existing } = await supabase
      .from('items')
      .select('*')
      .eq('id', id)
      .eq('workspace_id', wsId)
      .maybeSingle();

    if (!existing) return res.status(404).json({ error: 'Barang tidak ditemukan' });

    const sku = req.body?.sku ? String(req.body.sku).trim().toUpperCase() : existing.sku;
    const name = req.body?.name ? String(req.body.name).trim() : existing.name;
    const category = req.body?.category ? String(req.body.category).trim() : existing.category;
    const unit = req.body?.unit ? String(req.body.unit).trim() : existing.unit;
    const minStock = req.body?.min_stock !== undefined ? Math.max(0, parseInt(req.body.min_stock, 10) || 0) : existing.min_stock;
    const price = req.body?.price !== undefined ? Math.max(0, parseFloat(req.body.price) || 0) : existing.price;

    const patch = { sku, name, category, unit, min_stock: minStock, price };
    if (req.body?.current_stock !== undefined && normalizeRole(req.user.role) === 'superadmin') {
      patch.current_stock = Math.max(0, parseInt(req.body.current_stock, 10) || 0);
    }

    const { data, error } = await supabase.from('items').update(patch).eq('id', id).select('*').single();
    if (error) return res.status(500).json({ error: error.message });

    await writeActivityLog({
      user: req.user,
      module: 'inventory',
      workspace_id: wsId,
      action_type: 'EDIT',
      target: `${data.sku} - ${data.name}`,
      detail: `Perbarui data barang (Min Stok: ${data.min_stock}, Harga: Rp ${data.price})`,
    });

    res.json(data);
  })
);

router.put(
  '/items/:id/notif-mode',
  requirePermission('inventory.edit'),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    const wsId = req.user.workspace_id || 1;
    const raw = String(req.body?.notif_mode || 'all').trim();
    const mode = raw === 'off' || raw === 'none'
      ? 'none'
      : (raw === 'zero_only' ? 'zero_only' : 'all');
    const prefs = await getConfigJsonFromLogs(wsId, 'ITEM_NOTIF_PREFS', {});
    prefs[id] = mode;
    await saveConfigJsonToLogs(req.user, wsId, 'ITEM_NOTIF_PREFS', prefs);
    res.json({ ok: true, id: Number(id), notif_mode: mode });
  })
);

router.delete(
  '/items/:id',
  requirePermission('inventory.delete'),
  asyncHandler(async (req, res) => {
    if (!supabase) return res.status(503).json({ error: 'Database belum siap' });
    const id = parseInt(req.params.id, 10);
    const wsId = req.user.workspace_id || 1;

    const { data: existing } = await supabase
      .from('items')
      .select('id, sku, name')
      .eq('id', id)
      .eq('workspace_id', wsId)
      .maybeSingle();
    if (!existing) return res.status(404).json({ error: 'Barang tidak ditemukan' });

    if (needsDeleteApproval(req.user)) {
      const queued = await enqueueDeleteRequest(req.user, 'item', `[${existing.sku}] ${existing.name}`, { id });
      return res.json(queued);
    }

    const { error } = await supabase.from('items').delete().eq('id', id);
    if (error) return res.status(500).json({ error: error.message });

    await writeActivityLog({
      user: req.user,
      module: 'inventory',
      workspace_id: wsId,
      action_type: 'EDIT',
      target: `${existing.sku} - ${existing.name}`,
      detail: 'Hapus barang dari Master Inventory',
    });
    res.json({ success: true });
  })
);

router.post(
  '/items/bulk-delete',
  requirePermission('inventory.delete'),
  asyncHandler(async (req, res) => {
    if (!supabase) return res.status(503).json({ error: 'Database belum siap' });
    const wsId = req.user.workspace_id || 1;
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map((n) => parseInt(n, 10)).filter(Number.isFinite) : [];
    if (ids.length === 0) return res.status(400).json({ error: 'Pilih minimal satu barang' });

    if (needsDeleteApproval(req.user)) {
      const queued = await enqueueDeleteRequest(req.user, 'items_bulk', `${ids.length} Barang Terpilih`, { ids });
      return res.json(queued);
    }

    const { error } = await supabase.from('items').delete().eq('workspace_id', wsId).in('id', ids);
    if (error) return res.status(500).json({ error: error.message });

    await writeActivityLog({
      user: req.user,
      module: 'inventory',
      workspace_id: wsId,
      action_type: 'EDIT',
      target: `${ids.length} Barang`,
      detail: `Hapus massal ${ids.length} barang (ID: ${ids.join(', ')})`,
    });
    res.json({ success: true, deleted_count: ids.length });
  })
);

// ==================== TRANSAKSI STOK (/api/transactions) ====================
router.get(
  '/transactions',
  requirePermission('inventory.view'),
  asyncHandler(async (req, res) => {
    if (!supabase) return res.json([]);
    const wsId = req.user.workspace_id || 1;

    let query = supabase
      .from('transactions')
      .select('*, items(sku, name, category, unit), users(username, full_name)')
      .eq('workspace_id', wsId)
      .order('date', { ascending: false })
      .order('id', { ascending: false });

    if (req.query?.date) query = query.eq('date', String(req.query.date));
    if (req.query?.type && ['IN', 'OUT'].includes(String(req.query.type).toUpperCase())) {
      query = query.eq('type', String(req.query.type).toUpperCase());
    }
    if (req.query?.month) query = query.like('date', `${String(req.query.month)}%`);
    if (req.query?.item_id) query = query.eq('item_id', parseInt(req.query.item_id, 10));

    const { data, error } = await query;
    if (error) return res.status(500).json({ error: error.message });

    const flat = (data || []).map((t) => ({
      ...t,
      sku: t.items?.sku || '-',
      item_name: t.items?.name || '-',
      category: t.items?.category || '-',
      unit: t.items?.unit || 'Pcs',
      username: t.users?.username || '-',
      user_name: t.users?.full_name || t.users?.username || '-',
    }));
    res.json(flat);
  })
);

router.post(
  '/transactions',
  requirePermission('inventory.create'),
  asyncHandler(async (req, res) => {
    if (!supabase) return res.status(503).json({ error: 'Database belum siap' });
    const wsId = req.user.workspace_id || 1;
    const itemId = parseInt(req.body?.item_id, 10);
    const type = String(req.body?.type || '').toUpperCase();
    const quantity = parseInt(req.body?.quantity, 10);
    const reason = String(req.body?.reason || '').trim();
    const date = String(req.body?.date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const notes = String(req.body?.notes || '').trim();
    const sellPrice = Math.max(0, parseFloat(req.body?.sell_price || '0') || 0);
    const totalSellPrice = req.body?.total_sell_price !== undefined
      ? Math.max(0, parseFloat(req.body.total_sell_price) || 0)
      : sellPrice * (Number.isFinite(quantity) ? quantity : 0);

    if (!Number.isFinite(itemId) || !['IN', 'OUT'].includes(type) || !Number.isFinite(quantity) || quantity <= 0 || !reason) {
      return res.status(400).json({ error: 'Data transaksi tidak lengkap (item, tipe IN/OUT, jumlah > 0, dan alasan wajib diisi)' });
    }

    const { data: item, error: itemErr } = await supabase
      .from('items')
      .select('*')
      .eq('id', itemId)
      .eq('workspace_id', wsId)
      .maybeSingle();

    if (itemErr) return res.status(500).json({ error: itemErr.message });
    if (!item) return res.status(404).json({ error: 'Barang tidak ditemukan' });

    // Anti double-submit dalam 5 detik terakhir
    const fiveSecAgo = new Date(Date.now() - 5000).toISOString();
    const { data: recentDup } = await supabase
      .from('transactions')
      .select('id')
      .eq('workspace_id', wsId)
      .eq('item_id', itemId)
      .eq('type', type)
      .eq('quantity', quantity)
      .eq('reason', reason)
      .eq('user_id', req.user.id)
      .gte('created_at', fiveSecAgo)
      .limit(1);

    if (recentDup && recentDup.length > 0) {
      return res.status(429).json({ error: 'Transaksi identik baru saja dikirim (<5 detik). Abaikan klik ganda.' });
    }

    const currentStock = Number(item.current_stock || 0);
    if (type === 'OUT' && quantity > currentStock) {
      return res.status(400).json({
        error: `Stok "${item.name}" tidak mencukupi! Stok tersedia: ${currentStock} ${item.unit}, diminta: ${quantity} ${item.unit}`,
      });
    }

    const nextStock = type === 'IN' ? currentStock + quantity : currentStock - quantity;

    const { data: tx, error: txErr } = await supabase
      .from('transactions')
      .insert({
        workspace_id: wsId,
        item_id: itemId,
        type,
        quantity,
        reason,
        date,
        notes,
        sell_price: sellPrice,
        total_sell_price: totalSellPrice,
        user_id: req.user.id,
      })
      .select('*')
      .single();

    if (txErr) return res.status(500).json({ error: txErr.message });

    const { data: updatedItem, error: updErr } = await supabase
      .from('items')
      .update({ current_stock: nextStock })
      .eq('id', itemId)
      .select('*')
      .single();

    if (updErr) return res.status(500).json({ error: updErr.message });

    await writeActivityLog({
      user: req.user,
      module: 'inventory',
      workspace_id: wsId,
      action_type: 'EDIT',
      target: `${item.sku} - ${item.name}`,
      detail: `${type === 'IN' ? 'Masuk' : 'Keluar'} ${quantity} ${item.unit} (${reason}) — Stok: ${currentStock} -> ${nextStock}`,
    });

    if (type === 'OUT' && updatedItem) {
      triggerLowStockWaIfNeeded(wsId, updatedItem);
    }

    res.status(201).json({
      ...tx,
      current_stock: nextStock,
    });
  })
);

router.delete(
  '/transactions/:id',
  requirePermission('inventory.delete'),
  asyncHandler(async (req, res) => {
    if (!supabase) return res.status(503).json({ error: 'Database belum siap' });
    const id = parseInt(req.params.id, 10);
    const wsId = req.user.workspace_id || 1;

    const { data: tx } = await supabase
      .from('transactions')
      .select('*, items(sku, name, current_stock)')
      .eq('id', id)
      .eq('workspace_id', wsId)
      .maybeSingle();
    if (!tx) return res.status(404).json({ error: 'Transaksi tidak ditemukan' });

    if (needsDeleteApproval(req.user)) {
      const queued = await enqueueDeleteRequest(
        req.user,
        'transaction',
        `${tx.type} ${tx.quantity}x ${tx.items?.name || ''} (${tx.date})`,
        { id }
      );
      return res.json(queued);
    }

    const curStock = Number(tx.items?.current_stock || 0);
    const reverted = tx.type === 'IN' ? curStock - Number(tx.quantity || 0) : curStock + Number(tx.quantity || 0);
    if (reverted < 0) {
      return res.status(400).json({ error: 'Tidak dapat menghapus transaksi masuk karena stok akhir akan menjadi minus' });
    }

    await supabase.from('items').update({ current_stock: reverted }).eq('id', tx.item_id);
    await supabase.from('transactions').delete().eq('id', id);

    await writeActivityLog({
      user: req.user,
      module: 'inventory',
      workspace_id: wsId,
      action_type: 'EDIT',
      target: tx.items?.name || `TX#${id}`,
      detail: `Hapus transaksi ${tx.type} ${tx.quantity}x (${tx.date}), stok disesuaikan -> ${reverted}`,
    });
    res.json({ success: true });
  })
);

router.post(
  '/transactions/bulk-delete',
  requirePermission('inventory.delete'),
  asyncHandler(async (req, res) => {
    if (!supabase) return res.status(503).json({ error: 'Database belum siap' });
    const wsId = req.user.workspace_id || 1;
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map((n) => parseInt(n, 10)).filter(Number.isFinite) : [];
    if (ids.length === 0) return res.status(400).json({ error: 'Pilih minimal satu transaksi' });

    if (needsDeleteApproval(req.user)) {
      const queued = await enqueueDeleteRequest(req.user, 'transactions_bulk', `${ids.length} Transaksi Terpilih`, { ids });
      return res.json(queued);
    }

    const { data: targetTxs } = await supabase.from('transactions').select('*').eq('workspace_id', wsId).in('id', ids);
    const deltaByItem = {};
    (targetTxs || []).forEach((tx) => {
      const d = tx.type === 'IN' ? -Number(tx.quantity || 0) : Number(tx.quantity || 0);
      deltaByItem[tx.item_id] = (deltaByItem[tx.item_id] || 0) + d;
    });

    const itemIds = Object.keys(deltaByItem).map(Number);
    if (itemIds.length > 0) {
      const { data: items } = await supabase.from('items').select('id, name, current_stock').in('id', itemIds);
      for (const it of items || []) {
        const nextStock = Number(it.current_stock || 0) + (deltaByItem[it.id] || 0);
        if (nextStock < 0) {
          return res.status(400).json({ error: `Stok "${it.name}" akan menjadi minus jika transaksi dihapus.` });
        }
      }
      for (const it of items || []) {
        await supabase
          .from('items')
          .update({ current_stock: Number(it.current_stock || 0) + (deltaByItem[it.id] || 0) })
          .eq('id', it.id);
      }
    }

    await supabase.from('transactions').delete().eq('workspace_id', wsId).in('id', ids);
    await writeActivityLog({
      user: req.user,
      module: 'inventory',
      workspace_id: wsId,
      action_type: 'EDIT',
      target: `${ids.length} Transaksi`,
      detail: `Hapus massal ${ids.length} transaksi & kembalikan stok`,
    });
    res.json({ success: true });
  })
);

// ==================== RESUME BULANAN (/api/reports/monthly) ====================
router.get(
  '/reports/monthly',
  requirePermission('inventory.view'),
  asyncHandler(async (req, res) => {
    if (!supabase) return res.json({ month: '', items: [], daily: [], reasons: [], totals: {} });
    const wsId = req.user.workspace_id || 1;
    const month = String(req.query?.month || new Date().toISOString().slice(0, 7)).slice(0, 7);

    const [{ data: items }, { data: allTxs }] = await Promise.all([
      supabase.from('items').select('*').eq('workspace_id', wsId).order('name', { ascending: true }),
      supabase.from('transactions').select('*').eq('workspace_id', wsId),
    ]);

    const txs = allTxs || [];
    const monthPrefix = `${month}-`;

    const beforeDeltaByItem = {};
    const monthTxs = [];
    txs.forEach((t) => {
      const dStr = String(t.date || '');
      if (dStr.startsWith(monthPrefix)) {
        monthTxs.push(t);
      } else if (dStr < monthPrefix) {
        const d = t.type === 'IN' ? Number(t.quantity || 0) : -Number(t.quantity || 0);
        beforeDeltaByItem[t.item_id] = (beforeDeltaByItem[t.item_id] || 0) + d;
      }
    });

    const dailyMap = new Map();
    const reasonMap = new Map();
    const itemStatsMap = new Map();

    monthTxs.forEach((t) => {
      const qty = Number(t.quantity || 0);
      const isDism = t.type === 'IN' && isDismantleReason(t.reason);
      const rLower = String(t.reason || '').toLowerCase();

      // Daily breakdown
      const dEntry = dailyMap.get(t.date) || { date: t.date, tx_count: 0, total_in: 0, dismantle_in: 0, total_out: 0 };
      dEntry.tx_count++;
      if (t.type === 'IN') {
        dEntry.total_in += qty;
        if (isDism) dEntry.dismantle_in += qty;
      } else {
        dEntry.total_out += qty;
      }
      dailyMap.set(t.date, dEntry);

      // Reason breakdown
      const rk = `${t.type}|${t.reason}`;
      const rEntry = reasonMap.get(rk) || { type: t.type, reason: t.reason, tx_count: 0, total_quantity: 0 };
      rEntry.tx_count++;
      rEntry.total_quantity += qty;
      reasonMap.set(rk, rEntry);

      // Per-item breakdown
      const isEntry = itemStatsMap.get(t.item_id) || {
        total_in: 0,
        dismantle_in_count: 0,
        total_out: 0,
        install_count: 0,
        sold_count: 0,
        damaged_count: 0,
      };
      if (t.type === 'IN') {
        isEntry.total_in += qty;
        if (isDism) isEntry.dismantle_in_count += qty;
      } else {
        isEntry.total_out += qty;
        if (/jual/i.test(rLower)) isEntry.sold_count += qty;
        else if (/rusak|hilang|cacat/i.test(rLower)) isEntry.damaged_count += qty;
        else isEntry.install_count += qty;
      }
      itemStatsMap.set(t.item_id, isEntry);
    });

    const totals = {
      opening_stock: 0,
      total_in: 0,
      dismantle_in_count: 0,
      total_out: 0,
      install_count: 0,
      sold_count: 0,
      damaged_count: 0,
      closing_stock: 0,
    };

    const reportItems = (items || []).map((it) => {
      const opening = Math.max(0, Number(it.initial_stock || 0) + (beforeDeltaByItem[it.id] || 0));
      const st = itemStatsMap.get(it.id) || {
        total_in: 0,
        dismantle_in_count: 0,
        total_out: 0,
        install_count: 0,
        sold_count: 0,
        damaged_count: 0,
      };
      const net = st.total_in - st.total_out;
      const closing = Math.max(0, opening + net);

      totals.opening_stock += opening;
      totals.total_in += st.total_in;
      totals.dismantle_in_count += st.dismantle_in_count;
      totals.total_out += st.total_out;
      totals.install_count += st.install_count;
      totals.sold_count += st.sold_count;
      totals.damaged_count += st.damaged_count;
      totals.closing_stock += closing;

      return {
        item_id: it.id,
        sku: it.sku,
        name: it.name,
        category: it.category,
        unit: it.unit,
        opening_stock: opening,
        ...st,
        net_change: net,
        closing_stock: closing,
      };
    });

    const daily = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));
    const reasons = Array.from(reasonMap.values()).sort((a, b) => b.total_quantity - a.total_quantity);

    res.json({
      month,
      items: reportItems,
      daily,
      reasons,
      totals,
    });
  })
);

// ==================== FOLDER PELANGGAN TERPISAH (GMDP, GENAP & CUSTOM) ====================
router.get(
  '/customer-folders',
  requirePermission('customers_folder.view'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const folders = await getConfigJsonFromLogs(wsId, 'CUSTOMER_FOLDERS_LIST', DEFAULT_CUSTOMER_FOLDERS);
    res.json({ folders: Array.isArray(folders) && folders.length ? folders : DEFAULT_CUSTOMER_FOLDERS });
  })
);

router.post(
  '/customer-folders',
  requireAnyPermission(['customers_folder.edit', 'customers_folder.delete']),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const action = String(req.body?.action || 'rename').trim().toLowerCase();
    if (action === 'delete' && !hasPermission(req.user, 'customers_folder.delete')) {
      return res.status(403).json({ error: 'Akses ditolak: Izin "customers_folder.delete" diperlukan.' });
    }
    if (action !== 'delete' && !hasPermission(req.user, 'customers_folder.edit')) {
      return res.status(403).json({ error: 'Akses ditolak: Izin "customers_folder.edit" diperlukan.' });
    }
    const label = String(req.body?.label || '').trim().slice(0, 60);
    const current = await getConfigJsonFromLogs(wsId, 'CUSTOMER_FOLDERS_LIST', DEFAULT_CUSTOMER_FOLDERS);
    let folders = Array.isArray(current) && current.length ? [...current] : [...DEFAULT_CUSTOMER_FOLDERS];

    if (action === 'rename') {
      const code = validateCompanyFolder(req.body?.code);
      if (!code || !label) return res.status(400).json({ error: 'Kode folder dan nama baru wajib diisi.' });
      const idx = folders.findIndex((f) => String(f.code).toUpperCase() === code);
      if (idx === -1) return res.status(404).json({ error: 'Folder pelanggan tidak ditemukan.' });
      folders[idx] = { ...folders[idx], label };
    } else if (action === 'add') {
      if (!label) return res.status(400).json({ error: 'Nama folder pelanggan baru wajib diisi.' });
      const baseCode = validateCompanyFolder(req.body?.code)
        || validateCompanyFolder(label.replace(/^Pelanggan\s+/i, '').replace(/[^A-Za-z0-9]+/g, '_'))
        || `CUST_${Date.now().toString().slice(-4)}`;
      let code = baseCode;
      let suffix = 2;
      while (folders.some((f) => String(f.code).toUpperCase() === code)) {
        code = `${baseCode.slice(0, 19)}_${suffix++}`;
      }
      const newFolder = { code, label, icon: 'folder-kanban', isSystem: false };
      folders.push(newFolder);
      await saveConfigJsonToLogs(wsId, 'CUSTOMER_FOLDERS_LIST', folders);
      return res.status(201).json({ ok: true, folder: newFolder, folders });
    } else if (action === 'delete') {
      const code = validateCompanyFolder(req.body?.code);
      const target = folders.find((f) => String(f.code).toUpperCase() === code);
      if (!target) return res.status(404).json({ error: 'Folder pelanggan tidak ditemukan.' });
      if (target.isSystem) return res.status(400).json({ error: 'Folder bawaan sistem tidak dapat dihapus.' });
      folders = folders.filter((f) => String(f.code).toUpperCase() !== code);
    } else {
      return res.status(400).json({ error: 'Aksi folder pelanggan tidak dikenali.' });
    }

    await saveConfigJsonToLogs(wsId, 'CUSTOMER_FOLDERS_LIST', folders);
    res.json({ ok: true, folders });
  })
);

router.get(
  '/folder/:comp/summary',
  requirePermission('customers_folder.view'),
  asyncHandler(async (req, res) => {
    const comp = validateCompanyFolder(req.params.comp);
    if (!comp) return res.status(400).json({ error: 'Kode folder pelanggan tidak valid' });
    if (!supabase) return res.status(503).json({ error: 'Database belum siap' });

    const [settRes, logsRes, mManualRes, delMonthsRes, yManualRes, delYearsRes] = await Promise.all([
      supabase.from('folder_settings').select('*').eq('company', comp).maybeSingle(),
      supabase.from('folder_logs').select('*').eq('company', comp).order('date', { ascending: false }).order('id', { ascending: false }),
      supabase.from('folder_monthly_manual').select('*').eq('company', comp),
      supabase.from('folder_deleted_months').select('*').eq('company', comp),
      supabase.from('folder_yearly_manual').select('*').eq('company', comp),
      supabase.from('folder_deleted_years').select('*').eq('company', comp),
    ]);

    const baseCustomers = Number(settRes.data?.base_customers || 0);
    const logs = logsRes.data || [];
    const monthlyManual = {};
    (mManualRes.data || []).forEach((m) => { monthlyManual[m.month] = m; });
    const deletedMonths = new Set((delMonthsRes.data || []).map((d) => d.month));
    const yearlyManual = {};
    (yManualRes.data || []).forEach((y) => { yearlyManual[y.year] = y; });
    const deletedYears = new Set((delYearsRes.data || []).map((d) => d.year));

    const nowMonth = new Date().toISOString().slice(0, 7);
    const reqMonth = String(req.query?.month || nowMonth).slice(0, 7);
    const reqYear = String(req.query?.year || reqMonth.slice(0, 4)).slice(0, 4);

    // Kumpulkan seluruh tahun aktif dari log, manual, dan tahun terpilih
    const yearSet = new Set([reqYear, nowMonth.slice(0, 4)]);
    logs.forEach((l) => { if (l.date) yearSet.add(String(l.date).slice(0, 4)); });
    Object.keys(monthlyManual).forEach((m) => yearSet.add(m.slice(0, 4)));
    Object.keys(yearlyManual).forEach((y) => yearSet.add(y));
    const sortedYears = Array.from(yearSet).filter((y) => /^\d{4}$/.test(y) && !deletedYears.has(y)).sort();

    // Hitung log IN/OUT per bulan
    const logMonthlyMap = new Map();
    logs.forEach((l) => {
      const mKey = String(l.date || '').slice(0, 7);
      if (!mKey) return;
      const entry = logMonthlyMap.get(mKey) || { in_count: 0, out_count: 0 };
      const c = Number(l.count || 0);
      if (l.type === 'OUT') entry.out_count += c;
      else entry.in_count += c;
      logMonthlyMap.set(mKey, entry);
    });

    // Akumulasi kronologis bulan demi bulan
    let runningCustomers = baseCustomers;
    const monthlyByYear = new Map();
    let latestClosing = baseCustomers;
    const minYear = sortedYears[0] || reqYear;
    const maxYear = sortedYears[sortedYears.length - 1] || reqYear;

    for (let yNum = Number(minYear); yNum <= Number(maxYear); yNum++) {
      const yStr = String(yNum);
      if (deletedYears.has(yStr)) continue;
      const yearMonths = [];
      for (let mNum = 1; mNum <= 12; mNum++) {
        const mStr = `${yStr}-${String(mNum).padStart(2, '0')}`;
        if (deletedMonths.has(mStr)) continue;
        const mm = monthlyManual[mStr];
        const auto = logMonthlyMap.get(mStr) || { in_count: 0, out_count: 0 };
        const isManual = Boolean(mm);
        const opening = isManual && mm.manual_opening !== null && mm.manual_opening !== undefined
          ? Number(mm.manual_opening)
          : runningCustomers;
        const custIn = isManual ? Number(mm.manual_in || 0) : auto.in_count;
        const custOut = isManual ? Number(mm.manual_out || 0) : auto.out_count;
        const net = custIn - custOut;
        const closing = opening + net;
        runningCustomers = closing;
        latestClosing = closing;
        yearMonths.push({
          month: mStr,
          opening_customers: opening,
          customers_in: custIn,
          customers_out: custOut,
          net_growth: net,
          closing_customers: closing,
          is_manual: isManual,
          notes: mm?.notes || '',
        });
      }
      monthlyByYear.set(yStr, yearMonths);
    }

    // Build yearly traffic summary
    let runningYear = baseCustomers;
    const yearlyTraffic = sortedYears.map((yStr) => {
      const months = monthlyByYear.get(yStr) || [];
      const ym = yearlyManual[yStr];
      const isManual = Boolean(ym);
      const sumIn = months.reduce((s, r) => s + r.customers_in, 0);
      const sumOut = months.reduce((s, r) => s + r.customers_out, 0);
      const opening = isManual && ym.manual_opening !== null && ym.manual_opening !== undefined
        ? Number(ym.manual_opening)
        : (months[0] ? months[0].opening_customers : runningYear);
      const custIn = isManual && ym.manual_in !== null && ym.manual_in !== undefined ? Number(ym.manual_in) : sumIn;
      const custOut = isManual && ym.manual_out !== null && ym.manual_out !== undefined ? Number(ym.manual_out) : sumOut;
      const net = custIn - custOut;
      const closing = opening + net;
      runningYear = closing;
      return {
        year: yStr,
        opening_customers: opening,
        customers_in: custIn,
        customers_out: custOut,
        net_growth: net,
        closing_customers: closing,
        is_manual: isManual,
        notes: ym?.notes || '',
      };
    });

    const monthlyTraffic = monthlyByYear.get(reqYear) || [];
    const activeMonthObj = monthlyTraffic.find((m) => m.month === reqMonth) || {
      customers_in: 0,
      customers_out: 0,
      closing_customers: latestClosing,
    };

    res.json({
      company: comp,
      year: reqYear,
      month: reqMonth,
      base_customers: baseCustomers,
      current_total_customers: latestClosing,
      total_customers: latestClosing,
      month_in: activeMonthObj.customers_in,
      month_out: activeMonthObj.customers_out,
      monthly_traffic: monthlyTraffic,
      yearly_traffic: yearlyTraffic,
      logs,
      monthly_manual: monthlyManual,
      deleted_months: Array.from(deletedMonths),
      yearly_manual: yearlyManual,
      deleted_years: Array.from(deletedYears),
    });
  })
);

router.put(
  '/folder/:comp/base',
  requirePermission('customers_folder.edit'),
  asyncHandler(async (req, res) => {
    const comp = validateCompanyFolder(req.params.comp);
    if (!comp) return res.status(400).json({ error: 'Folder perusahaan tidak valid' });
    const baseCustomers = Math.max(0, parseInt(req.body?.base_customers ?? '0', 10) || 0);
    const { data, error } = await supabase
      .from('folder_settings')
      .upsert({ company: comp, base_customers: baseCustomers }, { onConflict: 'company' })
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });

    await writeActivityLog({
      user: req.user,
      module: 'inventory',
      action_type: 'EDIT',
      target: `Folder ${comp}`,
      detail: `Atur base pelanggan awal ${comp}: ${baseCustomers}`,
    });
    res.json(data);
  })
);

router.post(
  '/folder/:comp/logs',
  requirePermission('customers_folder.edit'),
  asyncHandler(async (req, res) => {
    const comp = validateCompanyFolder(req.params.comp);
    if (!comp) return res.status(400).json({ error: 'Folder perusahaan tidak valid' });
    const type = String(req.body?.type || '').toUpperCase();
    const count = Math.max(1, parseInt(req.body?.count ?? '1', 10) || 1);
    const category = String(req.body?.category || 'Pelanggan Baru').trim();
    const customerInfo = String(req.body?.customer_info || '').trim();
    const date = String(req.body?.date || new Date().toISOString().slice(0, 10)).slice(0, 10);

    if (!['IN', 'OUT'].includes(type)) return res.status(400).json({ error: 'Tipe log harus IN atau OUT' });

    const { data, error } = await supabase
      .from('folder_logs')
      .insert({
        company: comp,
        type,
        count,
        category,
        customer_info: customerInfo,
        date,
        user_name: req.user.full_name || req.user.username || 'Petugas',
      })
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });

    await writeActivityLog({
      user: req.user,
      module: 'inventory',
      action_type: 'EDIT',
      target: `Folder ${comp}`,
      detail: `${type === 'IN' ? 'Tambah' : 'Kurang'} ${count} pelanggan (${category}): ${customerInfo || '-'}`,
    });
    res.status(201).json(data);
  })
);

router.delete(
  '/folder/:comp/logs/:id',
  requirePermission('customers_folder.delete'),
  asyncHandler(async (req, res) => {
    const comp = validateCompanyFolder(req.params.comp);
    const id = parseInt(req.params.id, 10);
    if (!comp || !Number.isFinite(id)) return res.status(400).json({ error: 'Parameter tidak valid' });
    const { error } = await supabase.from('folder_logs').delete().eq('company', comp).eq('id', id);
    if (error) return res.status(500).json({ error: error.message });
    res.json({ success: true });
  })
);

router.post(
  '/folder/:comp/monthly-manual',
  requirePermission('customers_folder.edit'),
  asyncHandler(async (req, res) => {
    const comp = validateCompanyFolder(req.params.comp);
    const month = String(req.body?.month || '').slice(0, 7);
    if (!comp || !/^\d{4}-\d{2}$/.test(month)) return res.status(400).json({ error: 'Bulan tidak valid' });

    const { data, error } = await supabase
      .from('folder_monthly_manual')
      .upsert({
        company: comp,
        month,
        manual_opening: req.body?.manual_opening !== null && req.body?.manual_opening !== '' ? parseInt(req.body.manual_opening, 10) : null,
        manual_in: parseInt(req.body?.manual_in ?? '0', 10) || 0,
        manual_out: parseInt(req.body?.manual_out ?? '0', 10) || 0,
        notes: String(req.body?.notes || '').trim(),
      }, { onConflict: 'company,month' })
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });
    res.json(data);
  })
);

router.delete(
  '/folder/:comp/monthly-manual/:month',
  requirePermission('customers_folder.delete'),
  asyncHandler(async (req, res) => {
    const comp = validateCompanyFolder(req.params.comp);
    const month = String(req.params.month || '').slice(0, 7);
    if (!comp) return res.status(400).json({ error: 'Perusahaan tidak valid' });
    await supabase.from('folder_monthly_manual').delete().eq('company', comp).eq('month', month);
    res.json({ success: true });
  })
);

router.delete(
  '/folder/:comp/months/:month',
  requirePermission('customers_folder.delete'),
  asyncHandler(async (req, res) => {
    const comp = validateCompanyFolder(req.params.comp);
    const month = String(req.params.month || '').slice(0, 7);
    if (!comp) return res.status(400).json({ error: 'Perusahaan tidak valid' });
    await supabase.from('folder_deleted_months').upsert({ company: comp, month }, { onConflict: 'company,month' });
    res.json({ success: true });
  })
);

router.post(
  '/folder/:comp/months/restore',
  requirePermission('customers_folder.edit'),
  asyncHandler(async (req, res) => {
    const comp = validateCompanyFolder(req.params.comp);
    const month = String(req.body?.month || '').slice(0, 7);
    if (!comp) return res.status(400).json({ error: 'Perusahaan tidak valid' });
    if (month) {
      await supabase.from('folder_deleted_months').delete().eq('company', comp).eq('month', month);
    } else {
      await supabase.from('folder_deleted_months').delete().eq('company', comp);
    }
    res.json({ success: true });
  })
);

router.post(
  '/folder/:comp/yearly-manual',
  requirePermission('customers_folder.edit'),
  asyncHandler(async (req, res) => {
    const comp = validateCompanyFolder(req.params.comp);
    const year = String(req.body?.year || '').slice(0, 4);
    if (!comp || !/^\d{4}$/.test(year)) return res.status(400).json({ error: 'Tahun tidak valid' });

    const { data, error } = await supabase
      .from('folder_yearly_manual')
      .upsert({
        company: comp,
        year,
        manual_opening: req.body?.manual_opening !== null && req.body?.manual_opening !== '' ? parseInt(req.body.manual_opening, 10) : null,
        manual_in: req.body?.manual_in !== null && req.body?.manual_in !== '' ? parseInt(req.body.manual_in, 10) : null,
        manual_out: req.body?.manual_out !== null && req.body?.manual_out !== '' ? parseInt(req.body.manual_out, 10) : null,
        notes: String(req.body?.notes || '').trim(),
      }, { onConflict: 'company,year' })
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });
    res.json(data);
  })
);

router.delete(
  '/folder/:comp/yearly-manual/:year',
  requirePermission('customers_folder.delete'),
  asyncHandler(async (req, res) => {
    const comp = validateCompanyFolder(req.params.comp);
    const year = String(req.params.year || '').slice(0, 4);
    if (!comp) return res.status(400).json({ error: 'Perusahaan tidak valid' });
    await supabase.from('folder_yearly_manual').delete().eq('company', comp).eq('year', year);
    res.json({ success: true });
  })
);

router.delete(
  '/folder/:comp/years/:year',
  requirePermission('customers_folder.delete'),
  asyncHandler(async (req, res) => {
    const comp = validateCompanyFolder(req.params.comp);
    const year = String(req.params.year || '').slice(0, 4);
    if (!comp || !/^\d{4}$/.test(year)) return res.status(400).json({ error: 'Parameter tidak valid' });
    await supabase.from('folder_deleted_years').upsert({ company: comp, year }, { onConflict: 'company,year' });
    res.json({ success: true });
  })
);

router.post(
  '/folder/:comp/years/restore',
  requirePermission('customers_folder.edit'),
  asyncHandler(async (req, res) => {
    const comp = validateCompanyFolder(req.params.comp);
    const year = String(req.body?.year || '').slice(0, 4);
    if (!comp) return res.status(400).json({ error: 'Perusahaan tidak valid' });
    if (year) {
      await supabase.from('folder_deleted_years').delete().eq('company', comp).eq('year', year);
    } else {
      await supabase.from('folder_deleted_years').delete().eq('company', comp);
    }
    res.json({ success: true });
  })
);

// ==================== DELETE APPROVAL QUEUE ====================
router.get(
  '/delete-requests',
  requireLogAccess,
  asyncHandler(async (req, res) => {
    if (!supabase) return res.json({ requests: [], pending_count: 0 });
    const wsId = req.user.workspace_id || 1;
    const { data, error } = await supabase
      .from('activity_logs')
      .select('*')
      .eq('workspace_id', wsId)
      .eq('target', 'DELETE_REQUEST')
      .order('id', { ascending: false })
      .limit(100);
    if (error) return res.status(500).json({ error: error.message });

    const requests = (data || [])
      .map((row) => {
        try {
          const parsed = JSON.parse(row.detail || '{}');
          return {
            id: row.id,
            username: row.username,
            full_name: row.full_name,
            role: row.role,
            created_at: row.created_at,
            ...parsed,
          };
        } catch {
          return null;
        }
      })
      .filter(Boolean);

    res.json({
      requests,
      pending_count: requests.filter((r) => r.status === 'PENDING').length,
    });
  })
);

router.post(
  '/delete-requests/:id/approve',
  requirePermission('approvals.review'),
  asyncHandler(async (req, res) => {
    if (!supabase) return res.status(503).json({ error: 'Database belum siap' });
    const id = parseInt(req.params.id, 10);
    const wsId = req.user.workspace_id || 1;
    const { data: row } = await supabase
      .from('activity_logs')
      .select('*')
      .eq('id', id)
      .eq('workspace_id', wsId)
      .eq('target', 'DELETE_REQUEST')
      .maybeSingle();

    if (!row) return res.status(404).json({ error: 'Permintaan hapus tidak ditemukan' });
    const meta = JSON.parse(row.detail || '{}');
    if (meta.status !== 'PENDING') {
      return res.status(400).json({ error: `Permintaan ini sudah berstatus ${meta.status}` });
    }

    const p = meta.payload || {};
    if (meta.entity === 'item') {
      await supabase.from('items').delete().eq('id', p.id).eq('workspace_id', wsId);
    } else if (meta.entity === 'items_bulk') {
      await supabase.from('items').delete().eq('workspace_id', wsId).in('id', p.ids || []);
    } else if (meta.entity === 'transaction') {
      const { data: tx } = await supabase.from('transactions').select('*').eq('id', p.id).eq('workspace_id', wsId).maybeSingle();
      if (tx) {
        const { data: it } = await supabase.from('items').select('id, current_stock').eq('id', tx.item_id).maybeSingle();
        if (it) {
          const reverted = tx.type === 'IN' ? it.current_stock - tx.quantity : it.current_stock + tx.quantity;
          if (reverted < 0) return res.status(400).json({ error: 'Stok akan menjadi minus' });
          await supabase.from('items').update({ current_stock: reverted }).eq('id', it.id);
        }
        await supabase.from('transactions').delete().eq('id', p.id);
      }
    } else if (meta.entity === 'transactions_bulk') {
      const { data: targetTxs } = await supabase.from('transactions').select('*').eq('workspace_id', wsId).in('id', p.ids || []);
      for (const tx of targetTxs || []) {
        const { data: it } = await supabase.from('items').select('id, current_stock').eq('id', tx.item_id).maybeSingle();
        if (it) {
          const reverted = tx.type === 'IN' ? it.current_stock - tx.quantity : it.current_stock + tx.quantity;
          if (reverted < 0) return res.status(400).json({ error: 'Stok salah satu barang akan minus' });
          await supabase.from('items').update({ current_stock: reverted }).eq('id', it.id);
        }
      }
      await supabase.from('transactions').delete().eq('workspace_id', wsId).in('id', p.ids || []);
    }

    meta.status = 'APPROVED';
    meta.resolved_by = req.user.username;
    meta.resolved_at = new Date().toISOString();
    await supabase.from('activity_logs').update({ detail: JSON.stringify(meta) }).eq('id', id);

    await writeActivityLog({
      user: req.user,
      module: 'inventory',
      workspace_id: wsId,
      action_type: 'APPROVAL',
      target: meta.label || `REQ#${id}`,
      detail: `Menyetujui permintaan hapus dari ${row.username}`,
    });

    res.json({ success: true, status: 'APPROVED' });
  })
);

router.post(
  '/delete-requests/:id/reject',
  requirePermission('approvals.review'),
  asyncHandler(async (req, res) => {
    if (!supabase) return res.status(503).json({ error: 'Database belum siap' });
    const id = parseInt(req.params.id, 10);
    const wsId = req.user.workspace_id || 1;
    const { data: row } = await supabase
      .from('activity_logs')
      .select('*')
      .eq('id', id)
      .eq('workspace_id', wsId)
      .eq('target', 'DELETE_REQUEST')
      .maybeSingle();

    if (!row) return res.status(404).json({ error: 'Permintaan hapus tidak ditemukan' });
    const meta = JSON.parse(row.detail || '{}');
    if (meta.status !== 'PENDING') {
      return res.status(400).json({ error: `Permintaan ini sudah berstatus ${meta.status}` });
    }

    meta.status = 'REJECTED';
    meta.resolved_by = req.user.username;
    meta.resolved_at = new Date().toISOString();
    await supabase.from('activity_logs').update({ detail: JSON.stringify(meta) }).eq('id', id);

    await writeActivityLog({
      user: req.user,
      module: 'inventory',
      workspace_id: wsId,
      action_type: 'APPROVAL',
      target: meta.label || `REQ#${id}`,
      detail: `Menolak permintaan hapus dari ${row.username}`,
    });

    res.json({ success: true, status: 'REJECTED' });
  })
);

// ==================== ACTIVITY LOGS (/api/logs) ====================
router.get(
  '/logs',
  requireLogAccess,
  asyncHandler(async (req, res) => {
    if (!supabase) return res.json([]);
    const wsId = req.user.workspace_id || 1;
    let query = supabase
      .from('activity_logs')
      .select('*')
      .eq('workspace_id', wsId)
      .order('id', { ascending: false })
      .limit(300);

    if (req.query?.action_type && req.query.action_type !== 'ALL') {
      query = query.eq('action_type', String(req.query.action_type).toUpperCase());
    }
    if (req.query?.module && req.query.module !== 'ALL') {
      query = query.eq('module', String(req.query.module).toLowerCase());
    }

    const { data, error } = await query;
    if (error) return res.status(500).json({ error: error.message });

    let rows = (data || []).filter((r) => !INTERNAL_CONFIG_TARGETS.has(r.target));
    if (req.query?.date) {
      const prefix = String(req.query.date);
      rows = rows.filter((r) => String(r.created_at || '').startsWith(prefix));
    }
    res.json(rows);
  })
);

router.post(
  '/logs/export',
  authenticateToken,
  asyncHandler(async (req, res) => {
    await writeActivityLog({
      user: req.user,
      module: req.body?.module || 'inventory',
      workspace_id: req.user.workspace_id,
      action_type: 'EXPORT',
      target: req.body?.target || 'Export Data',
      detail: req.body?.detail || 'Mengunduh laporan',
    });
    res.json({ ok: true });
  })
);

// ==================== DATABASE EXPORT & IMPORT-MERGE ====================
router.get(
  '/database/export',
  requirePermission('backup.manage'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const bundle = await mailerService.buildFullWorkspaceExport(wsId);
    res.json({
      system: 'Office Management System (Inventory + ISP Maps)',
      exported_at: bundle.exported_at,
      exported_by: req.user.full_name || req.user.username,
      inventory_db: {
        items: bundle.inventory.items,
        transactions: bundle.inventory.transactions,
        users: bundle.rbac.users,
      },
      activity_logs: bundle.inventory.activity_logs,
      folder_settings: bundle.inventory.folder_settings,
      maps: bundle.maps,
    });
  })
);

router.post(
  '/database/import-merge',
  requirePermission('backup.manage'),
  asyncHandler(async (req, res) => {
    if (!supabase) return res.status(503).json({ error: 'Database belum siap' });
    const wsId = req.user.workspace_id || 1;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const root = body.data && typeof body.data === 'object' && (body.data.inventory_db || body.data.inventory || body.data.items)
      ? body.data
      : body;
    const inv = [root.inventory_db, root.inventory, root.stokpintar_inventory_db_v1, root]
      .find((obj) => obj && typeof obj === 'object' && (Array.isArray(obj.items) || Array.isArray(obj.transactions))) || root;

    const incomingItems = Array.isArray(inv.items) ? inv.items : [];
    const incomingTxs = Array.isArray(inv.transactions) ? inv.transactions : [];
    const folderGmdp = root.folder_gmdp || body.folder_gmdp || null;
    const folderGenap = root.folder_genap || body.folder_genap || null;

    const { data: curItems } = await supabase.from('items').select('*').eq('workspace_id', wsId);
    const { data: curTxs } = await supabase.from('transactions').select('*').eq('workspace_id', wsId);

    const skuToItem = new Map();
    const nameToItem = new Map();
    const oldIdToItem = new Map();
    const preExistingIds = new Set();
    (curItems || []).forEach((it) => {
      const kSku = String(it.sku || '').trim().toUpperCase();
      const kName = String(it.name || '').trim().toUpperCase();
      if (kSku) skuToItem.set(kSku, { ...it });
      if (kName && !nameToItem.has(kName)) nameToItem.set(kName, { ...it });
      preExistingIds.add(it.id);
    });

    let addedItems = 0;
    let skippedItems = 0;
    let addedTransactions = 0;
    let skippedTransactions = 0;
    let addedCustomerLogs = 0;

    for (const it of incomingItems) {
      const sku = String(it?.sku || '').trim().toUpperCase();
      const name = String(it?.name || '').trim();
      if (!sku || !name) { skippedItems++; continue; }
      if (skuToItem.has(sku)) {
        const existingItem = skuToItem.get(sku);
        if (it.id != null) oldIdToItem.set(String(it.id), existingItem);
        skippedItems++;
        continue;
      }
      const { data: inserted, error } = await supabase
        .from('items')
        .insert({
          workspace_id: wsId,
          sku,
          name,
          category: String(it.category || 'Lainnya').trim(),
          unit: String(it.unit || 'Pcs').trim(),
          min_stock: Math.max(0, parseInt(it.min_stock ?? '5', 10) || 0),
          price: Math.max(0, parseFloat(it.price ?? '0') || 0),
          initial_stock: Math.max(0, parseInt(it.initial_stock ?? '0', 10) || 0),
          current_stock: Math.max(0, parseInt(it.current_stock ?? it.initial_stock ?? '0', 10) || 0),
        })
        .select('*')
        .single();
      if (!error && inserted) {
        skuToItem.set(sku, inserted);
        const kName = name.toUpperCase();
        if (kName && !nameToItem.has(kName)) nameToItem.set(kName, inserted);
        if (it.id != null) oldIdToItem.set(String(it.id), inserted);
        addedItems++;
      } else {
        skippedItems++;
      }
    }

    const existingTxKeys = new Set(
      (curTxs || []).map((t) => `${String(t.date || '').slice(0, 10)}|${t.item_id}|${String(t.type || '').toUpperCase()}|${Number(t.quantity || 0)}|${String(t.reason || '').trim()}|${String(t.notes || '').trim()}`)
    );

    for (const tx of incomingTxs) {
      if (!tx || typeof tx !== 'object') { skippedTransactions++; continue; }
      const txSku = String(tx.sku || tx.item_sku || '').trim().toUpperCase();
      const txName = String(tx.item_name || tx.name || '').trim().toUpperCase();
      let targetItem = txSku ? skuToItem.get(txSku) : null;
      if (!targetItem && tx.item_id != null) targetItem = oldIdToItem.get(String(tx.item_id)) || null;
      if (!targetItem && txName) targetItem = nameToItem.get(txName) || null;
      if (!targetItem) { skippedTransactions++; continue; }

      const type = String(tx.type || '').trim().toUpperCase();
      const qty = parseInt(tx.quantity, 10);
      const date = String(tx.date || '').slice(0, 10);
      const reason = String(tx.reason || 'Import Backup').trim();
      const notes = String(tx.notes || '').trim();
      const key = `${date}|${targetItem.id}|${type}|${qty}|${reason}|${notes}`;

      if (!['IN', 'OUT'].includes(type) || !Number.isFinite(qty) || qty <= 0 || !date || existingTxKeys.has(key)) {
        skippedTransactions++;
        continue;
      }

      const sellPrice = Math.max(0, parseFloat(tx.sell_price || '0') || 0);
      const totalSell = tx.total_sell_price != null ? Math.max(0, parseFloat(tx.total_sell_price) || 0) : sellPrice * qty;

      const { error } = await supabase.from('transactions').insert({
        workspace_id: wsId,
        item_id: targetItem.id,
        type,
        quantity: qty,
        reason,
        date,
        notes,
        sell_price: sellPrice,
        total_sell_price: totalSell,
        user_id: req.user.id,
      });
      if (!error) {
        existingTxKeys.add(key);
        addedTransactions++;
        if (preExistingIds.has(targetItem.id)) {
          const nextStock = type === 'IN' ? (Number(targetItem.current_stock || 0) + qty) : Math.max(0, Number(targetItem.current_stock || 0) - qty);
          const { error: updErr } = await supabase
            .from('items')
            .update({ current_stock: nextStock })
            .eq('id', targetItem.id)
            .eq('workspace_id', wsId);
          if (!updErr) targetItem.current_stock = nextStock;
        }
      } else {
        skippedTransactions++;
      }
    }

    // Merge optional folder_gmdp / folder_genap logs & base_customers (kompatibel stok-barang 2.0)
    for (const [f, comp] of [[folderGmdp, 'GMDP'], [folderGenap, 'GENAP']]) {
      if (!f || typeof f !== 'object') continue;
      if (Number(f.base_customers || 0) > 0) {
        const { data: currSett } = await supabase
          .from('folder_settings')
          .select('base_customers')
          .eq('company', comp)
          .maybeSingle();
        if (!currSett || Number(currSett.base_customers || 0) === 0) {
          await supabase
            .from('folder_settings')
            .upsert({ company: comp, base_customers: Math.max(0, parseInt(f.base_customers, 10) || 0) }, { onConflict: 'company' });
        }
      }
      if (Array.isArray(f.customer_logs)) {
        const { data: existingLogs } = await supabase.from('folder_logs').select('date, type, count, category, customer_info').eq('company', comp);
        const logKeys = new Set((existingLogs || []).map((l) => `${String(l.date || '').slice(0, 10)}|${String(l.type || '').toUpperCase()}|${Number(l.count || 0)}|${String(l.customer_info || '').trim()}`));
        for (const l of f.customer_logs) {
          if (!l || typeof l !== 'object') continue;
          const lType = String(l.type || '').trim().toUpperCase();
          const lCount = Math.max(1, parseInt(l.count || '1', 10) || 1);
          const lDate = String(l.date || new Date().toISOString().slice(0, 10)).slice(0, 10);
          const cInfo = String(l.customer_info || l.customer_name || l.notes || '').trim();
          const lKey = `${lDate}|${lType}|${lCount}|${cInfo}`;
          if (!logKeys.has(lKey) && ['IN', 'OUT'].includes(lType)) {
            const { error } = await supabase.from('folder_logs').insert({
              company: comp,
              type: lType,
              count: lCount,
              category: String(l.category || 'Import').trim(),
              customer_info: cInfo,
              date: lDate,
              user_name: String(l.user_name || req.user.full_name || req.user.username || 'Petugas'),
            });
            if (!error) {
              logKeys.add(lKey);
              addedCustomerLogs++;
            }
          }
        }
      }
    }

    await writeActivityLog({
      user: req.user,
      module: 'inventory',
      workspace_id: wsId,
      action_type: 'SYNC',
      target: 'Import Merge Database',
      detail: `Merge JSON: +${addedItems} barang, +${addedTransactions} transaksi, +${addedCustomerLogs} log pelanggan`,
    });

    res.json({
      ok: true,
      added_items: addedItems,
      skipped_items: skippedItems,
      added_transactions: addedTransactions,
      skipped_transactions: skippedTransactions,
      added_customer_logs: addedCustomerLogs,
    });
  })
);

// ==================== WHATSAPP LOW STOCK NOTIFICATIONS ====================
router.get(
  '/notifications/whatsapp',
  requirePermission('settings.manage'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const cfg = await getConfigJsonFromLogs(wsId, 'WA_LOW_STOCK_SETTINGS', {
      enabled: false,
      notify_on_zero_only: true,
      wa_provider: 'fonnte',
      wa_numbers: '',
      wa_api_token: '',
    });
    res.json({
      ...cfg,
      wa_api_token: cfg.wa_api_token ? '********' : '',
      has_token: Boolean(cfg.wa_api_token),
    });
  })
);

router.post(
  '/notifications/whatsapp',
  requirePermission('settings.manage'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const prev = await getConfigJsonFromLogs(wsId, 'WA_LOW_STOCK_SETTINGS', {});
    const incomingToken = String(req.body?.wa_api_token || '').trim();
    const cfg = {
      enabled: Boolean(req.body?.enabled),
      notify_on_zero_only: req.body?.notify_on_zero_only !== false,
      wa_provider: req.body?.wa_provider === 'webhook' ? 'webhook' : 'fonnte',
      wa_numbers: String(req.body?.wa_numbers || '').trim(),
      wa_api_token: incomingToken && !/^\*+$/.test(incomingToken) ? incomingToken : (prev.wa_api_token || ''),
    };
    await saveConfigJsonToLogs(req.user, wsId, 'WA_LOW_STOCK_SETTINGS', cfg);
    res.json({ ok: true });
  })
);

router.post(
  '/notifications/whatsapp/test',
  requirePermission('settings.manage'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const saved = await getConfigJsonFromLogs(wsId, 'WA_LOW_STOCK_SETTINGS', {});
    const rawToken = String(req.body?.wa_api_token || '').trim();
    const token = rawToken && !/^\*+$/.test(rawToken) ? rawToken : saved.wa_api_token;
    const provider = req.body?.wa_provider || saved.wa_provider || 'fonnte';
    const numbers = String(req.body?.wa_numbers || saved.wa_numbers || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    if (numbers.length === 0) {
      return res.status(400).json({ error: 'Isi minimal satu nomor WhatsApp tujuan' });
    }

    const { data: items } = await supabase
      .from('items')
      .select('sku, name, current_stock, min_stock, unit')
      .eq('workspace_id', wsId);
    const low = (items || []).filter((i) => Number(i.current_stock || 0) <= Number(i.min_stock || 0));
    const msg = `🔔 *TEST NOTIFIKASI OFFICE MANAGEMENT SYSTEM*\nTotal barang stok habis/menipis saat ini: *${low.length} item*.\n${low.slice(0, 10).map((i) => `- [${i.sku}] ${i.name}: ${i.current_stock} ${i.unit}`).join('\n') || 'Semua stok aman.'}`;

    let sentCount = 0;
    let lastError = '';
    for (const num of numbers) {
      const r = await mailerService.sendWhatsAppMessage({
        provider,
        fonnteToken: token,
        webhookUrl: token,
        target: num,
        message: msg,
      });
      if (r.ok) sentCount++;
      else lastError = r.error || 'Gagal kirim';
    }
    if (sentCount === 0) {
      return res.status(502).json({ error: lastError || 'Gagal mengirim pesan uji coba WhatsApp' });
    }
    res.json({ ok: true, sent_to: sentCount });
  })
);

function proxyWaGatewayJson(urlStr, method, headers = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.request(parsed, { method, headers }, (resp) => {
      const chunks = [];
      resp.on('data', (c) => chunks.push(c));
      resp.on('end', () => {
        const buf = Buffer.concat(chunks);
        const ct = String(resp.headers['content-type'] || '');
        if (ct.startsWith('image/')) {
          return resolve({ isImage: true, dataUri: `data:${ct.split(';')[0]};base64,${buf.toString('base64')}` });
        }
        try {
          resolve({ isImage: false, data: JSON.parse(buf.toString('utf8')) });
        } catch {
          resolve({ isImage: false, data: { raw: buf.toString('utf8') } });
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(9000, () => req.destroy(new Error('Timeout WA Gateway')));
    req.end();
  });
}

router.post(
  '/notifications/whatsapp/:action',
  requirePermission('settings.manage'),
  asyncHandler(async (req, res) => {
    const action = req.params.action;
    const wsId = req.user.workspace_id || 1;
    const saved = await getConfigJsonFromLogs(wsId, 'WA_LOW_STOCK_SETTINGS', {});
    const rawToken = String(req.body?.wa_api_token || '').trim();
    const tokenOrUrl = rawToken && !/^\*+$/.test(rawToken) ? rawToken : (saved.wa_api_token || '');
    const provider = req.body?.wa_provider || saved.wa_provider || 'fonnte';

    if (!tokenOrUrl) {
      return res.status(400).json({ error: 'Token API Fonnte atau URL Webhook WA belum diisi' });
    }

    if (provider === 'webhook') {
      const base = tokenOrUrl.replace(/\/+$/, '');
      if (action === 'qr') {
        const out = await proxyWaGatewayJson(`${base}/qr`, 'GET');
        if (out.isImage) return res.json({ connected: false, qr_src: out.dataUri });
        if (out.data?.connected) return res.json({ connected: true, device: out.data.device || '' });
        const raw = out.data?.qr_base64 || out.data?.url || out.data?.qr || '';
        return res.json({ connected: false, qr_src: raw.startsWith('data:') || raw.startsWith('http') ? raw : `data:image/png;base64,${raw}` });
      }
      if (action === 'status') {
        const out = await proxyWaGatewayJson(`${base}/status`, 'GET');
        return res.json({ connected: Boolean(out.data?.connected || out.data?.status === 'connect'), device: out.data?.device || '' });
      }
      await proxyWaGatewayJson(`${base}/disconnect`, 'POST');
      return res.json({ success: true, connected: false });
    }

    if (action === 'status') {
      const out = await proxyWaGatewayJson('https://api.fonnte.com/device', 'POST', { Authorization: tokenOrUrl });
      return res.json({ connected: String(out.data?.device_status || '').toLowerCase() === 'connect', device: out.data?.device || '' });
    }
    if (action === 'disconnect') {
      await proxyWaGatewayJson('https://api.fonnte.com/disconnect', 'POST', { Authorization: tokenOrUrl });
      return res.json({ success: true, connected: false });
    }
    const out = await proxyWaGatewayJson('https://api.fonnte.com/qr', 'POST', { Authorization: tokenOrUrl });
    const raw = out.data?.url || out.data?.qr || '';
    if (!raw) return res.status(400).json({ error: out.data?.reason || 'QR Fonnte belum tersedia' });
    return res.json({ connected: false, qr_src: raw.startsWith('data:') || raw.startsWith('http') ? raw : `data:image/png;base64,${raw}` });
  })
);

router.get(
  '/inventory/reasons',
  authenticateToken,
  requirePermission('inventory.view'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const saved = await getConfigJsonFromLogs(wsId, 'STOCK_MUTATION_REASONS', DEFAULT_STOCK_REASONS);
    const list = Array.isArray(saved) && saved.length > 0 ? saved : DEFAULT_STOCK_REASONS;
    res.json({ reasons: list, defaults: DEFAULT_STOCK_REASONS });
  })
);

router.put(
  '/inventory/reasons',
  authenticateToken,
  asyncHandler(async (req, res) => {
    const roleNorm = normalizeRole(req.user?.role);
    const allowed =
      roleNorm === 'superadmin' ||
      roleNorm === 'supervisor' ||
      hasPermission(req.user, 'inventory.reasons');
    if (!allowed) {
      return res.status(403).json({
        error: 'Akses ditolak: Hanya Super Admin, Supervisor, atau role dengan izin "inventory.reasons" yang dapat mengubah pilihan.',
      });
    }
    const wsId = req.user.workspace_id || 1;
    const rawList = Array.isArray(req.body?.reasons) ? req.body.reasons : [];
    const seen = new Set();
    const cleaned = [];
    for (const item of rawList) {
      const val = String(item || '').trim().slice(0, 60);
      if (!val) continue;
      const key = val.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      cleaned.push(val);
    }
    if (cleaned.length === 0) {
      return res.status(400).json({ error: 'Minimal harus ada 1 pilihan alasan / kategori mutasi.' });
    }
    await saveConfigJsonToLogs(req.user, wsId, 'STOCK_MUTATION_REASONS', cleaned);
    await writeActivityLog(req.user, 'inventory', 'STOCK_REASONS_UPDATE', 'STOCK_MUTATION_REASONS', `Memperbarui ${cleaned.length} pilihan alasan mutasi barang`);
    res.json({ ok: true, reasons: cleaned });
  })
);

module.exports = router;
