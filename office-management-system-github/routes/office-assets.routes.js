'use strict';

const express = require('express');
const router = express.Router();

const { supabase } = require('../services/supabase.service');
const { hasPermission } = require('../config/permissions');
const {
  asyncHandler,
  authenticateToken,
  writeActivityLog,
} = require('../middleware/auth');
const { requirePermission } = require('../middleware/rbac');

const VALID_CONDITIONS = new Set(['baik', 'rusak', 'perbaikan', 'hilang']);

const DEFAULT_CATEGORIES = [
  { name: 'Laptop & Komputer', description: 'Perangkat komputasi kantor & operasional' },
  { name: 'Router & Switch', description: 'Perangkat jaringan & routing kantor/lapangan' },
  { name: 'Peralatan Fiber Optic', description: 'Splicer, cleaver, stripper & aksesoris FO' },
  { name: 'OTDR & OPM', description: 'Alat ukur optik jaringan fiber' },
  { name: 'Tangga & Peralatan Teknisi', description: 'Tangga teleskopik, toolkit & perlengkapan lapangan' },
  { name: 'Printer & Perangkat Kantor', description: 'Printer, scanner & perlengkapan administrasi' },
  { name: 'Peralatan Listrik', description: 'UPS, inverter, bor & peralatan kelistrikan' },
  { name: 'Peralatan Keselamatan Kerja', description: 'Helm safety, body harness, rompi & APD' },
];

// In-memory short-lived lock untuk mencegah double submission & race condition
const inFlightLoanLocks = new Map();

function acquireLock(key, ttlMs = 4000) {
  const now = Date.now();
  const exp = inFlightLoanLocks.get(key);
  if (exp && exp > now) return false;
  inFlightLoanLocks.set(key, now + ttlMs);
  return true;
}

function releaseLock(key) {
  inFlightLoanLocks.delete(key);
}

function todayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

function computeEffectiveLoanStatus(loan) {
  const rawStatus = String(loan?.status || 'dipinjam').toLowerCase();
  if (rawStatus === 'dikembalikan') return 'dikembalikan';
  const today = todayIsoDate();
  if (loan?.due_date && String(loan.due_date).slice(0, 10) < today) {
    return 'terlambat';
  }
  return rawStatus;
}

function generateLoanNumber() {
  const d = todayIsoDate().replace(/-/g, '');
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `LN-${d}-${rand}`;
}

async function ensureDefaultCategories(workspaceId) {
  const { data: existing, error } = await supabase
    .from('asset_categories')
    .select('id')
    .eq('workspace_id', workspaceId)
    .limit(1);
  if (error || (existing && existing.length > 0)) return;
  const rows = DEFAULT_CATEGORIES.map((c) => ({
    workspace_id: workspaceId,
    name: c.name,
    description: c.description,
  }));
  await supabase.from('asset_categories').insert(rows);
}

async function logAssetActivity(workspaceId, assetId, user, activityType, description) {
  try {
    await supabase.from('asset_activity_logs').insert({
      workspace_id: workspaceId,
      asset_id: assetId || null,
      user_id: user?.id || null,
      user_name: user?.full_name || user?.username || '-',
      activity_type: activityType,
      description,
    });
  } catch (_) {
    // Abaikan jika log gagal agar tidak memblokir transaksi utama
  }
  await writeActivityLog(user, 'office_assets', activityType, `ASSET:${assetId || '-'}`, description);
}

