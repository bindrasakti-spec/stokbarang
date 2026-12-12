'use strict';

const express = require('express');
const router = express.Router();

const {
  supabase,
  mapsSupabase,
  isMapsConfigured,
  loadBnmState,
  saveBnmState,
} = require('../services/supabase.service');
const oltService = require('../services/olt.service');
const cliEngine = require('../services/olt-cli-engine.service');
const {
  normalizeRole,
  hasPermission,
  hasAnyPermission,
  getAllowedAreas,
  toBnmUiRole,
  canViewDeviceSecrets,
} = require('../config/permissions');
const {
  asyncHandler,
  authenticateToken,
  writeActivityLog,
} = require('../middleware/auth');
const { requirePermission, requireAnyPermission } = require('../middleware/rbac');

const BNM_ARRAY_KEYS = [
  'areas',
  'olts',
  'pops',
  'odcs',
  'odps',
  'customers',
  'corporates',
  'jointboxes',
  'poles',
  'spareCables',
  'cables',
  'oltOdcLinks',
  'pendingApprovals',
  'auditLogs',
];

function normalizeBnmLegacyShape(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const out = { ...obj };
  if (out.assets && typeof out.assets === 'object') {
    ['pops', 'odcs', 'odps', 'customers', 'corporates', 'cables', 'poles', 'olts', 'areas'].forEach((k) => {
      if (!Array.isArray(out[k]) && Array.isArray(out.assets[k])) {
        out[k] = out.assets[k];
      }
    });
    if (!Array.isArray(out.poles) && Array.isArray(out.assets.jointboxes)) {
      out.poles = out.assets.jointboxes;
    }
  }
  if (!Array.isArray(out.poles) && Array.isArray(out.jointboxes)) {
    out.poles = out.jointboxes;
  }
  if (!out.customMarkerIcons && out.markerIcons && typeof out.markerIcons === 'object') {
    out.customMarkerIcons = out.markerIcons;
  }
  return out;
}

function extractMapsStatePayload(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.maps && raw.maps.state && typeof raw.maps.state === 'object') {
    return normalizeBnmLegacyShape(raw.maps.state);
  }
  if (raw.maps && typeof raw.maps === 'object' && (Array.isArray(raw.maps.pops) || Array.isArray(raw.maps.customers) || Array.isArray(raw.maps.odps) || raw.maps.assets)) {
    return normalizeBnmLegacyShape(raw.maps);
  }
  if (raw.payload && typeof raw.payload === 'object' && (Array.isArray(raw.payload.pops) || Array.isArray(raw.payload.customers) || Array.isArray(raw.payload.odps) || raw.payload.assets)) {
    return normalizeBnmLegacyShape(raw.payload);
  }
  if (raw.data && typeof raw.data === 'object' && (Array.isArray(raw.data.pops) || Array.isArray(raw.data.customers) || Array.isArray(raw.data.odps) || raw.data.assets)) {
    return normalizeBnmLegacyShape(raw.data);
  }
  if (raw.state && typeof raw.state === 'object' && (Array.isArray(raw.state.pops) || Array.isArray(raw.state.customers) || raw.state.assets)) {
    return normalizeBnmLegacyShape(raw.state);
  }
  return normalizeBnmLegacyShape(raw);
}

function mergeArrayById(existingArr = [], incomingArr = [], keyField = 'id') {
  const map = new Map();
  const order = [];
  for (const item of existingArr) {
    if (!item || typeof item !== 'object') continue;
    const k = item[keyField] ? String(item[keyField]) : JSON.stringify(item);
    map.set(k, item);
    order.push(k);
  }
  let added = 0;
  let updated = 0;
  for (const item of incomingArr) {
    if (!item || typeof item !== 'object') continue;
    const k = item[keyField] ? String(item[keyField]) : JSON.stringify(item);
    if (map.has(k)) {
      map.set(k, { ...map.get(k), ...item });
      updated++;
    } else {
      map.set(k, item);
      order.push(k);
      added++;
    }
  }
  return {
    items: order.map((k) => map.get(k)),
    added,
    updated,
  };
}

function mergeAreaScopedCollection(serverArr = [], clientArr = [], allowedAreaSet) {
  const safeServer = Array.isArray(serverArr) ? serverArr : [];
  const safeClient = Array.isArray(clientArr) ? clientArr : [];

  const preservedOutsideArea = safeServer.filter((item) => {
    const a = String(item?.areaId || item?.area_id || item?.area || '').trim().toLowerCase();
    return a && !allowedAreaSet.has(a);
  });

  const insideFromClient = safeClient.filter((item) => {
    const a = String(item?.areaId || item?.area_id || item?.area || '').trim().toLowerCase();
    return !a || allowedAreaSet.has(a);
  });

  return [...preservedOutsideArea, ...insideFromClient];
}

router.use(
  ['/state', '/maps', '/olt', '/check-olt', '/resolve-gmaps'],
  authenticateToken
);

function sanitizeOltSecretsForUser(stateObj, user) {
  if (!stateObj || typeof stateObj !== 'object' || canViewDeviceSecrets(user)) return stateObj;
  if (!Array.isArray(stateObj.olts)) return stateObj;
  return {
    ...stateObj,
    olts: stateObj.olts.map((o) => (o && typeof o === 'object'
      ? { ...o, ip: '', port: null, username: '', password: '' }
      : o)),
  };
}

