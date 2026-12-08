'use strict';

const crypto = require('crypto');
const {
  mapsSupabase,
  isMapsConfigured,
  loadBnmState,
} = require('./supabase.service');
const {
  normalizeRole,
  hasPermission,
  getAllowedAreas,
  canViewDeviceSecrets,
} = require('../config/permissions');
const { writeActivityLog } = require('../middleware/auth');

function isTableMissingError(err) {
  if (!err) return false;
  const msg = String(err.message || err.details || err.hint || '').toLowerCase();
  return err.code === '42P01' || msg.includes('does not exist') || msg.includes('could not find the table');
}

function genPopUid(prefix = 'pdev') {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}

function sanitizeDevicePayload(raw = {}) {
  const safe = {};
  const deviceName = raw.device_name ?? raw.name;
  if (deviceName !== undefined) safe.device_name = String(deviceName || '').trim();

  const category = raw.category ?? raw.device_type;
  if (category !== undefined) safe.category = String(category || 'Lainnya').trim();

  const vendor = raw.vendor ?? raw.brand;
  if (vendor !== undefined) safe.vendor = String(vendor || '').trim();

  const invStatus = raw.inventory_status ?? raw.status;
  if (invStatus !== undefined && ['Active', 'Maintenance', 'Spare', 'Retired'].includes(String(invStatus))) {
    safe.inventory_status = String(invStatus);
  }
  const monStatus = raw.monitoring_status;
  if (monStatus !== undefined && ['Online', 'Offline', 'Unknown'].includes(String(monStatus))) {
    safe.monitoring_status = String(monStatus);
  }

  const strFields = [
    'pop_id', 'model', 'serial_number', 'asset_tag', 'management_ip', 'mac_address',
    'subnet_mask', 'gateway', 'management_vlan', 'hostname', 'access_protocol',
    'firmware_version', 'room', 'rack_position', 'unit_position', 'description',
    'photo_url', 'hardware_cpu', 'hardware_ram', 'hardware_storage',
    'hardware_port_capacity', 'hardware_notes', 'supplier', 'assigned_technician',
    'maintenance_notes',
  ];
  for (const field of strFields) {
    if (raw[field] !== undefined) {
      safe[field] = raw[field] === null ? '' : String(raw[field]).trim();
    }
  }

  const dateFields = ['installation_date', 'purchase_date', 'warranty_expiration'];
  for (const df of dateFields) {
    if (raw[df] !== undefined) {
      safe[df] = raw[df] ? String(raw[df]).slice(0, 10) : null;
    }
  }

  if (raw.management_port !== undefined && raw.management_port !== '' && raw.management_port !== null) {
    const port = parseInt(raw.management_port, 10);
    if (Number.isFinite(port) && port >= 1 && port <= 65535) {
      safe.management_port = port;
    }
  }

  return safe;
}

/**
 * Ambil daftar POP yang boleh diakses user berdasarkan RBAC Area Scope.
 */
async function getAllowedPopIdSet(user, workspaceId) {
  const role = normalizeRole(user && user.role);
  const areas = getAllowedAreas(user);
  if (role === 'superadmin' || role === 'admin_network' || !Array.isArray(areas) || areas.length === 0) {
    return null;
  }
  try {
    const loaded = await loadBnmState(workspaceId);
    const pops = Array.isArray(loaded?.state?.pops) ? loaded.state.pops : [];
    const areaSet = new Set(areas.map((a) => String(a).trim().toLowerCase()));
    const allowedIds = new Set();
    pops.forEach((p) => {
      const pArea = String(p.areaId || p.area_id || p.area || '').trim().toLowerCase();
      if (!pArea || areaSet.has(pArea)) {
        if (p.id) allowedIds.add(String(p.id));
        if (p.code) allowedIds.add(String(p.code));
      }
    });
    return allowedIds;
  } catch {
    return null;
  }
}

/**
 * GET /api/pop-devices handler (terproteksi JWT & permission pop.view).
 */