async function fetchFullLoans(workspaceId, user, filters = {}) {
  const canViewAll = hasPermission(user, 'office_assets.view_all_loans');
  let q = supabase
    .from('asset_loans')
    .select('*')
    .eq('workspace_id', workspaceId)
    .order('id', { ascending: false });

  if (!canViewAll && user?.id) {
    q = q.eq('borrower_user_id', user.id);
  }
  if (filters.borrowerUserId) {
    q = q.eq('borrower_user_id', Number(filters.borrowerUserId));
  }

  const { data: loans, error: loanErr } = await q;
  if (loanErr) throw loanErr;
  if (!loans || loans.length === 0) return [];

  const loanIds = loans.map((l) => l.id);
  const { data: items, error: itemErr } = await supabase
    .from('asset_loan_items')
    .select('*')
    .in('loan_id', loanIds)
    .order('id', { ascending: true });
  if (itemErr) throw itemErr;

  const itemIds = (items || []).map((it) => it.id);
  let returns = [];
  if (itemIds.length > 0) {
    const { data: retRows, error: retErr } = await supabase
      .from('asset_return_history')
      .select('*')
      .in('loan_item_id', itemIds)
      .order('id', { ascending: false });
    if (!retErr && retRows) returns = retRows;
  }

  const returnsByItem = new Map();
  returns.forEach((r) => {
    const arr = returnsByItem.get(r.loan_item_id) || [];
    arr.push(r);
    returnsByItem.set(r.loan_item_id, arr);
  });

  const itemsByLoan = new Map();
  (items || []).forEach((it) => {
    const arr = itemsByLoan.get(it.loan_id) || [];
    arr.push({
      ...it,
      remaining_quantity: Math.max(0, Number(it.quantity || 0) - Number(it.returned_quantity || 0)),
      return_history: returnsByItem.get(it.id) || [],
    });
    itemsByLoan.set(it.loan_id, arr);
  });

  return loans.map((l) => {
    const effectiveStatus = computeEffectiveLoanStatus(l);
    return {
      ...l,
      raw_status: l.status,
      status: effectiveStatus,
      is_overdue: effectiveStatus === 'terlambat',
      items: itemsByLoan.get(l.id) || [],
    };
  });
}

// ==================== BOOTSTRAP & DASHBOARD ====================
router.get(
  '/bootstrap',
  authenticateToken,
  requirePermission('office_assets.view'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    await ensureDefaultCategories(wsId);

    const [catRes, assetRes, logsRes, usersRes, loans] = await Promise.all([
      supabase.from('asset_categories').select('*').eq('workspace_id', wsId).order('name', { ascending: true }),
      supabase.from('office_assets').select('*').eq('workspace_id', wsId).order('id', { ascending: false }),
      supabase.from('asset_activity_logs').select('*').eq('workspace_id', wsId).order('id', { ascending: false }).limit(60),
      supabase.from('users').select('id, username, full_name, role, is_active').eq('workspace_id', wsId).eq('is_active', true).order('full_name', { ascending: true }),
      fetchFullLoans(wsId, req.user),
    ]);

    if (catRes.error) throw catRes.error;
    if (assetRes.error) throw assetRes.error;

    const categories = catRes.data || [];
    const catMap = new Map(categories.map((c) => [c.id, c.name]));
    const assets = (assetRes.data || []).map((a) => ({
      ...a,
      category_name: catMap.get(a.category_id) || 'Lainnya',
    }));

    const totalUnits = assets.reduce((s, a) => s + Number(a.total_quantity || 0), 0);
    const availableUnits = assets
      .filter((a) => a.condition === 'baik')
      .reduce((s, a) => s + Number(a.available_quantity || 0), 0);
    const activeLoans = loans.filter((l) => l.status !== 'dikembalikan');
    const borrowedUnits = activeLoans.reduce(
      (s, l) => s + (l.items || []).reduce((is, it) => is + Math.max(0, Number(it.quantity || 0) - Number(it.returned_quantity || 0)), 0),
      0
    );
    const overdueLoans = activeLoans.filter((l) => l.status === 'terlambat');

    // Grafik peminjaman 6 bulan terakhir
    const monthlyMap = new Map();
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      monthlyMap.set(ym, 0);
    }
    loans.forEach((l) => {
      const ym = String(l.loan_date || '').slice(0, 7);
      if (monthlyMap.has(ym)) monthlyMap.set(ym, monthlyMap.get(ym) + 1);
    });

    const conditionSummary = {
      baik: assets.filter((a) => a.condition === 'baik').reduce((s, a) => s + Number(a.total_quantity || 0), 0),
      rusak: assets.filter((a) => a.condition === 'rusak').reduce((s, a) => s + Number(a.total_quantity || 0), 0),
      perbaikan: assets.filter((a) => a.condition === 'perbaikan').reduce((s, a) => s + Number(a.total_quantity || 0), 0),
      hilang: assets.filter((a) => a.condition === 'hilang').reduce((s, a) => s + Number(a.total_quantity || 0), 0),
    };

    res.json({
      categories,
      assets,
      loans,
      activityLogs: logsRes.data || [],
      users: usersRes.data || [],
      stats: {
        totalUnits,
        availableUnits,
        borrowedUnits,
        overdueCount: overdueLoans.length,
        conditionSummary,
        monthlyLoans: Array.from(monthlyMap.entries()).map(([month, count]) => ({ month, count })),
      },
    });
  })
);

