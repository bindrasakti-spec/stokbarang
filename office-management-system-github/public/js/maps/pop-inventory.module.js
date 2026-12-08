/**
 * OMS POP Device Inventory Module — Mengelola perangkat aktif & pasif per POP
 * (Router, OLT, Switch, Server, UPS, Rectifier, Battery, Media Converter, Firewall)
 * dengan 5 sub-tab (Dashboard, Perangkat, Maintenance, History, Recycle Bin)
 * dan 6-tab Add/Edit Modal yang terhubung langsung ke ID POP sebenarnya.
 */
(function (global) {
  'use strict';

  const OMS = (global.OMS = global.OMS || {});

  const CATEGORIES = [
    'Router', 'OLT', 'Switch', 'Server', 'UPS',
    'Rectifier', 'Battery', 'Media Converter', 'Firewall', 'Perangkat lainnya',
  ];

  const state = {
    devices: [],
    deletedDevices: [],
    maintenance: [],
    history: [],
    photos: [],
    subTab: 'dashboard',
    initialized: false,
    loading: false,
    tablesReady: true,
    warning: '',
  };

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function toast(msg, type = 'success') {
    if (typeof global.showToast === 'function') global.showToast(msg, type);
  }

  function api(url, opts) {
    return OMS.api.apiFetch(url, opts);
  }

  function getPopsList() {
    if (global.BNMModule && typeof global.BNMModule.getPops === 'function') {
      return global.BNMModule.getPops() || [];
    }
    return [];
  }

  function resolvePopName(popId) {
    const pops = getPopsList();
    const hit = pops.find((p) => String(p.id) === String(popId) || String(p.code) === String(popId));
    return hit ? `${hit.code} — ${hit.name}` : String(popId || '-');
  }

  function populatePopSelects() {
    const pops = getPopsList();
    const filterEl = document.getElementById('popInvFilterPop');
    const modalPopEl = document.getElementById('pdPopId');

    if (filterEl) {
      const prev = filterEl.value || 'ALL';
      filterEl.innerHTML = '<option value="ALL">Semua Lokasi POP</option>' +
        pops.map((p) => `<option value="${esc(p.id)}">${esc(p.code)} — ${esc(p.name)}</option>`).join('');
      if (prev === 'ALL' || pops.some((p) => String(p.id) === String(prev))) filterEl.value = prev;
    }

    if (modalPopEl) {
      const prev = modalPopEl.value || '';
      modalPopEl.innerHTML = pops.length === 0
        ? '<option value="">-- Belum ada POP di ISP Maps --</option>'
        : pops.map((p) => `<option value="${esc(p.id)}">${esc(p.code)} — ${esc(p.name)} (${esc(p.area || '-')})</option>`).join('');
      if (prev && pops.some((p) => String(p.id) === String(prev))) modalPopEl.value = prev;
    }

    const catEl = document.getElementById('popInvFilterCategory');
    if (catEl) {
      const prev = catEl.value || 'ALL';
      const dynamicCats = Array.from(new Set([...CATEGORIES, ...state.devices.map((d) => d.category).filter(Boolean)]));
      catEl.innerHTML = '<option value="ALL">Semua Kategori</option>' +
        dynamicCats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
      catEl.value = prev;
    }

    const vendEl = document.getElementById('popInvFilterVendor');
    if (vendEl) {
      const prev = vendEl.value || 'ALL';
      const vendors = Array.from(new Set(state.devices.map((d) => d.vendor).filter(Boolean))).sort();
      vendEl.innerHTML = '<option value="ALL">Semua Vendor</option>' +
        vendors.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
      if (prev === 'ALL' || vendors.includes(prev)) vendEl.value = prev;
    }
  }

  function getFilteredDevices(list) {
    const popF = document.getElementById('popInvFilterPop')?.value || 'ALL';
    const catF = document.getElementById('popInvFilterCategory')?.value || 'ALL';
    const vendF = document.getElementById('popInvFilterVendor')?.value || 'ALL';
    const stF = document.getElementById('popInvFilterStatus')?.value || 'ALL';
    const monF = document.getElementById('popInvFilterMonitoring')?.value || 'ALL';
    const kw = (document.getElementById('popInvSearch')?.value || '').trim().toLowerCase();
    const allowSecrets = canSeeDeviceSecrets();

    return (list || []).filter((d) => {
      if (popF !== 'ALL' && String(d.pop_id) !== String(popF)) return false;
      if (catF !== 'ALL' && String(d.category) !== String(catF)) return false;
      if (vendF !== 'ALL' && String(d.vendor || '') !== String(vendF)) return false;
      if (stF !== 'ALL' && String(d.inventory_status) !== String(stF)) return false;
      if (monF !== 'ALL' && String(d.monitoring_status) !== String(monF)) return false;
      if (kw) {
        const hay = [
          d.device_name, d.category, d.vendor, d.model, d.serial_number,
          d.asset_tag, allowSecrets ? d.management_ip : '', d.mac_address, d.hostname, resolvePopName(d.pop_id),
        ].join(' ').toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }

  function canSeeDeviceSecrets() {
    return Boolean(OMS.auth && OMS.auth.canViewDeviceSecrets && OMS.auth.canViewDeviceSecrets());
  }

  function statusBadge(st) {
    const s = String(st || 'Active');
    if (s === 'Active' || s === 'Online') return `<span class="badge badge-in">${esc(s)}</span>`;
    if (s === 'Maintenance') return `<span class="badge badge-warning">${esc(s)}</span>`;
    if (s === 'Offline' || s === 'Retired') return `<span class="badge badge-out">${esc(s)}</span>`;
    return `<span class="badge badge-info">${esc(s)}</span>`;
  }

  function renderDashboardTab(container) {
    const devs = getFilteredDevices(state.devices);
    const byCat = {};
    const byPop = {};
    devs.forEach((d) => {
      byCat[d.category || 'Lainnya'] = (byCat[d.category || 'Lainnya'] || 0) + 1;
      const pName = resolvePopName(d.pop_id);
      byPop[pName] = (byPop[pName] || 0) + 1;
    });

    const active = devs.filter((d) => d.inventory_status === 'Active').length;
    const maint = devs.filter((d) => d.inventory_status === 'Maintenance').length;
    const spare = devs.filter((d) => d.inventory_status === 'Spare').length;
    const onlineMon = devs.filter((d) => d.monitoring_status === 'Online').length;

    container.innerHTML = `
      ${!state.tablesReady ? `<div class="alert alert-warning">${esc(state.warning)}</div>` : ''}
      <div class="stats-grid">
        <div class="stat-card"><div class="stat-label">Total Perangkat POP</div><div class="stat-value">${devs.length}</div><div class="stat-meta">Seluruh kategori &amp; POP</div></div>
        <div class="stat-card stat-in"><div class="stat-label">Status Active</div><div class="stat-value text-success">${active}</div><div class="stat-meta">Operasional normal</div></div>
        <div class="stat-card stat-dismantle"><div class="stat-label">Maintenance</div><div class="stat-value text-dismantle">${maint}</div><div class="stat-meta">Dalam perbaikan / inspeksi</div></div>
        <div class="stat-card stat-warning"><div class="stat-label">Spare / Cadangan</div><div class="stat-value text-warning">${spare}</div><div class="stat-meta">Unit cadangan siap pakai</div></div>
        <div class="stat-card stat-in"><div class="stat-label">Monitoring Online</div><div class="stat-value text-success">${onlineMon}</div><div class="stat-meta">Status jaringan terpantau</div></div>
      </div>
      <div class="monthly-subgrid">
        <div class="card">
          <div class="card-header"><h3>Distribusi per Kategori Perangkat</h3></div>
          <div class="table-responsive">
            <table class="table">
              <thead><tr><th>Kategori</th><th class="text-right">Jumlah</th></tr></thead>
              <tbody>
                ${Object.keys(byCat).length === 0
                  ? '<tr><td colspan="2" class="text-center text-muted">Belum ada perangkat POP.</td></tr>'
                  : Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><td><strong>${esc(k)}</strong></td><td class="text-right">${v}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
        <div class="card">
          <div class="card-header"><h3>Distribusi per Lokasi POP</h3></div>
          <div class="table-responsive">
            <table class="table">
              <thead><tr><th>Lokasi POP</th><th class="text-right">Jumlah Perangkat</th></tr></thead>
              <tbody>
                ${Object.keys(byPop).length === 0
                  ? '<tr><td colspan="2" class="text-center text-muted">Belum ada data POP.</td></tr>'
                  : Object.entries(byPop).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><td><strong>${esc(k)}</strong></td><td class="text-right">${v}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  }

  function renderDevicesTab(container) {
    const devs = getFilteredDevices(state.devices);
    const canEdit = OMS.auth.hasPermission('pop.edit');
    const canDel = OMS.auth.hasPermission('pop.delete');
    const canMaint = OMS.auth.hasPermission('pop.maintenance');

    container.innerHTML = `
      <div class="card">
        <div class="table-responsive">
          <table class="table">
            <thead>
              <tr>
                <th>Perangkat</th><th>POP Lokasi</th><th>Kategori &amp; Vendor</th>
                <th>IP / MAC</th><th>Rak / Unit</th><th>Inv</th><th>Mon</th><th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              ${devs.length === 0
                ? '<tr><td colspan="8" class="text-center text-muted">Tidak ada perangkat POP sesuai filter.</td></tr>'
                : devs.map((d) => `
                  <tr>
                    <td>
                      <div><strong>${esc(d.device_name)}</strong></div>
                      <div class="text-muted text-sm">${esc(d.model || '-')} ${d.serial_number ? `• SN: ${esc(d.serial_number)}` : ''}</div>
                    </td>
                    <td><strong>${esc(resolvePopName(d.pop_id))}</strong></td>
                    <td><span class="badge badge-info">${esc(d.category)}</span><div class="text-sm text-muted">${esc(d.vendor || '-')}</div></td>
                    <td class="text-sm">${canSeeDeviceSecrets() ? `<code>${esc(d.management_ip || '-')}</code>${d.management_port ? `:${esc(d.management_port)}` : ''}` : '<span class="text-muted">Disembunyikan</span>'}<div class="text-muted">${esc(d.mac_address || '')}</div></td>
                    <td class="text-sm">${esc(d.room || '-')} ${d.rack_position ? `/ ${esc(d.rack_position)}` : ''} ${d.unit_position ? `(${esc(d.unit_position)})` : ''}</td>
                    <td>${statusBadge(d.inventory_status)}</td>
                    <td>${statusBadge(d.monitoring_status)}</td>
                    <td>
                      <div class="btn-group">
                        <button type="button" class="btn btn-xs btn-outline" onclick="PopInventoryModule.openDetail('${esc(d.id)}')">Detail</button>
                        ${canMaint ? `<button type="button" class="btn btn-xs btn-secondary" onclick="PopInventoryModule.openMaintModal('${esc(d.id)}')">Maint</button>` : ''}
                        ${canEdit ? `<button type="button" class="btn-icon-edit" onclick="PopInventoryModule.openEdit('${esc(d.id)}')">Edit</button>` : ''}
                        ${canDel ? `<button type="button" class="btn-icon-danger" onclick="PopInventoryModule.softDelete('${esc(d.id)}')">Hapus</button>` : ''}
                      </div>
                    </td>
                  </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderMaintenanceTab(container) {
    const devMap = new Map(state.devices.map((d) => [String(d.id), d]));
    const rows = state.maintenance || [];
    container.innerHTML = `
      <div class="card">
        <div class="card-header"><h3>Log Pemeliharaan / Maintenance Perangkat POP</h3></div>
        <div class="table-responsive">
          <table class="table">
            <thead><tr><th>Tanggal</th><th>Perangkat</th><th>Jenis</th><th>Teknisi</th><th>Deskripsi &amp; Hasil</th><th>Jadwal Berikutnya</th></tr></thead>
            <tbody>
              ${rows.length === 0
                ? '<tr><td colspan="6" class="text-center text-muted">Belum ada catatan maintenance.</td></tr>'
                : rows.map((m) => {
                    const d = devMap.get(String(m.device_id));
                    return `<tr>
                      <td><strong>${esc(m.maintenance_date)}</strong></td>
                      <td>${d ? `<strong>${esc(d.device_name)}</strong> (${esc(resolvePopName(d.pop_id))})` : esc(m.device_id)}</td>
                      <td><span class="badge badge-info">${esc(m.maintenance_type)}</span></td>
                      <td>${esc(m.technician_name || '-')}</td>
                      <td><div>${esc(m.description || '-')}</div><small class="text-success">${esc(m.result || '')}</small></td>
                      <td>${esc(m.next_maintenance || '-')}</td>
                    </tr>`;
                  }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderHistoryTab(container) {
    const rows = state.history || [];
    const devMap = new Map([...state.devices, ...state.deletedDevices].map((d) => [String(d.id), d]));
    container.innerHTML = `
      <div class="card">
        <div class="card-header"><h3>Riwayat Audit Perangkat POP</h3></div>
        <div class="table-responsive">
          <table class="table">
            <thead><tr><th>Waktu</th><th>Perangkat</th><th>Aksi</th><th>Oleh</th><th>Keterangan Perubahan</th></tr></thead>
            <tbody>
              ${rows.length === 0
                ? '<tr><td colspan="5" class="text-center text-muted">Belum ada riwayat perubahan.</td></tr>'
                : rows.map((h) => {
                    const d = devMap.get(String(h.device_id));
                    return `<tr>
                      <td class="text-sm">${esc(String(h.created_at || '').slice(0, 19).replace('T', ' '))}</td>
                      <td><strong>${esc(d ? d.device_name : h.device_id)}</strong><div class="text-sm text-muted">${esc(resolvePopName(h.pop_id))}</div></td>
                      <td><span class="badge badge-warning">${esc(h.action)}</span></td>
                      <td>${esc(h.user_name || '-')}</td>
                      <td class="text-sm">${h.new_data?.device_name ? esc(h.new_data.device_name) : h.new_data?.maintenance_type ? esc(`Maint: ${h.new_data.maintenance_type}`) : '-'}</td>
                    </tr>`;
                  }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderRecycleTab(container) {
    const rows = getFilteredDevices(state.deletedDevices);
    const canRestore = OMS.auth.hasPermission('pop.restore');
    const canPermDel = ['superadmin', 'admin_network'].includes(String(OMS.auth.getUser()?.role || '').toLowerCase());
    container.innerHTML = `
      <div class="card">
        <div class="card-header"><h3>Recycle Bin Perangkat POP</h3></div>
        <div class="table-responsive">
          <table class="table">
            <thead><tr><th>Perangkat</th><th>POP Lokasi</th><th>Kategori</th><th>Dihapus Pada</th><th>Aksi</th></tr></thead>
            <tbody>
              ${rows.length === 0
                ? '<tr><td colspan="5" class="text-center text-muted">Recycle bin kosong.</td></tr>'
                : rows.map((d) => `<tr>
                    <td><strong>${esc(d.device_name)}</strong><div class="text-sm text-muted">${esc(d.vendor || '')} ${esc(d.model || '')}</div></td>
                    <td>${esc(resolvePopName(d.pop_id))}</td>
                    <td>${esc(d.category)}</td>
                    <td class="text-sm">${esc(String(d.deleted_at || '').slice(0, 16).replace('T', ' '))}</td>
                    <td>
                      <div class="btn-group">
                        ${canRestore ? `<button type="button" class="btn btn-xs btn-primary" onclick="PopInventoryModule.restore('${esc(d.id)}')">♻️ Pulihkan</button>` : ''}
                        ${canPermDel ? `<button type="button" class="btn-icon-danger" onclick="PopInventoryModule.permanentDelete('${esc(d.id)}')">Hapus Permanen</button>` : ''}
                      </div>
                    </td>
                  </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderActiveTab() {
    const container = document.getElementById('popInventoryContent');
    if (!container) return;
    populatePopSelects();
    document.querySelectorAll('#popSubTabs .oms-tab-btn').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-pop-subtab') === state.subTab);
    });

    if (state.subTab === 'dashboard') renderDashboardTab(container);
    else if (state.subTab === 'devices') renderDevicesTab(container);
    else if (state.subTab === 'maintenance') renderMaintenanceTab(container);
    else if (state.subTab === 'history') renderHistoryTab(container);
    else if (state.subTab === 'recycle') renderRecycleTab(container);
  }

  async function refresh() {
    if (!OMS.auth.hasPermission('pop.view')) return;
    try {
      const [activeRes, deletedRes] = await Promise.all([
        api('/api/pop-devices'),
        api('/api/pop-devices?deleted_only=1').catch(() => ({ devices: [] })),
      ]);
      state.tablesReady = activeRes.tablesReady !== false;
      state.warning = activeRes.warning || '';
      state.devices = activeRes.devices || [];
      state.maintenance = activeRes.maintenance || [];
      state.history = activeRes.history || [];
      state.photos = activeRes.photos || [];
      state.deletedDevices = deletedRes.devices || [];
      renderActiveTab();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function switchModalTab(tabKey) {
    document.querySelectorAll('#popModalTabs .oms-tab-btn').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-pop-tab') === tabKey);
    });
    document.querySelectorAll('#popDeviceForm .pop-tab-pane').forEach((p) => {
      p.classList.toggle('hidden', p.getAttribute('data-pop-pane') !== tabKey);
    });
  }

  function openDeviceModal(dev = null, presetPopId = '') {
    populatePopSelects();
    const form = document.getElementById('popDeviceForm');
    if (!form) return;
    form.reset();
    switchModalTab('basic');

    const title = document.getElementById('popDeviceModalTitle');
    document.getElementById('pdEditId').value = dev ? dev.id : '';
    if (title) title.textContent = dev ? `Edit Perangkat: ${dev.device_name}` : 'Tambah Perangkat POP Baru';

    const allowSecrets = canSeeDeviceSecrets();
    ['pdIp', 'pdPort', 'pdSubnet', 'pdGateway'].forEach((fid) => {
      const el = document.getElementById(fid);
      if (!el) return;
      const grp = el.closest('.form-group');
      if (grp) grp.classList.toggle('hidden', !allowSecrets);
    });

    if (dev) {
      const map = {
        pdPopId: dev.pop_id, pdName: dev.device_name, pdCategory: dev.category,
        pdVendor: dev.vendor, pdModel: dev.model, pdSerial: dev.serial_number,
        pdAssetTag: dev.asset_tag, pdInvStatus: dev.inventory_status, pdMonStatus: dev.monitoring_status,
        pdIp: allowSecrets ? dev.management_ip : '', pdMac: dev.mac_address, pdSubnet: allowSecrets ? dev.subnet_mask : '',
        pdGateway: allowSecrets ? dev.gateway : '', pdVlan: dev.management_vlan, pdHostname: dev.hostname,
        pdProtocol: dev.access_protocol, pdPort: allowSecrets ? dev.management_port : '', pdFirmware: dev.firmware_version,
        pdRoom: dev.room, pdRack: dev.rack_position, pdUnit: dev.unit_position,
        pdCpu: dev.hardware_cpu, pdRam: dev.hardware_ram, pdStorage: dev.hardware_storage,
        pdPortCap: dev.hardware_port_capacity, pdHwNotes: dev.hardware_notes,
        pdInstallDate: dev.installation_date, pdPurchaseDate: dev.purchase_date,
        pdWarranty: dev.warranty_expiration, pdSupplier: dev.supplier, pdPic: dev.assigned_technician,
        pdPhotoUrl: dev.photo_url, pdDesc: dev.description, pdMaintNotes: dev.maintenance_notes,
      };
      Object.entries(map).forEach(([id, val]) => {
        const el = document.getElementById(id);
        if (el) el.value = val ?? '';
      });
    } else if (presetPopId) {
      const el = document.getElementById('pdPopId');
      if (el) el.value = presetPopId;
    }

    document.getElementById('popDeviceModal')?.classList.remove('hidden');
  }

  function bindEvents() {
    if (state.initialized) return;
    state.initialized = true;

    document.querySelectorAll('#popSubTabs [data-pop-subtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.subTab = btn.getAttribute('data-pop-subtab');
        renderActiveTab();
      });
    });

    ['popInvFilterPop', 'popInvFilterCategory', 'popInvFilterVendor', 'popInvFilterStatus', 'popInvFilterMonitoring'].forEach((id) => {
      document.getElementById(id)?.addEventListener('change', renderActiveTab);
    });
    document.getElementById('popInvSearch')?.addEventListener('input', renderActiveTab);

    document.getElementById('btnAddPopDevice')?.addEventListener('click', () => openDeviceModal(null));
    document.getElementById('closePopDeviceModalBtn')?.addEventListener('click', () => document.getElementById('popDeviceModal')?.classList.add('hidden'));
    document.getElementById('cancelPopDeviceBtn')?.addEventListener('click', () => document.getElementById('popDeviceModal')?.classList.add('hidden'));

    document.querySelectorAll('#popModalTabs [data-pop-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchModalTab(btn.getAttribute('data-pop-tab')));
    });

    document.getElementById('popDeviceForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const editId = document.getElementById('pdEditId').value;
      const getVal = (id) => document.getElementById(id)?.value || '';
      const device = {
        id: editId || undefined,
        pop_id: getVal('pdPopId'),
        device_name: getVal('pdName'),
        category: getVal('pdCategory'),
        vendor: getVal('pdVendor'),
        model: getVal('pdModel'),
        serial_number: getVal('pdSerial'),
        asset_tag: getVal('pdAssetTag'),
        inventory_status: getVal('pdInvStatus'),
        monitoring_status: getVal('pdMonStatus'),
        management_ip: getVal('pdIp'),
        mac_address: getVal('pdMac'),
        subnet_mask: getVal('pdSubnet'),
        gateway: getVal('pdGateway'),
        management_vlan: getVal('pdVlan'),
        hostname: getVal('pdHostname'),
        access_protocol: getVal('pdProtocol'),
        management_port: getVal('pdPort') ? parseInt(getVal('pdPort'), 10) : null,
        firmware_version: getVal('pdFirmware'),
        room: getVal('pdRoom'),
        rack_position: getVal('pdRack'),
        unit_position: getVal('pdUnit'),
        hardware_cpu: getVal('pdCpu'),
        hardware_ram: getVal('pdRam'),
        hardware_storage: getVal('pdStorage'),
        hardware_port_capacity: getVal('pdPortCap'),
        hardware_notes: getVal('pdHwNotes'),
        installation_date: getVal('pdInstallDate') || null,
        purchase_date: getVal('pdPurchaseDate') || null,
        warranty_expiration: getVal('pdWarranty') || null,
        supplier: getVal('pdSupplier'),
        assigned_technician: getVal('pdPic'),
        photo_url: getVal('pdPhotoUrl'),
        description: getVal('pdDesc'),
        maintenance_notes: getVal('pdMaintNotes'),
      };

      try {
        await api('/api/pop-devices', {
          method: 'POST',
          body: JSON.stringify({ action: editId ? 'update' : 'create', id: editId || undefined, device }),
        });
        document.getElementById('popDeviceModal')?.classList.add('hidden');
        toast(editId ? 'Perangkat POP diperbarui!' : 'Perangkat POP baru ditambahkan!');
        await refresh();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    document.getElementById('closePopDetailBtn')?.addEventListener('click', () => document.getElementById('popDeviceDetailModal')?.classList.add('hidden'));
    document.getElementById('closePopMaintBtn')?.addEventListener('click', () => document.getElementById('popMaintModal')?.classList.add('hidden'));

    document.getElementById('popMaintForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/pop-devices', {
          method: 'POST',
          body: JSON.stringify({
            action: 'maintenance',
            maintenance: {
              device_id: document.getElementById('pmDeviceId').value,
              pop_id: document.getElementById('pmPopId').value,
              maintenance_date: document.getElementById('pmDate').value,
              maintenance_type: document.getElementById('pmType').value,
              technician_name: document.getElementById('pmTech').value,
              result: document.getElementById('pmResult').value,
              next_maintenance: document.getElementById('pmNextDate').value || null,
              description: document.getElementById('pmDesc').value,
            },
          }),
        });
        document.getElementById('popMaintModal')?.classList.add('hidden');
        toast('Log maintenance POP tersimpan!');
        await refresh();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    document.getElementById('btnExportPopDevicesCsv')?.addEventListener('click', () => {
      if (!OMS.auth.hasPermission('pop.export')) return toast('Akses ditolak: Izin pop.export diperlukan.', 'error');
      const allowSecrets = canSeeDeviceSecrets();
      const rows = getFilteredDevices(state.devices);
      const headers = ['ID', 'POP', 'Nama Perangkat', 'Kategori', 'Vendor', 'Model', 'SN', 'IP', 'Port', 'Status Inv', 'Monitoring'];
      const lines = [headers.join(','), ...rows.map((d) => [d.id, resolvePopName(d.pop_id), d.device_name, d.category, d.vendor, d.model, d.serial_number, allowSecrets ? d.management_ip : 'Disembunyikan', allowSecrets ? (d.management_port || '') : 'Disembunyikan', d.inventory_status, d.monitoring_status].map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))];
      const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `POP_Devices_${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    });

    document.getElementById('btnExportPopDevicesJson')?.addEventListener('click', () => {
      if (!OMS.auth.hasPermission('pop.export')) return toast('Akses ditolak: Izin pop.export diperlukan.', 'error');
      const allowSecrets = canSeeDeviceSecrets();
      const rows = getFilteredDevices(state.devices).map((d) => (allowSecrets ? d : { ...d, management_ip: '', management_port: null, gateway: '', subnet_mask: '' }));
      const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), devices: rows }, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `POP_Devices_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    });
  }

  global.PopInventoryModule = {
    async init() {
      bindEvents();
      await refresh();
    },
    refresh,
    getDevicesForPop(popId) {
      return state.devices.filter((d) => String(d.pop_id) === String(popId));
    },
    openCreateForPop(popId) {
      bindEvents();
      openDeviceModal(null, popId);
    },
    openEdit(id) {
      const d = state.devices.find((x) => String(x.id) === String(id));
      if (d) openDeviceModal(d);
    },
    openDetail(id) {
      const d = [...state.devices, ...state.deletedDevices].find((x) => String(x.id) === String(id));
      if (!d) return;
      document.getElementById('popDetailModalTitle').textContent = `${d.device_name} — ${resolvePopName(d.pop_id)}`;
      const mRows = state.maintenance.filter((m) => String(m.device_id) === String(d.id));
      document.getElementById('popDetailModalBody').innerHTML = `
        <div class="form-grid-2" style="margin-bottom:12px;">
          <div><strong>Kategori:</strong> ${esc(d.category)}</div>
          <div><strong>Vendor / Model:</strong> ${esc(d.vendor || '-')} / ${esc(d.model || '-')}</div>
          <div><strong>Serial Number:</strong> <code>${esc(d.serial_number || '-')}</code></div>
          <div><strong>Management IP / Port:</strong> ${canSeeDeviceSecrets() ? `<code>${esc(d.management_ip || '-')}${d.management_port ? `:${esc(d.management_port)}` : ''}</code>` : '<span class="text-muted">Disembunyikan</span>'}</div>
          <div><strong>MAC / VLAN:</strong> ${esc(d.mac_address || '-')} / ${esc(d.management_vlan || '-')}</div>
          <div><strong>Ruang / Rak:</strong> ${esc(d.room || '-')} / ${esc(d.rack_position || '-')} (${esc(d.unit_position || '-')})</div>
          <div><strong>CPU / RAM / Port Cap:</strong> ${esc(d.hardware_cpu || '-')} / ${esc(d.hardware_ram || '-')} / ${esc(d.hardware_port_capacity || '-')}</div>
          <div><strong>PIC Teknisi:</strong> ${esc(d.assigned_technician || '-')}</div>
        </div>
        <div class="form-group"><strong>Deskripsi:</strong> ${esc(d.description || '-')}</div>
        <h5>Riwayat Maintenance (${mRows.length})</h5>
        <ul style="padding-left:18px; font-size:0.85rem;">
          ${mRows.length === 0 ? '<li>Belum ada maintenance tercatat.</li>' : mRows.map((m) => `<li><strong>${esc(m.maintenance_date)}</strong> [${esc(m.maintenance_type)}] — ${esc(m.description)} (${esc(m.result)})</li>`).join('')}
        </ul>
      `;
      document.getElementById('popDeviceDetailModal')?.classList.remove('hidden');
    },
    openMaintModal(id) {
      const d = state.devices.find((x) => String(x.id) === String(id));
      if (!d) return;
      document.getElementById('pmDeviceId').value = d.id;
      document.getElementById('pmPopId').value = d.pop_id;
      document.getElementById('pmDate').value = new Date().toISOString().slice(0, 10);
      document.getElementById('pmTech').value = OMS.auth.getUser()?.full_name || '';
      document.getElementById('pmDesc').value = '';
      document.getElementById('popMaintModal')?.classList.remove('hidden');
    },
    async softDelete(id) {
      if (!confirm('Pindahkan perangkat POP ini ke Recycle Bin?')) return;
      await api('/api/pop-devices', { method: 'POST', body: JSON.stringify({ action: 'soft_delete', id }) });
      toast('Perangkat dipindahkan ke Recycle Bin.');
      await refresh();
    },
    async restore(id) {
      await api('/api/pop-devices', { method: 'POST', body: JSON.stringify({ action: 'restore', id }) });
      toast('Perangkat dipulihkan dari Recycle Bin.');
      await refresh();
    },
    async permanentDelete(id) {
      if (!confirm('Hapus permanen perangkat ini dari database? Tindakan tidak dapat dibatalkan.')) return;
      await api('/api/pop-devices', { method: 'POST', body: JSON.stringify({ action: 'delete', id, permanent: true }) });
      toast('Perangkat dihapus permanen.');
      await refresh();
    },
  };
})(window);