async function resolveOltPayloadWithServerSecrets(body = {}, user) {
  const wsId = user?.workspace_id || 1;
  const targetId = String(body.id || '').trim();
  const targetIp = String(body.ip || body.host || '').trim();
  const targetName = String(body.name || '').trim();
  const missingPassword = !body.password || !String(body.password).trim();

  // 1. Jika password kosong (mis. perangkat berasal dari OLT Management / olt_devices yang terenkripsi), ambil dari public.olt_devices
  if ((missingPassword || targetId.startsWith('olt_mgmt_')) && supabase) {
    try {
      let devRow = null;
      if (targetId.startsWith('olt_mgmt_')) {
        const numId = Number(targetId.replace('olt_mgmt_', ''));
        if (Number.isFinite(numId) && numId > 0) {
          const { data } = await supabase.from('olt_devices').select('*').eq('id', numId).eq('workspace_id', wsId).maybeSingle();
          devRow = data;
        }
      }
      if (!devRow && (targetIp || targetName)) {
        const { data: allDevs } = await supabase.from('olt_devices').select('*').eq('workspace_id', wsId);
        if (Array.isArray(allDevs)) {
          devRow = allDevs.find((d) =>
            (targetIp && String(d.management_ip || '').trim() === targetIp) ||
            (targetName && String(d.device_name || '').trim().toLowerCase() === targetName.toLowerCase())
          );
        }
      }
      if (devRow) {
        let creds = { username: '', password: '' };
        if (devRow.encrypted_credentials) {
          try { creds = cliEngine.decryptCredentials(devRow.encrypted_credentials); } catch (_) {}
        }
        return {
          ...body,
          ip: targetIp || devRow.management_ip,
          host: targetIp || devRow.management_ip,
          port: body.port || devRow.connection_port,
          protocol: body.protocol || devRow.connection_protocol,
          username: body.username || creds.username,
          password: body.password || creds.password,
        };
      }
    } catch (_) {
      // Lanjut fallback ke bnm_maps_state
    }
  }

  if (canViewDeviceSecrets(user) && !missingPassword) return body;
  if (!targetId) return body;
  try {
    const loaded = await loadBnmState(wsId);
    const olts = Array.isArray(loaded?.state?.olts) ? loaded.state.olts : [];
    const found = olts.find((o) => String(o?.id) === targetId);
    if (!found) return body;
    return {
      ...body,
      ip: body.ip || found.ip,
      host: body.host || found.host || found.ip,
      port: body.port || found.port,
      username: body.username || found.username,
      password: body.password || found.password,
      brand: body.brand || found.brand,
      protocol: body.protocol || found.protocol,
      ponCount: body.ponCount || found.ponCount,
    };
  } catch {
    return body;
  }
}

router.get(
  '/state',
  requirePermission('maps.view'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const loaded = await loadBnmState(wsId);
    const rawStateObj = loaded.state || loaded.data || null;
    const stateObj = sanitizeOltSecretsForUser(rawStateObj, req.user);
    res.json({
      ok: true,
      configured: isMapsConfigured,
      updatedAt: loaded.updatedAt,
      state: stateObj,
      data: stateObj,
      rbac: {
        role: normalizeRole(req.user.role),
        uiRole: toBnmUiRole(req.user.role),
        permissions: req.user.permissions || [],
        areas: getAllowedAreas(req.user) || ['ALL'],
        username: req.user.username,
      },
    });
  })
);

router.post(
  '/state',
  requireAnyPermission([
    'maps.customer.edit',
    'maps.odp_odc.edit',
    'maps.dropcore.edit',
    'maps.backbone.edit',
    'maps.area.manage',
    'maps.delete',
    'maps.import',
    'maps.icons',
    'olt.manage',
    'olt.sync',
  ]),
  asyncHandler(async (req, res) => {
    if (!isMapsConfigured) {
      return res.status(503).json({ ok: false, error: 'Database Maps/Supabase belum dikonfigurasi' });
    }
    const wsId = req.user.workspace_id || 1;
    const incoming = extractMapsStatePayload(req.body);
    if (!incoming || typeof incoming !== 'object') {
      return res.status(400).json({ ok: false, error: 'Payload state peta tidak valid' });
    }

    const current = await loadBnmState(wsId);
    const serverData = current.state || {};
    const role = normalizeRole(req.user.role);
    const allowedAreas = getAllowedAreas(req.user);
    const areaRestricted = role !== 'superadmin' && role !== 'admin_network' && Array.isArray(allowedAreas) && allowedAreas.length > 0;
    const areaSet = new Set((allowedAreas || []).map((a) => a.toLowerCase()));

    const nextData = {
      ...serverData,
      ...incoming,
    };

    for (const k of BNM_ARRAY_KEYS) {
      if (!Array.isArray(incoming[k])) {
        nextData[k] = Array.isArray(serverData[k]) ? serverData[k] : [];
      }
    }

    if (!hasPermission(req.user, 'maps.area.manage')) {
      nextData.areas = serverData.areas || [];
    }
    if (!hasPermission(req.user, 'maps.icons')) {
      nextData.customMarkerIcons = serverData.customMarkerIcons || {};
    }
    if (!hasAnyPermission(req.user, ['olt.manage', 'olt.sync'])) {
      nextData.olts = serverData.olts || [];
      nextData.oltOdcLinks = serverData.oltOdcLinks || [];
    } else if (!canViewDeviceSecrets(req.user) && Array.isArray(nextData.olts)) {
      const serverOltMap = new Map((Array.isArray(serverData.olts) ? serverData.olts : []).map((o) => [String(o?.id), o]));
      nextData.olts = nextData.olts.map((o) => {
        if (!o || typeof o !== 'object') return o;
        const prev = serverOltMap.get(String(o.id));
        if (!prev) return { ...o, ip: '', port: null, username: '', password: '' };
        return {
          ...o,
          ip: prev.ip || '',
          port: prev.port ?? null,
          username: prev.username || '',
          password: prev.password || '',
        };
      });
    }
    if (!hasAnyPermission(req.user, ['maps.backbone.edit', 'maps.dropcore.edit', 'maps.customer.edit', 'maps.odp_odc.edit'])) {
      nextData.cables = serverData.cables || [];
    }

    if (areaRestricted) {
      for (const k of ['pops', 'odcs', 'odps', 'customers', 'corporates', 'jointboxes', 'poles', 'spareCables', 'cables']) {
        nextData[k] = mergeAreaScopedCollection(serverData[k], nextData[k], areaSet);
      }
    }

    const saved = await saveBnmState(wsId, nextData);
    res.json({
      ok: true,
      updatedAt: saved.updatedAt,
    });
  })
);