// ==================== CATEGORIES ====================
router.get(
  '/categories',
  authenticateToken,
  requirePermission('office_assets.view'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    await ensureDefaultCategories(wsId);
    const { data, error } = await supabase
      .from('asset_categories')
      .select('*')
      .eq('workspace_id', wsId)
      .order('name', { ascending: true });
    if (error) throw error;
    res.json({ categories: data || [] });
  })
);

router.post(
  '/categories',
  authenticateToken,
  requirePermission('office_assets.create'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const name = String(req.body?.name || '').trim();
    const description = String(req.body?.description || '').trim();
    if (!name) return res.status(400).json({ error: 'Nama kategori wajib diisi.' });

    const { data, error } = await supabase
      .from('asset_categories')
      .insert({ workspace_id: wsId, name, description })
      .select()
      .single();
    if (error) {
      if (String(error.code) === '23505') return res.status(409).json({ error: 'Nama kategori sudah ada.' });
      throw error;
    }
    await logAssetActivity(wsId, null, req.user, 'CATEGORY_CREATE', `Menambah kategori peralatan: ${name}`);
    res.status(201).json({ category: data });
  })
);

router.put(
  '/categories/:id',
  authenticateToken,
  requirePermission('office_assets.edit'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const id = Number(req.params.id);
    const name = String(req.body?.name || '').trim();
    const description = String(req.body?.description || '').trim();
    if (!name) return res.status(400).json({ error: 'Nama kategori wajib diisi.' });

    const { data, error } = await supabase
      .from('asset_categories')
      .update({ name, description })
      .eq('id', id)
      .eq('workspace_id', wsId)
      .select()
      .single();
    if (error) throw error;
    await logAssetActivity(wsId, null, req.user, 'CATEGORY_UPDATE', `Mengubah kategori peralatan: ${name}`);
    res.json({ category: data });
  })
);

router.delete(
  '/categories/:id',
  authenticateToken,
  requirePermission('office_assets.delete'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const id = Number(req.params.id);
    const { data: linked } = await supabase
      .from('office_assets')
      .select('id')
      .eq('workspace_id', wsId)
      .eq('category_id', id)
      .limit(1);
    if (linked && linked.length > 0) {
      return res.status(409).json({ error: 'Kategori masih digunakan oleh data peralatan.' });
    }
    const { error } = await supabase
      .from('asset_categories')
      .delete()
      .eq('id', id)
      .eq('workspace_id', wsId);
    if (error) throw error;
    res.json({ ok: true });
  })
);

// ==================== OFFICE ASSETS ====================
router.get(
  '/assets/:id',
  authenticateToken,
  requirePermission('office_assets.view'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const id = Number(req.params.id);
    const { data: asset, error } = await supabase
      .from('office_assets')
      .select('*')
      .eq('id', id)
      .eq('workspace_id', wsId)
      .maybeSingle();
    if (error) throw error;
    if (!asset) return res.status(404).json({ error: 'Peralatan tidak ditemukan.' });

    const [{ data: logs }, { data: loanItems }] = await Promise.all([
      supabase.from('asset_activity_logs').select('*').eq('workspace_id', wsId).eq('asset_id', id).order('id', { ascending: false }).limit(30),
      supabase.from('asset_loan_items').select('*, asset_loans(*)').eq('workspace_id', wsId).eq('asset_id', id).order('id', { ascending: false }).limit(30),
    ]);

    res.json({
      asset,
      activityLogs: logs || [],
      loanHistory: (loanItems || []).map((it) => ({
        ...it,
        loan: it.asset_loans ? { ...it.asset_loans, status: computeEffectiveLoanStatus(it.asset_loans) } : null,
      })),
    });
  })
);

