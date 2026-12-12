/**
 * OMS Core Settings & Centralized User/Role Permission Controller.
 */
(function (global) {
  'use strict';

  const OMS = (global.OMS = global.OMS || {});

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  const PERMISSION_LABELS = {
    'dashboard.view': 'Lihat Dashboard Overview',
    'inventory.view': 'Lihat Inventory (Masuk/Keluar, Resume, Stok)',
    'inventory.create': 'Input Mutasi / Barang Baru',
    'inventory.edit': 'Edit Data Barang & Stok',
    'inventory.delete': 'Hapus Data Barang / Mutasi',
    'inventory.export': 'Export Laporan Inventory',
    'inventory.reasons': 'Kelola Alasan / Kategori Mutasi',
    'customers_folder.view': 'Lihat Trafik Pelanggan (GMDP / GeNAP)',
    'customers_folder.edit': 'Tambah / Edit / Rename Folder Pelanggan',
    'customers_folder.delete': 'Hapus Data Pelanggan Folder',
    'customers_folder.export': 'Export Data Pelanggan Folder',
    'office_assets.view': 'Lihat Peralatan Kantor, Peminjaman & Riwayat',
    'office_assets.create': 'Tambah Peralatan Kantor & Kategori',
    'office_assets.edit': 'Edit Data Peralatan Kantor',
    'office_assets.delete': 'Hapus Peralatan Kantor',
    'office_assets.loan': 'Catat Peminjaman Barang Kantor',
    'office_assets.return': 'Konfirmasi Pengembalian Barang Kantor',
    'office_assets.view_all_loans': 'Lihat Semua Peminjaman Karyawan',
    'office_assets.export': 'Lihat & Export Laporan Peralatan Kantor',
    'maps.view': 'Lihat ISP Maps (Peta, Aset, Scope Wilayah)',
    'maps.customer.edit': 'Tambah / Edit Titik Pelanggan Maps',
    'maps.odp_odc.edit': 'Tambah / Edit ODP, ODC & Splitter',
    'maps.dropcore.edit': 'Tambah / Edit Jalur DropCore',
    'maps.backbone.edit': 'Tambah / Edit Jalur Backbone & Distribusi',
    'maps.area.manage': 'Kelola Scope Wilayah / Area',
    'maps.delete': 'Hapus Aset / Jalur Kabel Maps',
    'maps.import': 'Import Excel / KMZ / Backup Maps',
    'maps.export': 'Export Data Maps (Excel / KMZ)',
    'maps.icons': 'Kelola Ikon Marker Kustom Maps',
    'olt.view': 'Buka Cek Pelanggan (Monitor OLT/PON & Salin Redaman)',
    'olt.sync': 'Sinkronkan Data OLT & Sync per PON',
    'olt.manage': 'Kelola Perangkat OLT, Rename ONU & Deskripsi PON',
    'pop.view': 'Lihat Inventory Perangkat POP',
    'pop.create': 'Tambah Perangkat POP',
    'pop.edit': 'Edit Perangkat POP',
    'pop.delete': 'Hapus Perangkat POP',
    'pop.restore': 'Restore Perangkat POP Terhapus',
    'pop.maintenance': 'Input Log Maintenance POP',
    'pop.export': 'Export Inventory POP',
    'olt_cli.view': 'Buka Menu OLT Management (Dashboard, SNMP, Brand, Model, Library)',
    'olt_cli.terminal': 'Akses Terminal CLI & Pipeline Sync OLT',
    'olt_cli.execute': 'Jalankan Perintah CLI Terminal OLT',
    'olt_cli.config': 'Konfigurasi & Pengaturan Koneksi OLT',
    'olt_cli.manage_brands': 'Kelola Brand OLT',
    'olt_cli.manage_devices': 'Kelola Perangkat CLI OLT',
    'olt_cli.manage_commands': 'Kelola CLI Command Library',
    'olt_cli.logs': 'Lihat Command Execution Logs OLT',
    'users.manage': 'Kelola Akun Pengguna',
    'roles.manage': 'Kelola Matriks Role & Permission',
    'logs.view': 'Lihat Activity Log',
    'approvals.review': 'Setujui / Tolak Permintaan Hapus Data',
    'backup.manage': 'Backup & Restore Database Terpadu',
    'settings.manage': 'Pengaturan Sistem & Langganan',
  };

  function formatPermissionGroups(allPermissions) {
    const groups = [
      { key: 'dashboard', title: 'Dashboard', match: (p) => p.startsWith('dashboard.') },
      { key: 'inventory', title: 'Inventory & Trafik Pelanggan', match: (p) => p.startsWith('inventory.') || p.startsWith('customers_folder.') },
      { key: 'office_assets', title: 'Peralatan Kantor', match: (p) => p.startsWith('office_assets.') },
      { key: 'maps', title: 'ISP Maps & GIS', match: (p) => p.startsWith('maps.') },
      { key: 'olt_pop', title: 'Cek Pelanggan (OLT) & POP', match: (p) => p.startsWith('olt.') || p.startsWith('pop.') },
      { key: 'olt_cli', title: 'OLT Management & CLI', match: (p) => p.startsWith('olt_cli.') },
      { key: 'system', title: 'Management & Sistem', match: (p) => ['users.', 'roles.', 'logs.', 'approvals.', 'backup.', 'settings.'].some((x) => p.startsWith(x)) },
    ];
    const matched = new Set();
    const result = groups.map((g) => {
      const perms = (allPermissions || []).filter((p) => {
        const ok = g.match(p);
        if (ok) matched.add(p);
        return ok;
      });
      return { ...g, perms };
    });
    const extraPerms = (allPermissions || []).filter((p) => !matched.has(p));
    if (extraPerms.length > 0) {
      result.push({ key: 'other', title: 'Fitur Lainnya', perms: extraPerms });
    }
    return result;
  }

  // ==================== SETTINGS (PROFIL + IMPORT BACKUP MAPS) ====================
  function initSettings() {
    const pwdForm = document.getElementById('change-own-password-form');
    if (pwdForm) {
      pwdForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const cur = document.getElementById('own-cur-pass')?.value || '';
        const next = document.getElementById('own-new-pass')?.value || '';
        try {
          const res = await OMS.api.apiFetch('/api/auth/change-password', {
            method: 'POST',
            body: JSON.stringify({ currentPassword: cur, newPassword: next }),
          });
          if (typeof global.showToast === 'function') global.showToast(res.message || 'Password diperbarui');
          pwdForm.reset();
        } catch (err) {
          if (typeof global.showToast === 'function') global.showToast(err.message, 'error');
        }
      });
    }

    document.getElementById('btn-export-unified-json')?.addEventListener('click', async () => {
      const btn = document.getElementById('btn-export-unified-json');
      if (btn) btn.disabled = true;
      try {
        const data = await OMS.api.apiFetch('/api/backup/full-export');
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `oms_backup_terpadu_${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(a.href);
        if (typeof global.showToast === 'function') global.showToast('Backup JSON terpadu (Inventory + Maps) berhasil diunduh!');
      } catch (err) {
        if (typeof global.showToast === 'function') global.showToast(err.message, 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    // Unified Auto-Detect Import (Inventory lama/baru, ISP Maps, atau keduanya)
    let pendingUnifiedBackup = null;

    function detectBackupPayloads(raw) {
      if (Array.isArray(raw)) {
        return {
          hasInventory: raw.length > 0,
          inventoryPayload: { items: raw, transactions: [], folder_gmdp: null, folder_genap: null },
          hasMaps: false,
          mapsPayload: null,
        };
      }
      if (!raw || typeof raw !== 'object') {
        throw new Error('Format file JSON tidak valid.');
      }

      const root = raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data)
        && (
          raw.data.inventory_db || raw.data.inventory || raw.data.items || raw.data.maps
          || raw.data.assets || raw.data.pops || raw.data.odps || raw.data.customers || raw.data.olts || raw.data.areas
        )
        ? raw.data
        : raw;

      // 1. Deteksi Inventory (StokPintar / OMS)
      const invCandidate = [
        root.inventory_db,
        root.inventory,
        root.stokpintar_inventory_db_v1,
        root.db,
        root,
      ].find((obj) => obj && typeof obj === 'object' && (Array.isArray(obj.items) || Array.isArray(obj.transactions)));

      const items = Array.isArray(invCandidate?.items) ? invCandidate.items : [];
      const transactions = Array.isArray(invCandidate?.transactions) ? invCandidate.transactions : [];
      const folder_gmdp = root.folder_gmdp || raw.folder_gmdp || null;
      const folder_genap = root.folder_genap || raw.folder_genap || null;
      const logCount = (folder_gmdp?.customer_logs?.length || 0) + (folder_genap?.customer_logs?.length || 0);
      const hasInventory = items.length > 0 || transactions.length > 0 || logCount > 0
        || Number(folder_gmdp?.base_customers || 0) > 0 || Number(folder_genap?.base_customers || 0) > 0;

      // 2. Deteksi ISP Maps (BNM / Unified OMS termasuk maps.state & BNM assets.{pops,odcs,odps,customers,cables,jointboxes})
      const MAPS_KEYS = ['pops', 'odcs', 'odps', 'cables', 'olts', 'areas', 'poles', 'jointboxes'];
      const normalizeMapsShape = (obj) => {
        if (!obj || typeof obj !== 'object') return null;
        const out = { ...obj };
        if (out.assets && typeof out.assets === 'object') {
          MAPS_KEYS.forEach((k) => {
            if (!Array.isArray(out[k]) && Array.isArray(out.assets[k])) out[k] = out.assets[k];
          });
          if (!Array.isArray(out.customers) && Array.isArray(out.assets.customers)) out.customers = out.assets.customers;
          if (!Array.isArray(out.poles) && Array.isArray(out.assets.jointboxes)) out.poles = out.assets.jointboxes;
        }
        if (!Array.isArray(out.poles) && Array.isArray(out.jointboxes)) out.poles = out.jointboxes;
        if (!out.customMarkerIcons && out.markerIcons && typeof out.markerIcons === 'object') out.customMarkerIcons = out.markerIcons;
        return out;
      };

      let mapsCandidate = null;
      if (root.maps?.state && typeof root.maps.state === 'object') mapsCandidate = root.maps.state;
      else if (raw.maps?.state && typeof raw.maps.state === 'object') mapsCandidate = raw.maps.state;
      else if (root.maps && typeof root.maps === 'object') mapsCandidate = root.maps;
      else if (raw.maps && typeof raw.maps === 'object') mapsCandidate = raw.maps;
      else if (root.state && typeof root.state === 'object') mapsCandidate = root.state;
      else if (root.payload && typeof root.payload === 'object') mapsCandidate = root.payload;
      else if (root.assets && typeof root.assets === 'object') mapsCandidate = root;
      else if (MAPS_KEYS.some((k) => Array.isArray(root[k]))) mapsCandidate = root;
      else if (Array.isArray(root.customers) && root.customers.some((c) => c && (c.lat != null || c.lng != null))) mapsCandidate = root;

      const mapsPayload = normalizeMapsShape(mapsCandidate);
      const hasMaps = Boolean(
        mapsPayload && [...MAPS_KEYS, 'customers'].some((k) => Array.isArray(mapsPayload[k]))
      );

      return {
        hasInventory,
        inventoryPayload: hasInventory ? { items, transactions, folder_gmdp, folder_genap } : null,
        hasMaps,
        mapsPayload: hasMaps ? mapsPayload : null,
      };
    }

    function setUnifiedImportUi(msg, ready, isError = false) {
      const infoEl = document.getElementById('unified-backup-info');
      const btnEl = document.getElementById('btn-import-unified-backup');
      if (infoEl) {
        infoEl.textContent = msg;
        infoEl.style.color = isError ? '#dc2626' : (ready ? '#0369a1' : '');
      }
      if (btnEl) btnEl.disabled = !ready;
    }

    document.getElementById('unified-backup-file')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      pendingUnifiedBackup = null;
      if (!file) {
        setUnifiedImportUi('Pilih file backup .json apa saja (Inventory sistem lama/baru, ISP Maps, atau Backup Terpadu) — sistem akan mendeteksi dan menyinkronkan otomatis.', false);
        return;
      }
      try {
        const cleanText = (await file.text()).replace(/^\uFEFF/, '').trim();
        const raw = JSON.parse(cleanText);
        const detected = detectBackupPayloads(raw);
        if (!detected.hasInventory && !detected.hasMaps) {
          throw new Error('File JSON tidak memuat data Inventory maupun ISP Maps yang dikenali.');
        }

        const parts = [];
        if (detected.hasInventory) {
          const p = detected.inventoryPayload;
          const logsTotal = (p.folder_gmdp?.customer_logs?.length || 0) + (p.folder_genap?.customer_logs?.length || 0);
          parts.push(`Inventory (${p.items.length} barang, ${p.transactions.length} transaksi, ${logsTotal} log pelanggan)`);
        }
        if (detected.hasMaps) {
          const m = detected.mapsPayload;
          parts.push(`ISP Maps (${(m.odps || []).length} ODP, ${(m.customers || []).length} pelanggan, ${(m.pops || []).length} POP)`);
        }

        pendingUnifiedBackup = { fileName: file.name, detected };
        setUnifiedImportUi(`Terdeteksi (${file.name}): ${parts.join(' + ')}. Klik "Import & Sinkronkan Backup".`, true);
      } catch (err) {
        pendingUnifiedBackup = null;
        setUnifiedImportUi(`File tidak valid: ${err.message}`, false, true);
        if (typeof global.showToast === 'function') global.showToast(err.message, 'error');
      }
    });

    document.getElementById('btn-import-unified-backup')?.addEventListener('click', async () => {
      const fileInput = document.getElementById('unified-backup-file');
      const btnEl = document.getElementById('btn-import-unified-backup');
      const mode = document.getElementById('unified-backup-mode')?.value || 'merge';
      if (!pendingUnifiedBackup) {
        if (typeof global.showToast === 'function') global.showToast('Pilih file backup .json terlebih dahulu.', 'error');
        return;
      }

      const { fileName, detected } = pendingUnifiedBackup;
      if (!confirm(`Import & sinkronkan data dari "${fileName}" secara otomatis?`)) return;

      if (btnEl) {
        btnEl.disabled = true;
        btnEl.textContent = 'Menyinkronkan...';
      }
      try {
        const summaryParts = [];
        if (detected.hasInventory) {
          const invRes = await OMS.api.apiFetch('/api/database/import-merge', {
            method: 'POST',
            body: JSON.stringify(detected.inventoryPayload),
          });
          summaryParts.push(`Inventory: +${invRes.added_items || 0} barang, +${invRes.added_transactions || 0} transaksi, +${invRes.added_customer_logs || 0} log`);
          if (global.InventoryModule?.onNavigate) await global.InventoryModule.onNavigate('daily');
        }
        if (detected.hasMaps) {
          const mapRes = await OMS.api.apiFetch('/api/maps/import-backup', {
            method: 'POST',
            body: JSON.stringify({ mode, backup: detected.mapsPayload }),
          });
          summaryParts.push(`Maps (${mode}): ${mapRes.stats?.customers?.total || mapRes.stats?.customers?.replacedCount || 0} pelanggan, ${mapRes.stats?.odps?.total || mapRes.stats?.odps?.replacedCount || 0} ODP`);
          if (global.BNMModule?.reloadFromServer) await global.BNMModule.reloadFromServer(true);
        }

        const doneMsg = `Sinkronisasi selesai! ${summaryParts.join(' | ')}`;
        if (typeof global.showToast === 'function') global.showToast(doneMsg);
        pendingUnifiedBackup = null;
        if (fileInput) fileInput.value = '';
        setUnifiedImportUi(doneMsg, false);
      } catch (err) {
        setUnifiedImportUi(`Gagal sinkronisasi: ${err.message}`, true, true);
        if (typeof global.showToast === 'function') global.showToast(err.message, 'error');
      } finally {
        if (btnEl) {
          btnEl.textContent = 'Import & Sinkronkan Backup';
          btnEl.disabled = !pendingUnifiedBackup;
        }
      }
    });
  }

  function refreshSettings() {
    const u = OMS.auth.getUser();
    if (!u) return;
    const nameEl = document.getElementById('profile-fullname-display');
    const roleEl = document.getElementById('profile-role-display');
    if (nameEl) nameEl.textContent = `${u.full_name || u.username} (@${u.username})`;
    if (roleEl) {
      const areasLabel = Array.isArray(u.areas) && !u.areas.includes('ALL') ? u.areas.join(', ') : 'Semua Wilayah';
      roleEl.textContent = `${OMS.auth.getRoleLabel(u.role)} • Area: ${areasLabel}`;
    }
  }

  // ==================== USER & ROLE MATRIX MANAGER ====================
  const userState = {
    roles: [],
    allPermissions: [],
    users: [],
    areas: [],
    pendingDeleteRequests: [],
  };

  function setUserAreasOpen(isOpen) {
    const panel = document.getElementById('user-areas-panel');
    const toggleBtn = document.getElementById('btn-toggle-user-areas');
    if (panel) panel.classList.toggle('hidden', !isOpen);
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
  }

  function syncUserAreasFromCheckboxes() {
    const allCb = document.getElementById('new-user-areas-all');
    const hiddenEl = document.getElementById('new-user-areas');
    const textEl = document.getElementById('user-areas-summary-text');
    const badgeEl = document.getElementById('user-areas-summary-badge');
    const checkedAreas = Array.from(document.querySelectorAll('.user-area-cb:checked')).map((cb) => cb.value);
    const isAll = Boolean(allCb?.checked);

    if (isAll) {
      if (hiddenEl) hiddenEl.value = 'ALL';
      if (textEl) textEl.textContent = 'Semua Wilayah (ALL)';
      if (badgeEl) {
        badgeEl.textContent = 'ALL';
        badgeEl.className = 'badge badge-info';
      }
      return;
    }

    if (checkedAreas.length === 0) {
      if (hiddenEl) hiddenEl.value = 'ALL';
      if (textEl) textEl.textContent = 'Belum dipilih (Default: Semua Wilayah)';
      if (badgeEl) {
        badgeEl.textContent = 'ALL';
        badgeEl.className = 'badge badge-info';
      }
      return;
    }

    if (hiddenEl) hiddenEl.value = checkedAreas.join(', ');
    if (textEl) {
      textEl.textContent = checkedAreas.length <= 2
        ? checkedAreas.join(', ')
        : `${checkedAreas.slice(0, 2).join(', ')} +${checkedAreas.length - 2} lainnya`;
    }
    if (badgeEl) {
      badgeEl.textContent = `${checkedAreas.length} Wilayah`;
      badgeEl.className = 'badge badge-warning';
    }
  }

  function renderUserAreasCheckboxes(selectedAreas = ['ALL']) {
    const box = document.getElementById('user-areas-checkboxes');
    const allCb = document.getElementById('new-user-areas-all');
    if (!box) return;

    const cleanSelected = (Array.isArray(selectedAreas) ? selectedAreas : ['ALL'])
      .map((s) => String(s || '').trim())
      .filter(Boolean);
    const isAll = cleanSelected.length === 0 || cleanSelected.some((a) => a.toUpperCase() === 'ALL');
    if (allCb) allCb.checked = isAll;

    const areaMap = new Map();
    (userState.areas || []).forEach((a) => {
      if (a && a.name) areaMap.set(String(a.name).toLowerCase(), a);
    });
    cleanSelected.forEach((name) => {
      if (name.toUpperCase() !== 'ALL' && !areaMap.has(name.toLowerCase())) {
        areaMap.set(name.toLowerCase(), { name, code: '', color: '#64748b' });
      }
    });

    const list = Array.from(areaMap.values());
    const selLower = new Set(cleanSelected.map((s) => s.toLowerCase()));

    if (list.length === 0) {
      box.innerHTML = '<div class="text-muted text-sm" style="grid-column:1/-1;">Belum ada Scope Wilayah ditambahkan di menu ISP Maps &rarr; Scope Wilayah.</div>';
    } else {
      box.innerHTML = list
        .map((a) => {
          const checked = isAll || selLower.has(String(a.name).toLowerCase());
          const color = a.color || '#2563eb';
          return `
            <label class="perm-check-item" style="background:#f8fafc; padding:5px 8px; border-radius:6px; border:1px solid #e2e8f0;">
              <input type="checkbox" class="user-area-cb" value="${esc(a.name)}" ${checked ? 'checked' : ''} />
              <span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${esc(color)};flex-shrink:0;"></span>
              <span>${esc(a.name)}</span>
            </label>`;
        })
        .join('');
    }
    syncUserAreasFromCheckboxes();
  }

  function renderPermMatrixCheckboxes(containerId, checkboxClass, selectedPerms = []) {
    const el = document.getElementById(containerId);
    if (!el) return;
    const selSet = new Set(selectedPerms || []);
    const groups = formatPermissionGroups(userState.allPermissions);
    el.innerHTML = groups
      .map(
        (g) => `
        <div class="perm-group-card">
          <div class="perm-group-title">${esc(g.title)}</div>
          ${g.perms
            .map(
              (p) => `
            <label class="perm-check-item" title="${esc(p)}">
              <input type="checkbox" class="${checkboxClass}" value="${esc(p)}" ${selSet.has(p) ? 'checked' : ''} />
              <span>${esc(PERMISSION_LABELS[p] || p)} <small class="text-muted">(${esc(p)})</small></span>
            </label>`
            )
            .join('')}
        </div>`
      )
      .join('');
  }

  function renderUsersTable() {
    const tbody = document.getElementById('users-tbody');
    if (!tbody) return;
    const currentU = OMS.auth.getUser();
    if (!userState.users.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="text-center text-muted">Belum ada data pengguna.</td></tr>';
      return;
    }
    tbody.innerHTML = userState.users
      .map((u) => {
        const isSelf = currentU && Number(u.id) === Number(currentU.id);
        const areaTxt = Array.isArray(u.areas) ? u.areas.join(', ') : 'ALL';
        const statusBadge = u.is_active !== false
          ? '<span class="badge badge-in">Aktif</span>'
          : '<span class="badge badge-out">Nonaktif</span>';
        const permNote = Array.isArray(u.permissions) && u.permissions.includes('__NONE__')
          ? '<div class="text-sm text-muted">Custom (0 izin)</div>'
          : (Array.isArray(u.permissions) && u.permissions.length > 0
            ? `<div class="text-sm text-muted">Custom (${u.permissions.length} izin)</div>`
            : '');
        const isTargetSuper = String(u.role || '').toLowerCase() === 'superadmin';
        const canManageTarget = !isTargetSuper || OMS.auth.isSuperadmin();
        return `
          <tr>
            <td><strong>${esc(u.username)}</strong></td>
            <td>${esc(u.full_name || u.username)}${u.custom_role_name ? `<div class="text-sm text-muted">${esc(u.custom_role_name)}</div>` : ''}</td>
            <td><span class="badge badge-info">${esc(OMS.auth.getRoleLabel(u.role))}</span>${permNote}</td>
            <td class="text-sm">${esc(areaTxt)}</td>
            <td>${statusBadge}</td>
            <td>
              <div class="btn-group">
                ${canManageTarget ? `
                  <button type="button" class="btn-icon-edit" onclick="OMS.users.editUser(${u.id})">Edit</button>
                  <button type="button" class="btn-icon-edit" onclick="OMS.users.resetPassword(${u.id}, '${esc(u.username)}')">Reset PW</button>
                  ${isSelf ? '' : `<button type="button" class="btn-icon-danger" onclick="OMS.users.deleteUser(${u.id}, '${esc(u.username)}')">Hapus</button>`}
                ` : '<span class="text-sm text-muted">Dilindungi</span>'}
              </div>
            </td>
          </tr>`;
      })
      .join('');
  }

  function renderNewRoleSelectOptions() {
    const sel = document.getElementById('new-role');
    if (!sel || !Array.isArray(userState.roles) || userState.roles.length === 0) return;
    const isSuper = OMS.auth.isSuperadmin();
    const visibleRoles = isSuper
      ? userState.roles
      : userState.roles.filter((r) => r.code !== 'superadmin');
    const prev = sel.value || 'teknisi';
    sel.innerHTML = visibleRoles
      .map((r) => `<option value="${esc(r.code)}">${esc(r.name)}</option>`)
      .join('');
    if (visibleRoles.some((r) => r.code === prev)) sel.value = prev;
    else if (visibleRoles.some((r) => r.code === 'teknisi')) sel.value = 'teknisi';
    else if (visibleRoles[0]) sel.value = visibleRoles[0].code;
  }

  function renderRoleMatrixEditor() {
    const sel = document.getElementById('role-matrix-select');
    if (!sel || userState.roles.length === 0) return;
    const prev = sel.value || 'teknisi';
    sel.innerHTML = userState.roles
      .map((r) => `<option value="${esc(r.code)}">${esc(r.name)} (${esc(r.code)})</option>`)
      .join('');
    if (userState.roles.some((r) => r.code === prev)) sel.value = prev;

    const activeRole = userState.roles.find((r) => r.code === sel.value) || userState.roles[0];
    const descEl = document.getElementById('role-matrix-desc');
    if (descEl) descEl.textContent = activeRole.description || '';
    renderPermMatrixCheckboxes('role-matrix-grid', 'role-matrix-cb', activeRole.default_permissions || []);

    const isSuper = activeRole.code === 'superadmin';
    document.querySelectorAll('.role-matrix-cb').forEach((cb) => {
      cb.disabled = isSuper;
    });
    const saveBtn = document.getElementById('btn-save-role-matrix');
    if (saveBtn) saveBtn.disabled = isSuper;
  }

  function setUserPermOverrideOpen(isOpen) {
    const panel = document.getElementById('user-perm-override-panel');
    const toggleBtn = document.getElementById('btn-toggle-user-perm-override');
    if (panel) panel.classList.toggle('hidden', !isOpen);
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
  }

  function updateUserPermOverrideBadge() {
    const badge = document.getElementById('user-perm-override-badge');
    if (!badge) return;
    const roleCode = document.getElementById('new-role')?.value || 'teknisi';
    const roleDef = userState.roles.find((r) => r.code === roleCode);
    const defSet = new Set(roleDef?.default_permissions || []);
    const selectedPerms = Array.from(document.querySelectorAll('.user-perm-cb:checked')).map((cb) => cb.value);
    const isSame = selectedPerms.length === defSet.size && selectedPerms.every((p) => defSet.has(p));
    userState.permOverrideDirty = !isSame;
    if (isSame) {
      badge.textContent = 'Mengikuti Template Role';
      badge.className = 'badge badge-info';
    } else {
      badge.textContent = `Override Kustom (${selectedPerms.length} izin)`;
      badge.className = 'badge badge-warning';
    }
  }

  function resetUserForm() {
    document.getElementById('user-form')?.reset();
    const editId = document.getElementById('edit-user-id');
    if (editId) editId.value = '';
    const un = document.getElementById('new-username');
    if (un) un.disabled = false;
    const areas = document.getElementById('new-user-areas');
    if (areas) areas.value = 'ALL';
    renderUserAreasCheckboxes(['ALL']);
    setUserAreasOpen(false);
    document.getElementById('btn-reset-user-form')?.classList.add('hidden');
    userState.permOverrideDirty = false;
    const roleSel = document.getElementById('new-role');
    const defRole = userState.roles.find((r) => r.code === (roleSel?.value || 'teknisi'));
    renderPermMatrixCheckboxes('user-perm-matrix-box', 'user-perm-cb', defRole?.default_permissions || []);
    updateUserPermOverrideBadge();
    setUserPermOverrideOpen(false);
  }

  async function refreshUsers() {
    if (!OMS.auth.hasPermission('users.manage')) return;
    try {
      const [rolesRes, usersRes] = await Promise.all([
        OMS.api.apiFetch('/api/roles'),
        OMS.api.apiFetch('/api/users'),
      ]);
      userState.roles = rolesRes.roles || [];
      userState.allPermissions = rolesRes.allPermissions || [];
      userState.users = usersRes.users || [];

      let loadedAreas = global.BNMModule?.getAreas?.() || [];
      if (!loadedAreas.length) {
        try {
          const mapRes = await OMS.api.apiFetch('/api/state');
          const st = mapRes?.state || mapRes?.data || {};
          if (Array.isArray(st.areas)) loadedAreas = st.areas;
        } catch {
          // ignore if user lacks maps.view
        }
      }
      userState.areas = loadedAreas;

      renderUsersTable();
      renderNewRoleSelectOptions();
      renderRoleMatrixEditor();
      if (!document.getElementById('edit-user-id')?.value) {
        const curRole = document.getElementById('new-role')?.value || 'teknisi';
        const rDef = userState.roles.find((r) => r.code === curRole);
        renderPermMatrixCheckboxes('user-perm-matrix-box', 'user-perm-cb', rDef?.default_permissions || []);
        updateUserPermOverrideBadge();
        const curAreas = (document.getElementById('new-user-areas')?.value || 'ALL')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        renderUserAreasCheckboxes(curAreas.length ? curAreas : ['ALL']);
      }
    } catch (err) {
      if (typeof global.showToast === 'function') global.showToast(err.message, 'error');
    }
  }

  async function refreshDeleteRequests() {
    if (!OMS.auth.hasPermission('logs.view') && !OMS.auth.hasPermission('approvals.review')) return;
    try {
      const data = await OMS.api.apiFetch('/api/delete-requests');
      const list = data.requests || [];
      userState.pendingDeleteRequests = list.filter((r) => String(r.status || '').toUpperCase() === 'PENDING');
      const pending = Number(data.pending_count ?? userState.pendingDeleteRequests.length);
      const badge = document.getElementById('pending-del-count-badge');
      const sideBadge = document.getElementById('sidebar-pending-del-badge');
      if (badge) badge.textContent = String(pending);
      if (sideBadge) {
        sideBadge.textContent = String(pending);
        sideBadge.classList.toggle('hidden', pending === 0);
      }
      if (global.InventoryModule?.refreshNotificationBadge) {
        global.InventoryModule.refreshNotificationBadge();
      }

      const tbody = document.getElementById('delete-requests-tbody');
      if (!tbody) return;
      if (list.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" class="text-center text-muted">Tidak ada permintaan hapus data.</td></tr>';
        return;
      }
      const canApprove = OMS.auth.hasPermission('approvals.review');
      tbody.innerHTML = list
        .map((r) => {
          const stCls = r.status === 'APPROVED' ? 'badge-in' : r.status === 'PENDING' ? 'badge-warning' : 'badge-out';
          const actions =
            r.status === 'PENDING' && canApprove
              ? `<button type="button" class="btn-icon-edit" onclick="OMS.users.approveDeleteReq(${r.id})">Setujui</button>
                 <button type="button" class="btn-icon-danger" onclick="OMS.users.rejectDeleteReq(${r.id})">Tolak</button>`
              : `<span class="text-sm text-muted">${esc(r.resolved_by || '-')}</span>`;
          return `
            <tr>
              <td class="text-sm">${esc(String(r.created_at || '').slice(0, 16).replace('T', ' '))}</td>
              <td><strong>${esc(r.full_name || r.username)}</strong></td>
              <td>${esc(r.role)}</td>
              <td><code>${esc(r.entity)}</code> — ${esc(r.label)}</td>
              <td><span class="badge ${stCls}">${esc(r.status)}</span></td>
              <td>${actions}</td>
            </tr>`;
        })
        .join('');
    } catch {
      // ignore non-fatal
    }
  }

  function initUsers() {
    document.getElementById('tab-users-accounts')?.addEventListener('click', () => {
      document.getElementById('tab-users-accounts')?.classList.add('active');
      document.getElementById('tab-users-roles')?.classList.remove('active');
      document.getElementById('users-accounts-pane')?.classList.remove('hidden');
      document.getElementById('users-roles-pane')?.classList.add('hidden');
    });

    document.getElementById('tab-users-roles')?.addEventListener('click', () => {
      document.getElementById('tab-users-roles')?.classList.add('active');
      document.getElementById('tab-users-accounts')?.classList.remove('active');
      document.getElementById('users-roles-pane')?.classList.remove('hidden');
      document.getElementById('users-accounts-pane')?.classList.add('hidden');
      renderRoleMatrixEditor();
    });

    document.getElementById('role-matrix-select')?.addEventListener('change', renderRoleMatrixEditor);

    document.getElementById('btn-save-role-matrix')?.addEventListener('click', async () => {
      const code = document.getElementById('role-matrix-select')?.value;
      if (!code) return;
      const checked = Array.from(document.querySelectorAll('.role-matrix-cb:checked')).map((cb) => cb.value);
      try {
        await OMS.api.apiFetch(`/api/roles/${encodeURIComponent(code)}`, {
          method: 'PUT',
          body: JSON.stringify({ default_permissions: checked }),
        });
        if (typeof global.showToast === 'function') global.showToast(`Default permission role ${code} disimpan!`);
        await refreshUsers();
        await OMS.auth.refreshSessionFromServer?.();
      } catch (err) {
        if (typeof global.showToast === 'function') global.showToast(err.message, 'error');
      }
    });

    document.getElementById('btn-toggle-user-areas')?.addEventListener('click', () => {
      const panel = document.getElementById('user-areas-panel');
      setUserAreasOpen(panel ? panel.classList.contains('hidden') : true);
    });

    document.getElementById('new-user-areas-all')?.addEventListener('change', (e) => {
      const checked = Boolean(e.target.checked);
      document.querySelectorAll('.user-area-cb').forEach((cb) => {
        cb.checked = checked;
      });
      syncUserAreasFromCheckboxes();
    });

    document.getElementById('user-areas-checkboxes')?.addEventListener('change', (e) => {
      if (!e.target.classList?.contains('user-area-cb')) return;
      const allCbs = Array.from(document.querySelectorAll('.user-area-cb'));
      const allChecked = allCbs.length > 0 && allCbs.every((cb) => cb.checked);
      const allMaster = document.getElementById('new-user-areas-all');
      if (allMaster) allMaster.checked = allChecked;
      syncUserAreasFromCheckboxes();
    });

    document.getElementById('btn-toggle-user-perm-override')?.addEventListener('click', () => {
      const panel = document.getElementById('user-perm-override-panel');
      setUserPermOverrideOpen(panel ? panel.classList.contains('hidden') : true);
    });

    document.getElementById('user-perm-matrix-box')?.addEventListener('change', (e) => {
      if (e.target.classList?.contains('user-perm-cb')) {
        updateUserPermOverrideBadge();
      }
    });

    document.getElementById('new-role')?.addEventListener('change', (e) => {
      const isEditing = Boolean(document.getElementById('edit-user-id')?.value);
      if (isEditing && userState.permOverrideDirty) {
        updateUserPermOverrideBadge();
        return;
      }
      const rDef = userState.roles.find((r) => r.code === e.target.value);
      renderPermMatrixCheckboxes('user-perm-matrix-box', 'user-perm-cb', rDef?.default_permissions || []);
      updateUserPermOverrideBadge();
    });

    document.getElementById('btn-load-role-defaults')?.addEventListener('click', () => {
      const rCode = document.getElementById('new-role')?.value || 'teknisi';
      const rDef = userState.roles.find((r) => r.code === rCode);
      renderPermMatrixCheckboxes('user-perm-matrix-box', 'user-perm-cb', rDef?.default_permissions || []);
      updateUserPermOverrideBadge();
    });

    document.getElementById('btn-reset-user-form')?.addEventListener('click', resetUserForm);
    document.getElementById('btn-refresh-users')?.addEventListener('click', refreshUsers);
    document.getElementById('btn-refresh-delete-requests')?.addEventListener('click', refreshDeleteRequests);

    document.getElementById('user-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const editId = document.getElementById('edit-user-id')?.value;
      const role = document.getElementById('new-role')?.value || 'teknisi';
      const selectedPerms = Array.from(document.querySelectorAll('.user-perm-cb:checked')).map((cb) => cb.value);
      const roleDef = userState.roles.find((r) => r.code === role);
      const defSet = new Set(roleDef?.default_permissions || []);
      const isIdenticalToDefault =
        selectedPerms.length === defSet.size && selectedPerms.every((p) => defSet.has(p));

      const rawAreas = (document.getElementById('new-user-areas')?.value || 'ALL')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const payload = {
        username: document.getElementById('new-username')?.value.trim(),
        full_name: document.getElementById('new-fullname')?.value.trim(),
        email: document.getElementById('new-email')?.value.trim(),
        role,
        custom_role_name: document.getElementById('new-custom-role-name')?.value.trim(),
        areas: rawAreas.length > 0 ? rawAreas : ['ALL'],
        is_active: Boolean(document.getElementById('new-user-active')?.checked),
        permissions: selectedPerms.length === 0 ? ['__NONE__'] : (isIdenticalToDefault ? [] : selectedPerms),
      };
      const pw = document.getElementById('new-password')?.value || '';
      if (pw) payload.password = pw;

      try {
        if (editId) {
          await OMS.api.apiFetch(`/api/users/${editId}`, { method: 'PUT', body: JSON.stringify(payload) });
          if (pw) {
            await OMS.api.apiFetch(`/api/users/${editId}/password`, { method: 'PUT', body: JSON.stringify({ password: pw }) });
          }
          if (typeof global.showToast === 'function') global.showToast('Data pengguna diperbarui!');
        } else {
          await OMS.api.apiFetch('/api/users', { method: 'POST', body: JSON.stringify(payload) });
          if (typeof global.showToast === 'function') global.showToast('Pengguna baru berhasil ditambahkan!');
        }
        resetUserForm();
        await refreshUsers();
        await OMS.auth.refreshSessionFromServer?.();
      } catch (err) {
        if (typeof global.showToast === 'function') global.showToast(err.message, 'error');
      }
    });
  }

  OMS.settings = {
    init: initSettings,
    refresh: refreshSettings,
  };

  OMS.users = {
    init: initUsers,
    refresh: refreshUsers,
    refreshDeleteRequests,
    editUser(id) {
      const u = userState.users.find((x) => Number(x.id) === Number(id));
      if (!u) return;
      document.getElementById('edit-user-id').value = String(u.id);
      const un = document.getElementById('new-username');
      if (un) {
        un.value = u.username;
        un.disabled = true;
      }
      document.getElementById('new-fullname').value = u.full_name || '';
      document.getElementById('new-email').value = u.email || '';
      document.getElementById('new-password').value = '';
      document.getElementById('new-role').value = u.role || 'teknisi';
      document.getElementById('new-custom-role-name').value = u.custom_role_name || '';
      const userAreas = Array.isArray(u.areas) && u.areas.length ? u.areas : ['ALL'];
      renderUserAreasCheckboxes(userAreas);
      setUserAreasOpen(false);
      document.getElementById('new-user-active').checked = u.is_active !== false;
      const rDef = userState.roles.find((r) => r.code === (u.role || 'teknisi'));
      const hasCustomOverride = Array.isArray(u.permissions) && u.permissions.length > 0;
      const initialPerms = hasCustomOverride
        ? (u.effective_permissions || [])
        : (rDef?.default_permissions || u.effective_permissions || []);
      renderPermMatrixCheckboxes('user-perm-matrix-box', 'user-perm-cb', initialPerms);
      updateUserPermOverrideBadge();
      setUserPermOverrideOpen(Boolean(userState.permOverrideDirty));
      document.getElementById('btn-reset-user-form')?.classList.remove('hidden');
      document.getElementById('user-form')?.scrollIntoView({ behavior: 'smooth' });
    },
    async resetPassword(id, username) {
      const nextPw = prompt(`Masukkan password baru untuk ${username} (minimal 4 karakter):`);
      if (!nextPw) return;
      try {
        await OMS.api.apiFetch(`/api/users/${id}/password`, {
          method: 'PUT',
          body: JSON.stringify({ password: nextPw }),
        });
        if (typeof global.showToast === 'function') global.showToast(`Password ${username} berhasil direset.`);
      } catch (err) {
        if (typeof global.showToast === 'function') global.showToast(err.message, 'error');
      }
    },
    async deleteUser(id, username) {
      if (!confirm(`Yakin ingin menghapus akun "${username}"?`)) return;
      try {
        await OMS.api.apiFetch(`/api/users/${id}`, { method: 'DELETE' });
        if (typeof global.showToast === 'function') global.showToast(`Akun ${username} dihapus.`);
        await refreshUsers();
      } catch (err) {
        if (typeof global.showToast === 'function') global.showToast(err.message, 'error');
      }
    },
    async approveDeleteReq(id) {
      if (!confirm('Setujui & eksekusi penghapusan data ini?')) return;
      try {
        await OMS.api.apiFetch(`/api/delete-requests/${id}/approve`, { method: 'POST' });
        if (typeof global.showToast === 'function') global.showToast('Permintaan hapus disetujui.');
        await refreshDeleteRequests();
      } catch (err) {
        if (typeof global.showToast === 'function') global.showToast(err.message, 'error');
      }
    },
    async rejectDeleteReq(id) {
      if (!confirm('Tolak permintaan hapus data ini?')) return;
      try {
        await OMS.api.apiFetch(`/api/delete-requests/${id}/reject`, { method: 'POST' });
        if (typeof global.showToast === 'function') global.showToast('Permintaan hapus ditolak.');
        await refreshDeleteRequests();
      } catch (err) {
        if (typeof global.showToast === 'function') global.showToast(err.message, 'error');
      }
    },
    getPendingDeleteRequests() {
      return userState.pendingDeleteRequests || [];
    },
  };
})(window);
