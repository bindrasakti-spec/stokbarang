/**
 * OLT CLI Management & Multi-Vendor Integration Frontend Module
 * Terintegrasi dengan OMS Core Auth, Router, API & RBAC.
 * Tidak menghasilkan output simulasi: seluruh output terminal berasal dari perangkat OLT fisik via backend.
 */
(function (global) {
  'use strict';

  const OMS = (global.OMS = global.OMS || {});

  const state = {
    initialized: false,
    loaded: false,
    loading: false,
    brands: [],
    cliPresets: [],
    models: [],
    firmwareProfiles: [],
    devices: [],
    categories: [],
    commands: [],
    executionLogs: [],
    connectionLogs: [],
    activeSessions: [],
    stats: {},
    // Active terminal state
    currentSessionId: null,
    currentConnectionLogId: null,
    currentDeviceId: null,
    currentPrompt: 'disconnected>',
    cmdHistory: [],
    cmdHistoryIdx: -1,
    pipelineDetectedSlots: [],
    pipelineValidated: false,
  };

  function esc(v) {
    return String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toast(msg, type = 'success') {
    if (typeof global.showToast === 'function') global.showToast(msg, type);
  }

  function statusBadge(st) {
    const s = String(st || 'not_connected').toLowerCase();
    if (s === 'online' || s === 'active' || s === 'connected' || s === 'success') return `<span class="badge badge-in">${esc(s)}</span>`;
    if (s === 'offline' || s === 'failed' || s === 'error' || s === 'blocked' || s === 'inactive') return `<span class="badge badge-out">${esc(s)}</span>`;
    if (s === 'timeout' || s === 'archived') return `<span class="badge badge-info">${esc(s)}</span>`;
    return '<span class="badge" style="background:#e2e8f0;color:#334155;">Not Connected</span>';
  }

  async function fetchBootstrap(force = false) {
    if (state.loading) return;
    if (state.loaded && !force) return;
    state.loading = true;
    try {
      const data = await OMS.api.apiFetch('/api/olt-management/bootstrap');
      state.brands = Array.isArray(data?.brands) ? data.brands : [];
      state.cliPresets = Array.isArray(data?.cliPresets) ? data.cliPresets : [];
      state.models = Array.isArray(data?.models) ? data.models : [];
      state.firmwareProfiles = Array.isArray(data?.firmwareProfiles) ? data.firmwareProfiles : [];
      state.devices = Array.isArray(data?.devices) ? data.devices : [];
      state.categories = Array.isArray(data?.categories) ? data.categories : [];
      state.commands = Array.isArray(data?.commands) ? data.commands : [];
      state.executionLogs = Array.isArray(data?.executionLogs) ? data.executionLogs : [];
      state.connectionLogs = Array.isArray(data?.connectionLogs) ? data.connectionLogs : [];
      state.activeSessions = Array.isArray(data?.activeSessions) ? data.activeSessions : [];
      state.stats = data?.stats || {};
      state.loaded = true;
      if (data?.schemaMissing && data?.schemaMessage) {
        toast(data.schemaMessage, 'error');
      }
    } catch (err) {
      toast(err.message || 'Gagal memuat data OLT Management.', 'error');
    } finally {
      state.loading = false;
    }
  }

  function populateFilterSelects() {
    const brandOpts = state.brands.map((b) => `<option value="${b.id}">${esc(b.name)}</option>`).join('');
    ['om-dev-brand-filter', 'om-model-brand-filter', 'om-cmd-brand-filter'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      const prev = el.value || 'ALL';
      el.innerHTML = `<option value="ALL">Semua Merek</option>${brandOpts}`;
      el.value = prev;
    });

    const catOpts = state.categories.map((c) => `<option value="${c.id}">${esc(c.category_name)}</option>`).join('');
    const cmdCat = document.getElementById('om-cmd-cat-filter');
    if (cmdCat) {
      const prev = cmdCat.value || 'ALL';
      cmdCat.innerHTML = `<option value="ALL">Semua Kategori</option>${catOpts}`;
      cmdCat.value = prev;
    }
  }

  function getMergedDevicesList() {
    const combined = state.devices.map((d) => ({ ...d, _source: 'olt_management' }));
    const mapsOlts = global.BNMModule?.getOltList ? global.BNMModule.getOltList() : [];
    mapsOlts.forEach((mo) => {
      const ip = String(mo.ip || mo.host || '').trim();
      const name = String(mo.name || '').trim();
      if (!name) return;
      const exists = combined.some((d) =>
        (ip && String(d.management_ip || '').trim() === ip) ||
        String(d.device_name || '').trim().toLowerCase() === name.toLowerCase()
      );
      if (!exists) {
        const rawSt = String(mo.status || 'not_connected').toLowerCase();
        const mappedSt = rawSt === 'active' || rawSt === 'online' ? 'online' : rawSt === 'offline' ? 'offline' : 'not_connected';
        combined.push({
          id: null,
          _mapsOltId: mo.id,
          _source: 'cek_pelanggan',
          device_name: name,
          brand_name: mo.brand || '-',
          model_name: mo.model || '-',
          pop_name: mo.area || '-',
          management_ip: ip || '-',
          connection_protocol: String(mo.protocol || 'telnet').toLowerCase(),
          connection_port: Number(mo.port || 23),
          status: mappedSt,
          last_connected_at: mo.lastSync || null,
          description: 'Dari Cek Pelanggan (klik Sinkron untuk simpan ke OLT Management)',
        });
      }
    });
    return combined;
  }

  function renderDashboard() {
    const st = state.stats || {};
    const mergedDevices = getMergedDevicesList();
    const mapsOlts = global.BNMModule?.getOltList ? global.BNMModule.getOltList() : [];
    let totalPon = 0;
    let totalOnu = 0;
    let onuOnline = 0;
    let onuOffline = 0;
    mapsOlts.forEach((o) => {
      totalPon += parseInt(o.ponCount || 0, 10) || 0;
      const onus = Array.isArray(o.onus) ? o.onus : [];
      totalOnu += onus.length;
      onus.forEach((u) => {
        if (/online|up|active/i.test(String(u.status || ''))) onuOnline += 1;
        else onuOffline += 1;
      });
    });

    const onlineCnt = mergedDevices.filter((d) => d.status === 'online').length;
    const offlineCnt = mergedDevices.filter((d) => d.status === 'offline').length;
    const unknownCnt = mergedDevices.length - onlineCnt - offlineCnt;

    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = String(v ?? 0); };
    set('om-kpi-total', mergedDevices.length);
    set('om-kpi-online', onlineCnt);
    set('om-kpi-offline', offlineCnt);
    set('om-kpi-unknown', unknownCnt);
    set('om-kpi-pops', Math.max(st.totalPop || 0, global.BNMModule?.getPopList ? global.BNMModule.getPopList().length : 0));
    set('om-kpi-pon-onu', `${totalPon} / ${totalOnu}`);
    set('om-kpi-onu-status', `${onuOnline} / ${onuOffline}`);
    set('om-kpi-brands-models', `${st.totalBrands || 0} / ${st.totalModels || 0} (${st.totalCommands || 0} CLI)`);
    set('om-kpi-commands', st.totalCommands || 0);
    set('om-kpi-sessions', st.activeSessionsCount || 0);

    const tbody = document.getElementById('om-dash-devices-tbody');
    if (!tbody) return;
    const canTerm = OMS.auth.hasPermission('olt_cli.terminal');
    tbody.innerHTML = mergedDevices.length === 0
      ? '<tr><td colspan="7" class="text-center text-muted">Belum ada perangkat OLT terdaftar.</td></tr>'
      : mergedDevices.map((d) => `
        <tr>
          <td><strong>${esc(d.device_name)}</strong>${d._source === 'cek_pelanggan' ? ' <span class="badge badge-info">Cek Pelanggan</span>' : ''}</td>
          <td>${esc(d.brand_name)} / ${esc(d.model_name)}</td>
          <td>${esc(d.pop_name || '-')}</td>
          <td><code>${esc(d.management_ip)}:${d.connection_port}</code> (${esc(String(d.connection_protocol || 'ssh').toUpperCase())})</td>
          <td>${statusBadge(d.status)}</td>
          <td class="text-sm text-muted">${esc(d.last_connected_at ? String(d.last_connected_at).slice(0, 16).replace('T', ' ') : 'Belum pernah')}</td>
          <td>
            <div class="btn-group">
              <button type="button" class="btn btn-xs btn-outline" onclick="OMS.router.navigate('maps-olt')">Cek Pelanggan</button>
              ${d.id && canTerm ? `<button type="button" class="btn btn-xs btn-outline" onclick="OltManagementModule.testDevice(${d.id})">Test</button>` : ''}
              ${d.id && canTerm ? `<button type="button" class="btn btn-xs btn-primary" onclick="OltManagementModule.openTerminalFor(${d.id})">CLI</button>` : ''}
            </div>
          </td>
        </tr>`).join('');
  }

  function renderDevices() {
    populateFilterSelects();
    const tbody = document.getElementById('om-devices-tbody');
    if (!tbody) return;
    const kw = (document.getElementById('om-dev-search')?.value || '').trim().toLowerCase();
    const brandF = document.getElementById('om-dev-brand-filter')?.value || 'ALL';
    const canManage = OMS.auth.hasPermission('olt_cli.manage_devices');
    const canTerm = OMS.auth.hasPermission('olt_cli.terminal');

    const rows = getMergedDevicesList().filter((d) => {
      if (brandF !== 'ALL' && String(d.brand_id || '') !== String(brandF)) return false;
      if (kw) {
        const hay = [d.device_name, d.management_ip, d.pop_name, d.brand_name, d.model_name].join(' ').toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });

    tbody.innerHTML = rows.length === 0
      ? '<tr><td colspan="7" class="text-center text-muted">Tidak ada perangkat OLT pada filter ini.</td></tr>'
      : rows.map((d) => `
        <tr>
          <td><strong>${esc(d.device_name)}</strong>${d._source === 'cek_pelanggan' ? ' <span class="badge badge-info">Cek Pelanggan</span>' : ''}${d.description ? `<div class="text-sm text-muted">${esc(d.description)}</div>` : ''}</td>
          <td>${esc(d.brand_name)} &bull; ${esc(d.model_name)}</td>
          <td>${esc(d.pop_name || '-')}</td>
          <td><code>${esc(d.management_ip)}</code></td>
          <td><span class="badge badge-info">${esc(String(d.connection_protocol || 'ssh').toUpperCase())}</span> :${d.connection_port}</td>
          <td>${statusBadge(d.status)}</td>
          <td>
            <div class="btn-group">
              ${d.id && canTerm ? `<button type="button" class="btn btn-xs btn-outline" onclick="OltManagementModule.testDevice(${d.id})">Test</button>` : ''}
              ${d.id && canTerm ? `<button type="button" class="btn btn-xs btn-primary" onclick="OltManagementModule.openTerminalFor(${d.id})">Terminal</button>` : ''}
              ${d.id && canManage ? `<button type="button" class="btn-icon-edit" onclick="OltManagementModule.openDeviceModal(${d.id})">Edit</button>` : ''}
              ${d.id && canManage ? `<button type="button" class="btn-icon-danger" onclick="OltManagementModule.deleteDevice(${d.id})">Hapus</button>` : ''}
              ${!d.id ? `<button type="button" class="btn btn-xs btn-outline" onclick="OMS.router.navigate('maps-olt')">Cek Pelanggan</button>` : ''}
            </div>
          </td>
        </tr>`).join('');
  }

  function getBrandSyncCli(brandIdOrName) {
    const raw = String(brandIdOrName || '').trim();
    if (!raw) return '';
    const byId = state.brands.find((b) => String(b.id) === raw);
    const byName = state.brands.find((b) =>
      String(b.name || '').trim().toLowerCase() === raw.toLowerCase() ||
      String(b.code || '').trim().toLowerCase() === raw.toLowerCase() ||
      raw.toLowerCase().includes(String(b.name || '').trim().toLowerCase())
    );
    const brandObj = byId || byName;
    if (brandObj?.default_sync_cli) return brandObj.default_sync_cli;

    const brandId = brandObj ? Number(brandObj.id) : null;
    const brandUp = (brandObj?.code || brandObj?.name || raw).toUpperCase();
    const rxCmd = state.commands.find((c) =>
      c.status === 'active' &&
      ((brandId && Number(c.brand_id) === brandId) ||
        String(c.brand_name || '').toUpperCase() === brandUp) &&
      /onu-rx|optical-diag|optical-info|optical-power|redaman|power/i.test(`${c.command_name} ${c.cli_command}`)
    );
    if (rxCmd?.cli_command) return rxCmd.cli_command;

    const preset = state.cliPresets.find((p) => brandUp.includes(p.key));
    return preset?.syncPonCli || '';
  }

  function updateDevCliPreview(brandId) {
    const el = document.getElementById('omDevCliPreview');
    if (!el) return;
    const bId = Number(brandId);
    const cmds = state.commands.filter((c) => Number(c.brand_id) === bId && c.status === 'active');
    const syncCli = getBrandSyncCli(bId);
    if (syncCli) {
      el.innerHTML = `<span class="badge badge-in">CLI Otomatis Tertanam</span> <strong>${cmds.length}</strong> CLI Library &bull; Sync PON: <code>${esc(syncCli)}</code>`;
    } else if (cmds.length > 0) {
      el.innerHTML = `<span class="badge badge-info">${cmds.length} CLI Library</span> tersedia untuk merek ini.`;
    } else {
      el.textContent = 'Belum ada CLI Library untuk merek ini (bisa ditambahkan pada menu Merek OLT atau CLI Library).';
    }
  }

  function renderBrands() {
    const tbody = document.getElementById('om-brands-tbody');
    if (!tbody) return;
    const canManage = OMS.auth.hasPermission('olt_cli.manage_brands');
    tbody.innerHTML = state.brands.length === 0
      ? '<tr><td colspan="6" class="text-center text-muted">Belum ada merek OLT.</td></tr>'
      : state.brands.map((b) => {
        const cliCnt = Number(b.cli_count || state.commands.filter((c) => Number(c.brand_id) === Number(b.id) && c.status === 'active').length);
        const syncCli = b.default_sync_cli || getBrandSyncCli(b.id);
        return `
        <tr>
          <td><strong>${esc(b.name)}</strong></td>
          <td><code>${esc(b.code)}</code></td>
          <td>${esc(b.manufacturer || '-')}</td>
          <td>
            ${esc(b.description || '-')}
            <div class="text-sm text-muted" style="margin-top:3px;">
              <span class="badge ${cliCnt > 0 ? 'badge-in' : 'badge-info'}">${cliCnt} CLI</span>
              ${syncCli ? `<code>${esc(syncCli)}</code>` : ''}
            </div>
          </td>
          <td>${statusBadge(b.status)}</td>
          <td>
            <div class="btn-group">
              ${canManage ? `<button type="button" class="btn-icon-edit" onclick="OltManagementModule.openBrandModal(${b.id})">Edit</button>` : ''}
              ${canManage ? `<button type="button" class="btn-icon-danger" onclick="OltManagementModule.deleteBrand(${b.id})">Hapus</button>` : ''}
            </div>
          </td>
        </tr>`;
      }).join('');
  }

  function renderModels() {
    populateFilterSelects();
    const tbody = document.getElementById('om-models-tbody');
    const fwTbody = document.getElementById('om-fw-tbody');
    const brandF = document.getElementById('om-model-brand-filter')?.value || 'ALL';
    const canManage = OMS.auth.hasPermission('olt_cli.manage_brands');

    const rows = state.models.filter((m) => brandF === 'ALL' || String(m.brand_id) === String(brandF));
    if (tbody) {
      tbody.innerHTML = rows.length === 0
        ? '<tr><td colspan="8" class="text-center text-muted">Belum ada model OLT.</td></tr>'
        : rows.map((m) => `
          <tr>
            <td>${esc(m.brand_name)}</td>
            <td><strong>${esc(m.model_name)}</strong></td>
            <td><code>${esc(m.model_code)}</code></td>
            <td>${esc(m.firmware_version || '-')}</td>
            <td><span class="badge badge-info">${esc(String(m.cli_access_type || 'ssh').toUpperCase())}</span></td>
            <td><code>${esc(m.default_prompt || '#')}</code></td>
            <td>${statusBadge(m.status)}</td>
            <td>
              <div class="btn-group">
                ${canManage ? `<button type="button" class="btn-icon-edit" onclick="OltManagementModule.openModelModal(${m.id})">Edit</button>` : ''}
                ${canManage ? `<button type="button" class="btn-icon-danger" onclick="OltManagementModule.deleteModel(${m.id})">Hapus</button>` : ''}
              </div>
            </td>
          </tr>`).join('');
    }

    if (fwTbody) {
      const mMap = new Map(state.models.map((m) => [Number(m.id), `${m.brand_name} ${m.model_name}`]));
      fwTbody.innerHTML = state.firmwareProfiles.length === 0
        ? '<tr><td colspan="5" class="text-center text-muted">Belum ada profil firmware khusus.</td></tr>'
        : state.firmwareProfiles.map((f) => `
          <tr>
            <td><strong>${esc(mMap.get(Number(f.model_id)) || '-')}</strong></td>
            <td><code>${esc(f.firmware_version)}</code></td>
            <td><code>${esc(f.prompt_pattern || '-')}</code></td>
            <td>${esc(f.compatibility_notes || '-')}</td>
            <td>${canManage ? `<button type="button" class="btn-icon-danger" onclick="OltManagementModule.deleteFirmware(${f.id})">Hapus</button>` : '-'}</td>
          </tr>`).join('');
    }
  }

  function renderCommands() {
    populateFilterSelects();
    const tbody = document.getElementById('om-commands-tbody');
    if (!tbody) return;
    const kw = (document.getElementById('om-cmd-search')?.value || '').trim().toLowerCase();
    const brandF = document.getElementById('om-cmd-brand-filter')?.value || 'ALL';
    const catF = document.getElementById('om-cmd-cat-filter')?.value || 'ALL';
    const canManage = OMS.auth.hasPermission('olt_cli.manage_commands');

    const rows = state.commands.filter((c) => {
      if (brandF !== 'ALL' && String(c.brand_id) !== String(brandF)) return false;
      if (catF !== 'ALL' && String(c.category_id || '') !== String(catF)) return false;
      if (kw) {
        const hay = [c.command_name, c.cli_command, c.brand_name, c.model_name, c.category_name].join(' ').toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });

    tbody.innerHTML = rows.length === 0
      ? '<tr><td colspan="7" class="text-center text-muted">Belum ada CLI Command pada filter ini. Klik "+ Tambah Command CLI" untuk menambahkan sintaks asli perangkat.</td></tr>'
      : rows.map((c) => `
        <tr>
          <td><strong>${esc(c.command_name)}</strong>${c.description ? `<div class="text-sm text-muted">${esc(c.description)}</div>` : ''}</td>
          <td>${esc(c.brand_name)} / ${esc(c.model_name)}</td>
          <td><span class="badge badge-info">${esc(c.category_name)}</span></td>
          <td><code style="font-size:12px;">${esc(c.cli_command)}</code></td>
          <td>v${c.version || 1} &bull; ${esc(c.permission_level || 'monitoring')}</td>
          <td>${statusBadge(c.status)}</td>
          <td>
            <div class="btn-group">
              ${canManage ? `<button type="button" class="btn-icon-edit" onclick="OltManagementModule.openCommandModal(${c.id})">Edit / Test</button>` : ''}
              ${canManage ? `<button type="button" class="btn-icon-danger" onclick="OltManagementModule.deleteCommand(${c.id})">Hapus</button>` : ''}
            </div>
          </td>
        </tr>`).join('');
  }

  function renderSettings() {
    const tbody = document.getElementById('om-categories-tbody');
    if (!tbody) return;
    tbody.innerHTML = state.categories.length === 0
      ? '<tr><td colspan="3" class="text-center text-muted">Belum ada kategori CLI.</td></tr>'
      : state.categories.map((c) => `
        <tr>
          <td><strong>${esc(c.category_name)}</strong></td>
          <td>${esc(c.description || '-')}</td>
          <td>${statusBadge(c.status)}</td>
        </tr>`).join('');
  }

  function renderLogs() {
    const kw = (document.getElementById('om-log-search')?.value || '').trim().toLowerCase();
    const execTbody = document.getElementById('om-exec-logs-tbody');
    const connTbody = document.getElementById('om-conn-logs-tbody');

    if (execTbody) {
      const rows = state.executionLogs.filter((l) => !kw || [l.device_name_snapshot, l.user_name_snapshot, l.executed_command, l.error_message].join(' ').toLowerCase().includes(kw));
      execTbody.innerHTML = rows.length === 0
        ? '<tr><td colspan="6" class="text-center text-muted">Belum ada log eksekusi CLI.</td></tr>'
        : rows.map((l) => `
          <tr>
            <td class="text-sm">${esc(String(l.executed_at || '').slice(0, 19).replace('T', ' '))}</td>
            <td><strong>${esc(l.device_name_snapshot || `ID:${l.device_id}`)}</strong></td>
            <td>${esc(l.user_name_snapshot || '-')}</td>
            <td><code>${esc(l.executed_command)}</code></td>
            <td>${statusBadge(l.execution_status)}</td>
            <td class="text-sm">${l.execution_duration || 0} ms</td>
          </tr>`).join('');
    }

    if (connTbody) {
      connTbody.innerHTML = state.connectionLogs.length === 0
        ? '<tr><td colspan="5" class="text-center text-muted">Belum ada log koneksi perangkat.</td></tr>'
        : state.connectionLogs.map((l) => `
          <tr>
            <td class="text-sm">${esc(String(l.connected_at || '').slice(0, 19).replace('T', ' '))}</td>
            <td><strong>${esc(l.device_name_snapshot || `ID:${l.device_id}`)}</strong></td>
            <td>${esc(l.user_name_snapshot || '-')}</td>
            <td>${statusBadge(l.connection_status)}</td>
            <td class="text-sm text-danger">${esc(l.error_message || '-')}</td>
          </tr>`).join('');
    }
  }

  // ==================== LIVE CLI TERMINAL ====================
  function appendTerminalLine(text, cls = '') {
    const screen = document.getElementById('om-term-screen');
    if (!screen) return;
    const div = document.createElement('div');
    if (cls) div.className = cls;
    div.textContent = String(text ?? '');
    screen.appendChild(div);
    screen.scrollTop = screen.scrollHeight;
  }

  function updateTerminalControls() {
    const connected = Boolean(state.currentSessionId);
    document.getElementById('btn-om-term-connect')?.classList.toggle('hidden', connected);
    document.getElementById('btn-om-term-disconnect')?.classList.toggle('hidden', !connected);
    const inp = document.getElementById('om-term-input');
    const execBtn = document.getElementById('btn-om-term-exec');
    const runLibBtn = document.getElementById('btn-om-term-run-lib');
    const promptEl = document.getElementById('om-term-prompt');
    const badge = document.getElementById('om-term-status-badge');

    if (inp) inp.disabled = !connected;
    if (execBtn) execBtn.disabled = !connected;
    if (runLibBtn) runLibBtn.disabled = !connected || !document.getElementById('om-term-cmd-select')?.value;
    if (promptEl) promptEl.textContent = connected ? (state.currentPrompt || '#') : 'disconnected>';
    if (badge) {
      badge.textContent = connected ? 'Connected' : 'Not Connected';
      badge.style.background = connected ? '#16a34a' : '#334155';
      badge.style.color = '#ffffff';
    }
  }

  function renderTerminalView() {
    const devSel = document.getElementById('om-term-device');
    if (devSel) {
      const prev = devSel.value || (state.currentDeviceId ? String(state.currentDeviceId) : '');
      devSel.innerHTML = '<option value="">-- Pilih Perangkat OLT --</option>' +
        state.devices.map((d) => `<option value="${d.id}">${esc(d.device_name)} (${esc(d.management_ip)}:${d.connection_port} ${esc(String(d.connection_protocol).toUpperCase())})</option>`).join('');
      if (prev) devSel.value = prev;
    }
    renderTerminalCommandDropdown();
    renderActiveSessionsList();
    updateTerminalControls();
  }

  function renderTerminalCommandDropdown() {
    const devId = Number(document.getElementById('om-term-device')?.value || state.currentDeviceId || 0);
    const dev = state.devices.find((d) => Number(d.id) === devId);
    const cmdSel = document.getElementById('om-term-cmd-select');
    if (!cmdSel) return;
    const cmds = state.commands.filter((c) => c.status === 'active' && (!dev || (Number(c.brand_id) === Number(dev.brand_id) && Number(c.model_id) === Number(dev.model_id))));
    cmdSel.innerHTML = '<option value="">-- Pilih Command Library --</option>' +
      cmds.map((c) => `<option value="${c.id}">[${esc(c.category_name)}] ${esc(c.command_name)}</option>`).join('');
    renderTerminalParamInputs();
  }

  function renderTerminalParamInputs() {
    const cmdId = Number(document.getElementById('om-term-cmd-select')?.value || 0);
    const wrap = document.getElementById('om-term-param-fields');
    const prevWrap = document.getElementById('om-term-cmd-preview-wrap');
    const prevEl = document.getElementById('om-term-cmd-preview');
    const cmd = state.commands.find((c) => Number(c.id) === cmdId);
    if (!wrap) return;
    if (!cmd) {
      wrap.innerHTML = '';
      prevWrap?.classList.add('hidden');
      updateTerminalControls();
      return;
    }

    const schema = Array.isArray(cmd.parameter_schema) ? cmd.parameter_schema : [];
    const placeholders = [...new Set(Array.from(String(cmd.cli_command || '').matchAll(/\{([A-Za-z0-9_.-]+)\}/g)).map((m) => m[1]))];
    const params = placeholders.map((name) => schema.find((p) => p.name === name) || { name, type: 'text', default: '', required: true });

    wrap.innerHTML = params.map((p) => `
      <div class="form-group" style="margin-bottom:8px;">
        <label style="font-size:12px;">${esc(p.name)} ${p.required !== false ? '*' : ''}</label>
        <input type="${p.type === 'number' ? 'number' : 'text'}" class="om-term-param-inp" data-param="${esc(p.name)}" value="${esc(p.default ?? '')}" placeholder="${esc(p.name)}" />
      </div>`).join('');

    const updatePreview = () => {
      let resolved = String(cmd.cli_command || '');
      wrap.querySelectorAll('.om-term-param-inp').forEach((inp) => {
        const k = inp.getAttribute('data-param');
        resolved = resolved.split(`{${k}}`).join(inp.value || `{${k}}`);
      });
      if (prevEl) prevEl.textContent = resolved;
    };
    wrap.querySelectorAll('.om-term-param-inp').forEach((inp) => inp.addEventListener('input', updatePreview));
    prevWrap?.classList.remove('hidden');
    updatePreview();
    updateTerminalControls();
  }

  function renderActiveSessionsList() {
    const cnt = document.getElementById('om-term-sessions-count');
    const list = document.getElementById('om-term-sessions-list');
    if (cnt) cnt.textContent = String(state.activeSessions.length);
    if (!list) return;
    list.innerHTML = state.activeSessions.length === 0
      ? '<span class="text-muted">Belum ada sesi aktif.</span>'
      : state.activeSessions.map((s) => `<div style="padding:4px 0;border-bottom:1px solid #f1f5f9;"><code>${esc(s.host)}:${s.port}</code> &bull; ${esc(s.prompt || '#')}</div>`).join('');
  }

  // ==================== MODALS ====================
  function populateBrandModelDropdowns(brandSelId, modelSelId, fwSelId, selectedBrand = '', selectedModel = '', selectedFw = '') {
    const bSel = document.getElementById(brandSelId);
    const mSel = document.getElementById(modelSelId);
    const fSel = fwSelId ? document.getElementById(fwSelId) : null;
    if (bSel) {
      bSel.innerHTML = '<option value="">-- Pilih Merek --</option>' +
        state.brands.filter((b) => b.status === 'active').map((b) => `<option value="${b.id}">${esc(b.name)}</option>`).join('');
      if (selectedBrand) bSel.value = String(selectedBrand);
    }
    const activeBrandId = Number(bSel?.value || selectedBrand || 0);
    if (mSel) {
      const models = state.models.filter((m) => (!activeBrandId || Number(m.brand_id) === activeBrandId));
      mSel.innerHTML = '<option value="">-- Pilih Model --</option>' +
        models.map((m) => `<option value="${m.id}">${esc(m.model_name)} (${esc(m.model_code)})</option>`).join('');
      if (selectedModel) mSel.value = String(selectedModel);
    }
    const activeModelId = Number(mSel?.value || selectedModel || 0);
    if (fSel) {
      const fws = state.firmwareProfiles.filter((f) => !activeModelId || Number(f.model_id) === activeModelId);
      fSel.innerHTML = '<option value="">-- Default / Semua --</option>' +
        fws.map((f) => `<option value="${f.id}">${esc(f.firmware_version)}</option>`).join('');
      if (selectedFw) fSel.value = String(selectedFw);
    }
  }

  function openBrandModal(id = null) {
    const item = id ? state.brands.find((b) => Number(b.id) === Number(id)) : null;
    document.getElementById('omBrandId').value = item ? item.id : '';
    document.getElementById('omBrandModalTitle').textContent = item ? 'Edit Merek OLT' : 'Tambah Merek OLT';
    document.getElementById('omBrandName').value = item?.name || '';
    document.getElementById('omBrandCode').value = item?.code || '';
    document.getElementById('omBrandMfg').value = item?.manufacturer || '';
    document.getElementById('omBrandStatus').value = item?.status || 'active';
    document.getElementById('omBrandDesc').value = item?.description || '';

    const presetSel = document.getElementById('omBrandCliPreset');
    if (presetSel) {
      presetSel.innerHTML = '<option value="">-- Custom / Manual --</option>' +
        state.cliPresets.map((p) => `<option value="${esc(p.key)}">${esc(p.label)}</option>`).join('');
      presetSel.value = '';
    }
    const existingModel = item ? state.models.find((m) => Number(m.brand_id) === Number(item.id)) : null;
    const syncCli = item ? (item.default_sync_cli || getBrandSyncCli(item.id)) : '';
    const onuCli = item ? (item.default_onu_cli || '') : '';
    const defModelEl = document.getElementById('omBrandDefaultModel');
    const syncEl = document.getElementById('omBrandCliSyncPon');
    const onuEl = document.getElementById('omBrandCliOnuList');
    const extraEl = document.getElementById('omBrandCliExtra');
    if (defModelEl) defModelEl.value = existingModel?.model_name || '';
    if (syncEl) syncEl.value = syncCli;
    if (onuEl) onuEl.value = onuCli;
    if (extraEl) extraEl.value = '';

    document.getElementById('omBrandModal')?.classList.remove('hidden');
  }

  function openModelModal(id = null) {
    const item = id ? state.models.find((m) => Number(m.id) === Number(id)) : null;
    populateBrandModelDropdowns('omModelBrand', '', '', item?.brand_id || '');
    document.getElementById('omModelId').value = item ? item.id : '';
    document.getElementById('omModelModalTitle').textContent = item ? 'Edit Model OLT' : 'Tambah Model OLT';
    document.getElementById('omModelName').value = item?.model_name || '';
    document.getElementById('omModelCode').value = item?.model_code || '';
    document.getElementById('omModelFw').value = item?.firmware_version || '';
    document.getElementById('omModelAccess').value = item?.cli_access_type || 'ssh';
    document.getElementById('omModelPrompt').value = item?.default_prompt || '#';
    document.getElementById('omModelStatus').value = item?.status || 'active';
    document.getElementById('omModelDesc').value = item?.description || '';
    document.getElementById('omModelModal')?.classList.remove('hidden');
  }

  function openFirmwareModal() {
    const sel = document.getElementById('omFwModel');
    if (sel) {
      sel.innerHTML = state.models.map((m) => `<option value="${m.id}">${esc(m.brand_name)} — ${esc(m.model_name)}</option>`).join('');
    }
    document.getElementById('omFirmwareForm')?.reset();
    document.getElementById('omFirmwareModal')?.classList.remove('hidden');
  }

  function openDeviceModal(id = null) {
    const item = id ? state.devices.find((d) => Number(d.id) === Number(id)) : null;
    populateBrandModelDropdowns('omDevBrand', 'omDevModel', 'omDevFwProfile', item?.brand_id || '', item?.model_id || '', item?.firmware_profile_id || '');
    const popDl = document.getElementById('omDevPopList');
    if (popDl && global.BNMModule?.getPopList) {
      popDl.innerHTML = global.BNMModule.getPopList().map((p) => `<option value="${esc(p.name || p.code)}">${esc(p.code || '')}</option>`).join('');
    }
    document.getElementById('omDeviceId').value = item ? item.id : '';
    document.getElementById('omDeviceModalTitle').textContent = item ? 'Edit Perangkat OLT' : 'Tambah Perangkat OLT';
    document.getElementById('omDevName').value = item?.device_name || '';
    document.getElementById('omDevPop').value = item?.pop_name || '';
    document.getElementById('omDevIp').value = item?.management_ip || '';
    document.getElementById('omDevProtocol').value = item?.connection_protocol || 'ssh';
    document.getElementById('omDevPort').value = item?.connection_port || 22;
    document.getElementById('omDevUser').value = item?.username || '';
    document.getElementById('omDevPass').value = '';
    document.getElementById('omDevDesc').value = item?.description || '';
    updateDevCliPreview(document.getElementById('omDevBrand')?.value || item?.brand_id || '');
    document.getElementById('omDeviceModal')?.classList.remove('hidden');
  }

  function openCommandModal(id = null) {
    const item = id ? state.commands.find((c) => Number(c.id) === Number(id)) : null;
    populateBrandModelDropdowns('omCmdBrand', 'omCmdModel', 'omCmdFw', item?.brand_id || '', item?.model_id || '', item?.firmware_profile_id || '');
    const catSel = document.getElementById('omCmdCategory');
    if (catSel) {
      catSel.innerHTML = state.categories.map((c) => `<option value="${c.id}">${esc(c.category_name)}</option>`).join('');
      if (item?.category_id) catSel.value = String(item.category_id);
    }
    const testSel = document.getElementById('omCmdTestDevice');
    if (testSel) {
      testSel.innerHTML = '<option value="">-- Pilih OLT Pengujian --</option>' +
        state.devices.map((d) => `<option value="${d.id}">${esc(d.device_name)} (${esc(d.management_ip)})</option>`).join('');
    }
    document.getElementById('omCmdId').value = item ? item.id : '';
    document.getElementById('omCommandModalTitle').textContent = item ? 'Edit / Test CLI Command' : 'Tambah CLI Command';
    document.getElementById('omCmdName').value = item?.command_name || '';
    document.getElementById('omCmdSyntax').value = item?.cli_command || '';
    document.getElementById('omCmdMode').value = item?.required_mode || 'privileged';
    document.getElementById('omCmdTimeout').value = item?.timeout || 15000;
    document.getElementById('omCmdPerm').value = item?.permission_level || 'monitoring';
    document.getElementById('omCmdStatus').value = item?.status || 'active';
    document.getElementById('omCmdParamsJson').value = JSON.stringify(item?.parameter_schema || [], null, 0);
    document.getElementById('omCmdDesc').value = item?.description || '';
    document.getElementById('omCmdSaveVersion').checked = false;
    document.getElementById('omCmdSaveVersionWrap')?.classList.toggle('hidden', !item);
    const outEl = document.getElementById('omCmdTestOutput');
    if (outEl) { outEl.textContent = ''; outEl.classList.add('hidden'); }
    document.getElementById('omCommandModal')?.classList.remove('hidden');
  }

  async function openPipelineModal(deviceId = null) {
    await fetchBootstrap(!state.loaded);
    state.pipelineDetectedSlots = [];
    state.pipelineValidated = false;

    const devSel = document.getElementById('omPipeDevice');
    if (devSel) {
      devSel.innerHTML = '<option value="">-- Input Manual di Bawah --</option>' +
        state.devices.map((d) => `<option value="${d.id}">${esc(d.device_name)} (${esc(d.management_ip)}:${d.connection_port} ${esc(String(d.connection_protocol).toUpperCase())})</option>`).join('');
      if (deviceId) devSel.value = String(deviceId);
    }
    populateBrandModelDropdowns('omPipeBrand', 'omPipeModel', '', '', '');
    syncPipelineDeviceFields();

    const detEl = document.getElementById('omPipeDetectResult');
    if (detEl) detEl.innerHTML = 'Klik "Deteksi Perangkat OLT" untuk memeriksa vendor, model, firmware, slot board, dan kondisi perangkat secara langsung.';
    const valEl = document.getElementById('omPipeValidateResult');
    if (valEl) valEl.innerHTML = 'Belum divalidasi. Klik "Validasi CLI" sebelum mengeksekusi ke perangkat OLT.';
    const execEl = document.getElementById('omPipeExecResult');
    if (execEl) execEl.innerHTML = 'Hasil eksekusi &amp; verifikasi perangkat akan tampil di sini.';
    const cmdTa = document.getElementById('omPipeCommandsText');
    if (cmdTa) cmdTa.value = '';
    const chk = document.getElementById('omPipeApproveChk');
    if (chk) chk.checked = false;
    updatePipelineExecButton();

    document.getElementById('omPipelineModal')?.classList.remove('hidden');
  }

  function syncPipelineDeviceFields() {
    const devId = Number(document.getElementById('omPipeDevice')?.value || 0);
    const dev = state.devices.find((d) => Number(d.id) === devId);
    if (!dev) return;
    document.getElementById('omPipeIp').value = dev.management_ip || '';
    document.getElementById('omPipeProto').value = dev.connection_protocol || 'telnet';
    document.getElementById('omPipePort').value = dev.connection_port || 23;
    populateBrandModelDropdowns('omPipeBrand', 'omPipeModel', '', dev.brand_id || '', dev.model_id || '');
  }

  function updatePipelineExecButton() {
    const btn = document.getElementById('btn-om-pipe-execute');
    const approved = Boolean(document.getElementById('omPipeApproveChk')?.checked);
    if (btn) btn.disabled = !(state.pipelineValidated && approved);
  }

  function getPipelineTargetPayload() {
    const devId = document.getElementById('omPipeDevice')?.value || '';
    const brandId = document.getElementById('omPipeBrand')?.value || '';
    const modelId = document.getElementById('omPipeModel')?.value || '';
    const brandObj = state.brands.find((b) => String(b.id) === String(brandId));
    const modelObj = state.models.find((m) => String(m.id) === String(modelId));
    return {
      device_id: devId ? Number(devId) : null,
      management_ip: document.getElementById('omPipeIp')?.value.trim() || '',
      connection_protocol: document.getElementById('omPipeProto')?.value || 'telnet',
      connection_port: parseInt(document.getElementById('omPipePort')?.value || '23', 10),
      brand_id: brandId ? Number(brandId) : null,
      model_id: modelId ? Number(modelId) : null,
      brand_name: brandObj?.name || '',
      model_name: modelObj?.model_name || '',
      username: document.getElementById('omPipeUser')?.value.trim() || '',
      password: document.getElementById('omPipePass')?.value || '',
      params: {
        FRAME: document.getElementById('omPipeFrame')?.value || '1',
        SLOT: document.getElementById('omPipeSlot')?.value || '2',
        PON: document.getElementById('omPipePon')?.value || '1',
        PORT: document.getElementById('omPipePon')?.value || '1',
        VLAN: document.getElementById('omPipeVlan')?.value || '',
      },
    };
  }

  // ==================== EVENT BINDINGS ====================
  function bindEvents() {
    if (state.initialized) return;
    state.initialized = true;

    document.getElementById('btn-om-dash-refresh')?.addEventListener('click', async () => {
      await fetchBootstrap(true);
      renderDashboard();
      toast('Status OLT diperbarui.');
    });

    document.getElementById('btn-om-add-brand')?.addEventListener('click', () => openBrandModal(null));
    document.getElementById('btn-om-add-model')?.addEventListener('click', () => openModelModal(null));
    document.getElementById('btn-om-add-fw')?.addEventListener('click', () => openFirmwareModal());
    document.getElementById('btn-om-add-device')?.addEventListener('click', () => openDeviceModal(null));
    document.getElementById('btn-om-sync-from-maps')?.addEventListener('click', async () => {
      if (!global.BNMModule?.ensureLoaded) return toast('Modul Integrasi OLT belum siap.', 'error');
      await global.BNMModule.ensureLoaded();
      const mapsOlts = global.BNMModule.getOltList ? global.BNMModule.getOltList() : [];
      if (mapsOlts.length === 0) return toast('Belum ada perangkat OLT di Integrasi OLT untuk disinkronkan.', 'error');

      let imported = 0;
      let lastErr = '';
      for (const mo of mapsOlts) {
        try {
          const host = String(mo.host || mo.ip || '').trim();
          const name = String(mo.name || '').trim();
          if (!name || !host) continue;
          const already = state.devices.some((d) =>
            String(d.management_ip || '').trim() === host ||
            String(d.device_name || '').trim().toLowerCase() === name.toLowerCase()
          );
          if (already) continue;

          const brandGuess = String(mo.brand || 'Hioso').trim();
          let brand = state.brands.find((b) => b.name.toLowerCase() === brandGuess.toLowerCase() || b.code.toLowerCase() === brandGuess.toLowerCase());
          if (!brand) {
            const bRes = await OMS.api.apiFetch('/api/olt-management/brands', {
              method: 'POST',
              body: JSON.stringify({ name: brandGuess, code: brandGuess.toUpperCase().replace(/\s+/g, '_') }),
            });
            brand = bRes.brand;
            state.brands.push(brand);
          }
          let model = state.models.find((m) => Number(m.brand_id) === Number(brand.id));
          if (!model) {
            const mName = String(mo.model || `${brand.name} Standard`).trim();
            const mRes = await OMS.api.apiFetch('/api/olt-management/models', {
              method: 'POST',
              body: JSON.stringify({ brand_id: brand.id, model_name: mName, model_code: mName.toUpperCase().replace(/\s+/g, '_'), cli_access_type: 'ssh_telnet' }),
            });
            model = mRes.model;
            state.models.push(model);
          }
          await OMS.api.apiFetch('/api/olt-management/devices', {
            method: 'POST',
            body: JSON.stringify({
              device_name: name,
              brand_id: brand.id,
              model_id: model.id,
              pop_name: mo.area || '',
              management_ip: host,
              connection_protocol: String(mo.protocol || 'telnet').toLowerCase() === 'ssh' ? 'ssh' : 'telnet',
              connection_port: Number(mo.port || 23),
              username: mo.username || '',
              password: mo.password || '',
              description: 'Disinkronkan dari Cek Pelanggan',
            }),
          });
          imported += 1;
        } catch (err) {
          lastErr = err.message || 'Gagal menyinkronkan perangkat';
        }
      }
      await fetchBootstrap(true);
      renderDevices();
      renderDashboard();
      if (lastErr && imported === 0) toast(lastErr, 'error');
      else toast(imported > 0 ? `${imported} perangkat OLT berhasil disinkronkan!` : 'Seluruh perangkat OLT sudah tersinkronisasi.');
    });
    document.getElementById('btn-om-add-cmd')?.addEventListener('click', () => openCommandModal(null));
    ['btn-om-open-pipeline-dash', 'btn-om-open-pipeline-dev', 'btn-om-open-pipeline-maps'].forEach((id) => {
      document.getElementById(id)?.addEventListener('click', () => openPipelineModal(null));
    });
    const pipeModal = document.getElementById('omPipelineModal');
    document.getElementById('btnCloseOmPipelineModal')?.addEventListener('click', () => pipeModal?.classList.add('hidden'));
    pipeModal?.addEventListener('click', (e) => { if (e.target === pipeModal) pipeModal.classList.add('hidden'); });
    document.getElementById('omPipeDevice')?.addEventListener('change', syncPipelineDeviceFields);
    document.getElementById('omPipeBrand')?.addEventListener('change', () => populateBrandModelDropdowns('omPipeBrand', 'omPipeModel', '', document.getElementById('omPipeBrand').value));
    document.getElementById('omPipeProto')?.addEventListener('change', (e) => {
      const pEl = document.getElementById('omPipePort');
      if (pEl) pEl.value = e.target.value === 'ssh' ? 22 : 23;
    });
    document.getElementById('omPipeCommandsText')?.addEventListener('input', () => {
      state.pipelineValidated = false;
      updatePipelineExecButton();
    });
    document.getElementById('omPipeApproveChk')?.addEventListener('change', updatePipelineExecButton);

    // Stage 2: OLT Detection
    document.getElementById('btn-om-pipe-detect')?.addEventListener('click', async () => {
      const resEl = document.getElementById('omPipeDetectResult');
      const btn = document.getElementById('btn-om-pipe-detect');
      const payload = getPipelineTargetPayload();
      if (!payload.device_id && !payload.management_ip) return toast('Pilih perangkat OLT atau isi IP Address terlebih dahulu.', 'error');
      if (btn) btn.disabled = true;
      if (resEl) resEl.innerHTML = 'Menghubungkan ke perangkat OLT fisik & mendeteksi vendor/model/firmware...';
      try {
        const r = await OMS.api.apiFetch('/api/olt-management/pipeline/detect', { method: 'POST', body: JSON.stringify(payload) });
        state.pipelineDetectedSlots = Array.isArray(r.detectedSlots) ? r.detectedSlots : [];
        const firstGpon = state.pipelineDetectedSlots.find((s) => /GTGO|GTGH|GPON|EPON/i.test(s.cardType));
        if (firstGpon && document.getElementById('omPipeSlot')) {
          document.getElementById('omPipeSlot').value = firstGpon.slot;
        }
        const slotsTxt = state.pipelineDetectedSlots.length > 0
          ? state.pipelineDetectedSlots.map((s) => `Slot ${s.slot}: ${s.cardType} (${s.status})`).join(' • ')
          : 'Tidak ada daftar slot terdeteksi';
        if (resEl) {
          resEl.innerHTML = `
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:6px;">
              <div><strong>Kondisi:</strong> <span class="badge badge-in">${esc(r.condition)} (${r.latencyMs}ms)</span></div>
              <div><strong>Vendor:</strong> ${esc(r.detectedVendor)}</div>
              <div><strong>Model:</strong> ${esc(r.detectedModel)}</div>
              <div><strong>Firmware:</strong> <code>${esc(r.detectedFirmware)}</code></div>
              <div><strong>Prompt:</strong> <code>${esc(r.prompt)}</code></div>
            </div>
            <div style="margin-top:6px;"><strong>Board / Slot:</strong> ${esc(slotsTxt)}</div>`;
        }
        toast(`Deteksi berhasil: ${r.detectedVendor} ${r.detectedModel}`);
      } catch (err) {
        if (resEl) resEl.innerHTML = `<span class="text-danger">Gagal deteksi: ${esc(err.message)}</span>`;
        toast(err.message, 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    // Stage 3: Configuration Engine
    document.getElementById('btn-om-pipe-generate')?.addEventListener('click', async () => {
      const payload = getPipelineTargetPayload();
      payload.mode = document.getElementById('omPipeMode')?.value || 'sync_pon_rx';
      try {
        const r = await OMS.api.apiFetch('/api/olt-management/pipeline/generate', { method: 'POST', body: JSON.stringify(payload) });
        const lines = (r.commands || []).map((c) => c.resolved_command).filter(Boolean);
        const ta = document.getElementById('omPipeCommandsText');
        if (ta) {
          ta.value = lines.length > 0
            ? lines.join('\n')
            : `show pon power onu-rx gpon-olt_${payload.params.FRAME}/${payload.params.SLOT}/${payload.params.PON}\nshow gpon onu baseinfo gpon-olt_${payload.params.FRAME}/${payload.params.SLOT}/${payload.params.PON}`;
        }
        state.pipelineValidated = false;
        updatePipelineExecButton();
        toast(`${lines.length || 2} perintah CLI berhasil digenerate. Lanjutkan ke Tahap 4 (Validasi CLI).`);
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // Stage 4: CLI Validation
    document.getElementById('btn-om-pipe-validate')?.addEventListener('click', async () => {
      const payload = getPipelineTargetPayload();
      const commands = (document.getElementById('omPipeCommandsText')?.value || '').split('\n').map((s) => s.trim()).filter(Boolean);
      const valEl = document.getElementById('omPipeValidateResult');
      try {
        const r = await OMS.api.apiFetch('/api/olt-management/pipeline/validate', {
          method: 'POST',
          body: JSON.stringify({ commands, params: payload.params, detectedSlots: state.pipelineDetectedSlots }),
        });
        state.pipelineValidated = Boolean(r.valid);
        updatePipelineExecButton();
        const badgeFor = (st) => st === 'pass' ? '<span class="badge badge-in">PASS</span>' : st === 'warn' ? '<span class="badge badge-info">WARN</span>' : '<span class="badge badge-out">FAIL</span>';
        if (valEl) {
          valEl.innerHTML = (r.checks || []).map((c) => `<div style="margin-bottom:4px;">${badgeFor(c.status)} <strong>${esc(c.label)}:</strong> ${esc(c.detail)}</div>`).join('') +
            (r.errors?.length ? `<div class="text-danger" style="margin-top:6px;"><strong>Error:</strong> ${esc(r.errors.join(' | '))}</div>` : '') +
            (r.warnings?.length ? `<div style="color:#b45309;margin-top:4px;"><strong>Peringatan:</strong> ${esc(r.warnings.join(' | '))}</div>` : '');
        }
        toast(r.valid ? 'Validasi CLI LULUS! Centang persetujuan operator untuk eksekusi.' : 'Validasi CLI menemukan error.', r.valid ? 'success' : 'error');
      } catch (err) {
        state.pipelineValidated = false;
        updatePipelineExecButton();
        if (valEl) valEl.innerHTML = `<span class="text-danger">${esc(err.message)}</span>`;
        toast(err.message, 'error');
      }
    });

    // Stage 5: Execution & Verification
    document.getElementById('btn-om-pipe-execute')?.addEventListener('click', async () => {
      const payload = getPipelineTargetPayload();
      const commands = (document.getElementById('omPipeCommandsText')?.value || '').split('\n').map((s) => s.trim()).filter(Boolean);
      const approved = Boolean(document.getElementById('omPipeApproveChk')?.checked);
      const execEl = document.getElementById('omPipeExecResult');
      const btn = document.getElementById('btn-om-pipe-execute');
      if (!approved) return toast('Centang persetujuan operator terlebih dahulu.', 'error');
      if (btn) btn.disabled = true;
      if (execEl) execEl.innerHTML = 'Mengeksekusi perintah CLI pada perangkat OLT fisik & memverifikasi hasil...';
      try {
        const r = await OMS.api.apiFetch('/api/olt-management/pipeline/execute', {
          method: 'POST',
          body: JSON.stringify({ ...payload, commands, detectedSlots: state.pipelineDetectedSlots, operator_approved: true }),
        });
        const onus = Array.isArray(r.parsedOnus) ? r.parsedOnus : [];
        if (execEl) {
          execEl.innerHTML = `
            <div style="margin-bottom:8px;">
              <strong>Status Verifikasi:</strong> ${r.verified ? '<span class="badge badge-in">TERVERIFIKASI OK</span>' : '<span class="badge badge-out">ADA PERINGATAN/ERROR OLT</span>'}
              &bull; <strong>ONU Terbaca:</strong> ${onus.length}
            </div>
            ${(r.results || []).map((x) => `
              <div style="margin-bottom:8px;">
                <div class="text-sm"><code>&gt; ${esc(x.command)}</code> (${x.durationMs}ms) ${statusBadge(x.status)}</div>
                <pre style="background:#020617;color:#e2e8f0;padding:8px;border-radius:6px;max-height:150px;overflow:auto;font-size:11.5px;margin:4px 0 0;">${esc(x.output || x.error || '(kosong)')}</pre>
              </div>`).join('')}`;
        }
        toast(r.verified ? `Eksekusi & verifikasi selesai (${onus.length} ONU terbaca)!` : 'Eksekusi selesai dengan peringatan dari perangkat OLT.', r.verified ? 'success' : 'error');
        await fetchBootstrap(true);
        renderDashboard();
      } catch (err) {
        if (execEl) execEl.innerHTML = `<span class="text-danger">Eksekusi gagal: ${esc(err.message)}</span>`;
        toast(err.message, 'error');
      } finally {
        updatePipelineExecButton();
      }
    });

    ['om-dev-search', 'om-dev-brand-filter'].forEach((id) => {
      document.getElementById(id)?.addEventListener('input', renderDevices);
      document.getElementById(id)?.addEventListener('change', renderDevices);
    });
    document.getElementById('om-model-brand-filter')?.addEventListener('change', renderModels);
    ['om-cmd-search', 'om-cmd-brand-filter', 'om-cmd-cat-filter'].forEach((id) => {
      document.getElementById(id)?.addEventListener('input', renderCommands);
      document.getElementById(id)?.addEventListener('change', renderCommands);
    });
    document.getElementById('om-log-search')?.addEventListener('input', renderLogs);

    document.getElementById('omDevBrand')?.addEventListener('change', () => {
      const bId = document.getElementById('omDevBrand').value;
      populateBrandModelDropdowns('omDevBrand', 'omDevModel', 'omDevFwProfile', bId);
      updateDevCliPreview(bId);
    });
    document.getElementById('omBrandCliPreset')?.addEventListener('change', (e) => {
      const key = String(e.target.value || '').trim().toUpperCase();
      const preset = state.cliPresets.find((p) => p.key === key);
      if (!preset) return;
      const defModelEl = document.getElementById('omBrandDefaultModel');
      const syncEl = document.getElementById('omBrandCliSyncPon');
      const onuEl = document.getElementById('omBrandCliOnuList');
      if (defModelEl && preset.defaultModel?.model_name) defModelEl.value = preset.defaultModel.model_name;
      if (syncEl && preset.syncPonCli) syncEl.value = preset.syncPonCli;
      if (onuEl && preset.onuListCli) onuEl.value = preset.onuListCli;
    });
    document.getElementById('omDevModel')?.addEventListener('change', () => populateBrandModelDropdowns('omDevBrand', 'omDevModel', 'omDevFwProfile', document.getElementById('omDevBrand').value, document.getElementById('omDevModel').value));
    document.getElementById('omDevProtocol')?.addEventListener('change', (e) => {
      const portEl = document.getElementById('omDevPort');
      if (portEl) portEl.value = e.target.value === 'snmp' ? 161 : e.target.value === 'telnet' ? 23 : 22;
    });
    document.getElementById('omCmdBrand')?.addEventListener('change', () => populateBrandModelDropdowns('omCmdBrand', 'omCmdModel', 'omCmdFw', document.getElementById('omCmdBrand').value));
    document.getElementById('omCmdModel')?.addEventListener('change', () => populateBrandModelDropdowns('omCmdBrand', 'omCmdModel', 'omCmdFw', document.getElementById('omCmdBrand').value, document.getElementById('omCmdModel').value));

    // Close modals
    [
      ['omBrandModal', 'btnCloseOmBrandModal', 'btnCancelOmBrandModal'],
      ['omModelModal', 'btnCloseOmModelModal', 'btnCancelOmModelModal'],
      ['omFirmwareModal', 'btnCloseOmFwModal', 'btnCancelOmFwModal'],
      ['omDeviceModal', 'btnCloseOmDeviceModal', 'btnCancelOmDeviceModal'],
      ['omCommandModal', 'btnCloseOmCmdModal', 'btnCancelOmCmdModal'],
    ].forEach(([mId, closeId, cancelId]) => {
      const mEl = document.getElementById(mId);
      const hide = () => mEl?.classList.add('hidden');
      document.getElementById(closeId)?.addEventListener('click', hide);
      document.getElementById(cancelId)?.addEventListener('click', hide);
      mEl?.addEventListener('click', (e) => { if (e.target === mEl) hide(); });
    });

    // Submit Brand
    document.getElementById('omBrandForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('omBrandId')?.value;
      const payload = {
        name: document.getElementById('omBrandName').value.trim(),
        code: document.getElementById('omBrandCode').value.trim(),
        manufacturer: document.getElementById('omBrandMfg').value.trim(),
        status: document.getElementById('omBrandStatus').value,
        description: document.getElementById('omBrandDesc').value.trim(),
        cli_library: {
          preset: document.getElementById('omBrandCliPreset')?.value || '',
          default_model_name: document.getElementById('omBrandDefaultModel')?.value.trim() || '',
          cli_sync_pon: document.getElementById('omBrandCliSyncPon')?.value.trim() || '',
          cli_onu_list: document.getElementById('omBrandCliOnuList')?.value.trim() || '',
          extra_commands: document.getElementById('omBrandCliExtra')?.value || '',
        },
      };
      try {
        const res = await OMS.api.apiFetch(id ? `/api/olt-management/brands/${id}` : '/api/olt-management/brands', { method: id ? 'PUT' : 'POST', body: JSON.stringify(payload) });
        document.getElementById('omBrandModal')?.classList.add('hidden');
        await fetchBootstrap(true);
        renderBrands();
        renderModels();
        renderCommands();
        renderDashboard();
        toast(`Merek OLT berhasil disimpan${res?.cliSeededCount ? ` (+${res.cliSeededCount} CLI Library)` : ''}.`);
      } catch (err) { toast(err.message, 'error'); }
    });

    // Submit Model
    document.getElementById('omModelForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('omModelId')?.value;
      const payload = {
        brand_id: Number(document.getElementById('omModelBrand').value),
        model_name: document.getElementById('omModelName').value.trim(),
        model_code: document.getElementById('omModelCode').value.trim(),
        firmware_version: document.getElementById('omModelFw').value.trim(),
        cli_access_type: document.getElementById('omModelAccess').value,
        default_prompt: document.getElementById('omModelPrompt').value.trim(),
        status: document.getElementById('omModelStatus').value,
        description: document.getElementById('omModelDesc').value.trim(),
      };
      try {
        await OMS.api.apiFetch(id ? `/api/olt-management/models/${id}` : '/api/olt-management/models', { method: id ? 'PUT' : 'POST', body: JSON.stringify(payload) });
        document.getElementById('omModelModal')?.classList.add('hidden');
        await fetchBootstrap(true);
        renderModels();
        toast('Model OLT berhasil disimpan.');
      } catch (err) { toast(err.message, 'error'); }
    });

    // Submit Firmware Profile
    document.getElementById('omFirmwareForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        model_id: Number(document.getElementById('omFwModel').value),
        firmware_version: document.getElementById('omFwVersion').value.trim(),
        prompt_pattern: document.getElementById('omFwPrompt').value.trim(),
        compatibility_notes: document.getElementById('omFwNotes').value.trim(),
      };
      try {
        await OMS.api.apiFetch('/api/olt-management/firmware-profiles', { method: 'POST', body: JSON.stringify(payload) });
        document.getElementById('omFirmwareModal')?.classList.add('hidden');
        await fetchBootstrap(true);
        renderModels();
        toast('Profil firmware CLI disimpan.');
      } catch (err) { toast(err.message, 'error'); }
    });

    // Submit Device
    document.getElementById('omDeviceForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('omDeviceId')?.value;
      const payload = {
        device_name: document.getElementById('omDevName').value.trim(),
        pop_name: document.getElementById('omDevPop').value.trim(),
        brand_id: Number(document.getElementById('omDevBrand').value),
        model_id: Number(document.getElementById('omDevModel').value),
        firmware_profile_id: document.getElementById('omDevFwProfile').value || null,
        management_ip: document.getElementById('omDevIp').value.trim(),
        connection_protocol: document.getElementById('omDevProtocol').value,
        connection_port: parseInt(document.getElementById('omDevPort').value || '22', 10),
        username: document.getElementById('omDevUser').value.trim(),
        password: document.getElementById('omDevPass').value,
        description: document.getElementById('omDevDesc').value.trim(),
      };
      try {
        await OMS.api.apiFetch(id ? `/api/olt-management/devices/${id}` : '/api/olt-management/devices', { method: id ? 'PUT' : 'POST', body: JSON.stringify(payload) });
        const brandObj = state.brands.find((b) => Number(b.id) === Number(payload.brand_id));
        const modelObj = state.models.find((m) => Number(m.id) === Number(payload.model_id));
        global.BNMModule?.registerOrSyncOltFromMgmt?.({
          ...payload,
          brand_name: brandObj?.name || '',
          model_name: modelObj?.model_name || '',
          customPonCli: getBrandSyncCli(payload.brand_id),
        });
        document.getElementById('omDeviceModal')?.classList.add('hidden');
        await fetchBootstrap(true);
        renderDevices();
        renderDashboard();
        toast('Perangkat OLT berhasil disimpan & disinkronkan dengan Integrasi OLT.');
      } catch (err) { toast(err.message, 'error'); }
    });

    // Submit CLI Command
    document.getElementById('omCommandForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('omCmdId')?.value;
      let paramSchema = [];
      try {
        const rawJson = (document.getElementById('omCmdParamsJson').value || '[]').trim();
        paramSchema = rawJson ? JSON.parse(rawJson) : [];
      } catch (_) {
        return toast('Format JSON Parameter Dinamis tidak valid.', 'error');
      }
      const payload = {
        command_name: document.getElementById('omCmdName').value.trim(),
        category_id: document.getElementById('omCmdCategory').value || null,
        brand_id: Number(document.getElementById('omCmdBrand').value),
        model_id: Number(document.getElementById('omCmdModel').value),
        firmware_profile_id: document.getElementById('omCmdFw').value || null,
        cli_command: document.getElementById('omCmdSyntax').value, // verbatim!
        required_mode: document.getElementById('omCmdMode').value.trim(),
        timeout: parseInt(document.getElementById('omCmdTimeout').value || '15000', 10),
        permission_level: document.getElementById('omCmdPerm').value,
        status: document.getElementById('omCmdStatus').value,
        parameter_schema: paramSchema,
        description: document.getElementById('omCmdDesc').value.trim(),
        save_as_version: Boolean(document.getElementById('omCmdSaveVersion')?.checked),
      };
      try {
        await OMS.api.apiFetch(id ? `/api/olt-management/commands/${id}` : '/api/olt-management/commands', { method: id ? 'PUT' : 'POST', body: JSON.stringify(payload) });
        document.getElementById('omCommandModal')?.classList.add('hidden');
        await fetchBootstrap(true);
        renderCommands();
        toast('Command CLI berhasil disimpan.');
      } catch (err) { toast(err.message, 'error'); }
    });

    // CLI Command Tester button
    document.getElementById('btn-om-test-cmd')?.addEventListener('click', async () => {
      const devId = Number(document.getElementById('omCmdTestDevice')?.value || 0);
      const cliCmd = document.getElementById('omCmdSyntax')?.value || '';
      const outEl = document.getElementById('omCmdTestOutput');
      if (!devId) return toast('Pilih perangkat OLT pengujian terlebih dahulu.', 'error');
      if (!cliCmd.trim()) return toast('Isi sintaks CLI terlebih dahulu.', 'error');
      let paramSchema = [];
      try { paramSchema = JSON.parse((document.getElementById('omCmdParamsJson').value || '[]').trim() || '[]'); } catch (_) {}
      if (outEl) { outEl.classList.remove('hidden'); outEl.textContent = 'Menghubungkan ke OLT fisik & menjalankan command...'; }
      try {
        const res = await OMS.api.apiFetch('/api/olt-management/tester/run', {
          method: 'POST',
          body: JSON.stringify({ device_id: devId, cli_command: cliCmd, parameter_schema: paramSchema }),
        });
        if (outEl) outEl.textContent = `[${res.deviceName} | ${res.durationMs}ms]\n> ${res.executed_command}\n${res.output || '(tidak ada output)'}`;
        toast('Pengujian command selesai.');
      } catch (err) {
        if (outEl) outEl.textContent = `ERROR: ${err.message}`;
        toast(err.message, 'error');
      }
    });

    // Add CLI Category
    document.getElementById('om-add-cat-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await OMS.api.apiFetch('/api/olt-management/categories', {
          method: 'POST',
          body: JSON.stringify({
            category_name: document.getElementById('om-new-cat-name').value.trim(),
            description: document.getElementById('om-new-cat-desc').value.trim(),
          }),
        });
        document.getElementById('om-new-cat-name').value = '';
        document.getElementById('om-new-cat-desc').value = '';
        await fetchBootstrap(true);
        renderSettings();
        toast('Kategori CLI ditambahkan.');
      } catch (err) { toast(err.message, 'error'); }
    });

    // Live Terminal events
    document.getElementById('om-term-device')?.addEventListener('change', renderTerminalCommandDropdown);
    document.getElementById('om-term-cmd-select')?.addEventListener('change', renderTerminalParamInputs);

    document.getElementById('btn-om-term-connect')?.addEventListener('click', async () => {
      const devId = Number(document.getElementById('om-term-device')?.value || 0);
      if (!devId) return toast('Pilih perangkat OLT terlebih dahulu.', 'error');
      const btn = document.getElementById('btn-om-term-connect');
      if (btn) btn.disabled = true;
      appendTerminalLine(`[${new Date().toLocaleTimeString()}] Membuka koneksi CLI asli ke perangkat...`, 'olt-term-line-sys');
      try {
        const res = await OMS.api.apiFetch('/api/olt-management/sessions/connect', {
          method: 'POST',
          body: JSON.stringify({ device_id: devId }),
        });
        state.currentSessionId = res.sessionId;
        state.currentConnectionLogId = res.connectionLogId;
        state.currentDeviceId = devId;
        state.currentPrompt = res.prompt || '#';
        if (res.banner) appendTerminalLine(res.banner);
        appendTerminalLine(`[${new Date().toLocaleTimeString()}] Terhubung ke ${res.deviceName} (${res.managementIp}) via ${String(res.protocol).toUpperCase()}`, 'olt-term-line-sys');
        updateTerminalControls();
        document.getElementById('om-term-input')?.focus();
      } catch (err) {
        appendTerminalLine(`[ERROR] ${err.message}`, 'olt-term-line-err');
        toast(err.message, 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    document.getElementById('btn-om-term-disconnect')?.addEventListener('click', async () => {
      if (!state.currentSessionId) return;
      try {
        await OMS.api.apiFetch(`/api/olt-management/sessions/${state.currentSessionId}/disconnect`, {
          method: 'POST',
          body: JSON.stringify({ connectionLogId: state.currentConnectionLogId }),
        });
      } catch (_) {}
      appendTerminalLine(`[${new Date().toLocaleTimeString()}] Sesi terminal diputus.`, 'olt-term-line-sys');
      state.currentSessionId = null;
      state.currentConnectionLogId = null;
      state.currentPrompt = 'disconnected>';
      updateTerminalControls();
    });

    const runTerminalPayload = async (payload, displayCmd) => {
      if (!state.currentSessionId) return toast('Hubungkan ke perangkat OLT terlebih dahulu.', 'error');
      const riskyRe = /^(reload|reboot|reset|erase|format|delete|factory|shutdown|write|save|configure|config|undo\s+|no\s+)/i;
      if (riskyRe.test(String(displayCmd || '').trim())) {
        if (!confirm(`Perintah konfigurasi/berisiko terdeteksi:\n\n${displayCmd}\n\nYakin ingin mengeksekusi langsung pada perangkat OLT?`)) return;
      }
      appendTerminalLine(`[${new Date().toLocaleTimeString()}] ${state.currentPrompt} ${displayCmd}`, 'olt-term-line-cmd');
      const execBtn = document.getElementById('btn-om-term-exec');
      if (execBtn) execBtn.disabled = true;
      try {
        const res = await OMS.api.apiFetch(`/api/olt-management/sessions/${state.currentSessionId}/execute`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        if (res.output) appendTerminalLine(res.output);
        if (res.prompt) state.currentPrompt = res.prompt;
        updateTerminalControls();
      } catch (err) {
        appendTerminalLine(`[ERROR] ${err.message}`, 'olt-term-line-err');
        toast(err.message, 'error');
      } finally {
        if (execBtn) execBtn.disabled = !state.currentSessionId;
      }
    };

    document.getElementById('om-term-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const inp = document.getElementById('om-term-input');
      const cmd = inp?.value || '';
      if (!cmd.trim()) return;
      state.cmdHistory.push(cmd);
      state.cmdHistoryIdx = state.cmdHistory.length;
      inp.value = '';
      await runTerminalPayload({ command: cmd }, cmd);
    });

    document.getElementById('om-term-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp' && state.cmdHistory.length > 0) {
        e.preventDefault();
        state.cmdHistoryIdx = Math.max(0, state.cmdHistoryIdx - 1);
        e.target.value = state.cmdHistory[state.cmdHistoryIdx] || '';
      } else if (e.key === 'ArrowDown' && state.cmdHistory.length > 0) {
        e.preventDefault();
        state.cmdHistoryIdx = Math.min(state.cmdHistory.length, state.cmdHistoryIdx + 1);
        e.target.value = state.cmdHistory[state.cmdHistoryIdx] || '';
      }
    });

    document.getElementById('btn-om-term-run-lib')?.addEventListener('click', async () => {
      const cmdId = Number(document.getElementById('om-term-cmd-select')?.value || 0);
      if (!cmdId) return;
      const params = {};
      document.querySelectorAll('.om-term-param-inp').forEach((inp) => {
        params[inp.getAttribute('data-param')] = inp.value;
      });
      const previewTxt = document.getElementById('om-term-cmd-preview')?.textContent || '';
      await runTerminalPayload({ command_id: cmdId, params }, previewTxt);
    });

    document.getElementById('btn-om-term-clear')?.addEventListener('click', () => {
      const s = document.getElementById('om-term-screen');
      if (s) s.innerHTML = '';
    });
    document.getElementById('btn-om-term-copy')?.addEventListener('click', async () => {
      const txt = document.getElementById('om-term-screen')?.textContent || '';
      try {
        await navigator.clipboard.writeText(txt);
        toast('Output terminal disalin ke clipboard.');
      } catch (_) { toast('Gagal menyalin output.', 'error'); }
    });

    // SNMP OLT form handlers
    document.getElementById('omSnmpExistingSelect')?.addEventListener('change', (e) => {
      const id = e.target.value;
      if (!id) {
        resetSnmpForm();
        return;
      }
      const olts = global.BNMModule?.getOltList ? global.BNMModule.getOltList() : [];
      const found = olts.find((o) => String(o.id) === String(id));
      if (found) fillSnmpFormFromOlt(found);
    });
    document.getElementById('omSnmpBrand')?.addEventListener('change', (e) => {
      if (document.getElementById('omSnmpEditOltId')?.value) return;
      const b = String(e.target.value || '').toLowerCase();
      const fmtEl = document.getElementById('omSnmpPonFormat');
      if (fmtEl) {
        fmtEl.value = b.includes('zte') ? '1/2/{PON}' : b.includes('huawei') ? '0/1/{PON}' : '0/{PON}';
      }
    });
    document.getElementById('btnOmSnmpReset')?.addEventListener('click', resetSnmpForm);
    document.getElementById('btnOmSnmpTest')?.addEventListener('click', async () => {
      const ip = document.getElementById('omSnmpIp')?.value.trim() || '';
      const port = parseInt(document.getElementById('omSnmpPort')?.value || '161', 10) || 161;
      const brand = document.getElementById('omSnmpBrand')?.value || 'HSGQ';
      const community = document.getElementById('omSnmpCommunity')?.value.trim() || 'public';
      const ponCount = parseInt(document.getElementById('omSnmpPonCount')?.value || '8', 10) || 8;
      const resEl = document.getElementById('omSnmpTestResult');
      if (!ip) return toast('Masukkan IP Address / Host OLT terlebih dahulu.', 'error');
      if (resEl) resEl.textContent = `⏳ Menguji SNMP ${brand} (${ip}:${port} community="${community}")...`;
      try {
        const res = await OMS.api.apiFetch('/api/olt/sync', {
          method: 'POST',
          body: JSON.stringify({ ip, port, brand, protocol: 'SNMP', community, snmpCommunity: community, ponCount }),
        });
        if (!res.online) {
          if (resEl) resEl.textContent = `🔴 Gagal: ${res.reason || 'Timeout UDP 161'}`;
          toast(res.reason || 'Koneksi SNMP gagal.', 'error');
        } else {
          const cnt = Array.isArray(res.onus) ? res.onus.length : 0;
          if (resEl) resEl.textContent = `🟢 Terhubung (${res.latencyMs || 0}ms • ${res.sysName || res.sysDescr || brand} • ${cnt} ONU)`;
          toast(`SNMP OK: ${cnt} ONU terbaca.`);
        }
      } catch (err) {
        if (resEl) resEl.textContent = `🔴 Error: ${err.message}`;
        toast(err.message, 'error');
      }
    });
    document.getElementById('omSnmpForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!global.BNMModule?.upsertSnmpOlt) {
        return toast('Modul Cek Pelanggan belum siap.', 'error');
      }
      const saved = global.BNMModule.upsertSnmpOlt({
        id: document.getElementById('omSnmpEditOltId')?.value || '',
        name: document.getElementById('omSnmpOltName')?.value.trim() || '',
        brand: document.getElementById('omSnmpBrand')?.value || 'HSGQ',
        popId: document.getElementById('omSnmpPopId')?.value || '',
        ip: document.getElementById('omSnmpIp')?.value.trim() || '',
        port: parseInt(document.getElementById('omSnmpPort')?.value || '161', 10) || 161,
        snmpVersion: document.getElementById('omSnmpVersion')?.value || 'v2c',
        snmpCommunity: document.getElementById('omSnmpCommunity')?.value.trim() || 'public',
        ponCount: parseInt(document.getElementById('omSnmpPonCount')?.value || '8', 10) || 8,
        ponFormat: document.getElementById('omSnmpPonFormat')?.value.trim() || '0/{PON}',
        model: document.getElementById('omSnmpModel')?.value.trim() || '',
      });
      if (saved) {
        toast(`OLT SNMP "${saved.name}" disimpan & siap di Cek Pelanggan.`);
        resetSnmpForm();
        renderSnmpView();
      }
    });
  }

  function resetSnmpForm() {
    document.getElementById('omSnmpForm')?.reset();
    const idEl = document.getElementById('omSnmpEditOltId');
    const selEl = document.getElementById('omSnmpExistingSelect');
    const portEl = document.getElementById('omSnmpPort');
    const commEl = document.getElementById('omSnmpCommunity');
    const fmtEl = document.getElementById('omSnmpPonFormat');
    const resEl = document.getElementById('omSnmpTestResult');
    if (idEl) idEl.value = '';
    if (selEl) selEl.value = '';
    if (portEl) portEl.value = 161;
    if (commEl) commEl.value = 'public';
    if (fmtEl) fmtEl.value = '0/{PON}';
    if (resEl) resEl.textContent = 'Siap uji koneksi SNMP UDP 161.';
  }

  function fillSnmpFormFromOlt(o) {
    if (!o) return;
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v ?? ''; };
    setVal('omSnmpEditOltId', o.id || '');
    setVal('omSnmpExistingSelect', o.id || '');
    setVal('omSnmpOltName', o.name || '');
    setVal('omSnmpBrand', o.brand || 'HSGQ');
    setVal('omSnmpPopId', o.popId || '');
    setVal('omSnmpIp', o.ip || o.host || '');
    setVal('omSnmpPort', /snmp/i.test(String(o.protocol || '')) ? (o.port || 161) : 161);
    setVal('omSnmpVersion', o.snmpVersion || 'v2c');
    setVal('omSnmpCommunity', o.snmpCommunity || 'public');
    setVal('omSnmpPonCount', o.ponCount || 8);
    setVal('omSnmpPonFormat', o.ponFormat || '0/{PON}');
    setVal('omSnmpModel', o.model || '');
  }

  function renderSnmpView() {
    const olts = global.BNMModule?.getOltList ? global.BNMModule.getOltList() : [];
    const pops = global.BNMModule?.getPopList ? global.BNMModule.getPopList() : [];
    const popSel = document.getElementById('omSnmpPopId');
    if (popSel) {
      const prev = popSel.value;
      popSel.innerHTML = '<option value="">-- Pilih POP (Opsional) --</option>' +
        pops.map((p) => `<option value="${esc(p.id)}">${esc(p.code)} — ${esc(p.name)}</option>`).join('');
      if (prev) popSel.value = prev;
    }
    const existSel = document.getElementById('omSnmpExistingSelect');
    if (existSel) {
      const prev = existSel.value;
      existSel.innerHTML = '<option value="">-- Tambah OLT SNMP Baru --</option>' +
        olts.map((o) => `<option value="${esc(o.id)}">${esc(o.name)} (${esc(o.brand || '-')}: ${esc(o.ip || o.host || '-')})</option>`).join('');
      if (prev) existSel.value = prev;
    }

    const tbody = document.getElementById('om-snmp-tbody');
    if (!tbody) return;
    const snmpOlts = olts.filter((o) => /snmp/i.test(String(o.protocol || '')) || Number(o.port) === 161);
    tbody.innerHTML = snmpOlts.length === 0
      ? '<tr><td colspan="7" class="text-center text-muted">Belum ada OLT dengan protokol SNMP. Isi form di atas untuk menambahkan OLT SNMP (mis. HSGQ UDP 161).</td></tr>'
      : snmpOlts.map((o) => {
        const onuCnt = Array.isArray(o.onus) ? o.onus.length : 0;
        return `<tr>
          <td><strong>${esc(o.name)}</strong><div class="text-sm text-muted">${onuCnt} ONU tersimpan</div></td>
          <td>${esc(o.brand || '-')} ${o.model ? `&bull; ${esc(o.model)}` : ''}</td>
          <td><code>${esc(o.ip || o.host || '-')}:${esc(o.port || 161)}</code></td>
          <td><code>${esc(o.snmpCommunity || 'public')}</code></td>
          <td><code>${esc(o.ponFormat || '0/{PON}')}</code></td>
          <td>${statusBadge(o.status)}</td>
          <td>
            <div class="btn-group">
              <button type="button" class="btn btn-xs btn-outline" onclick="OltManagementModule.testSnmpOltRow('${esc(o.id)}')">Test</button>
              <button type="button" class="btn btn-xs btn-primary" onclick="OltManagementModule.syncSnmpOltRow('${esc(o.id)}')">Sync</button>
              <button type="button" class="btn-icon-edit" onclick="OltManagementModule.editSnmpOlt('${esc(o.id)}')">Edit</button>
              <button type="button" class="btn-icon-danger" onclick="OltManagementModule.deleteSnmpOltRow('${esc(o.id)}')">Hapus</button>
            </div>
          </td>
        </tr>`;
      }).join('');
  }

  async function onNavigate(viewName) {
    bindEvents();
    if (global.BNMModule?.ensureLoaded) {
      try { await global.BNMModule.ensureLoaded(); } catch (_) {}
    }
    await fetchBootstrap(!state.loaded);
    if (viewName === 'olt-dashboard') renderDashboard();
    else if (viewName === 'olt-devices') renderDevices();
    else if (viewName === 'olt-snmp') renderSnmpView();
    else if (viewName === 'olt-terminal') renderTerminalView();
    else if (viewName === 'olt-brands') renderBrands();
    else if (viewName === 'olt-models') renderModels();
    else if (viewName === 'olt-commands') renderCommands();
    else if (viewName === 'olt-settings') renderSettings();
    else if (viewName === 'olt-logs') renderLogs();
    if (typeof global.refreshLucideIcons === 'function') global.refreshLucideIcons();
  }

  async function testDevice(id) {
    toast('Menguji koneksi ke perangkat OLT...');
    try {
      const res = await OMS.api.apiFetch(`/api/olt-management/devices/${id}/test-connection`, { method: 'POST' });
      toast(`Koneksi berhasil (${res.durationMs}ms) — Prompt: ${res.prompt || '#'}`);
      await fetchBootstrap(true);
      renderDevices();
      renderDashboard();
    } catch (err) {
      toast(err.message || 'Test koneksi gagal.', 'error');
      await fetchBootstrap(true);
      renderDevices();
      renderDashboard();
    }
  }

  function openTerminalFor(deviceId) {
    state.currentDeviceId = deviceId;
    OMS.router.navigate('olt-terminal').then(() => {
      const sel = document.getElementById('om-term-device');
      if (sel) sel.value = String(deviceId);
      renderTerminalCommandDropdown();
    });
  }

  async function deleteBrand(id) {
    if (!confirm('Hapus merek OLT ini?')) return;
    try {
      await OMS.api.apiFetch(`/api/olt-management/brands/${id}`, { method: 'DELETE' });
      await fetchBootstrap(true);
      renderBrands();
      toast('Merek OLT dihapus.');
    } catch (err) { toast(err.message, 'error'); }
  }

  async function deleteModel(id) {
    if (!confirm('Hapus model OLT ini?')) return;
    try {
      await OMS.api.apiFetch(`/api/olt-management/models/${id}`, { method: 'DELETE' });
      await fetchBootstrap(true);
      renderModels();
      toast('Model OLT dihapus.');
    } catch (err) { toast(err.message, 'error'); }
  }

  async function deleteFirmware(id) {
    if (!confirm('Hapus profil firmware ini?')) return;
    try {
      await OMS.api.apiFetch(`/api/olt-management/firmware-profiles/${id}`, { method: 'DELETE' });
      await fetchBootstrap(true);
      renderModels();
      toast('Profil firmware dihapus.');
    } catch (err) { toast(err.message, 'error'); }
  }

  async function deleteDevice(id) {
    if (!confirm('Hapus perangkat OLT ini?')) return;
    try {
      await OMS.api.apiFetch(`/api/olt-management/devices/${id}`, { method: 'DELETE' });
      await fetchBootstrap(true);
      renderDevices();
      renderDashboard();
      toast('Perangkat OLT dihapus.');
    } catch (err) { toast(err.message, 'error'); }
  }

  async function deleteCommand(id) {
    if (!confirm('Hapus CLI command ini?')) return;
    try {
      await OMS.api.apiFetch(`/api/olt-management/commands/${id}`, { method: 'DELETE' });
      await fetchBootstrap(true);
      renderCommands();
      toast('CLI command dihapus.');
    } catch (err) { toast(err.message, 'error'); }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindEvents);
  } else {
    bindEvents();
  }

  function editSnmpOlt(oltId) {
    const olts = global.BNMModule?.getOltList ? global.BNMModule.getOltList() : [];
    const found = olts.find((o) => String(o.id) === String(oltId));
    if (found) {
      fillSnmpFormFromOlt(found);
      document.getElementById('omSnmpForm')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  async function testSnmpOltRow(oltId) {
    const olts = global.BNMModule?.getOltList ? global.BNMModule.getOltList() : [];
    const o = olts.find((x) => String(x.id) === String(oltId));
    if (!o) return;
    toast(`Menguji SNMP ${o.name}...`);
    try {
      const res = await OMS.api.apiFetch('/api/olt/sync', {
        method: 'POST',
        body: JSON.stringify({ ...o, protocol: 'SNMP', community: o.snmpCommunity || 'public' }),
      });
      if (!res.online) toast(res.reason || 'SNMP gagal terhubung.', 'error');
      else toast(res.reason || `SNMP ${o.name} terhubung (${res.latencyMs || 0}ms).`);
    } catch (err) { toast(err.message, 'error'); }
  }

  async function syncSnmpOltRow(oltId) {
    if (global.BNMModule?.syncOlt) {
      await global.BNMModule.syncOlt(oltId);
      renderSnmpView();
    }
  }

  function deleteSnmpOltRow(oltId) {
    if (!confirm('Hapus konfigurasi OLT SNMP ini?')) return;
    global.BNMModule?.deleteOltSilent?.(oltId);
    renderSnmpView();
    toast('OLT SNMP dihapus.');
  }

  global.OltManagementModule = {
    onNavigate,
    getBrands: () => state.brands,
    getModels: () => state.models,
    getDevices: () => state.devices,
    getCommands: () => state.commands,
    getBrandSyncCli,
    ensureLoaded: () => fetchBootstrap(!state.loaded),
    openBrandModal,
    openModelModal,
    openFirmwareModal,
    openDeviceModal,
    openCommandModal,
    openPipelineModal,
    testDevice,
    openTerminalFor,
    deleteBrand,
    deleteModel,
    deleteFirmware,
    deleteDevice,
    deleteCommand,
    editSnmpOlt,
    testSnmpOltRow,
    syncSnmpOltRow,
    deleteSnmpOltRow,
  };
})(window);
