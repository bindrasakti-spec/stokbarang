try {
  require('dotenv').config();
} catch (_) {
  // dotenv opsional jika environment variables sudah diset oleh host (Vercel)
}

function inspectSupabaseKeyRole(key) {
  if (!key) return 'missing';
  if (key.startsWith('sb_publishable_')) return 'publishable';
  if (key.startsWith('sb_secret_')) return 'service_role';
  const parts = String(key).split('.');
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
      return payload.role || 'unknown';
    } catch (_) {
      return 'unknown';
    }
  }
  return 'unknown';
}

function isPlaceholderValue(val) {
  const s = String(val || '').trim().toLowerCase();
  if (!s) return false;
  return (
    s.includes('project_id_anda') ||
    s.includes('your-project') ||
    s.includes('your_project') ||
    s.includes('isi_service_role') ||
    s.includes('service_role_key_anda') ||
    s.includes('your-service-role') ||
    s.includes('your_service_role') ||
    s.includes('ganti-dengan-') ||
    s === 'https://example.supabase.co'
  );
}

function validateSupabasePair(rawUrl, rawKey) {
  const url = String(rawUrl || '').trim().replace(/\/+$/, '');
  const key = String(rawKey || '').trim();
  const isPlaceholder = isPlaceholderValue(url) || isPlaceholderValue(key);
  const keyRole = inspectSupabaseKeyRole(key);
  const isValidUrl = /^https:\/\/.+\.supabase\.co$/i.test(url) && !isPlaceholderValue(url);
  const isValidServiceKey =
    Boolean(key) &&
    !isPlaceholderValue(key) &&
    keyRole !== 'anon' &&
    keyRole !== 'publishable';
  const configured = Boolean(url && isValidUrl && isValidServiceKey && !isPlaceholder);
  return { url, key, keyRole, isValidUrl, isValidServiceKey, isPlaceholder, configured };
}

function getPrimarySupabaseConfig() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';
  return validateSupabasePair(url, key);
}

function getMapsSupabaseConfig() {
  const mapsUrl = process.env.MAPS_SUPABASE_URL || '';
  const mapsKey = process.env.MAPS_SUPABASE_SERVICE_ROLE_KEY || '';
  if (mapsUrl.trim() && mapsKey.trim()) {
    return { ...validateSupabasePair(mapsUrl, mapsKey), isDedicated: true };
  }
  return { ...getPrimarySupabaseConfig(), isDedicated: false };
}

function getJwtSecret() {
  const envSecret = String(process.env.JWT_SECRET || '').trim();
  if (envSecret) return envSecret;
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
    // Tetap gunakan fallback deterministik hanya jika admin belum mengisi env, namun catat peringatan
    console.warn('[SECURITY] JWT_SECRET belum diisi di environment variables!');
  }
  return 'rahasia-office-management-2026-aman';
}

function getAllowedOrigins() {
  return String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

module.exports = {
  PORT: Number(process.env.PORT) || 3000,
  inspectSupabaseKeyRole,
  isPlaceholderValue,
  validateSupabasePair,
  getPrimarySupabaseConfig,
  getMapsSupabaseConfig,
  getJwtSecret,
  getAllowedOrigins
};