router.post(
  '/assets',
  authenticateToken,
  requirePermission('office_assets.create'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const b = req.body || {};
    const assetCode = String(b.asset_code || '').trim().toUpperCase();
    const name = String(b.name || '').trim();
    const totalQty = parseInt(b.total_quantity ?? 1, 10);
    const condition = String(b.condition || 'baik').toLowerCase();

    if (!assetCode || !name) {
      return res.status(400).json({ error: 'Kode aset dan nama barang wajib diisi.' });
    }
    if (!Number.isFinite(totalQty) || totalQty < 0) {
      return res.status(400).json({ error: 'Jumlah unit tidak valid.' });
    }
    if (!VALID_CONDITIONS.has(condition)) {
      return res.status(400).json({ error: 'Kondisi barang tidak valid.' });
    }

    const availQty = b.available_quantity !== undefined
      ? Math.min(totalQty, Math.max(0, parseInt(b.available_quantity, 10) || 0))
      : (condition === 'baik' ? totalQty : 0);

    const { data, error } = await supabase
      .from('office_assets')
      .insert({
        workspace_id: wsId,
        asset_code: assetCode,
        name,
        category_id: b.category_id ? Number(b.category_id) : null,
        brand: String(b.brand || '').trim(),
        model: String(b.model || '').trim(),
        serial_number: String(b.serial_number || '').trim(),
        total_quantity: totalQty,
        available_quantity: condition === 'baik' ? availQty : 0,
        location: String(b.location || '').trim(),
        condition,
        image_url: String(b.image_url || '').trim(),
        purchase_date: String(b.purchase_date || '').trim(),
        description: String(b.description || '').trim(),
        created_by: req.user.id || null,
      })
      .select()
      .single();

    if (error) {
      if (String(error.code) === '23505') {
        return res.status(409).json({ error: `Kode aset "${assetCode}" sudah terdaftar.` });
      }
      throw error;
    }

    await logAssetActivity(wsId, data.id, req.user, 'ASSET_CREATE', `Tambah peralatan ${name} (${assetCode}), stok: ${totalQty}`);
    res.status(201).json({ asset: data });
  })
);

