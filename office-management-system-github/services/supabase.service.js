const { createClient } = require('@supabase/supabase-js');
const bcrypt = require('bcryptjs');
const { getPrimarySupabaseConfig, getMapsSupabaseConfig } = require('../config/env');
const { ROLE_DEFINITIONS } = require('../config/permissions');

const primaryCfg = getPrimarySupabaseConfig();
const mapsCfg = getMapsSupabaseConfig();

const supabase = primaryCfg.configured
  ? createClient(primaryCfg.url, primaryCfg.key, {
      auth: { persistSession: false, autoRefreshToken: false }
    })
  : null;

const mapsSupabase = mapsCfg.isDedicated
  ? (mapsCfg.configured
      ? createClient(mapsCfg.url, mapsCfg.key, {
          auth: { persistSession: false, autoRefreshToken: false }
        })
      : null)
  : supabase;

let supabaseSeedPromise = null;

async function seedDefaultUsersIfEmpty() {
  const { data: existingUsers, error: userErr } = await supabase.from('users').select('id').limit(1);
  if (userErr) throw userErr;

  if (!existingUsers || existingUsers.length === 0) {
    const defaultUsers = [
      {
        username: 'superadmin',
        password_hash: bcrypt.hashSync('super123', 10),
        full_name: 'Superadmin Sri Barada',
        role: 'superadmin'
      },
      {
        username: 'admin',
        password_hash: bcrypt.hashSync('admin123', 10),
        full_name: 'Admin Pelanggan (GMDP & GENAP)',
        role: 'admin'
      },
      {
        username: 'teknisi',
        password_hash: bcrypt.hashSync('teknisi123', 10),
        full_name: 'Teknisi Stok & Lapangan',
        role: 'teknisi'
      },
      {
        username: 'spesial',
        password_hash: bcrypt.hashSync('spesial123', 10),
        full_name: 'Akun Spesial Operasional',
        role: 'spesial'
      },
      {
        username: 'viewer',
        password_hash: bcrypt.hashSync('viewer123', 10),
        full_name: 'Viewer (Lihat & Export)',
        role: 'viewer'
      },
      {
        username: 'barada',
        password_hash: bcrypt.hashSync('barada!@#', 10),
        full_name: 'Barada Superadmin',
        role: 'superadmin'
      }
    ];
    const { error: insUserErr } = await supabase.from('users').insert(defaultUsers);
    if (insUserErr) throw insUserErr;
    return;
  }

  try {
    const { data: viewerUser } = await supabase.from('users').select('id').eq('username', 'viewer').maybeSingle();
    if (!viewerUser) {
      await supabase.from('users').insert({
        username: 'viewer',
        password_hash: bcrypt.hashSync('viewer123', 10),
        full_name: 'Viewer (Lihat & Export)',
        role: 'viewer'
      });
    }
  } catch (_) {}

  try {
    const { data: baradaUser } = await supabase.from('users').select('id, role').eq('username', 'barada').maybeSingle();
    if (!baradaUser) {
      await supabase.from('users').insert({
        username: 'barada',
        password_hash: bcrypt.hashSync('barada!@#', 10),
        full_name: 'Barada Superadmin',
        role: 'superadmin'
      });
    } else if (baradaUser.role !== 'superadmin') {
      await supabase.from('users').update({ role: 'superadmin' }).eq('id', baradaUser.id);
    }
  } catch (_) {}
}

async function seedDefaultRolesIfAvailable() {
  try {
    const rows = Object.values(ROLE_DEFINITIONS).map((r) => ({
      code: r.code,
      name: r.name,
      description: r.description,
      default_permissions: r.permissions,
      is_system: true
    }));
    await supabase.from('roles').upsert(rows, { onConflict: 'code', ignoreDuplicates: true });
  } catch (_) {
    // Abaikan jika tabel roles belum dimigrasikan
  }
}

function formatSupabaseError(err) {
  if (!err) return 'Koneksi database gagal.';
  const raw = String(err.message || err || '');
  const details = String(err.details || '');
  const causeCode = (err.cause && err.cause.code) || '';
  const causeMsg = (err.cause && err.cause.message) || '';
  const joined = `${raw} ${details} ${causeCode} ${causeMsg}`.trim();
  if (joined.toLowerCase().includes('fetch failed')) {
    const tag = causeCode || (causeMsg ? causeMsg.slice(0, 60) : '');
    return `Gagal terhubung ke server Supabase${tag ? ` (${tag})` : ''}. Pastikan SUPABASE_URL di .env benar, koneksi internet aktif, dan project Supabase tidak Paused.`;
  }
  return raw || 'Terjadi kesalahan pada database Supabase.';
}