async function handleGetPopDevices(query = {}, user = null) {
  if (!user || !hasPermission(user, 'pop.view')) {
    return { status: 403, payload: { ok: false, error: 'Akses ditolak: Anda tidak memiliki izin melihat Inventory POP' } };
  }
  if (!isMapsConfigured || !mapsSupabase) {
    return {
      status: 200,
      payload: {
        ok: true,
        configured: false,
        tablesReady: false,
        devices: [],
        maintenance: [],
        history: [],
        photos: [],
        warning: 'Supabase belum dikonfigurasi di server.',
      },
    };
  }

  const workspaceId = user.workspace_id || 1;
  const popId = query.pop_id ? String(query.pop_id).trim() : '';
  const includeDeleted = query.include_deleted === '1' || query.include_deleted === 'true';
  const deletedOnly = query.deleted_only === '1' || query.deleted_only === 'true';

  try {
    let devQuery = mapsSupabase
      .from('pop_devices')
      .select('*')
      .order('created_at', { ascending: false });

    if (popId) {
      devQuery = devQuery.eq('pop_id', popId);
    }
    if (deletedOnly) {
      devQuery = devQuery.not('deleted_at', 'is', null);
    } else if (!includeDeleted) {
      devQuery = devQuery.is('deleted_at', null);
    }

    const { data: rawDevices, error: devErr } = await devQuery;
    if (devErr) {
      if (isTableMissingError(devErr)) {
        return {
          status: 200,
          payload: {
            ok: true,
            configured: true,
            tablesReady: false,
            devices: [],
            maintenance: [],
            history: [],
            photos: [],
            warning: 'Tabel pop_devices belum dibuat. Jalankan migrations/001_unified_office_schema.sql di Supabase.',
          },
        };
      }
      return { status: 500, payload: { ok: false, error: devErr.message } };
    }

    const allowedPopIds = await getAllowedPopIdSet(user, workspaceId);
    const devices = (rawDevices || []).filter((d) => {
      if (d.workspace_id && Number(d.workspace_id) !== Number(workspaceId)) return false;
      if (allowedPopIds && d.pop_id && !allowedPopIds.has(String(d.pop_id))) return false;
      return true;
    });

    const deviceIds = devices.map((d) => d.id).filter(Boolean);
    let maintenance = [];
    let history = [];
    let photos = [];

    if (deviceIds.length > 0 || !popId) {
      const [mRes, hRes, pRes] = await Promise.all([
        mapsSupabase.from('pop_device_maintenance').select('*').order('maintenance_date', { ascending: false }).limit(250),
        mapsSupabase.from('pop_device_history').select('*').order('created_at', { ascending: false }).limit(300),
        mapsSupabase.from('pop_device_photos').select('*').order('created_at', { ascending: false }).limit(200),
      ]);
      const idSet = new Set(deviceIds);
      const filterByVisible = (rows) =>
        (rows || []).filter((r) => !r.device_id || idSet.has(r.device_id) || !popId);

      if (!mRes.error) maintenance = filterByVisible(mRes.data);
      if (!hRes.error) history = filterByVisible(hRes.data);
      if (!pRes.error) photos = filterByVisible(pRes.data);
    }

    const maskDev = (dev) => {
      if (!dev || typeof dev !== 'object') return dev;
      return {
        ...dev,
        management_ip: '',
        management_port: null,
        gateway: '',
        subnet_mask: '',
      };
    };
    const showSecrets = canViewDeviceSecrets(user);
    const outDevices = showSecrets ? devices : devices.map(maskDev);
    const outHistory = showSecrets
      ? history
      : history.map((h) => ({
        ...h,
        old_data: maskDev(h.old_data),
        new_data: maskDev(h.new_data),
      }));

    return {
      status: 200,
      payload: {
        ok: true,
        configured: true,
        tablesReady: true,
        devices: outDevices,
        maintenance,
        history: outHistory,
        photos,
      },
    };
  } catch (err) {
    return { status: 500, payload: { ok: false, error: err.message } };
  }
}

async function insertPopHistory(entry) {
  if (!mapsSupabase) return;
  try {
    await mapsSupabase.from('pop_device_history').insert({
      id: entry.id || genPopUid('phist'),
      device_id: entry.device_id,
      pop_id: entry.pop_id || '',
      user_id: String(entry.user_id || ''),
      user_name: String(entry.user_name || 'system'),
      action: String(entry.action || 'UPDATE'),
      old_data: entry.old_data || null,
      new_data: entry.new_data || null,
    });
  } catch {
    // Non-fatal
  }
}

/**
 * POST /api/pop-devices handler (terproteksi JWT & permission per aksi).
 */