router.put(
  '/assets/:id',
  authenticateToken,
  requirePermission('office_assets.edit'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const id = Number(req.params.id);
    const { data: existing, error: exErr } = await supabase
      .from('office_assets')
      .select('*')
      .eq('id', id)
      .eq('workspace_id', wsId)
      .maybeSingle();
    if (exErr) throw exErr;
    if (!existing) return res.status(404).json({ error: 'Peralatan tidak ditemukan.' });

    const b = req.body || {};
    const assetCode = String(b.asset_code || existing.asset_code).trim().toUpperCase();
    const name = String(b.name || existing.name).trim();
    const totalQty = b.total_quantity !== undefined ? parseInt(b.total_quantity, 10) : existing.total_quantity;
    const condition = String(b.condition || existing.condition).toLowerCase();

    if (!assetCode || !name) return res.status(400).json({ error: 'Kode aset dan nama barang wajib diisi.' });
    if (!Number.isFinite(totalQty) || totalQty < 0) return res.status(400).json({ error: 'Jumlah unit tidak valid.' });
    if (!VALID_CONDITIONS.has(condition)) return res.status(400).json({ error: 'Kondisi barang tidak valid.' });

    const currentlyBorrowed = Math.max(0, Number(existing.total_quantity || 0) - Number(existing.available_quantity || 0));
    if (totalQty < currentlyBorrowed) {
      return res.status(400).json({ error: `Total unit tidak boleh lebih kecil dari jumlah yang sedang dipinjam (${currentlyBorrowed}).` });
    }
    const nextAvail = condition === 'baik' ? Math.max(0, totalQty - currentlyBorrowed) : 0;

    const { data, error } = await supabase
      .from('office_assets')
      .update({
        asset_code: assetCode,
        name,
        category_id: b.category_id !== undefined ? (b.category_id ? Number(b.category_id) : null) : existing.category_id,
        brand: b.brand !== undefined ? String(b.brand || '').trim() : existing.brand,
        model: b.model !== undefined ? String(b.model || '').trim() : existing.model,
        serial_number: b.serial_number !== undefined ? String(b.serial_number || '').trim() : existing.serial_number,
        total_quantity: totalQty,
        available_quantity: nextAvail,
        location: b.location !== undefined ? String(b.location || '').trim() : existing.location,
        condition,
        image_url: b.image_url !== undefined ? String(b.image_url || '').trim() : existing.image_url,
        purchase_date: b.purchase_date !== undefined ? String(b.purchase_date || '').trim() : existing.purchase_date,
        description: b.description !== undefined ? String(b.description || '').trim() : existing.description,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('workspace_id', wsId)
      .select()
      .single();

    if (error) {
      if (String(error.code) === '23505') return res.status(409).json({ error: `Kode aset "${assetCode}" sudah digunakan.` });
      throw error;
    }

    await logAssetActivity(wsId, id, req.user, 'ASSET_UPDATE', `Update peralatan ${name} (${assetCode}), kondisi: ${condition}, total: ${totalQty}`);
    res.json({ asset: data });
  })
);

router.delete(
  '/assets/:id',
  authenticateToken,
  requirePermission('office_assets.delete'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const id = Number(req.params.id);
    const { data: txCheck } = await supabase
      .from('asset_loan_items')
      .select('id')
      .eq('workspace_id', wsId)
      .eq('asset_id', id)
      .limit(1);

    if (txCheck && txCheck.length > 0) {
      return res.status(409).json({
        error: 'Barang sudah memiliki riwayat transaksi peminjaman dan tidak dapat dihapus agar riwayat tetap terjaga.',
      });
    }

    const { data: existing } = await supabase
      .from('office_assets')
      .select('asset_code, name')
      .eq('id', id)
      .eq('workspace_id', wsId)
      .maybeSingle();

    const { error } = await supabase
      .from('office_assets')
      .delete()
      .eq('id', id)
      .eq('workspace_id', wsId);
    if (error) throw error;

    if (existing) {
      await logAssetActivity(wsId, null, req.user, 'ASSET_DELETE', `Hapus peralatan ${existing.name} (${existing.asset_code})`);
    }
    res.json({ ok: true });
  })
);