router.post(
  '/maps/import-backup',
  requirePermission('maps.import'),
  asyncHandler(async (req, res) => {
    if (!isMapsConfigured) {
      return res.status(503).json({ ok: false, error: 'Database Supabase belum dikonfigurasi' });
    }
    const wsId = req.user.workspace_id || 1;
    const mode = req.body?.mode === 'replace' ? 'replace' : 'merge';
    const rawBackup = req.body?.backup || req.body;
    const incomingState = extractMapsStatePayload(rawBackup);

    if (!incomingState || typeof incomingState !== 'object') {
      return res.status(400).json({ ok: false, error: 'Format file backup JSON peta tidak valid' });
    }

    const hasValidMapsKey = ['pops', 'odcs', 'odps', 'customers', 'corporates', 'cables', 'olts', 'areas', 'poles', 'jointboxes', 'spareCables'].some((k) =>
      Array.isArray(incomingState[k])
    );
    if (!hasValidMapsKey) {
      return res.status(400).json({ ok: false, error: 'File JSON tidak memuat koleksi data ISP Maps (pops/odcs/odps/customers/cables/olts)' });
    }

    const current = await loadBnmState(wsId);
    const serverData = current.state || {};
    const stats = {};
    let resultData;

    if (mode === 'replace') {
      resultData = { ...serverData, ...incomingState };
      for (const k of BNM_ARRAY_KEYS) {
        if (!Array.isArray(resultData[k])) resultData[k] = [];
        stats[k] = { replacedCount: resultData[k].length };
      }
    } else {
      resultData = { ...serverData };
      for (const k of BNM_ARRAY_KEYS) {
        const merged = mergeArrayById(serverData[k] || [], Array.isArray(incomingState[k]) ? incomingState[k] : []);
        resultData[k] = merged.items;
        stats[k] = { added: merged.added, updated: merged.updated, total: merged.items.length };
      }
      if (incomingState.customMarkerIcons && typeof incomingState.customMarkerIcons === 'object') {
        resultData.customMarkerIcons = {
          ...(serverData.customMarkerIcons || {}),
          ...incomingState.customMarkerIcons,
        };
      }
    }

    const auditLogs = Array.isArray(resultData.auditLogs) ? resultData.auditLogs : [];
    auditLogs.unshift({
      id: `audit-${Date.now()}`,
      timestamp: new Date().toISOString(),
      actor: req.user.username,
      role: req.user.role,
      action: mode === 'replace' ? 'IMPORT_REPLACE_BACKUP' : 'IMPORT_MERGE_BACKUP',
      detail: `Import backup ISP Maps (${mode}) melalui Office Management System`,
    });
    resultData.auditLogs = auditLogs.slice(0, 500);

    const saved = await saveBnmState(wsId, resultData);

    let importedPopDevices = 0;
    const incomingPopDevices = rawBackup?.maps?.pop_devices || rawBackup?.pop_devices;
    if (Array.isArray(incomingPopDevices) && incomingPopDevices.length > 0 && mapsSupabase) {
      for (const pd of incomingPopDevices) {
        if (!pd || !pd.pop_id || !(pd.device_name || pd.name)) continue;
        const row = {
          ...pd,
          id: pd.id || `pdev_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          device_name: pd.device_name || pd.name,
          category: pd.category || pd.device_type || 'Lainnya',
          workspace_id: wsId,
        };
        const { error } = await mapsSupabase.from('pop_devices').upsert(row, { onConflict: 'id' });
        if (!error) importedPopDevices++;
      }
    }

    await writeActivityLog({
      user: req.user,
      module: 'maps',
      workspace_id: wsId,
      action_type: 'SYNC',
      target: 'bnm_app_state',
      detail: `Import backup ISP Maps (${mode}): ${resultData.customers.length} pelanggan, ${resultData.odps.length} ODP, ${resultData.odcs.length} ODC, ${resultData.pops.length} POP${importedPopDevices ? `, ${importedPopDevices} perangkat POP` : ''}`,
    });

    res.json({
      ok: true,
      mode,
      updatedAt: saved.updatedAt,
      stats,
      importedPopDevices,
    });
  })
);

router.post(
  '/olt/sync',
  requirePermission('olt.sync'),
  asyncHandler(async (req, res) => {
    const oltBody = await resolveOltPayloadWithServerSecrets(req.body || {}, req.user);
    const customCli = String(oltBody?.customPonCli || '').trim();
    const protoStr = String(oltBody?.protocol || '').trim();
    const isSnmpMode = /snmp/i.test(protoStr) || Number(oltBody?.port) === 161;
    const isHttpMode = /^https?$/i.test(protoStr) || (!protoStr && (Number(oltBody?.port) === 80 || Number(oltBody?.port) === 443));
    const isSshMode = /ssh/i.test(protoStr) || (!protoStr && Number(oltBody?.port) === 22);
    if ((customCli || isSshMode) && !isSnmpMode && !isHttpMode) {
      const host = String(oltBody?.ip || oltBody?.host || '').trim();
      const proto = (isSshMode || /ssh/i.test(protoStr)) ? 'ssh' : 'telnet';
      const port = parseInt(oltBody?.port || (proto === 'ssh' ? 22 : 23), 10);
      if (!host) return res.status(400).json({ online: false, error: 'IP / Host OLT belum dikonfigurasi.' });
      const started = Date.now();
      const tempDevice = {
        id: `maps_${oltBody.id || host}`,
        management_ip: host,
        connection_protocol: proto,
        connection_port: Number.isFinite(port) ? port : (proto === 'ssh' ? 22 : 23),
      };
      let opened = null;
      try {
        opened = await cliEngine.openSession({
          device: tempDevice,
          userId: `sync_${req.user.id}`,
          timeoutMs: 15000,
          plainCredentials: {
            username: oltBody?.username || '',
            password: oltBody?.password || '',
          },
        });
        const sess = cliEngine.getSession(opened.sessionId, `sync_${req.user.id}`, true);
        const isCdataBrand = /c-?data|fd1\d{3}/i.test(String(oltBody?.brand || ''));
        // Nonaktifkan pagination & masuk mode enable/config bila diperlukan (ZTE/Cisco/HSGQ/C-DATA)
        if (String(opened?.prompt || '').trim().endsWith('>')) {
          try { await sess.execute('enable', 3000, false); } catch (_) {}
        }
        if (isCdataBrand && !/\(config/i.test(String(sess.currentPrompt || opened?.prompt || ''))) {
          try { await sess.execute('config', 3000, false); } catch (_) {}
        }
        try { await sess.execute('terminal length 0', 3000, false); } catch (_) {}

        const runZtePonBundle = async (ponIf) => {
          const onuPrefix = ponIf.replace(/^gpon-olt_/i, 'gpon-onu_');
          const bundleCmds = [
            `show pon power onu-rx ${ponIf}`,
            `show gpon onu baseinfo ${ponIf}`,
            `show gpon onu state ${ponIf}`,
            `show interface description | include ${onuPrefix}:`,
          ];
          const outs = [];
          for (const c of bundleCmds) {
            try {
              const r = await sess.execute(c, 20000, true);
              if (r?.output) outs.push(r.output);
            } catch (_) {}
          }
          return { cmds: bundleCmds, output: outs.join('\n') };
        };

        const runCdataPonBundle = async (fsStr, ponStr) => {
          const bundleCmds = [
            `show ont info ${fsStr} ${ponStr} all`,
            `show ont optical-info ${fsStr} ${ponStr} all`,
          ];
          const outs = [];
          for (const c of bundleCmds) {
            try {
              const r = await sess.execute(c, 20000, true);
              if (r?.output) outs.push(r.output);
            } catch (_) {}
          }
          return { cmds: bundleCmds, output: outs.join('\n') };
        };

        const ponCountInt = parseInt(oltBody.ponCount || 8, 10) || 8;
        const defaultSshCmds = isCdataBrand
          ? Array.from({ length: Math.min(8, ponCountInt) }, (_, i) => `show ont info 0/0 ${i + 1} all`)
          : ['show onu-info all', 'show version'];
        const commandsToRun = customCli
          ? customCli.split(/[;\n]+/).map((s) => s.trim()).filter(Boolean)
          : defaultSshCmds;
        const ztePonIfMatch = customCli.match(/show\s+pon\s+power\s+\S+\s+(gpon-olt_(\d+)\/(\d+)\/(\d+))/i);
        const cdataOntMatch = customCli.match(/sho?w?\s+ont\s+info\s+(\d+\/\d+)\s+(\d+)\s+all/i);

        let combinedOutput = '';
        let executedList = commandsToRun;
        let parsedOnus = [];

        if (ztePonIfMatch && commandsToRun.length === 1) {
          const firstIf = ztePonIfMatch[1];
          const frame = ztePonIfMatch[2];
          const slot = ztePonIfMatch[3];
          const pon = ztePonIfMatch[4];
          const firstRes = await runZtePonBundle(firstIf);
          combinedOutput = firstRes.output;
          executedList = firstRes.cmds;
          parsedOnus = oltService.parseVendorOnusFromCli(combinedOutput, ponCountInt) || [];

          // Pada ZTE C320, board GPON (GTGO/GTGH) bisa berada di Slot 1 (1/1/x) atau Slot 2 (1/2/x)
          if (parsedOnus.length === 0 && (slot === '2' || slot === '1')) {
            const altSlot = slot === '2' ? '1' : '2';
            const altIf = `gpon-olt_${frame}/${altSlot}/${pon}`;
            const altRes = await runZtePonBundle(altIf);
            const altParsed = oltService.parseVendorOnusFromCli(altRes.output, ponCountInt) || [];
            if (altParsed.length > 0) {
              combinedOutput = altRes.output;
              executedList = altRes.cmds;
              parsedOnus = altParsed;
            }
          }
        } else if (cdataOntMatch && commandsToRun.length === 1) {
          const fsStr = cdataOntMatch[1];
          const ponStr = cdataOntMatch[2];
          const firstRes = await runCdataPonBundle(fsStr, ponStr);
          combinedOutput = firstRes.output;
          executedList = firstRes.cmds;
          parsedOnus = oltService.parseVendorOnusFromCli(combinedOutput, ponCountInt) || [];

          // Pada C-DATA FD16xx, board bisa berada di 0/0 atau 0/1
          if (parsedOnus.length === 0 && (fsStr === '0/0' || fsStr === '0/1')) {
            const altFs = fsStr === '0/0' ? '0/1' : '0/0';
            const altRes = await runCdataPonBundle(altFs, ponStr);
            const altParsed = oltService.parseVendorOnusFromCli(altRes.output, ponCountInt) || [];
            if (altParsed.length > 0) {
              combinedOutput = altRes.output;
              executedList = altRes.cmds;
              parsedOnus = altParsed;
            }
          }
        } else if (isCdataBrand && !customCli) {
          const allOutputs = [];
          const allCmds = [];
          let activeFs = '0/0';
          const firstPonRes = await runCdataPonBundle(activeFs, '1');
          let firstPonOnus = oltService.parseVendorOnusFromCli(firstPonRes.output, ponCountInt) || [];
          if (firstPonOnus.length === 0) {
            const altPonRes = await runCdataPonBundle('0/1', '1');
            const altPonOnus = oltService.parseVendorOnusFromCli(altPonRes.output, ponCountInt) || [];
            if (altPonOnus.length > 0) {
              activeFs = '0/1';
              allOutputs.push(altPonRes.output);
              allCmds.push(...altPonRes.cmds);
            } else {
              allOutputs.push(firstPonRes.output);
              allCmds.push(...firstPonRes.cmds);
            }
          } else {
            allOutputs.push(firstPonRes.output);
            allCmds.push(...firstPonRes.cmds);
          }
          const maxPons = Math.min(8, ponCountInt);
          for (let p = 2; p <= maxPons; p++) {
            const pRes = await runCdataPonBundle(activeFs, String(p));
            allOutputs.push(pRes.output);
            allCmds.push(...pRes.cmds);
          }
          combinedOutput = allOutputs.join('\n');
          executedList = allCmds;
          parsedOnus = oltService.parseVendorOnusFromCli(combinedOutput, ponCountInt) || [];
        } else {
          const outputs = [];
          for (const cmd of commandsToRun) {
            try {
              const execRes = await sess.execute(cmd, 20000, true);
              if (execRes?.output) outputs.push(execRes.output);
            } catch (_) {}
          }
          combinedOutput = outputs.join('\n');
          parsedOnus = oltService.parseVendorOnusFromCli(combinedOutput, ponCountInt) || [];
        }

        cliEngine.closeSession(opened.sessionId);
        const targetPonLabel = oltBody.targetPon ? `PON ${oltBody.targetPon}` : '';
        if (targetPonLabel) {
          parsedOnus = parsedOnus.map((u) => ({ ...u, ponPort: u.ponPort || targetPonLabel }));
        }
        const snippet = combinedOutput.replace(/\s+/g, ' ').trim().slice(0, 160);
        return res.status(200).json({
          online: true,
          authenticated: true,
          latencyMs: Date.now() - started,
          onus: parsedOnus,
          cliOutput: combinedOutput,
          executedCommand: executedList.join(' ; '),
          reason: parsedOnus.length > 0
            ? `Sync OLT berhasil (${parsedOnus.length} ONU terbaca)`
            : `Terhubung ke OLT namun 0 ONU terbaca. Respon OLT: ${snippet || '(kosong)'}`,
        });
      } catch (err) {
        if (opened?.sessionId) cliEngine.closeSession(opened.sessionId);
        if (/ECONNREFUSED|ETIMEDOUT/i.test(String(err?.message || '')) && Number(port) > 0 && Number(port) !== 22 && Number(port) !== 23) {
          try {
            const snmpFallback = await oltService.handleOltSync({ ...oltBody, protocol: 'SNMP' });
            if (snmpFallback?.status === 200 && snmpFallback?.payload?.online) {
              return res.status(200).json(snmpFallback.payload);
            }
          } catch (_) {}
        }
        return res.status(200).json({
          online: false,
          authenticated: false,
          latencyMs: Date.now() - started,
          onus: [],
          cliOutput: '',
          executedCommand: customCli,
          reason: err.message || 'Gagal menjalankan custom CLI pada OLT',
        });
      }
    }

    const result = await oltService.handleOltSync(oltBody);

    // Khusus ZTE saat Sync PON Ini: data ONU dari SNMP, lalu khusus RX Power dBm diambil via SSH/Telnet "show pon power onu-rx" (ETGO/GTGO)
    const targetPonName = String(oltBody?.targetPonName || '').trim();
    const isZteBrand = /zte|c300|c320|c220/i.test(String(oltBody?.brand || ''));
    const hasCliCreds = Boolean(oltBody?.username || oltBody?.password);
    const canZteHybridRx = Boolean(
      result.status === 200 &&
      result.payload?.online &&
      isSnmpMode &&
      isZteBrand &&
      targetPonName &&
      targetPonName.includes('/') &&
      Array.isArray(result.payload.onus) &&
      result.payload.onus.length > 0
    );
    if (canZteHybridRx && hasCliCreds) {
      const host = String(oltBody?.sshHost || oltBody?.cliHost || oltBody?.ip || oltBody?.host || '').trim();
      const cliProto = (/telnet/i.test(protoStr) && !/ssh/i.test(protoStr)) || Number(oltBody?.sshPort) === 23 ? 'telnet' : 'ssh';
      const cliPort = parseInt(oltBody?.sshPort || (cliProto === 'telnet' ? 23 : 22), 10) || (cliProto === 'telnet' ? 23 : 22);
      const ponIfName = targetPonName.replace(/^(?:epon|gpon)-olt_/i, '');
      const explicitPrefix = targetPonName.match(/^(epon|gpon)-olt_/i)?.[1]?.toLowerCase();
      const looksEpon = explicitPrefix
        ? explicitPrefix === 'epon'
        : ((result.payload.debug?.eponCount > 0 && !result.payload.debug?.gponCount) ||
          result.payload.onus.some((u) => /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/i.test(String(u.mac || ''))));
      const candidateCmds = looksEpon
        ? [
            `show pon power onu-rx epon-olt_${ponIfName}`,
            `show epon onu optical-info epon-olt_${ponIfName}`,
            `show onu optical-info epon-olt_${ponIfName}`,
            `show optical-info epon-olt_${ponIfName}`,
            `show pon power onu-rx gpon-olt_${ponIfName}`,
          ]
        : [
            `show pon power onu-rx gpon-olt_${ponIfName}`,
            `show gpon onu optical-info gpon-olt_${ponIfName}`,
            `show pon power onu-rx epon-olt_${ponIfName}`,
          ];
      let cliOpened = null;
      try {
        cliOpened = await cliEngine.openSession({
          device: {
            id: `rx_${oltBody.id || host}`,
            management_ip: host,
            connection_protocol: cliProto,
            connection_port: cliPort,
          },
          userId: `rx_${req.user.id}`,
          timeoutMs: 9000,
          plainCredentials: {
            username: oltBody?.username || '',
            password: oltBody?.password || '',
          },
        });
        const sess = cliEngine.getSession(cliOpened.sessionId, `rx_${req.user.id}`, true);
        if (sess.currentPrompt && sess.currentPrompt.trim().endsWith('>')) {
          try { await sess.execute('enable', 2000, false); } catch (_) {}
        }
        try { await sess.execute('terminal length 0', 2500, false); } catch (_) {}

        let usedCmd = candidateCmds[0];
        let rxRes = null;
        let rxParsed = [];
        let rxWithPower = [];
        let firstErrOut = '';

        for (const cmd of candidateCmds) {
          usedCmd = cmd;
          rxRes = await sess.execute(cmd, 12000, true);
          const outText = String(rxRes?.output || '');
          if (!firstErrOut && outText) firstErrOut = outText;
          if (/%\s*Error\s+\d+|Invalid input detected|Invalid parameter/i.test(outText)) {
            continue;
          }
          rxParsed = oltService.parseVendorOnusFromCli(outText, parseInt(oltBody.ponCount || 8, 10) || 8) || [];
          rxWithPower = rxParsed.filter((u) => u.rxPowerDbm !== null && u.rxPowerDbm !== undefined);
          if (rxWithPower.length > 0 || rxParsed.length > 0) break;
        }

        cliEngine.closeSession(cliOpened.sessionId);

        if (rxParsed.length > 0) {
          const rxByOnuId = new Map();
          rxParsed.forEach((u) => {
            if (u.onuId) rxByOnuId.set(String(u.onuId).toUpperCase(), u);
          });
          let updatedCount = 0;
          result.payload.onus = result.payload.onus.map((u) => {
            const match = rxByOnuId.get(String(u.onuId || '').toUpperCase());
            if (!match) return u;
            const next = { ...u };
            if (match.rxPowerDbm !== null && match.rxPowerDbm !== undefined) {
              next.rxPowerDbm = match.rxPowerDbm;
              updatedCount++;
            }
            if (match.status === 'Offline') next.status = 'Offline';
            return next;
          });
          result.payload.executedCommand = usedCmd;
          result.payload.reason = `${result.payload.reason} • RX via ${cliProto.toUpperCase()} (${updatedCount} ONU)`;
          result.payload.debug = { ...(result.payload.debug || {}), cliRxProto: cliProto, cliRxPort: cliPort, sshRxCmd: usedCmd, sshRxUpdated: updatedCount };
        } else {
          const rxSnippet = String(firstErrOut || rxRes?.output || '').replace(/\s+/g, ' ').trim().slice(0, 110);
          result.payload.reason = `${result.payload.reason} • (${cliProto.toUpperCase()} RX 0 baris [${candidateCmds[0]}]: ${rxSnippet || 'kosong'})`;
          result.payload.debug = { ...(result.payload.debug || {}), cliRxProto: cliProto, cliRxPort: cliPort, sshRxCmd: candidateCmds[0], sshRxUpdated: 0, sshRxRawSnippet: rxSnippet };
        }
      } catch (cliErr) {
        if (cliOpened?.sessionId) cliEngine.closeSession(cliOpened.sessionId);
        result.payload.reason = `${result.payload.reason} (${cliProto.toUpperCase()} RX skip: ${cliErr.message})`;
      }
    } else if (canZteHybridRx && !hasCliCreds) {
      result.payload.reason = `${result.payload.reason} • (Isi Username & Password OLT untuk ambil RX via Telnet/SSH)`;
    }
    if (result.status === 200 && result.payload?.online) {
      const showTarget = canViewDeviceSecrets(req.user)
        ? `${oltBody?.ip || '-'}:${oltBody?.port || 80}`
        : (oltBody?.name || oltBody?.id || 'OLT');
      await writeActivityLog({
        user: req.user,
        module: 'maps',
        workspace_id: req.user.workspace_id,
        action_type: 'SYNC',
        target: showTarget,
        detail: `Sync OLT ${oltBody?.brand || ''} -> ${result.payload.onus?.length || 0} ONU`,
      });
    }
    res.status(result.status).json(result.payload);
  })
);

router.post(
  '/olt/rename-onu',
  requirePermission('olt.manage'),
  asyncHandler(async (req, res) => {
    const oltBody = await resolveOltPayloadWithServerSecrets(req.body || {}, req.user);
    const protoStr = String(oltBody?.protocol || '');
    if (/ssh/i.test(protoStr)) {
      const host = String(oltBody?.sshHost || oltBody?.cliHost || oltBody?.ip || oltBody?.host || '').trim();
      const sshPort = parseInt(
        oltBody?.sshPort || (/snmp/i.test(protoStr) ? 22 : oltBody?.port) || 22,
        10
      ) || 22;
      const brand = String(oltBody?.brand || '').trim().toLowerCase();
      const onuId = String(oltBody?.onuId || '').trim();
      const ponPort = String(oltBody?.ponPort || '').trim();
      const cleanName = String(oltBody?.newName || oltBody?.name || '').trim().replace(/[\r\n\x00-\x1f"]/g, '').slice(0, 64);
      if (!host) return res.status(400).json({ ok: false, error: 'IP / Host OLT belum dikonfigurasi.' });
      if (!cleanName) return res.status(400).json({ ok: false, error: 'Nama ONU baru wajib diisi.' });
      const safeNameArg = /\s/.test(cleanName) ? `"${cleanName}"` : cleanName;
      const slotMatch = onuId.match(/(\d+\/\d+\/\d+):(\d+)/);
      const ponIdxMatch = onuId.match(/(\d+)\s*:\s*(\d+)/) || onuId.match(/(\d+)\/(\d+)$/);
      const ponNumMatch = ponPort.match(/(\d+)/);
      const pon = ponIdxMatch ? ponIdxMatch[1] : (ponNumMatch ? ponNumMatch[1] : '1');
      const onuNum = ponIdxMatch ? ponIdxMatch[2] : '1';

      let cmds = [];
      if (/c-?data|fd1\d{3}/i.test(brand)) {
        const fsMatch = onuId.match(/^(\d+\/\d+)\/(\d+):(\d+)/);
        const fs = fsMatch ? fsMatch[1] : '0/0';
        const pId = fsMatch ? fsMatch[2] : pon;
        const ontId = fsMatch ? fsMatch[3] : onuNum;
        cmds = [
          'config',
          `ont modify ${fs} ${pId} ${ontId} desc ${safeNameArg}`,
          `interface gpon ${fs}`,
          `ont desc ${pId} ${ontId} ${safeNameArg}`,
          'quit',
          'save',
        ];
      } else if (brand.includes('zte')) {
        const ponIf = slotMatch ? `gpon-olt_${slotMatch[1]}` : `gpon-olt_1/1/${pon}`;
        const onuIdx = slotMatch ? slotMatch[2] : onuNum;
        cmds = [
          'configure terminal',
          `interface gpon-onu_${ponIf.replace(/^gpon-olt_/, '')}:${onuIdx}`,
          `name ${safeNameArg}`,
          'exit',
          'write',
        ];
      } else {
        cmds = ['configure', `onu ${pon}/${onuNum} name ${safeNameArg}`, 'write'];
      }

      let opened = null;
      try {
        opened = await cliEngine.openSession({
          device: {
            id: `rename_${oltBody.id || host}`,
            management_ip: host,
            connection_protocol: 'ssh',
            connection_port: sshPort,
          },
          userId: `rename_${req.user.id}`,
          timeoutMs: 12000,
          plainCredentials: { username: oltBody?.username || '', password: oltBody?.password || '' },
        });
        const sess = cliEngine.getSession(opened.sessionId, `rename_${req.user.id}`, true);
        if (String(opened?.prompt || '').trim().endsWith('>')) {
          try { await sess.execute('enable', 3000, false); } catch (_) {}
        }
        for (const c of cmds) {
          try { await sess.execute(c, 5000, false); } catch (_) {}
        }
        cliEngine.closeSession(opened.sessionId);
        await writeActivityLog({
          user: req.user,
          module: 'maps',
          workspace_id: req.user.workspace_id,
          action_type: 'EDIT',
          target: String(oltBody?.onuId || oltBody?.mac || '-'),
          detail: `Rename ONU ke "${cleanName}" via SSH (${host}:${sshPort})`,
        });
        return res.status(200).json({ ok: true, reason: `Nama ONU diubah di OLT via SSH (${host}:${sshPort})` });
      } catch (err) {
        if (opened?.sessionId) cliEngine.closeSession(opened.sessionId);
        return res.status(200).json({ ok: false, reason: `SSH gagal (${host}:${sshPort}): ${err.message}. Nama lokal tetap tersimpan.` });
      }
    }

    const result = await oltService.handleRenameOnu(oltBody);
    if (result.status === 200) {
      await writeActivityLog({
        user: req.user,
        module: 'maps',
        workspace_id: req.user.workspace_id,
        action_type: 'EDIT',
        target: String(oltBody?.onuId || oltBody?.mac || '-'),
        detail: `Rename ONU ke "${oltBody?.newName || oltBody?.name || ''}" (${result.payload?.ok ? 'Berhasil' : 'Catatan lokal'})`,
      });
    }
    res.status(result.status).json(result.payload);
  })
);

router.post(
  '/check-olt',
  requirePermission('olt.view'),
  asyncHandler(async (req, res) => {
    const oltBody = await resolveOltPayloadWithServerSecrets(req.body || {}, req.user);
    const result = await oltService.handleCheckOlt(oltBody);
    res.status(result.status).json(result.payload);
  })
);

router.get(
  '/maps/geocode',
  requirePermission('maps.view'),
  asyncHandler(async (req, res) => {
    const q = String(req.query?.q || '').trim();
    if (q.length < 2) return res.json({ ok: true, results: [] });
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=6&q=${encodeURIComponent(q)}`;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const resp = await fetch(url, {
        headers: {
          'User-Agent': 'OfficeManagementSystem-Maps/1.0',
          'Accept-Language': 'id,en;q=0.8',
        },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) return res.json({ ok: false, results: [] });
      const rows = await resp.json();
      const results = (Array.isArray(rows) ? rows : []).map((r) => ({
        lat: parseFloat(r.lat),
        lng: parseFloat(r.lon),
        display_name: r.display_name || q,
        type: r.type || r.addresstype || 'lokasi',
      })).filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng));
      res.json({ ok: true, results });
    } catch {
      res.json({ ok: false, results: [] });
    }
  })
);

router.get(
  '/resolve-gmaps',
  requirePermission('maps.view'),
  asyncHandler(async (req, res) => {
    const targetUrl = String(req.query?.url || '').trim();
    if (!targetUrl) {
      return res.status(400).json({ error: 'Parameter url wajib diisi' });
    }
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch {
      return res.status(400).json({ error: 'Format URL tidak valid' });
    }
    if (!['http:', 'https:'].includes(parsed.protocol) || oltService.isBlockedHost(parsed.hostname)) {
      return res.status(400).json({ error: 'Host atau protokol URL tidak diizinkan' });
    }
    try {
      const result = await oltService.resolveGoogleMapsUrl(targetUrl);
      res.json(result);
    } catch (err) {
      res.status(502).json({ error: err.message || 'Gagal mengurai tautan Google Maps' });
    }
  })
);

router.get(
  '/maps/fetch-kml',
  requirePermission('maps.import'),
  asyncHandler(async (req, res) => {
    const targetUrl = String(req.query?.url || '').trim();
    if (!targetUrl) {
      return res.status(400).json({ ok: false, error: 'Parameter url wajib diisi' });
    }
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch {
      return res.status(400).json({ ok: false, error: 'Format URL NetworkLink tidak valid' });
    }
    if (!['http:', 'https:'].includes(parsed.protocol) || oltService.isBlockedHost(parsed.hostname)) {
      return res.status(400).json({ ok: false, error: 'Host atau protokol URL NetworkLink tidak diizinkan' });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const resp = await fetch(targetUrl, {
        redirect: 'follow',
        headers: {
          'User-Agent': 'GoogleEarth/7.3 OfficeManagementSystem-Maps/1.0',
          Accept: 'application/vnd.google-earth.kml+xml, application/vnd.google-earth.kmz, application/xml, text/xml, */*',
        },
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!resp.ok) {
        return res.status(502).json({
          ok: false,
          error: `Server NetworkLink merespons HTTP ${resp.status}. Pastikan tautan bersifat publik (tanpa login).`,
        });
      }

      const contentLength = Number(resp.headers.get('content-length') || 0);
      if (contentLength > 15 * 1024 * 1024) {
        return res.status(413).json({ ok: false, error: 'Ukuran file NetworkLink melebihi batas 15 MB.' });
      }

      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.length > 15 * 1024 * 1024) {
        return res.status(413).json({ ok: false, error: 'Ukuran file NetworkLink melebihi batas 15 MB.' });
      }

      const isZip = buf.length >= 2 && buf[0] === 0x50 && buf[1] === 0x4b;
      if (isZip) {
        return res.json({
          ok: true,
          kind: 'kmz',
          base64: buf.toString('base64'),
          finalUrl: resp.url || targetUrl,
        });
      }

      const text = buf.toString('utf8');
      const head = text.slice(0, 800).toLowerCase();
      if (head.includes('<!doctype html') || (head.includes('<html') && !head.includes('<kml'))) {
        return res.status(422).json({
          ok: false,
          error: 'Tautan NetworkLink mengembalikan halaman web/login (bukan file KML). Pastikan akses tautan publik atau export ulang sebagai KML/KMZ lokal penuh.',
        });
      }

      return res.json({
        ok: true,
        kind: 'kml',
        kmlText: text,
        finalUrl: resp.url || targetUrl,
      });
    } catch (err) {
      clearTimeout(timer);
      const msg = err?.name === 'AbortError'
        ? 'Waktu unduh tautan NetworkLink habis (timeout 12 detik).'
        : (err?.message || 'Gagal mengunduh tautan NetworkLink');
      return res.status(502).json({ ok: false, error: msg });
    }
  })
);

module.exports = router;