async function handlePostPopDevices(body = {}, user = null) {
  if (!user) {
    return { status: 401, payload: { ok: false, error: 'Autentikasi diperlukan' } };
  }
  if (!isMapsConfigured || !mapsSupabase) {
    return { status: 503, payload: { ok: false, error: 'Supabase belum dikonfigurasi' } };
  }

  const workspaceId = user.workspace_id || 1;
  const action = String(body.action || 'create').toLowerCase();
  const actorName = user.username || 'system';
  const role = normalizeRole(user.role);

  if (action === 'create') {
    if (!hasPermission(user, 'pop.create')) {
      return { status: 403, payload: { ok: false, error: 'Akses ditolak: Izin pop.create diperlukan' } };
    }
    const rawDev = body.device || body;
    const clean = sanitizeDevicePayload(rawDev);
    if (!clean.pop_id) {
      return { status: 400, payload: { ok: false, error: 'pop_id wajib diisi' } };
    }
    if (!clean.device_name) {
      return { status: 400, payload: { ok: false, error: 'Nama perangkat POP wajib diisi' } };
    }

    const allowedPopIds = await getAllowedPopIdSet(user, workspaceId);
    if (allowedPopIds && !allowedPopIds.has(String(clean.pop_id))) {
      return { status: 403, payload: { ok: false, error: 'POP ini di luar Area Scope Anda' } };
    }

    const newId = rawDev.id ? String(rawDev.id) : genPopUid('pdev');
    const insertRow = {
      id: newId,
      workspace_id: workspaceId,
      category: clean.category || 'Lainnya',
      inventory_status: clean.inventory_status || 'Active',
      monitoring_status: clean.monitoring_status || 'Unknown',
      ...clean,
      created_by: actorName,
      updated_by: actorName,
    };

    let { data, error } = await mapsSupabase.from('pop_devices').insert(insertRow).select('*').single();
    if (error && String(error.message || '').toLowerCase().includes('workspace_id')) {
      delete insertRow.workspace_id;
      const retry = await mapsSupabase.from('pop_devices').insert(insertRow).select('*').single();
      data = retry.data;
      error = retry.error;
    }
    if (error) return { status: 500, payload: { ok: false, error: error.message } };

    await insertPopHistory({
      device_id: data.id,
      pop_id: data.pop_id,
      user_id: user.id,
      user_name: actorName,
      action: 'CREATE',
      old_data: null,
      new_data: data,
    });
    await writeActivityLog({
      user,
      module: 'maps',
      workspace_id: workspaceId,
      action_type: 'EDIT',
      target: data.device_name,
      detail: `Tambah perangkat POP ${data.device_name} [${data.category || '-'}] di POP ${data.pop_id}`,
    });
    return { status: 201, payload: { ok: true, device: data } };
  }

  if (action === 'update') {
    if (!hasPermission(user, 'pop.edit')) {
      return { status: 403, payload: { ok: false, error: 'Akses ditolak: Izin pop.edit diperlukan' } };
    }
    const id = body.id || body.device?.id;
    if (!id) return { status: 400, payload: { ok: false, error: 'ID perangkat wajib diisi' } };

    const { data: existing, error: fetchErr } = await mapsSupabase.from('pop_devices').select('*').eq('id', id).maybeSingle();
    if (fetchErr) return { status: 500, payload: { ok: false, error: fetchErr.message } };
    if (!existing) return { status: 404, payload: { ok: false, error: 'Perangkat POP tidak ditemukan' } };

    const allowedPopIds = await getAllowedPopIdSet(user, workspaceId);
    if (allowedPopIds && existing.pop_id && !allowedPopIds.has(String(existing.pop_id))) {
      return { status: 403, payload: { ok: false, error: 'POP ini di luar Area Scope Anda' } };
    }

    const clean = sanitizeDevicePayload(body.device || body);
    if (!canViewDeviceSecrets(user)) {
      delete clean.management_ip;
      delete clean.management_port;
      delete clean.gateway;
      delete clean.subnet_mask;
    }
    clean.updated_by = actorName;
    clean.updated_at = new Date().toISOString();

    const { data, error } = await mapsSupabase.from('pop_devices').update(clean).eq('id', id).select('*').single();
    if (error) return { status: 500, payload: { ok: false, error: error.message } };

    await insertPopHistory({
      device_id: id,
      pop_id: data.pop_id,
      user_id: user.id,
      user_name: actorName,
      action: 'UPDATE',
      old_data: existing,
      new_data: data,
    });
    await writeActivityLog({
      user,
      module: 'maps',
      workspace_id: workspaceId,
      action_type: 'EDIT',
      target: data.device_name,
      detail: `Perbarui perangkat POP ${data.device_name} (${data.pop_id})`,
    });
    return { status: 200, payload: { ok: true, device: data } };
  }

  if (action === 'delete' || action === 'soft_delete') {
    if (!hasPermission(user, 'pop.delete')) {
      return { status: 403, payload: { ok: false, error: 'Akses ditolak: Izin pop.delete diperlukan' } };
    }
    const id = body.id;
    if (!id) return { status: 400, payload: { ok: false, error: 'ID perangkat wajib diisi' } };

    const { data: existing, error: fetchErr } = await mapsSupabase.from('pop_devices').select('*').eq('id', id).maybeSingle();
    if (fetchErr) return { status: 500, payload: { ok: false, error: fetchErr.message } };
    if (!existing) return { status: 404, payload: { ok: false, error: 'Perangkat POP tidak ditemukan' } };

    const permanent = Boolean(body.permanent) && (role === 'superadmin' || role === 'admin_network');
    if (permanent) {
      const { error } = await mapsSupabase.from('pop_devices').delete().eq('id', id);
      if (error) return { status: 500, payload: { ok: false, error: error.message } };
    } else {
      const { error } = await mapsSupabase
        .from('pop_devices')
        .update({
          deleted_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          updated_by: actorName,
        })
        .eq('id', id);
      if (error) return { status: 500, payload: { ok: false, error: error.message } };
    }

    if (!permanent) {
      await insertPopHistory({
        device_id: id,
        pop_id: existing.pop_id,
        user_id: user.id,
        user_name: actorName,
        action: 'SOFT_DELETE',
        old_data: existing,
        new_data: { deleted_at: new Date().toISOString() },
      });
    }
    await writeActivityLog({
      user,
      module: 'maps',
      workspace_id: workspaceId,
      action_type: 'EDIT',
      target: existing.device_name,
      detail: `${permanent ? 'Hapus permanen' : 'Hapus sementara'} perangkat POP ${existing.device_name} (${existing.pop_id})`,
    });
    return { status: 200, payload: { ok: true, id, permanent } };
  }

  if (action === 'restore') {
    if (!hasPermission(user, 'pop.restore')) {
      return { status: 403, payload: { ok: false, error: 'Akses ditolak: Izin pop.restore diperlukan' } };
    }
    const id = body.id;
    if (!id) return { status: 400, payload: { ok: false, error: 'ID perangkat wajib diisi' } };

    const { data, error } = await mapsSupabase
      .from('pop_devices')
      .update({
        deleted_at: null,
        updated_at: new Date().toISOString(),
        updated_by: actorName,
      })
      .eq('id', id)
      .select('*')
      .single();
    if (error) return { status: 500, payload: { ok: false, error: error.message } };

    await insertPopHistory({
      device_id: id,
      pop_id: data.pop_id,
      user_id: user.id,
      user_name: actorName,
      action: 'RESTORE',
      old_data: { deleted: true },
      new_data: { deleted_at: null },
    });
    await writeActivityLog({
      user,
      module: 'maps',
      workspace_id: workspaceId,
      action_type: 'EDIT',
      target: data.device_name,
      detail: `Pulihkan perangkat POP ${data.device_name}`,
    });
    return { status: 200, payload: { ok: true, device: data } };
  }

  if (action === 'maintenance' || action === 'add_maintenance') {
    if (!hasPermission(user, 'pop.maintenance')) {
      return { status: 403, payload: { ok: false, error: 'Akses ditolak: Izin pop.maintenance diperlukan' } };
    }
    const m = body.maintenance || body;
    if (!m.device_id) {
      return { status: 400, payload: { ok: false, error: 'device_id wajib diisi' } };
    }
    const maintDate = String(m.maintenance_date || m.performed_at || new Date().toISOString()).slice(0, 10);
    const maintRow = {
      id: m.id ? String(m.id) : genPopUid('pmaint'),
      device_id: String(m.device_id),
      maintenance_date: maintDate,
      technician_id: String(m.technician_id || user.id || ''),
      technician_name: String(m.technician_name || m.technician || actorName).trim(),
      maintenance_type: String(m.maintenance_type || 'Preventive').trim(),
      description: String(m.description || '').trim(),
      result: String(m.result || m.result_status || 'Selesai').trim(),
      next_maintenance: m.next_maintenance || m.next_due ? String(m.next_maintenance || m.next_due).slice(0, 10) : null,
    };

    const { data, error } = await mapsSupabase.from('pop_device_maintenance').insert(maintRow).select('*').single();
    if (error) return { status: 500, payload: { ok: false, error: error.message } };

    await insertPopHistory({
      device_id: maintRow.device_id,
      pop_id: m.pop_id || '',
      user_id: user.id,
      user_name: actorName,
      action: 'MAINTENANCE',
      old_data: null,
      new_data: data,
    });
    await writeActivityLog({
      user,
      module: 'maps',
      workspace_id: workspaceId,
      action_type: 'EDIT',
      target: String(m.device_name || maintRow.device_id),
      detail: `Maintenance (${maintRow.maintenance_type}) oleh ${maintRow.technician_name}: ${maintRow.description || '-'}`,
    });
    return { status: 201, payload: { ok: true, maintenance: data } };
  }

  return { status: 400, payload: { ok: false, error: `Aksi '${action}' tidak dikenal` } };
}

module.exports = {
  handleGetPopDevices,
  handlePostPopDevices,
  sanitizeDevicePayload,
};