// ==================== LOANS & RETURNS ====================
router.post(
  '/loans',
  authenticateToken,
  requirePermission('office_assets.loan'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const b = req.body || {};
    const assetId = Number(b.asset_id);
    const quantity = parseInt(b.quantity ?? 1, 10);
    const borrowerUserId = b.borrower_user_id ? Number(b.borrower_user_id) : null;
    const borrowerName = String(b.borrower_name || '').trim();
    const loanDate = String(b.loan_date || todayIsoDate()).replace('T', ' ').trim().slice(0, 16);
    const dueDate = b.due_date ? String(b.due_date).replace('T', ' ').trim().slice(0, 16) : '';
    const purpose = String(b.purpose || '').trim();

    if (!assetId || !Number.isFinite(quantity) || quantity <= 0) {
      return res.status(400).json({ error: 'Pilih barang dan isi jumlah pinjam yang valid.' });
    }
    if (!borrowerName) {
      return res.status(400).json({ error: 'Nama PIC / orang yang meminjam barang wajib diisi.' });
    }
    if (dueDate && dueDate < loanDate) {
      return res.status(400).json({ error: 'Tanggal rencana kembali harus sama atau setelah tanggal pinjam.' });
    }

    const lockKey = `loan:${wsId}:${req.user.id}:${assetId}`;
    if (!acquireLock(lockKey, 3000)) {
      return res.status(429).json({ error: 'Permintaan peminjaman sedang diproses, mohon tunggu sebentar.' });
    }

    try {
      let resolvedBorrowerName = borrowerName;
      if (borrowerUserId && !resolvedBorrowerName) {
        const { data: bu } = await supabase
          .from('users')
          .select('full_name, username')
          .eq('id', borrowerUserId)
          .maybeSingle();
        if (bu) resolvedBorrowerName = bu.full_name || bu.username;
      }

      const loanNumber = generateLoanNumber();
      const officerName = req.user.full_name || req.user.username || 'Admin';

      // Coba atomic RPC terlebih dahulu
      const rpcRes = await supabase.rpc('rpc_create_asset_loan', {
        p_workspace_id: wsId,
        p_loan_number: loanNumber,
        p_borrower_user_id: borrowerUserId,
        p_borrower_name: resolvedBorrowerName,
        p_loan_date: loanDate,
        p_due_date: dueDate,
        p_purpose: purpose,
        p_approved_by: req.user.id || null,
        p_approved_by_name: officerName,
        p_asset_id: assetId,
        p_quantity: quantity,
      });

      if (!rpcRes.error) {
        await writeActivityLog(req.user, 'office_assets', 'LOAN_CREATE', loanNumber, `Peminjaman ${quantity} unit aset ID ${assetId} oleh ${resolvedBorrowerName}`);
        return res.status(201).json({ loan_number: loanNumber, ...(rpcRes.data || {}) });
      }

      // Jika fungsi RPC belum dimigrasikan di Supabase, fallback aman dengan pengecekan stok
      const errCode = String(rpcRes.error.code || '');
      const errMsg = String(rpcRes.error.message || '');
      if (!errCode.includes('42883') && !/could not find the function/i.test(errMsg)) {
        return res.status(400).json({ error: errMsg || 'Gagal mencatat peminjaman.' });
      }

      const { data: asset, error: aErr } = await supabase
        .from('office_assets')
        .select('*')
        .eq('id', assetId)
        .eq('workspace_id', wsId)
        .maybeSingle();
      if (aErr) throw aErr;
      if (!asset) return res.status(404).json({ error: 'Barang tidak ditemukan.' });
      if (asset.condition !== 'baik') {
        return res.status(400).json({ error: `Barang "${asset.name}" berstatus ${asset.condition} dan tidak dapat dipinjam.` });
      }
      if (Number(asset.available_quantity || 0) < quantity) {
        return res.status(400).json({ error: `Stok tersedia (${asset.available_quantity}) tidak mencukupi.` });
      }

      const nextAvail = Number(asset.available_quantity) - quantity;
      const { data: updatedAsset, error: updErr } = await supabase
        .from('office_assets')
        .update({ available_quantity: nextAvail, updated_at: new Date().toISOString() })
        .eq('id', asset.id)
        .eq('available_quantity', asset.available_quantity)
        .select()
        .maybeSingle();
      if (updErr || !updatedAsset) {
        return res.status(409).json({ error: 'Stok berubah bersamaan, silakan coba ulang.' });
      }

      const { data: loan, error: lErr } = await supabase
        .from('asset_loans')
        .insert({
          workspace_id: wsId,
          loan_number: loanNumber,
          borrower_user_id: borrowerUserId,
          borrower_name: resolvedBorrowerName,
          loan_date: loanDate,
          due_date: dueDate,
          purpose,
          status: 'dipinjam',
          approved_by: req.user.id || null,
          approved_by_name: officerName,
        })
        .select()
        .single();
      if (lErr) {
        await supabase.from('office_assets').update({ available_quantity: asset.available_quantity }).eq('id', asset.id);
        throw lErr;
      }

      await supabase.from('asset_loan_items').insert({
        workspace_id: wsId,
        loan_id: loan.id,
        asset_id: asset.id,
        asset_code_snapshot: asset.asset_code,
        asset_name_snapshot: asset.name,
        quantity,
        returned_quantity: 0,
      });

      await logAssetActivity(
        wsId,
        asset.id,
        req.user,
        'LOAN_CREATE',
        `Peminjaman ${loanNumber}: ${quantity} unit ${asset.name} (${asset.asset_code}) oleh ${resolvedBorrowerName}`
      );
      res.status(201).json({ loan_id: loan.id, loan_number: loanNumber });
    } finally {
      releaseLock(lockKey);
    }
  })
);

