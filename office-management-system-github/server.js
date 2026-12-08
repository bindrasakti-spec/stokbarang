'use strict';

try {
  const dns = require('dns');
  if (typeof dns.setDefaultResultOrder === 'function') {
    dns.setDefaultResultOrder('ipv4first');
  }
} catch (_) {
  // abaikan pada runtime yang tidak mendukung ipv4first
}

require('dotenv').config();

const express = require('express');
const cors = require('cors');
const path = require('path');

const { PORT, getAllowedOrigins } = require('./config/env');
const { primaryCfg, ensureSupabaseReady, isSupabaseConfigured, formatSupabaseError } = require('./services/supabase.service');

const authRoutes = require('./routes/auth.routes');
const saasRoutes = require('./routes/saas.routes');
const usersRoutes = require('./routes/users.routes');
const dashboardRoutes = require('./routes/dashboard.routes');
const inventoryRoutes = require('./routes/inventory.routes');
const mapsRoutes = require('./routes/maps.routes');
const popDevicesRoutes = require('./routes/pop-devices.routes');
const officeAssetsRoutes = require('./routes/office-assets.routes');
const oltManagementRoutes = require('./routes/olt-management.routes');
const backupRoutes = require('./routes/backup.routes');

const app = express();

// Security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

const allowedOrigins = getAllowedOrigins();
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (allowedOrigins === '*' || (Array.isArray(allowedOrigins) && allowedOrigins.includes(origin))) {
        return callback(null, true);
      }
      if (Array.isArray(allowedOrigins) && allowedOrigins.length === 0 && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: true,
  })
);

app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

// Static assets (no-cache untuk HTML/CSS/JS agar pembaruan UI langsung aktif tanpa browser cache usang)
app.use(
  express.static(path.join(__dirname, 'public'), {
    setHeaders: (res, filePath) => {
      if (/\.(html|css|js)$/i.test(filePath)) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      }
    },
  })
);

// API Routes
app.use('/api', authRoutes);
app.use('/api', saasRoutes);
app.use('/api', usersRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api', inventoryRoutes);
app.use('/api', mapsRoutes);
app.use('/api/pop-devices', popDevicesRoutes);
app.use('/api/office-assets', officeAssetsRoutes);
app.use('/api/olt-management', oltManagementRoutes);
app.use('/api/backup', backupRoutes);

// Cron endpoint alias sesuai vercel.json (/api/cron/backup)
app.get('/api/cron/backup', backupRoutes.handleCronBackup);

// Fallback clean URL routes untuk folder pelanggan
app.get('/genap', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'genap', 'index.html'));
});
app.get('/gmdp', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'gmdp', 'index.html'));
});

// API 404 handler
app.use('/api/*', (_req, res) => {
  res.status(404).json({ error: 'Endpoint API tidak ditemukan' });
});

// SPA fallback ke halaman utama
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Global Error Handler
app.use((err, _req, res, _next) => {
  const formatted = formatSupabaseError(err);
  const isFetchErr = formatted !== (err && err.message) && formatted.includes('Gagal terhubung ke server Supabase');
  const status = err.statusCode || err.status || (isFetchErr ? 502 : 500);
  res.status(status).json({
    error: formatted || 'Terjadi kesalahan internal server',
  });
});

if (require.main === module) {
  app.listen(PORT, async () => {
    console.log(`[OMS] Office Management System berjalan di http://localhost:${PORT}`);
    if (primaryCfg.isPlaceholder) {
      console.warn('[OMS] PERHATIAN: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY di .env masih teks contoh (PROJECT_ID_ANDA). Silakan isi kredensial Supabase asli Anda di file .env.');
    } else if (isSupabaseConfigured) {
      try {
        await ensureSupabaseReady();
        console.log('[OMS] Supabase terhubung & siap digunakan.');
      } catch (err) {
        console.warn('[OMS] Peringatan inisialisasi Supabase:', formatSupabaseError(err));
      }
    } else {
      console.warn('[OMS] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi.');
    }
    // Scheduler otomatis pengecekan backup email setiap 60 detik (saat berjalan sebagai server Node)
    if (isSupabaseConfigured && typeof backupRoutes.executeAllWorkspacesScheduledBackup === 'function') {
      const schedTimer = setInterval(() => {
        backupRoutes.executeAllWorkspacesScheduledBackup().catch(() => {});
      }, 60 * 1000);
      if (typeof schedTimer.unref === 'function') schedTimer.unref();
    }
  });
}

module.exports = app;
