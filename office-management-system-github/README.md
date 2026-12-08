# Office Management System (Inventory + ISP Maps Terintegrasi)

Aplikasi terpusat (**ONE APPLICATION – MULTIPLE MODULES – CENTRALIZED ACCESS**) yang menggabungkan **Inventory Management System** (StokPintar + SaaS + Folder GMDP/GENAP) dan **ISP Maps** (Barada Network Maps + Monitor OLT + Inventory Perangkat POP) menggunakan desain UI/UX Inventory sebagai standar utama.

---

## Arsitektur Modul

- **Master Shell & Keamanan Terpusat:**
  - Single Login (`JWT` + `bcryptjs`), manajemen sesi, RBAC berbasis role (`superadmin`, `admin_inventory`, `admin_network`, `teknisi`, `staff_gudang`, `admin`, `spesial`, `viewer`) dan override izin + scope wilayah per pengguna.
  - Seluruh API ISP Maps (`/api/state`, `/api/pop-devices`, `/api/olt/*`, `/api/maps/import-backup`) sekarang terproteksi JWT + RBAC server-side.
- **Dashboard Utama:**
  - Ringkasan Inventory (jenis barang, total stok, mutasi hari ini, stok minimum/habis, total pelanggan GMDP/GENAP), ringkasan ISP Maps & Inventory POP, Quick Access sesuai izin, dan log aktivitas lintas modul.
- **Modul Inventory Management:**
  - Barang masuk, dismantle, barang keluar (`Dijual` dengan kalkulasi penjualan), data master barang, resume bulanan, folder pelanggan GMDP/GENAP terpisah, antrean persetujuan hapus, notifikasi WhatsApp (Fonnte/Webhook + QR), export CSV, import-merge JSON, backup email terjadwal, serta manajemen langganan SaaS.
- **Modul ISP Maps & Inventory POP:**
  - Peta interaktif Leaflet (`OSM` & `Esri Satellite`), pencarian global + Nominatim + `Ctrl+K`, **seluruh filter eksisting** (Area Scope dropdown + RBAC area filtering, Layer & Hide checkboxes + popup daftar aset, toggle kabel Backbone/Distribusi/DropCore, filter tabel per kategori + filter sub-tipe kabel, filter PON/Redaman/Status OLT), drag marker sinkron kabel otomatis, Draw Kabel/Polygon Area, Measure, Import Excel GMaps/KMZ/Backup JSON, Export Excel/KMZ, Custom Marker Icons, Rename ONU via Telnet, Salin Redaman PON sebagai gambar PNG, serta Inventory Perangkat POP 5 sub-tab & 6 tab modal.

---

## Panduan Instalasi & Migrasi Database

### 1. Migrasi Database (Supabase)

1. Buka SQL Editor pada proyek Supabase Anda.
2. Jalankan isi skrip non-destruktif dari file [`migrations/001_unified_office_schema.sql`](./migrations/001_unified_office_schema.sql).
   - Aman dijalankan ulang (`IF NOT EXISTS` / `ON CONFLICT DO NOTHING`) tanpa menghapus data atau tabel Inventory & Maps lama.
   - Secara otomatis mengaktifkan RLS dan mencabut kebijakan akses publik `anon` pada tabel sensitif seperti `bnm_app_state`.

### 2. Pengaturan Environment

Salin `.env.example` menjadi `.env` dan isi variabel berikut:

- `SUPABASE_URL` & `SUPABASE_SERVICE_ROLE_KEY` (Wajib)
- *(Opsional selama transisi 2 database)* `MAPS_SUPABASE_URL` & `MAPS_SUPABASE_SERVICE_ROLE_KEY` — jika belum digabung ke satu database, backend dapat membaca/menulis data ISP Maps & POP ke database kedua sementara waktu sebelum import JSON dilakukan.
- `JWT_SECRET` (Ganti dengan string acak panjang untuk produksi)
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` / `RESEND_API_KEY`, `CRON_SECRET` (untuk backup email otomatis)

### 3. Menggabungkan Data dari Proyek Terpisah via Import JSON

1. Jalankan sistem lalu login sebagai `Super Admin` (`superadmin` / `super123` pada seed awal; **segera ganti password di produksi**).
2. Buka menu **Settings -> Pengaturan & Backup**:
   - Gunakan **Import & Gabungkan Backup Inventory (Merge)** (`/api/database/import-merge`) untuk menggabungkan file backup JSON dari sistem Inventory.
   - Gunakan **Import Backup ISP Maps + POP (.json)** (`/api/maps/import-backup`) untuk menggabungkan file backup `bnm_backup_*.json` atau unified backup dalam mode **Merge (Aman)** maupun **Replace**.

### 4. Menjalankan Secara Lokal / Uji Otomatis

Pastikan **Node.js >= 18** terpasang di sistem Anda:

```bash
cd office-management-system
npm install
npm test
npm start
```

Buka `http://localhost:3000`. Di Windows, Anda juga dapat menjalankan `JALANKAN_OFFICE_SYSTEM.bat`.