router.post(
  '/loans/:loanId/return',
  authenticateToken,
  requirePermission('office_assets.return'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const loanId = Number(req.params.loanId);
    const b = req.body || {};
    const loanItemId = Number(b.loan_item_id);
    const returnQty = parseInt(b.return_quantity ?? 1, 10);
    const returnDate = String(b.return_date || todayIsoDate()).replace('T', ' ').trim().slice(0, 16);
    const returnCondition = String(b.return_condition || 'baik').toLowerCase();
    const notes = String(b.notes || '').trim();

    if (!loanId || !loanItemId || !Number.isFinite(returnQty) || returnQty <= 0) {
      return res.status(400).json({ error: 'Item dan jumlah pengembalian tidak valid.' });
    }
    if (!VALID_CONDITIONS.has(returnCondition)) {
      return res.status(400).json({ error: 'Kondisi pengembalian tidak valid.' });
    }

    const lockKey = `return:${wsId}:${loanId}:${loanItemId}`;
    if (!acquireLock(lockKey, 3000)) {
      return res.status(429).json({ error: 'Pengembalian sedang diproses, mohon tunggu.' });
    }

    try {
      const officerName = req.user.full_name || req.user.username || 'Admin';
      const rpcRes = await supabase.rpc('rpc_process_asset_return', {
        p_workspace_id: wsId,
        p_loan_id: loanId,
        p_loan_item_id: loanItemId,
        p_return_quantity: returnQty,
        p_return_date: returnDate,
        p_return_condition: returnCondition,
        p_notes: notes,
        p_received_by: req.user.id || null,
        p_received_by_name: officerName,
      });

      if (!rpcRes.error) {
        await writeActivityLog(req.user, 'office_assets', 'LOAN_RETURN', `LOAN:${loanId}`, `Pengembalian ${returnQty} unit (kondisi: ${returnCondition})`);
        return res.json({ ok: true, ...(rpcRes.data || {}) });
      }

      const errCode = String(rpcRes.error.code || '');
      const errMsg = String(rpcRes.error.message || '');
      if (!errCode.includes('42883') && !/could not find the function/i.test(errMsg)) {
        return res.status(400).json({ error: errMsg || 'Gagal memproses pengembalian.' });
      }

      // Fallback non-RPC jika fungsi RPC belum dibuat di database
      const { data: loan } = await supabase.from('asset_loans').select('*').eq('id', loanId).eq('workspace_id', wsId).maybeSingle();
      if (!loan) return res.status(404).json({ error: 'Transaksi peminjaman tidak ditemukan.' });

      const { data: item } = await supabase.from('asset_loan_items').select('*').eq('id', loanItemId).eq('loan_id', loanId).maybeSingle();
      if (!item) return res.status(404).json({ error: 'Item peminjaman tidak ditemukan.' });

      const remaining = Number(item.quantity || 0) - Number(item.returned_quantity || 0);
      if (returnQty > remaining) {
        return res.status(400).json({ error: `Jumlah kembali (${returnQty}) melebihi sisa (${remaining}).` });
      }

      await supabase
        .from('asset_loan_items')
        .update({
          returned_quantity: Number(item.returned_quantity || 0) + returnQty,
          condition_on_return: returnCondition,
          notes: notes || item.notes,
        })
        .eq('id', item.id);

      await supabase.from('asset_return_history').insert({
        workspace_id: wsId,
        loan_item_id: item.id,
        return_quantity: returnQty,
        return_date: returnDate,
        received_by: req.user.id || null,
        received_by_name: officerName,
        return_condition: returnCondition,
        notes,
      });

      if (item.asset_id) {
        const { data: asset } = await supabase.from('office_assets').select('*').eq('id', item.asset_id).maybeSingle();
        if (asset) {
          if (returnCondition === 'baik') {
            await supabase
              .from('office_assets')
              .update({
                available_quantity: Math.min(Number(asset.total_quantity || 0), Number(asset.available_quantity || 0) + returnQty),
                updated_at: new Date().toISOString(),
              })
              .eq('id', asset.id);
          } else {
            await supabase
              .from('office_assets')
              .update({
                condition: Number(asset.total_quantity || 0) <= returnQty ? returnCondition : asset.condition,
                description: notes
                  ? `${asset.description ? `${asset.description}\n` : ''}[Catatan Pengembalian ${returnDate} (${returnCondition})]: ${notes}`
                  : asset.description,
                updated_at: new Date().toISOString(),
              })
              .eq('id', asset.id);
          }
        }
      }

      const { data: allItems } = await supabase.from('asset_loan_items').select('quantity, returned_quantity').eq('loan_id', loanId);
      const totalQ = (allItems || []).reduce((s, x) => s + Number(x.quantity || 0), 0);
      const totalR = (allItems || []).reduce((s, x) => s + Number(x.returned_quantity || 0), 0);
      const nextStatus = totalR >= totalQ ? 'dikembalikan' : totalR > 0 ? 'sebagian_kembali' : loan.status;

      await supabase.from('asset_loans').update({ status: nextStatus, updated_at: new Date().toISOString() }).eq('id', loanId);
      await logAssetActivity(
        wsId,
        item.asset_id,
        req.user,
        'LOAN_RETURN',
        `Pengembalian ${loan.loan_number}: ${returnQty} unit ${item.asset_name_snapshot} (kondisi: ${returnCondition})`
      );
      res.json({ ok: true, status: nextStatus });
    } finally {
      releaseLock(lockKey);
    }
  })
);