async function ensureSupabaseReady() {
  if (primaryCfg.isPlaceholder) {
    const err = new Error(
      'SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY di file .env masih berisi teks contoh (PROJECT_ID_ANDA). Ganti dengan kredensial Supabase asli Anda.'
    );
    err.statusCode = 500;
    throw err;
  }
  if (!primaryCfg.url || !primaryCfg.key) {
    const err = new Error(
      'Konfigurasi Supabase belum lengkap. Pastikan SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY sudah diisi di .env atau Environment Variables Vercel.'
    );
    err.statusCode = 500;
    throw err;
  }
  if (!primaryCfg.isValidUrl) {
    const err = new Error(
      'Format SUPABASE_URL tidak valid. Harus berupa Project URL Supabase (contoh: https://xxxx.supabase.co).'
    );
    err.statusCode = 500;
    throw err;
  }
  if (!primaryCfg.isValidServiceKey) {
    const err = new Error(
      `SUPABASE_SERVICE_ROLE_KEY berisi key dengan role "${primaryCfg.keyRole}" (Anon/Publishable). Ganti dengan Service Role / Secret Key Supabase.`
    );
    err.statusCode = 500;
    throw err;
  }

  if (!supabaseSeedPromise) {
    supabaseSeedPromise = (async () => {
      await seedDefaultUsersIfEmpty();
      const { error: itemErr } = await supabase.from('items').select('id').limit(1);
      if (itemErr) throw itemErr;

      await supabase
        .from('folder_settings')
        .upsert(
          [
            { company: 'GMDP', base_customers: 0 },
            { company: 'GENAP', base_customers: 0 }
          ],
          { onConflict: 'company', ignoreDuplicates: true }
        );
      await seedDefaultRolesIfAvailable();
    })().catch((err) => {
      supabaseSeedPromise = null;
      const formatted = formatSupabaseError(err);
      const wrapped = new Error(formatted);
      wrapped.statusCode = err?.statusCode || (formatted !== err?.message ? 502 : undefined);
      wrapped.cause = err?.cause || err;
      throw wrapped;
    });
  }

  return supabaseSeedPromise;
}

async function getRoleOverridesMap() {
  if (!supabase || !primaryCfg.configured) return {};
  try {
    const { data, error } = await supabase.from('roles').select('code, default_permissions');
    if (error || !Array.isArray(data)) return {};
    const map = {};
    data.forEach((r) => {
      if (r && r.code && Array.isArray(r.default_permissions)) {
        map[String(r.code).toLowerCase()] = r.default_permissions;
      }
    });
    return map;
  } catch (_) {
    return {};
  }
}

function getMapsStateId(workspaceId = 1) {
  const ws = Number(workspaceId || 1);
  return ws === 1 ? 'main' : `ws_${ws}`;
}

async function loadBnmState(workspaceId = 1) {
  if (!mapsSupabase) {
    return { configured: false, state: null, updatedAt: null };
  }
  const stateId = getMapsStateId(workspaceId);
  const { data, error } = await mapsSupabase
    .from('bnm_app_state')
    .select('payload, updated_at')
    .eq('id', stateId)
    .maybeSingle();

  if (error) {
    // Jika tabel belum dibuat, jangan menjatuhkan dashboard keseluruhan
    return { configured: true, tableReady: false, state: null, updatedAt: null, error: error.message };
  }

  return {
    configured: true,
    tableReady: true,
    state: data ? data.payload : null,
    updatedAt: data ? data.updated_at : null
  };
}

async function saveBnmState(workspaceId = 1, stateObj = {}) {
  if (!mapsSupabase) {
    return { ok: false, configured: false };
  }
  const stateId = getMapsStateId(workspaceId);
  const nowIso = new Date().toISOString();
  const { data, error } = await mapsSupabase
    .from('bnm_app_state')
    .upsert(
      {
        id: stateId,
        payload: stateObj || {},
        updated_at: nowIso
      },
      { onConflict: 'id' }
    )
    .select('updated_at')
    .single();

  if (error) {
    throw new Error(error.message || 'Gagal menyimpan state ISP Maps ke Supabase.');
  }

  return {
    ok: true,
    configured: true,
    updatedAt: data ? data.updated_at : nowIso
  };
}

module.exports = {
  primaryCfg,
  mapsCfg,
  isSupabaseConfigured: primaryCfg.configured,
  isMapsConfigured: mapsCfg.configured,
  supabase,
  mapsSupabase,
  ensureSupabaseReady,
  formatSupabaseError,
  getRoleOverridesMap,
  getMapsStateId,
  loadBnmState,
  saveBnmState
};
