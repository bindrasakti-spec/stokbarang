/**
 * OMS ISP Maps Module (Barada Network Maps Terintegrasi)
 * Mempertahankan 100% fitur peta jaringan, semua filter, layer, Area Scope, OLT/ONU,
 * Custom Marker Icons, Import/Export Excel & KMZ/KML, Draw Cable/Polygon & ODP Port Matrix.
 */
(function (global) {
  'use strict';

  const OMS = (global.OMS = global.OMS || {});

  const ASSET_CATEGORIES = ['pop', 'odc', 'odp', 'customer', 'corporate', 'pole', 'tiang', 'spare_cable'];
  const isCustomerCategory = (cat) => cat === 'customer' || cat === 'corporate';
  const CATEGORY_PLURAL = {
    pop: 'pops',
    odc: 'odcs',
    odp: 'odps',
    customer: 'customers',
    corporate: 'corporates',
    pole: 'jointboxes',
    tiang: 'poles',
    spare_cable: 'spareCables',
    cable: 'cables',
  };

  const CATEGORY_LABELS = {
    pop: 'POP',
    odc: 'ODC',
    odp: 'ODP',
    customer: 'Pelanggan',
    corporate: 'Pelanggan Corporate',
    pole: 'Joint Closure',
    tiang: 'Tiang',
    spare_cable: 'Spare Kabel',
    cable: 'Kabel',
  };

  const DEFAULT_ICONS = {
    pop: { shape: 'default', emoji: '🏢', color: '#111111', imageDataUrl: '' },
    odc: { shape: 'default', emoji: '🔷', color: '#14532d', imageDataUrl: '' },
    odp: { shape: 'default', emoji: '🟢', color: '#ff2e93', imageDataUrl: '' },
    customer: { shape: 'default', emoji: '🏠', color: '#3978e8', imageDataUrl: '' },
    corporate: { shape: 'default', emoji: '🏢', color: '#d97706', imageDataUrl: '' },
    pole: { shape: 'default', emoji: '📦', color: '#7e22ce', imageDataUrl: '' },
    tiang: { shape: 'default', emoji: '🗼', color: '#0284c7', imageDataUrl: '' },
    spare_cable: { shape: 'default', emoji: '➰', color: '#d97706', imageDataUrl: '' },
  };

  const MARKER_SHAPES = [
    { value: 'default', label: 'Bawaan Sistem' },
    { value: 'square', label: 'Kotak (■)' },
    { value: 'rounded', label: 'Kotak Tumpul (▢)' },
    { value: 'circle', label: 'Bulat (●)' },
    { value: 'triangle', label: 'Segitiga (▲)' },
    { value: 'triangle_down', label: 'Segitiga Terbalik (▼)' },
    { value: 'diamond', label: 'Belah Ketupat (◆)' },
    { value: 'pentagon', label: 'Segi Lima (⬟)' },
    { value: 'hexagon', label: 'Segi Enam (⬢)' },
    { value: 'star', label: 'Bintang (★)' },
    { value: 'pin', label: 'Pin Lokasi' },
    { value: 'cross', label: 'Silang / Plus (✚)' },
  ];

  const OLT_VENDOR_PRESETS = {
    HSGQ: { port: 161, ponCount: 8, protocol: 'SNMP', model: 'HSGQ-XE08ID (EPON 8-PON)' },
    Hioso: { port: 80, ponCount: 2, protocol: 'HTTP', model: 'Hioso HA7302CST (2-PON)' },
    'C-Data': { port: 161, ponCount: 8, protocol: 'SNMP', model: 'C-Data FD1208S / FD1608' },
    ZTE: { port: 23, ponCount: 16, protocol: 'Telnet', model: 'ZTE ZXA10 C320 (GPON)' },
    Huawei: { port: 443, ponCount: 8, protocol: 'HTTPS', model: 'Huawei MA5608T' },
    VSOL: { port: 80, ponCount: 4, protocol: 'HTTP', model: 'VSOL V1600D4' },
    Lainnya: { port: 80, ponCount: 4, protocol: 'HTTP', model: 'Generic OLT' },
  };

  const CABLE_STYLE_MAP = {
    backbone: { color: '#2563eb', weight: 5, dash: null, label: 'Feeder (Backbone)' },
    distribution: { color: '#f97316', weight: 4, dash: null, label: 'Feeder Distribusi' },
    dropcore: { color: '#facc15', weight: 3.5, dash: '4, 4', label: 'DropCore (End User)' },
  };

  const state = {
    loaded: false,
    loadingPromise: null,
    syncTimer: null,
    map: null,
    tileLayers: { street: null, satellite: null },
    mapStyle: 'satellite',
    userLocationMarker: null,
    userAccuracyCircle: null,
    layers: null,
    editorLayer: null,
    markerById: new Map(),
    searchBeacon: null,
    searchedAssetId: null,
    searchedAssetIds: new Set(),
    selectedAssetId: null,
    selectedAreaFilter: 'ALL',
    selectedAreaFilters: null, // null = semua wilayah; array = daftar wilayah tercentang
    activeAssetTab: 'pop',
    pickMode: false,
    pickTarget: 'add', // 'add' | 'edit' | 'quickAdd'
    pickOdcTarget: null, // 'add' | 'edit' | null
    pickOdpTarget: null, // 'add' | 'edit' | null
    pickPreviewMarker: null,
    drawMode: null, // 'cable' | 'area' | 'measure' | null
    drawPoints: [],
    tempDrawLine: null,
    measurePoints: [],
    measureLine: null,
    editingCableId: null,
    editingCableType: null,
    pendingCableDraft: null,
    pendingDropcoreFromOdp: null,
    pendingDropcoreTarget: null,
    pendingDropcoreMeta: null,
    pendingPhotoName: '',
    mapFullscreen: false,
    lastFilteredOnus: [],
    parsedImportRows: [],
    lastImportInvalidRows: [],
    parsedKmzItems: [],
    data: {
      areas: [],
      pops: [],
      odcs: [],
      odps: [],
      customers: [],
      corporates: [],
      jointboxes: [],
      poles: [],
      spareCables: [],
      cables: [],
      olts: [],
      oltOdcLinks: [],
      customMarkerIcons: {},
      pendingApprovals: [],
      auditLogs: [],
    },
    layerPrefs: {
      pop: true,
      odc: true,
      odp: true,
      customer: true,
      corporate: true,
      pole: true,
      tiang: true,
      spare_cable: true,
      backbone: true,
      distribution: true,
      dropcore: true,
      offlineOnly: false,
      areaPolygons: true,
      labels: false,
    },
    eventsBound: false,
  };

  function getCablePoints(c) {
    if (!c) return [];
    if (Array.isArray(c.points) && c.points.length) return c.points;
    if (Array.isArray(c.coords) && c.coords.length) return c.coords;
    return [];
  }

  function normalizeCableKind(rawType) {
    const t = String(rawType || 'distribution').trim().toLowerCase();
    if (t === 'feeder' || t === 'backbone') return 'backbone';
    if (t === 'drop' || t === 'dropcore') return 'dropcore';
    return 'distribution';
  }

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

  function genId(prefix) {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  function haversineMeters(lat1, lng1, lat2, lng2) {
    const R = 6371000;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function calcPolylineMeters(points = []) {
    let total = 0;
    for (let i = 1; i < points.length; i++) {
      total += haversineMeters(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]);
    }
    return Math.round(total);
  }

  // ==================== STATE LOAD, NORMALIZE & SYNC ====================
  function normalizeIncomingState(raw) {
    if (!raw || typeof raw !== 'object') return;
    const rawAssets = (raw.ASSETS && typeof raw.ASSETS === 'object')
      ? raw.ASSETS
      : (raw.assets && typeof raw.assets === 'object' ? raw.assets : null);
    const src = rawAssets || raw;

    const getArr = (k1, k2) => {
      if (Array.isArray(src[k1])) return src[k1];
      if (k2 && Array.isArray(raw[k2])) return raw[k2];
      return [];
    };

    state.data.pops = getArr('pops', 'pops');
    state.data.odcs = getArr('odcs', 'odcs');
    state.data.odps = getArr('odps', 'odps');
    state.data.customers = getArr('customers', 'customers');
    state.data.corporates = getArr('corporates', 'corporates');
    state.data.jointboxes = getArr('jointboxes', 'jointboxes');
    state.data.poles = getArr('poles', 'poles');
    state.data.spareCables = getArr('spareCables', 'spareCables');
    state.data.cables = getArr('cables', 'cables');
    state.data.olts = Array.isArray(raw.OLT_LIST) ? raw.OLT_LIST : (Array.isArray(raw.olts) ? raw.olts : []);
    state.data.areas = Array.isArray(raw.SERVICE_AREAS) ? raw.SERVICE_AREAS : (Array.isArray(raw.areas) ? raw.areas : []);
    state.data.oltOdcLinks = Array.isArray(raw.oltOdcLinks) ? raw.oltOdcLinks : [];
    state.data.customMarkerIcons = raw.CUSTOM_MARKER_ICONS || raw.customMarkerIcons || {};
    state.data.pendingApprovals = Array.isArray(raw.PENDING_APPROVALS) ? raw.PENDING_APPROVALS : (Array.isArray(raw.pendingApprovals) ? raw.pendingApprovals : []);
    state.data.auditLogs = Array.isArray(raw.AUDIT_LOGS) ? raw.AUDIT_LOGS : (Array.isArray(raw.auditLogs) ? raw.auditLogs : []);
  }

  function buildSaveSnapshot() {
    return {
      areas: state.data.areas,
      pops: state.data.pops,
      odcs: state.data.odcs,
      odps: state.data.odps,
      customers: state.data.customers,
      corporates: state.data.corporates,
      jointboxes: state.data.jointboxes,
      poles: state.data.poles,
      spareCables: state.data.spareCables,
      cables: state.data.cables,
      olts: state.data.olts,
      oltOdcLinks: state.data.oltOdcLinks,
      customMarkerIcons: state.data.customMarkerIcons,
      pendingApprovals: state.data.pendingApprovals,
      auditLogs: state.data.auditLogs.slice(0, 400),
    };
  }

  function scheduleSync(immediate = false) {
    const canWrite = OMS.auth.hasAnyPermission([
      'maps.customer.edit', 'maps.odp_odc.edit', 'maps.dropcore.edit',
      'maps.backbone.edit', 'maps.area.manage', 'maps.delete',
      'maps.import', 'maps.icons', 'olt.manage', 'olt.sync',
    ]);
    if (!canWrite) return;

    if (state.syncTimer) clearTimeout(state.syncTimer);
    state.syncTimer = setTimeout(async () => {
      try {
        await api('/api/state', {
          method: 'POST',
          body: JSON.stringify(buildSaveSnapshot()),
        });
      } catch (err) {
        toast(`Gagal menyinkronkan peta: ${err.message}`, 'error');
      }
    }, immediate ? 60 : 500);
  }

  function getLayerPrefsKey() {
    const u = OMS.auth.getUser()?.username || 'guest';
    return `bnm_layer_prefs_${u}`;
  }

  function loadLayerPrefs() {
    try {
      const raw = localStorage.getItem(getLayerPrefsKey());
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.mapStyle === 'street' || parsed.mapStyle === 'satellite') {
          state.mapStyle = parsed.mapStyle;
        }
        Object.assign(state.layerPrefs, parsed);
      }
    } catch { /* ignore */ }

    const mapIds = {
      layerPop: 'pop', layerOdc: 'odc', layerOdp: 'odp', layerCustomer: 'customer', layerCorporate: 'corporate',
      layerPole: 'pole', layerTiang: 'tiang', layerSpareCable: 'spare_cable',
      layerBackbone: 'backbone', layerDistribution: 'distribution', layerDropcore: 'dropcore',
      layerOfflineOnly: 'offlineOnly', layerAreaPolygons: 'areaPolygons', layerLabels: 'labels',
    };
    Object.entries(mapIds).forEach(([elId, prefKey]) => {
      const cb = document.getElementById(elId);
      if (cb) cb.checked = Boolean(state.layerPrefs[prefKey]);
    });
    syncBottomHudPills();
    updateLayerCountBadge();
  }

  function saveLayerPrefs() {
    try {
      localStorage.setItem(getLayerPrefsKey(), JSON.stringify({ ...state.layerPrefs, mapStyle: state.mapStyle }));
    } catch { /* ignore */ }
  }

  function updateLayerCountBadge() {
    const anyCable = state.layerPrefs.backbone || state.layerPrefs.distribution || state.layerPrefs.dropcore;
    const states = [
      state.layerPrefs.customer,
      state.layerPrefs.corporate,
      state.layerPrefs.odp,
      state.layerPrefs.odc,
      state.layerPrefs.pole,
      state.layerPrefs.tiang,
      state.layerPrefs.spare_cable,
      state.layerPrefs.pop,
      state.layerPrefs.areaPolygons,
      anyCable,
    ];
    const activeCount = states.filter(Boolean).length;
    const badgeText = `${activeCount}/${states.length}`;
    const badge = document.getElementById('assetLayerCountBadge');
    if (badge) badge.textContent = badgeText;
    const subBadge = document.getElementById('layerSubBadge');
    if (subBadge) subBadge.textContent = badgeText;
  }

  function syncMapHudCollision() {
    const hud = document.getElementById('mapBottomHud');
    if (!hud) return;
    const mainMenuOpen = !document.getElementById('mapMainMenuDropdown')?.classList.contains('hidden');
    const searchOpen = !document.getElementById('globalSearchSuggestions')?.classList.contains('hidden');
    hud.classList.toggle('hud-obscured', mainMenuOpen || searchOpen);
  }

  function syncMapToolsBtnState() {
    const mainBtn = document.getElementById('mapMainMenuBtn');
    const mainLbl = document.getElementById('mapMainMenuLabel');
    const subBtn = document.getElementById('mapToolsDropdownBtn');
    const subLbl = document.getElementById('mapToolsBtnLabel');
    const hasTool = Boolean(state.pickMode || state.drawMode);
    mainBtn?.classList.toggle('has-active-tool', hasTool);
    subBtn?.classList.toggle('has-active-tool', hasTool);

    let subText = 'Mode & Alat Peta';
    let mainText = 'Menu Peta';
    if (state.pickMode) {
      subText = 'Mode: Tempel Titik';
      mainText = 'Tempel Titik';
    } else if (state.drawMode === 'cable') {
      subText = 'Mode: Tarik Kabel';
      mainText = 'Tarik Kabel';
    } else if (state.drawMode === 'area') {
      subText = 'Mode: Area Polygon';
      mainText = 'Area Polygon';
    } else if (state.drawMode === 'measure') {
      subText = 'Mode: Ukur Jarak';
      mainText = 'Ukur Jarak';
    }
    if (subLbl) subLbl.textContent = subText;
    if (mainLbl) mainLbl.textContent = mainText;
  }

  function closeMapToolsMenu() {
    document.getElementById('mapMainMenuDropdown')?.classList.add('hidden');
    syncMapHudCollision();
    syncMapToolsBtnState();
  }

  function syncBottomHudPills() {
    document.getElementById('hudBackbone')?.classList.toggle('active', Boolean(state.layerPrefs.backbone));
    document.getElementById('hudDistribution')?.classList.toggle('active', Boolean(state.layerPrefs.distribution));
    document.getElementById('hudDropcore')?.classList.toggle('active', Boolean(state.layerPrefs.dropcore));
  }

  // ==================== RBAC & AREA FILTERING (PRESERVED 100%) ====================
  function getItemAreaName(item) {
    const raw = String(item?.area || item?.areaName || item?.areaId || '').trim();
    if (!raw) return '';
    const areas = Array.isArray(state.data.areas) ? state.data.areas : [];
    const hit = areas.find((a) =>
      String(a.id || '') === raw ||
      String(a.name || '').trim().toLowerCase() === raw.toLowerCase() ||
      String(a.code || '').trim().toLowerCase() === raw.toLowerCase()
    );
    return hit ? String(hit.name || raw).trim() : raw;
  }

  function getAccessibleAreasList() {
    const allowed = OMS.auth.getAllowedAreas(); // null => semua wilayah
    if (!allowed) return state.data.areas;
    const set = new Set(allowed.map((a) => a.toLowerCase()));
    return state.data.areas.filter((a) => set.has(String(a.name || '').toLowerCase()) || set.has(String(a.code || '').toLowerCase()));
  }

  function isAreaSelected(areaName) {
    const aLow = String(areaName || '').trim().toLowerCase();
    if (Array.isArray(state.selectedAreaFilters)) {
      return state.selectedAreaFilters.some((s) => String(s || '').trim().toLowerCase() === aLow);
    }
    const sel = state.selectedAreaFilter;
    if (!sel || sel === 'ALL') return true;
    return aLow === String(sel).trim().toLowerCase();
  }

  function setSelectedAreaFilters(listOrAll, allAvailable = []) {
    if (listOrAll === 'ALL' || listOrAll === null) {
      state.selectedAreaFilters = null;
      state.selectedAreaFilter = 'ALL';
      return;
    }
    const unique = Array.from(new Set((listOrAll || []).map((x) => String(x || '').trim()).filter(Boolean)));
    if (allAvailable.length > 0 && unique.length >= allAvailable.length && allAvailable.every((a) => unique.some((u) => u.toLowerCase() === a.toLowerCase()))) {
      state.selectedAreaFilters = null;
      state.selectedAreaFilter = 'ALL';
    } else {
      state.selectedAreaFilters = unique;
      state.selectedAreaFilter = unique.length === 1 ? unique[0] : (unique.length === 0 ? '__NONE__' : 'MULTI');
    }
  }

  function getVisibleAssets(list = []) {
    const allowed = OMS.auth.getAllowedAreas();
    const allowedSet = allowed ? new Set(allowed.map((a) => a.toLowerCase())) : null;

    return (list || []).filter((item) => {
      const aName = getItemAreaName(item);
      if (allowedSet && aName && !allowedSet.has(aName.toLowerCase())) return false;
      if (!isAreaSelected(aName)) return false;
      return true;
    });
  }

  function recomputeOdpUsage() {
    const custs = [...(state.data.customers || []), ...(state.data.corporates || [])];
    const odps = state.data.odps || [];
    odps.forEach((odp) => {
      const code = String(odp.code || '').trim().toUpperCase();
      const name = String(odp.name || '').trim().toUpperCase();
      odp.usedPorts = custs.filter((c) => {
        const ref = String(c.odpCode || '').trim().toUpperCase();
        return ref && (ref === code || (name && ref === name));
      }).length;
    });
    (state.data.odcs || []).forEach((odc) => {
      const code = String(odc.code || '').trim().toUpperCase();
      const name = String(odc.name || '').trim().toUpperCase();
      const linked = odps.filter((o) => {
        const p = String(o.odcCode || o.parentOdc || '').trim().toUpperCase();
        return p && (p === code || (name && p === name));
      });
      odc.linkedOdpCount = linked.length;
      odc.usedCore = linked.length;
    });
  }

  function findAssetById(id) {
    for (const cat of ASSET_CATEGORIES) {
      const key = CATEGORY_PLURAL[cat];
      const hit = (state.data[key] || []).find((x) => String(x.id) === String(id));
      if (hit) return { category: cat, item: hit };
    }
    const cable = (state.data.cables || []).find((c) => String(c.id) === String(id));
    if (cable) return { category: 'cable', item: cable };
    return null;
  }

  // ==================== MARKER RENDERING & MAP ENGINE ====================
  function getMarkerIconCfg(category) {
    return {
      ...DEFAULT_ICONS[category],
      ...(state.data.customMarkerIcons?.[category] || {}),
    };
  }

  function getDefaultSymbolHtml(category, item, cfg) {
    if (category === 'customer' || category === 'corporate') {
      const isOffline = /offline|los|down|nonactive|suspended/i.test(String(item.status || 'active'));
      const defEmoji = category === 'corporate' ? DEFAULT_ICONS.corporate.emoji : DEFAULT_ICONS.customer.emoji;
      const sym = cfg.emoji && cfg.emoji !== defEmoji ? cfg.emoji : defEmoji;
      const pinCls = category === 'corporate' ? 'gz-pin-corporate' : 'gz-pin-customer';
      return `<div class="gz-marker ${pinCls} ${isOffline ? 'offline' : ''}">${esc(sym)}</div>`;
    }
    if (category === 'odp') {
      const cap = parseInt(item.capacity || 8, 10);
      const isFull = /full/i.test(String(item.status || '')) || Number(item.usedPorts || 0) >= cap;
      return `<div class="gz-marker gz-pin-odp ${isFull ? 'full' : ''}" style="${isFull ? '' : `background:${esc(cfg.color || '#ff2e93')};`}"></div>`;
    }
    if (category === 'odc') {
      return `<div class="gz-marker gz-pin-odc" style="background:${esc(cfg.color || '#14532d')};"></div>`;
    }
    if (category === 'pole') {
      const fill = cfg.color || '#7e22ce';
      return `<div class="gz-pin-jointbox"><svg viewBox="0 0 24 20" width="24" height="20"><polygon points="4,2 20,2 23,18 1,18" fill="${esc(fill)}" stroke="#111111" stroke-width="2"/></svg></div>`;
    }
    if (category === 'tiang') {
      const fill = cfg.color || '#0284c7';
      return `<div class="gz-pin-jointbox"><svg viewBox="0 0 24 26" width="22" height="24"><rect x="10" y="2" width="4" height="22" rx="1" fill="${esc(fill)}" stroke="#111111" stroke-width="1.6"/><line x1="4" y1="6" x2="20" y2="6" stroke="#111111" stroke-width="2.2" stroke-linecap="round"/><circle cx="6" cy="6" r="1.5" fill="${esc(fill)}" stroke="#111111" stroke-width="1"/><circle cx="18" cy="6" r="1.5" fill="${esc(fill)}" stroke="#111111" stroke-width="1"/></svg></div>`;
    }
    if (category === 'spare_cable') {
      const fill = cfg.color || '#d97706';
      return `<div class="gz-pin-jointbox"><svg viewBox="0 0 24 24" width="22" height="22"><circle cx="12" cy="12" r="9" fill="${esc(fill)}" stroke="#111111" stroke-width="2"/><circle cx="12" cy="12" r="4.5" fill="none" stroke="#ffffff" stroke-width="2" stroke-dasharray="3 2"/></svg></div>`;
    }
    if (category === 'pop') {
      const fill = cfg.color || '#111111';
      return `<div class="gz-pin-pop"><svg viewBox="0 0 24 28" width="24" height="28"><rect x="2" y="1" width="20" height="26" rx="2" fill="${esc(fill)}" stroke="#111111" stroke-width="2"/><rect x="5" y="4" width="14" height="4" fill="#334155"/><circle cx="7" cy="6" r="1.1" fill="#22c55e"/><rect x="5" y="11" width="14" height="4" fill="#334155"/><circle cx="7" cy="13" r="1.1" fill="#ff2e93"/><rect x="5" y="18" width="14" height="4" fill="#334155"/><circle cx="7" cy="20" r="1.1" fill="#38bdf8"/></svg></div>`;
    }
    return `<div class="gz-marker">${esc(cfg.emoji || '📍')}</div>`;
  }

  function isAssetHighlighted(id) {
    if (id == null) return false;
    const s = String(id);
    return state.searchedAssetId === s || (state.searchedAssetIds && state.searchedAssetIds.has(s));
  }

  function hasAnySearchHighlight() {
    return Boolean(state.searchedAssetId) || (state.searchedAssetIds && state.searchedAssetIds.size > 0);
  }

  function getShapeSvgHtml(shape, fillColor, isAlert = false) {
    const fill = esc(fillColor || '#3978e8');
    const stroke = isAlert ? '#ef4444' : '#111111';
    const sw = isAlert ? '2.4' : '2';
    const shapes = {
      square: `<rect x="3" y="3" width="18" height="18" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`,
      rounded: `<rect x="3" y="3" width="18" height="18" rx="5" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`,
      circle: `<circle cx="12" cy="12" r="9" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`,
      triangle: `<polygon points="12,2 22,20 2,20" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`,
      triangle_down: `<polygon points="2,4 22,4 12,22" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`,
      diamond: `<polygon points="12,2 22,12 12,22 2,12" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`,
      pentagon: `<polygon points="12,2 22,9 18,21 6,21 2,9" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`,
      hexagon: `<polygon points="12,2 21,7 21,17 12,22 3,17 3,7" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`,
      star: `<polygon points="12,2 15,8.5 22,9.5 17,14.5 18.2,21.5 12,18 5.8,21.5 7,14.5 2,9.5 9,8.5" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`,
      pin: `<path d="M12 2C7.8 2 4.5 5.3 4.5 9.5C4.5 15 12 22 12 22C12 22 19.5 15 19.5 9.5C19.5 5.3 16.2 2 12 2Z" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/><circle cx="12" cy="9.5" r="3" fill="#ffffff"/>`,
      cross: `<polygon points="9,2 15,2 15,9 22,9 22,15 15,15 15,22 9,22 9,15 2,15 2,9 9,9" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`,
    };
    const inner = shapes[shape];
    if (!inner) return '';
    return `<div class="gz-pin-jointbox"><svg viewBox="0 0 24 24" width="24" height="24">${inner}</svg></div>`;
  }

  function buildMarkerDivIcon(category, item) {
    const cfg = getMarkerIconCfg(category);
    const isSearched = isAssetHighlighted(item.id);
    const labelHtml = state.layerPrefs.labels
      ? `<div class="gz-marker-label">${esc(item.code || item.name)}</div>`
      : '';

    const isOfflineAlert = isCustomerCategory(category) && /offline|los|down|nonactive|suspended/i.test(String(item.status || 'active'));
    let coreHtml = '';
    if (cfg.imageDataUrl) {
      const sz = isCustomerCategory(category) ? 24 : 26;
      coreHtml = `<div class="gz-marker" style="width:${sz}px;height:${sz}px;border:2px solid #111111;border-radius:6px;background:#ffffff;overflow:hidden;"><img src="${esc(cfg.imageDataUrl)}" alt="" style="width:100%;height:100%;object-fit:cover;" /></div>`;
    } else if (cfg.shape && cfg.shape !== 'default') {
      coreHtml = getShapeSvgHtml(cfg.shape, cfg.color || DEFAULT_ICONS[category]?.color, isOfflineAlert) || getDefaultSymbolHtml(category, item, cfg);
    } else if (cfg.emoji && cfg.emoji !== DEFAULT_ICONS[category]?.emoji && !isCustomerCategory(category)) {
      coreHtml = `<div class="gz-marker" style="width:26px;height:26px;background:${esc(cfg.color || '#3978e8')};border:2px solid #111111;border-radius:7px;font-size:13px;color:#fff;">${esc(cfg.emoji)}</div>`;
    } else {
      coreHtml = getDefaultSymbolHtml(category, item, cfg);
    }

    if (isSearched) {
      const title = esc(item.name || item.code || category);
      const sub = esc(item.code || getItemAreaName(item) || category.toUpperCase());
      return L.divIcon({
        className: 'leaflet-div-icon',
        iconSize: [38, 38],
        iconAnchor: [19, 19],
        html: `
          <div class="gz-marker-scale">
            <div class="gz-marker-searched-wrap">
              <div class="gz-marker-searched-core">${coreHtml}<span class="gz-marker-searched-pin">🎯</span></div>
              <div class="gz-searched-name-chip">
                <div class="gz-searched-name-title">🔍 ${title}</div>
                <div class="gz-searched-name-sub">${sub}</div>
              </div>
            </div>
          </div>`,
      });
    }

    const sizes = { customer: [24, 24], odp: [20, 20], odc: [22, 22], pole: [24, 20], pop: [24, 28] };
    const [w, h] = sizes[category] || [24, 24];
    return L.divIcon({
      className: 'leaflet-div-icon',
      iconSize: [w, h],
      iconAnchor: [w / 2, h / 2],
      html: `<div class="gz-marker-scale">${coreHtml}${labelHtml}</div>`,
    });
  }

  let lastMarkerScale = '';
  function updateMarkerScaleByZoom(zoomOverride) {
    const ws = document.getElementById('bnmMapWorkspace');
    if (!ws || !state.map) return;
    const z = typeof zoomOverride === 'number' ? zoomOverride : state.map.getZoom();
    let scale = 1;
    if (z >= 17.5) scale = 1.08;
    else if (z >= 16) scale = 1;
    else if (z >= 14.5) scale = 0.86;
    else if (z >= 13.5) scale = 0.72;
    else if (z >= 12.5) scale = 0.58;
    else scale = 0.46;
    const next = String(scale);
    if (next !== lastMarkerScale) {
      lastMarkerScale = next;
      ws.style.setProperty('--marker-scale', next);
    }
    const zBadge = document.getElementById('zoomLevelBadge');
    if (zBadge) zBadge.textContent = `Z:${Math.round(z)}`;
  }

  function syncLinkedCablesForAsset(assetCode, newLat, newLng, oldLat, oldLng, assetCat = '', assetId = '') {
    if (!assetCode && oldLat == null) return;
    const cleanCode = String(assetCode || '').trim().toUpperCase();
    const cleanId = String(assetId || '').trim();
    const hasOld = Number.isFinite(oldLat) && Number.isFinite(oldLng);
    (state.data.cables || []).forEach((cable) => {
      const pts = getCablePoints(cable).map((p) => [Number(p[0]), Number(p[1])]);
      if (pts.length < 2) return;
      const cKind = normalizeCableKind(cable.cableType || cable.type);
      const fromRef = String(cable.fromCode || '').trim().toUpperCase();
      const toRef = String(cable.toCode || '').trim().toUpperCase();
      const custIdRef = String(cable.customerId || cable.toCustomerId || cable.targetCustomerId || '').trim();

      const fromMatch = Boolean(cleanCode && fromRef && fromRef === cleanCode);
      const toMatch = Boolean(
        (cleanCode && toRef && toRef === cleanCode) ||
        (cleanId && custIdRef && custIdRef === cleanId)
      );
      const allowProximity = !(isCustomerCategory(assetCat) && cKind !== 'dropcore');

      let changed = false;
      let startMoved = false;
      if (fromMatch) {
        pts[0] = [newLat, newLng];
        changed = true;
        startMoved = true;
      } else if (allowProximity && !fromRef && hasOld && haversineMeters(pts[0][0], pts[0][1], oldLat, oldLng) <= 3) {
        pts[0] = [newLat, newLng];
        changed = true;
        startMoved = true;
      }

      const lastIdx = pts.length - 1;
      if (toMatch) {
        pts[lastIdx] = [newLat, newLng];
        changed = true;
      } else if (!startMoved && allowProximity && !toRef && !custIdRef && hasOld && haversineMeters(pts[lastIdx][0], pts[lastIdx][1], oldLat, oldLng) <= 3) {
        pts[lastIdx] = [newLat, newLng];
        changed = true;
      }

      if (changed) {
        cable.points = pts;
        cable.coords = pts;
        cable.estLengthM = calcPolylineMeters(pts);
      }
    });
  }

  function setMapStatusNotice(msgHtml = '') {
    const notice = document.getElementById('mapStatusNotice');
    if (!notice) return;
    if (!msgHtml) {
      notice.classList.add('hidden');
      notice.innerHTML = '';
    } else {
      notice.innerHTML = msgHtml;
      notice.classList.remove('hidden');
    }
  }

  function applyMapStyleVisual(nextStyle, showNotify = false) {
    const target = nextStyle === 'street' ? 'street' : 'satellite';
    state.mapStyle = target;
    const lbl = document.getElementById('mapStyleLabel');
    if (lbl) lbl.textContent = target === 'satellite' ? 'Mode: Peta' : 'Mode: Satelit';

    const { street, satellite } = state.tileLayers;
    if (state.map && street && satellite) {
      if (target === 'satellite') {
        if (state.map.hasLayer(street)) state.map.removeLayer(street);
        if (!state.map.hasLayer(satellite)) satellite.addTo(state.map);
        if (typeof satellite.bringToBack === 'function') satellite.bringToBack();
      } else {
        if (state.map.hasLayer(satellite)) state.map.removeLayer(satellite);
        if (!state.map.hasLayer(street)) street.addTo(state.map);
        if (typeof street.bringToBack === 'function') street.bringToBack();
      }
    }
    if (showNotify) {
      toast(target === 'satellite' ? 'Tampilan Google Maps Satelit aktif.' : 'Tampilan Google Maps Peta Jalan aktif.');
    }
  }

  function toggleMapStyle() {
    applyMapStyleVisual(state.mapStyle === 'street' ? 'satellite' : 'street', true);
    saveLayerPrefs();
  }

  function locateUser() {
    const gpsText = document.getElementById('gpsStatusText');
    if (!navigator.geolocation) {
      return toast('Browser tidak mendukung GPS / Geolocation.', 'error');
    }
    if (gpsText) gpsText.textContent = 'Mencari GPS...';
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const acc = Math.round(pos.coords.accuracy || 10);
        if (state.map) {
          if (state.userAccuracyCircle) state.map.removeLayer(state.userAccuracyCircle);
          if (state.userLocationMarker) state.map.removeLayer(state.userLocationMarker);
          state.userAccuracyCircle = L.circle([lat, lng], {
            radius: acc, color: '#3978e8', weight: 1.5, fillColor: '#3978e8', fillOpacity: 0.14,
          }).addTo(state.map);
          state.userLocationMarker = L.marker([lat, lng], {
            icon: L.divIcon({
              className: 'leaflet-div-icon',
              html: '<div style="width:16px;height:16px;border-radius:9999px;background:#2563eb;border:3px solid #ffffff;box-shadow:0 0 0 4px rgba(37,99,235,0.28);"></div>',
              iconSize: [16, 16],
              iconAnchor: [8, 8],
            }),
            zIndexOffset: 1300,
          }).addTo(state.map).bindTooltip(`Lokasi Anda (±${acc}m)`, { direction: 'top' });
          state.map.flyTo([lat, lng], 17);
        }
        if (gpsText) gpsText.textContent = `GPS Akurat (±${acc}m)`;
        toast(`Lokasi GPS ditemukan: ${lat}, ${lng} (±${acc}m)`);
      },
      (err) => {
        if (gpsText) gpsText.textContent = 'Lokasi GPS Saya';
        toast(`Gagal membaca GPS: ${err.message || 'Izin lokasi ditolak'}`, 'error');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }

  function attachTileFallback(layer, fallbackUrl, fallbackMaxNativeZoom, label) {
    if (!layer || typeof layer.on !== 'function') return;
    let errCount = 0;
    let switched = false;
    layer.on('tileload', () => { errCount = 0; });
    layer.on('tileerror', () => {
      if (switched) return;
      errCount++;
      if (errCount >= 4) {
        switched = true;
        if (layer.options) {
          layer.options.maxNativeZoom = fallbackMaxNativeZoom;
          layer.options.subdomains = ['a', 'b', 'c'];
        }
        layer.setUrl(fallbackUrl);
        if (typeof layer.redraw === 'function') layer.redraw();
        toast(`Tile Google Maps bermasalah — beralih otomatis ke ${label}.`, 'warning');
      }
    });
  }

  function initLeafletMap() {
    if (typeof L === 'undefined') {
      setMapStatusNotice(
        '<strong>Library Peta (Leaflet) belum termuat.</strong><span class="text-muted text-sm">Pastikan koneksi internet aktif lalu muat ulang halaman (Ctrl+R).</span>'
      );
      return false;
    }
    setMapStatusNotice('');
    if (state.map) return true;
    const viewSec = document.getElementById('view-maps-network');
    const el = document.getElementById('map');
    if (!el || (viewSec && viewSec.classList.contains('hidden')) || el.offsetWidth === 0 || el.offsetHeight === 0) {
      return false;
    }

    const fastCanvasRenderer = typeof L.canvas === 'function' ? L.canvas({ padding: 0.5 }) : undefined;
    state.map = L.map('map', {
      zoomControl: false,
      preferCanvas: true,
      renderer: fastCanvasRenderer,
      zoomAnimation: true,
      markerZoomAnimation: true,
      fadeAnimation: false,
      zoomSnap: 1,
      zoomDelta: 1,
      wheelPxPerZoomLevel: 60,
      wheelDebounceTime: 40,
    }).setView([-7.6718, 109.6612], 16);

    L.control.zoom({ position: 'bottomright' }).addTo(state.map);

    if (typeof ResizeObserver !== 'undefined') {
      const ws = document.getElementById('bnmMapWorkspace');
      if (ws && !state.resizeObserver) {
        state.resizeObserver = new ResizeObserver(() => {
          if (OMS.router.getCurrentView() === 'maps-network') {
            state.map?.invalidateSize();
          }
        });
        state.resizeObserver.observe(ws);
      }
    }

    state.tileLayers.street = L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', {
      subdomains: ['0', '1', '2', '3'],
      maxNativeZoom: 20,
      maxZoom: 21,
      referrerPolicy: 'no-referrer',
      updateWhenZooming: false,
      updateWhenIdle: true,
      keepBuffer: 2,
      attribution: '&copy; Google Maps',
    });
    attachTileFallback(
      state.tileLayers.street,
      'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      19,
      'OpenStreetMap'
    );

    state.tileLayers.satellite = L.tileLayer('https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', {
      subdomains: ['0', '1', '2', '3'],
      maxNativeZoom: 20,
      maxZoom: 21,
      referrerPolicy: 'no-referrer',
      updateWhenZooming: false,
      updateWhenIdle: true,
      keepBuffer: 2,
      attribution: '&copy; Google Maps Satellite',
    });
    attachTileFallback(
      state.tileLayers.satellite,
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      19,
      'Citra Satelit Esri'
    );
    applyMapStyleVisual(state.mapStyle, false);

    state.layers = {
      areas: L.layerGroup().addTo(state.map),
      cables: L.layerGroup().addTo(state.map),
      pops: L.layerGroup().addTo(state.map),
      odcs: L.layerGroup().addTo(state.map),
      odps: L.layerGroup().addTo(state.map),
      customers: L.layerGroup().addTo(state.map),
      corporates: L.layerGroup().addTo(state.map),
      poles: L.layerGroup().addTo(state.map),
      tiangs: L.layerGroup().addTo(state.map),
      spare_cables: L.layerGroup().addTo(state.map),
    };
    state.editorLayer = L.layerGroup().addTo(state.map);

    updateMarkerScaleByZoom(state.map.getZoom());
    state.map.on('zoomanim', (e) => updateMarkerScaleByZoom(e.zoom));
    state.map.on('zoomend', () => updateMarkerScaleByZoom(state.map.getZoom()));

    let viewportRenderTimer = null;
    state.map.on('moveend zoomend', () => {
      clearTimeout(viewportRenderTimer);
      viewportRenderTimer = setTimeout(() => {
        renderCustomersLayerOnly();
      }, 60);
    });

    state.map.on('mousemove', (e) => {
      const c = document.getElementById('cursorCoords');
      if (c) c.textContent = `${e.latlng.lat.toFixed(5)}, ${e.latlng.lng.toFixed(5)}`;
    });

    state.map.on('click', (e) => {
      const lat = Number(e.latlng.lat.toFixed(6));
      const lng = Number(e.latlng.lng.toFixed(6));
      if (state.pickMode) {
        clearPickPreviewMarker();
        state.pickPreviewMarker = L.marker([lat, lng]).addTo(state.map);
        const target = state.pickTarget || 'add';
        stopPickMode(false);
        if (target === 'edit') {
          const eLat = document.getElementById('editAssetLat');
          const eLng = document.getElementById('editAssetLng');
          const eHint = document.getElementById('editCoordsHint');
          if (eLat) eLat.value = lat;
          if (eLng) eLng.value = lng;
          if (eHint) eHint.textContent = `Titik baru dipilih dari peta (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
          document.getElementById('editAssetModal')?.classList.remove('hidden');
          toast('Koordinat baru dipilih! Klik Simpan Perubahan untuk memindahkan aset.');
        } else if (target === 'quickAdd') {
          openAddAssetModal('odp');
          const aLat = document.getElementById('assetLat');
          const aLng = document.getElementById('assetLng');
          const aHint = document.getElementById('modalCoordsHint');
          if (aLat) aLat.value = lat;
          if (aLng) aLng.value = lng;
          if (aHint) aHint.textContent = `Titik ditempel dari peta (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
          toast(`Titik berhasil ditempel (${lat.toFixed(5)}, ${lng.toFixed(5)})!`);
        } else {
          const aLat = document.getElementById('assetLat');
          const aLng = document.getElementById('assetLng');
          const aHint = document.getElementById('modalCoordsHint');
          if (aLat) aLat.value = lat;
          if (aLng) aLng.value = lng;
          if (aHint) aHint.textContent = `Titik ditempel dari peta (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
          document.getElementById('addAssetModal')?.classList.remove('hidden');
          toast(`Titik berhasil ditempel (${lat.toFixed(5)}, ${lng.toFixed(5)})!`);
        }
        return;
      }

      if (state.drawMode === 'cable' || state.drawMode === 'area') {
        state.drawPoints.push([lat, lng]);
        updateTempDrawShape();
        return;
      }

      if (state.drawMode === 'measure') {
        state.measurePoints.push([lat, lng]);
        updateMeasureLine();
      }
    });

    state.map.on('dblclick', (e) => {
      if (state.drawMode === 'cable' && state.drawPoints.length >= 2) {
        L.DomEvent.stopPropagation(e);
        finishDrawCable();
      } else if (state.drawMode === 'area' && state.drawPoints.length >= 3) {
        L.DomEvent.stopPropagation(e);
        finishDrawArea();
      }
    });

    updateMarkerScaleByZoom();
  }

  function clearPickPreviewMarker() {
    if (state.pickPreviewMarker && state.map) {
      state.map.removeLayer(state.pickPreviewMarker);
      state.pickPreviewMarker = null;
    }
  }

  function handleAssetMarkerClick(cat, item, ev) {
    if (state.pickOdcTarget && cat === 'odc') {
      if (ev && typeof L !== 'undefined') L.DomEvent.stopPropagation(ev);
      selectOdcFromMapClick(item);
      return;
    }
    if (state.pickOdpTarget && cat === 'odp') {
      if (ev && typeof L !== 'undefined') L.DomEvent.stopPropagation(ev);
      selectOdpFromMapClick(item);
      return;
    }
    if (state.drawMode === 'cable' || state.drawMode === 'area') {
      if (ev && typeof L !== 'undefined') L.DomEvent.stopPropagation(ev);
      const lat = Number(item.lat);
      const lng = Number(item.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      state.drawPoints.push([lat, lng]);
      if (state.drawMode === 'cable') {
        if (state.drawPoints.length === 1 && cat === 'odp') {
          state.pendingDropcoreMeta = { ...(state.pendingDropcoreMeta || {}), fromCode: item.code || item.name };
        }
        if (isCustomerCategory(cat)) {
          state.pendingDropcoreMeta = { ...(state.pendingDropcoreMeta || {}), customerId: item.id, toCode: item.code || item.name };
        }
      }
      updateTempDrawShape();
      toast(`Tersambung ke ${item.name || item.code || cat} (${state.drawPoints.length} titik)`);
      return;
    }
    if (state.drawMode === 'measure') {
      if (ev && typeof L !== 'undefined') L.DomEvent.stopPropagation(ev);
      const lat = Number(item.lat);
      const lng = Number(item.lng);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        state.measurePoints.push([lat, lng]);
        updateMeasureLine();
      }
      return;
    }
    openDetailPanel(cat, item);
  }

  function startPickOdcOnMap(targetMode) {
    state.pickOdcTarget = targetMode === 'edit' ? 'edit' : 'add';
    state.pickTarget = state.pickOdcTarget;
    state.pickMode = true;
    if (targetMode === 'edit') document.getElementById('editAssetModal')?.classList.add('hidden');
    else document.getElementById('addAssetModal')?.classList.add('hidden');
    if (!state.layerPrefs.odc) {
      state.layerPrefs.odc = true;
      renderMapMarkersOnly();
    }
    document.getElementById('bnmMapWorkspace')?.classList.add('pick-mode-active');
    const banner = document.getElementById('pickModeBanner');
    if (banner) {
      const span = banner.querySelector('span');
      if (span) span.textContent = 'Klik marker ODC di peta untuk memilih Induk ODC (atau klik Batal)';
      banner.classList.remove('hidden');
    }
    OMS.router.navigate('maps-network');
    toast('Klik langsung marker ODC di peta untuk memilih Induk ODC.');
  }

  function selectOdcFromMapClick(odcItem) {
    const mode = state.pickOdcTarget;
    const odcCode = odcItem?.code || odcItem?.name || '';
    if (!odcCode) return;
    state.pickOdcTarget = null;
    stopPickMode(false);
    if (mode === 'edit') {
      const sel = document.getElementById('editOdpOdcSelect');
      if (sel) sel.value = odcCode;
      const secInp = document.getElementById('editSecondExtraValue');
      if (secInp) secInp.value = odcCode;
      document.getElementById('editAssetModal')?.classList.remove('hidden');
    } else {
      const sel = document.getElementById('assetParentId');
      if (sel) sel.value = odcCode;
      document.getElementById('addAssetModal')?.classList.remove('hidden');
    }
    toast(`Induk ODC dipilih: ${odcItem.code} — ${odcItem.name}`);
  }

  function startPickOdpOnMap(targetMode) {
    state.pickOdpTarget = targetMode === 'edit' ? 'edit' : 'add';
    state.pickOdcTarget = null;
    state.pickTarget = state.pickOdpTarget;
    state.pickMode = true;
    if (targetMode === 'edit') document.getElementById('editAssetModal')?.classList.add('hidden');
    else document.getElementById('addAssetModal')?.classList.add('hidden');
    if (!state.layerPrefs.odp) {
      state.layerPrefs.odp = true;
      renderMapMarkersOnly();
    }
    document.getElementById('bnmMapWorkspace')?.classList.add('pick-mode-active');
    const banner = document.getElementById('pickModeBanner');
    if (banner) {
      const span = banner.querySelector('span');
      if (span) span.textContent = 'Klik marker ODP di peta untuk memilih ODP Terhubung (atau klik Batal)';
      banner.classList.remove('hidden');
    }
    OMS.router.navigate('maps-network');
    toast('Klik langsung marker ODP di peta untuk memilih ODP Terhubung.');
  }

  function selectOdpFromMapClick(odpItem) {
    const mode = state.pickOdpTarget;
    const odpCode = odpItem?.code || odpItem?.name || '';
    if (!odpCode) return;
    state.pickOdpTarget = null;
    stopPickMode(false);
    if (mode === 'edit') {
      const inp = document.getElementById('editCustomerOdpName');
      if (inp) inp.value = odpCode;
      renderCustomerOdpPortOptions('editCustomerOdpPort', odpCode);
      document.getElementById('editAssetModal')?.classList.remove('hidden');
    } else {
      const inp = document.getElementById('newCustomerOdpName');
      if (inp) inp.value = odpCode;
      renderCustomerOdpPortOptions('assetOdpPort', odpCode);
      document.getElementById('addAssetModal')?.classList.remove('hidden');
    }
    toast(`ODP Terhubung dipilih: ${odpItem.code} — ${odpItem.name}`);
  }

  function stopPickMode(reopenTarget = false) {
    const target = state.pickTarget || 'add';
    state.pickMode = false;
    state.pickOdcTarget = null;
    state.pickOdpTarget = null;
    document.getElementById('bnmMapWorkspace')?.classList.remove('pick-mode-active');
    document.getElementById('btnPickMode')?.classList.remove('active');
    const banner = document.getElementById('pickModeBanner');
    if (banner) {
      const span = banner.querySelector('span');
      if (span) span.textContent = 'Mode Pilih Lokasi: Klik pada peta untuk menentukan koordinat...';
      banner.classList.add('hidden');
    }
    if (reopenTarget) {
      if (target === 'edit') document.getElementById('editAssetModal')?.classList.remove('hidden');
      else if (target === 'add') document.getElementById('addAssetModal')?.classList.remove('hidden');
    } else {
      state.pickTarget = 'add';
    }
    syncMapToolsBtnState();
  }

  function updateTempDrawShape() {
    if (!state.map || !state.editorLayer) return;
    state.editorLayer.clearLayers();
    let livePolyline = null;

    if (state.drawMode === 'area') {
      document.getElementById('editAreaBanner')?.classList.remove('hidden');
      const txt = document.getElementById('editAreaBannerText');
      if (txt) txt.innerHTML = `<i data-lucide="pentagon" style="width:14px;height:14px;vertical-align:-2px;"></i> Klik titik batas wilayah: <b>${state.drawPoints.length} titik</b> (min. 3)`;
      if (state.drawPoints.length >= 2) {
        livePolyline = L.polyline(state.drawPoints, { color: '#2563eb', weight: 3, dashArray: '6,5' }).addTo(state.editorLayer);
      }
      if (state.drawPoints.length >= 3) {
        L.polygon(state.drawPoints, { color: '#2563eb', weight: 2.5, fillOpacity: 0.2 }).addTo(state.editorLayer);
      }
    } else if (state.drawMode === 'cable') {
      document.getElementById('drawCableBanner')?.classList.remove('hidden');
      const mTotal = calcPolylineMeters(state.drawPoints);
      const distStr = mTotal >= 1000 ? `${(mTotal / 1000).toFixed(2)} km` : `${mTotal} m`;
      const txt = document.getElementById('drawCableBannerText');
      if (txt) {
        const modePrefix = state.editingCableId ? 'Edit rute kabel:' : 'Klik titik jalur kabel:';
        txt.innerHTML = `<i data-lucide="ruler" style="width:14px;height:14px;vertical-align:-2px;"></i> ${modePrefix} <b>${state.drawPoints.length} titik</b> &bull; Estimasi <b>${distStr}</b>`;
      }
      const presetType = state.editingCableType || state.pendingCableDraft?.cableType || (state.pendingDropcoreFromOdp ? 'dropcore' : 'distribution');
      const st = CABLE_STYLE_MAP[normalizeCableKind(presetType)] || CABLE_STYLE_MAP.distribution;
      if (state.drawPoints.length >= 2) {
        if (normalizeCableKind(presetType) === 'dropcore') {
          L.polyline(state.drawPoints, { color: '#0f172a', weight: 6, opacity: 0.55 }).addTo(state.editorLayer);
        }
        livePolyline = L.polyline(state.drawPoints, { color: st.color, weight: 4, dashArray: st.dash }).addTo(state.editorLayer);
      }
    }

    let runningDist = 0;
    state.drawPoints.forEach((pt, idx) => {
      if (idx > 0) runningDist += Math.round(haversineMeters(state.drawPoints[idx - 1][0], state.drawPoints[idx - 1][1], pt[0], pt[1]));
      const isFirstArea = state.drawMode === 'area' && idx === 0 && state.drawPoints.length >= 3;
      const dot = L.marker(pt, {
        draggable: true,
        zIndexOffset: 950,
        icon: L.divIcon({
          className: 'leaflet-div-icon',
          iconSize: [20, 20],
          iconAnchor: [10, 10],
          html: `<div style="width:20px;height:20px;border-radius:9999px;background:${isFirstArea ? '#ef4444' : '#ffffff'};color:${isFirstArea ? '#fff' : '#0f172a'};border:2px solid #0f172a;font-size:10px;font-weight:800;display:flex;align-items:center;justify-content:center;cursor:move;" title="Geser titik #${idx + 1}">${idx + 1}</div>`,
        }),
      }).addTo(state.editorLayer);

      if (state.drawMode === 'cable' && idx > 0) {
        dot.bindTooltip(`${runningDist} m`, { permanent: idx === state.drawPoints.length - 1, direction: 'top' });
      }
      dot.on('drag', (ev) => {
        const pos = ev.target.getLatLng();
        state.drawPoints[idx] = [Number(pos.lat.toFixed(6)), Number(pos.lng.toFixed(6))];
        if (livePolyline) livePolyline.setLatLngs(state.drawPoints);
      });
      dot.on('dragend', (ev) => {
        const pos = ev.target.getLatLng();
        state.drawPoints[idx] = [Number(pos.lat.toFixed(6)), Number(pos.lng.toFixed(6))];
        updateTempDrawShape();
      });
      if (isFirstArea) {
        dot.bindTooltip('Klik titik #1 untuk selesai & simpan polygon');
        dot.on('click', (ev) => {
          L.DomEvent.stopPropagation(ev);
          finishDrawArea();
        });
      }
    });
    if (typeof global.refreshLucideIcons === 'function') global.refreshLucideIcons();
    syncMapToolsBtnState();
  }

  function undoDrawPoint() {
    if (!state.drawPoints.length) return;
    state.drawPoints.pop();
    updateTempDrawShape();
  }

  function finishDrawCable() {
    const pts = state.drawPoints.map((p) => [Number(p[0]), Number(p[1])]);
    if (state.pendingDropcoreTarget && pts.length >= 1) {
      const last = pts[pts.length - 1];
      if (haversineMeters(last[0], last[1], state.pendingDropcoreTarget[0], state.pendingDropcoreTarget[1]) > 3) {
        pts.push([Number(state.pendingDropcoreTarget[0]), Number(state.pendingDropcoreTarget[1])]);
      }
    }
    const editingId = state.editingCableId;
    const presetOdp = state.pendingDropcoreFromOdp;
    const draft = state.pendingCableDraft ? { ...state.pendingCableDraft } : null;
    const dropMeta = state.pendingDropcoreMeta ? { ...state.pendingDropcoreMeta } : null;
    state.pendingDropcoreTarget = null;
    state.pendingDropcoreMeta = null;
    state.pendingDropcoreFromOdp = null;
    state.pendingCableDraft = null;
    state.editingCableId = null;
    state.editingCableType = null;
    cancelDrawMode();

    if (pts.length < 2) return toast('Butuh minimal 2 titik untuk menyimpan jalur kabel.', 'error');
    const estLengthM = calcPolylineMeters(pts);

    if (editingId) {
      const existing = state.data.cables.find((c) => String(c.id) === String(editingId));
      if (existing) {
        existing.points = pts;
        existing.coords = pts;
        existing.estLengthM = estLengthM;
        state.data.auditLogs.unshift({
          ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
          actor: OMS.auth.getUser()?.username || 'operator',
          action: 'cable.update_route',
          obj: existing.code || existing.name,
          summary: `Perbarui titik rute kabel ${existing.name || existing.code} (Est. ${estLengthM}m)`,
        });
        scheduleSync(true);
        renderAll();
        openDetailPanel('cable', existing);
        toast(`Rute kabel ${existing.name || existing.code} (${estLengthM}m) diperbarui!`);
        return;
      }
    }

    document.getElementById('cableEditId').value = '';
    document.getElementById('cableForm')?.reset();
    if (draft) {
      const cKind = normalizeCableKind(draft.cableType);
      document.getElementById('cableName').value = draft.name || `KBL-${Date.now().toString().slice(-4)}`;
      document.getElementById('cableType').value = cKind;
      document.getElementById('cableCores').value = draft.cores || 12;
      document.getElementById('cableColor').value = CABLE_STYLE_MAP[cKind]?.color || '#f97316';
      document.getElementById('cableNotes').value = draft.description || draft.notes || '';
      state.pendingCableDraft = { ...draft, ...(dropMeta || {}) };
    } else if (presetOdp) {
      document.getElementById('cableName').value = `DC-${presetOdp.code}-${Date.now().toString().slice(-3)}`;
      document.getElementById('cableType').value = 'dropcore';
      document.getElementById('cableCores').value = 1;
      document.getElementById('cableColor').value = '#facc15';
      state.pendingCableDraft = { fromCode: presetOdp.code, ...(dropMeta || {}) };
    } else {
      document.getElementById('cableName').value = `KBL-${Date.now().toString().slice(-4)}`;
      document.getElementById('cableType').value = 'distribution';
      document.getElementById('cableColor').value = '#f97316';
    }
    state.pendingCablePoints = pts;
    document.getElementById('cableModal')?.classList.remove('hidden');
  }

  function finishDrawArea() {
    const pts = [...state.drawPoints];
    cancelDrawMode();
    if (pts.length < 3) return toast('Butuh minimal 3 titik untuk polygon area.', 'error');
    const editingId = document.getElementById('areaEditId')?.value;
    if (editingId) {
      const area = state.data.areas.find((a) => String(a.id) === String(editingId));
      if (area) area.polygon = pts;
      scheduleSync();
      renderAll();
      toast(`Polygon wilayah ${area?.name || ''} diperbarui!`);
    } else {
      state.pendingAreaPolygon = pts;
      openAreaModal();
      toast('Polygon ditangkap! Isi nama wilayah lalu simpan.');
    }
  }

  function updateMeasureLine() {
    if (state.measureLine && state.map) state.map.removeLayer(state.measureLine);
    if (!state.map || state.measurePoints.length === 0) return;
    state.measureLine = L.polyline(state.measurePoints, { color: '#f59e0b', weight: 3, dashArray: '6,4' }).addTo(state.map);
    const totalM = calcPolylineMeters(state.measurePoints);
    const distStr = totalM >= 1000 ? `${(totalM / 1000).toFixed(2)} km` : `${totalM} m`;
    const banner = document.getElementById('measureBanner');
    const txt = document.getElementById('measureBannerText');
    if (banner) banner.classList.remove('hidden');
    if (txt) txt.innerHTML = `<i data-lucide="ruler" style="width:14px;height:14px;vertical-align:-2px;"></i> Jarak ukur: <b>${distStr}</b> (${state.measurePoints.length} titik)`;
    if (typeof global.refreshLucideIcons === 'function') global.refreshLucideIcons();
    syncMapToolsBtnState();
  }

  function cancelDrawMode() {
    state.drawMode = null;
    state.drawPoints = [];
    state.measurePoints = [];
    state.editingCableId = null;
    state.editingCableType = null;
    state.pendingCableDraft = null;
    state.pendingDropcoreFromOdp = null;
    state.pendingDropcoreTarget = null;
    state.pendingDropcoreMeta = null;
    state.editorLayer?.clearLayers();
    if (state.tempDrawLine && state.map) { state.map.removeLayer(state.tempDrawLine); state.tempDrawLine = null; }
    if (state.measureLine && state.map) { state.map.removeLayer(state.measureLine); state.measureLine = null; }
    document.getElementById('bnmMapWorkspace')?.classList.remove('draw-cable-active', 'measure-active');
    document.getElementById('btnDrawCable')?.classList.remove('active');
    document.getElementById('btnDrawArea')?.classList.remove('active');
    document.getElementById('btnMeasure')?.classList.remove('active');
    document.getElementById('editAreaBanner')?.classList.add('hidden');
    document.getElementById('drawCableBanner')?.classList.add('hidden');
    document.getElementById('measureBanner')?.classList.add('hidden');
    syncMapToolsBtnState();
  }

  function renderMapMarkersOnly() {
    if (!state.map || !state.layers) return;
    Object.values(state.layers).forEach((lg) => lg.clearLayers());
    state.markerById.clear();

    // 1. Area Polygons
    if (state.layerPrefs.areaPolygons) {
      getAccessibleAreasList().forEach((area) => {
        if (!isAreaSelected(area.name)) {
          return;
        }
        if (!Array.isArray(area.polygon) || area.polygon.length < 3) return;
        const poly = L.polygon(area.polygon, {
          color: area.color || '#3978e8',
          weight: 2.5,
          dashArray: '8, 6',
          fillOpacity: state.selectedAreaFilter === area.name ? 0.14 : 0.07,
        });
        poly.bindTooltip(`Wilayah: ${esc(area.name)}`, { sticky: true });
        poly.on('click', () => {
          state.selectedAreaFilter = state.selectedAreaFilter === area.name ? 'ALL' : area.name;
          renderAll();
        });
        state.layers.areas.addLayer(poly);
      });
    }

    // 2. Fiber Cables (BNM colors: Biru Feeder, Oranye Distribusi, Kuning DropCore + dark casing)
    const allCustomersForDropcore = [
      ...(state.data.customers || []).map((c) => ({ ...c, _custKind: 'customer' })),
      ...(state.data.corporates || []).map((c) => ({ ...c, _custKind: 'corporate' })),
    ];
    const findCustomerForDropcore = (cable, pts) => {
      const custRef = String(cable.customerId || cable.toCustomerId || cable.targetCustomerId || '').trim();
      const custCodeRef = String(cable.toCode || '').trim().toUpperCase();
      if (custRef || custCodeRef) {
        const direct = allCustomersForDropcore.find((c) =>
          (custRef && String(c.id) === custRef) ||
          (custCodeRef && String(c.code || '').trim().toUpperCase() === custCodeRef)
        );
        if (direct) return direct;
      }
      if (!Array.isArray(pts) || pts.length < 2) return null;
      const endpoints = [pts[0], pts[pts.length - 1]];
      for (const c of allCustomersForDropcore) {
        const cLat = Number(c.lat);
        const cLng = Number(c.lng);
        if (!Number.isFinite(cLat) || !Number.isFinite(cLng)) continue;
        for (const ep of endpoints) {
          const eLat = Number(ep[0]);
          const eLng = Number(ep[1]);
          if (Math.abs(cLat - eLat) <= 0.00025 && Math.abs(cLng - eLng) <= 0.00025) {
            if (haversineMeters(cLat, cLng, eLat, eLng) <= 25) return c;
          }
        }
      }
      return null;
    };

    getVisibleAssets(state.data.cables).forEach((cable) => {
      const cKind = normalizeCableKind(cable.cableType || cable.type);
      const pts = getCablePoints(cable);
      if (pts.length < 2) return;
      const isSearched = isAssetHighlighted(cable.id);
      const linkedCust = cKind === 'dropcore' ? findCustomerForDropcore(cable, pts) : null;
      const isLinkedCustHighlighted = Boolean(linkedCust && isAssetHighlighted(linkedCust.id));
      if (!isSearched && !isLinkedCustHighlighted) {
        if (cKind === 'backbone' && !state.layerPrefs.backbone) return;
        if (cKind === 'distribution' && !state.layerPrefs.distribution) return;
        if (cKind === 'dropcore') {
          if (!state.layerPrefs.dropcore) return;
          if (linkedCust) {
            const custPrefKey = linkedCust._custKind === 'corporate' ? 'corporate' : 'customer';
            if (!state.layerPrefs[custPrefKey]) return;
            if (state.layerPrefs.offlineOnly && !/offline|los|down/i.test(String(linkedCust.status || 'Online'))) return;
          }
        }
      }

      const st = CABLE_STYLE_MAP[cKind] || CABLE_STYLE_MAP.distribution;
      if (isSearched) {
        const halo = L.polyline(pts, { color: '#f59e0b', weight: 12, opacity: 0.85, className: 'gz-cable-searched-halo' });
        halo.on('click', () => openDetailPanel('cable', cable));
        state.layers.cables.addLayer(halo);
      }
      if (cKind === 'dropcore') {
        const casing = L.polyline(pts, { color: '#0f172a', weight: isSearched ? 8 : 6, opacity: 0.6 });
        casing.on('click', () => openDetailPanel('cable', cable));
        state.layers.cables.addLayer(casing);
      }
      const line = L.polyline(pts, {
        color: isSearched ? '#fef08a' : (cable.color || st.color),
        weight: isSearched ? st.weight + 2 : st.weight,
        dashArray: st.dash,
        opacity: 0.96,
      });
      line.on('click', () => openDetailPanel('cable', cable));
      line.bindTooltip(`${esc(cable.name)} (${st.label} • ${cable.estLengthM || calcPolylineMeters(pts)}m)`, { sticky: true });
      state.layers.cables.addLayer(line);
    });

    // 3. Point Assets non-customer (POP, ODC, ODP, Pole)
    const canManualDragAsset = (cat) => {
      const role = String(OMS.auth.getUser()?.role || '').toLowerCase();
      if (role === 'teknisi' || role === 'viewer') return false;
      return isCustomerCategory(cat) ? OMS.auth.hasPermission('maps.customer.edit') : OMS.auth.hasPermission('maps.odp_odc.edit');
    };

    const attachDraggableMarkerHandler = (marker, cat, item) => {
      marker.on('dragend', (ev) => {
        const oldLat = Number(item.lat);
        const oldLng = Number(item.lng);
        if (!canManualDragAsset(cat)) {
          ev.target.setLatLng([oldLat, oldLng]);
          toast('Akses ditolak: Teknisi tidak dapat menggeser koordinat manual di peta. Gunakan Edit Data Pelanggan/Aset.', 'error');
          return;
        }
        const pos = ev.target.getLatLng();
        const newLat = Number(pos.lat.toFixed(6));
        const newLng = Number(pos.lng.toFixed(6));
        if (!Number.isFinite(newLat) || !Number.isFinite(newLng) || newLat < -90 || newLat > 90 || newLng < -180 || newLng > 180) {
          ev.target.setLatLng([oldLat, oldLng]);
          toast('Koordinat di luar rentang valid!', 'error');
          return;
        }
        const oldCoords = `${oldLat.toFixed(5)}, ${oldLng.toFixed(5)}`;
        const newCoords = `${newLat.toFixed(5)}, ${newLng.toFixed(5)}`;
        if (oldCoords === newCoords) {
          ev.target.setLatLng([oldLat, oldLng]);
          return;
        }
        const label = item.name ? `${item.code || ''} (${item.name})`.trim() : (item.code || item.id);
        const confirmed = confirm(
          `Konfirmasi geser koordinat ${cat.toUpperCase()} ${label}?\n\n` +
          `Koordinat lama: ${oldCoords}\n` +
          `Koordinat baru: ${newCoords}\n\n` +
          `Klik OK untuk memindahkan koordinat, atau Cancel untuk mengembalikan ke posisi semula.`
        );
        if (!confirmed) {
          ev.target.setLatLng([oldLat, oldLng]);
          toast(`Geser koordinat ${item.code || item.name || ''} dibatalkan.`, 'info');
          return;
        }
        item.lat = newLat;
        item.lng = newLng;
        syncLinkedCablesForAsset(item.code, item.lat, item.lng, oldLat, oldLng, cat, item.id);
        state.data.auditLogs.unshift({
          ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
          actor: OMS.auth.getUser()?.username || 'operator',
          action: `${cat}.move_marker`,
          obj: item.code || item.name,
          summary: `Geser koordinat dari (${oldCoords}) ke (${newCoords})`,
        });
        scheduleSync();
        renderMapMarkersOnly();
        toast(`Posisi ${item.name || item.code} & kabel terhubung diperbarui.`);
      });
    };

    ASSET_CATEGORIES.filter((cat) => !isCustomerCategory(cat)).forEach((cat) => {
      const layerKey = cat === 'pole' ? 'poles' : `${cat}s`;
      if (!state.layerPrefs[cat] && !hasAnySearchHighlight()) return;
      let items = getVisibleAssets(state.data[CATEGORY_PLURAL[cat]]);
      if (!state.layerPrefs[cat]) {
        items = items.filter((item) => isAssetHighlighted(item.id));
      }

      items.forEach((item) => {
        const lat = Number(item.lat);
        const lng = Number(item.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

        const isSearched = isAssetHighlighted(item.id);
        const draggable = canManualDragAsset(cat);
        const marker = L.marker([lat, lng], {
          icon: buildMarkerDivIcon(cat, item),
          draggable,
          zIndexOffset: isSearched ? 1400 : 0,
        });
        marker.on('click', (ev) => handleAssetMarkerClick(cat, item, ev));
        if (draggable) attachDraggableMarkerHandler(marker, cat, item);
        state.layers[layerKey].addLayer(marker);
        state.markerById.set(String(item.id), { marker, category: cat, item });
      });
    });

    // 4. Customer markers (LOD + viewport sampling seperti BNM agar zoom in/out mulus)
    renderCustomersLayerOnly(canManualDragAsset, attachDraggableMarkerHandler);
  }

  function renderCustomerCategoryLayer(custCat, canManualDragAssetFn, attachDragFn) {
    const layerKey = CATEGORY_PLURAL[custCat];
    if (!state.map || !state.layers || !state.layers[layerKey]) return;
    state.layers[layerKey].clearLayers();
    for (const [id, entry] of state.markerById.entries()) {
      if (entry.category === custCat) state.markerById.delete(id);
    }
    const prefVisible = Boolean(state.layerPrefs[custCat]);
    if (!prefVisible && !hasAnySearchHighlight()) return;

    let visibleCusts = getVisibleAssets(state.data[layerKey]);
    if (state.layerPrefs.offlineOnly && prefVisible) {
      visibleCusts = visibleCusts.filter((c) => /offline|los|down/i.test(String(c.status || 'Online')));
    }

    const zoom = typeof state.map.getZoom === 'function' ? state.map.getZoom() : 16;
    const bounds = typeof state.map.getBounds === 'function' ? state.map.getBounds().pad(0.2) : null;
    const role = String(OMS.auth.getUser()?.role || '').toLowerCase();
    const canDrag = typeof canManualDragAssetFn === 'function'
      ? canManualDragAssetFn(custCat)
      : (role !== 'teknisi' && role !== 'viewer' && OMS.auth.hasPermission('maps.customer.edit'));

    let toRender = [];
    if (!prefVisible) {
      toRender = visibleCusts.filter((c) => isAssetHighlighted(c.id));
    } else if (visibleCusts.length > 80 && zoom < 15) {
      if (hasAnySearchHighlight()) {
        toRender = visibleCusts.filter((c) => isAssetHighlighted(c.id));
      }
    } else {
      const inView = bounds
        ? visibleCusts.filter((c) => {
          const lat = Number(c.lat);
          const lng = Number(c.lng);
          return isAssetHighlighted(c.id) || (Number.isFinite(lat) && Number.isFinite(lng) && bounds.contains([lat, lng]));
        })
        : visibleCusts;
      const maxOnScreen = zoom >= 17 ? 220 : (zoom >= 16 ? 140 : 80);
      if (inView.length <= maxOnScreen) {
        toRender = inView;
      } else {
        const step = Math.ceil(inView.length / maxOnScreen);
        toRender = inView.filter((c, idx) => isAssetHighlighted(c.id) || idx % step === 0);
      }
    }

    toRender.forEach((item) => {
      const lat = Number(item.lat);
      const lng = Number(item.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      const isSearched = isAssetHighlighted(item.id);
      const marker = L.marker([lat, lng], {
        icon: buildMarkerDivIcon(custCat, item),
        draggable: canDrag,
        zIndexOffset: isSearched ? 1400 : 0,
      });
      marker.on('click', (ev) => handleAssetMarkerClick(custCat, item, ev));
      if (canDrag) {
        if (typeof attachDragFn === 'function') {
          attachDragFn(marker, custCat, item);
        } else {
          marker.on('dragend', (ev) => {
            const oldLat = Number(item.lat);
            const oldLng = Number(item.lng);
            const pos = ev.target.getLatLng();
            const newLat = Number(pos.lat.toFixed(6));
            const newLng = Number(pos.lng.toFixed(6));
            const oldCoords = `${oldLat.toFixed(5)}, ${oldLng.toFixed(5)}`;
            const newCoords = `${newLat.toFixed(5)}, ${newLng.toFixed(5)}`;
            if (oldCoords === newCoords || !confirm(`Konfirmasi geser koordinat ${CATEGORY_LABELS[custCat].toUpperCase()} ${item.name || item.code}?\n\nKoordinat lama: ${oldCoords}\nKoordinat baru: ${newCoords}`)) {
              ev.target.setLatLng([oldLat, oldLng]);
              return;
            }
            item.lat = newLat;
            item.lng = newLng;
            syncLinkedCablesForAsset(item.code, item.lat, item.lng, oldLat, oldLng, custCat, item.id);
            scheduleSync();
            renderMapMarkersOnly();
            toast(`Posisi ${item.name} & kabel terhubung diperbarui.`);
          });
        }
      }
      state.layers[layerKey].addLayer(marker);
      state.markerById.set(String(item.id), { marker, category: custCat, item });
    });
  }

  function renderCustomersLayerOnly(canManualDragAssetFn, attachDragFn) {
    renderCustomerCategoryLayer('customer', canManualDragAssetFn, attachDragFn);
    renderCustomerCategoryLayer('corporate', canManualDragAssetFn, attachDragFn);
  }

  function renderAll() {
    recomputeOdpUsage();
    updateLayerCountsAndAreaDropdown();
    renderMapMarkersOnly();
    renderAssetTable();
    renderAreaScopeCards();
    renderOltView();
    if (global.PopInventoryModule?.refresh && OMS.router.getCurrentView() === 'pop-inventory') {
      global.PopInventoryModule.refresh();
    }
  }

  function updateLayerCountsAndAreaDropdown() {
    const counts = {
      countPop: getVisibleAssets(state.data.pops).length,
      countOdc: getVisibleAssets(state.data.odcs).length,
      countOdp: getVisibleAssets(state.data.odps).length,
      countCustomer: getVisibleAssets(state.data.customers).length,
      countCorporate: getVisibleAssets(state.data.corporates).length,
      countPole: getVisibleAssets(state.data.jointboxes).length,
      countTiang: getVisibleAssets(state.data.poles).length,
      countSpareCable: getVisibleAssets(state.data.spareCables).length,
      countCable: `(${getVisibleAssets(state.data.cables).length})`,
    };
    Object.entries(counts).forEach(([id, v]) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(v);
    });
    updateLayerCountBadge();

    const areas = getAccessibleAreasList();
    const areaNamesSet = new Set(areas.map((a) => String(a.name || '').trim()).filter(Boolean));
    if (!OMS.auth.getAllowedAreas()) {
      [...ASSET_CATEGORIES, 'cable'].forEach((cat) => {
        const key = cat === 'cable' ? 'cables' : CATEGORY_PLURAL[cat];
        (state.data[key] || []).forEach((it) => {
          const an = getItemAreaName(it);
          if (an) areaNamesSet.add(an);
        });
      });
    }
    const allAreaNames = Array.from(areaNamesSet).sort((a, b) => a.localeCompare(b));

    const areaListEl = document.getElementById('areaScopeList');
    const lblEl = document.getElementById('areaScopeLabel');
    const summaryLabel = state.selectedAreaFilters === null
      ? (state.selectedAreaFilter === 'ALL' ? 'Semua Wilayah' : state.selectedAreaFilter)
      : (state.selectedAreaFilters.length === 0
        ? 'Tidak Ada Wilayah'
        : state.selectedAreaFilters.length === 1
        ? state.selectedAreaFilters[0]
        : `${state.selectedAreaFilters.length} Wilayah`);
    if (lblEl) lblEl.textContent = summaryLabel;

    const scopeSel = document.getElementById('mapScopeSelect');
    if (scopeSel) {
      scopeSel.innerHTML = '<option value="ALL">🌐 Semua Wilayah</option>' +
        allAreaNames.map((n) => `<option value="${esc(n)}">📍 ${esc(n)}</option>`).join('');
      scopeSel.value = state.selectedAreaFilter === 'ALL' || allAreaNames.includes(state.selectedAreaFilter)
        ? state.selectedAreaFilter
        : 'ALL';
    }

    if (areaListEl) {
      const allChecked = state.selectedAreaFilters === null && state.selectedAreaFilter === 'ALL';
      areaListEl.innerHTML =
        `<label style="display:flex;align-items:center;gap:6px;padding:4px 2px;font-weight:600;cursor:pointer;"><input type="checkbox" class="map-area-all-cb" ${allChecked ? 'checked' : ''} /> <span>Semua Wilayah</span></label>` +
        allAreaNames
          .map((n) => {
            const chk = isAreaSelected(n) ? 'checked' : '';
            return `<label style="display:flex;align-items:center;gap:6px;padding:3px 2px;cursor:pointer;"><input type="checkbox" class="map-area-item-cb" value="${esc(n)}" ${chk} /> <span>📍 ${esc(n)}</span></label>`;
          })
          .join('');
      areaListEl.querySelector('.map-area-all-cb')?.addEventListener('change', (e) => {
        setSelectedAreaFilters(e.target.checked ? 'ALL' : [], allAreaNames);
        renderAll();
        fitBoundsToVisible();
      });
      areaListEl.querySelectorAll('.map-area-item-cb').forEach((cb) => {
        cb.addEventListener('change', () => {
          const checked = Array.from(areaListEl.querySelectorAll('.map-area-item-cb:checked')).map((el) => el.value);
          setSelectedAreaFilters(checked, allAreaNames);
          renderAll();
          fitBoundsToVisible();
        });
      });
    }

    const tableAreaLabel = document.getElementById('assetAreaFilterLabel');
    if (tableAreaLabel) {
      tableAreaLabel.textContent = state.selectedAreaFilters === null && state.selectedAreaFilter === 'ALL'
        ? 'Semua Wilayah / Area'
        : summaryLabel;
    }
    const tableAllCb = document.getElementById('assetAreaAllCb');
    if (tableAllCb) {
      tableAllCb.checked = state.selectedAreaFilters === null && state.selectedAreaFilter === 'ALL';
    }
    const tableCbList = document.getElementById('assetAreaCheckboxList');
    if (tableCbList) {
      tableCbList.innerHTML = allAreaNames.length === 0
        ? '<span class="text-sm text-muted" style="padding:4px 6px;">Belum ada wilayah.</span>'
        : allAreaNames.map((n) => {
            const chk = isAreaSelected(n) ? 'checked' : '';
            return `<label style="display:flex;align-items:center;gap:8px;padding:4px 6px;border-radius:4px;cursor:pointer;">
              <input type="checkbox" class="asset-area-cb" value="${esc(n)}" ${chk} />
              <span>${esc(n)}</span>
            </label>`;
          }).join('');
      tableCbList.querySelectorAll('.asset-area-cb').forEach((cb) => {
        cb.addEventListener('change', () => {
          const checked = Array.from(tableCbList.querySelectorAll('.asset-area-cb:checked')).map((el) => el.value);
          setSelectedAreaFilters(checked, allAreaNames);
          renderAll();
          fitBoundsToVisible();
        });
      });
    }
  }

  function fitBoundsToVisible() {
    if (!state.map) return;
    const coords = [];
    ASSET_CATEGORIES.forEach((cat) => {
      getVisibleAssets(state.data[CATEGORY_PLURAL[cat]]).forEach((x) => {
        if (Number.isFinite(Number(x.lat)) && Number.isFinite(Number(x.lng))) {
          coords.push([Number(x.lat), Number(x.lng)]);
        }
      });
    });
    if (coords.length > 0) {
      state.map.fitBounds(L.latLngBounds(coords), { padding: [40, 40], maxZoom: 16 });
    }
  }

  function setMapFullscreen(enable, silent = false) {
    const ws = document.getElementById('bnmMapWorkspace');
    const btn = document.getElementById('btnFitBounds');
    const lbl = document.getElementById('fitBoundsLabel');
    const next = Boolean(enable);
    state.mapFullscreen = next;
    ws?.classList.toggle('bnm-map-fullscreen', next);
    document.body.classList.toggle('bnm-map-fullscreen-lock', next);
    if (btn) {
      btn.classList.toggle('active', next);
      btn.title = next ? 'Kembalikan Tampilan Normal (Esc)' : 'Tampilkan Peta Full 1 Layar';
      const ico = btn.querySelector('[data-lucide]');
      if (ico) ico.setAttribute('data-lucide', next ? 'minimize-2' : 'maximize-2');
    }
    if (lbl) lbl.textContent = next ? 'Keluar Full' : 'Fit Peta';
    if (typeof global.refreshLucideIcons === 'function') global.refreshLucideIcons();
    [0, 60, 240].forEach((ms) => {
      setTimeout(() => {
        state.map?.invalidateSize();
      }, ms);
    });
    if (next && !silent) {
      toast('Mode peta full 1 layar aktif. Klik "Keluar Full" atau tekan Esc untuk kembali.');
    }
  }

  function clearSearchHighlight() {
    let changed = false;
    if (state.searchBeacon && state.map) {
      state.map.removeLayer(state.searchBeacon);
      state.searchBeacon = null;
    }
    if (state.searchedAssetId) {
      state.searchedAssetId = null;
      changed = true;
    }
    if (state.searchedAssetIds && state.searchedAssetIds.size > 0) {
      state.searchedAssetIds.clear();
      changed = true;
    }
    if (changed) renderMapMarkersOnly();
  }

  function focusMultipleAssets(itemsList = [], queryLabel = '') {
    if (!state.map) return;
    if (state.searchBeacon && state.map) {
      state.map.removeLayer(state.searchBeacon);
      state.searchBeacon = null;
    }
    state.searchedAssetId = null;
    state.searchedAssetIds = new Set((itemsList || []).map((x) => String(x.id)));
    renderMapMarkersOnly();

    const coords = [];
    (itemsList || []).forEach((x) => {
      const lat = Number(x.lat);
      const lng = Number(x.lng);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        coords.push([lat, lng]);
      } else {
        getCablePoints(x).forEach((p) => {
          if (Array.isArray(p) && p.length >= 2) coords.push([Number(p[0]), Number(p[1])]);
        });
      }
    });
    if (coords.length === 1) {
      state.map.setView(coords[0], 18);
    } else if (coords.length > 1) {
      state.map.fitBounds(L.latLngBounds(coords), { padding: [50, 50], maxZoom: 17 });
    }
    toast(`Menampilkan ${itemsList.length} aset cocok "${queryLabel}" berdenyut di peta. Klik ✕ untuk menutup.`);
  }

  function focusOnAsset(lat, lng, title, assetId = null, zoomLevel = 18) {
    if (!state.map) return;
    if (state.searchBeacon && state.map) {
      state.map.removeLayer(state.searchBeacon);
      state.searchBeacon = null;
    }
    if (state.searchedAssetIds) state.searchedAssetIds.clear();
    if (assetId) {
      state.searchedAssetId = String(assetId);
      renderMapMarkersOnly();
    } else {
      state.searchedAssetId = null;
    }
    state.map.setView([lat, lng], zoomLevel);
    if (!assetId) {
      state.searchBeacon = L.marker([lat, lng], {
        icon: L.divIcon({
          className: 'leaflet-div-icon',
          iconSize: [44, 44],
          iconAnchor: [22, 22],
          html: '<div class="gz-search-beacon"><div class="gz-search-beacon-ring"></div><span style="font-size:18px;">📍</span></div>',
        }),
      }).addTo(state.map);
      const popupEl = document.createElement('div');
      popupEl.style.minWidth = '190px';
      popupEl.innerHTML = `
        <div style="font-weight:700; font-size:13px; margin-bottom:6px;">${esc(title || `${lat.toFixed(5)}, ${lng.toFixed(5)}`)}</div>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          <button type="button" class="btn btn-xs btn-primary" data-beacon-add="1">&#10133; Tambah Aset</button>
          <button type="button" class="btn btn-xs btn-outline" data-beacon-close="1">Tutup Penanda</button>
        </div>`;
      popupEl.querySelector('[data-beacon-add]')?.addEventListener('click', () => {
        state.searchBeacon?.closePopup();
        openAddModalAt(lat, lng);
      });
      popupEl.querySelector('[data-beacon-close]')?.addEventListener('click', () => {
        clearSearchHighlight();
      });
      state.searchBeacon.bindPopup(popupEl).openPopup();
    }
    if (title) toast(`Fokus ke ${title}`);
  }

  // ==================== RIGHT DETAIL PANEL & ODP PORT MATRIX (BNM 3-PART LAYOUT) ====================
  function getStatusBadgeHtml(statusVal) {
    const raw = String(statusVal || 'active').toLowerCase();
    if (/offline|los|down|nonactive|suspended/.test(raw)) {
      const label = raw === 'suspended' ? 'Suspended' : raw === 'nonactive' ? 'Nonaktif' : 'Offline';
      return `<span class="badge badge-out">${label}</span>`;
    }
    if (/full|penuh/.test(raw)) {
      return '<span class="badge badge-out">Penuh (Full)</span>';
    }
    if (/maint/.test(raw)) {
      return '<span class="badge badge-info">Maintenance</span>';
    }
    if (/pending/.test(raw)) {
      return '<span class="badge badge-info">Pending Pasang</span>';
    }
    return '<span class="badge badge-in">Aktif</span>';
  }

  function openDetailPanel(category, item) {
    state.selectedAssetId = item.id;
    const nextHighlightId = item?.id != null ? String(item.id) : null;
    if (nextHighlightId && state.searchedAssetId !== nextHighlightId) {
      state.searchedAssetId = nextHighlightId;
      renderMapMarkersOnly();
    }
    const panel = document.getElementById('detailPanel');
    const typeBadge = document.getElementById('detailTypeBadge');
    const codeEl = document.getElementById('detailCode');
    const gmapsBtn = document.getElementById('detailHeaderGmapsBtn');
    const title = document.getElementById('detailTitle');
    const body = document.getElementById('detailBody');
    const footer = document.getElementById('detailFooter');
    if (!panel || !body) return;

    const isCable = category === 'cable';
    const typeLabelMap = { pop: 'POP', odc: 'ODC', odp: 'ODP', customer: 'PELANGGAN', corporate: 'PELANGGAN CORPORATE', pole: 'JOINT CLOSURE', tiang: 'TIANG', spare_cable: 'SPARE KABEL', cable: 'CABLE' };
    if (typeBadge) typeBadge.textContent = typeLabelMap[category] || category.toUpperCase();
    if (codeEl) codeEl.textContent = item.code || item.name || category;
    if (title) title.textContent = `${item.code || ''} — ${item.name || category}`;

    const gmapsUrl = !isCable && item.lat && item.lng ? `https://www.google.com/maps?q=${item.lat},${item.lng}` : '';
    if (gmapsBtn) {
      gmapsBtn.classList.toggle('hidden', !gmapsUrl);
      if (gmapsUrl) gmapsBtn.href = gmapsUrl;
    }

    const canEdit = isCable
      ? OMS.auth.hasAnyPermission(['maps.dropcore.edit', 'maps.backbone.edit'])
      : isCustomerCategory(category)
      ? OMS.auth.hasPermission('maps.customer.edit')
      : OMS.auth.hasPermission('maps.odp_odc.edit');
    const canDel = OMS.auth.hasPermission('maps.delete');

    let extraHtml = '';
    if (category === 'odp') {
      const cap = parseInt(item.capacity || 8, 10);
      const odpCodeUp = String(item.code || '').trim().toUpperCase();
      const odpNameUp = String(item.name || '').trim().toUpperCase();
      const corpIds = new Set((state.data.corporates || []).map((x) => String(x.id)));
      const custs = [...(state.data.customers || []), ...(state.data.corporates || [])].filter((c) => {
        const ref = String(c.odpCode || '').trim().toUpperCase();
        return ref && (ref === odpCodeUp || (odpNameUp && ref === odpNameUp));
      });
      const used = custs.length;
      const pct = Math.min(100, Math.round((used / Math.max(1, cap)) * 100));
      const matchedCustIds = new Set();
      const slots = [];
      for (let i = 1; i <= cap; i++) {
        const occ = custs.find((c) => String(c.odpPort || c.portNumber || '').toLowerCase().includes(`port ${i}`) || String(c.portNumber || '') === String(i));
        if (occ) matchedCustIds.add(String(occ.id));
        const occCat = occ && corpIds.has(String(occ.id)) ? 'corporate' : 'customer';
        slots.push(
          occ
            ? `<button type="button" class="detail-port-slot occ" style="cursor:pointer;" title="Klik untuk sorot &amp; berdenyutkan ${esc(occ.name)} di peta" onclick="BNMModule.flyTo('${occCat}', '${esc(occ.id)}')"><span>&#128308; <b>P${i}</b>: ${esc(occ.name)}</span></button>`
            : `<button type="button" class="detail-port-slot free" title="Pasang di Port ${i}" onclick="BNMModule.openAddCustomerFromOdp('${esc(item.id)}', 'Port ${i}')"><span>&#128994; <b>P${i}</b>: Kosong</span></button>`
        );
      }
      const unslottedCusts = custs.filter((c) => !matchedCustIds.has(String(c.id)));
      unslottedCusts.forEach((c) => {
        const cCat = corpIds.has(String(c.id)) ? 'corporate' : 'customer';
        slots.push(
          `<button type="button" class="detail-port-slot occ" style="cursor:pointer;" title="Klik untuk sorot &amp; berdenyutkan ${esc(c.name)} di peta" onclick="BNMModule.flyTo('${cCat}', '${esc(c.id)}')"><span>&#128308; <b>${esc(c.odpPort || 'Terhubung')}</b>: ${esc(c.name)}</span></button>`
        );
      });
      const rawOdcRef = String(item.odcCode || item.parentOdc || '').trim();
      const odcRefUpper = rawOdcRef.toUpperCase();
      const parentOdcObj = odcRefUpper
        ? (state.data.odcs || []).find((o) =>
            String(o.code || '').trim().toUpperCase() === odcRefUpper ||
            String(o.name || '').trim().toUpperCase() === odcRefUpper
          )
        : null;
      const odcHtml = parentOdcObj
        ? `<button type="button" class="btn btn-xs btn-outline" onclick="BNMModule.flyTo('odc', '${esc(parentOdcObj.id)}')" title="Klik untuk sorot &amp; berdenyutkan ODC di peta">&#128205; ${esc(parentOdcObj.code || parentOdcObj.name)}</button>`
        : esc(rawOdcRef || '-');
      extraHtml = `
        <div class="detail-inline-box">
          <div class="flex-between" style="gap:6px; flex-wrap:wrap;">
            <strong>Kapasitas Port ODP (${used}/${cap} &bull; ${pct}%)</strong>
            ${custs.length > 0 ? `<button type="button" class="btn btn-xs btn-primary" onclick="BNMModule.highlightOdpLinkedCustomers('${esc(item.id)}')" title="Sorot &amp; berdenyutkan semua pelanggan yang terhubung ke ODP ini">&#10024; Pilih Semua (${custs.length})</button>` : ''}
          </div>
          <div style="width:100%;height:7px;background:#e2e8f0;border-radius:999px;overflow:hidden;margin:6px 0 8px;">
            <div style="height:100%;width:${pct}%;background:${pct >= 100 ? '#e11d48' : '#2563eb'};"></div>
          </div>
          <div class="detail-port-grid">${slots.join('')}</div>
          ${OMS.auth.hasPermission('maps.customer.edit') ? `<button type="button" class="btn btn-xs btn-primary btn-block" style="margin-top:8px;" onclick="BNMModule.openAddCustomerFromOdp('${esc(item.id)}')">&#10133; Tambah Pelanggan &amp; DropCore di ODP Ini</button>` : ''}
        </div>
        <div class="detail-inline-box" style="background:#faf5ff; border-color:#e9d5ff;">
          <div style="font-size:11px;font-weight:700;color:#7e22ce;margin-bottom:4px;">SUMBER OLT &amp; KONEKTIVITAS</div>
          <div class="detail-spec-grid">
            <div class="detail-spec-card"><strong>OLT:</strong> ${esc(item.oltName || item.oltCode || '-')}</div>
            <div class="detail-spec-card"><strong>Merk:</strong> ${esc(item.oltBrand || '-')}</div>
            <div class="detail-spec-card"><strong>PON:</strong> ${esc(item.ponPort || '-')}</div>
            <div class="detail-spec-card"><strong>Induk ODC:</strong> ${odcHtml}</div>
          </div>
        </div>`;
    } else if (category === 'pop') {
      const devs = global.PopInventoryModule ? global.PopInventoryModule.getDevicesForPop(item.id) : [];
      extraHtml = `
        <div class="detail-spec-grid">
          <div class="detail-spec-card"><div class="text-muted">Jumlah OLT</div><strong>${esc(item.oltCount ?? 1)} Unit OLT</strong></div>
          <div class="detail-spec-card"><div class="text-muted">Kapasitas Uplink</div><strong>${esc(item.uplinkCapacity || '10 Gbps')}</strong></div>
        </div>
        <div class="detail-inline-box" style="background:#eef2ff; border-color:#c7d2fe;">
          <div class="flex-between">
            <div><strong>Perangkat di POP ini: ${devs.length}</strong></div>
            <button type="button" class="btn btn-xs btn-primary" onclick="OMS.router.navigate('pop-inventory')">Kelola Perangkat POP</button>
          </div>
        </div>`;
    } else if (category === 'odc') {
      const cap = parseInt(item.capacity || 96, 10);
      const odcCodeUp = String(item.code || '').trim().toUpperCase();
      const odcNameUp = String(item.name || '').trim().toUpperCase();
      const linkedOdps = (state.data.odps || []).filter((o) => {
        const p = String(o.odcCode || o.parentOdc || '').trim().toUpperCase();
        return p && (p === odcCodeUp || (odcNameUp && p === odcNameUp));
      });
      const used = Math.max(parseInt(item.usedCore ?? item.used ?? 0, 10), linkedOdps.length);
      const pct = Math.min(100, Math.round((used / Math.max(1, cap)) * 100));
      const odpListHtml = linkedOdps.length === 0
        ? '<div class="text-sm text-muted" style="padding:4px 0;">Belum ada ODP yang mengambil induk dari ODC ini.</div>'
        : `<div class="detail-port-grid" style="margin-top:6px;">
            ${linkedOdps.map((o) => `
              <button type="button" class="detail-port-slot occ" style="cursor:pointer;" onclick="BNMModule.flyTo('odp', '${esc(o.id)}')" title="Klik untuk sorot &amp; berdenyutkan ${esc(o.code)} di peta">
                <span>&#128205; <b>${esc(o.code || o.name)}</b>${o.ponPort ? ` (${esc(o.ponPort)})` : ''}</span>
              </button>`).join('')}
          </div>`;
      extraHtml = `
        <div class="detail-inline-box">
          <div class="flex-between"><strong>Utilisasi Core / ODP Terhubung</strong><span>${used}/${cap} (${pct}%)</span></div>
          <div style="width:100%;height:7px;background:#e2e8f0;border-radius:999px;overflow:hidden;margin:6px 0;">
            <div style="height:100%;width:${pct}%;background:#7e22ce;"></div>
          </div>
          <div class="text-sm text-muted">Induk POP/OLT: ${esc(item.popCode || item.parentOlt || '-')}</div>
        </div>
        <div class="detail-inline-box" style="background:#f0fdf4; border-color:#bbf7d0;">
          <div class="flex-between" style="margin-bottom:4px;">
            <span style="font-size:11px;font-weight:700;color:#15803d;">ODP MENGAMBIL DARI ODC INI (${linkedOdps.length})</span>
            ${linkedOdps.length > 0 ? `<button type="button" class="btn btn-xs btn-primary" onclick="BNMModule.highlightOdcLinkedOdps('${esc(item.id)}')" title="Sorot &amp; berdenyutkan semua ODP yang terhubung ke ODC ini">&#10024; Pilih Semua ODP (${linkedOdps.length})</button>` : ''}
          </div>
          ${odpListHtml}
        </div>`;
    } else if (category === 'pole') {
      extraHtml = `
        <div class="detail-spec-grid">
          <div class="detail-spec-card"><div class="text-muted">Tipe Closure</div><strong>${esc(item.closureType || 'Inline 24 Core')}</strong></div>
          <div class="detail-spec-card"><div class="text-muted">Total Splice</div><strong>${esc(item.spliceCount ?? 12)} Core</strong></div>
        </div>`;
    } else if (isCustomerCategory(category)) {
      const rxNum = parseFloat(item.rxPowerDbm ?? item.rxPower);
      const hasRx = Number.isFinite(rxNum);
      const rxColor = !hasRx ? '' : rxNum >= -24 ? 'badge-in' : rxNum >= -27 ? 'badge-info' : 'badge-out';
      const rxText = !hasRx ? 'Belum diukur' : `${rxNum.toFixed(1)} dBm ${rxNum >= -24 ? '(Normal)' : rxNum >= -27 ? '(Waspada)' : '(Tinggi)'}`;
      const copyLine = `${item.ponPort || '-'} | ${item.name || '-'} | ${hasRx ? `${rxNum.toFixed(2)} dBm` : '-'}`;
      extraHtml = `
        <div class="detail-spec-grid">
          <div class="detail-spec-card"><div class="text-muted">Paket Bandwidth</div><strong>${esc(item.package || item.packageName || '-')}</strong></div>
          <div class="detail-spec-card"><div class="text-muted">No. HP Pelanggan</div><strong>${esc(item.phone || '-')}</strong></div>
        </div>
        <div class="detail-inline-box">
          <div class="flex-between" style="margin-bottom:6px; flex-wrap:wrap; gap:4px;">
            <strong style="color:var(--primary);">${esc(item.oltCode || 'OLT Terhubung')}</strong>
            ${canEdit ? `<div class="btn-group">
              <button type="button" class="btn btn-xs btn-secondary" onclick="BNMModule.toggleDetailCustomerOltPon('${esc(item.id)}')">&#9999; Update PON</button>
              <button type="button" class="btn btn-xs btn-outline" onclick="BNMModule.syncSingleCustomerRx('${esc(item.id)}')">&#128260; Sync Rx</button>
            </div>` : ''}
          </div>
          <div class="flex-between" style="margin-bottom:4px;">
            <span>Redaman (Rx):</span>
            <span><span class="badge ${rxColor}">${esc(rxText)}</span> ${hasRx ? `<button type="button" class="btn btn-xs btn-outline" onclick="BNMModule.copyRedamanText('${esc(copyLine.replace(/'/g, ''))}', 'Redaman ${esc(item.name || '')}')">&#128203; Salin</button>` : ''}</span>
          </div>
          <div class="text-sm text-muted">${esc(item.ponPort || '-')} &bull; MAC/SN: <code>${esc(item.onuMac || '-')}</code></div>
          <div id="editCustOltPonBox" class="hidden" style="margin-top:8px; padding-top:8px; border-top:1px dashed #cbd5e1;">
            <div class="form-group" style="margin-bottom:6px;">
              <label for="detailCustOltSelect" style="font-size:11px;">1. Pilih OLT</label>
              <select id="detailCustOltSelect" onchange="BNMModule.onDetailCustOltChange()"></select>
            </div>
            <div class="form-row" style="gap:6px;">
              <div class="form-group" style="margin-bottom:6px;">
                <label for="detailCustPonSelect" style="font-size:11px;">2. Port PON</label>
                <select id="detailCustPonSelect" onchange="BNMModule.renderDetailCustOnuOptions()"></select>
              </div>
              <div class="form-group" style="margin-bottom:6px;">
                <label for="detailCustOnuSelect" style="font-size:11px;">3. ONU di PON</label>
                <select id="detailCustOnuSelect"></select>
              </div>
            </div>
            <button type="button" class="btn btn-xs btn-primary btn-block" onclick="BNMModule.saveCustomerOltPonUpdate('${esc(item.id)}')">&#128190; Simpan Update OLT &amp; PON</button>
          </div>
        </div>
        ${(() => {
          const rawOdpRef = String(item.odpCode || '').trim();
          const odpRefUpper = rawOdpRef.toUpperCase();
          const parentOdpObj = odpRefUpper
            ? (state.data.odps || []).find((o) =>
                String(o.code || '').trim().toUpperCase() === odpRefUpper ||
                String(o.name || '').trim().toUpperCase() === odpRefUpper
              )
            : null;
          const odpPortTxt = item.odpPort || (item.portNumber ? `Port ${item.portNumber}` : '-');
          const odpBtnHtml = parentOdpObj
            ? `<button type="button" class="btn btn-xs btn-outline" onclick="BNMModule.flyTo('odp', '${esc(parentOdpObj.id)}')" title="Klik untuk sorot &amp; berdenyutkan ODP sumber di peta">&#128205; ${esc(parentOdpObj.code || parentOdpObj.name)}</button>`
            : esc(rawOdpRef || '-');
          return `
        <div class="detail-inline-box" style="background:#faf5ff; border-color:#e9d5ff;">
          <div class="flex-between" style="gap:6px; flex-wrap:wrap;">
            <div><strong>ODP Sumber:</strong> ${odpBtnHtml}</div>
            <span class="badge badge-info">${esc(odpPortTxt)}</span>
          </div>
        </div>`;
        })()}`;
    }

    const cableLen = item.estLengthM || calcPolylineMeters(getCablePoints(item));
    const cableCores = item.coreCount || item.cores || 12;
    const cableKindLabel = CABLE_STYLE_MAP[normalizeCableKind(item.cableType || item.type)]?.label || 'Jalur Kabel';

    body.innerHTML = `
      <div style="font-size:0.85rem; line-height:1.55;">
        <h4 style="margin:0 0 6px; font-size:1rem;">${esc(item.name || item.code || category)}</h4>
        <div style="margin-bottom:8px; display:flex; flex-wrap:wrap; gap:4px;">
          <span class="badge badge-info">${esc(typeLabelMap[category] || category.toUpperCase())}</span>
          <span class="badge">${esc(getItemAreaName(item) || 'Semua Wilayah')}</span>
          ${getStatusBadgeHtml(item.status)}
        </div>
        ${!isCable ? `<div><strong>Koordinat:</strong> <code>${item.lat}, ${item.lng}</code></div>` : `<div><strong>Kategori / Core:</strong> ${esc(cableKindLabel)} &bull; ${cableCores} Core (${cableLen} m)</div>`}
        ${item.address ? `<div><strong>Alamat:</strong> <span style="white-space:pre-line; word-break:break-word;">${esc(item.address)}</span></div>` : ''}
        <div class="detail-inline-box" style="background:#f0f9ff; border-color:#bae6fd;">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px;">
            <strong>Deskripsi Aset:</strong>
            ${canEdit ? `<button type="button" class="btn btn-xs btn-outline" id="btnInlineEditDesc">${item.description ? '&#9999; Edit' : '+ Tambah'}</button>` : ''}
          </div>
          <div id="inlineDescView" style="white-space:pre-line; word-break:break-word; line-height:1.5; margin-top:4px;">${item.description ? esc(item.description) : '<span class="text-muted text-sm">Belum ada deskripsi.</span>'}</div>
          ${canEdit ? `
            <div id="inlineDescEditor" class="hidden" style="margin-top:6px;">
              <textarea id="inlineDescTextarea" rows="3" placeholder="Tulis deskripsi aset (tekan Enter untuk baris baru)..." style="width:100%; font-size:12.5px;">${esc(item.description || '')}</textarea>
              <div style="display:flex; gap:6px; justify-content:flex-end; margin-top:6px;">
                <button type="button" class="btn btn-xs btn-outline" id="btnInlineCancelDesc">Batal</button>
                <button type="button" class="btn btn-xs btn-primary" id="btnInlineSaveDesc">Simpan Deskripsi</button>
              </div>
            </div>` : ''}
        </div>
        ${item.notes ? `<div class="detail-inline-box" style="background:#fffbeb; border-color:#fde68a;"><strong>Catatan Lapangan:</strong><div style="white-space:pre-line; word-break:break-word; line-height:1.5; margin-top:2px;">${esc(item.notes)}</div></div>` : ''}
        ${item.photoName ? `<div class="text-sm text-muted" style="margin-top:6px;">&#128247; Foto: ${esc(item.photoName)}</div>` : ''}
        ${extraHtml}
        ${isCustomerCategory(category) ? `<div class="text-sm text-muted" style="margin-top:8px;">${canEdit ? '&#9995; Geser marker langsung di peta atau klik Edit Data untuk koreksi koordinat.' : '&#128205; Mode baca-saja untuk pelanggan.'}</div>` : ''}
      </div>
    `;
    body.scrollTop = 0;

    if (canEdit) {
      const btnToggle = document.getElementById('btnInlineEditDesc');
      const viewEl = document.getElementById('inlineDescView');
      const editorEl = document.getElementById('inlineDescEditor');
      const taEl = document.getElementById('inlineDescTextarea');
      btnToggle?.addEventListener('click', () => {
        editorEl?.classList.remove('hidden');
        viewEl?.classList.add('hidden');
        btnToggle?.classList.add('hidden');
        taEl?.focus();
      });
      document.getElementById('btnInlineCancelDesc')?.addEventListener('click', () => {
        if (taEl) taEl.value = item.description || '';
        editorEl?.classList.add('hidden');
        viewEl?.classList.remove('hidden');
        btnToggle?.classList.remove('hidden');
      });
      document.getElementById('btnInlineSaveDesc')?.addEventListener('click', () => {
        const nextDesc = (taEl?.value || '').trim();
        item.description = nextDesc;
        state.data.auditLogs.unshift({
          ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
          actor: OMS.auth.getUser()?.username || 'operator',
          action: `${category}.edit_description`,
          obj: item.code || item.name,
          summary: `Edit deskripsi langsung pada ${item.name || item.code}`,
        });
        scheduleSync();
        if (viewEl) {
          viewEl.innerHTML = nextDesc ? esc(nextDesc) : '<span class="text-muted text-sm">Belum ada deskripsi.</span>';
        }
        if (btnToggle) btnToggle.innerHTML = nextDesc ? '&#9999; Edit' : '+ Tambah';
        editorEl?.classList.add('hidden');
        viewEl?.classList.remove('hidden');
        btnToggle?.classList.remove('hidden');
        renderAssetTable();
        toast('Deskripsi aset berhasil disimpan!');
      });
    }

    if (footer) {
      footer.innerHTML = `
        ${gmapsUrl ? `<a href="${gmapsUrl}" target="_blank" rel="noopener noreferrer" class="btn btn-xs btn-outline">&#127760; Google Maps</a>` : ''}
        ${canEdit ? `<button type="button" class="btn btn-xs btn-primary" onclick="BNMModule.openEditAsset('${esc(category)}', '${esc(item.id)}')">&#9999; Edit Data</button>` : ''}
        ${isCable && canEdit ? `<button type="button" class="btn btn-xs btn-secondary" onclick="BNMModule.startEditCableRoute('${esc(item.id)}')">&#128256; Geser Rute</button>` : ''}
        ${category === 'odp' && OMS.auth.hasPermission('maps.dropcore.edit') ? `<button type="button" class="btn btn-xs btn-secondary" onclick="BNMModule.startDrawDropcoreFrom('${esc(item.id)}')">&#128268; Tarik DropCore</button>` : ''}
        ${canDel ? `<button type="button" class="btn btn-xs btn-danger" onclick="BNMModule.deleteAsset('${esc(category)}', '${esc(item.id)}')">&#128465; Hapus</button>` : ''}
      `;
    }

    panel.classList.remove('hidden');
    if (typeof global.refreshLucideIcons === 'function') global.refreshLucideIcons();
    syncMapToolsBtnState();
  }

  // ==================== ASSET TABLE VIEW ====================
  function renderAssetTable() {
    const head = document.getElementById('assetTableHead');
    const tbody = document.getElementById('assetTableBody');
    if (!head || !tbody) return;

    const counts = {
      tabCountPop: getVisibleAssets(state.data.pops).length,
      tabCountOdc: getVisibleAssets(state.data.odcs).length,
      tabCountOdp: getVisibleAssets(state.data.odps).length,
      tabCountCustomer: getVisibleAssets(state.data.customers).length,
      tabCountCorporate: getVisibleAssets(state.data.corporates).length,
      tabCountPole: getVisibleAssets(state.data.jointboxes).length,
      tabCountTiang: getVisibleAssets(state.data.poles).length,
      tabCountSpareCable: getVisibleAssets(state.data.spareCables).length,
      tabCountCable: getVisibleAssets(state.data.cables).length,
    };
    Object.entries(counts).forEach(([id, v]) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(v);
    });

    const tab = state.activeAssetTab;
    document.getElementById('cableSubtypeFilter')?.classList.toggle('hidden', tab !== 'cable');

    const kw = (document.getElementById('assetTableSearch')?.value || '').trim().toLowerCase();
    const cableSub = document.getElementById('cableSubtypeFilter')?.value || 'ALL';

    let rows = getVisibleAssets(state.data[CATEGORY_PLURAL[tab]] || []);
    if (tab === 'cable' && cableSub !== 'ALL') rows = rows.filter((r) => normalizeCableKind(r.cableType || r.type) === normalizeCableKind(cableSub));
    if (kw) {
      rows = rows.filter((r) =>
        [r.code, r.name, r.area, r.odpCode, r.oltCode, r.onuMac, r.address, r.notes].join(' ').toLowerCase().includes(kw)
      );
    }

    const canDel = OMS.auth.hasPermission('maps.delete');
    const canEditRow = (cat) => (cat === 'cable'
      ? OMS.auth.hasAnyPermission(['maps.dropcore.edit', 'maps.backbone.edit'])
      : isCustomerCategory(cat)
      ? OMS.auth.hasPermission('maps.customer.edit')
      : OMS.auth.hasPermission('maps.odp_odc.edit'));
    const bulkBtn = document.getElementById('btnBulkDeleteAssets');
    if (bulkBtn) bulkBtn.classList.toggle('hidden', !canDel);

    head.innerHTML = tab === 'cable'
      ? `<tr><th><input type="checkbox" id="selectAllAssetsCb" /></th><th>Kode/Nama</th><th>Tipe</th><th>Core</th><th>Panjang</th><th>Area</th><th>Aksi</th></tr>`
      : `<tr><th><input type="checkbox" id="selectAllAssetsCb" /></th><th>Kode</th><th>Nama</th><th>Wilayah</th><th>Koordinat</th><th>Info/Status</th><th>Aksi</th></tr>`;

    tbody.innerHTML = rows.length === 0
      ? '<tr><td colspan="7" class="text-center text-muted">Tidak ada data aset pada filter ini.</td></tr>'
      : rows.map((r) => {
          if (tab === 'cable') {
            const cKind = normalizeCableKind(r.cableType || r.type);
            const cLabel = CABLE_STYLE_MAP[cKind]?.label || cKind;
            const cLen = r.estLengthM || calcPolylineMeters(getCablePoints(r));
            return `<tr>
              <td><input type="checkbox" class="asset-bulk-cb" value="${esc(r.id)}" /></td>
              <td><strong>${esc(r.name)}</strong>${r.code ? `<div class="text-sm text-muted">${esc(r.code)}</div>` : ''}</td>
              <td><span class="badge badge-info">${esc(cLabel)}</span></td>
              <td>${r.coreCount || r.cores || 12} Core</td>
              <td>${cLen} m</td>
              <td>${esc(getItemAreaName(r) || '-')}</td>
              <td>
                <div class="btn-group">
                  <button type="button" class="btn btn-xs btn-outline" onclick="BNMModule.flyTo('cable', '${esc(r.id)}')">&#128205; Peta</button>
                  ${canEditRow('cable') ? `<button type="button" class="btn-icon-edit" onclick="BNMModule.openEditAsset('cable', '${esc(r.id)}')">Edit</button>` : ''}
                  ${canDel ? `<button type="button" class="btn-icon-danger" onclick="BNMModule.deleteAsset('cable', '${esc(r.id)}')">Hapus</button>` : ''}
                </div>
              </td>
            </tr>`;
          }
          const extraInfo = tab === 'odp'
            ? `${r.usedPorts || 0}/${r.capacity || 8} port`
            : isCustomerCategory(tab)
            ? `${esc(r.odpCode || '-')} &bull; ${r.rxPowerDbm ?? '-'} dBm`
            : esc(r.status || 'Aktif');
          return `<tr>
            <td><input type="checkbox" class="asset-bulk-cb" value="${esc(r.id)}" /></td>
            <td><code>${esc(r.code)}</code></td>
            <td><strong>${esc(r.name)}</strong></td>
            <td>${esc(r.area || '-')}</td>
            <td class="text-sm"><code>${Number(r.lat).toFixed(5)}, ${Number(r.lng).toFixed(5)}</code></td>
            <td class="text-sm">${extraInfo}</td>
            <td>
              <div class="btn-group">
                <button type="button" class="btn btn-xs btn-outline" onclick="BNMModule.flyTo('${esc(tab)}', '${esc(r.id)}')">&#128205; Peta</button>
                ${canEditRow(tab) ? `<button type="button" class="btn-icon-edit" onclick="BNMModule.openEditAsset('${esc(tab)}', '${esc(r.id)}')">Edit</button>` : ''}
                ${canDel ? `<button type="button" class="btn-icon-danger" onclick="BNMModule.deleteAsset('${esc(tab)}', '${esc(r.id)}')">Hapus</button>` : ''}
              </div>
            </td>
          </tr>`;
        }).join('');

    document.getElementById('selectAllAssetsCb')?.addEventListener('change', (e) => {
      document.querySelectorAll('.asset-bulk-cb').forEach((cb) => { cb.checked = e.target.checked; });
    });
  }

  // ==================== OLT & ONU MONITOR + COPY PNG + RENAME ====================
  function renderOltView() {
    const allowed = OMS.auth.getAllowedAreas();
    const visibleOlts = allowed
      ? state.data.olts.filter((o) => !o.area || allowed.some((a) => a.toLowerCase() === String(o.area).toLowerCase()))
      : state.data.olts;

    const listEl = document.getElementById('oltListGrid');
    const oltSel = document.getElementById('oltSelect');

    const canManageOlt = OMS.auth.hasPermission('olt.manage');
    const canSyncOlt = OMS.auth.hasPermission('olt.sync');
    const canSeeSecrets = Boolean(OMS.auth.canViewDeviceSecrets && OMS.auth.canViewDeviceSecrets());
    const countBadgeEl = document.getElementById('oltListCountBadge');
    if (countBadgeEl) countBadgeEl.textContent = String(visibleOlts.length);
    const cardKw = (document.getElementById('oltCardSearch')?.value || '').trim().toLowerCase();
    const filteredCards = cardKw
      ? visibleOlts.filter((o) => (canSeeSecrets ? [o.name, o.ip, o.brand, o.model, o.area] : [o.name, o.brand, o.model, o.area]).join(' ').toLowerCase().includes(cardKw))
      : visibleOlts;

    if (listEl) {
      listEl.innerHTML = filteredCards.length === 0
        ? `<div class="card"><div class="card-body text-muted">${visibleOlts.length === 0 ? 'Belum ada perangkat OLT terdaftar.' : 'Tidak ada perangkat OLT sesuai pencarian.'}</div></div>`
        : filteredCards.map((o) => {
          const st = String(o.status || 'unknown').toLowerCase();
          const badgeCls = st === 'active' ? 'badge-in' : st === 'checking' ? 'badge-dismantle' : 'badge-out';
          const badgeTxt = st === 'active' ? 'AKTIF' : st === 'auth_failed' ? 'AUTH GAGAL' : st === 'checking' ? 'CEK...' : 'OFFLINE';
          const endpointHtml = canSeeSecrets
            ? `<code>${esc(o.ip)}:${o.port || 23}</code> (${o.latencyMs || '-'}ms)`
            : `<span class="text-muted">IP &amp; Port disembunyikan</span> (${o.latencyMs || '-'}ms)`;
          return `
          <div class="card">
            <div class="card-header card-header-flex">
              <div>
                <strong>${esc(o.name)}</strong>
                ${o.model ? `<div class="text-muted text-sm">${esc(o.model)}</div>` : ''}
              </div>
              <span class="badge ${badgeCls}">${badgeTxt}</span>
            </div>
            <div class="card-body">
              <div class="text-sm text-muted" style="margin-bottom:6px;">${esc(o.brand)} &bull; ${esc(o.protocol)} &bull; ${o.ponCount || 8} PON &bull; ${(o.onus || []).length} ONU${o.area ? ` &bull; ${esc(o.area)}` : ''}</div>
              <div class="text-sm">${endpointHtml}${o.lastSync ? ` &bull; Sync: ${esc(o.lastSync)}` : ''}</div>
              ${o.lastError && st !== 'active' ? `<div class="text-sm text-danger" style="margin-top:4px;">${esc(o.lastError)}</div>` : ''}
              <div class="filter-bar" style="margin-top:10px;">
                <button type="button" class="btn btn-sm btn-outline" onclick="BNMModule.focusOltOnu('${esc(o.id)}')">&#128202; Cek PON</button>
                ${canSyncOlt ? `<button type="button" class="btn btn-sm btn-primary" onclick="BNMModule.syncOlt('${esc(o.id)}')">&#128260; Sync</button>` : ''}
                ${canManageOlt ? `<button type="button" class="btn btn-sm btn-outline" onclick="BNMModule.editOlt('${esc(o.id)}')">Edit</button>` : ''}
                ${canManageOlt ? `<button type="button" class="btn btn-sm btn-danger-outline" onclick="BNMModule.deleteOlt('${esc(o.id)}')">Hapus</button>` : ''}
              </div>
            </div>
          </div>`;
        }).join('');
    }

    if (oltSel) {
      const prev = oltSel.value || '';
      const oltSearchKw = (document.getElementById('oltSelectSearch')?.value || '').trim().toLowerCase();
      const getPonMatches = (o) => {
        if (!oltSearchKw || !o?.ponDescriptions || typeof o.ponDescriptions !== 'object') return [];
        return Object.entries(o.ponDescriptions)
          .filter(([pon, desc]) => {
            const p = String(pon || '').trim();
            const d = String(desc || '').trim();
            return d && (d.toLowerCase().includes(oltSearchKw) || `${p} ${d}`.toLowerCase().includes(oltSearchKw));
          })
          .map(([pon, desc]) => ({ pon: String(pon).trim(), desc: String(desc).trim() }));
      };
      const matchedOlts = oltSearchKw
        ? visibleOlts.filter((o) =>
            [o.name, o.brand, o.model, o.area].join(' ').toLowerCase().includes(oltSearchKw) ||
            getPonMatches(o).length > 0
          )
        : visibleOlts;
      oltSel.innerHTML = `<option value="">-- ${oltSearchKw ? `Hasil: ${matchedOlts.length} OLT` : 'Pilih OLT'} --</option>` +
        '<option value="ALL">Semua OLT</option>' +
        matchedOlts.map((o) => {
          const hits = getPonMatches(o);
          const hitTxt = hits.length ? ` — ${hits.map((h) => `${h.pon}: ${h.desc}`).join(', ')}` : '';
          return `<option value="${esc(o.id)}">${esc(o.name)}${esc(hitTxt)} (${(o.onus || []).length} ONU)</option>`;
        }).join('');
      if (oltSearchKw) {
        if (matchedOlts.some((o) => o.id === prev) && matchedOlts.length > 1) {
          oltSel.value = prev;
        } else if (matchedOlts.length === 1) {
          oltSel.value = matchedOlts[0].id;
        } else if (matchedOlts.some((o) => o.id === prev)) {
          oltSel.value = prev;
        } else {
          oltSel.value = '';
        }
        const selectedMatch = matchedOlts.find((o) => o.id === oltSel.value);
        const ponHits = selectedMatch ? getPonMatches(selectedMatch) : [];
        if (oltSearchKw !== state.lastOltSearchKw && ponHits.length === 1) {
          state.pendingMatchedPonFromSearch = ponHits[0].pon;
        }
        state.lastOltSearchKw = oltSearchKw;
      } else {
        state.lastOltSearchKw = '';
        state.pendingMatchedPonFromSearch = '';
        if (prev === '' || prev === 'ALL' || matchedOlts.some((o) => o.id === prev)) {
          oltSel.value = prev;
        }
      }
    }

    renderOltOnuTable(visibleOlts);
  }

  function parsePonParts(label) {
    const raw = String(label || '').trim();
    if (!raw) return { frame: '1', slot: '2', pon: 0, label: '' };
    const threePart = raw.match(/(\d+)\s*[\/:\s]\s*(\d+)\s*[\/:\s]\s*(\d+)\s*$/);
    if (threePart) {
      return {
        frame: threePart[1],
        slot: threePart[2],
        pon: parseInt(threePart[3], 10) || 0,
        label: raw,
      };
    }
    const twoPart = raw.match(/(\d+)\s*[\/:\s]\s*(\d+)\s*$/);
    if (twoPart) {
      return {
        frame: '1',
        slot: twoPart[1],
        pon: parseInt(twoPart[2], 10) || 0,
        label: raw,
      };
    }
    const numMatch = raw.match(/(\d+)\s*$/);
    return {
      frame: '1',
      slot: '2',
      pon: numMatch ? (parseInt(numMatch[1], 10) || 0) : 0,
      label: raw,
    };
  }

  function extractPonNumberFromLabel(label) {
    return parsePonParts(label).pon;
  }

  function isSamePonTarget(onu, targetLabel, targetNum) {
    const t = String(targetLabel || '').trim();
    if (t && t.includes('/')) {
      const onuName = String(onu?.ponName || '').trim();
      if (onuName && onuName.includes('/')) {
        if (onuName === t) return true;
        const stripOlt = (s) => s.replace(/^(?:gpon|epon)-olt_/i, '');
        if (!/^(?:gpon|epon)-olt_/i.test(t) || !/^(?:gpon|epon)-olt_/i.test(onuName)) {
          return stripOlt(onuName) === stripOlt(t);
        }
        return false;
      }
    }
    if (t && String(onu?.ponName || '').trim() === t) return true;
    const n = targetNum || extractPonNumberFromLabel(t);
    return n > 0 && extractPonNumberFromLabel(onu?.ponName || onu?.ponPort) === n;
  }

  function getOltPonDescription(olt, ponLabel) {
    const map = olt?.ponDescriptions;
    if (!map || typeof map !== 'object') return '';
    const key = String(ponLabel || '').trim();
    if (!key) return '';
    return String(map[key] || '').trim();
  }

  function detectOltPonPrefix(olt) {
    if (!olt) return { mode: 'pon', prefix: 'PON ' };
    const onus = Array.isArray(olt.onus) ? olt.onus : [];
    for (const u of onus) {
      const candidate = String(u.ponName || u.onuId || '').replace(/^(?:EPON|GPON|PON)(?:-ONU)?[_\s-]*/i, '').split(':')[0].trim();
      const m3 = candidate.match(/^(\d+\/\d+)\/\d+$/);
      if (m3) return { mode: 'slash3', prefix: `${m3[1]}/` };
      const m2 = candidate.match(/^(\d+)\/\d+$/);
      if (m2 && !/^PON/i.test(String(u.ponName || ''))) return { mode: 'slash2', prefix: `${m2[1]}/` };
    }
    const cli = String(olt.customPonCli || '').trim();
    if (cli) {
      const mLit3 = cli.match(/(\d+\/\d+)\/\{PON\}/i);
      if (mLit3) return { mode: 'slash3', prefix: `${mLit3[1]}/` };
      if (/\{FRAME\}\/\{SLOT\}\/\{PON\}/i.test(cli)) return { mode: 'slash3', prefix: '1/2/' };
      const mLit2 = cli.match(/(\d+)\/\{PON\}/i);
      if (mLit2) return { mode: 'slash2', prefix: `${mLit2[1]}/` };
    }
    const brand = String(olt.brand || '').toLowerCase();
    if (brand.includes('zte')) return { mode: 'slash3', prefix: '1/2/' };
    if (brand.includes('huawei')) return { mode: 'slash3', prefix: '0/1/' };
    if (/(hsgq|c-?data|vsol|hioso|fiberhome)/i.test(brand)) return { mode: 'slash2', prefix: '0/' };
    return { mode: 'pon', prefix: 'PON ' };
  }

  function getDefaultPonFormatForBrand(brand) {
    const b = String(brand || '').toLowerCase();
    if (b.includes('zte')) return 'gpon-olt_1/2/{PON}';
    if (b.includes('huawei')) return '0/1/{PON}';
    if (/(hsgq|c-?data|vsol|hioso|fiberhome)/i.test(b)) return '0/{PON}';
    return 'PON {PON}';
  }

  function applyCustomPonFormat(fmt, ponNum) {
    const f = String(fmt || '').trim();
    if (!f) return '';
    if (/\{PON\}/i.test(f)) return f.replace(/\{PON\}/gi, String(ponNum));
    if (/[\/\s_-]$/.test(f)) return `${f}${ponNum}`;
    if (/\d+$/.test(f)) return f.replace(/\d+$/, String(ponNum));
    return `${f} ${ponNum}`;
  }

  function formatOltPonLabel(olt, ponNum) {
    const n = parseInt(ponNum, 10);
    if (!Number.isFinite(n) || n < 1) return String(ponNum || '-');
    if (olt?.ponFormat && String(olt.ponFormat).trim()) {
      return applyCustomPonFormat(olt.ponFormat, n);
    }
    const onus = Array.isArray(olt?.onus) ? olt.onus : [];
    const existingWithName = onus.find((u) => {
      if (!u.ponName || /^PON\s+\d+$/i.test(u.ponName)) return false;
      return extractPonNumberFromLabel(u.ponName || u.ponPort) === n;
    });
    if (existingWithName) return existingWithName.ponName;
    const fmt = detectOltPonPrefix(olt);
    return `${fmt.prefix}${n}`;
  }

  function renderOltOnuTable(visibleOlts) {
    const tbody = document.getElementById('oltOnuTableBody');
    const ponSel = document.getElementById('oltFilterPon');
    const syncPonBtn = document.getElementById('btnSyncSelectedPon');
    if (!tbody) return;

    const selOltId = document.getElementById('oltSelect')?.value || '';
    const selPon = ponSel?.value || '';
    const selStatus = document.getElementById('oltFilterStatus')?.value || 'ALL';
    const selRed = document.getElementById('oltFilterRedaman')?.value || 'ALL';
    const kw = (document.getElementById('oltOnuSearch')?.value || '').trim().toLowerCase();

    const ponSet = new Set();
    let rows = [];
    visibleOlts.forEach((olt) => {
      if (selOltId && selOltId !== 'ALL' && olt.id !== selOltId) return;
      const oltHasMultiSlot = (olt.onus || []).some((u) => /^(?:(?:gpon|epon)-olt_)?\d+\/\d+\/\d+$/i.test(String(u.ponName || '').trim()));
      const oltPonNums = new Set();
      (olt.onus || []).forEach((onu) => {
        const ponNum = extractPonNumberFromLabel(onu.ponName || onu.ponPort);
        const rawPonName = String(onu.ponName || '').trim();
        const hasStructuredPonName = Boolean(rawPonName && rawPonName.includes('/') && rawPonName !== '-');
        const displayPon = hasStructuredPonName
          ? rawPonName
          : formatOltPonLabel(olt, ponNum);
        if (displayPon && displayPon !== '-') {
          ponSet.add(displayPon);
          if (ponNum > 0) oltPonNums.add(ponNum);
        }
        rows.push({ olt, onu, displayPon });
      });
      if (selOltId && selOltId !== 'ALL' && !oltHasMultiSlot) {
        const pCount = Math.min(16, Math.max(1, parseInt(olt.ponCount || '8', 10)));
        for (let p = 1; p <= pCount; p++) {
          if (!oltPonNums.has(p)) ponSet.add(formatOltPonLabel(olt, p));
        }
      }
    });

    if (ponSel) {
      const selectedOltForPon = selOltId && selOltId !== 'ALL'
        ? visibleOlts.find((o) => o.id === selOltId)
        : null;
      const sortedPons = Array.from(ponSet).sort((a, b) => {
        const pa = parsePonParts(a);
        const pb = parsePonParts(b);
        if (pa.frame !== pb.frame) return Number(pa.frame) - Number(pb.frame);
        if (pa.slot !== pb.slot) return Number(pa.slot) - Number(pb.slot);
        return pa.pon !== pb.pon ? pa.pon - pb.pon : String(a).localeCompare(String(b));
      });
      ponSel.innerHTML = '<option value="">-- Pilih Port PON --</option>' +
        '<option value="ALL">Semua Port PON</option>' +
        sortedPons.map((p) => {
          const desc = selectedOltForPon ? getOltPonDescription(selectedOltForPon, p) : '';
          const label = desc ? `${p} — ${desc}` : p;
          return `<option value="${esc(p)}">${esc(label)}</option>`;
        }).join('');
      if (state.pendingMatchedPonFromSearch && ponSet.has(state.pendingMatchedPonFromSearch)) {
        ponSel.value = state.pendingMatchedPonFromSearch;
        state.pendingMatchedPonFromSearch = '';
      } else if (selPon === '' || selPon === 'ALL' || ponSet.has(selPon)) {
        ponSel.value = selPon;
      } else {
        const stripOlt = (s) => String(s || '').trim().replace(/^(?:gpon|epon)-olt_/i, '');
        const bareSel = stripOlt(selPon);
        const exactBare = bareSel && bareSel.includes('/')
          ? sortedPons.find((p) => stripOlt(p) === bareSel)
          : null;
        if (exactBare) {
          ponSel.value = exactBare;
        } else {
          const selNum = extractPonNumberFromLabel(selPon);
          const matched = sortedPons.find((p) => extractPonNumberFromLabel(p) === selNum);
          if (matched) ponSel.value = matched;
        }
      }
    }

    const activePon = ponSel?.value || selPon;
    const canSyncWholeOlt = Boolean(selOltId && selOltId !== 'ALL');
    const syncOltBtn = document.getElementById('btnSyncSelectedOlt');
    if (syncOltBtn) {
      syncOltBtn.disabled = !canSyncWholeOlt;
      syncOltBtn.title = canSyncWholeOlt
        ? 'Sinkronkan seluruh port PON pada OLT terpilih'
        : 'Pilih OLT terlebih dahulu';
    }
    const canEditPonSingle = Boolean(selOltId && selOltId !== 'ALL' && activePon && activePon !== 'ALL');
    if (syncPonBtn) {
      syncPonBtn.disabled = !canEditPonSingle;
      syncPonBtn.title = canEditPonSingle
        ? `Sinkronkan khusus ${activePon} pada OLT terpilih`
        : 'Pilih OLT dan Port PON spesifik terlebih dahulu untuk sync per PON';
    }
    const editPonDescBtn = document.getElementById('btnEditPonDesc');
    if (editPonDescBtn) {
      editPonDescBtn.disabled = !canEditPonSingle;
      editPonDescBtn.title = canEditPonSingle
        ? `Tambah / Edit deskripsi untuk ${activePon} pada OLT terpilih`
        : 'Pilih OLT dan Port PON spesifik terlebih dahulu';
    }

    const activePonNum = activePon && activePon !== 'ALL' ? extractPonNumberFromLabel(activePon) : 0;
    const ponScopedRows = rows.filter(({ onu, displayPon }) => {
      if (!selOltId) return false;
      if (activePon && activePon !== 'ALL') {
        return String(displayPon || '') === String(activePon) || isSamePonTarget(onu, activePon, activePonNum);
      }
      return Boolean(activePon);
    });

    const sumEl = document.getElementById('oltSummaryCards');
    if (sumEl) {
      const selectedOltObj = selOltId && selOltId !== 'ALL'
        ? visibleOlts.find((o) => o.id === selOltId)
        : null;
      const oltTitle = selectedOltObj
        ? esc(selectedOltObj.name)
        : (selOltId === 'ALL' ? `Semua OLT (${visibleOlts.length})` : `${visibleOlts.length} OLT`);
      const oltMeta = selectedOltObj
        ? `${esc(selectedOltObj.brand || 'OLT')}${activePon && activePon !== 'ALL' ? ` &bull; ${esc(activePon)}` : activePon === 'ALL' ? ' &bull; Semua PON' : ' &bull; Pilih PON'}`
        : (selOltId === 'ALL' ? 'Menampilkan seluruh OLT' : 'Pilih OLT untuk cek daftar ONU');

      const hasActiveScope = Boolean((selOltId && activePon) || kw);
      const statSource = (selOltId && activePon) ? ponScopedRows : (kw ? rows : []);
      let totalOnus = 0, onlineOnus = 0, offlineOnus = 0;
      if (hasActiveScope) {
        statSource.forEach(({ onu }) => {
          totalOnus++;
          if (/offline|los|down/i.test(String(onu.status || ''))) offlineOnus++;
          else onlineOnus++;
        });
      }
      const activePonDesc = selectedOltObj && activePon && activePon !== 'ALL'
        ? getOltPonDescription(selectedOltObj, activePon)
        : '';
      const ponScopeLabel = activePon && activePon !== 'ALL'
        ? `PON ${esc(activePon)}${activePonDesc ? ` &bull; ${esc(activePonDesc)}` : ''}`
        : (activePon === 'ALL' ? 'Semua Port PON' : (kw ? 'Hasil pencarian' : 'Pilih OLT & Port PON'));

      sumEl.innerHTML = `
        <div class="stat-card"><div class="stat-label">${selectedOltObj ? 'OLT Dipilih' : 'Total OLT'}</div><div class="stat-value" style="${selectedOltObj ? 'font-size:1.25rem;line-height:1.25;word-break:break-word;' : ''}">${oltTitle}</div><div class="stat-meta">${oltMeta}</div></div>
        <div class="stat-card stat-dismantle"><div class="stat-label">Total ONU</div><div class="stat-value text-dismantle">${totalOnus}</div><div class="stat-meta">${ponScopeLabel}</div></div>
        <div class="stat-card stat-in"><div class="stat-label">ONU Online</div><div class="stat-value text-success">${onlineOnus}</div><div class="stat-meta">${ponScopeLabel}</div></div>
        <div class="stat-card stat-out"><div class="stat-label">ONU Offline / LOS</div><div class="stat-value text-danger">${offlineOnus}</div><div class="stat-meta">${ponScopeLabel}</div></div>
      `;
    }

    if ((!selOltId || !activePon) && !kw) {
      state.lastFilteredOnus = [];
      tbody.innerHTML = '<tr><td colspan="8" class="text-center text-muted">Pilih <strong>OLT</strong> dan <strong>Port PON</strong> di atas untuk menampilkan daftar ONU (atau klik <strong>Sync PON Ini</strong>).</td></tr>';
      return;
    }

    rows = rows.filter(({ olt, onu, displayPon }) => {
      if (activePon && activePon !== 'ALL') {
        if (String(displayPon || '') !== String(activePon) && !isSamePonTarget(onu, activePon, activePonNum)) {
          return false;
        }
      }
      const isOff = /offline|los|down/i.test(String(onu.status || ''));
      if (selStatus === 'Online' && isOff) return false;
      if (selStatus === 'Offline' && !isOff) return false;
      const rx = parseFloat(onu.rxPowerDbm);
      if (selRed === 'GOOD' && !(rx >= -24)) return false;
      if (selRed === 'WARN' && !(rx < -24 && rx >= -27)) return false;
      if (selRed === 'BAD' && !(rx < -27)) return false;
      if (kw) {
        const h = [olt.name, onu.onuId, onu.name, onu.mac, onu.ponPort, displayPon].join(' ').toLowerCase();
        if (!h.includes(kw)) return false;
      }
      return true;
    });

    state.lastFilteredOnus = rows;
    const canManageOlt = OMS.auth.hasPermission('olt.manage');

    tbody.innerHTML = rows.length === 0
      ? '<tr><td colspan="8" class="text-center text-muted">Belum ada data ONU sesuai filter.</td></tr>'
      : rows.slice(0, 300).map(({ olt, onu, displayPon }) => {
          const isOff = /offline|los|down/i.test(String(onu.status || ''));
          const rx = parseFloat(onu.rxPowerDbm);
          const rxCls = isOff ? 'text-muted' : rx >= -24 ? 'text-success' : rx >= -27 ? 'text-dismantle' : 'text-danger';
          const ponText = displayPon || onu.ponPort || '-';
          const ponDesc = getOltPonDescription(olt, ponText);
          return `<tr>
            <td><strong>${esc(olt.name)}</strong></td>
            <td><div>${esc(ponText)}</div>${ponDesc ? `<div class="text-sm text-muted">${esc(ponDesc)}</div>` : ''}</td>
            <td><code>${esc(onu.onuId)}</code></td>
            <td><strong>${esc(onu.name)}</strong></td>
            <td><code>${esc(onu.mac)}</code></td>
            <td class="${rxCls}"><strong>${isOff ? 'LOS' : `${Number.isFinite(rx) ? rx.toFixed(2) : '-'} dBm`}</strong></td>
            <td><span class="badge ${isOff ? 'badge-out' : 'badge-in'}">${isOff ? 'Offline' : 'Online'}</span></td>
            <td>
              <div style="display:flex;gap:4px;flex-wrap:wrap;">
                <button type="button" class="btn-icon-edit" onclick="BNMModule.copySingleOnuRedaman('${esc(olt.id)}', '${esc(onu.onuId)}', '${esc(onu.mac)}')" title="Salin info redaman ONT ini">&#128203; Salin</button>
                ${canManageOlt ? `<button type="button" class="btn-icon-edit" onclick="BNMModule.openRenameOnu('${esc(olt.id)}', '${esc(onu.onuId)}', '${esc(onu.mac)}', '${esc(onu.name)}')">Rename</button>` : ''}
              </div>
            </td>
          </tr>`;
        }).join('');
  }

  function copyAllPonRedamanImage() {
    if (!state.lastFilteredOnus.length) return toast('Tidak ada daftar ONU untuk disalin. Pilih OLT dan Port PON terlebih dahulu.', 'error');
    const rows = state.lastFilteredOnus;
    const selOltId = document.getElementById('oltSelect')?.value || '';
    const activePon = document.getElementById('oltFilterPon')?.value || '';
    const firstOlt = rows[0]?.olt || state.data.olts.find((o) => o.id === selOltId);
    const oltName = firstOlt?.name || 'OLT';
    const ponLabel = (activePon && activePon !== 'ALL')
      ? activePon
      : (rows[0]?.displayPon || rows[0]?.onu?.ponPort || 'Semua PON');
    const ponDesc = (firstOlt && activePon && activePon !== 'ALL') ? getOltPonDescription(firstOlt, ponLabel) : '';

    let onlineCount = 0;
    let offlineCount = 0;
    rows.forEach(({ onu }) => {
      if (/offline|los|down/i.test(String(onu.status || ''))) offlineCount++;
      else onlineCount++;
    });

    const rowH = 26;
    const headerH = 148;
    const tableHeadH = 30;
    const padX = 20;
    const width = 980;
    const height = headerH + tableHeadH + rows.length * rowH + 24;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);

    // Top banner
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, width, 62);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 17px Inter, Segoe UI, sans-serif';
    ctx.fillText(`Laporan Redaman PON — ${oltName}`, padX, 28);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '12px Inter, Segoe UI, sans-serif';
    const subText = `Port PON: ${ponLabel}${ponDesc ? ` (${ponDesc})` : ''}   •   Dicetak: ${new Date().toLocaleString('id-ID')}`;
    ctx.fillText(subText, padX, 49);

    // 4 KPI summary cards
    const cards = [
      { label: 'Nama OLT', value: oltName, color: '#0f172a' },
      { label: 'Port PON', value: ponDesc ? `${ponLabel} (${ponDesc})` : ponLabel, color: '#1d4ed8' },
      { label: 'Total ONU', value: String(rows.length), color: '#0f172a' },
      { label: 'Online / Offline', value: `${onlineCount} Online  •  ${offlineCount} Offline`, color: offlineCount > 0 ? '#dc2626' : '#16a34a' },
    ];
    const cardGap = 12;
    const cardW = (width - padX * 2 - cardGap * 3) / 4;
    cards.forEach((c, idx) => {
      const cx = padX + idx * (cardW + cardGap);
      const cy = 74;
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(cx, cy, cardW, 58);
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1;
      ctx.strokeRect(cx, cy, cardW, 58);
      ctx.fillStyle = '#64748b';
      ctx.font = '11px Inter, Segoe UI, sans-serif';
      ctx.fillText(c.label, cx + 10, cy + 20);
      ctx.fillStyle = c.color;
      ctx.font = 'bold 14px Inter, Segoe UI, sans-serif';
      const valText = String(c.value || '-').slice(0, 28);
      ctx.fillText(valText, cx + 10, cy + 43);
    });

    // Table header
    const thY = headerH;
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(padX, thY, width - padX * 2, tableHeadH);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 12px Inter, Segoe UI, sans-serif';
    ctx.fillText('No', padX + 8, thY + 19);
    ctx.fillText('PON / ID', padX + 46, thY + 19);
    ctx.fillText('Nama / Pelanggan', padX + 170, thY + 19);
    ctx.fillText('MAC / SN', padX + 520, thY + 19);
    ctx.fillText('Redaman RX', padX + 700, thY + 19);
    ctx.fillText('Status', padX + 835, thY + 19);

    // Table rows (semua ONU dalam 1 PON)
    rows.forEach(({ onu, displayPon }, idx) => {
      const y = headerH + tableHeadH + idx * rowH;
      ctx.fillStyle = idx % 2 === 0 ? '#ffffff' : '#f8fafc';
      ctx.fillRect(padX, y, width - padX * 2, rowH);
      ctx.strokeStyle = '#f1f5f9';
      ctx.beginPath();
      ctx.moveTo(padX, y + rowH);
      ctx.lineTo(width - padX, y + rowH);
      ctx.stroke();

      const isOff = /offline|los|down/i.test(String(onu.status || ''));
      const rx = parseFloat(onu.rxPowerDbm);
      const rxText = isOff ? 'LOS' : (Number.isFinite(rx) ? `${rx.toFixed(2)} dBm` : '-');
      const rxColor = isOff ? '#64748b' : (rx >= -24 ? '#16a34a' : rx >= -27 ? '#d97706' : '#dc2626');

      ctx.fillStyle = '#475569';
      ctx.font = '12px Inter, Segoe UI, sans-serif';
      ctx.fillText(String(idx + 1), padX + 8, y + 17);
      ctx.fillStyle = '#0f172a';
      ctx.fillText(`${displayPon || onu.ponPort || '-'} (${onu.onuId || '-'})`.slice(0, 18), padX + 46, y + 17);
      ctx.fillText(String(onu.name || '-').slice(0, 44), padX + 170, y + 17);
      ctx.fillText(String(onu.mac || '-').slice(0, 22), padX + 520, y + 17);
      ctx.fillStyle = rxColor;
      ctx.font = 'bold 12px Inter, Segoe UI, sans-serif';
      ctx.fillText(rxText, padX + 700, y + 17);
      ctx.fillStyle = isOff ? '#dc2626' : '#16a34a';
      ctx.fillText(isOff ? 'Offline' : 'Online', padX + 835, y + 17);
    });

    const safeFile = `${oltName}_${ponLabel}`.replace(/[^a-zA-Z0-9_-]+/g, '_');
    const getBlob = () => new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));

    const triggerDownload = (blob) => {
      if (!blob) return toast('Gagal membuat gambar PNG.', 'error');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Redaman_${safeFile}_${new Date().toISOString().slice(0, 10)}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast(`Screenshot redaman ${ponLabel} (${rows.length} ONU) diunduh.`, 'success');
    };

    if (navigator.clipboard?.write && global.ClipboardItem) {
      navigator.clipboard.write([
        new global.ClipboardItem({ 'image/png': getBlob() }),
      ]).then(() => {
        toast(`Screenshot redaman ${ponLabel} (${rows.length} ONU) disalin ke clipboard!`, 'success');
      }).catch(async () => {
        const blob = await getBlob();
        triggerDownload(blob);
      });
      return;
    }

    getBlob().then(triggerDownload).catch((err) => {
      toast(`Gagal menyalin redaman: ${err?.message || 'Error'}`, 'error');
    });
  }

  // ==================== EXCEL & KMZ EXPORT / IMPORT ====================
  function exportAssetsToExcel() {
    if (!OMS.auth.hasPermission('maps.export')) return toast('Akses ditolak: Izin maps.export diperlukan.', 'error');
    if (typeof XLSX === 'undefined') return toast('Library SheetJS (XLSX) belum dimuat.', 'error');
    const wb = XLSX.utils.book_new();
    ['pop', 'odc', 'odp', 'customer', 'pole', 'tiang', 'spare_cable'].forEach((cat) => {
      const items = getVisibleAssets(state.data[CATEGORY_PLURAL[cat]]).map((x) => ({
        Kode: x.code,
        Nama: x.name,
        Wilayah: x.area || '',
        Latitude: x.lat,
        Longitude: x.lng,
        GoogleMaps: `https://www.google.com/maps?q=${x.lat},${x.lng}`,
        Status: x.status || '',
        Induk: x.odpCode || x.odcCode || x.popCode || '',
        Redaman: x.rxPowerDbm ?? '',
        Catatan: x.notes || '',
      }));
      const ws = XLSX.utils.json_to_sheet(items);
      XLSX.utils.book_append_sheet(wb, ws, cat.toUpperCase());
    });
    XLSX.writeFile(wb, `ISP_Maps_Export_${new Date().toISOString().slice(0, 10)}.xlsx`);
    toast('File Excel ISP Maps berhasil diunduh!');
  }

  async function exportAssetsToKmz() {
    if (!OMS.auth.hasPermission('maps.export')) return toast('Akses ditolak: Izin maps.export diperlukan.', 'error');
    if (typeof JSZip === 'undefined') return toast('Library JSZip belum dimuat.', 'error');
    const placemarks = [];
    ASSET_CATEGORIES.forEach((cat) => {
      getVisibleAssets(state.data[CATEGORY_PLURAL[cat]]).forEach((x) => {
        if (!x.lat || !x.lng) return;
        placemarks.push(`<Placemark><name>${esc(x.name || x.code)}</name><description>${esc(`${cat.toUpperCase()} | ${x.code} | ${x.area || ''}`)}</description><Point><coordinates>${x.lng},${x.lat},0</coordinates></Point></Placemark>`);
      });
    });
    getVisibleAssets(state.data.cables).forEach((c) => {
      if (!Array.isArray(c.points) || c.points.length < 2) return;
      const coordsStr = c.points.map((p) => `${p[1]},${p[0]},0`).join(' ');
      placemarks.push(`<Placemark><name>${esc(c.name)}</name><LineString><coordinates>${coordsStr}</coordinates></LineString></Placemark>`);
    });
    const kml = `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>ISP Maps Export</name>${placemarks.join('')}</Document></kml>`;
    const zip = new JSZip();
    zip.file('doc.kml', kml);
    const blob = await zip.generateAsync({ type: 'blob' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ISP_Maps_${new Date().toISOString().slice(0, 10)}.kmz`;
    a.click();
    toast('File KMZ Google Earth berhasil diunduh!');
  }

  // ==================== GOOGLE MAPS MULTI-FORMAT PARSER & EXCEL IMPORT (BNM) ====================
  const OLC_ALPHABET_CLIENT = '23456789CFGHJMPQRVWX';

  function isValidIndonesiaCoord(lat, lng) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
    if (Math.abs(lat) < 0.01 && Math.abs(lng) < 0.01) return false;
    return lat >= -11.2 && lat <= 6.2 && lng >= 94.9 && lng <= 141.1;
  }

  function parseCoordValue(val) {
    const s = String(val ?? '').trim().replace(/−/g, '-');
    if (!s) return NaN;
    const normalized = (s.includes(',') && !s.includes('.')) ? s.replace(',', '.') : s;
    return parseFloat(normalized);
  }

  function parseDmsCoordPair(str) {
    const m = String(str || '').match(
      /(\d{1,2})\s*°\s*(\d{1,2})\s*['′]\s*(\d+(?:\.\d+)?)\s*["″]?\s*([NS])\s*[,;\s]+\s*(\d{1,3})\s*°\s*(\d{1,2})\s*['′]\s*(\d+(?:\.\d+)?)\s*["″]?\s*([EW])/i
    );
    if (!m) return null;
    let lat = parseFloat(m[1]) + parseFloat(m[2]) / 60 + parseFloat(m[3]) / 3600;
    if (m[4].toUpperCase() === 'S') lat = -lat;
    let lng = parseFloat(m[5]) + parseFloat(m[6]) / 60 + parseFloat(m[7]) / 3600;
    if (m[8].toUpperCase() === 'W') lng = -lng;
    return isValidIndonesiaCoord(lat, lng) ? { lat: parseFloat(lat.toFixed(6)), lng: parseFloat(lng.toFixed(6)) } : null;
  }

  function decodeFullPlusCodeClient(code) {
    const clean = String(code || '').toUpperCase().replace(/\+/g, '');
    if (clean.length < 8) return null;
    let lat = 0, lng = 0, latPlace = 20, lngPlace = 20;
    const pairCount = Math.min(5, Math.floor(clean.length / 2));
    for (let i = 0; i < pairCount; i++) {
      const ld = OLC_ALPHABET_CLIENT.indexOf(clean[i * 2]);
      const gd = OLC_ALPHABET_CLIENT.indexOf(clean[i * 2 + 1]);
      if (ld < 0 || gd < 0) return null;
      lat += ld * latPlace;
      lng += gd * lngPlace;
      latPlace /= 20;
      lngPlace /= 20;
    }
    lat -= 90;
    lng -= 180;
    let latStep = latPlace * 20;
    let lngStep = lngPlace * 20;
    for (let i = 10; i < clean.length; i++) {
      const idx = OLC_ALPHABET_CLIENT.indexOf(clean[i]);
      if (idx < 0) break;
      latStep /= 5;
      lngStep /= 4;
      lat += Math.floor(idx / 4) * latStep;
      lng += (idx % 4) * lngStep;
    }
    return { lat: parseFloat((lat + latStep / 2).toFixed(6)), lng: parseFloat((lng + lngStep / 2).toFixed(6)) };
  }

  function recoverPlusCodeClient(shortCode, refLat = -7.67, refLng = 109.66) {
    const m = String(shortCode || '').toUpperCase().match(/\b([23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,4})\b/);
    if (!m) return null;
    const code = m[1];
    const plusIdx = code.indexOf('+');
    if (plusIdx >= 8) return decodeFullPlusCodeClient(code);
    const padLen = 8 - plusIdx;
    if (padLen !== 2 && padLen !== 4) return null;
    const resSize = padLen === 2 ? 20 : 1;
    let best = null, bestDist = Infinity;
    for (const dLat of [-resSize, 0, resSize]) {
      for (const dLng of [-resSize, 0, resSize]) {
        const nLat = Math.min(Math.max(refLat + dLat + 90, 0), 179.9999);
        const nLng = Math.min(Math.max(refLng + dLng + 180, 0), 359.9999);
        const p = padLen === 2
          ? (OLC_ALPHABET_CLIENT[Math.floor(nLat / 20)] + OLC_ALPHABET_CLIENT[Math.floor(nLng / 20)])
          : (OLC_ALPHABET_CLIENT[Math.floor(nLat / 20)] + OLC_ALPHABET_CLIENT[Math.floor(nLng / 20)] + OLC_ALPHABET_CLIENT[Math.floor(nLat % 20)] + OLC_ALPHABET_CLIENT[Math.floor(nLng % 20)]);
        const cand = decodeFullPlusCodeClient(p + code);
        if (cand && isValidIndonesiaCoord(cand.lat, cand.lng)) {
          const dist = Math.hypot(cand.lat - refLat, cand.lng - refLng);
          if (dist < bestDist) { bestDist = dist; best = cand; }
        }
      }
    }
    return best;
  }

  function extractCoordsFromGoogleMapsLink(linkVal, fallbackLat, fallbackLng) {
    let decodedForDms = String(linkVal || '').replace(/−/g, '-');
    try { decodedForDms = decodeURIComponent(decodedForDms.replace(/\+/g, ' ')); } catch { /* ignore */ }
    const dms = parseDmsCoordPair(decodedForDms);
    if (dms) return dms;

    const str = String(linkVal || '')
      .trim()
      .replace(/−/g, '-')
      .replace(/\\u0026/gi, '&')
      .replace(/\\u002c|\\x2c/gi, ',')
      .replace(/\\u003d|\\x3d/gi, '=')
      .replace(/&amp;/gi, '&')
      .replace(/%2C/gi, ',');

    let decodedStr = str;
    try { decodedStr = decodeURIComponent(str); } catch { /* ignore */ }

    const patterns = [
      { re: /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/gi, swap: false },
      { re: /\/maps\/(?:search|place|dir(?:\/[^/?#]+)?)\/(-?\d+(?:\.\d+)?)\s*,\s*\+?(-?\d+(?:\.\d+)?)/gi, swap: false },
      { re: /[?&](?:q|query|destination|daddr|sll|ll)=(?:loc:)?(-?\d+(?:\.\d+)?)\s*,\s*\+?(-?\d+(?:\.\d+)?)/gi, swap: false },
      { re: /<meta[^>]+content=["'][^"']*staticmap[^"']*center=(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)(?=[^"']*zoom=(?:1[5-9]|2[0-2]))/gi, swap: false },
      { re: /[?&]center=(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/gi, swap: false },
      { re: /@(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/gi, swap: false },
      { re: /!2d(-?\d+(?:\.\d+)?)!3d(-?\d+(?:\.\d+)?)/gi, swap: true },
      { re: /\[null\s*,\s*null\s*,\s*(-?\d+\.\d{4,})\s*,\s*(-?\d+\.\d{4,})\]/gi, swap: false },
      { re: /\bgeo:(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/gi, swap: false },
      { re: /^(-?\d+(?:\.\d+)?)\s*[,;/\s]\s*(-?\d+(?:\.\d+)?)$/gi, swap: false, allowReverse: true },
    ];

    for (const src of [str, decodedStr]) {
      for (const { re, swap, allowReverse } of patterns) {
        re.lastIndex = 0;
        for (const m of src.matchAll(re)) {
          const lat = parseFloat(swap ? m[2] : m[1]);
          const lng = parseFloat(swap ? m[1] : m[2]);
          if (isValidIndonesiaCoord(lat, lng)) return { lat, lng };
          if (allowReverse && isValidIndonesiaCoord(lng, lat)) return { lat: lng, lng: lat };
        }
      }
      // Handle Indonesian decimal comma pairs in a single string like "-7,6722, 109,6611" or "-7,6722; 109,6611"
      const commaPair = src.trim().match(/^(-?\d+,\d+)\s*[,;/\s]\s*(-?\d+,\d+)$/);
      if (commaPair) {
        const lat = parseCoordValue(commaPair[1]);
        const lng = parseCoordValue(commaPair[2]);
        if (isValidIndonesiaCoord(lat, lng)) return { lat, lng };
        if (isValidIndonesiaCoord(lng, lat)) return { lat: lng, lng: lat };
      }
    }

    const fullPlus = str.match(/\b([23456789CFGHJMPQRVWX]{8}\+[23456789CFGHJMPQRVWX]{2,4})\b/i);
    if (fullPlus) {
      const dec = decodeFullPlusCodeClient(fullPlus[1]);
      if (dec && isValidIndonesiaCoord(dec.lat, dec.lng)) return dec;
    }

    const fLat = parseCoordValue(fallbackLat);
    const fLng = parseCoordValue(fallbackLng);
    if (isValidIndonesiaCoord(fLat, fLng)) return { lat: fLat, lng: fLng };
    if (Number.isFinite(fLat) && Number.isFinite(fLng) && isValidIndonesiaCoord(fLng, fLat)) return { lat: fLng, lng: fLat };
    return null;
  }

  async function geocodeClientPlace(query) {
    const q = String(query || '').trim();
    if (q.length < 3) return null;
    try {
      const pRes = await fetch(`https://photon.komoot.io/api/?limit=1&q=${encodeURIComponent(`${q}, Indonesia`)}`);
      if (pRes.ok) {
        const pData = await pRes.json();
        const feat = pData?.features?.[0];
        const coords = feat?.geometry?.coordinates;
        if (Array.isArray(coords)) {
          const lng = parseFloat(coords[0]);
          const lat = parseFloat(coords[1]);
          if (isValidIndonesiaCoord(lat, lng)) return { lat, lng };
        }
      }
    } catch { /* ignore */ }
    try {
      const nRes = await fetch(`https://nominatim.openstreetmap.org/search?format=json&countrycodes=id&limit=1&q=${encodeURIComponent(q)}`);
      if (nRes.ok) {
        const arr = await nRes.json();
        if (Array.isArray(arr) && arr[0]) {
          const lat = parseFloat(arr[0].lat);
          const lng = parseFloat(arr[0].lon);
          if (isValidIndonesiaCoord(lat, lng)) return { lat, lng };
        }
      }
    } catch { /* ignore */ }
    return null;
  }

  async function resolveGoogleMapsLinkAsync(linkVal, fallbackLat, fallbackLng, hintQuery = '') {
    const direct = extractCoordsFromGoogleMapsLink(linkVal, fallbackLat, fallbackLng);
    if (direct && isValidIndonesiaCoord(direct.lat, direct.lng)) return direct;

    const str = String(linkVal || '').trim();
    const shortPlus = str.match(/\b([23456789CFGHJMPQRVWX]{4,7}\+[23456789CFGHJMPQRVWX]{2,4})\b/i);
    if (shortPlus && !/^https?:/i.test(str)) {
      const regionPart = str.replace(shortPlus[0], '').trim() || hintQuery;
      const refGeo = regionPart ? await geocodeClientPlace(regionPart) : null;
      const recovered = recoverPlusCodeClient(shortPlus[1], refGeo ? refGeo.lat : -7.67, refGeo ? refGeo.lng : 109.66);
      if (recovered && isValidIndonesiaCoord(recovered.lat, recovered.lng)) return recovered;
    }

    if (!/^https?:\/\/(maps\.app\.goo\.gl|goo\.gl|g\.co|maps\.google\.|www\.google\.|google\.)/i.test(str)) {
      return null;
    }

    let resolvedPlaceUrl = '';
    try {
      const data = await api(`/api/resolve-gmaps?url=${encodeURIComponent(str)}`);
      if (data?.coords && isValidIndonesiaCoord(data.coords.lat, data.coords.lng)) {
        return data.coords;
      }
      if (data?.finalUrl) {
        resolvedPlaceUrl = data.finalUrl;
        const fromFinal = extractCoordsFromGoogleMapsLink(resolvedPlaceUrl);
        if (fromFinal && isValidIndonesiaCoord(fromFinal.lat, fromFinal.lng)) return fromFinal;
      }
    } catch { /* ignore */ }

    if (resolvedPlaceUrl) {
      try {
        const m = new URL(resolvedPlaceUrl).pathname.match(/\/maps\/place\/([^/]+)/i);
        if (m) {
          const rawPlace = decodeURIComponent(m[1].replace(/\+/g, ' '));
          const plusMatch = rawPlace.match(/\b([23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,4})\b/i);
          if (plusMatch) {
            const regionHint = rawPlace.replace(/\b[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,4}\b/gi, '').split(',').slice(-2).join(',').trim();
            const refGeo = regionHint ? await geocodeClientPlace(regionHint) : null;
            const decodedPlus = recoverPlusCodeClient(plusMatch[1], refGeo ? refGeo.lat : -7.67, refGeo ? refGeo.lng : 109.66);
            if (decodedPlus && isValidIndonesiaCoord(decodedPlus.lat, decodedPlus.lng)) return decodedPlus;
          }
          const cleanQ = rawPlace
            .replace(/\b[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,4}\b/gi, '')
            .replace(/\b(?:RT|RW)\.?\s*\d+(?:\s*\/\s*(?:RW)?\.?\s*\d+)?\b/gi, '')
            .replace(/\bJl\.?\s+/gi, 'Jalan ')
            .replace(/\b(?:Kabupaten|Kab\.?|Kecamatan|Kec\.?)\s+/gi, '')
            .replace(/\b\d{5}\b/g, '')
            .trim();
          const parts = cleanQ.split(',').map((s) => s.trim()).filter(Boolean);
          const queries = [cleanQ];
          if (parts.length >= 2) queries.push(parts.slice(1).join(', '));
          for (const cq of queries) {
            const geo = await geocodeClientPlace(cq);
            if (geo) return geo;
          }
        }
      } catch { /* ignore */ }
    }

    try {
      const r2 = await fetch(`https://unshorten.me/json/${encodeURIComponent(str)}`);
      if (r2.ok) {
        const d2 = await r2.json();
        const coords2 = extractCoordsFromGoogleMapsLink(d2.resolved_url || d2.url || '');
        if (coords2 && isValidIndonesiaCoord(coords2.lat, coords2.lng)) return coords2;
      }
    } catch { /* ignore */ }

    try {
      const r3 = await fetch(`https://api.allorigins.win/raw?url=${encodeURIComponent(str)}`);
      if (r3.ok) {
        const html3 = await r3.text();
        const coords3 = extractCoordsFromGoogleMapsLink(html3);
        if (coords3 && isValidIndonesiaCoord(coords3.lat, coords3.lng)) return coords3;
      }
    } catch { /* ignore */ }

    return null;
  }

  function downloadImportTemplate() {
    if (typeof XLSX === 'undefined') return toast('Library SheetJS (XLSX) belum termuat.', 'error');
    const sample = [
      {
        'Kode Pelanggan': 'CUST-301',
        'Nama Pelanggan': 'Kedai Kopi Nusantara',
        Area: 'Area Pusat Kota',
        Paket: '100 Mbps Biz',
        Status: 'active',
        'No. HP': '0812-8899-1122',
        Alamat: 'Jl. Pemuda Timur No. 45',
        ODP: 'ODP-KT-01',
        Port: 'Port 3',
        'Link Google Maps': 'https://www.google.com/maps?q=-7.6695,109.6558',
      },
      {
        'Kode Pelanggan': 'CUST-302',
        'Nama Pelanggan': 'Rizal Fauzi',
        Area: 'Area Pusat Kota',
        Paket: '50 Mbps Home',
        Status: 'pending_installation',
        'No. HP': '0813-7744-5566',
        Alamat: 'Jl. Merdeka No. 12',
        ODP: 'ODP-KT-02',
        Port: 'Port 2',
        'Link Google Maps': 'https://www.google.com/maps/@-7.6661,109.6489,17z',
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sample);
    ws['!cols'] = [{ wch: 15 }, { wch: 24 }, { wch: 16 }, { wch: 16 }, { wch: 18 }, { wch: 16 }, { wch: 24 }, { wch: 14 }, { wch: 10 }, { wch: 46 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Template Import');
    XLSX.writeFile(wb, 'Template_Import_Koordinat_GMaps.xlsx');
    toast('Template Excel berhasil diunduh!');
  }

  function renderImportPreview() {
    const section = document.getElementById('importPreviewSection');
    const summary = document.getElementById('importSummary');
    const tbody = document.getElementById('importPreviewBody');
    const btnConfirm = document.getElementById('btnConfirmImportExcel');
    const btnErr = document.getElementById('btnDownloadInvalidRows');
    if (!section || !summary || !tbody) return;

    const rows = state.parsedImportRows || [];
    const validCount = rows.filter((r) => r.valid).length;
    const errCount = rows.length - validCount;

    summary.innerHTML = `
      <span class="badge">Total: ${rows.length} baris</span>
      <span class="badge badge-in">Valid: ${validCount}</span>
      ${errCount > 0 ? `<span class="badge badge-out">Gagal: ${errCount}</span>` : ''}
    `;

    tbody.innerHTML = rows.slice(0, 300).map((r) => `
      <tr class="${r.valid ? '' : 'bnm-row-invalid'}">
        <td>#${r.rowNum}</td>
        <td><code>${esc(r.preview.code) || '—'}</code></td>
        <td><strong>${esc(r.preview.name) || '—'}</strong><div class="text-sm text-muted">${esc(r.preview.pkg || '')}</div></td>
        <td><code>${r.preview.coords ? `${Number(r.preview.coords.lat).toFixed(5)}, ${Number(r.preview.coords.lng).toFixed(5)}` : 'Gagal parse'}</code></td>
        <td>${esc(r.preview.odpCode || '-')} ${r.preview.odpPort ? `(${esc(r.preview.odpPort)})` : ''} &bull; ${esc(r.preview.area || '-')}</td>
        <td>${r.valid ? `<span class="badge badge-in">Siap Import${r.preview.approx ? ' (Alamat)' : ''}</span>` : `<span class="badge badge-out">${esc(r.errors.join(', '))}</span>`}</td>
      </tr>`).join('');

    section.classList.remove('hidden');
    if (btnErr) btnErr.classList.toggle('hidden', errCount === 0);
    if (btnConfirm) {
      btnConfirm.disabled = validCount === 0;
      btnConfirm.textContent = validCount > 0 ? `Import ${validCount} Data Valid` : 'Import Data Valid';
    }
  }

  function downloadInvalidImportExcel() {
    const invalidRows = state.lastImportInvalidRows || [];
    if (!invalidRows.length) return toast('Tidak ada baris gagal untuk diunduh.');
    if (typeof XLSX === 'undefined') return toast('Library SheetJS (XLSX) belum siap.', 'error');
    const ws = XLSX.utils.json_to_sheet(invalidRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Data Tidak Valid');
    XLSX.writeFile(wb, `Data_Import_Tidak_Valid_${new Date().toISOString().slice(0, 10)}.xlsx`);
    toast(`File baris gagal (${invalidRows.length} baris) diunduh.`);
  }

  function extractSheetRowHyperlinks(sheet) {
    const ref = sheet['!ref'];
    if (!ref || typeof XLSX === 'undefined') return {};
    const range = XLSX.utils.decode_range(ref);
    const mapByRowIndex = {};
    for (let R = range.s.r + 1; R <= range.e.r; R++) {
      const links = [];
      for (let C = range.s.c; C <= range.e.c; C++) {
        const cell = sheet[XLSX.utils.encode_cell({ r: R, c: C })];
        const target = cell?.l?.Target;
        if (target && /^(https?:|geo:)/i.test(String(target).trim())) {
          links.push(String(target).trim());
        }
      }
      if (links.length) mapByRowIndex[R] = links[0];
    }
    return mapByRowIndex;
  }

  function setImportProgress(prefix, pct, label, tone = 'primary') {
    const wrap = document.getElementById(`${prefix}ProgressWrap`);
    const bar = document.getElementById(`${prefix}ProgressBar`);
    const pctEl = document.getElementById(`${prefix}ProgressPct`);
    const txtEl = document.getElementById(`${prefix}ProgressText`);
    if (!wrap || !bar || !pctEl || !txtEl) return;
    const clean = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    wrap.classList.remove('hidden');
    bar.style.width = `${clean}%`;
    bar.classList.toggle('is-success', tone === 'success');
    bar.classList.toggle('is-warn', tone === 'warn');
    bar.classList.toggle('is-error', tone === 'error');
    pctEl.textContent = `${clean}%`;
    txtEl.textContent = label || '';
  }

  function resetImportProgress(prefix) {
    const wrap = document.getElementById(`${prefix}ProgressWrap`);
    const bar = document.getElementById(`${prefix}ProgressBar`);
    const pctEl = document.getElementById(`${prefix}ProgressPct`);
    if (wrap) wrap.classList.add('hidden');
    if (bar) {
      bar.style.width = '0%';
      bar.classList.remove('is-success', 'is-warn', 'is-error');
    }
    if (pctEl) pctEl.textContent = '0%';
  }

  async function runExcelImport() {
    const file = document.getElementById('importExcelFile')?.files?.[0];
    if (!file || typeof XLSX === 'undefined') return toast('Pilih file Excel/CSV terlebih dahulu.', 'error');
    const targetType = document.getElementById('importTargetType')?.value || 'customer';
    const defArea = document.getElementById('importAreaId')?.value || (state.selectedAreaFilter !== 'ALL' ? state.selectedAreaFilter : (state.data.areas[0]?.name || ''));
    const statusEl = document.getElementById('importExcelStatus');
    const fileLbl = document.getElementById('importFileNameLabel');

    if (fileLbl) fileLbl.textContent = `📄 ${file.name}`;
    setImportProgress('importExcel', 5, `Membaca file "${file.name}"...`);
    if (statusEl) statusEl.textContent = 'Membaca struktur Excel/CSV...';

    const buf = new Uint8Array(await file.arrayBuffer());
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const wb = ext === 'csv'
      ? XLSX.read(new TextDecoder('utf-8').decode(buf), { type: 'string' })
      : XLSX.read(buf, { type: 'array' });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const rawRows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
    const rowHyperlinks = extractSheetRowHyperlinks(sheet);

    const key = CATEGORY_PLURAL[targetType] || 'customers';
    const existingCodes = new Set((state.data[key] || []).map((x) => String(x.code || '').trim().toUpperCase()).filter(Boolean));
    const seenCodes = new Set();
    const resolveCache = new Map();

    // Filter out totally blank rows while preserving sheet row index (+2 because header=row1, JSON idx 0=row2)
    const activeEntries = rawRows
      .map((raw, i) => ({ raw, idx: i, sheetRowIdx: i + 1 }))
      .filter(({ raw }) => Object.values(raw).some((v) => String(v ?? '').trim() !== ''));

    const total = activeEntries.length;
    if (!total) {
      state.parsedImportRows = [];
      state.lastImportInvalidRows = [];
      renderImportPreview();
      setImportProgress('importExcel', 100, 'File kosong atau tidak ada baris data.', 'error');
      return toast('File Excel kosong atau tidak memiliki baris data.', 'error');
    }

    setImportProgress('importExcel', 10, `Menyiapkan ${total} baris data...`);
    if (statusEl) statusEl.textContent = `Memproses link Google Maps & koordinat 0/${total} (10%)...`;

    const resolveWithCache = (link, fLat, fLng, hintQuery) => {
      const cacheKey = `${String(link || '').trim()}|${fLat ?? ''}|${fLng ?? ''}|${hintQuery || ''}`;
      if (!resolveCache.has(cacheKey)) {
        resolveCache.set(cacheKey, resolveGoogleMapsLinkAsync(link, fLat, fLng, hintQuery));
      }
      return resolveCache.get(cacheKey);
    };

    const results = new Array(total);
    let nextIdx = 0;
    let doneCount = 0;
    let parsedOkCount = 0;
    const CONCURRENCY = 5;

    const worker = async () => {
      while (nextIdx < total) {
        const slot = nextIdx++;
        const { raw, idx, sheetRowIdx } = activeEntries[slot];
        const norm = {};
        Object.keys(raw).forEach((k) => {
          norm[k.toLowerCase().trim()] = raw[k];
        });

        let code = String(
          norm['kode pelanggan'] || norm['kode aset'] || norm['kode'] || norm['code'] || norm['id'] || norm['customer_code'] || ''
        ).trim().toUpperCase();
        const name = String(
          norm['nama pelanggan'] || norm['nama aset'] || norm['nama'] || norm['name'] || norm['pelanggan'] || norm['customer_name'] || ''
        ).trim();
        const area = String(norm['wilayah'] || norm['area'] || defArea || '').trim();
        const pkg = String(norm['paket'] || norm['package'] || '50 Mbps Home').trim();
        const rawStatus = String(norm['status'] || 'active').trim().toLowerCase();
        const status = (rawStatus === 'aktif' || rawStatus === 'aktive' || rawStatus === 'online') ? 'active' : rawStatus;
        const phone = String(norm['no. hp'] || norm['no hp'] || norm['hp'] || norm['telepon'] || norm['phone'] || '').trim();
        const address = String(norm['alamat'] || norm['address'] || norm['lokasi'] || '').trim();
        const odpCode = String(norm['odp'] || norm['induk'] || '').trim().toUpperCase();
        const odpPort = String(norm['port'] || norm['port odp'] || 'Port 1').trim();
        const notes = String(norm['catatan'] || norm['notes'] || norm['keterangan'] || '').trim();
        const rxRaw = parseFloat(String(norm['redaman'] || norm['rx'] || norm['rxpower'] || '').replace(',', '.'));

        const rawLat = norm['latitude'] ?? norm['lat'] ?? norm['lintang'];
        const rawLng = norm['longitude'] ?? norm['lng'] ?? norm['lon'] ?? norm['bujur'];
        let gmapsLink =
          norm['link google maps'] || norm['google maps'] || norm['googlemaps'] ||
          norm['link gmaps'] || norm['gmaps'] || norm['link maps'] ||
          norm['url google maps'] || norm['share location'] || norm['link location'] ||
          norm['koordinat gps'] || norm['titik koordinat'] ||
          norm['maps'] || norm['link'] || norm['url'] || norm['koordinat'] || '';

        const coordLikeRe = /https?:|geo:|!3d|!2d|@|\d{1,2}\s*°|[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,4}|-?\d{1,3}[.,]\d{3,}/i;
        // Jika di Excel kolom link berisi teks biasa/hyperlink, pakai hyperlink Target atau scan kolom lain yg memuat URL/koordinat
        if ((!gmapsLink || !coordLikeRe.test(String(gmapsLink))) && rowHyperlinks[sheetRowIdx]) {
          gmapsLink = rowHyperlinks[sheetRowIdx];
        }
        if (!gmapsLink) {
          for (const val of Object.values(raw)) {
            const sv = String(val ?? '').trim();
            if (coordLikeRe.test(sv)) {
              gmapsLink = sv;
              break;
            }
          }
        }

        const hasDirectLatLng = parseCoordValue(rawLat) !== null && parseCoordValue(rawLng) !== null;
        const hasGmapsOrCoordText = Boolean(String(gmapsLink || '').trim() && coordLikeRe.test(String(gmapsLink).trim()));
        const hintQuery = [address, area].filter(Boolean).join(', ');
        const rawCoords = (hasDirectLatLng || hasGmapsOrCoordText)
          ? await resolveWithCache(gmapsLink, rawLat, rawLng, hintQuery)
          : null;
        const coords = (rawCoords && !rawCoords.approxFromAddress && isValidIndonesiaCoord(rawCoords.lat, rawCoords.lng))
          ? rawCoords
          : null;
        if (coords) parsedOkCount++;

        results[slot] = { idx, raw, code, name, area, pkg, status, phone, address, odpCode, odpPort, notes, rxRaw, coords };
        doneCount++;
        const parsePct = 10 + Math.round((doneCount / total) * 85);
        setImportProgress('importExcel', parsePct, `Mengurai koordinat baris ${doneCount}/${total} (${parsedOkCount} terbaca)...`);
        if (statusEl && (doneCount % 5 === 0 || doneCount === total)) {
          statusEl.textContent = `Memproses link Google Maps & koordinat ${doneCount}/${total} (${parsePct}%)...`;
        }
        if (doneCount % 10 === 0) {
          await new Promise((r) => setTimeout(r, 0));
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, total) }, () => worker()));

    const invalidExport = [];
    state.parsedImportRows = results.map((r) => {
      const errors = [];
      let finalCode = r.code;
      let autoCode = false;
      if (!finalCode) {
        finalCode = `${targetType === 'pole' ? 'JB' : targetType.toUpperCase()}-IMP-${String(r.idx + 1).padStart(3, '0')}`;
        autoCode = true;
      }
      if (!r.name && r.code) r.name = r.code;
      if (!r.name) errors.push('Nama wajib diisi');
      if (!autoCode && (existingCodes.has(finalCode) || seenCodes.has(finalCode))) errors.push('Kode duplikat');
      if (!r.coords) errors.push('Belum ada link Google Maps / titik koordinat yang valid');
      seenCodes.add(finalCode);

      if (errors.length > 0) {
        invalidExport.push({
          'Baris Excel': r.idx + 2,
          'Alasan Gagal': errors.join('; '),
          ...r.raw,
        });
      }

      const obj = r.coords ? {
        id: genId(targetType),
        type: targetType === 'pole' ? 'JOINT_BOX' : isCustomerCategory(targetType) ? targetType.toUpperCase() : targetType.toUpperCase(),
        code: finalCode,
        name: r.name,
        area: r.area,
        lat: r.coords.lat,
        lng: r.coords.lng,
        package: isCustomerCategory(targetType) ? r.pkg : undefined,
        status: r.status || 'active',
        phone: r.phone || undefined,
        address: r.address || undefined,
        odpCode: isCustomerCategory(targetType) ? (r.odpCode || undefined) : undefined,
        odpPort: isCustomerCategory(targetType) ? r.odpPort : undefined,
        odcCode: targetType === 'odp' ? (r.odpCode || undefined) : undefined,
        popCode: targetType === 'odc' ? (r.odpCode || undefined) : undefined,
        rxPowerDbm: !Number.isNaN(r.rxRaw) ? r.rxRaw : undefined,
        notes: r.notes || (r.address ? `Alamat: ${r.address} (Imported Excel)` : 'Imported via Excel (GMaps)'),
      } : null;

      return {
        rowNum: r.idx + 2,
        valid: errors.length === 0,
        errors,
        targetKey: key,
        assetObj: obj,
        preview: {
          code: finalCode,
          name: r.name,
          pkg: targetType === 'customer' ? r.pkg : targetType.toUpperCase(),
          area: r.area,
          odpCode: r.odpCode,
          odpPort: r.odpPort,
          coords: r.coords,
          approx: Boolean(r.coords?.approxFromAddress),
        },
      };
    });

    state.lastImportInvalidRows = invalidExport;
    const validCount = state.parsedImportRows.filter((x) => x.valid).length;
    const finishTone = validCount === 0 ? 'error' : invalidExport.length > 0 ? 'warn' : 'success';
    setImportProgress('importExcel', 100, `Siap import: ${validCount} valid, ${invalidExport.length} gagal`, finishTone);
    if (statusEl) {
      statusEl.textContent = `Parsing 100% selesai: ${validCount} baris valid siap diimport, ${invalidExport.length} baris gagal. Klik "Import ${validCount} Data Valid" untuk memasukkan ke peta.`;
    }
    renderImportPreview();
  }

  async function confirmExcelImport() {
    const validRows = (state.parsedImportRows || []).filter((r) => r.valid && r.assetObj);
    if (!validRows.length) return toast('Tidak ada baris valid untuk diimport.', 'error');

    const btnConfirm = document.getElementById('btnConfirmImportExcel');
    const prevBtnText = btnConfirm?.textContent || 'Import Data Valid';
    if (btnConfirm) {
      btnConfirm.disabled = true;
      btnConfirm.textContent = 'Menyimpan ke peta...';
    }

    try {
      setImportProgress('importExcel', 25, `Memasukkan ${validRows.length} data ke peta...`);
      await new Promise((r) => setTimeout(r, 0));

      if ((state.lastImportInvalidRows || []).length > 0) {
        downloadInvalidImportExcel();
      }

      let firstLatLng = null;
      const batchLen = validRows.length;
      for (let i = 0; i < batchLen; i++) {
        const r = validRows[i];
        state.data[r.targetKey].push(r.assetObj);
        if (!firstLatLng && r.assetObj.lat && r.assetObj.lng) {
          firstLatLng = [r.assetObj.lat, r.assetObj.lng];
        }
        if ((i + 1) % 25 === 0 || i === batchLen - 1) {
          const pushPct = 25 + Math.round(((i + 1) / batchLen) * 35);
          setImportProgress('importExcel', pushPct, `Memuat data ke peta (${i + 1}/${batchLen})...`);
          await new Promise((res) => setTimeout(res, 0));
        }
      }

      recomputeOdpUsage();
      state.data.auditLogs.unshift({
        ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
        actor: OMS.auth.getUser()?.username || 'operator',
        action: 'data.import',
        obj: `${validRows.length} items`,
        summary: `Import ${validRows.length} data koordinat Excel/GMaps ke peta`,
      });

      setImportProgress('importExcel', 75, 'Menyinkronkan data ke server & database...');
      const canWrite = OMS.auth.hasAnyPermission([
        'maps.customer.edit', 'maps.odp_odc.edit', 'maps.dropcore.edit',
        'maps.backbone.edit', 'maps.area.manage', 'maps.import',
      ]);
      if (canWrite) {
        try {
          await api('/api/state', { method: 'POST', body: JSON.stringify(buildSaveSnapshot()) });
        } catch (syncErr) {
          toast(`Data masuk ke peta lokal, sinkron server tertunda: ${syncErr.message}`, 'warn');
        }
      }

      setImportProgress('importExcel', 95, 'Merender marker peta & memperbarui tabel...');
      renderAll();
      setImportProgress('importExcel', 100, `Import 100% selesai! ${validRows.length} data masuk ke peta.`, 'success');
      await new Promise((r) => setTimeout(r, 420));

      if (firstLatLng && state.map) {
        OMS.router.navigate('maps-network').then(() => {
          state.map.flyTo(firstLatLng, 16, { duration: 0.8 });
        });
      }
      document.getElementById('importModal')?.classList.add('hidden');
      toast(`Berhasil import ${validRows.length} data koordinat ke peta!`);
    } finally {
      if (btnConfirm) {
        btnConfirm.disabled = false;
        btnConfirm.textContent = prevBtnText;
      }
    }
  }

  function getKmlElementsByLocalName(root, localName) {
    if (!root) return [];
    const target = String(localName || '').toLowerCase();
    return Array.from(root.getElementsByTagName('*')).filter((n) => {
      const ln = (n.localName || String(n.nodeName || '').split(':').pop() || '').toLowerCase();
      return ln === target;
    });
  }

  function getDirectKmlChildText(el, localName) {
    if (!el || !el.children) return '';
    const target = String(localName || '').toLowerCase();
    for (const ch of Array.from(el.children)) {
      const ln = (ch.localName || String(ch.nodeName || '').split(':').pop() || '').toLowerCase();
      if (ln === target) return String(ch.textContent || '').trim();
    }
    return '';
  }

  function getKmlFolderPath(pm) {
    const names = [];
    let cur = pm?.parentElement;
    while (cur) {
      const ln = (cur.localName || String(cur.nodeName || '').split(':').pop() || '').toLowerCase();
      if (ln === 'folder') {
        const fn = getDirectKmlChildText(cur, 'name');
        if (fn) names.unshift(fn);
      }
      cur = cur.parentElement;
    }
    return names.join(' / ');
  }

  function parseKmlXmlSafe(kmlText) {
    const parser = new DOMParser();
    let doc = parser.parseFromString(kmlText, 'text/xml');
    if (doc.getElementsByTagName('parsererror').length > 0) {
      const sanitized = String(kmlText || '').replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, '&amp;');
      doc = parser.parseFromString(sanitized, 'text/xml');
      if (doc.getElementsByTagName('parsererror').length > 0) {
        doc = parser.parseFromString(sanitized, 'text/html');
      }
    }
    return doc;
  }

  function parseKmlCoordPairs(rawText, spacePairsOnly = false) {
    const tokens = String(rawText || '').trim().split(/\s+/).filter(Boolean);
    const out = [];
    if (spacePairsOnly) {
      // gx:coord format: "lng lat alt" per element or groups
      for (let i = 0; i + 1 < tokens.length; i += 3) {
        const lng = parseFloat(tokens[i]);
        const lat = parseFloat(tokens[i + 1]);
        if (!Number.isNaN(lat) && !Number.isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
          out.push([lat, lng]);
        }
      }
      return out;
    }
    for (const tok of tokens) {
      const parts = tok.split(',');
      if (parts.length < 2) continue;
      const lng = parseFloat(parts[0]);
      const lat = parseFloat(parts[1]);
      if (!Number.isNaN(lat) && !Number.isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
        out.push([lat, lng]);
      }
    }
    return out;
  }

  function detectKmzPointCategory(name, folder, desc) {
    const hay = `${name} ${folder} ${desc}`;
    if (/\bpop\b/i.test(hay)) return 'pop';
    if (/\bodc\b/i.test(hay)) return 'odc';
    if (/\bodp\b/i.test(hay)) return 'odp';
    if (/joint\s*closure|joint\s*box|\bjb\b|\bjc\b/i.test(hay)) return 'pole';
    if (/tiang|\bpole\b/i.test(hay)) return 'tiang';
    if (/spare|cadangan|coil/i.test(hay)) return 'spare_cable';
    return 'customer';
  }

  function detectKmzCableType(name, folder, desc) {
    const hay = `${name} ${folder} ${desc}`;
    if (/backbone|feeder|utama/i.test(hay)) return 'backbone';
    if (/drop|dropcore|\bsr\b/i.test(hay)) return 'dropcore';
    return 'distribution';
  }

  function resolveKmzItemTarget(item) {
    if (item.geomType === 'point') {
      const mode = document.getElementById('importKmzPointTarget')?.value || 'auto';
      return mode === 'auto' ? detectKmzPointCategory(item.name, item.folder, item.desc) : mode;
    }
    if (item.geomType === 'line') {
      const mode = document.getElementById('importKmzLineTarget')?.value || 'auto';
      return mode === 'auto' ? detectKmzCableType(item.name, item.folder, item.desc) : mode;
    }
    return 'area';
  }

  function renderKmzPreviewTable() {
    const sec = document.getElementById('importKmzPreviewSection');
    const tbody = document.getElementById('importKmzPreviewBody');
    const sumEl = document.getElementById('importKmzSummaryText');
    const btnConfirm = document.getElementById('btnConfirmImportKmz');
    const selAll = document.getElementById('importKmzSelectAll');
    if (!sec || !tbody) return;

    const items = state.parsedKmzItems || [];
    if (items.length === 0) {
      sec.classList.add('hidden');
      if (btnConfirm) btnConfirm.disabled = true;
      return;
    }

    sec.classList.remove('hidden');
    const ptsCnt = items.filter((x) => x.geomType === 'point').length;
    const lineCnt = items.filter((x) => x.geomType === 'line').length;
    const polyCnt = items.filter((x) => x.geomType === 'polygon').length;
    const activeCnt = items.filter((x) => x.checked && x.target !== 'skip').length;
    if (sumEl) {
      sumEl.textContent = `${items.length} item (${ptsCnt} titik, ${lineCnt} jalur, ${polyCnt} poligon) — ${activeCnt} siap diplot`;
    }
    if (selAll) selAll.checked = items.length > 0 && items.every((x) => x.checked);
    if (btnConfirm) {
      btnConfirm.disabled = activeCnt === 0;
      btnConfirm.textContent = `Plot / Import ${activeCnt} Item ke Peta`;
    }

    const pointOpts = [
      ['pop', 'POP'],
      ['odc', 'ODC'],
      ['odp', 'ODP'],
      ['customer', 'Pelanggan'],
      ['corporate', 'Pelanggan Corporate'],
      ['pole', 'Joint Closure'],
      ['tiang', 'Tiang'],
      ['spare_cable', 'Spare Kabel'],
      ['skip', 'Abaikan'],
    ];
    const lineOpts = [
      ['backbone', 'Kabel Backbone'],
      ['distribution', 'Kabel Distribusi'],
      ['dropcore', 'Kabel DropCore'],
      ['skip', 'Abaikan'],
    ];
    const polyOpts = [
      ['area', 'Batas Wilayah (Polygon)'],
      ['skip', 'Abaikan'],
    ];

    tbody.innerHTML = items.slice(0, 400).map((it, idx) => {
      const opts = it.geomType === 'point' ? pointOpts : it.geomType === 'line' ? lineOpts : polyOpts;
      const geomInfo = it.geomType === 'point'
        ? `Titik (${it.lat.toFixed(5)}, ${it.lng.toFixed(5)})`
        : it.geomType === 'line'
          ? `Jalur (${it.coords.length} ttk, ${it.lengthM}m)`
          : `Poligon (${it.coords.length} ttk)`;
      return `<tr>
        <td><input type="checkbox" class="kmz-row-cb" data-kmz-idx="${idx}" ${it.checked ? 'checked' : ''} /></td>
        <td>
          <strong>${esc(it.name)}</strong>
          ${it.folder ? `<div class="text-sm text-muted">${esc(it.folder)}</div>` : ''}
        </td>
        <td class="text-sm">${esc(geomInfo)}</td>
        <td>
          <select class="kmz-row-target sa-plan-input" data-kmz-idx="${idx}">
            ${opts.map(([v, lbl]) => `<option value="${v}"${it.target === v ? ' selected' : ''}>${esc(lbl)}</option>`).join('')}
          </select>
        </td>
      </tr>`;
    }).join('');
  }

  function extractKmlNetworkLinkHrefs(doc) {
    const hrefs = [];
    const seen = new Set();
    getKmlElementsByLocalName(doc, 'NetworkLink').forEach((nl) => {
      const candidates = [
        ...getKmlElementsByLocalName(nl, 'Link').flatMap((l) => getKmlElementsByLocalName(l, 'href')),
        ...getKmlElementsByLocalName(nl, 'Url').flatMap((u) => getKmlElementsByLocalName(u, 'href')),
        ...getKmlElementsByLocalName(nl, 'href'),
      ];
      candidates.forEach((hEl) => {
        const raw = (hEl.textContent || '').trim();
        if (raw && !seen.has(raw)) {
          seen.add(raw);
          hrefs.push(raw);
        }
      });
    });
    return hrefs;
  }

  function findZipEntryCaseInsensitive(zip, basePath, relPath) {
    if (!zip || !relPath) return null;
    const cleanRel = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
    const baseDir = basePath && basePath.includes('/') ? basePath.slice(0, basePath.lastIndexOf('/') + 1) : '';
    const parts = (baseDir + cleanRel).split('/');
    const stack = [];
    parts.forEach((p) => {
      if (!p || p === '.') return;
      if (p === '..') stack.pop();
      else stack.push(p);
    });
    const resolved = stack.join('/');
    const entries = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
    const matchExact = entries.find((n) => n.toLowerCase() === resolved.toLowerCase())
      || entries.find((n) => n.toLowerCase() === cleanRel.toLowerCase())
      || entries.find((n) => n.toLowerCase().endsWith('/' + cleanRel.toLowerCase()));
    return matchExact || null;
  }

  function base64ToUint8Array(b64) {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }

  async function fetchRemoteKmlOrKmz(url) {
    // 1. Coba lewat proxy server (/api/maps/fetch-kml) agar bebas CORS & mendukung KMZ/KML
    if (typeof api === 'function') {
      try {
        const res = await api(`/api/maps/fetch-kml?url=${encodeURIComponent(url)}`);
        if (res && res.ok) return res;
      } catch (err) {
        // Jika endpoint belum ada (404) atau mode preview statis, lanjut fallback fetch langsung
        const msg = String(err?.message || '');
        if (!msg.includes('404') && !msg.toLowerCase().includes('tidak ditemukan') && !msg.toLowerCase().includes('failed to fetch')) {
          throw err;
        }
      }
    }
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status} saat mengunduh NetworkLink`);
    const buf = new Uint8Array(await resp.arrayBuffer());
    const isZip = buf.length >= 2 && buf[0] === 0x50 && buf[1] === 0x4b;
    if (isZip) {
      return { ok: true, kind: 'kmz', uint8: buf, finalUrl: resp.url || url };
    }
    const text = new TextDecoder('utf-8').decode(buf);
    return { ok: true, kind: 'kml', kmlText: text, finalUrl: resp.url || url };
  }

  async function collectKmlPlacemarksRecursive({ kmlText, zip, basePath, baseUrl, depth, visited, placemarks, networkLinks, failedLinks }) {
    if (!kmlText) return;
    const doc = parseKmlXmlSafe(kmlText);
    const pms = getKmlElementsByLocalName(doc, 'Placemark');
    pms.forEach((pm) => placemarks.push(pm));

    const hrefs = extractKmlNetworkLinkHrefs(doc);
    hrefs.forEach((h) => networkLinks.push(h));

    // Jika file KMZ memiliki banyak .kml dan doc.kml tidak punya Placemark maupun NetworkLink, baca semua .kml lain di arsip
    if (zip && depth === 0 && pms.length === 0 && hrefs.length === 0) {
      const otherKmls = Object.keys(zip.files).filter((n) => !zip.files[n].dir && n.toLowerCase().endsWith('.kml') && n !== basePath);
      for (const extraName of otherKmls.slice(0, 20)) {
        if (visited.has(`zip:${extraName.toLowerCase()}`)) continue;
        visited.add(`zip:${extraName.toLowerCase()}`);
        const extraText = await zip.files[extraName].async('text');
        await collectKmlPlacemarksRecursive({
          kmlText: extraText, zip, basePath: extraName, baseUrl, depth: depth + 1, visited, placemarks, networkLinks, failedLinks,
        });
      }
    }

    if (depth >= 2 || hrefs.length === 0) return;

    for (const rawHref of hrefs.slice(0, 15)) {
      let resolvedHref = rawHref;
      if (baseUrl && !/^(https?:|file:|data:|[a-zA-Z]:[\\/])/i.test(rawHref)) {
        try { resolvedHref = new URL(rawHref, baseUrl).href; } catch {}
      }
      const visitKey = zip && !/^https?:/i.test(resolvedHref) ? `zip:${basePath || ''}:${resolvedHref}` : resolvedHref;
      if (visited.has(visitKey)) continue;
      visited.add(visitKey);

      if (/^file:/i.test(resolvedHref) || /^[a-zA-Z]:[\\/]/.test(resolvedHref)) {
        failedLinks.push({ href: resolvedHref, reason: 'Path file lokal komputer pengirim tidak dapat diakses browser.' });
        continue;
      }

      if (/^https?:/i.test(resolvedHref)) {
        try {
          setImportProgress('importKmz', 20, `Mengunduh tautan NetworkLink...`);
          const remote = await fetchRemoteKmlOrKmz(resolvedHref);
          if (remote.kind === 'kmz') {
            if (typeof JSZip === 'undefined') {
              failedLinks.push({ href: resolvedHref, reason: 'JSZip belum dimuat untuk membuka KMZ NetworkLink.' });
              continue;
            }
            const bytes = remote.uint8 || base64ToUint8Array(remote.base64);
            const subZip = await JSZip.loadAsync(bytes);
            const subNames = Object.keys(subZip.files).filter((n) => !subZip.files[n].dir);
            const subKml = subNames.find((n) => n.toLowerCase() === 'doc.kml')
              || subNames.find((n) => n.toLowerCase().endsWith('.kml'));
            if (subKml) {
              const subText = await subZip.files[subKml].async('text');
              await collectKmlPlacemarksRecursive({
                kmlText: subText, zip: subZip, basePath: subKml, baseUrl: remote.finalUrl || resolvedHref,
                depth: depth + 1, visited, placemarks, networkLinks, failedLinks,
              });
            }
          } else if (remote.kmlText) {
            await collectKmlPlacemarksRecursive({
              kmlText: remote.kmlText, zip: null, basePath: '', baseUrl: remote.finalUrl || resolvedHref,
              depth: depth + 1, visited, placemarks, networkLinks, failedLinks,
            });
          }
        } catch (err) {
          failedLinks.push({ href: resolvedHref, reason: err?.message || 'Gagal mengunduh tautan online' });
        }
        continue;
      }

      // Path relatif di dalam arsip KMZ yang sama
      if (zip) {
        const entryName = findZipEntryCaseInsensitive(zip, basePath, resolvedHref);
        if (!entryName) {
          failedLinks.push({ href: resolvedHref, reason: 'File referensi tidak ditemukan di dalam arsip KMZ.' });
          continue;
        }
        if (entryName.toLowerCase().endsWith('.kmz')) {
          const subBytes = await zip.files[entryName].async('uint8array');
          const subZip = await JSZip.loadAsync(subBytes);
          const subNames = Object.keys(subZip.files).filter((n) => !subZip.files[n].dir);
          const subKml = subNames.find((n) => n.toLowerCase() === 'doc.kml')
            || subNames.find((n) => n.toLowerCase().endsWith('.kml'));
          if (subKml) {
            const subText = await subZip.files[subKml].async('text');
            await collectKmlPlacemarksRecursive({
              kmlText: subText, zip: subZip, basePath: subKml, baseUrl: '',
              depth: depth + 1, visited, placemarks, networkLinks, failedLinks,
            });
          }
        } else {
          const subText = await zip.files[entryName].async('text');
          await collectKmlPlacemarksRecursive({
            kmlText: subText, zip, basePath: entryName, baseUrl: '',
            depth: depth + 1, visited, placemarks, networkLinks, failedLinks,
          });
        }
      }
    }
  }

  async function runKmzImport() {
    const file = document.getElementById('importKmzFile')?.files?.[0];
    if (!file) return toast('Pilih file KMZ/KML terlebih dahulu.', 'error');
    const statusEl = document.getElementById('importKmzStatus');
    state.parsedKmzItems = [];

    try {
      setImportProgress('importKmz', 10, `Membaca arsip "${file.name}"...`);
      let kmlText = '';
      let rootZip = null;
      let rootKmlPath = '';
      if (file.name.toLowerCase().endsWith('.kmz')) {
        if (typeof JSZip === 'undefined') {
          setImportProgress('importKmz', 100, 'Library JSZip belum dimuat. Coba refresh halaman.', 'error');
          return toast('Library JSZip belum dimuat.', 'error');
        }
        rootZip = await JSZip.loadAsync(file);
        const allNames = Object.keys(rootZip.files).filter((n) => !rootZip.files[n].dir);
        rootKmlPath = allNames.find((n) => n.toLowerCase() === 'doc.kml')
          || allNames.find((n) => n.toLowerCase().endsWith('.kml'))
          || '';
        if (rootKmlPath) kmlText = await rootZip.files[rootKmlPath].async('text');
      } else {
        kmlText = await file.text();
      }
      if (!kmlText) {
        setImportProgress('importKmz', 100, 'File KML di dalam arsip KMZ tidak ditemukan.', 'error');
        if (statusEl) statusEl.textContent = 'File KML di dalam arsip KMZ tidak ditemukan.';
        return toast('File KML di dalam arsip tidak ditemukan.', 'error');
      }

      setImportProgress('importKmz', 25, 'Mengurai placemark & koordinat KML...');
      const placemarks = [];
      const networkLinks = [];
      const failedLinks = [];
      const visited = new Set();
      if (rootKmlPath) visited.add(`zip:${rootKmlPath.toLowerCase()}`);

      await collectKmlPlacemarksRecursive({
        kmlText,
        zip: rootZip,
        basePath: rootKmlPath,
        baseUrl: '',
        depth: 0,
        visited,
        placemarks,
        networkLinks,
        failedLinks,
      });

      if (placemarks.length === 0 && networkLinks.length > 0) {
        const linkSummary = failedLinks.length
          ? ` (${failedLinks[0].reason})`
          : '';
        const msg = `File KML ini hanya berisi tautan NetworkLink${linkSummary}. Di Google Earth / My Maps: klik kanan folder isinya lalu pilih "Save Place As..." (atau saat export My Maps, JANGAN centang "Keep data up to date with network link KML").`;
        setImportProgress('importKmz', 100, msg, 'warn');
        if (statusEl) statusEl.textContent = msg;
        renderKmzPreviewTable();
        return toast('NetworkLink tidak dapat dimuat otomatis. Cek panduan di status import.', 'warning');
      }
      if (placemarks.length === 0) {
        const msg = 'Tidak ditemukan Placemark (titik/jalur/poligon) di dalam file KMZ/KML ini.';
        setImportProgress('importKmz', 100, msg, 'warn');
        if (statusEl) statusEl.textContent = msg;
        renderKmzPreviewTable();
        return;
      }

      const parsed = [];
      const totalPm = Math.max(1, placemarks.length);
      for (let i = 0; i < placemarks.length; i++) {
        const pm = placemarks[i];
        const name = getDirectKmlChildText(pm, 'name') || `Placemark ${i + 1}`;
        const rawDesc = getDirectKmlChildText(pm, 'description');
        const desc = rawDesc.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        const folder = getKmlFolderPath(pm);

        // 1. Points (termasuk MultiGeometry)
        getKmlElementsByLocalName(pm, 'Point').forEach((ptEl) => {
          const coordEl = getKmlElementsByLocalName(ptEl, 'coordinates')[0];
          const pairs = parseKmlCoordPairs(coordEl?.textContent || '');
          if (pairs.length > 0) {
            const [lat, lng] = pairs[0];
            const item = { geomType: 'point', name, folder, desc, lat, lng, checked: true, target: 'auto' };
            item.target = resolveKmzItemTarget(item);
            if (item.target === 'skip') item.checked = false;
            parsed.push(item);
          }
        });

        // 2. LineStrings (termasuk MultiGeometry)
        getKmlElementsByLocalName(pm, 'LineString').forEach((lnEl) => {
          const coordEl = getKmlElementsByLocalName(lnEl, 'coordinates')[0];
          const coords = parseKmlCoordPairs(coordEl?.textContent || '');
          if (coords.length >= 2) {
            const item = { geomType: 'line', name, folder, desc, coords, lengthM: calcPolylineMeters(coords), checked: true, target: 'auto' };
            item.target = resolveKmzItemTarget(item);
            if (item.target === 'skip') item.checked = false;
            parsed.push(item);
          }
        });

        // 3. gx:Track (Google Earth GPS tracks)
        getKmlElementsByLocalName(pm, 'Track').forEach((trEl) => {
          const gxCoords = getKmlElementsByLocalName(trEl, 'coord').map((c) => c.textContent.trim()).join(' ');
          const coords = parseKmlCoordPairs(gxCoords, true);
          if (coords.length >= 2) {
            const item = { geomType: 'line', name, folder, desc, coords, lengthM: calcPolylineMeters(coords), checked: true, target: 'auto' };
            item.target = resolveKmzItemTarget(item);
            if (item.target === 'skip') item.checked = false;
            parsed.push(item);
          }
        });

        // 4. Polygons (Batas Wilayah)
        getKmlElementsByLocalName(pm, 'Polygon').forEach((pgEl) => {
          const coordEl = getKmlElementsByLocalName(pgEl, 'coordinates')[0];
          const coords = parseKmlCoordPairs(coordEl?.textContent || '');
          if (coords.length >= 3) {
            parsed.push({ geomType: 'polygon', name, folder, desc, coords, checked: true, target: 'area' });
          }
        });

        if ((i + 1) % 30 === 0 || i === placemarks.length - 1) {
          const pct = 25 + Math.round(((i + 1) / totalPm) * 70);
          setImportProgress('importKmz', pct, `Mengurai placemark ${i + 1}/${totalPm}...`);
          await new Promise((r) => setTimeout(r, 0));
        }
      }

      state.parsedKmzItems = parsed;
      renderKmzPreviewTable();
      if (parsed.length === 0) {
        const msg = 'Placemark ditemukan, tetapi tidak ada koordinat Point/LineString/Polygon yang valid.';
        setImportProgress('importKmz', 100, msg, 'warn');
        if (statusEl) statusEl.textContent = msg;
      } else {
        const msg = `Berhasil membaca ${parsed.length} objek dari "${file.name}". Atur kategori aset lalu klik "Plot / Import ke Peta".`;
        setImportProgress('importKmz', 100, msg, 'success');
        if (statusEl) statusEl.textContent = msg;
      }
    } catch (err) {
      const msg = `Gagal membaca file KMZ/KML: ${err?.message || 'Format tidak didukung'}`;
      setImportProgress('importKmz', 100, msg, 'error');
      if (statusEl) statusEl.textContent = msg;
      toast(msg, 'error');
    }
  }

  function confirmKmzImport() {
    const selected = (state.parsedKmzItems || []).filter((x) => x.checked && x.target !== 'skip');
    if (selected.length === 0) return toast('Pilih minimal 1 item untuk diplot ke peta.', 'error');
    const chosenArea = document.getElementById('importKmzAreaId')?.value || '';
    const canManageArea = OMS.auth.hasPermission('maps.area.manage');

    let pts = 0, lines = 0, areasAdded = 0;
    selected.forEach((it) => {
      const areaVal = chosenArea || '';
      if (it.geomType === 'point') {
        const key = CATEGORY_PLURAL[it.target] || 'customers';
        if (!Array.isArray(state.data[key])) state.data[key] = [];
        state.data[key].push({
          id: genId('kml'),
          code: String(it.name || '').slice(0, 20),
          name: it.name,
          area: areaVal,
          lat: it.lat,
          lng: it.lng,
          description: it.desc || '',
          notes: it.folder ? `Import Google Earth (${it.folder})` : 'Import KMZ/KML',
          status: 'active',
        });
        pts++;
      } else if (it.geomType === 'line') {
        const cType = ['backbone', 'distribution', 'dropcore'].includes(it.target) ? it.target : 'distribution';
        const stCfg = CABLE_STYLE_MAP[cType] || CABLE_STYLE_MAP.distribution;
        state.data.cables.push({
          id: genId('kbl'),
          name: it.name,
          type: cType,
          area: areaVal,
          points: it.coords,
          coords: it.coords,
          estLengthM: it.lengthM || calcPolylineMeters(it.coords),
          coreCount: cType === 'backbone' ? 24 : cType === 'dropcore' ? 1 : 12,
          color: stCfg.color,
          notes: it.desc || '',
        });
        lines++;
      } else if (it.geomType === 'polygon' && it.target === 'area' && canManageArea) {
        state.data.areas.push({
          id: genId('area'),
          code: String(it.name || '').slice(0, 6).toUpperCase(),
          name: it.name,
          color: '#2563eb',
          description: it.desc || '',
          polygon: it.coords,
        });
        areasAdded++;
      }
    });

    scheduleSync(true);
    state.pendingFitAfterImport = true;
    renderAll();
    if (OMS.router.getCurrentView() === 'maps-network') {
      state.pendingFitAfterImport = false;
      fitBoundsToVisible();
    }
    document.getElementById('importModal')?.classList.add('hidden');
    const summary = `Berhasil plot ${pts} titik, ${lines} jalur kabel${areasAdded ? `, ${areasAdded} wilayah` : ''} dari KMZ/KML!`;
    toast(summary);
  }

  // ==================== ASSET & OLT & AREA & CUSTOM ICON MODALS (BNM WORKFLOW) ====================
  function mapStatusForSelect(rawStatus) {
    const s = String(rawStatus || 'active').toLowerCase();
    if (s === 'online' || s === 'active') return 'active';
    if (s === 'full' || s === 'penuh') return 'full';
    if (s.includes('maint')) return 'maintenance';
    if (s.includes('pending')) return 'pending_installation';
    if (s.includes('suspend')) return 'suspended';
    if (s === 'offline' || s === 'los' || s === 'down' || s === 'nonactive') return 'nonactive';
    return 'active';
  }

  function renderModalAreaOptions(selectedArea = '') {
    const areas = getAccessibleAreasList();
    const areaSel = document.getElementById('assetArea');
    if (areaSel) {
      const defArea = selectedArea || (state.selectedAreaFilter !== 'ALL' ? state.selectedAreaFilter : (areas[0]?.name || ''));
      areaSel.innerHTML = '<option value="">- Pilih Area -</option>' +
        areas.map((a) => `<option value="${esc(a.name)}">${esc(a.name)}</option>`).join('');
      if (defArea) areaSel.value = defArea;
    }
    const dl = document.getElementById('editAreaDatalist');
    if (dl) {
      dl.innerHTML = areas.map((a) => `<option value="${esc(a.name)}"></option>`).join('');
    }
  }

  function renderCustomerOdpDatalist() {
    const dl = document.getElementById('odpCodeDatalist');
    if (!dl) return;
    recomputeOdpUsage();
    dl.innerHTML = getVisibleAssets(state.data.odps)
      .map((o) => `<option value="${esc(o.code)}">${esc(o.name)} (${o.usedPorts || 0}/${o.capacity || 8})</option>`)
      .join('');
  }

  function renderCustomerOdpPortOptions(selectId, odpCode, preferredPort = '') {
    const sel = document.getElementById(selectId);
    if (!sel) return;
    const cleanCode = String(odpCode || '').trim().toUpperCase();
    const odp = state.data.odps.find((o) => String(o.code || '').trim().toUpperCase() === cleanCode);
    const cap = odp ? parseInt(odp.capacity || 8, 10) : 8;
    const usedCusts = [...(state.data.customers || []), ...(state.data.corporates || [])].filter((c) => String(c.odpCode || '').trim().toUpperCase() === cleanCode);

    let firstFree = '';
    const options = [];
    for (let i = 1; i <= cap; i++) {
      const portVal = `Port ${i}`;
      const occ = usedCusts.find((c) => String(c.odpPort || c.portNumber || '').toLowerCase().startsWith(portVal.toLowerCase()) || String(c.portNumber || '') === String(i));
      if (!occ && !firstFree) firstFree = portVal;
      const label = occ ? `${portVal} (Terpakai: ${occ.name})` : `${portVal} (Kosong)`;
      options.push(`<option value="${portVal}">${esc(label)}</option>`);
    }
    sel.innerHTML = options.join('');
    if (preferredPort) sel.value = preferredPort;
    else if (firstFree) sel.value = firstFree;
  }

  function getAccessibleOltOnuEntries() {
    const allowed = OMS.auth.getAllowedAreas();
    const visibleOlts = allowed
      ? state.data.olts.filter((o) => !o.area || allowed.some((a) => a.toLowerCase() === String(o.area).toLowerCase()))
      : state.data.olts;
    const entries = [];
    visibleOlts.forEach((olt) => {
      (Array.isArray(olt.onus) ? olt.onus : []).forEach((onu) => {
        entries.push({ olt, onu });
      });
    });
    return { visibleOlts, entries };
  }

  function renderCustomerOltOnuOptions(searchQuery = '', targetSelectId = 'newCustomerHiosoSelect') {
    const { visibleOlts, entries } = getAccessibleOltOnuEntries();
    const sel = document.getElementById(targetSelectId);
    const q = String(searchQuery || '').trim().toLowerCase();
    const qNorm = q.replace(/[:\-.]/g, '');
    if (sel) {
      const filtered = q
        ? entries.filter(({ olt, onu }) => {
            const macNorm = String(onu.mac || '').toLowerCase().replace(/[:\-.]/g, '');
            const snNorm = String(onu.sn || '').toLowerCase().replace(/[:\-.]/g, '');
            const hay = [onu.name, onu.mac, onu.sn, onu.onuId, onu.ponPort, olt.name].join(' ').toLowerCase();
            return hay.includes(q) || (qNorm && (macNorm.includes(qNorm) || snNorm.includes(qNorm)));
          })
        : entries;
      if (entries.length === 0) {
        sel.innerHTML = '<option value="">-- Belum ada pelanggan sinkron di OLT (klik Sync OLT) --</option>';
      } else if (filtered.length === 0) {
        sel.innerHTML = `<option value="">-- Tidak ditemukan "${esc(searchQuery)}" di OLT --</option>`;
      } else {
        const hdr = q
          ? `-- Ditemukan ${filtered.length} ONU sesuai "${esc(searchQuery)}" --`
          : `-- Pilih Nama / MAC / SN Pelanggan OLT (${entries.length}) --`;
        sel.innerHTML = `<option value="">${hdr}</option>` +
          filtered.map(({ olt, onu }) =>
            `<option value="${esc(olt.id)}::${esc(onu.onuId || onu.mac)}">${esc(onu.name)} &bull; ${esc(onu.mac || onu.sn || '-')} &bull; ${esc(olt.name)} (${esc(onu.ponPort || '-')} &bull; ${onu.rxPowerDbm ?? '-'} dBm)</option>`
          ).join('');
      }
    }
    if (targetSelectId === 'newCustomerHiosoSelect') {
      const oltSel = document.getElementById('assetOltId');
      if (oltSel) {
        oltSel.innerHTML = '<option value="">- Opsional -</option>' +
          visibleOlts.map((o) => `<option value="${esc(o.name)}">${esc(o.name)} (${esc(o.brand)})</option>`).join('');
      }
    }
  }

  function findOltOnuMatch({ mac = '', name = '', oltCode = '' } = {}) {
    const { entries } = getAccessibleOltOnuEntries();
    const normMac = String(mac || '').trim().toUpperCase().replace(/[:\-.]/g, '');
    const normName = String(name || '').trim().toLowerCase();
    if (normMac) {
      const hitByMac = entries.find((e) => {
        const m = String(e.onu.mac || '').toUpperCase().replace(/[:\-.]/g, '');
        const s = String(e.onu.sn || '').toUpperCase().replace(/[:\-.]/g, '');
        return m === normMac || s === normMac;
      });
      if (hitByMac) return hitByMac;
    }
    if (normName) {
      const hitByName = entries.find((e) =>
        (!oltCode || e.olt.name === oltCode) &&
        String(e.onu.name || '').trim().toLowerCase() === normName
      );
      if (hitByName) return hitByName;
    }
    return null;
  }

  function onSelectHiosoCustomer(compositeVal, mode = 'add') {
    const isEdit = mode === 'edit';
    const rxId = isEdit ? 'editCustomerRxPower' : 'assetRxPower';
    if (!compositeVal) {
      if (document.getElementById(rxId)) document.getElementById(rxId).value = '';
      return;
    }
    const [oltId, onuKey] = compositeVal.includes('::') ? compositeVal.split('::') : ['', compositeVal];
    const { entries } = getAccessibleOltOnuEntries();
    const found = entries.find((e) => (!oltId || String(e.olt.id) === String(oltId)) && (String(e.onu.onuId) === String(onuKey) || String(e.onu.mac) === String(onuKey)));
    if (!found) return;
    const { olt, onu } = found;
    if (isEdit) {
      if (document.getElementById('editAssetName') && onu.name) document.getElementById('editAssetName').value = onu.name;
      if (document.getElementById('editCustomerRxPower')) {
        document.getElementById('editCustomerRxPower').value = onu.rxPowerDbm !== undefined && onu.rxPowerDbm !== null ? onu.rxPowerDbm : '';
      }
      if (document.getElementById('editCustomerPonPort')) document.getElementById('editCustomerPonPort').value = onu.ponPort || '';
      if (document.getElementById('editCustomerOnuMac')) document.getElementById('editCustomerOnuMac').value = onu.mac || onu.sn || '';
      if (document.getElementById('editCustomerOltCode') && olt?.name) document.getElementById('editCustomerOltCode').value = olt.name;
    } else {
      if (document.getElementById('assetCode')) document.getElementById('assetCode').value = onu.code || `PLG-${Date.now().toString().slice(-4)}`;
      if (document.getElementById('assetName')) document.getElementById('assetName').value = onu.name || '';
      if (document.getElementById('assetRxPower')) {
        document.getElementById('assetRxPower').value = onu.rxPowerDbm !== undefined && onu.rxPowerDbm !== null ? onu.rxPowerDbm : '';
      }
      if (document.getElementById('assetPonPort')) document.getElementById('assetPonPort').value = onu.ponPort || '';
      if (document.getElementById('assetMac')) document.getElementById('assetMac').value = onu.mac || onu.sn || '';
      const oltSel = document.getElementById('assetOltId');
      if (oltSel && olt?.name) oltSel.value = olt.name;
    }
    toast(`Data ${onu.name} (${onu.ponPort || 'PON'} &bull; ${onu.rxPowerDbm ?? '-'} dBm) dimuat dari ${olt?.name || 'OLT'}!`);
  }

  function renderOdpOdcSelect(selectId, selectedOdc = '') {
    const sel = document.getElementById(selectId);
    if (!sel) return;
    const odcs = getVisibleAssets(state.data.odcs);
    sel.innerHTML = '<option value="">- Tidak ada -</option>' +
      odcs.map((p) => `<option value="${esc(p.code)}">${esc(p.code)} — ${esc(p.name)}</option>`).join('');
    if (selectedOdc && !odcs.some((p) => String(p.code) === String(selectedOdc))) {
      sel.innerHTML += `<option value="${esc(selectedOdc)}">${esc(selectedOdc)}</option>`;
    }
    sel.value = selectedOdc || '';
  }

  function updateOdpPonOptions(oltSelectId, brandInputId, ponSelectId, preferredPon = '') {
    const { visibleOlts } = getAccessibleOltOnuEntries();
    const oltName = document.getElementById(oltSelectId)?.value || '';
    const olt = visibleOlts.find((o) => String(o.name) === String(oltName));
    const brandEl = document.getElementById(brandInputId);
    if (brandEl && olt?.brand) brandEl.value = olt.brand;
    const ponSel = document.getElementById(ponSelectId);
    if (!ponSel) return;
    const prevPon = preferredPon || ponSel.value || '';
    const ponCount = olt ? Math.min(16, Math.max(1, parseInt(olt.ponCount || '8', 10))) : 8;
    const ponList = [];
    for (let i = 1; i <= ponCount; i++) ponList.push(`PON ${i}`);
    if (prevPon && !ponList.includes(prevPon)) ponList.unshift(prevPon);
    ponSel.innerHTML = '<option value="">-- Pilih PON --</option>' +
      ponList.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
    if (prevPon) ponSel.value = prevPon;
  }

  function renderOdpOltSelect(oltSelectId, brandInputId, ponSelectId, selectedOlt = '', selectedPon = '', selectedBrand = '') {
    const { visibleOlts } = getAccessibleOltOnuEntries();
    const sel = document.getElementById(oltSelectId);
    if (sel) {
      sel.innerHTML = '<option value="">-- Pilih OLT --</option>' +
        visibleOlts.map((o) => `<option value="${esc(o.name)}">${esc(o.name)} (${esc(o.brand || 'OLT')} &bull; ${o.ponCount || 8} PON)</option>`).join('');
      if (selectedOlt && !visibleOlts.some((o) => String(o.name) === String(selectedOlt))) {
        sel.innerHTML += `<option value="${esc(selectedOlt)}">${esc(selectedOlt)}</option>`;
      }
      sel.value = selectedOlt || '';
    }
    const brandEl = document.getElementById(brandInputId);
    if (brandEl && selectedBrand !== undefined) brandEl.value = selectedBrand;
    updateOdpPonOptions(oltSelectId, brandInputId, ponSelectId, selectedPon);
  }

  function populateAssetModalDropdowns(cat, selectedArea = '', selectedParent = '') {
    renderModalAreaOptions(selectedArea);
    renderCustomerOdpDatalist();
    const oltSearchEl = document.getElementById('newCustomerOltSearch');
    if (oltSearchEl) oltSearchEl.value = '';
    const rxEl = document.getElementById('assetRxPower');
    if (rxEl) rxEl.value = '';
    const ponEl = document.getElementById('assetPonPort');
    if (ponEl) ponEl.value = '';
    renderCustomerOltOnuOptions('');
    renderOdpOltSelect('newOdpOltName', 'newOdpOltBrand', 'newOdpPonPort', '', '', '');
    const parentSel = document.getElementById('assetParentId');
    if (parentSel) {
      const parents = cat === 'odp' ? getVisibleAssets(state.data.odcs) : cat === 'odc' ? getVisibleAssets(state.data.pops) : [];
      parentSel.innerHTML = '<option value="">- Tidak ada -</option>' +
        parents.map((p) => `<option value="${esc(p.code)}">${esc(p.code)} — ${esc(p.name)}</option>`).join('');
      if (selectedParent) parentSel.value = selectedParent;
    }
  }

  function toggleNewAssetTypeFields() {
    const type = document.getElementById('assetCategory')?.value || 'odp';
    const odpSec = document.getElementById('newOdpOltSection');
    const infraSec = document.getElementById('newInfraSection');
    const custSec = document.getElementById('newCustomerOdpSection');
    const cableSec = document.getElementById('newCableSection');
    const singleSec = document.getElementById('newSinglePointSection');

    odpSec?.classList.toggle('hidden', type !== 'odp');
    infraSec?.classList.toggle('hidden', !['odp', 'odc', 'pop', 'pole'].includes(type));
    custSec?.classList.toggle('hidden', !isCustomerCategory(type));
    cableSec?.classList.toggle('hidden', type !== 'cable');
    singleSec?.classList.toggle('hidden', type === 'cable');

    const wrapParent = document.getElementById('wrapAssetParent');
    const lblParent = document.getElementById('lblAssetParent');
    const wrapCap = document.getElementById('wrapAssetCapacity');
    const lblCap = document.getElementById('lblAssetCapacity');
    const wrapSpec = document.getElementById('wrapAssetSpecExtra');
    const lblSpec = document.getElementById('lblAssetSpecExtra');
    const specInp = document.getElementById('assetSpecExtra');
    const capInp = document.getElementById('assetCapacity');

    const pickOdcBtn = document.getElementById('btnPickOdcOnMapAdd');
    pickOdcBtn?.classList.toggle('hidden', type !== 'odp');

    if (type === 'odp') {
      wrapParent?.classList.remove('hidden');
      if (lblParent) lblParent.textContent = 'Induk ODC';
      wrapCap?.classList.remove('hidden');
      if (lblCap) lblCap.textContent = 'Kapasitas Port ODP';
      if (capInp && (!capInp.value || Number(capInp.value) > 64)) capInp.value = 8;
      wrapSpec?.classList.add('hidden');
    } else if (type === 'odc') {
      wrapParent?.classList.remove('hidden');
      if (lblParent) lblParent.textContent = 'Induk POP';
      wrapCap?.classList.remove('hidden');
      if (lblCap) lblCap.textContent = 'Kapasitas Core ODC';
      if (capInp && Number(capInp.value) === 8) capInp.value = 96;
      wrapSpec?.classList.add('hidden');
    } else if (type === 'pop') {
      wrapParent?.classList.add('hidden');
      wrapCap?.classList.remove('hidden');
      if (lblCap) lblCap.textContent = 'Jumlah OLT (Unit)';
      if (capInp) capInp.value = 1;
      wrapSpec?.classList.remove('hidden');
      if (lblSpec) lblSpec.textContent = 'Kapasitas Uplink';
      if (specInp) { specInp.placeholder = '10 Gbps'; if (!specInp.value) specInp.value = '10 Gbps'; }
    } else if (type === 'pole') {
      wrapParent?.classList.add('hidden');
      wrapCap?.classList.remove('hidden');
      if (lblCap) lblCap.textContent = 'Total Splice (Core)';
      if (capInp) capInp.value = 12;
      wrapSpec?.classList.remove('hidden');
      if (lblSpec) lblSpec.textContent = 'Tipe Closure';
      if (specInp) { specInp.placeholder = 'Inline 24 Core'; if (!specInp.value) specInp.value = 'Inline 24 Core'; }
    }

    const codeInp = document.getElementById('assetCode');
    const placeholders = {
      odp: 'ODP-KBM-009', customer: 'PLG-009', corporate: 'CORP-009', odc: 'ODC-KBM-02',
      pole: 'JB-KBM-009', pop: 'POP-UTAMA-02', cable: 'CBL-101',
    };
    if (codeInp) codeInp.placeholder = placeholders[type] || 'Kode aset';

    const submitBtn = document.getElementById('addModalSubmitBtn');
    if (submitBtn) {
      submitBtn.textContent = type === 'cable' ? 'Lanjut Gambar Jalur di Peta' : 'Simpan ke Peta';
    }

    populateAssetModalDropdowns(type, document.getElementById('assetArea')?.value || '');
    if (isCustomerCategory(type)) {
      const curOdp = document.getElementById('newCustomerOdpName')?.value || state.data.odps[0]?.code || '';
      if (document.getElementById('newCustomerOdpName') && !document.getElementById('newCustomerOdpName').value && curOdp) {
        document.getElementById('newCustomerOdpName').value = curOdp;
      }
      renderCustomerOdpPortOptions('assetOdpPort', curOdp);
    }
    if (typeof global.refreshLucideIcons === 'function') global.refreshLucideIcons();
    syncMapToolsBtnState();
  }

  function openAddAssetModal(cat = 'odp') {
    const canInfra = OMS.auth.hasPermission('maps.odp_odc.edit');
    const typeSel = document.getElementById('assetCategory');
    const titleEl = document.getElementById('addAssetModalTitle');
    const badgeEl = document.getElementById('addModalBadge');

    clearPickPreviewMarker();
    state.pendingPhotoName = '';
    document.getElementById('assetEditId').value = '';
    document.getElementById('assetEditCategory').value = '';
    document.getElementById('addAssetForm')?.reset();
    const photoLbl = document.getElementById('photoLabel');
    if (photoLbl) photoLbl.textContent = 'Tap untuk pilih foto (maks 5MB)';

    let targetCat = cat;
    if (!canInfra) {
      targetCat = isCustomerCategory(cat) ? cat : 'customer';
      if (titleEl) titleEl.textContent = 'Tambah Pelanggan Baru';
      if (badgeEl) badgeEl.textContent = 'Pelanggan FTTH';
      if (typeSel) {
        Array.from(typeSel.options).forEach((opt) => {
          const allow = isCustomerCategory(opt.value);
          opt.disabled = !allow;
          opt.hidden = !allow;
        });
      }
    } else {
      if (titleEl) titleEl.textContent = 'Tambah Aset Jaringan';
      if (badgeEl) badgeEl.textContent = 'Quick Action';
      if (typeSel) {
        Array.from(typeSel.options).forEach((opt) => { opt.disabled = false; opt.hidden = false; });
      }
    }
    if (typeSel) typeSel.value = targetCat;
    const hintEl = document.getElementById('modalCoordsHint');
    if (hintEl) hintEl.textContent = 'Bisa ketik koordinat manual, ambil GPS, tempel langsung di peta, atau tempel Link Google Maps.';

    toggleNewAssetTypeFields();
    document.getElementById('addAssetModal')?.classList.remove('hidden');
  }

  function openAddModalAt(lat, lng, cat = 'odp') {
    openAddAssetModal(cat);
    const latEl = document.getElementById('assetLat');
    const lngEl = document.getElementById('assetLng');
    const hintEl = document.getElementById('modalCoordsHint');
    if (latEl) latEl.value = Number(lat).toFixed(6);
    if (lngEl) lngEl.value = Number(lng).toFixed(6);
    if (hintEl) hintEl.textContent = `Menggunakan lokasi hasil pencarian (${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)})`;
  }

  function openEditAssetModal(cat, id) {
    const res = findAssetById(id);
    if (!res) return;
    const actualCat = cat || res.category;
    const item = res.item;

    const canEdit = actualCat === 'cable'
      ? OMS.auth.hasAnyPermission(['maps.dropcore.edit', 'maps.backbone.edit'])
      : isCustomerCategory(actualCat)
      ? OMS.auth.hasPermission('maps.customer.edit')
      : OMS.auth.hasPermission('maps.odp_odc.edit');
    if (!canEdit) return toast('Akses ditolak: Anda tidak memiliki izin mengedit aset ini.', 'error');

    clearPickPreviewMarker();
    renderModalAreaOptions(getItemAreaName(item));
    renderCustomerOdpDatalist();

    const typeLabels = { pop: 'POP', odc: 'ODC', odp: 'ODP', customer: 'CUSTOMER', corporate: 'CORPORATE', pole: 'JOINT_BOX', cable: 'CABLE' };
    document.getElementById('editAssetId').value = item.id;
    document.getElementById('editAssetCategory').value = actualCat;
    document.getElementById('editModalBadge').textContent = `${typeLabels[actualCat] || actualCat.toUpperCase()} • ${item.code || item.name}`;
    document.getElementById('editModalTitle').textContent = 'Edit Data Aset';

    document.getElementById('editAssetName').value = item.name || '';
    document.getElementById('editAssetCode').value = item.code || '';
    document.getElementById('editAssetStatus').value = mapStatusForSelect(item.status);
    document.getElementById('editAssetArea').value = getItemAreaName(item) || state.data.areas[0]?.name || 'Kebumen Kota';
    document.getElementById('editAssetDescription').value = item.description || '';
    document.getElementById('editAssetAddress').value = item.address || '';
    document.getElementById('editAssetNotes').value = item.notes || '';

    const coordsWrap = document.getElementById('editCoordsWrap');
    const isCable = actualCat === 'cable';
    coordsWrap?.classList.toggle('hidden', isCable);
    if (!isCable) {
      document.getElementById('editAssetLat').value = item.lat ?? '';
      document.getElementById('editAssetLng').value = item.lng ?? '';
      const hint = document.getElementById('editCoordsHint');
      if (hint && Number.isFinite(Number(item.lat)) && Number.isFinite(Number(item.lng))) {
        hint.textContent = `Koordinat aktif: ${Number(item.lat).toFixed(6)}, ${Number(item.lng).toFixed(6)} — klik "Pilih di Peta" untuk ubah.`;
      }
    }

    const custWrap = document.getElementById('editCustomerOdpWrap');
    const odpOltWrap = document.getElementById('editOdpOltSection');
    const cableWrap = document.getElementById('editCableSection');
    const extraWrap = document.getElementById('editExtraFieldWrap');
    const extraLbl = document.getElementById('editExtraLabel');
    const extraVal = document.getElementById('editExtraValue');
    const secondWrap = document.getElementById('editSecondExtraWrap');
    const secondLbl = document.getElementById('editSecondExtraLabel');
    const secondVal = document.getElementById('editSecondExtraValue');

    custWrap?.classList.toggle('hidden', !isCustomerCategory(actualCat));
    odpOltWrap?.classList.toggle('hidden', actualCat !== 'odp');
    cableWrap?.classList.toggle('hidden', actualCat !== 'cable');
    secondWrap?.classList.add('hidden');

    if (isCustomerCategory(actualCat)) {
      extraWrap?.classList.remove('hidden');
      if (extraLbl) extraLbl.textContent = 'Paket Bandwidth';
      if (extraVal) extraVal.value = item.package || item.packageName || '';
      const editOltSearchEl = document.getElementById('editCustomerOltSearch');
      if (editOltSearchEl) editOltSearchEl.value = '';
      renderCustomerOltOnuOptions('', 'editCustomerHiosoSelect');
      document.getElementById('editCustomerOdpName').value = item.odpCode || '';
      renderCustomerOdpPortOptions('editCustomerOdpPort', item.odpCode || '', item.odpPort || (item.portNumber ? `Port ${item.portNumber}` : ''));
      document.getElementById('editCustomerPhone').value = item.phone || '';
      const autoMatch = findOltOnuMatch({ mac: item.onuMac, name: item.name, oltCode: item.oltCode });
      document.getElementById('editCustomerRxPower').value =
        autoMatch?.onu?.rxPowerDbm !== undefined && autoMatch?.onu?.rxPowerDbm !== null
          ? autoMatch.onu.rxPowerDbm
          : '';
      document.getElementById('editCustomerOltCode').value = item.oltCode || autoMatch?.olt?.name || '';
      document.getElementById('editCustomerPonPort').value = item.ponPort || autoMatch?.onu?.ponPort || '';
      document.getElementById('editCustomerOnuMac').value = item.onuMac || autoMatch?.onu?.mac || '';
    } else if (actualCat === 'odp') {
      extraWrap?.classList.remove('hidden');
      if (extraLbl) extraLbl.textContent = 'Kapasitas Port ODP';
      if (extraVal) extraVal.value = item.capacity || 8;
      secondWrap?.classList.add('hidden');
      const odcCodeVal = item.odcCode || item.parentOdc || '';
      if (secondVal) secondVal.value = odcCodeVal;
      renderOdpOdcSelect('editOdpOdcSelect', odcCodeVal);
      renderOdpOltSelect(
        'editOdpOltName',
        'editOdpOltBrand',
        'editOdpPonPort',
        item.oltName || item.oltCode || '',
        item.ponPort || '',
        item.oltBrand || ''
      );
    } else if (actualCat === 'odc') {
      extraWrap?.classList.remove('hidden');
      if (extraLbl) extraLbl.textContent = 'Kapasitas Core ODC';
      if (extraVal) extraVal.value = item.capacity || 96;
      secondWrap?.classList.remove('hidden');
      if (secondLbl) secondLbl.textContent = 'Induk POP / OLT';
      if (secondVal) secondVal.value = item.popCode || item.parentOlt || '';
    } else if (actualCat === 'pop') {
      extraWrap?.classList.remove('hidden');
      if (extraLbl) extraLbl.textContent = 'Kapasitas Uplink';
      if (extraVal) extraVal.value = item.uplinkCapacity || '10 Gbps';
      secondWrap?.classList.remove('hidden');
      if (secondLbl) secondLbl.textContent = 'Jumlah OLT (Unit)';
      if (secondVal) secondVal.value = item.oltCount ?? 1;
    } else if (actualCat === 'pole') {
      extraWrap?.classList.remove('hidden');
      if (extraLbl) extraLbl.textContent = 'Tipe Closure';
      if (extraVal) extraVal.value = item.closureType || 'Inline 24 Core';
      secondWrap?.classList.remove('hidden');
      if (secondLbl) secondLbl.textContent = 'Total Splice (Core)';
      if (secondVal) secondVal.value = item.spliceCount ?? 12;
    } else if (actualCat === 'cable') {
      extraWrap?.classList.add('hidden');
      const kind = normalizeCableKind(item.cableType || item.type);
      const cTypeEl = document.getElementById('editCableType');
      if (cTypeEl) {
        cTypeEl.value = kind;
        const backboneAllowed = OMS.auth.hasPermission('maps.backbone.edit');
        Array.from(cTypeEl.options).forEach((opt) => {
          const lock = !backboneAllowed && opt.value !== 'dropcore';
          opt.disabled = lock;
          opt.hidden = lock;
        });
      }
      document.getElementById('editCableCores').value = String(item.cores || item.coreCount || 12);
      document.getElementById('editCableColor').value = item.color || CABLE_STYLE_MAP[kind]?.color || '#2563eb';
    } else {
      extraWrap?.classList.add('hidden');
    }

    document.getElementById('editAssetModal')?.classList.remove('hidden');
    if (typeof global.refreshLucideIcons === 'function') global.refreshLucideIcons();
    syncMapToolsBtnState();
  }

  function startEditExistingCableRoute(cableId) {
    const targetId = cableId || document.getElementById('editAssetId')?.value;
    const res = findAssetById(targetId);
    if (!res || res.category !== 'cable') return;
    const cbl = res.item;
    const kind = normalizeCableKind(cbl.cableType || cbl.type);
    if (!OMS.auth.hasPermission('maps.backbone.edit') && kind !== 'dropcore') {
      return toast('Akses ditolak: Anda hanya diizinkan mengedit jalur kabel DropCore.', 'error');
    }

    cancelDrawMode();
    document.getElementById('editAssetModal')?.classList.add('hidden');
    state.editingCableId = cbl.id;
    state.editingCableType = kind;
    state.drawMode = 'cable';
    state.drawPoints = getCablePoints(cbl).map((pt) => [Number(pt[0]), Number(pt[1])]);

    OMS.router.navigate('maps-network').then(() => {
      document.getElementById('bnmMapWorkspace')?.classList.add('draw-cable-active');
      document.getElementById('btnDrawCable')?.classList.add('active');
      if (state.map && state.drawPoints.length > 0) {
        state.map.fitBounds(L.latLngBounds(state.drawPoints), { padding: [50, 50], maxZoom: 18 });
      }
      updateTempDrawShape();
      toast(`Geser titik bernomor atau klik peta untuk ubah rute ${cbl.name || cbl.code}, lalu klik Selesai & Simpan.`);
    });
  }

  function startDrawCableRouteFromAdd() {
    const codeRaw = document.getElementById('assetCode')?.value.trim().toUpperCase() || `CBL-${Math.floor(100 + Math.random() * 899)}`;
    const cType = normalizeCableKind(document.getElementById('newAddCableType')?.value || 'distribution');
    const cores = parseInt(document.getElementById('newAddCableCores')?.value || '12', 10);
    const nameRaw = document.getElementById('assetName')?.value.trim() || `Jalur ${CABLE_STYLE_MAP[cType]?.label || cType} (${cores} Core)`;
    const areaRaw = document.getElementById('assetArea')?.value || (state.selectedAreaFilter !== 'ALL' ? state.selectedAreaFilter : (state.data.areas[0]?.name || ''));
    const descRaw = document.getElementById('assetDescription')?.value.trim() || '';

    cancelDrawMode();
    state.pendingCableDraft = {
      code: codeRaw,
      name: nameRaw,
      area: areaRaw,
      description: descRaw,
      cableType: cType,
      cores,
    };
    state.drawMode = 'cable';
    document.getElementById('addAssetModal')?.classList.add('hidden');
    document.getElementById('bnmMapWorkspace')?.classList.add('draw-cable-active');
    document.getElementById('btnDrawCable')?.classList.add('active');
    updateTempDrawShape();
    toast('Klik titik jalur kabel di peta (atau geser titik), lalu klik Selesai & Simpan.');
  }

  function startDrawDropcoreForCustomer(odp, cust) {
    cancelDrawMode();
    const baseCode = `DC-${odp.code}-${cust.code}`;
    state.pendingCableDraft = {
      code: baseCode,
      name: `DropCore ${cust.name} (${odp.code} ${cust.odpPort || ''})`,
      area: cust.area || odp.area || '',
      description: `Jalur DropCore dari ${odp.code} ke ${cust.name}`,
      cableType: 'dropcore',
      cores: 1,
    };
    state.pendingDropcoreFromOdp = odp;
    state.pendingDropcoreMeta = { fromAssetId: odp.id, toAssetId: cust.id, fromCode: odp.code, toCode: cust.code };
    state.pendingDropcoreTarget = [Number(cust.lat), Number(cust.lng)];
    state.drawMode = 'cable';
    state.drawPoints = [[Number(odp.lat), Number(odp.lng)]];

    document.getElementById('bnmMapWorkspace')?.classList.add('draw-cable-active');
    document.getElementById('btnDrawCable')?.classList.add('active');
    if (state.map) {
      state.map.flyTo([(Number(odp.lat) + Number(cust.lat)) / 2, (Number(odp.lng) + Number(cust.lng)) / 2], 17);
    }
    updateTempDrawShape();
    toast(`Pelanggan ${cust.name} tersimpan! Klik jalur DropCore dari ${odp.code} menuju pelanggan lalu Selesai & Simpan.`);
  }

  function refreshGpsInputs(latId, lngId, hintId) {
    if (!navigator.geolocation) return toast('Browser tidak mendukung GPS.', 'error');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const latEl = document.getElementById(latId);
        const lngEl = document.getElementById(lngId);
        const hintEl = document.getElementById(hintId);
        if (latEl) latEl.value = lat;
        if (lngEl) lngEl.value = lng;
        if (hintEl) hintEl.textContent = `GPS perangkat (${lat}, ${lng})`;
        toast('Koordinat GPS diperbarui!');
      },
      () => toast('Gagal membaca GPS perangkat. Gunakan "Pilih di Peta".', 'error'),
      { enableHighAccuracy: true, timeout: 6000 }
    );
  }

  function copyRedamanText(text, label = 'Redaman') {
    if (!text) return;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(() => toast(`${label} disalin ke clipboard!`));
    } else {
      toast(text);
    }
  }

  function countAreaAssets(areaName) {
    const match = (arr) => (arr || []).filter((x) => String(x.area || '') === String(areaName || ''));
    const customers = match(state.data.customers).length;
    const odps = match(state.data.odps);
    const odpFull = odps.filter((o) => Number(o.usedPorts || 0) >= Number(o.capacity || 8)).length;
    const odcs = match(state.data.odcs).length;
    const jointboxes = match(state.data.jointboxes).length;
    const poles = match(state.data.poles).length;
    const spareCables = match(state.data.spareCables).length;
    const pops = match(state.data.pops).length;
    const cableLen = match(state.data.cables).reduce((sum, c) => sum + Number(c.estLengthM || 0), 0);
    const total = customers + odps.length + odcs + jointboxes + poles + spareCables + pops + match(state.data.cables).length;
    return { customers, odpCount: odps.length, odpFull, odcs, jointboxes, poles, spareCables, pops, cableLen, total };
  }

  function renderAreaScopeCards() {
    const grid = document.getElementById('areaScopeGrid');
    if (!grid) return;
    const areas = getAccessibleAreasList();
    const canManage = OMS.auth.hasPermission('maps.area.manage');

    if (!areas.length) {
      grid.innerHTML = `<div class="card"><div class="card-body text-center text-muted text-sm" style="padding:28px;">Belum ada scope wilayah terdaftar.${canManage ? ' Klik <strong>+ Tambah Scope Wilayah</strong> untuk membuat scope baru.' : ''}</div></div>`;
      return;
    }

    grid.innerHTML = areas
      .map((a) => {
        const stats = countAreaAssets(a.name);
        const polyCount = Array.isArray(a.polygon) ? a.polygon.length : 0;
        const code = a.code || String(a.name || '').slice(0, 6).toUpperCase();
        const color = a.color || '#2563eb';
        return `
        <div class="card area-scope-card">
          <div class="card-body area-scope-card-body">
            <div class="flex-between" style="align-items:flex-start; gap:10px;">
              <div>
                <span class="area-scope-code" style="background:${esc(color)}18; color:${esc(color)}; border-color:${esc(color)}44;">${esc(code)}</span>
                <h4 class="area-scope-title">Wilayah ${esc(a.name)}</h4>
              </div>
              <span class="area-scope-dot" style="background:${esc(color)};" title="Warna wilayah"></span>
            </div>
            <p class="area-scope-desc">${esc(a.description || 'Belum ada deskripsi wilayah.')}</p>
            <div class="area-scope-stats">
              <div class="area-scope-stat area-stat-cust"><strong>${stats.customers}</strong><span>Pelanggan</span></div>
              <div class="area-scope-stat area-stat-odp"><strong>${stats.odpCount}</strong><span>ODP${stats.odpFull > 0 ? ` (${stats.odpFull} Full)` : ''}</span></div>
              <div class="area-scope-stat area-stat-odc"><strong>${stats.odcs}</strong><span>ODC</span></div>
              <div class="area-scope-stat"><strong>${stats.jointboxes}</strong><span>Joint Closure</span></div>
              <div class="area-scope-stat"><strong>${stats.poles}</strong><span>Tiang</span></div>
              <div class="area-scope-stat"><strong>${stats.spareCables}</strong><span>Spare Kabel</span></div>
              <div class="area-scope-stat"><strong>${stats.pops}</strong><span>POP</span></div>
              <div class="area-scope-stat"><strong>${stats.cableLen}m</strong><span>Jalur Kabel</span></div>
            </div>
            <div class="area-scope-meta">
              <span>Batas Polygon: <strong>${polyCount >= 3 ? `${polyCount} titik` : 'Belum digambar'}</strong></span>
            </div>
            <div class="area-scope-actions">
              <button type="button" class="btn btn-primary btn-sm" onclick="BNMModule.openAreaOnMap('${esc(a.name)}')">&#128506;&#65039; Buka Peta</button>
              ${canManage ? `
                <button type="button" class="btn btn-outline btn-sm" onclick="BNMModule.editArea('${esc(a.id)}')">&#9998;&#65039; Edit</button>
                <button type="button" class="btn btn-outline btn-sm" onclick="BNMModule.startEditAreaPolygon('${esc(a.id)}')">&#11040; Poligon</button>
                <button type="button" class="btn btn-danger-outline btn-sm" onclick="BNMModule.deleteArea('${esc(a.id)}')">Hapus</button>
              ` : ''}
            </div>
          </div>
        </div>`;
      })
      .join('');
  }

  function openAreaModal(areaId = '') {
    const canManage = OMS.auth.hasPermission('maps.area.manage');
    const editing = areaId ? state.data.areas.find((a) => String(a.id) === String(areaId)) : null;
    const titleEl = document.getElementById('areaModalTitle');
    const idEl = document.getElementById('areaEditId');
    const codeEl = document.getElementById('areaCode');
    const nameEl = document.getElementById('areaName');
    const colorEl = document.getElementById('areaColor');
    const descEl = document.getElementById('areaDescription');
    const saveBtn = document.getElementById('btnSaveAreaForm');
    const resetBtn = document.getElementById('btnCancelEditAreaForm');

    if (idEl) idEl.value = editing ? editing.id : '';
    if (codeEl) codeEl.value = editing ? (editing.code || '') : '';
    if (nameEl) nameEl.value = editing ? (editing.name || '') : '';
    if (colorEl) colorEl.value = editing ? (editing.color || '#2563eb') : '#2563eb';
    if (descEl) descEl.value = editing ? (editing.description || '') : '';
    if (titleEl) titleEl.textContent = editing ? `Edit Scope Wilayah — ${editing.name}` : 'Kelola Wilayah / Area Scope';
    if (saveBtn) saveBtn.textContent = editing ? 'Simpan Perubahan' : 'Simpan Wilayah';
    if (resetBtn) resetBtn.classList.toggle('hidden', !editing);

    const list = document.getElementById('areaListContainer');
    if (list) {
      list.innerHTML = state.data.areas.length === 0
        ? '<p class="text-muted text-sm">Belum ada wilayah dibuat.</p>'
        : state.data.areas.map((a) => `
          <div class="flex-between" style="padding:8px 0; border-bottom:1px solid #f1f5f9; gap:8px;">
            <div>
              <span style="display:inline-block;width:12px;height:12px;border-radius:3px;background:${esc(a.color || '#2563eb')};vertical-align:-1px;"></span>
              <strong>${esc(a.name)}</strong>
              <span class="text-muted text-sm">(${esc(a.code || String(a.name || '').slice(0, 6).toUpperCase())})</span>
            </div>
            ${canManage ? `
              <div style="display:flex; gap:6px;">
                <button type="button" class="btn btn-xs btn-outline" onclick="BNMModule.editArea('${esc(a.id)}')">Edit</button>
                <button type="button" class="btn-icon-danger" onclick="BNMModule.deleteArea('${esc(a.id)}')">Hapus</button>
              </div>
            ` : ''}
          </div>`).join('');
    }
    document.getElementById('areaModal')?.classList.remove('hidden');
  }

  function openCustomIconsModal() {
    if (!OMS.auth.hasPermission('maps.icons')) return toast('Akses ditolak: Izin maps.icons diperlukan.', 'error');
    const body = document.getElementById('markerIconsBody');
    if (!body) return;
    const renderPreview = (cat, cfg) => {
      if (cfg.imageDataUrl) return `<img src="${esc(cfg.imageDataUrl)}" alt="" style="width:24px;height:24px;object-fit:cover;border-radius:4px;border:1px solid #111;" />`;
      if (cfg.shape && cfg.shape !== 'default') return getShapeSvgHtml(cfg.shape, cfg.color);
      return getDefaultSymbolHtml(cat, { status: 'active', capacity: 8, usedPorts: 0 }, cfg);
    };

    body.innerHTML = ASSET_CATEGORIES.map((cat) => {
      const cfg = getMarkerIconCfg(cat);
      const labelTitle = (CATEGORY_LABELS[cat] || cat).toUpperCase();
      const shapeOpts = MARKER_SHAPES.map((s) => `<option value="${s.value}"${(cfg.shape || 'default') === s.value ? ' selected' : ''}>${esc(s.label)}</option>`).join('');
      return `<div style="margin-bottom:10px; padding-bottom:10px; border-bottom:1px solid #e2e8f0;">
        <div style="display:flex; align-items:center; gap:8px; margin-bottom:6px;">
          <span id="ico-preview-${cat}" style="display:inline-flex; align-items:center; justify-content:center; width:28px; height:28px; background:#f8fafc; border:1px solid #cbd5e1; border-radius:6px;">${renderPreview(cat, cfg)}</span>
          <strong style="font-size:13px;">${esc(labelTitle)}</strong>
        </div>
        <div class="form-row-4" style="display:grid; grid-template-columns:1.2fr 0.7fr 0.7fr 1.2fr; gap:8px; align-items:end;">
          <div class="form-group" style="margin:0;"><label>Bentuk Simbol</label><select id="ico-shape-${cat}">${shapeOpts}</select></div>
          <div class="form-group" style="margin:0;"><label>Warna</label><input type="color" id="ico-color-${cat}" value="${esc(cfg.color)}" /></div>
          <div class="form-group" style="margin:0;"><label>Emoji</label><input type="text" id="ico-emoji-${cat}" value="${esc(cfg.emoji)}" /></div>
          <div class="form-group" style="margin:0;"><label>Gambar Kustom</label><input type="file" accept="image/*" id="ico-file-${cat}" class="form-control-sm" /></div>
        </div>
      </div>`;
    }).join('') + `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-top:8px;">
        <button type="button" id="btnResetCustomIcons" class="btn btn-outline btn-sm">Reset Default</button>
        <button type="button" id="btnSaveCustomIcons" class="btn btn-primary btn-sm">Simpan Ikon Marker</button>
      </div>`;

    ASSET_CATEGORIES.forEach((cat) => {
      const updatePrev = () => {
        const prevEl = document.getElementById(`ico-preview-${cat}`);
        if (!prevEl) return;
        const cfg = {
          ...getMarkerIconCfg(cat),
          shape: document.getElementById(`ico-shape-${cat}`)?.value || 'default',
          color: document.getElementById(`ico-color-${cat}`)?.value || DEFAULT_ICONS[cat]?.color,
          emoji: document.getElementById(`ico-emoji-${cat}`)?.value || DEFAULT_ICONS[cat]?.emoji,
        };
        prevEl.innerHTML = renderPreview(cat, cfg);
      };
      document.getElementById(`ico-shape-${cat}`)?.addEventListener('change', updatePrev);
      document.getElementById(`ico-color-${cat}`)?.addEventListener('input', updatePrev);
      document.getElementById(`ico-emoji-${cat}`)?.addEventListener('input', updatePrev);
    });

    document.getElementById('btnResetCustomIcons')?.addEventListener('click', () => {
      if (!confirm('Kembalikan seluruh ikon marker ke bentuk & warna bawaan?')) return;
      state.data.customMarkerIcons = {};
      scheduleSync(true);
      renderMapMarkersOnly();
      openCustomIconsModal();
      toast('Ikon marker dikembalikan ke bawaan.');
    });

    document.getElementById('btnSaveCustomIcons')?.addEventListener('click', async () => {
      for (const cat of ASSET_CATEGORIES) {
        const prev = getMarkerIconCfg(cat);
        let imgUrl = prev.imageDataUrl || '';
        const f = document.getElementById(`ico-file-${cat}`)?.files?.[0];
        if (f) {
          imgUrl = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(f); });
        }
        state.data.customMarkerIcons[cat] = {
          shape: document.getElementById(`ico-shape-${cat}`)?.value || 'default',
          emoji: document.getElementById(`ico-emoji-${cat}`)?.value || prev.emoji,
          color: document.getElementById(`ico-color-${cat}`)?.value || prev.color,
          imageDataUrl: imgUrl,
        };
      }
      scheduleSync(true);
      renderMapMarkersOnly();
      document.getElementById('markerIconsModal')?.classList.add('hidden');
      toast('Ikon marker kustom disimpan!');
    });

    document.getElementById('markerIconsModal')?.classList.remove('hidden');
  }

  // ==================== GLOBAL SEARCH & LAYER MODAL ====================
  function bindGlobalSearch() {
    const inp = document.getElementById('globalSearchInput');
    const sug = document.getElementById('globalSearchSuggestions');
    const clr = document.getElementById('searchClearBtn');
    if (!inp || !sug) return;

    let geocodeTimer = null;
    let lastExternalHits = [];

    const fetchExternalPlaces = async (query) => {
      try {
        const res = await api(`/api/maps/geocode?q=${encodeURIComponent(query)}`);
        if (Array.isArray(res?.results) && res.results.length) return res.results;
      } catch {}
      try {
        const rows = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(query)}`)
          .then((x) => x.json());
        return (Array.isArray(rows) ? rows : []).map((r) => ({
          lat: parseFloat(r.lat),
          lng: parseFloat(r.lon),
          display_name: r.display_name || query,
          type: r.type || 'lokasi',
        })).filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng));
      } catch {
        return [];
      }
    };

    const renderSearchDropdown = (q, externalResults = [], searchingExternal = false) => {
      const lower = q.toLowerCase();
      const hits = [];
      [...ASSET_CATEGORIES, 'cable'].forEach((cat) => {
        getVisibleAssets(state.data[CATEGORY_PLURAL[cat]]).forEach((x) => {
          if ([x.code, x.name, x.address, x.odpCode, x.onuMac, x.description, x.area].join(' ').toLowerCase().includes(lower)) {
            hits.push({ cat, item: x });
          }
        });
      });

      const areaHits = getAccessibleAreasList().filter((a) => String(a.name || '').toLowerCase().includes(lower));
      const coordMatch = q.match(/(-?\d{1,2}\.\d{3,})[,\s]+(-?\d{1,3}\.\d{3,})/);

      let html = '';
      if (hits.length > 1) {
        html += `<div style="padding:8px 12px; background:#eff6ff; border-bottom:1px solid #dbeafe; cursor:pointer; color:#1d4ed8; font-weight:700;" data-hit-all="1">&#128269; Tampilkan semua ${hits.length} hasil cocok berdenyut di Peta (Enter)</div>`;
      }
      html += hits.slice(0, 8).map(({ cat, item }) =>
        `<div style="padding:8px 12px; border-bottom:1px solid #f1f5f9; cursor:pointer;" data-hit-cat="${esc(cat)}" data-hit-id="${esc(item.id)}">
          <strong>${esc(item.name)}</strong> <span class="badge badge-info">${cat.toUpperCase()}</span>
          <div class="text-sm text-muted">${esc(item.code || item.name)} &bull; ${esc(getItemAreaName(item) || '')}</div>
        </div>`
      ).join('');

      if (areaHits.length) {
        html += areaHits.slice(0, 4).map((a) =>
          `<div style="padding:8px 12px; border-bottom:1px solid #f1f5f9; cursor:pointer;" data-hit-area="${esc(a.name)}">
            <strong>Wilayah: ${esc(a.name)}</strong> <span class="badge badge-in">AREA</span>
          </div>`
        ).join('');
      }

      if (coordMatch) {
        html = `
          <div style="padding:8px 12px; background:#eff6ff; border-bottom:1px solid #dbeafe;">
            <div style="cursor:pointer; margin-bottom:6px;" data-hit-coord="${coordMatch[1]},${coordMatch[2]}">&#128205; Loncat ke koordinat <strong>${coordMatch[1]}, ${coordMatch[2]}</strong></div>
            <button type="button" class="btn btn-xs btn-primary btn-block" data-add-coord="${coordMatch[1]},${coordMatch[2]}">&#10133; Tambah Aset di Lokasi Ini</button>
          </div>` + html;
      }

      if (externalResults.length) {
        html += `<div style="padding:6px 12px; font-size:11px; font-weight:700; color:#64748b; background:#f8fafc; border-bottom:1px solid #e2e8f0;">DAERAH / LOKASI DI LUAR DATA PETA</div>`;
        html += externalResults.slice(0, 5).map((r, idx) =>
          `<div style="padding:8px 12px; border-bottom:1px solid #f1f5f9; cursor:pointer;" data-hit-ext="${idx}">
            <div style="font-weight:600; color:#0f172a;">&#127757; ${esc(r.display_name)}</div>
            <div class="text-sm text-muted">${esc(r.type || 'lokasi')} &bull; ${r.lat.toFixed(5)}, ${r.lng.toFixed(5)}</div>
          </div>`
        ).join('');
      } else if (searchingExternal) {
        html += `<div style="padding:8px 12px; color:#64748b; font-size:12px;">&#128269; Mencari daerah "${esc(q)}" di peta luar...</div>`;
      }

      html += `<div style="padding:8px 12px; cursor:pointer; color:#2563eb; font-weight:600;" data-hit-nom="${esc(q)}">&#127757; Cari daerah/alamat "${esc(q)}" di Peta (Enter)</div>`;

      sug.innerHTML = html;
      sug.classList.remove('hidden');
      syncMapHudCollision();

      sug.querySelector('[data-hit-all]')?.addEventListener('click', () => {
        sug.classList.add('hidden');
        syncMapHudCollision();
        focusMultipleAssets(hits.map((h) => h.item), q);
      });

      sug.querySelectorAll('[data-hit-id]').forEach((el) => {
        el.addEventListener('click', () => {
          const res = findAssetById(el.getAttribute('data-hit-id'));
          sug.classList.add('hidden');
          syncMapHudCollision();
          if (res) {
            const pts = res.category === 'cable' ? getCablePoints(res.item) : [];
            const lat = Number(res.item.lat ?? pts[0]?.[0]);
            const lng = Number(res.item.lng ?? pts[0]?.[1]);
            if (Number.isFinite(lat) && Number.isFinite(lng)) {
              focusOnAsset(lat, lng, res.item.name, res.item.id);
            }
            openDetailPanel(res.category, res.item);
          }
        });
      });

      sug.querySelectorAll('[data-hit-area]').forEach((el) => {
        el.addEventListener('click', () => {
          const areaName = el.getAttribute('data-hit-area');
          sug.classList.add('hidden');
          syncMapHudCollision();
          state.selectedAreaFilter = areaName || 'ALL';
          renderAll();
          fitBoundsToVisible();
        });
      });

      sug.querySelectorAll('[data-hit-ext]').forEach((el) => {
        el.addEventListener('click', () => {
          const item = lastExternalHits[Number(el.getAttribute('data-hit-ext'))];
          sug.classList.add('hidden');
          syncMapHudCollision();
          if (item) focusOnAsset(item.lat, item.lng, item.display_name, null, 15);
        });
      });

      sug.querySelector('[data-hit-coord]')?.addEventListener('click', (e) => {
        const [lat, lng] = e.currentTarget.getAttribute('data-hit-coord').split(',').map(Number);
        sug.classList.add('hidden');
        syncMapHudCollision();
        focusOnAsset(lat, lng, `${lat}, ${lng}`);
      });
      sug.querySelector('[data-add-coord]')?.addEventListener('click', (e) => {
        const [lat, lng] = e.currentTarget.getAttribute('data-add-coord').split(',').map(Number);
        sug.classList.add('hidden');
        syncMapHudCollision();
        focusOnAsset(lat, lng, `${lat}, ${lng}`);
        openAddModalAt(lat, lng);
      });
      sug.querySelector('[data-hit-nom]')?.addEventListener('click', async () => {
        sug.classList.add('hidden');
        syncMapHudCollision();
        const r = await fetchExternalPlaces(q);
        if (r[0]) {
          focusOnAsset(r[0].lat, r[0].lng, r[0].display_name, null, 15);
        } else {
          toast('Daerah atau alamat tidak ditemukan di peta.', 'error');
        }
      });
    };

    inp.addEventListener('input', () => {
      const q = inp.value.trim();
      clr?.classList.toggle('hidden', !q);
      clearTimeout(geocodeTimer);
      lastExternalHits = [];
      if (!q) { sug.classList.add('hidden'); return; }

      const shouldSearchExternal = q.length >= 3 && !/^-?\d{1,2}\.\d{3,}/.test(q);
      renderSearchDropdown(q, [], shouldSearchExternal);
      if (shouldSearchExternal) {
        geocodeTimer = setTimeout(async () => {
          if (inp.value.trim() !== q) return;
          lastExternalHits = await fetchExternalPlaces(q);
          if (inp.value.trim() === q && !sug.classList.contains('hidden')) {
            renderSearchDropdown(q, lastExternalHits, false);
          }
        }, 400);
      }
    });

    inp.addEventListener('keydown', async (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const q = inp.value.trim();
      if (!q) return;
      const gmaps = await resolveGoogleMapsLinkAsync(q);
      if (gmaps && Number.isFinite(gmaps.lat) && Number.isFinite(gmaps.lng)) {
        sug.classList.add('hidden');
        focusOnAsset(gmaps.lat, gmaps.lng, `${gmaps.lat.toFixed(5)}, ${gmaps.lng.toFixed(5)}`);
        return;
      }
      const lower = q.toLowerCase();
      const matchedItems = [];
      [...ASSET_CATEGORIES, 'cable'].forEach((cat) => {
        getVisibleAssets(state.data[CATEGORY_PLURAL[cat]]).forEach((x) => {
          if ([x.code, x.name, x.address, x.odpCode, x.onuMac, x.description, x.area].join(' ').toLowerCase().includes(lower)) {
            matchedItems.push({ cat, item: x });
          }
        });
      });
      if (matchedItems.length === 1) {
        sug.classList.add('hidden');
        const only = matchedItems[0];
        const pts = only.cat === 'cable' ? getCablePoints(only.item) : [];
        const lat = Number(only.item.lat ?? pts[0]?.[0]);
        const lng = Number(only.item.lng ?? pts[0]?.[1]);
        if (Number.isFinite(lat) && Number.isFinite(lng)) focusOnAsset(lat, lng, only.item.name, only.item.id);
        openDetailPanel(only.cat, only.item);
        return;
      }
      if (matchedItems.length > 1) {
        sug.classList.add('hidden');
        focusMultipleAssets(matchedItems.map((m) => m.item), q);
        return;
      }
      const r = lastExternalHits.length ? lastExternalHits : await fetchExternalPlaces(q);
      sug.classList.add('hidden');
      if (r[0]) focusOnAsset(r[0].lat, r[0].lng, r[0].display_name, null, 15);
      else toast('Daerah atau aset tidak ditemukan.', 'error');
    });

    clr?.addEventListener('click', () => {
      inp.value = '';
      clr.classList.add('hidden');
      sug.classList.add('hidden');
      clearSearchHighlight();
      syncMapHudCollision();
    });

    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        if (OMS.router.getCurrentView() === 'maps-network') {
          e.preventDefault();
          inp.focus();
        }
      } else if (e.key === 'Escape' && state.mapFullscreen) {
        if (!document.querySelector('.modal-overlay:not(.hidden)')) {
          setMapFullscreen(false, true);
        }
      }
    });
  }

  function openLayerAssetListModal(cat) {
    const items = getVisibleAssets(state.data[CATEGORY_PLURAL[cat]] || []);
    document.getElementById('layerAssetModalTitle').textContent = `Daftar ${cat.toUpperCase()} Terfilter (${items.length})`;
    document.getElementById('layerAssetModalBody').innerHTML = `
      <table class="table">
        <thead><tr><th>Kode</th><th>Nama</th><th>Wilayah</th><th>Aksi</th></tr></thead>
        <tbody>${items.slice(0, 200).map((x) => `<tr>
          <td><code>${esc(x.code || x.id)}</code></td><td><strong>${esc(x.name || x.code)}</strong></td><td>${esc(getItemAreaName(x) || '-')}</td>
          <td><button type="button" class="btn btn-xs btn-primary" onclick="document.getElementById('layerAssetModal').classList.add('hidden'); BNMModule.flyTo('${esc(cat)}', '${esc(x.id)}');">Lokasi 📍</button></td>
        </tr>`).join('')}</tbody>
      </table>`;
    document.getElementById('layerAssetModal')?.classList.remove('hidden');
  }

  function setAllMapLayers(visible) {
    const mapIds = {
      layerPop: 'pop', layerOdc: 'odc', layerOdp: 'odp', layerCustomer: 'customer', layerCorporate: 'corporate',
      layerPole: 'pole', layerTiang: 'tiang', layerSpareCable: 'spare_cable',
      layerBackbone: 'backbone', layerDistribution: 'distribution', layerDropcore: 'dropcore',
      layerAreaPolygons: 'areaPolygons',
    };
    Object.entries(mapIds).forEach(([elId, key]) => {
      state.layerPrefs[key] = Boolean(visible);
      const cb = document.getElementById(elId);
      if (cb) cb.checked = Boolean(visible);
    });
    saveLayerPrefs();
    syncBottomHudPills();
    updateLayerCountBadge();
    renderMapMarkersOnly();
  }

  // ==================== BIND EVENTS ONCE ====================
  function bindEvents() {
    if (state.eventsBound) return;
    state.eventsBound = true;
    bindGlobalSearch();

    // Menu Peta utama + nested collapsible dropdown (Area, Layer / Hide Aset, Mode & Alat)
    const subDropdownPairs = [
      ['areaScopeBtn', 'areaScopeDropdown'],
      ['layerFilterBtn', 'layerFilterDropdown'],
      ['mapToolsDropdownBtn', 'mapActionDock']
    ];
    function syncSubDropdownChevrons() {
      subDropdownPairs.forEach(([bId, dId]) => {
        const body = document.getElementById(dId);
        const btn = document.getElementById(bId);
        if (btn && body) btn.classList.toggle('is-open', !body.classList.contains('hidden'));
      });
    }
    function toggleSubDropdown(triggerId, bodyId) {
      const targetBody = document.getElementById(bodyId);
      if (!targetBody) return;
      const willOpen = targetBody.classList.contains('hidden');
      subDropdownPairs.forEach(([bId, dId]) => {
        const shouldShow = (bId === triggerId && dId === bodyId) && willOpen;
        document.getElementById(dId)?.classList.toggle('hidden', !shouldShow);
      });
      syncSubDropdownChevrons();
      syncMapHudCollision();
    }
    document.getElementById('mapMainMenuBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      document.getElementById('mapMainMenuDropdown')?.classList.toggle('hidden');
      syncSubDropdownChevrons();
      syncMapHudCollision();
    });
    document.getElementById('mapMainMenuDropdown')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target.closest('#btnCustomMarkerIcons, #btnImportMapsData, #btnManageAreasFromMap')) {
        closeMapToolsMenu();
      }
    });
    subDropdownPairs.forEach(([triggerId, bodyId]) => {
      document.getElementById(triggerId)?.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleSubDropdown(triggerId, bodyId);
      });
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#mapMainMenuWrap')) document.getElementById('mapMainMenuDropdown')?.classList.add('hidden');
      if (!e.target.closest('.bnm-search-box')) document.getElementById('globalSearchSuggestions')?.classList.add('hidden');
      syncMapHudCollision();
    });

    // Scope selector inside unified Layer dropdown
    document.getElementById('mapScopeSelect')?.addEventListener('change', (e) => {
      const v = e.target.value || 'ALL';
      setSelectedAreaFilters(v === 'ALL' ? 'ALL' : [v]);
      renderAll();
      fitBoundsToVisible();
    });
    document.getElementById('btnLayersShowAll')?.addEventListener('click', () => setAllMapLayers(true));
    document.getElementById('btnLayersHideAll')?.addEventListener('click', () => setAllMapLayers(false));
    document.getElementById('btnMapExportExcel')?.addEventListener('click', () => { closeMapToolsMenu(); exportAssetsToExcel(); });
    document.getElementById('btnMapExportKmz')?.addEventListener('click', () => { closeMapToolsMenu(); exportAssetsToKmz(); });

    // All layer checkboxes (preserving exact filter logic + persistence)
    const layerMap = {
      layerPop: 'pop', layerOdc: 'odc', layerOdp: 'odp', layerCustomer: 'customer',
      layerPole: 'pole', layerTiang: 'tiang', layerSpareCable: 'spare_cable',
      layerBackbone: 'backbone', layerDistribution: 'distribution', layerDropcore: 'dropcore',
      layerOfflineOnly: 'offlineOnly', layerAreaPolygons: 'areaPolygons', layerLabels: 'labels',
    };
    Object.entries(layerMap).forEach(([elId, key]) => {
      document.getElementById(elId)?.addEventListener('change', (e) => {
        state.layerPrefs[key] = e.target.checked;
        saveLayerPrefs();
        syncBottomHudPills();
        updateLayerCountBadge();
        renderMapMarkersOnly();
      });
    });

    // Bottom HUD quick toggles synced two-way with Layer checkboxes
    const bindHud = (btnId, chkId, key) => {
      document.getElementById(btnId)?.addEventListener('click', () => {
        state.layerPrefs[key] = !state.layerPrefs[key];
        const cb = document.getElementById(chkId);
        if (cb) cb.checked = state.layerPrefs[key];
        saveLayerPrefs();
        syncBottomHudPills();
        updateLayerCountBadge();
        renderMapMarkersOnly();
      });
    };
    bindHud('hudBackbone', 'layerBackbone', 'backbone');
    bindHud('hudDistribution', 'layerDistribution', 'distribution');
    bindHud('hudDropcore', 'layerDropcore', 'dropcore');

    // Clickable layer counters -> modal list
    [['countPop', 'pop'], ['countOdc', 'odc'], ['countOdp', 'odp'], ['countCustomer', 'customer'], ['countCorporate', 'corporate'], ['countPole', 'pole'], ['countTiang', 'tiang'], ['countSpareCable', 'spare_cable'], ['countCable', 'cable']].forEach(([elId, cat]) => {
      document.getElementById(elId)?.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeMapToolsMenu();
        openLayerAssetListModal(cat);
      });
    });
    document.getElementById('closeLayerAssetModalBtn')?.addEventListener('click', () => document.getElementById('layerAssetModal')?.classList.add('hidden'));

    // Mode & Alat Peta Dropdown buttons + Floating buttons
    document.getElementById('btnMapStyle')?.addEventListener('click', () => {
      toggleMapStyle();
      closeMapToolsMenu();
    });
    document.getElementById('btnLocateUser')?.addEventListener('click', () => {
      locateUser();
      closeMapToolsMenu();
    });
    document.getElementById('btnFitBounds')?.addEventListener('click', () => {
      closeMapToolsMenu();
      setMapFullscreen(!state.mapFullscreen);
    });
    document.getElementById('closeDetailBtn')?.addEventListener('click', () => {
      document.getElementById('detailPanel')?.classList.add('hidden');
      clearSearchHighlight();
    });
    document.getElementById('btnQuickAdd')?.addEventListener('click', () => {
      closeMapToolsMenu();
      openAddAssetModal('odp');
    });
    document.getElementById('btnTableAddAsset')?.addEventListener('click', () => openAddAssetModal(state.activeAssetTab === 'cable' ? 'cable' : state.activeAssetTab || 'odp'));
    document.getElementById('btnPickMode')?.addEventListener('click', () => {
      if (state.pickMode) {
        clearPickPreviewMarker();
        stopPickMode(false);
        closeMapToolsMenu();
        return;
      }
      state.pickTarget = 'quickAdd';
      state.pickMode = true;
      document.getElementById('bnmMapWorkspace')?.classList.add('pick-mode-active');
      document.getElementById('btnPickMode')?.classList.add('active');
      document.getElementById('pickModeBanner')?.classList.remove('hidden');
      closeMapToolsMenu();
      toast('Klik titik di peta untuk mengambil koordinat aset baru.');
    });
    document.getElementById('btnCancelPickMode')?.addEventListener('click', () => {
      clearPickPreviewMarker();
      stopPickMode(true);
    });
    document.getElementById('btnDrawCable')?.addEventListener('click', () => {
      const was = state.drawMode === 'cable';
      cancelDrawMode();
      if (!was) {
        state.drawMode = 'cable';
        document.getElementById('bnmMapWorkspace')?.classList.add('draw-cable-active');
        document.getElementById('btnDrawCable')?.classList.add('active');
        updateTempDrawShape();
        toast('Klik titik jalur kabel di peta, lalu klik Selesai & Simpan (atau double-click).');
      }
      closeMapToolsMenu();
    });
    document.getElementById('btnDrawArea')?.addEventListener('click', () => {
      const was = state.drawMode === 'area';
      cancelDrawMode();
      if (!was) {
        state.drawMode = 'area';
        document.getElementById('bnmMapWorkspace')?.classList.add('draw-cable-active');
        document.getElementById('btnDrawArea')?.classList.add('active');
        updateTempDrawShape();
        toast('Klik titik batas wilayah (min. 3 titik), lalu klik Selesai & Simpan.');
      }
      closeMapToolsMenu();
    });
    document.getElementById('btnMeasure')?.addEventListener('click', () => {
      const was = state.drawMode === 'measure';
      cancelDrawMode();
      if (!was) {
        state.drawMode = 'measure';
        document.getElementById('bnmMapWorkspace')?.classList.add('measure-active');
        document.getElementById('btnMeasure')?.classList.add('active');
        document.getElementById('measureBanner')?.classList.remove('hidden');
        toast('Klik titik-titik di peta untuk mengukur jarak.');
      }
      closeMapToolsMenu();
    });
    document.getElementById('btnUndoCablePoint')?.addEventListener('click', undoDrawPoint);
    document.getElementById('btnSaveCableRoute')?.addEventListener('click', finishDrawCable);
    document.getElementById('btnCancelCableRoute')?.addEventListener('click', cancelDrawMode);
    document.getElementById('btnUndoAreaPoint')?.addEventListener('click', undoDrawPoint);
    document.getElementById('btnSaveAreaPolygon')?.addEventListener('click', finishDrawArea);
    document.getElementById('btnCancelAreaPolygon')?.addEventListener('click', cancelDrawMode);
    document.getElementById('btnClearMeasure')?.addEventListener('click', cancelDrawMode);
    document.getElementById('btnBackupJson')?.addEventListener('click', () => {
      if (!OMS.auth.hasPermission('maps.export')) return toast('Akses ditolak: Izin maps.export diperlukan.', 'error');
      closeMapToolsMenu();
      const blob = new Blob([JSON.stringify(buildSaveSnapshot(), null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `bnm_backup_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      toast('Backup JSON ISP Maps berhasil diunduh.');
    });

    // Add Asset Modal (BNM Workflow)
    const closeAddAssetModal = () => {
      document.getElementById('addAssetModal')?.classList.add('hidden');
      clearPickPreviewMarker();
    };
    document.getElementById('closeAddAssetModalBtn')?.addEventListener('click', closeAddAssetModal);
    document.getElementById('cancelAddAssetBtn')?.addEventListener('click', closeAddAssetModal);
    document.getElementById('assetCategory')?.addEventListener('change', toggleNewAssetTypeFields);
    document.getElementById('newOdpOltName')?.addEventListener('change', () => {
      updateOdpPonOptions('newOdpOltName', 'newOdpOltBrand', 'newOdpPonPort');
    });
    document.getElementById('editOdpOltName')?.addEventListener('change', () => {
      updateOdpPonOptions('editOdpOltName', 'editOdpOltBrand', 'editOdpPonPort');
    });
    document.getElementById('btnPickOdcOnMapAdd')?.addEventListener('click', () => startPickOdcOnMap('add'));
    document.getElementById('btnPickOdcOnMapEdit')?.addEventListener('click', () => startPickOdcOnMap('edit'));
    document.getElementById('btnPickOdpOnMapAdd')?.addEventListener('click', () => startPickOdpOnMap('add'));
    document.getElementById('btnPickOdpOnMapEdit')?.addEventListener('click', () => startPickOdpOnMap('edit'));
    document.getElementById('newCustomerOdpName')?.addEventListener('input', (e) => renderCustomerOdpPortOptions('assetOdpPort', e.target.value));
    document.getElementById('newCustomerOdpName')?.addEventListener('change', (e) => renderCustomerOdpPortOptions('assetOdpPort', e.target.value));
    document.getElementById('newCustomerOltSearch')?.addEventListener('input', (e) => {
      renderCustomerOltOnuOptions(e.target.value);
    });
    document.getElementById('newCustomerHiosoSelect')?.addEventListener('change', (e) => onSelectHiosoCustomer(e.target.value));
    document.getElementById('assetMac')?.addEventListener('input', (e) => {
      const hit = findOltOnuMatch({ mac: e.target.value });
      const rxEl = document.getElementById('assetRxPower');
      if (hit) {
        if (rxEl && hit.onu?.rxPowerDbm !== undefined) rxEl.value = hit.onu.rxPowerDbm;
        if (document.getElementById('assetPonPort') && hit.onu?.ponPort) {
          document.getElementById('assetPonPort').value = hit.onu.ponPort;
        }
        if (document.getElementById('assetOltId') && !document.getElementById('assetOltId').value) {
          document.getElementById('assetOltId').value = hit.olt?.name || '';
        }
      }
    });
    document.getElementById('btnSyncOltInAddModal')?.addEventListener('click', async () => {
      if (!state.data.olts.length) return toast('Belum ada perangkat OLT terdaftar.', 'error');
      for (const o of state.data.olts) await BNMModule.syncOlt(o.id);
      renderCustomerOltOnuOptions(document.getElementById('newCustomerOltSearch')?.value || '');
      toast('Daftar pelanggan OLT diperbarui!');
    });
    document.getElementById('btnStartDrawCableFromAdd')?.addEventListener('click', startDrawCableRouteFromAdd);
    document.getElementById('btnAddModalGps')?.addEventListener('click', () => refreshGpsInputs('assetLat', 'assetLng', 'modalCoordsHint'));
    document.getElementById('btnPickCoordFromForm')?.addEventListener('click', () => {
      state.pickTarget = 'add';
      state.pickMode = true;
      document.getElementById('addAssetModal')?.classList.add('hidden');
      document.getElementById('bnmMapWorkspace')?.classList.add('pick-mode-active');
      document.getElementById('btnPickMode')?.classList.add('active');
      document.getElementById('pickModeBanner')?.classList.remove('hidden');
      OMS.router.navigate('maps-network');
      toast('Klik lokasi aset di peta.');
    });
    document.getElementById('assetPhotoInput')?.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      state.pendingPhotoName = f.name;
      const lbl = document.getElementById('photoLabel');
      if (lbl) lbl.textContent = `Foto siap: ${f.name}`;
    });
    document.getElementById('btnParseAssetGmaps')?.addEventListener('click', async () => {
      const url = document.getElementById('assetGmapsLink')?.value.trim();
      if (!url) return;
      const hint = [document.getElementById('assetAddress')?.value.trim(), document.getElementById('assetArea')?.value.trim()].filter(Boolean).join(', ');
      const coords = await resolveGoogleMapsLinkAsync(url, NaN, NaN, hint);
      if (coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lng)) {
        document.getElementById('assetLat').value = coords.lat;
        document.getElementById('assetLng').value = coords.lng;
        const hintEl = document.getElementById('modalCoordsHint');
        if (hintEl) hintEl.textContent = `Koordinat dari Google Maps (${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)})`;
        toast('Koordinat Google Maps berhasil diurai!');
      } else {
        toast('Koordinat tidak ditemukan di tautan atau teks tersebut.', 'error');
      }
    });

    document.getElementById('addAssetForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const cat = document.getElementById('assetCategory').value;
      if (cat === 'cable') {
        startDrawCableRouteFromAdd();
        return;
      }

      const canSave = isCustomerCategory(cat)
        ? OMS.auth.hasPermission('maps.customer.edit')
        : OMS.auth.hasPermission('maps.odp_odc.edit');
      if (!canSave) return toast('Akses ditolak: Anda tidak dapat menambah kategori aset ini.', 'error');

      const lat = parseFloat(document.getElementById('assetLat').value);
      const lng = parseFloat(document.getElementById('assetLng').value);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        return toast('Koordinat Latitude/Longitude tidak valid!', 'error');
      }

      const key = CATEGORY_PLURAL[cat];
      const defPrefix = cat === 'pole' ? 'JC' : cat === 'tiang' ? 'TIANG' : cat === 'spare_cable' ? 'SPARE' : cat === 'corporate' ? 'CORP' : cat.toUpperCase();
      const code = (document.getElementById('assetCode').value.trim() || `${defPrefix}-${Date.now().toString().slice(-4)}`).toUpperCase();
      const name = document.getElementById('assetName').value.trim();
      const area = document.getElementById('assetArea').value || (state.selectedAreaFilter !== 'ALL' ? state.selectedAreaFilter : (state.data.areas[0]?.name || ''));
      const status = document.getElementById('assetStatus').value || 'active';
      const description = document.getElementById('assetDescription')?.value.trim() || '';
      const address = document.getElementById('assetAddress')?.value.trim() || '';
      const notes = document.getElementById('assetNotes')?.value.trim() || '';
      const capVal = parseInt(document.getElementById('assetCapacity')?.value || '8', 10);
      const specVal = document.getElementById('assetSpecExtra')?.value.trim() || '';

      const newObj = {
        id: genId(cat),
        type: cat === 'pole' ? 'JOINT_CLOSURE' : cat === 'tiang' ? 'POLE' : cat === 'spare_cable' ? 'SPARE_CABLE' : cat === 'corporate' ? 'CORPORATE' : cat === 'customer' ? 'CUSTOMER' : cat.toUpperCase(),
        code,
        name,
        area,
        status,
        lat,
        lng,
        description,
        address,
        notes,
        photoName: state.pendingPhotoName || '',
      };

      if (cat === 'odp') {
        newObj.capacity = Number.isFinite(capVal) && capVal > 0 ? capVal : 8;
        newObj.usedPorts = 0;
        newObj.odcCode = document.getElementById('assetParentId')?.value || '';
        newObj.parentOdc = newObj.odcCode;
        newObj.oltName = document.getElementById('newOdpOltName')?.value.trim() || '';
        newObj.oltBrand = document.getElementById('newOdpOltBrand')?.value.trim() || '';
        newObj.ponPort = document.getElementById('newOdpPonPort')?.value.trim() || '';
      } else if (cat === 'odc') {
        newObj.capacity = Number.isFinite(capVal) && capVal > 0 ? capVal : 96;
        newObj.usedCore = 0;
        newObj.popCode = document.getElementById('assetParentId')?.value || '';
      } else if (cat === 'pop') {
        newObj.oltCount = Number.isFinite(capVal) && capVal > 0 ? capVal : 1;
        newObj.uplinkCapacity = specVal || '10 Gbps';
      } else if (cat === 'pole') {
        newObj.closureType = specVal || 'Inline 24 Core';
        newObj.spliceCount = Number.isFinite(capVal) && capVal >= 0 ? capVal : 12;
      } else if (isCustomerCategory(cat)) {
        const odpCode = (document.getElementById('newCustomerOdpName')?.value.trim() || '').toUpperCase();
        newObj.odpCode = odpCode;
        newObj.odpPort = document.getElementById('assetOdpPort')?.value || 'Port 1';
        newObj.phone = document.getElementById('assetPhone')?.value.trim() || '';
        newObj.package = document.getElementById('assetPackage')?.value.trim() || '50 Mbps Home';
        newObj.oltCode = document.getElementById('assetOltId')?.value || '';
        newObj.ponPort = document.getElementById('assetPonPort')?.value.trim() || '';
        newObj.onuMac = document.getElementById('assetMac')?.value.trim() || '';
        let rxRaw = parseFloat(document.getElementById('assetRxPower')?.value || '');
        if (Number.isNaN(rxRaw)) {
          const autoMatch = findOltOnuMatch({ mac: newObj.onuMac, name, oltCode: newObj.oltCode });
          if (autoMatch?.onu?.rxPowerDbm !== undefined) {
            rxRaw = parseFloat(autoMatch.onu.rxPowerDbm);
            if (!newObj.ponPort && autoMatch.onu.ponPort) newObj.ponPort = autoMatch.onu.ponPort;
            if (!newObj.oltCode && autoMatch.olt?.name) newObj.oltCode = autoMatch.olt.name;
            if (!newObj.onuMac && autoMatch.onu.mac) newObj.onuMac = autoMatch.onu.mac;
          }
        }
        if (!Number.isNaN(rxRaw)) newObj.rxPowerDbm = rxRaw;
      }

      state.data[key].push(newObj);
      recomputeOdpUsage();
      state.data.auditLogs.unshift({
        ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
        actor: OMS.auth.getUser()?.username || 'operator',
        action: `${cat}.create`,
        obj: code,
        summary: `Tambah aset baru: ${name} (${code})`,
      });

      closeAddAssetModal();
      scheduleSync(true);
      renderAll();

      if (isCustomerCategory(cat) && document.getElementById('newCustomerAutoDrawDropcore')?.checked && newObj.odpCode) {
        const linkedOdp = state.data.odps.find((o) => String(o.code || '').trim().toUpperCase() === newObj.odpCode);
        if (linkedOdp) {
          OMS.router.navigate('maps-network').then(() => startDrawDropcoreForCustomer(linkedOdp, newObj));
          return;
        }
      }

      if (state.map && OMS.router.getCurrentView() === 'maps-network') {
        state.map.flyTo([lat, lng], 17);
      }
      toast(`${code} berhasil ditambahkan ke peta!`);
    });

    // Edit Asset Modal (BNM Workflow)
    const closeEditAssetModal = () => {
      document.getElementById('editAssetModal')?.classList.add('hidden');
      clearPickPreviewMarker();
    };
    document.getElementById('closeEditAssetModalBtn')?.addEventListener('click', closeEditAssetModal);
    document.getElementById('cancelEditAssetBtn')?.addEventListener('click', closeEditAssetModal);
    document.getElementById('editCustomerOdpName')?.addEventListener('input', (e) => renderCustomerOdpPortOptions('editCustomerOdpPort', e.target.value));
    document.getElementById('editCustomerOdpName')?.addEventListener('change', (e) => renderCustomerOdpPortOptions('editCustomerOdpPort', e.target.value));
    document.getElementById('editCustomerOltSearch')?.addEventListener('input', (e) => {
      renderCustomerOltOnuOptions(e.target.value, 'editCustomerHiosoSelect');
    });
    document.getElementById('editCustomerHiosoSelect')?.addEventListener('change', (e) => onSelectHiosoCustomer(e.target.value, 'edit'));
    document.getElementById('editCustomerOnuMac')?.addEventListener('input', (e) => {
      const hit = findOltOnuMatch({ mac: e.target.value });
      const rxEl = document.getElementById('editCustomerRxPower');
      if (hit) {
        if (rxEl && hit.onu?.rxPowerDbm !== undefined) rxEl.value = hit.onu.rxPowerDbm;
        if (document.getElementById('editCustomerPonPort') && hit.onu?.ponPort) {
          document.getElementById('editCustomerPonPort').value = hit.onu.ponPort;
        }
        if (document.getElementById('editCustomerOltCode') && !document.getElementById('editCustomerOltCode').value) {
          document.getElementById('editCustomerOltCode').value = hit.olt?.name || '';
        }
      }
    });
    document.getElementById('btnSyncOltInEditModal')?.addEventListener('click', async () => {
      if (!state.data.olts.length) return toast('Belum ada perangkat OLT terdaftar.', 'error');
      for (const o of state.data.olts) await BNMModule.syncOlt(o.id);
      renderCustomerOltOnuOptions(document.getElementById('editCustomerOltSearch')?.value || '', 'editCustomerHiosoSelect');
      const macVal = document.getElementById('editCustomerOnuMac')?.value || '';
      const nameVal = document.getElementById('editAssetName')?.value || '';
      const oltVal = document.getElementById('editCustomerOltCode')?.value || '';
      const hit = findOltOnuMatch({ mac: macVal, name: nameVal, oltCode: oltVal });
      if (hit?.onu?.rxPowerDbm !== undefined && document.getElementById('editCustomerRxPower')) {
        document.getElementById('editCustomerRxPower').value = hit.onu.rxPowerDbm;
      }
      if (hit?.onu?.ponPort && document.getElementById('editCustomerPonPort')) {
        document.getElementById('editCustomerPonPort').value = hit.onu.ponPort;
      }
      toast('Daftar pelanggan & redaman OLT diperbarui!');
    });
    document.getElementById('editCableType')?.addEventListener('change', (e) => {
      const kind = normalizeCableKind(e.target.value);
      const colEl = document.getElementById('editCableColor');
      if (colEl && CABLE_STYLE_MAP[kind]?.color) colEl.value = CABLE_STYLE_MAP[kind].color;
    });
    document.getElementById('btnEditCableRouteOnMap')?.addEventListener('click', () => startEditExistingCableRoute());
    document.getElementById('btnEditModalGps')?.addEventListener('click', () => refreshGpsInputs('editAssetLat', 'editAssetLng', 'editCoordsHint'));
    document.getElementById('btnPickEditOnMap')?.addEventListener('click', () => {
      state.pickTarget = 'edit';
      state.pickMode = true;
      document.getElementById('editAssetModal')?.classList.add('hidden');
      document.getElementById('bnmMapWorkspace')?.classList.add('pick-mode-active');
      document.getElementById('btnPickMode')?.classList.add('active');
      document.getElementById('pickModeBanner')?.classList.remove('hidden');
      const latVal = parseFloat(document.getElementById('editAssetLat')?.value || '');
      const lngVal = parseFloat(document.getElementById('editAssetLng')?.value || '');
      OMS.router.navigate('maps-network').then(() => {
        if (state.map && Number.isFinite(latVal) && Number.isFinite(lngVal)) {
          state.map.setView([latVal, lngVal], Math.max(state.map.getZoom() || 17, 17));
        }
        toast('Klik lokasi baru aset di peta.');
      });
    });

    document.getElementById('editAssetForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const id = document.getElementById('editAssetId')?.value;
      const cat = document.getElementById('editAssetCategory')?.value;
      const found = findAssetById(id);
      if (!found) return;

      const actualCat = cat || found.category;
      const item = found.item;
      const isCable = actualCat === 'cable';
      const newLat = isCable ? null : parseFloat(document.getElementById('editAssetLat')?.value || '');
      const newLng = isCable ? null : parseFloat(document.getElementById('editAssetLng')?.value || '');

      if (!isCable && (!Number.isFinite(newLat) || !Number.isFinite(newLng) || newLat < -90 || newLat > 90 || newLng < -180 || newLng > 180)) {
        return toast('Koordinat Latitude/Longitude tidak valid!', 'error');
      }

      const oldLat = Number(item.lat);
      const oldLng = Number(item.lng);
      const prevCodeBeforeEdit = String(item.code || '').trim().toUpperCase();
      const newCode = document.getElementById('editAssetCode')?.value.trim().toUpperCase() || item.code;
      const newName = document.getElementById('editAssetName')?.value.trim() || item.name;
      const newStatus = document.getElementById('editAssetStatus')?.value || 'active';
      const newArea = document.getElementById('editAssetArea')?.value.trim() || '';
      const newDesc = document.getElementById('editAssetDescription')?.value.trim() || '';
      const newAddress = document.getElementById('editAssetAddress')?.value.trim() || '';
      const newNotes = document.getElementById('editAssetNotes')?.value.trim() || '';
      const extraVal = document.getElementById('editExtraValue')?.value.trim() || '';
      const secondExtraVal = document.getElementById('editSecondExtraValue')?.value.trim() || '';

      item.code = newCode;
      item.name = newName;
      item.status = newStatus;
      item.area = newArea;
      item.description = newDesc;
      item.address = newAddress;
      item.notes = newNotes;

      if (!isCable) {
        if (Number.isFinite(oldLat) && Number.isFinite(oldLng) && (oldLat !== newLat || oldLng !== newLng)) {
          syncLinkedCablesForAsset(item.code, newLat, newLng, oldLat, oldLng, actualCat, item.id);
        }
        item.lat = newLat;
        item.lng = newLng;
      }

      if (isCustomerCategory(actualCat)) {
        if (extraVal) item.package = extraVal;
        item.odpCode = document.getElementById('editCustomerOdpName')?.value.trim().toUpperCase() || '';
        item.odpPort = document.getElementById('editCustomerOdpPort')?.value || '';
        item.phone = document.getElementById('editCustomerPhone')?.value.trim() || '';
        item.oltCode = document.getElementById('editCustomerOltCode')?.value.trim() || '';
        item.ponPort = document.getElementById('editCustomerPonPort')?.value.trim() || '';
        item.onuMac = document.getElementById('editCustomerOnuMac')?.value.trim() || '';
        let rxRaw = parseFloat(document.getElementById('editCustomerRxPower')?.value || '');
        if (Number.isNaN(rxRaw)) {
          const autoMatch = findOltOnuMatch({ mac: item.onuMac, name: newName, oltCode: item.oltCode });
          if (autoMatch?.onu?.rxPowerDbm !== undefined) {
            rxRaw = parseFloat(autoMatch.onu.rxPowerDbm);
            if (!item.ponPort && autoMatch.onu.ponPort) item.ponPort = autoMatch.onu.ponPort;
            if (!item.oltCode && autoMatch.olt?.name) item.oltCode = autoMatch.olt.name;
            if (!item.onuMac && autoMatch.onu.mac) item.onuMac = autoMatch.onu.mac;
          }
        }
        if (!Number.isNaN(rxRaw)) item.rxPowerDbm = rxRaw;
      } else if (actualCat === 'odp') {
        const capParsed = parseInt(extraVal, 10);
        if (Number.isFinite(capParsed) && capParsed > 0) item.capacity = capParsed;
        const chosenOdc = document.getElementById('editOdpOdcSelect')?.value.trim() || secondExtraVal;
        item.odcCode = chosenOdc;
        item.parentOdc = chosenOdc;
        item.oltName = document.getElementById('editOdpOltName')?.value.trim() || '';
        item.oltBrand = document.getElementById('editOdpOltBrand')?.value.trim() || '';
        item.ponPort = document.getElementById('editOdpPonPort')?.value.trim() || '';
        if (prevCodeBeforeEdit && newCode && prevCodeBeforeEdit !== newCode) {
          [...(state.data.customers || []), ...(state.data.corporates || [])].forEach((c) => {
            if (String(c.odpCode || '').trim().toUpperCase() === prevCodeBeforeEdit) c.odpCode = newCode;
          });
        }
      } else if (actualCat === 'odc') {
        const capParsed = parseInt(extraVal, 10);
        if (Number.isFinite(capParsed) && capParsed > 0) item.capacity = capParsed;
        item.popCode = secondExtraVal;
        item.parentOlt = secondExtraVal;
      } else if (actualCat === 'pop') {
        if (extraVal) item.uplinkCapacity = extraVal;
        const oltCnt = parseInt(secondExtraVal, 10);
        if (Number.isFinite(oltCnt) && oltCnt >= 0) item.oltCount = oltCnt;
      } else if (actualCat === 'pole') {
        if (extraVal) item.closureType = extraVal;
        const spliceCnt = parseInt(secondExtraVal, 10);
        if (Number.isFinite(spliceCnt) && spliceCnt >= 0) item.spliceCount = spliceCnt;
      } else if (actualCat === 'cable') {
        const cKind = normalizeCableKind(document.getElementById('editCableType')?.value || 'distribution');
        const cores = parseInt(document.getElementById('editCableCores')?.value || '12', 10);
        item.type = cKind;
        item.cableType = cKind === 'backbone' ? 'feeder' : cKind === 'dropcore' ? 'drop' : 'distribution';
        item.coreCount = cores;
        item.cores = cores;
        item.color = document.getElementById('editCableColor')?.value || CABLE_STYLE_MAP[cKind]?.color || '#f97316';
      }

      recomputeOdpUsage();
      state.data.auditLogs.unshift({
        ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
        actor: OMS.auth.getUser()?.username || 'operator',
        action: `${actualCat}.update`,
        obj: item.code || item.name,
        summary: `Edit data ${item.name} [${item.status}]`,
      });

      closeEditAssetModal();
      scheduleSync(true);
      renderAll();
      openDetailPanel(actualCat, item);
      toast(`Data ${item.code || item.name} berhasil diperbarui!`);
    });

    // Cable Modal
    document.getElementById('closeCableModalBtn')?.addEventListener('click', () => document.getElementById('cableModal')?.classList.add('hidden'));
    document.getElementById('cancelCableModalBtn')?.addEventListener('click', () => document.getElementById('cableModal')?.classList.add('hidden'));
    document.getElementById('cableType')?.addEventListener('change', (e) => {
      const kind = normalizeCableKind(e.target.value);
      const col = CABLE_STYLE_MAP[kind]?.color || '#f97316';
      const colEl = document.getElementById('cableColor');
      if (colEl) colEl.value = col;
    });
    document.getElementById('cableForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const pts = state.pendingCablePoints || [];
      if (pts.length < 2) return;
      const draft = state.pendingCableDraft || {};
      const cKind = normalizeCableKind(document.getElementById('cableType').value);
      const cores = parseInt(document.getElementById('cableCores').value || '12', 10);
      const newCable = {
        id: genId('kbl'),
        code: draft.code || `CBL-${Date.now().toString().slice(-4)}`,
        name: document.getElementById('cableName').value.trim(),
        area: draft.area || (state.selectedAreaFilter !== 'ALL' ? state.selectedAreaFilter : ''),
        description: draft.description || '',
        fromAssetId: draft.fromAssetId || undefined,
        toAssetId: draft.toAssetId || undefined,
        fromCode: draft.fromCode || undefined,
        toCode: draft.toCode || undefined,
        status: 'active',
        type: cKind,
        cableType: cKind === 'backbone' ? 'feeder' : cKind === 'dropcore' ? 'drop' : 'distribution',
        coreCount: cores,
        cores,
        color: document.getElementById('cableColor').value,
        notes: document.getElementById('cableNotes').value.trim(),
        points: pts,
        coords: pts,
        estLengthM: calcPolylineMeters(pts),
      };
      state.data.cables.push(newCable);
      state.pendingCablePoints = null;
      state.pendingCableDraft = null;
      document.getElementById('cableModal')?.classList.add('hidden');
      scheduleSync(true);
      renderAll();
      openDetailPanel('cable', newCable);
      toast(`Jalur kabel fiber (${newCable.estLengthM}m) tersimpan!`);
    });

    // Area Modal & Scope Wilayah View
    document.getElementById('btnManageAreasFromMap')?.addEventListener('click', () => openAreaModal(''));
    document.getElementById('btnAddAreaFromView')?.addEventListener('click', () => openAreaModal(''));
    document.getElementById('btnCancelEditAreaForm')?.addEventListener('click', () => openAreaModal(''));
    document.getElementById('closeAreaModalBtn')?.addEventListener('click', () => document.getElementById('areaModal')?.classList.add('hidden'));
    document.getElementById('btnDrawPolygonForArea')?.addEventListener('click', () => {
      document.getElementById('areaModal')?.classList.add('hidden');
      OMS.router.navigate('maps-network').then(() => {
        setTimeout(() => document.getElementById('btnDrawArea')?.click(), 180);
      });
    });
    document.getElementById('areaForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!OMS.auth.hasPermission('maps.area.manage')) {
        return toast('Akses ditolak: Anda tidak memiliki izin mengelola scope wilayah.', 'error');
      }
      const editId = document.getElementById('areaEditId')?.value.trim();
      const name = document.getElementById('areaName')?.value.trim();
      const rawCode = document.getElementById('areaCode')?.value.trim().toUpperCase();
      const color = document.getElementById('areaColor')?.value || '#2563eb';
      const description = document.getElementById('areaDescription')?.value.trim() || '';
      if (!name) return;
      const code = rawCode || name.slice(0, 6).toUpperCase();

      if (editId) {
        const existing = state.data.areas.find((a) => String(a.id) === String(editId));
        if (!existing) return;
        const oldName = existing.name;
        existing.code = code;
        existing.name = name;
        existing.color = color;
        existing.description = description;
        if (oldName && oldName !== name) {
          ['pops', 'odcs', 'odps', 'customers', 'jointboxes', 'poles', 'spareCables', 'cables'].forEach((k) => {
            (state.data[k] || []).forEach((item) => {
              if (item.area === oldName) item.area = name;
            });
          });
          if (state.selectedAreaFilter === oldName) state.selectedAreaFilter = name;
        }
        toast(`Scope wilayah "${name}" berhasil diperbarui!`);
      } else {
        state.data.areas.push({
          id: genId('area'),
          code,
          name,
          color,
          description,
          polygon: state.pendingAreaPolygon || [],
        });
        state.pendingAreaPolygon = null;
        toast(`Scope wilayah "${name}" berhasil ditambahkan!`);
      }

      scheduleSync(true);
      openAreaModal('');
      if (OMS.router.getCurrentView() === 'maps-areas') {
        document.getElementById('areaModal')?.classList.add('hidden');
      }
      renderAll();
    });

    // Asset Table tabs & filters
    document.querySelectorAll('#assetTableTabs [data-asset-tab]').forEach((b) => {
      b.addEventListener('click', () => {
        state.activeAssetTab = b.getAttribute('data-asset-tab');
        document.querySelectorAll('#assetTableTabs .oms-tab-btn').forEach((x) => x.classList.toggle('active', x === b));
        renderAssetTable();
      });
    });
    document.getElementById('assetTableSearch')?.addEventListener('input', renderAssetTable);
    document.getElementById('btnAssetAreaFilterDropdown')?.addEventListener('click', (e) => {
      e.stopPropagation();
      document.getElementById('assetAreaFilterDropdown')?.classList.toggle('hidden');
    });
    document.getElementById('assetAreaFilterDropdown')?.addEventListener('click', (e) => e.stopPropagation());
    document.addEventListener('click', (e) => {
      const wrap = document.getElementById('assetTableAreaFilterWrap');
      const dd = document.getElementById('assetAreaFilterDropdown');
      if (dd && wrap && !wrap.contains(e.target)) dd.classList.add('hidden');
    });
    document.getElementById('assetAreaAllCb')?.addEventListener('change', (e) => {
      setSelectedAreaFilters(e.target.checked ? 'ALL' : []);
      renderAll();
      fitBoundsToVisible();
    });
    document.getElementById('cableSubtypeFilter')?.addEventListener('change', renderAssetTable);
    document.getElementById('btnBulkDeleteAssets')?.addEventListener('click', () => {
      if (!OMS.auth.hasPermission('maps.delete')) return toast('Akses ditolak: Izin maps.delete diperlukan.', 'error');
      const ids = new Set(Array.from(document.querySelectorAll('.asset-bulk-cb:checked')).map((c) => c.value));
      if (!ids.size || !confirm(`Hapus ${ids.size} aset terpilih?`)) return;
      const key = CATEGORY_PLURAL[state.activeAssetTab];
      state.data[key] = (state.data[key] || []).filter((x) => !ids.has(String(x.id)));
      scheduleSync(true);
      renderAll();
    });
    document.getElementById('btnExportExcel')?.addEventListener('click', exportAssetsToExcel);
    document.getElementById('btnExportKmz')?.addEventListener('click', exportAssetsToKmz);

    // Import Modal & Custom Marker Icons
    document.getElementById('btnCustomMarkerIcons')?.addEventListener('click', openCustomIconsModal);
    document.getElementById('closeMarkerIconsBtn')?.addEventListener('click', () => document.getElementById('markerIconsModal')?.classList.add('hidden'));
    const openImp = () => {
      if (!OMS.auth.hasPermission('maps.import')) {
        return toast('Akses ditolak: Anda tidak memiliki izin import data peta.', 'error');
      }
      const areaOptsHtml = '<option value="">Auto / None</option>' + getAccessibleAreasList().map((a) => `<option value="${esc(a.name)}">${esc(a.name)}</option>`).join('');
      const sel = document.getElementById('importAreaId');
      if (sel) sel.innerHTML = areaOptsHtml;
      const kmzAreaSel = document.getElementById('importKmzAreaId');
      if (kmzAreaSel) kmzAreaSel.innerHTML = areaOptsHtml;
      state.parsedImportRows = [];
      state.lastImportInvalidRows = [];
      state.parsedKmzItems = [];
      const fInp = document.getElementById('importExcelFile');
      if (fInp) fInp.value = '';
      const kmzInp = document.getElementById('importKmzFile');
      if (kmzInp) kmzInp.value = '';
      const kmzSt = document.getElementById('importKmzStatus');
      if (kmzSt) kmzSt.textContent = '';
      document.getElementById('importKmzPreviewSection')?.classList.add('hidden');
      const btnConfirmKmz = document.getElementById('btnConfirmImportKmz');
      if (btnConfirmKmz) {
        btnConfirmKmz.disabled = true;
        btnConfirmKmz.textContent = 'Plot / Import Terpilih ke Peta';
      }
      const fLbl = document.getElementById('importFileNameLabel');
      if (fLbl) fLbl.innerHTML = '&#128196; Pilih file Excel (.xlsx / .xls / .csv)';
      const stEl = document.getElementById('importExcelStatus');
      if (stEl) stEl.textContent = '';
      resetImportProgress('importExcel');
      resetImportProgress('importKmz');
      resetImportProgress('importJson');
      document.getElementById('importPreviewSection')?.classList.add('hidden');
      document.getElementById('btnDownloadInvalidRows')?.classList.add('hidden');
      const btnConfirm = document.getElementById('btnConfirmImportExcel');
      if (btnConfirm) {
        btnConfirm.disabled = true;
        btnConfirm.textContent = 'Import Data Valid';
      }
      document.getElementById('importModal')?.classList.remove('hidden');
    };
    document.getElementById('btnImportMapsData')?.addEventListener('click', openImp);
    document.getElementById('btnOpenImportModalFromTable')?.addEventListener('click', openImp);
    document.getElementById('closeImportModalBtn')?.addEventListener('click', () => document.getElementById('importModal')?.classList.add('hidden'));

    const switchImpTab = (t) => {
      ['Excel', 'Kmz', 'Backup'].forEach((k) => {
        document.getElementById(`impTab${k}`)?.classList.toggle('active', k === t);
        document.getElementById(`impPanel${k}`)?.classList.toggle('hidden', k !== t);
      });
    };
    document.getElementById('impTabExcel')?.addEventListener('click', () => switchImpTab('Excel'));
    document.getElementById('impTabKmz')?.addEventListener('click', () => switchImpTab('Kmz'));
    document.getElementById('impTabBackup')?.addEventListener('click', () => switchImpTab('Backup'));
    document.getElementById('btnDownloadImportTemplate')?.addEventListener('click', downloadImportTemplate);
    document.getElementById('importExcelFile')?.addEventListener('change', () => {
      if (document.getElementById('importExcelFile')?.files?.[0]) runExcelImport();
    });
    document.getElementById('importTargetType')?.addEventListener('change', () => {
      if (document.getElementById('importExcelFile')?.files?.[0]) runExcelImport();
    });
    document.getElementById('btnRunImportExcel')?.addEventListener('click', runExcelImport);
    document.getElementById('btnConfirmImportExcel')?.addEventListener('click', confirmExcelImport);
    document.getElementById('btnDownloadInvalidRows')?.addEventListener('click', downloadInvalidImportExcel);
    document.getElementById('btnRunImportKmz')?.addEventListener('click', runKmzImport);
    document.getElementById('btnConfirmImportKmz')?.addEventListener('click', confirmKmzImport);
    document.getElementById('importKmzFile')?.addEventListener('change', () => {
      if (document.getElementById('importKmzFile')?.files?.[0]) runKmzImport();
    });
    const refreshKmzTargets = (geomType) => {
      (state.parsedKmzItems || []).forEach((it) => {
        if (it.geomType === geomType) {
          it.target = resolveKmzItemTarget(it);
          it.checked = it.target !== 'skip';
        }
      });
      renderKmzPreviewTable();
    };
    document.getElementById('importKmzPointTarget')?.addEventListener('change', () => refreshKmzTargets('point'));
    document.getElementById('importKmzLineTarget')?.addEventListener('change', () => refreshKmzTargets('line'));
    document.getElementById('importKmzSelectAll')?.addEventListener('change', (e) => {
      const checked = Boolean(e.target.checked);
      (state.parsedKmzItems || []).forEach((it) => { it.checked = checked; });
      renderKmzPreviewTable();
    });
    document.getElementById('importKmzPreviewBody')?.addEventListener('change', (e) => {
      const idx = parseInt(e.target.getAttribute('data-kmz-idx') || '-1', 10);
      const item = state.parsedKmzItems?.[idx];
      if (!item) return;
      if (e.target.classList.contains('kmz-row-cb')) {
        item.checked = Boolean(e.target.checked);
      } else if (e.target.classList.contains('kmz-row-target')) {
        item.target = e.target.value;
        item.checked = item.target !== 'skip';
      }
      renderKmzPreviewTable();
    });
    document.getElementById('btnRunImportJson')?.addEventListener('click', async () => {
      const f = document.getElementById('importMapsJsonFile')?.files?.[0];
      if (!f) return toast('Pilih file JSON terlebih dahulu.', 'error');
      const statusEl = document.getElementById('importJsonStatus');
      try {
        setImportProgress('importJson', 15, `Membaca file "${f.name}"...`);
        const mode = document.getElementById('importMapsJsonMode')?.value || 'merge';
        const backup = JSON.parse(await f.text());
        setImportProgress('importJson', 55, 'Mengunggah & menyimpan ke database server...');
        await api('/api/maps/import-backup', { method: 'POST', body: JSON.stringify({ mode, backup }) });
        setImportProgress('importJson', 85, 'Memuat ulang data peta...');
        if (statusEl) statusEl.textContent = 'Backup berhasil diimport ke server!';
        await reloadFromServer(true);
        setImportProgress('importJson', 100, 'Import backup JSON selesai!', 'success');
        toast('Import backup JSON peta selesai!');
      } catch (err) {
        setImportProgress('importJson', 100, err.message || 'Gagal mengimport backup JSON', 'error');
        if (statusEl) statusEl.textContent = `Gagal: ${err.message}`;
        toast(err.message || 'Gagal import JSON.', 'error');
      }
    });

    // OLT controls & modal
    const populateOltBrandSelect = async (selectedVal = 'HSGQ') => {
      if (global.OltManagementModule?.ensureLoaded) {
        try { await global.OltManagementModule.ensureLoaded(); } catch (_) {}
      }
      const sel = document.getElementById('oltBrand');
      if (!sel) return;
      const baseBrands = ['HSGQ', 'Hioso', 'ZTE', 'Huawei', 'C-Data', 'VSOL', 'Lainnya'];
      const mgmtBrands = (global.OltManagementModule?.getBrands ? global.OltManagementModule.getBrands() : [])
        .filter((b) => b && b.status !== 'inactive')
        .map((b) => String(b.name || '').trim())
        .filter(Boolean);
      const seen = new Set();
      const merged = [];
      [...mgmtBrands, ...baseBrands].forEach((name) => {
        const key = name.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (!key || seen.has(key)) return;
        seen.add(key);
        merged.push(name);
      });
      if (selectedVal && !merged.some((n) => n.toLowerCase() === String(selectedVal).trim().toLowerCase())) {
        merged.unshift(String(selectedVal).trim());
      }
      sel.innerHTML = merged.map((name) => `<option value="${esc(name)}">${esc(name)}</option>`).join('');
      const match = merged.find((n) => n.toLowerCase() === String(selectedVal || '').trim().toLowerCase());
      sel.value = match || merged[0] || 'HSGQ';
    };

    const applyBrandCliToModal = (brandVal, onlyIfEmpty = false) => {
      const cliInput = document.getElementById('oltCustomPonCli');
      const hintEl = document.getElementById('oltAutoCliHint');
      if (!cliInput) return;
      const resolvedCli = global.OltManagementModule?.getBrandSyncCli
        ? global.OltManagementModule.getBrandSyncCli(brandVal)
        : '';
      if (!onlyIfEmpty || !cliInput.value.trim()) {
        cliInput.value = resolvedCli || '';
      }
      if (hintEl) {
        hintEl.textContent = resolvedCli
          ? `Otomatis tertanam dari CLI Library merek ${brandVal}.`
          : `Belum ada CLI Library khusus untuk merek ${brandVal}; bisa diisi manual atau di menu Merek OLT.`;
      }
    };

    const toggleOltProtocolFields = () => {
      const proto = document.getElementById('oltProtocol')?.value || '';
      const hasSnmp = /snmp/i.test(proto);
      const hasCliCombo = /snmp.*(?:ssh|telnet)|(?:ssh|telnet).*snmp/i.test(proto);
      const commGrp = document.getElementById('oltSnmpCommunityGroup');
      if (commGrp) commGrp.classList.toggle('hidden', !hasSnmp);
      const sshHostGrp = document.getElementById('oltSshHostGroup');
      if (sshHostGrp) sshHostGrp.classList.toggle('hidden', !hasCliCombo);
      const sshPortGrp = document.getElementById('oltSshPortGroup');
      if (sshPortGrp) sshPortGrp.classList.toggle('hidden', !hasCliCombo);
    };
    const applyOltPreset = (brandVal) => {
      const pr = OLT_VENDOR_PRESETS[brandVal];
      if (pr) {
        document.getElementById('oltPort').value = pr.port;
        document.getElementById('oltPonCount').value = pr.ponCount;
        document.getElementById('oltProtocol').value = pr.protocol;
        const modelEl = document.getElementById('oltModel');
        if (modelEl && !modelEl.value.trim()) modelEl.value = pr.model || '';
      }
      const fmtEl = document.getElementById('oltPonFormat');
      if (fmtEl) fmtEl.value = getDefaultPonFormatForBrand(brandVal);
      toggleOltProtocolFields();
      applyBrandCliToModal(brandVal, false);
    };
    const toggleOltSecretFields = () => {
      const canSee = Boolean(OMS.auth.canViewDeviceSecrets && OMS.auth.canViewDeviceSecrets());
      ['oltIp', 'oltPort', 'oltSshHost', 'oltSshPort', 'oltSnmpCommunity', 'oltUsername', 'oltPassword'].forEach((fid) => {
        const el = document.getElementById(fid);
        if (!el) return;
        const grp = el.closest('.form-group');
        if (grp) grp.classList.toggle('hidden', !canSee);
        if (fid === 'oltIp') el.required = canSee;
      });
      if (canSee) toggleOltProtocolFields();
      const testBtn = document.getElementById('btnTestOltConn');
      if (testBtn) testBtn.classList.toggle('hidden', !canSee);
    };
    document.getElementById('oltProtocol')?.addEventListener('change', (e) => {
      const val = e.target.value;
      const portEl = document.getElementById('oltPort');
      const sshPortEl = document.getElementById('oltSshPort');
      if (portEl && !document.getElementById('oltEditId').value) {
        portEl.value = /snmp/i.test(val) ? 161 : val === 'SSH' ? 22 : val === 'Telnet' ? 23 : val === 'HTTPS' ? 443 : 80;
      }
      if (sshPortEl && !document.getElementById('oltEditId').value && /(?:ssh|telnet)/i.test(val)) {
        sshPortEl.value = /telnet/i.test(val) && !/ssh/i.test(val) ? 23 : 22;
      }
      toggleOltProtocolFields();
    });
    document.getElementById('btnAddOlt')?.addEventListener('click', async () => {
      document.getElementById('oltEditId').value = '';
      document.getElementById('oltForm')?.reset();
      await populateOltBrandSelect('HSGQ');
      const modelEl = document.getElementById('oltModel');
      if (modelEl) modelEl.value = '';
      applyOltPreset(document.getElementById('oltBrand')?.value || 'HSGQ');
      const prevEl = document.getElementById('oltConnPreview');
      if (prevEl) prevEl.textContent = 'Siap uji koneksi OLT (HTTP / Telnet CLI)';
      document.getElementById('oltPopId').innerHTML = '<option value="">-- Pilih POP (Opsional) --</option>' +
        state.data.pops.map((p) => `<option value="${esc(p.id)}">${esc(p.code)} — ${esc(p.name)}</option>`).join('');
      toggleOltSecretFields();
      document.getElementById('oltModal')?.classList.remove('hidden');
    });
    document.getElementById('closeOltModalBtn')?.addEventListener('click', () => document.getElementById('oltModal')?.classList.add('hidden'));
    document.getElementById('cancelOltModalBtn')?.addEventListener('click', () => document.getElementById('oltModal')?.classList.add('hidden'));
    document.getElementById('oltBrand')?.addEventListener('change', (e) => {
      const brandVal = e.target.value;
      if (!document.getElementById('oltEditId').value) {
        const modelEl = document.getElementById('oltModel');
        if (modelEl) modelEl.value = OLT_VENDOR_PRESETS[brandVal]?.model || '';
        applyOltPreset(brandVal);
      } else {
        applyBrandCliToModal(brandVal, false);
      }
    });
    document.getElementById('btnTestOltConn')?.addEventListener('click', async () => {
      const ip = document.getElementById('oltIp')?.value.trim();
      const port = parseInt(document.getElementById('oltPort')?.value || '161', 10);
      const brand = document.getElementById('oltBrand')?.value || 'HSGQ';
      const protocol = document.getElementById('oltProtocol')?.value || 'SNMP';
      const snmpCommunity = document.getElementById('oltSnmpCommunity')?.value.trim() || 'public';
      const username = document.getElementById('oltUsername')?.value.trim() || '';
      const password = document.getElementById('oltPassword')?.value || '';
      const ponCount = parseInt(document.getElementById('oltPonCount')?.value || '8', 10);
      const prevEl = document.getElementById('oltConnPreview');
      if (!ip) return toast('Masukkan IP Address / Host OLT terlebih dahulu!', 'error');
      if (prevEl) prevEl.textContent = `⏳ Mengecek ${brand} (${ip}:${port} ${protocol})...`;
      try {
        const sshHost = document.getElementById('oltSshHost')?.value.trim() || '';
        const sshPort = parseInt(document.getElementById('oltSshPort')?.value || '22', 10) || 22;
        const customPonCli = /snmp|http/i.test(protocol) ? '' : (document.getElementById('oltCustomPonCli')?.value.trim() || '');
        const res = await api('/api/olt/sync', {
          method: 'POST',
          body: JSON.stringify({ ip, port, sshHost, sshPort, brand, protocol, snmpCommunity, community: snmpCommunity, username, password, ponCount, customPonCli }),
        });
        if (!res.online) {
          if (prevEl) prevEl.textContent = `🔴 OFFLINE (${res.reason || 'Unreachable'})`;
        } else if (res.authenticated === false) {
          if (prevEl) prevEl.textContent = `🔐 AUTH GAGAL (${res.reason || 'User/Password salah'})`;
        } else {
          const onuCnt = Array.isArray(res.onus) ? res.onus.length : 0;
          if (prevEl) {
            prevEl.textContent = onuCnt > 0
              ? `🟢 AKTIF (${res.latencyMs || 0}ms • ${onuCnt} ONU)`
              : `🟡 TERHUBUNG (${res.latencyMs || 0}ms • 0 ONU — ${res.reason || 'cek OID/MIB'})`;
          }
        }
      } catch (err) {
        if (prevEl) prevEl.textContent = `🔴 ERROR (${err.message})`;
      }
    });
    document.getElementById('oltForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const editId = document.getElementById('oltEditId').value;
      const popId = document.getElementById('oltPopId').value;
      const pop = state.data.pops.find((p) => String(p.id) === String(popId));
      const oltObj = {
        id: editId || genId('olt'),
        name: document.getElementById('oltName').value.trim(),
        popId,
        area: pop?.area || '',
        brand: document.getElementById('oltBrand').value,
        model: document.getElementById('oltModel')?.value.trim() || '',
        protocol: document.getElementById('oltProtocol').value,
        ip: document.getElementById('oltIp').value.trim(),
        port: parseInt(document.getElementById('oltPort').value || '161', 10),
        sshHost: document.getElementById('oltSshHost')?.value.trim() || '',
        sshPort: parseInt(document.getElementById('oltSshPort')?.value || '22', 10) || 22,
        snmpCommunity: document.getElementById('oltSnmpCommunity')?.value.trim() || 'public',
        username: document.getElementById('oltUsername').value.trim(),
        password: document.getElementById('oltPassword').value,
        ponCount: parseInt(document.getElementById('oltPonCount').value || '8', 10),
        ponFormat: document.getElementById('oltPonFormat')?.value.trim() || '',
        customPonCli: document.getElementById('oltCustomPonCli')?.value.trim() || '',
        notes: document.getElementById('oltNotes')?.value.trim() || '',
        status: 'checking',
        lastError: '',
      };
      if (editId) {
        const idx = state.data.olts.findIndex((o) => o.id === editId);
        if (idx >= 0) state.data.olts[idx] = { ...state.data.olts[idx], ...oltObj };
      } else {
        state.data.olts.push(oltObj);
      }
      scheduleSync(true);
      document.getElementById('oltModal')?.classList.add('hidden');
      renderOltView();
      await BNMModule.syncOlt(oltObj.id);
    });
    document.getElementById('btnSyncAllOlts')?.addEventListener('click', async () => {
      for (const o of state.data.olts) await BNMModule.syncOlt(o.id);
    });
    document.getElementById('btnSyncSelectedOlt')?.addEventListener('click', async () => {
      const oltId = document.getElementById('oltSelect')?.value || '';
      if (!oltId || oltId === 'ALL') return toast('Pilih OLT terlebih dahulu.', 'error');
      await BNMModule.syncOlt(oltId);
    });
    document.getElementById('btnSyncSelectedPon')?.addEventListener('click', async () => {
      const oltId = document.getElementById('oltSelect')?.value || '';
      const ponVal = document.getElementById('oltFilterPon')?.value || '';
      if (!oltId || oltId === 'ALL' || !ponVal || ponVal === 'ALL') {
        return toast('Pilih OLT dan Port PON spesifik terlebih dahulu.', 'error');
      }
      await BNMModule.syncOltPon(oltId, ponVal);
    });
    document.getElementById('btnEditPonDesc')?.addEventListener('click', () => {
      if (!OMS.auth.hasPermission('olt.manage')) return toast('Akses ditolak: Izin olt.manage diperlukan.', 'error');
      const oltId = document.getElementById('oltSelect')?.value || '';
      const ponVal = document.getElementById('oltFilterPon')?.value || '';
      if (!oltId || oltId === 'ALL' || !ponVal || ponVal === 'ALL') {
        return toast('Pilih OLT dan Port PON spesifik terlebih dahulu.', 'error');
      }
      const olt = state.data.olts.find((o) => o.id === oltId);
      if (!olt) return;
      const curDesc = getOltPonDescription(olt, ponVal);
      const next = window.prompt(`Deskripsi untuk ${olt.name} — PON ${ponVal}\n(Kosongkan untuk menghapus deskripsi):`, curDesc);
      if (next === null) return;
      const cleaned = String(next).trim();
      if (!olt.ponDescriptions || typeof olt.ponDescriptions !== 'object') olt.ponDescriptions = {};
      if (cleaned) {
        olt.ponDescriptions[ponVal] = cleaned;
      } else {
        delete olt.ponDescriptions[ponVal];
      }
      scheduleSync(true);
      renderOltView();
      toast(cleaned ? `Deskripsi PON ${ponVal} (${olt.name}) disimpan.` : `Deskripsi PON ${ponVal} (${olt.name}) dihapus.`, 'success');
    });
    document.getElementById('btnCopyPonRedaman')?.addEventListener('click', copyAllPonRedamanImage);
    document.getElementById('oltSelectSearch')?.addEventListener('input', renderOltView);
    ['oltSelect', 'oltFilterPon', 'oltFilterStatus', 'oltFilterRedaman'].forEach((id) => {
      document.getElementById(id)?.addEventListener('change', renderOltView);
    });
    document.getElementById('oltOnuSearch')?.addEventListener('input', renderOltView);
    document.getElementById('btnToggleOltList')?.addEventListener('click', () => {
      const bodyEl = document.getElementById('oltListBody');
      const btnEl = document.getElementById('btnToggleOltList');
      if (!bodyEl) return;
      const willShow = bodyEl.classList.contains('hidden');
      bodyEl.classList.toggle('hidden');
      if (btnEl) btnEl.textContent = willShow ? '🙈 Sembunyikan' : '👁️ Tampilkan';
    });
    document.getElementById('oltCardSearch')?.addEventListener('input', () => {
      const bodyEl = document.getElementById('oltListBody');
      const btnEl = document.getElementById('btnToggleOltList');
      if (bodyEl) bodyEl.classList.remove('hidden');
      if (btnEl) btnEl.textContent = '🙈 Sembunyikan';
      renderOltView();
    });

    document.getElementById('closeEditOnuModalBtn')?.addEventListener('click', () => document.getElementById('editOnuModal')?.classList.add('hidden'));
    document.getElementById('cancelEditOnuBtn')?.addEventListener('click', () => document.getElementById('editOnuModal')?.classList.add('hidden'));
    document.getElementById('editOnuForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const oltId = document.getElementById('editOnuOltId').value;
      const onuId = document.getElementById('editOnuId').value;
      const mac = document.getElementById('editOnuMac').value;
      const newName = document.getElementById('editOnuNewName').value.trim();
      const olt = state.data.olts.find((o) => o.id === oltId);
      if (!olt || !newName) return;
      const onu = (olt.onus || []).find((u) => u.mac === mac || u.onuId === onuId);
      if (onu) onu.name = newName;
      if (document.getElementById('editOnuPushToOlt')?.checked) {
        const res = await api('/api/olt/rename-onu', {
          method: 'POST',
          body: JSON.stringify({ ...olt, onuId, mac, newName }),
        });
        toast(res.reason || 'Nama ONU diperbarui.');
      }
      document.getElementById('editOnuModal')?.classList.add('hidden');
      scheduleSync(true);
      renderOltView();
    });
  }

  async function reloadFromServer(fitAfter = false) {
    if (state.loadingPromise) return state.loadingPromise;
    state.loadingPromise = (async () => {
      try {
        const res = await api('/api/state');
        if (res && (res.state || res.data)) {
          normalizeIncomingState(res.state || res.data);
        }
        state.loaded = true;
        if (fitAfter) state.pendingFitAfterImport = true;
        loadLayerPrefs();
        initLeafletMap();
        renderAll();
        if (fitAfter && OMS.router.getCurrentView() === 'maps-network') {
          state.pendingFitAfterImport = false;
          fitBoundsToVisible();
        }
      } catch (err) {
        toast(`Gagal memuat data ISP Maps: ${err.message}`, 'error');
      } finally {
        state.loadingPromise = null;
      }
    })();
    return state.loadingPromise;
  }

  function resolveBrandCliTemplate(olt) {
    if (!olt) return '';
    let tpl = String(olt.customPonCli || '').trim();
    if (!tpl && global.OltManagementModule?.getBrandSyncCli) {
      tpl = String(global.OltManagementModule.getBrandSyncCli(olt.brand_id || olt.brand || '') || '').trim();
    }
    if (!tpl) {
      const allCmds = global.OltManagementModule?.getCommands ? global.OltManagementModule.getCommands() : [];
      const brandUp = String(olt.brand || '').trim().toUpperCase();
      const rxCmd = allCmds.find((c) =>
        c.status === 'active' &&
        brandUp &&
        (String(c.brand_name || '').toUpperCase().includes(brandUp) || brandUp.includes(String(c.brand_name || '').toUpperCase())) &&
        /onu-rx|optical-diag|optical-info|optical-power|power|redaman/i.test(`${c.command_name} ${c.cli_command}`)
      );
      if (rxCmd?.cli_command) {
        tpl = String(rxCmd.cli_command).trim();
      } else if (/zte/i.test(brandUp)) {
        tpl = 'show pon power onu-rx gpon-olt_{FRAME}/{SLOT}/{PON}';
      } else if (/c-?data|fd1\d{3}/i.test(brandUp)) {
        tpl = 'show ont info {FRAME}/{SLOT} {PON} all';
      }
    }
    if (/c-?data|fd1\d{3}/i.test(String(olt.brand || '')) && /^show\s+optical-diag/i.test(tpl)) {
      tpl = 'show ont info {FRAME}/{SLOT} {PON} all';
    }
    return tpl;
  }

  function resolveAutoPonCliForOlt(olt, ponPartsOrNum) {
    const tpl = resolveBrandCliTemplate(olt).replace(/\b(optical-diag)(\{|\d)/gi, '$1 $2');
    if (!tpl) return '';
    const isCdata = /c-?data|fd1\d{3}/i.test(String(olt?.brand || ''));
    let parts = typeof ponPartsOrNum === 'object' && ponPartsOrNum !== null
      ? { ...ponPartsOrNum }
      : { frame: isCdata ? '0' : '1', slot: isCdata ? '0' : '2', pon: ponPartsOrNum };
    if (isCdata && !/^\d+\/\d+\/\d+$/.test(String(parts.label || '').trim())) {
      parts.frame = '0';
      parts.slot = '0';
    }
    return tpl
      .replace(/\{F\/S\s*P\}/gi, `${parts.frame || '0'}/${parts.slot || '0'} ${parts.pon}`)
      .replace(/\{F\/S\}/gi, `${parts.frame || '0'}/${parts.slot || '0'}`)
      .replace(/\{PON\}/gi, String(parts.pon))
      .replace(/\{PORT\}/gi, String(parts.pon))
      .replace(/\{FRAME\}/gi, String(parts.frame || (isCdata ? '0' : '1')))
      .replace(/\{SLOT\}/gi, String(parts.slot || (isCdata ? '0' : '2')));
  }

  const BNMModule = (global.BNMModule = {
    getOltList() {
      return Array.isArray(state.data.olts) ? state.data.olts : [];
    },
    getPopList() {
      return Array.isArray(state.data.pops) ? state.data.pops : [];
    },
    upsertSnmpOlt(payload) {
      if (!payload || !payload.name || !payload.ip) return null;
      if (!Array.isArray(state.data.olts)) state.data.olts = [];
      const existing = payload.id
        ? state.data.olts.find((o) => String(o.id) === String(payload.id))
        : state.data.olts.find((o) =>
            (payload.ip && String(o.ip || o.host || '').trim() === String(payload.ip).trim()) ||
            String(o.name || '').trim().toLowerCase() === String(payload.name).trim().toLowerCase()
          );
      const pop = state.data.pops.find((p) => String(p.id) === String(payload.popId || ''));
      const obj = {
        id: existing ? existing.id : genId('olt'),
        name: String(payload.name).trim(),
        popId: payload.popId || existing?.popId || '',
        area: pop?.area || existing?.area || '',
        brand: String(payload.brand || 'HSGQ').trim(),
        model: String(payload.model || existing?.model || '').trim(),
        protocol: 'SNMP',
        snmpVersion: payload.snmpVersion || 'v2c',
        snmpCommunity: String(payload.snmpCommunity || 'public').trim(),
        ip: String(payload.ip).trim(),
        host: String(payload.ip).trim(),
        port: parseInt(payload.port || '161', 10) || 161,
        ponCount: parseInt(payload.ponCount || '8', 10) || 8,
        ponFormat: String(payload.ponFormat || '').trim(),
        onus: Array.isArray(payload.onus) ? payload.onus : (existing?.onus || []),
        status: payload.status || existing?.status || 'not_connected',
        lastSync: payload.lastSync || existing?.lastSync || '',
        lastError: payload.lastError !== undefined ? payload.lastError : (existing?.lastError || ''),
      };
      if (existing) {
        Object.assign(existing, obj);
      } else {
        state.data.olts.push(obj);
      }
      scheduleSync(true);
      renderOltView();
      return obj;
    },
    deleteOltSilent(oltId) {
      if (!Array.isArray(state.data.olts)) return;
      state.data.olts = state.data.olts.filter((o) => String(o.id) !== String(oltId));
      scheduleSync(true);
      renderOltView();
    },
    async ensureLoaded() {
      if (!state.loaded) await reloadFromServer();
      return state.data;
    },
    registerOrSyncOltFromMgmt(dev) {
      if (!dev || !dev.device_name) return;
      if (!Array.isArray(state.data.olts)) state.data.olts = [];
      const ip = String(dev.management_ip || '').trim();
      const name = String(dev.device_name || '').trim();
      const existing = state.data.olts.find((o) =>
        (ip && String(o.host || o.ip || '').trim() === ip) ||
        String(o.name || '').trim().toLowerCase() === name.toLowerCase()
      );
      const resolvedBrandCli = String(dev.customPonCli || '').trim() ||
        (global.OltManagementModule?.getBrandSyncCli ? global.OltManagementModule.getBrandSyncCli(dev.brand_id || dev.brand_name) : '');
      if (existing) {
        existing.name = name || existing.name;
        if (ip) { existing.host = ip; existing.ip = ip; }
        if (dev.brand_name) existing.brand = dev.brand_name;
        if (dev.pop_name) existing.area = dev.pop_name;
        if (dev.connection_port) existing.port = Number(dev.connection_port);
        if (dev.connection_protocol) {
          existing.protocol = /snmp/i.test(dev.connection_protocol) ? 'SNMP' : dev.connection_protocol;
        }
        if (resolvedBrandCli && !existing.customPonCli) existing.customPonCli = resolvedBrandCli;
      } else {
        const protoRaw = String(dev.connection_protocol || 'telnet');
        state.data.olts.push({
          id: `olt_sync_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name,
          brand: dev.brand_name || 'OLT',
          model: dev.model_name || '',
          ip,
          host: ip,
          port: Number(dev.connection_port || (/snmp/i.test(protoRaw) ? 161 : 23)),
          protocol: /snmp/i.test(protoRaw) ? 'SNMP' : protoRaw,
          snmpCommunity: /snmp/i.test(protoRaw) ? (dev.password || dev.username || 'public') : '',
          area: dev.pop_name || '',
          ponCount: 8,
          customPonCli: resolvedBrandCli || '',
          onus: [],
          status: dev.status || 'not_connected',
        });
      }
      scheduleSync(true);
      renderOltView();
    },
    async onUserSessionReady() {
      bindEvents();
    },
    async onNavigate(viewName, extra = null) {
      bindEvents();
      if (viewName !== 'maps-network' && state.mapFullscreen) {
        setMapFullscreen(false, true);
      }
      if (!state.loaded) await reloadFromServer();
      if (viewName === 'maps-network') {
        const hadMap = Boolean(state.map);
        const ready = initLeafletMap();
        if (!hadMap && ready) renderAll();
        [60, 280, 550].forEach((ms) => {
          setTimeout(() => {
            if (OMS.router.getCurrentView() === 'maps-network') {
              if (!state.map && initLeafletMap()) renderAll();
              state.map?.invalidateSize({ pan: false });
              if (ms === 60) {
                state.tileLayers[state.mapStyle]?.redraw?.();
              }
              if (ms === 280) {
                if (state.pendingFitAfterImport) {
                  state.pendingFitAfterImport = false;
                  fitBoundsToVisible();
                }
                renderMapMarkersOnly();
              }
            }
          }, ms);
        });
      } else if (viewName === 'maps-assets') {
        if (extra?.assetTab && CATEGORY_PLURAL[extra.assetTab]) {
          state.activeAssetTab = extra.assetTab;
          document.querySelectorAll('#assetTableTabs .oms-tab-btn').forEach((x) => {
            x.classList.toggle('active', x.getAttribute('data-asset-tab') === extra.assetTab);
          });
        }
        renderAssetTable();
      } else if (viewName === 'maps-areas') {
        renderAreaScopeCards();
      } else if (viewName === 'maps-olt') {
        if (global.OltManagementModule?.ensureLoaded) {
          try {
            await global.OltManagementModule.ensureLoaded();
            const mgmtDevs = global.OltManagementModule.getDevices ? global.OltManagementModule.getDevices() : [];
            mgmtDevs.forEach((d) => {
              const ip = String(d.management_ip || '').trim();
              const name = String(d.device_name || '').trim();
              if (!name) return;
              const exists = state.data.olts.some((o) =>
                (ip && String(o.ip || o.host || '').trim() === ip) ||
                String(o.name || '').trim().toLowerCase() === name.toLowerCase()
              );
              if (!exists) {
                state.data.olts.push({
                  id: `olt_mgmt_${d.id}`,
                  name,
                  brand: d.brand_name || 'OLT',
                  model: d.model_name || '',
                  ip,
                  host: ip,
                  port: Number(d.connection_port || 23),
                  protocol: d.connection_protocol || 'telnet',
                  area: d.pop_name || '',
                  ponCount: 8,
                  onus: [],
                  status: d.status || 'not_connected',
                });
              }
            });
          } catch (_) {}
        }
        renderOltView();
      } else if (viewName === 'pop-inventory' && global.PopInventoryModule) {
        await global.PopInventoryModule.init();
      }
      if (typeof global.refreshLucideIcons === 'function') global.refreshLucideIcons();
    },
    invalidateMapSize() {
      state.map?.invalidateSize();
    },
    reloadFromServer,
    getPops() {
      return getVisibleAssets(state.data.pops);
    },
    getAreas() {
      return Array.isArray(state.data.areas) ? state.data.areas : [];
    },
    flyTo(cat, id) {
      const res = findAssetById(id);
      if (!res) return;
      OMS.router.navigate('maps-network').then(() => {
        setTimeout(() => {
          const pts = res.category === 'cable' ? getCablePoints(res.item) : [];
          const lat = Number(res.item.lat ?? pts[0]?.[0]);
          const lng = Number(res.item.lng ?? pts[0]?.[1]);
          if (Number.isFinite(lat) && Number.isFinite(lng)) {
            focusOnAsset(lat, lng, res.item.name, res.item.id);
          }
          openDetailPanel(res.category, res.item);
        }, 160);
      });
    },
    highlightOdcLinkedOdps(odcId) {
      const odc = (state.data.odcs || []).find((x) => String(x.id) === String(odcId));
      if (!odc) return;
      const odcCodeUp = String(odc.code || '').trim().toUpperCase();
      const odcNameUp = String(odc.name || '').trim().toUpperCase();
      const linkedOdps = (state.data.odps || []).filter((o) => {
        const p = String(o.odcCode || o.parentOdc || '').trim().toUpperCase();
        return p && (p === odcCodeUp || (odcNameUp && p === odcNameUp));
      });
      if (linkedOdps.length === 0) {
        return toast(`Belum ada ODP yang terhubung ke ${odc.code || odc.name}.`, 'warning');
      }
      if (!state.layerPrefs.odp) {
        state.layerPrefs.odp = true;
        saveLayerPrefs();
      }
      OMS.router.navigate('maps-network').then(() => {
        setTimeout(() => {
          focusMultipleAssets(linkedOdps, `${linkedOdps.length} ODP dari ${odc.code || odc.name}`);
        }, 160);
      });
    },
    highlightOdpLinkedCustomers(odpId) {
      const odp = (state.data.odps || []).find((x) => String(x.id) === String(odpId));
      if (!odp) return;
      const odpCodeUp = String(odp.code || '').trim().toUpperCase();
      const odpNameUp = String(odp.name || '').trim().toUpperCase();
      const linkedCusts = [...(state.data.customers || []), ...(state.data.corporates || [])].filter((c) => {
        const p = String(c.odpCode || '').trim().toUpperCase();
        return p && (p === odpCodeUp || (odpNameUp && p === odpNameUp));
      });
      if (linkedCusts.length === 0) {
        return toast(`Belum ada pelanggan yang terhubung ke ${odp.code || odp.name}.`, 'warning');
      }
      const corpIds = new Set((state.data.corporates || []).map((x) => String(x.id)));
      const hasCust = linkedCusts.some((x) => !corpIds.has(String(x.id)));
      const hasCorp = linkedCusts.some((x) => corpIds.has(String(x.id)));
      let prefChanged = false;
      if (hasCust && !state.layerPrefs.customer) {
        state.layerPrefs.customer = true;
        prefChanged = true;
      }
      if (hasCorp && !state.layerPrefs.corporate) {
        state.layerPrefs.corporate = true;
        prefChanged = true;
      }
      if (prefChanged) saveLayerPrefs();
      OMS.router.navigate('maps-network').then(() => {
        setTimeout(() => {
          focusMultipleAssets(linkedCusts, `${linkedCusts.length} Pelanggan di ${odp.code || odp.name}`);
        }, 160);
      });
    },
    openAddModalAt(lat, lng, cat = 'odp') {
      openAddModalAt(lat, lng, cat);
    },
    startDrawDropcoreFrom(odpId) {
      const res = findAssetById(odpId);
      if (!res || res.category !== 'odp') return;
      cancelDrawMode();
      state.pendingDropcoreFromOdp = res.item;
      state.drawMode = 'cable';
      state.drawPoints = [[Number(res.item.lat), Number(res.item.lng)]];
      document.getElementById('bnmMapWorkspace')?.classList.add('draw-cable-active');
      document.getElementById('btnDrawCable')?.classList.add('active');
      updateTempDrawShape();
      toast(`Menarik DropCore dari ${res.item.code}. Klik jalur menuju pelanggan lalu Selesai & Simpan.`);
    },
    startEditCableRoute(cableId) {
      startEditExistingCableRoute(cableId);
    },
    openEditAsset(cat, id) {
      openEditAssetModal(cat, id);
    },
    deleteAsset(cat, id) {
      if (!OMS.auth.hasPermission('maps.delete')) return toast('Akses ditolak: Izin maps.delete diperlukan.', 'error');
      if (!confirm('Hapus aset ini dari ISP Maps?')) return;
      const key = CATEGORY_PLURAL[cat];
      state.data[key] = (state.data[key] || []).filter((x) => String(x.id) !== String(id));
      recomputeOdpUsage();
      document.getElementById('detailPanel')?.classList.add('hidden');
      scheduleSync(true);
      renderAll();
      toast('Aset dihapus dari ISP Maps.');
    },
    openAddCustomerFromOdp(odpId, preferredPort = '') {
      const res = findAssetById(odpId);
      if (!res) return;
      const odp = res.item;
      openAddAssetModal('customer');
      if (odp.area && document.getElementById('assetArea')) {
        document.getElementById('assetArea').value = odp.area;
      }
      const odpInput = document.getElementById('newCustomerOdpName');
      if (odpInput) odpInput.value = odp.code || '';
      renderCustomerOdpPortOptions('assetOdpPort', odp.code || '', preferredPort);
      const autoChk = document.getElementById('newCustomerAutoDrawDropcore');
      if (autoChk) autoChk.checked = true;
      const hint = document.getElementById('modalCoordsHint');
      if (hint) {
        hint.textContent = `Langkah 1: Tempel/isi titik koordinat pelanggan, lalu lanjut gambar DropCore dari ${odp.code}.`;
      }
      toast(`Menambah pelanggan pada ${odp.code}${preferredPort ? ` (${preferredPort})` : ''}. Isi titik koordinat pelanggan dulu!`);
    },
    copyRedamanText,
    toggleDetailCustomerOltPon(custId) {
      const box = document.getElementById('editCustOltPonBox');
      const oltSel = document.getElementById('detailCustOltSelect');
      if (!box || !oltSel) return;
      const willShow = box.classList.contains('hidden');
      box.classList.toggle('hidden', !willShow);
      if (!willShow) return;
      const res = findAssetById(custId);
      const cust = res?.item;
      const { visibleOlts } = getAccessibleOltOnuEntries();
      oltSel.innerHTML = visibleOlts.map((o) => `<option value="${esc(o.id)}">${esc(o.name)} (${esc(o.brand)} &bull; ${o.ponCount || 2} PON)</option>`).join('');
      const matched = visibleOlts.find((o) => o.name === cust?.oltCode) || visibleOlts[0];
      if (matched) oltSel.value = matched.id;
      this.onDetailCustOltChange(cust?.ponPort, cust?.onuMac);
    },
    onDetailCustOltChange(preferredPon = '', preferredMac = '') {
      const oltId = document.getElementById('detailCustOltSelect')?.value;
      const ponSel = document.getElementById('detailCustPonSelect');
      const olt = state.data.olts.find((o) => String(o.id) === String(oltId));
      if (!ponSel || !olt) return;
      const ponSet = new Set();
      for (let i = 1; i <= parseInt(olt.ponCount || 2, 10); i++) ponSet.add(`PON ${i}`);
      (Array.isArray(olt.onus) ? olt.onus : []).forEach((u) => { if (u.ponPort) ponSet.add(u.ponPort); });
      if (preferredPon) ponSet.add(preferredPon);
      ponSel.innerHTML = Array.from(ponSet).map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
      if (preferredPon && ponSet.has(preferredPon)) ponSel.value = preferredPon;
      this.renderDetailCustOnuOptions(preferredMac);
    },
    renderDetailCustOnuOptions(preferredMac = '') {
      const oltId = document.getElementById('detailCustOltSelect')?.value;
      const ponVal = document.getElementById('detailCustPonSelect')?.value;
      const onuSel = document.getElementById('detailCustOnuSelect');
      if (!onuSel) return;
      const olt = state.data.olts.find((o) => String(o.id) === String(oltId));
      const onus = (Array.isArray(olt?.onus) ? olt.onus : []).filter((u) => !ponVal || u.ponPort === ponVal);
      onuSel.innerHTML = `<option value="">-- Pertahankan ONU / Manual (${esc(ponVal || 'PON')}) --</option>` +
        onus.map((u) => `<option value="${esc(u.onuId || u.mac)}">${esc(u.name)} &bull; ${esc(u.mac)} (${u.rxPowerDbm ?? '-'} dBm)</option>`).join('');
      if (preferredMac) {
        const hit = onus.find((u) => u.mac === preferredMac);
        if (hit) onuSel.value = hit.onuId || hit.mac;
      }
    },
    saveCustomerOltPonUpdate(custId) {
      const res = findAssetById(custId);
      const cust = res?.item;
      if (!cust) return;
      const oltId = document.getElementById('detailCustOltSelect')?.value;
      const ponVal = document.getElementById('detailCustPonSelect')?.value;
      const onuKey = document.getElementById('detailCustOnuSelect')?.value;
      const olt = state.data.olts.find((o) => String(o.id) === String(oltId));
      if (!olt) return toast('Pilih OLT terlebih dahulu!', 'error');
      cust.oltCode = olt.name;
      cust.ponPort = ponVal || cust.ponPort || 'PON 1';
      if (onuKey) {
        const onu = (olt.onus || []).find((u) => String(u.onuId) === String(onuKey) || String(u.mac) === String(onuKey));
        if (onu) {
          cust.ponPort = onu.ponPort || cust.ponPort;
          cust.onuMac = onu.mac || cust.onuMac;
          if (onu.rxPowerDbm !== undefined) cust.rxPowerDbm = onu.rxPowerDbm;
        }
      }
      scheduleSync(true);
      renderAll();
      openDetailPanel(res.category || 'customer', cust);
      toast(`Pelanggan ${cust.name} dipindahkan ke ${cust.oltCode} (${cust.ponPort})!`);
    },
    async syncSingleCustomerRx(custId) {
      const res = findAssetById(custId);
      const cust = res?.item;
      if (!cust) return;
      const olt = state.data.olts.find((o) => o.name === cust.oltCode) || state.data.olts[0];
      if (olt) await this.syncOlt(olt.id);
      const onus = Array.isArray(olt?.onus) ? olt.onus : [];
      const match = onus.find((u) => (cust.onuMac && u.mac === cust.onuMac) || u.code === cust.code || u.name === cust.name);
      if (match) {
        cust.rxPowerDbm = match.rxPowerDbm;
        cust.ponPort = match.ponPort || cust.ponPort;
        cust.onuMac = match.mac || cust.onuMac;
        scheduleSync(true);
        openDetailPanel(res.category || 'customer', cust);
        toast(`Redaman ${cust.name} diperbarui: ${cust.rxPowerDbm} dBm`);
      } else {
        toast(`Data ONU ${cust.name} belum ditemukan di ${olt ? olt.name : 'OLT'}.`, 'error');
      }
    },
    editArea(areaId) {
      if (!OMS.auth.hasPermission('maps.area.manage')) {
        return toast('Akses ditolak: Anda tidak memiliki izin mengelola scope wilayah.', 'error');
      }
      openAreaModal(areaId);
    },
    openAreaOnMap(areaName) {
      state.selectedAreaFilter = areaName || 'ALL';
      OMS.router.navigate('maps-network').then(() => {
        setTimeout(() => {
          renderAll();
          fitBoundsToVisible();
        }, 220);
      });
    },
    startEditAreaPolygon(areaId) {
      if (!OMS.auth.hasPermission('maps.area.manage')) {
        return toast('Akses ditolak: Anda tidak memiliki izin mengubah polygon wilayah.', 'error');
      }
      const area = state.data.areas.find((a) => String(a.id) === String(areaId));
      if (!area) return;
      const idEl = document.getElementById('areaEditId');
      if (idEl) idEl.value = area.id;
      document.getElementById('areaModal')?.classList.add('hidden');
      OMS.router.navigate('maps-network').then(() => {
        setTimeout(() => {
          cancelDrawMode();
          state.drawMode = 'area';
          document.getElementById('bnmMapWorkspace')?.classList.add('draw-cable-active');
          document.getElementById('btnDrawArea')?.classList.add('active');
          updateTempDrawShape();
          toast(`Klik titik batas wilayah "${area.name}" di peta (min. 3 titik), lalu klik Selesai & Simpan.`);
        }, 240);
      });
    },
    deleteArea(areaId) {
      if (!OMS.auth.hasPermission('maps.area.manage')) {
        return toast('Akses ditolak: Anda tidak memiliki izin menghapus scope wilayah.', 'error');
      }
      const area = state.data.areas.find((a) => String(a.id) === String(areaId));
      if (!area) return;
      const stats = countAreaAssets(area.name);
      const warn = stats.total > 0
        ? `\n\nCatatan: Terdapat ${stats.total} aset di wilayah ini (aset tidak ikut terhapus, hanya scope wilayahnya).`
        : '';
      if (!confirm(`Hapus scope wilayah "${area.name}"?${warn}`)) return;
      state.data.areas = state.data.areas.filter((a) => String(a.id) !== String(areaId));
      if (state.selectedAreaFilter === area.name) state.selectedAreaFilter = 'ALL';
      scheduleSync(true);
      const modalOpen = !document.getElementById('areaModal')?.classList.contains('hidden');
      if (modalOpen) openAreaModal('');
      renderAll();
      toast(`Scope wilayah "${area.name}" dihapus.`);
    },
    async focusOltOnu(oltId) {
      if (OMS.router?.navigate && OMS.router.getCurrentView?.() !== 'maps-olt') {
        await OMS.router.navigate('maps-olt');
      }
      const sel = document.getElementById('oltSelect');
      const ponSel = document.getElementById('oltFilterPon');
      if (sel) {
        sel.value = oltId;
        renderOltView();
        if (ponSel && !ponSel.value) {
          ponSel.value = 'ALL';
          renderOltView();
        }
        document.getElementById('oltOnuTableBody')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    async syncOltPon(oltId, ponLabel) {
      if (!OMS.auth.hasPermission('olt.sync')) return toast('Akses ditolak: Izin olt.sync diperlukan.', 'error');
      const olt = state.data.olts.find((o) => o.id === oltId);
      if (!olt) return;
      const ponParts = parsePonParts(ponLabel);
      const ponNum = ponParts.pon;
      if (!Number.isFinite(ponNum) || ponNum < 1) {
        return toast('Port PON tidak valid untuk sinkronisasi.', 'error');
      }
      const targetPonPort = `PON ${ponNum}`;
      const displayPonLabel = String(ponLabel || '').trim() || formatOltPonLabel(olt, ponNum);
      if (!olt.customPonCli && global.OltManagementModule?.ensureLoaded) {
        try { await global.OltManagementModule.ensureLoaded(); } catch (_) {}
      }
      const protoStr = String(olt.protocol || '').trim();
      const isSnmp = /snmp/i.test(protoStr) || Number(olt.port) === 161;
      const isHttp = /^https?$/i.test(protoStr);
      const resolvedCustomCli = (isSnmp || isHttp) ? '' : resolveAutoPonCliForOlt(olt, ponParts);
      toast(`Menyinkronkan ${olt.name} (${displayPonLabel})...`);
      try {
        const res = await api('/api/olt/sync', {
          method: 'POST',
          body: JSON.stringify({
            ...olt,
            ip: olt.ip || olt.host || '',
            community: olt.snmpCommunity || olt.community || olt.password || 'public',
            targetPon: ponNum,
            targetPonName: displayPonLabel,
            targetFrame: ponParts.frame,
            targetSlot: ponParts.slot,
            customPonCli: resolvedCustomCli,
          }),
        });
        if (res.debug?.mode === 'snmp' && !/snmp/i.test(String(olt.protocol || ''))) {
          olt.protocol = 'SNMP';
        }
        olt.status = !res.online ? 'offline' : (res.authenticated === false ? 'auth_failed' : 'active');
        olt.latencyMs = res.latencyMs || 0;
        olt.lastSync = new Date().toLocaleTimeString('id-ID');
        olt.lastError = olt.status === 'active' ? '' : (res.reason || '');
        if (Array.isArray(res.onus)) {
          const otherPons = (Array.isArray(olt.onus) ? olt.onus : []).filter(
            (u) => !isSamePonTarget(u, displayPonLabel, ponNum)
          );
          const syncedPonOnus = res.onus
            .filter((u) => !u.ponPort || isSamePonTarget(u, displayPonLabel, ponNum))
            .map((u) => ({
              ...u,
              ponPort: targetPonPort,
              ponName: (u.ponName && !/^PON\s+\d+$/i.test(u.ponName)) ? u.ponName : displayPonLabel,
            }));
          olt.onus = [...otherPons, ...syncedPonOnus];
        }
        scheduleSync(true);
        const ponSel = document.getElementById('oltFilterPon');
        if (ponSel) ponSel.value = displayPonLabel;
        renderOltView();
        toast(res.reason || `Sync ${olt.name} (${displayPonLabel}) selesai`, olt.status === 'active' ? 'success' : 'error');
      } catch (err) {
        olt.status = 'offline';
        olt.lastError = err.message;
        renderOltView();
        toast(err.message, 'error');
      }
    },
    async syncOlt(oltId) {
      if (!OMS.auth.hasPermission('olt.sync')) return toast('Akses ditolak: Izin olt.sync diperlukan.', 'error');
      const olt = state.data.olts.find((o) => o.id === oltId);
      if (!olt) return;
      if (!olt.customPonCli && global.OltManagementModule?.ensureLoaded) {
        try { await global.OltManagementModule.ensureLoaded(); } catch (_) {}
      }
      const protoStr = String(olt.protocol || '').trim();
      const isSnmp = /snmp/i.test(protoStr) || Number(olt.port) === 161;
      const isHttp = /^https?$/i.test(protoStr);
      const resolvedTpl = (isSnmp || isHttp) ? '' : resolveBrandCliTemplate(olt);
      toast(`Menyinkronkan OLT ${olt.name}...`);
      try {
        const res = await api('/api/olt/sync', {
          method: 'POST',
          body: JSON.stringify({
            ...olt,
            ip: olt.ip || olt.host || '',
            community: olt.snmpCommunity || olt.community || olt.password || 'public',
            customPonCli: resolvedTpl,
          }),
        });
        if (res.debug?.mode === 'snmp' && !/snmp/i.test(String(olt.protocol || ''))) {
          olt.protocol = 'SNMP';
        }
        olt.status = !res.online ? 'offline' : (res.authenticated === false ? 'auth_failed' : 'active');
        olt.latencyMs = res.latencyMs || 0;
        olt.lastSync = new Date().toLocaleTimeString('id-ID');
        olt.lastError = olt.status === 'active' ? '' : (res.reason || '');
        if (Array.isArray(res.onus) && res.onus.length > 0) olt.onus = res.onus;
        scheduleSync(true);
        renderOltView();
        toast(res.reason || `Sync ${olt.name} selesai`, olt.status === 'active' ? 'success' : 'error');
      } catch (err) {
        olt.status = 'offline';
        olt.lastError = err.message;
        renderOltView();
        toast(err.message, 'error');
      }
    },
    editOlt(oltId) {
      if (!OMS.auth.hasPermission('olt.manage')) return toast('Akses ditolak: Izin olt.manage diperlukan.', 'error');
      const o = state.data.olts.find((x) => x.id === oltId);
      if (!o) return;
      document.getElementById('oltEditId').value = o.id;
      document.getElementById('oltName').value = o.name;
      document.getElementById('oltPopId').innerHTML = '<option value="">-- Pilih POP (Opsional) --</option>' +
        state.data.pops.map((p) => `<option value="${esc(p.id)}">${esc(p.code)} — ${esc(p.name)}</option>`).join('');
      document.getElementById('oltPopId').value = o.popId || '';
      const brandSel = document.getElementById('oltBrand');
      if (brandSel) {
        const curBrand = o.brand || 'HSGQ';
        if (!Array.from(brandSel.options).some((opt) => opt.value.toLowerCase() === curBrand.toLowerCase())) {
          const opt = document.createElement('option');
          opt.value = curBrand;
          opt.textContent = curBrand;
          brandSel.appendChild(opt);
        }
        const matchOpt = Array.from(brandSel.options).find((opt) => opt.value.toLowerCase() === curBrand.toLowerCase());
        brandSel.value = matchOpt ? matchOpt.value : curBrand;
      }
      const cliInput = document.getElementById('oltCustomPonCli');
      if (cliInput) cliInput.value = o.customPonCli || resolveBrandCliTemplate(o) || '';
      const protoEl = document.getElementById('oltProtocol');
      if (protoEl) {
        const rawProto = String(o.protocol || 'SNMP');
        protoEl.value = Array.from(protoEl.options).some((opt) => opt.value === rawProto)
          ? rawProto
          : (/snmp/i.test(rawProto) ? 'SNMP' : /telnet/i.test(rawProto) ? 'Telnet' : /https/i.test(rawProto) ? 'HTTPS' : 'HTTP');
      }
      const commEl = document.getElementById('oltSnmpCommunity');
      if (commEl) commEl.value = o.snmpCommunity || 'public';
      const sshHostEl = document.getElementById('oltSshHost');
      if (sshHostEl) sshHostEl.value = o.sshHost || '';
      const sshPortEl = document.getElementById('oltSshPort');
      if (sshPortEl) sshPortEl.value = o.sshPort || 22;
      const pVal = protoEl?.value || '';
      const commGrp = document.getElementById('oltSnmpCommunityGroup');
      if (commGrp) commGrp.classList.toggle('hidden', !/snmp/i.test(pVal));
      const sshHostGrp = document.getElementById('oltSshHostGroup');
      if (sshHostGrp) sshHostGrp.classList.toggle('hidden', !/snmp.*(?:ssh|telnet)|(?:ssh|telnet).*snmp/i.test(pVal));
      const sshPortGrp = document.getElementById('oltSshPortGroup');
      if (sshPortGrp) sshPortGrp.classList.toggle('hidden', !/snmp.*(?:ssh|telnet)|(?:ssh|telnet).*snmp/i.test(pVal));
      const modelEl = document.getElementById('oltModel');
      if (modelEl) modelEl.value = o.model || '';
      const notesEl = document.getElementById('oltNotes');
      if (notesEl) notesEl.value = o.notes || '';
      const prevEl = document.getElementById('oltConnPreview');
      if (prevEl) prevEl.textContent = o.lastError ? `Status terakhir: ${o.lastError}` : 'Siap uji koneksi OLT (HTTP / Telnet CLI)';
      const canSeeSecrets = Boolean(OMS.auth.canViewDeviceSecrets && OMS.auth.canViewDeviceSecrets());
      ['oltIp', 'oltPort', 'oltUsername', 'oltPassword'].forEach((fid) => {
        const el = document.getElementById(fid);
        if (!el) return;
        const grp = el.closest('.form-group');
        if (grp) grp.classList.toggle('hidden', !canSeeSecrets);
        if (fid === 'oltIp') el.required = canSeeSecrets;
      });
      const testBtn = document.getElementById('btnTestOltConn');
      if (testBtn) testBtn.classList.toggle('hidden', !canSeeSecrets);
      document.getElementById('oltIp').value = canSeeSecrets ? (o.ip || '') : '';
      document.getElementById('oltPort').value = canSeeSecrets ? (o.port || 23) : '';
      document.getElementById('oltUsername').value = canSeeSecrets ? (o.username || 'admin') : '';
      document.getElementById('oltPassword').value = canSeeSecrets ? (o.password || '') : '';
      document.getElementById('oltPonCount').value = o.ponCount || 8;
      const fmtEl = document.getElementById('oltPonFormat');
      if (fmtEl) fmtEl.value = o.ponFormat || detectOltPonPrefix(o).prefix + '{PON}';
      document.getElementById('oltModal')?.classList.remove('hidden');
    },
    deleteOlt(oltId) {
      if (!OMS.auth.hasPermission('olt.manage')) return toast('Akses ditolak: Izin olt.manage diperlukan.', 'error');
      if (!confirm('Hapus konfigurasi OLT ini?')) return;
      state.data.olts = state.data.olts.filter((o) => o.id !== oltId);
      scheduleSync(true);
      renderOltView();
    },
    async copySingleOnuRedaman(oltId, onuId, mac) {
      const olt = state.data.olts.find((o) => o.id === oltId);
      const onu = (olt?.onus || []).find(
        (u) => String(u.onuId || '') === String(onuId || '') && (!mac || String(u.mac || '') === String(mac || ''))
      ) || (olt?.onus || []).find((u) => String(u.onuId || '') === String(onuId || ''));
      if (!olt || !onu) return toast('Data ONT tidak ditemukan.', 'error');
      const isOff = /offline|los|down/i.test(String(onu.status || ''));
      const rx = parseFloat(onu.rxPowerDbm);
      const ponLabel = onu.ponName && !/^PON\s+\d+$/i.test(onu.ponName) ? onu.ponName : (onu.ponPort || '-');
      const ponDesc = getOltPonDescription(olt, ponLabel);
      const text = [
        `OLT: ${olt.name}`,
        `PON: ${ponLabel}${ponDesc ? ` (${ponDesc})` : ''}`,
        `ONU ID: ${onu.onuId || '-'}`,
        `Nama: ${onu.name || '-'}`,
        `MAC/SN: ${onu.mac || '-'}`,
        `Status: ${isOff ? 'Offline' : 'Online'}`,
        `Redaman RX: ${isOff ? 'LOS' : (Number.isFinite(rx) ? `${rx.toFixed(2)} dBm` : '-')}`,
      ].join('\n');
      try {
        await navigator.clipboard.writeText(text);
        toast(`Redaman ${onu.name || onu.onuId} disalin!`);
      } catch (_) {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        toast(`Redaman ${onu.name || onu.onuId} disalin!`);
      }
    },
    openRenameOnu(oltId, onuId, mac, currentName) {
      if (!OMS.auth.hasPermission('olt.manage')) return toast('Akses ditolak: Izin olt.manage diperlukan.', 'error');
      document.getElementById('editOnuOltId').value = oltId;
      document.getElementById('editOnuId').value = onuId;
      document.getElementById('editOnuMac').value = mac;
      document.getElementById('editOnuNewName').value = currentName;
      document.getElementById('editOnuInfoLabel').textContent = `${onuId} • ${mac}`;
      document.getElementById('editOnuModal')?.classList.remove('hidden');
    },
  });
})(window);