// ==================== REPORTS ====================
router.get(
  '/reports',
  authenticateToken,
  requirePermission('office_assets.export'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const reportType = String(req.query.reportType || 'all_assets');
    const startDate = String(req.query.startDate || '').slice(0, 10);
    const endDate = String(req.query.endDate || '').slice(0, 10);
    const categoryId = req.query.categoryId ? Number(req.query.categoryId) : null;
    const location = String(req.query.location || '').trim().toLowerCase();

    const [catRes, assetRes, loans] = await Promise.all([
      supabase.from('asset_categories').select('*').eq('workspace_id', wsId),
      supabase.from('office_assets').select('*').eq('workspace_id', wsId).order('asset_code', { ascending: true }),
      fetchFullLoans(wsId, req.user),
    ]);

    const catMap = new Map((catRes.data || []).map((c) => [c.id, c.name]));
    let assets = (assetRes.data || []).map((a) => ({ ...a, category_name: catMap.get(a.category_id) || 'Lainnya' }));
    if (categoryId) assets = assets.filter((a) => a.category_id === categoryId);
    if (location) assets = assets.filter((a) => String(a.location || '').toLowerCase().includes(location));

    const inPeriod = (dateStr) => {
      const d = String(dateStr || '').slice(0, 10);
      if (startDate && d < startDate) return false;
      if (endDate && d > endDate) return false;
      return true;
    };

    let rows = [];
    if (reportType === 'all_assets' || reportType === 'by_category_location') {
      rows = assets;
    } else if (reportType === 'available_assets') {
      rows = assets.filter((a) => a.condition === 'baik' && Number(a.available_quantity || 0) > 0);
    } else if (reportType === 'damaged_assets') {
      rows = assets.filter((a) => a.condition !== 'baik');
    } else if (reportType === 'borrowed_assets') {
      rows = loans.filter((l) => l.status !== 'dikembalikan' && inPeriod(l.loan_date));
    } else if (reportType === 'overdue_assets') {
      rows = loans.filter((l) => l.status === 'terlambat' && inPeriod(l.loan_date));
    } else if (reportType === 'loans_by_employee' || reportType === 'return_history') {
      rows = loans.filter((l) => inPeriod(l.loan_date));
    } else {
      rows = assets;
    }

    res.json({ reportType, rows });
  })
);

module.exports = router;
