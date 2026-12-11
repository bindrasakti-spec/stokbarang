'use strict';

const express = require('express');
const router = express.Router();

const { supabase } = require('../services/supabase.service');
const { hasPermission, normalizeRole } = require('../config/permissions');
const {
  asyncHandler,
  authenticateToken,
  writeActivityLog,
} = require('../middleware/auth');
const { requirePermission } = require('../middleware/rbac');
const cliEngine = require('../services/olt-cli-engine.service');
const oltService = require('../services/olt.service');
const zteFoundation = require('../services/zte-cli-foundation');
const cliLibraryDefaults = require('../services/olt-cli-library-defaults');
const snmpClient = require('../services/snmp-client.service');

const DEFAULT_BRANDS = [
  { name: 'ZTE', code: 'ZTE', manufacturer: 'ZTE Corporation', description: 'OLT ZTE GPON/EPON (C300, C320, C100, dll.)' },
  { name: 'HSGQ', code: 'HSGQ', manufacturer: 'HSGQ Technology', description: 'OLT HSGQ EPON/GPON Series' },
  { name: 'C-DATA', code: 'CDATA', manufacturer: 'C-DATA Technology', description: 'OLT C-DATA FD Series GPON/EPON' },
  { name: 'VSOL', code: 'VSOL', manufacturer: 'V-SOLUTION', description: 'OLT VSOL V1600D/G Series' },
  { name: 'Hioso', code: 'HIOSO', manufacturer: 'Hioso Technology', description: 'OLT Hioso EPON Series' },
  { name: 'Huawei', code: 'HUAWEI', manufacturer: 'Huawei Technologies', description: 'OLT Huawei MA5600/MA5800 Series' },
  { name: 'Fiberhome', code: 'FIBERHOME', manufacturer: 'FiberHome Telecommunication', description: 'OLT Fiberhome AN5516/AN6000 Series' },
];

const DEFAULT_CLI_CATEGORIES = [
  { category_name: 'System Information', description: 'Informasi sistem, uptime, CPU & memori OLT' },
  { category_name: 'Device Information', description: 'Informasi chassis, board, card & versi firmware' },
  { category_name: 'PON Information', description: 'Status & konfigurasi port PON' },
  { category_name: 'ONU / ONT Information', description: 'Daftar & detail ONU/ONT terhubung' },
  { category_name: 'ONU Registration', description: 'Autofind, registrasi & otorisasi ONU baru' },
  { category_name: 'Optical Power', description: 'Pembacaan daya optik OLT & ONU' },
  { category_name: 'RX / TX Power', description: 'Monitoring redaman RX dan TX optik' },
  { category_name: 'ONU Status', description: 'Status online, offline, LOS & dying-gasp ONU' },
  { category_name: 'ONU Configuration', description: 'Konfigurasi profil & parameter ONU' },
  { category_name: 'VLAN Configuration', description: 'Pengaturan VLAN uplink & service port' },
  { category_name: 'DBA Profile', description: 'Profil bandwidth & alokasi DBA' },
  { category_name: 'Traffic Monitoring', description: 'Monitoring trafik throughput port PON & uplink' },
  { category_name: 'Alarm Monitoring', description: 'Daftar alarm aktif & riwayat gangguan perangkat' },
  { category_name: 'Interface Monitoring', description: 'Status interface uplink GE/10GE & SFP' },
  { category_name: 'Configuration Backup', description: 'Tampilkan & simpan konfigurasi OLT' },
  { category_name: 'Custom Commands', description: 'Perintah CLI kustom tambahan administrator' },
];

const seededWorkspacesCache = new Set();

async function ensureModelForBrand(workspaceId, brandRow, modelInfo = {}) {
  const { data: existingModels } = await supabase
    .from('olt_models')
    .select('*')
    .eq('workspace_id', workspaceId)
    .eq('brand_id', brandRow.id)
    .order('id', { ascending: true })
    .limit(1);
  if (existingModels && existingModels.length > 0) {
    return existingModels[0];
  }
  const modelName = String(modelInfo.model_name || `Default ${brandRow.name}`).trim();
  const modelCode = String(modelInfo.model_code || modelName).trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 40) || 'DEFAULT';
  const { data: created, error } = await supabase
    .from('olt_models')
    .insert({
      workspace_id: workspaceId,
      brand_id: brandRow.id,
      model_name: modelName,
      model_code: modelCode,
      firmware_version: String(modelInfo.firmware_version || 'V1.0').trim(),
      cli_access_type: modelInfo.cli_access_type || 'ssh_telnet',
      default_prompt: String(modelInfo.default_prompt || '#').trim(),
      description: String(modelInfo.description || `Model default untuk merek ${brandRow.name}`).trim(),
      status: 'active',
    })
    .select()
    .single();
  if (error) throw error;
  return created;
}

async function seedCliCommandsForBrand(workspaceId, brandRow, commandsToSeed = [], modelInfo = {}) {
  if (!brandRow || !Array.isArray(commandsToSeed) || commandsToSeed.length === 0) return 0;
  const model = await ensureModelForBrand(workspaceId, brandRow, modelInfo);
  const [{ data: cats }, { data: existingCmds }] = await Promise.all([
    supabase.from('olt_cli_categories').select('id, category_name').eq('workspace_id', workspaceId),
    supabase.from('olt_cli_commands').select('cli_command').eq('workspace_id', workspaceId).eq('brand_id', brandRow.id),
  ]);
  const catMap = new Map((cats || []).map((c) => [String(c.category_name || '').trim().toLowerCase(), c.id]));
  const fallbackCatId = catMap.get('custom commands') || (cats && cats[0] ? cats[0].id : null);
  const existingSet = new Set((existingCmds || []).map((c) => String(c.cli_command || '').trim().toLowerCase()));

  const rows = [];
  for (const cmd of commandsToSeed) {
    const syntax = String(cmd.cli_command || '').trim();
    if (!syntax || existingSet.has(syntax.toLowerCase())) continue;
    existingSet.add(syntax.toLowerCase());
    const catKey = String(cmd.category || 'Custom Commands').trim().toLowerCase();
    rows.push({
      workspace_id: workspaceId,
      brand_id: brandRow.id,
      model_id: model.id,
      category_id: catMap.get(catKey) || fallbackCatId,
      command_name: String(cmd.command_name || syntax).trim().slice(0, 120),
      cli_command: syntax,
      description: String(cmd.description || `CLI Library ${brandRow.name}`).trim(),
      parameter_schema: Array.isArray(cmd.parameter_schema)
        ? cmd.parameter_schema
        : cliLibraryDefaults.extractParamSchemaFromCli(syntax),
      required_mode: String(cmd.required_mode || 'privileged').trim(),
      timeout: Math.max(2000, parseInt(cmd.timeout || 15000, 10) || 15000),
      pagination_enabled: true,
      permission_level: 'monitoring',
      version: 1,
      status: 'active',
    });
  }
  if (rows.length === 0) return 0;
  const { error } = await supabase.from('olt_cli_commands').insert(rows);
  if (error) throw error;
  return rows.length;
}

async function ensureDefaults(workspaceId) {
  if (seededWorkspacesCache.has(workspaceId)) return;
  const [{ data: existingBrands }, { data: existingCats }] = await Promise.all([
    supabase.from('olt_brands').select('*').eq('workspace_id', workspaceId),
    supabase.from('olt_cli_categories').select('id').eq('workspace_id', workspaceId).limit(1),
  ]);

  if (!existingCats || existingCats.length === 0) {
    await supabase.from('olt_cli_categories').insert(
      DEFAULT_CLI_CATEGORIES.map((c) => ({ ...c, workspace_id: workspaceId, status: 'active' }))
    );
  }

  const brandCodeSet = new Set((existingBrands || []).map((b) => String(b.code || '').trim().toUpperCase()));
  const missingBrands = DEFAULT_BRANDS.filter((b) => !brandCodeSet.has(b.code.toUpperCase()));
  if (missingBrands.length > 0) {
    await supabase.from('olt_brands').insert(
      missingBrands.map((b) => ({ ...b, workspace_id: workspaceId, status: 'active' }))
    );
  }

  const { data: allBrands } = await supabase.from('olt_brands').select('*').eq('workspace_id', workspaceId);
  for (const brandRow of allBrands || []) {
    const preset = cliLibraryDefaults.getFixedPresetForBrand(brandRow.code || brandRow.name);
    if (preset && Array.isArray(preset.commands) && preset.commands.length > 0) {
      await seedCliCommandsForBrand(workspaceId, brandRow, preset.commands, preset.defaultModel);
    }
  }
  seededWorkspacesCache.add(workspaceId);
}

function sanitizeDevice(dev, canSeeUsername = false) {
  let username = '';
  let hasPassword = false;
  if (dev.encrypted_credentials) {
    try {
      const dec = cliEngine.decryptCredentials(dev.encrypted_credentials);
      username = canSeeUsername ? (dec.username || '') : '';
      hasPassword = Boolean(dec.password);
    } catch (_) {
      hasPassword = true;
    }
  }
  const { encrypted_credentials: _drop, ...safe } = dev;
  return {
    ...safe,
    username,
    has_password: hasPassword,
  };
}

function isMissingOltSchemaError(err) {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || err.details || '');
  return code === 'PGRST205' || code === '42P01' || /schema cache|does not exist|Could not find the table/i.test(msg);
}

// ==================== BOOTSTRAP & DASHBOARD ====================
router.get(
  '/bootstrap',
  authenticateToken,
  requirePermission('olt_cli.view'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    try {
      await ensureDefaults(wsId);

      const [brandsRes, modelsRes, fwRes, devRes, catRes, cmdRes, execLogRes, connLogRes] = await Promise.all([
        supabase.from('olt_brands').select('*').eq('workspace_id', wsId).order('name', { ascending: true }),
        supabase.from('olt_models').select('*').eq('workspace_id', wsId).order('model_name', { ascending: true }),
        supabase.from('olt_firmware_profiles').select('*').eq('workspace_id', wsId).order('id', { ascending: false }),
        supabase.from('olt_devices').select('*').eq('workspace_id', wsId).order('id', { ascending: false }),
        supabase.from('olt_cli_categories').select('*').eq('workspace_id', wsId).order('category_name', { ascending: true }),
        supabase.from('olt_cli_commands').select('*').eq('workspace_id', wsId).order('id', { ascending: false }),
        supabase.from('olt_cli_execution_logs').select('*').eq('workspace_id', wsId).order('id', { ascending: false }).limit(80),
        supabase.from('olt_connection_logs').select('*').eq('workspace_id', wsId).order('id', { ascending: false }).limit(60),
      ]);

      if (brandsRes.error) throw brandsRes.error;
      if (modelsRes.error) throw modelsRes.error;
      if (devRes.error) throw devRes.error;

    const brands = brandsRes.data || [];
    const models = modelsRes.data || [];
    const firmwareProfiles = fwRes.data || [];
    const categories = catRes.data || [];
    const commands = cmdRes.data || [];
    const canManageDevices = hasPermission(req.user, 'olt_cli.manage_devices');

    const brandMap = new Map(brands.map((b) => [Number(b.id), b.name]));
    const modelMap = new Map(models.map((m) => [Number(m.id), m.model_name]));
    const catMap = new Map(categories.map((c) => [Number(c.id), c.category_name]));

    const devices = (devRes.data || []).map((d) => ({
      ...sanitizeDevice(d, canManageDevices),
      brand_name: brandMap.get(Number(d.brand_id)) || '-',
      model_name: modelMap.get(Number(d.model_id)) || '-',
    }));

    const enrichedCommands = commands.map((c) => ({
      ...c,
      brand_name: brandMap.get(Number(c.brand_id)) || '-',
      model_name: modelMap.get(Number(c.model_id)) || '-',
      category_name: catMap.get(Number(c.category_id)) || 'Custom Commands',
    }));

    const isSuper = normalizeRole(req.user.role) === 'superadmin';
    const activeSessions = cliEngine.listUserSessions(req.user.id, isSuper);

    // Status aktual (perangkat belum terhubung = not_connected / unknown, tidak pernah dianggap online palsu)
    const uniquePops = new Set(devices.map((d) => String(d.pop_name || d.pop_id || '').trim()).filter(Boolean));
    const stats = {
      totalOlt: devices.length,
      onlineOlt: devices.filter((d) => d.status === 'online').length,
      offlineOlt: devices.filter((d) => d.status === 'offline').length,
      notConnectedOlt: devices.filter((d) => d.status === 'not_connected' || d.status === 'unknown' || !d.status).length,
      totalPop: uniquePops.size,
      totalBrands: brands.length,
      totalModels: models.length,
      totalCommands: commands.filter((c) => c.status === 'active').length,
      activeSessionsCount: activeSessions.length,
    };

    const enrichedBrands = brands.map((b) => {
      const brandCmds = commands.filter((c) => Number(c.brand_id) === Number(b.id) && c.status === 'active');
      const syncCmd = brandCmds.find((c) => /onu-rx|optical-diag|optical-info|optical-power|redaman|power/i.test(`${c.command_name} ${c.cli_command}`));
      const onuCmd = brandCmds.find((c) => /onu-info|onu info|onu state|ont info|baseinfo/i.test(`${c.command_name} ${c.cli_command}`));
      const preset = cliLibraryDefaults.getFixedPresetForBrand(b.code || b.name);
      return {
        ...b,
        cli_count: brandCmds.length,
        default_sync_cli: syncCmd?.cli_command || preset?.syncPonCli || '',
        default_onu_cli: onuCmd?.cli_command || preset?.onuListCli || '',
      };
    });

    res.json({
      brands: enrichedBrands,
      cliPresets: Object.entries(cliLibraryDefaults.FIXED_CLI_PRESETS).map(([key, val]) => ({
        key,
        label: val.label,
        syncPonCli: val.syncPonCli,
        onuListCli: val.onuListCli,
        defaultModel: val.defaultModel,
        commands: val.commands,
      })),
      models: models.map((m) => ({ ...m, brand_name: brandMap.get(Number(m.brand_id)) || '-' })),
      firmwareProfiles,
      devices,
      categories,
      commands: enrichedCommands,
      executionLogs: hasPermission(req.user, 'olt_cli.logs') ? (execLogRes.data || []) : [],
      connectionLogs: hasPermission(req.user, 'olt_cli.logs') ? (connLogRes.data || []) : [],
      activeSessions,
      stats,
    });
    } catch (err) {
      if (!isMissingOltSchemaError(err)) throw err;
      const fallbackBrands = DEFAULT_BRANDS.map((b, idx) => {
        const preset = cliLibraryDefaults.getFixedPresetForBrand(b.code || b.name);
        return {
          id: idx + 1,
          ...b,
          status: 'active',
          cli_count: preset?.commands?.length || 0,
          default_sync_cli: preset?.syncPonCli || '',
          default_onu_cli: preset?.onuListCli || '',
        };
      });
      return res.json({
        schemaMissing: true,
        schemaMessage: 'Tabel OLT Management (public.olt_brands, dll.) belum dibuat di Supabase. Jalankan migrations/004_olt_cli_management.sql dan 005_seed_zte_c320_cli_library.sql di SQL Editor Supabase.',
        brands: fallbackBrands,
        cliPresets: Object.entries(cliLibraryDefaults.FIXED_CLI_PRESETS).map(([key, val]) => ({
          key,
          label: val.label,
          syncPonCli: val.syncPonCli,
          onuListCli: val.onuListCli,
          defaultModel: val.defaultModel,
          commands: val.commands,
        })),
        models: [],
        firmwareProfiles: [],
        devices: [],
        categories: DEFAULT_CLI_CATEGORIES.map((c, idx) => ({ id: idx + 1, ...c, status: 'active' })),
        commands: [],
        executionLogs: [],
        connectionLogs: [],
        activeSessions: [],
        stats: { totalOlt: 0, onlineOlt: 0, offlineOlt: 0, notConnectedOlt: 0, totalPop: 0, totalBrands: fallbackBrands.length, totalModels: 0, totalCommands: 0, activeSessionsCount: 0 },
      });
    }
  })
);

async function applyBrandCliLibraryPayload(wsId, brandRow, cliLib) {
  if (!cliLib || typeof cliLib !== 'object') return 0;
  const cmds = [];
  const presetKey = String(cliLib.preset || '').trim().toUpperCase();
  const preset = presetKey ? cliLibraryDefaults.FIXED_CLI_PRESETS[presetKey] : null;
  const modelInfo = {
    ...(preset?.defaultModel || {}),
    ...(cliLib.default_model_name ? { model_name: String(cliLib.default_model_name).trim() } : {}),
  };

  if (preset && Array.isArray(preset.commands)) {
    cmds.push(...preset.commands);
  }
  const syncPon = String(cliLib.cli_sync_pon || '').trim();
  if (syncPon) {
    cmds.push({
      category: 'RX / TX Power',
      command_name: `Cek Redaman / Sync PON (${brandRow.name})`,
      cli_command: syncPon,
      description: `Perintah CLI Sync PON & Redaman otomatis untuk merek ${brandRow.name}`,
    });
  }
  const onuList = String(cliLib.cli_onu_list || '').trim();
  if (onuList) {
    cmds.push({
      category: 'ONU / ONT Information',
      command_name: `Daftar / Status ONU (${brandRow.name})`,
      cli_command: onuList,
      description: `Perintah CLI daftar & status ONU untuk merek ${brandRow.name}`,
    });
  }
  const extraLines = Array.isArray(cliLib.extra_commands)
    ? cliLib.extra_commands
    : String(cliLib.extra_commands || '').split(/\r?\n/);
  for (const rawLine of extraLines) {
    const line = String(rawLine || '').trim();
    if (!line) continue;
    cmds.push({
      category: 'Custom Commands',
      command_name: line.slice(0, 80),
      cli_command: line,
      description: `CLI Library kustom untuk merek ${brandRow.name}`,
    });
  }
  if (cmds.length === 0) return 0;
  return seedCliCommandsForBrand(wsId, brandRow, cmds, modelInfo);
}

// ==================== BRAND MANAGEMENT ====================
router.post(
  '/brands',
  authenticateToken,
  requirePermission('olt_cli.manage_brands'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const b = req.body || {};
    const name = String(b.name || '').trim();
    const code = String(b.code || name).trim().toUpperCase().replace(/\s+/g, '_');
    if (!name || !code) return res.status(400).json({ error: 'Nama dan kode merek wajib diisi.' });

    const { data, error } = await supabase
      .from('olt_brands')
      .insert({
        workspace_id: wsId,
        name,
        code,
        manufacturer: String(b.manufacturer || '').trim(),
        description: String(b.description || '').trim(),
        status: b.status === 'inactive' ? 'inactive' : 'active',
      })
      .select()
      .single();
    if (error) {
      if (String(error.code) === '23505') return res.status(409).json({ error: `Kode merek "${code}" sudah ada.` });
      throw error;
    }

    let cliSeededCount = 0;
    if (b.cli_library) {
      cliSeededCount = await applyBrandCliLibraryPayload(wsId, data, b.cli_library);
    } else {
      const preset = cliLibraryDefaults.getFixedPresetForBrand(code || name);
      if (preset) {
        cliSeededCount = await seedCliCommandsForBrand(wsId, data, preset.commands, preset.defaultModel);
      }
    }

    await writeActivityLog(req.user, 'olt_management', 'BRAND_CREATE', code, `Menambah merek OLT: ${name} (${cliSeededCount} CLI)`);
    res.status(201).json({ brand: data, cliSeededCount });
  })
);

router.put(
  '/brands/:id',
  authenticateToken,
  requirePermission('olt_cli.manage_brands'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const id = Number(req.params.id);
    const b = req.body || {};
    const name = String(b.name || '').trim();
    const code = String(b.code || '').trim().toUpperCase().replace(/\s+/g, '_');
    if (!name || !code) return res.status(400).json({ error: 'Nama dan kode merek wajib diisi.' });

    const { data, error } = await supabase
      .from('olt_brands')
      .update({
        name,
        code,
        manufacturer: String(b.manufacturer || '').trim(),
        description: String(b.description || '').trim(),
        status: b.status === 'inactive' ? 'inactive' : 'active',
      })
      .eq('id', id)
      .eq('workspace_id', wsId)
      .select()
      .single();
    if (error) throw error;

    let cliSeededCount = 0;
    if (b.cli_library) {
      cliSeededCount = await applyBrandCliLibraryPayload(wsId, data, b.cli_library);
    }

    res.json({ brand: data, cliSeededCount });
  })
);

router.delete(
  '/brands/:id',
  authenticateToken,
  requirePermission('olt_cli.manage_brands'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const id = Number(req.params.id);
    const [{ data: usedModels }, { data: usedDevs }] = await Promise.all([
      supabase.from('olt_models').select('id').eq('workspace_id', wsId).eq('brand_id', id).limit(1),
      supabase.from('olt_devices').select('id').eq('workspace_id', wsId).eq('brand_id', id).limit(1),
    ]);
    if ((usedModels && usedModels.length > 0) || (usedDevs && usedDevs.length > 0)) {
      return res.status(409).json({ error: 'Merek sedang digunakan oleh model atau perangkat OLT. Nonaktifkan saja atau hapus relasinya terlebih dahulu.' });
    }
    const { error } = await supabase.from('olt_brands').delete().eq('id', id).eq('workspace_id', wsId);
    if (error) throw error;
    res.json({ ok: true });
  })
);

// ==================== MODEL & FIRMWARE PROFILE MANAGEMENT ====================
router.post(
  '/models',
  authenticateToken,
  requirePermission('olt_cli.manage_brands'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const b = req.body || {};
    const brandId = Number(b.brand_id);
    const modelName = String(b.model_name || '').trim();
    const modelCode = String(b.model_code || modelName).trim().toUpperCase().replace(/\s+/g, '_');
    if (!brandId || !modelName || !modelCode) return res.status(400).json({ error: 'Merek, nama model, dan kode model wajib diisi.' });

    const { data, error } = await supabase
      .from('olt_models')
      .insert({
        workspace_id: wsId,
        brand_id: brandId,
        model_name: modelName,
        model_code: modelCode,
        firmware_version: String(b.firmware_version || '').trim(),
        cli_access_type: ['ssh', 'telnet', 'ssh_telnet'].includes(b.cli_access_type) ? b.cli_access_type : 'ssh',
        default_prompt: String(b.default_prompt || '#').trim(),
        description: String(b.description || '').trim(),
        status: b.status === 'inactive' ? 'inactive' : 'active',
      })
      .select()
      .single();
    if (error) {
      if (String(error.code) === '23505') return res.status(409).json({ error: `Kode model "${modelCode}" sudah terdaftar pada merek ini.` });
      throw error;
    }
    res.status(201).json({ model: data });
  })
);

router.put(
  '/models/:id',
  authenticateToken,
  requirePermission('olt_cli.manage_brands'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const id = Number(req.params.id);
    const b = req.body || {};
    const { data, error } = await supabase
      .from('olt_models')
      .update({
        brand_id: Number(b.brand_id),
        model_name: String(b.model_name || '').trim(),
        model_code: String(b.model_code || '').trim().toUpperCase().replace(/\s+/g, '_'),
        firmware_version: String(b.firmware_version || '').trim(),
        cli_access_type: ['ssh', 'telnet', 'ssh_telnet'].includes(b.cli_access_type) ? b.cli_access_type : 'ssh',
        default_prompt: String(b.default_prompt || '#').trim(),
        description: String(b.description || '').trim(),
        status: b.status === 'inactive' ? 'inactive' : 'active',
      })
      .eq('id', id)
      .eq('workspace_id', wsId)
      .select()
      .single();
    if (error) throw error;
    res.json({ model: data });
  })
);

router.delete(
  '/models/:id',
  authenticateToken,
  requirePermission('olt_cli.manage_brands'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const id = Number(req.params.id);
    const { data: usedDevs } = await supabase.from('olt_devices').select('id').eq('workspace_id', wsId).eq('model_id', id).limit(1);
    if (usedDevs && usedDevs.length > 0) {
      return res.status(409).json({ error: 'Model sedang digunakan oleh perangkat OLT dan tidak dapat dihapus.' });
    }
    const { error } = await supabase.from('olt_models').delete().eq('id', id).eq('workspace_id', wsId);
    if (error) throw error;
    res.json({ ok: true });
  })
);

router.post(
  '/firmware-profiles',
  authenticateToken,
  requirePermission('olt_cli.manage_brands'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const b = req.body || {};
    if (!b.model_id || !String(b.firmware_version || '').trim()) {
      return res.status(400).json({ error: 'Model dan versi firmware wajib diisi.' });
    }
    const { data, error } = await supabase
      .from('olt_firmware_profiles')
      .insert({
        workspace_id: wsId,
        model_id: Number(b.model_id),
        firmware_version: String(b.firmware_version).trim(),
        prompt_pattern: String(b.prompt_pattern || '[>#]\\s*$').trim(),
        pagination_config: b.pagination_config || { enabled: true, promptPattern: '--More--|---- More ----', continueKey: ' ' },
        compatibility_notes: String(b.compatibility_notes || '').trim(),
      })
      .select()
      .single();
    if (error) throw error;
    res.status(201).json({ firmwareProfile: data });
  })
);

router.delete(
  '/firmware-profiles/:id',
  authenticateToken,
  requirePermission('olt_cli.manage_brands'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const { error } = await supabase.from('olt_firmware_profiles').delete().eq('id', Number(req.params.id)).eq('workspace_id', wsId);
    if (error) throw error;
    res.json({ ok: true });
  })
);

// ==================== OLT DEVICE MANAGEMENT ====================
router.post(
  '/devices',
  authenticateToken,
  requirePermission('olt_cli.manage_devices'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const b = req.body || {};
    const deviceName = String(b.device_name || '').trim();
    const managementIp = String(b.management_ip || '').trim();
    const protocol = ['telnet', 'snmp'].includes(String(b.connection_protocol || '').toLowerCase()) ? String(b.connection_protocol).toLowerCase() : 'ssh';
    const port = parseInt(b.connection_port || (protocol === 'snmp' ? 161 : protocol === 'telnet' ? 23 : 22), 10);

    if (!deviceName || !b.brand_id || !b.model_id || !managementIp) {
      return res.status(400).json({ error: 'Nama OLT, Merek, Model, dan IP Management wajib diisi.' });
    }

    const encrypted = cliEngine.encryptCredentials({
      username: b.username || '',
      password: b.password || '',
      enablePassword: b.enable_password || '',
    });

    const { data, error } = await supabase
      .from('olt_devices')
      .insert({
        workspace_id: wsId,
        device_name: deviceName,
        brand_id: Number(b.brand_id),
        model_id: Number(b.model_id),
        firmware_profile_id: b.firmware_profile_id ? Number(b.firmware_profile_id) : null,
        pop_id: String(b.pop_id || '').trim(),
        pop_name: String(b.pop_name || '').trim(),
        management_ip: managementIp,
        connection_protocol: protocol,
        connection_port: Number.isFinite(port) && port > 0 ? port : (protocol === 'telnet' ? 23 : 22),
        encrypted_credentials: encrypted,
        firmware: String(b.firmware || '').trim(),
        status: 'not_connected',
        description: String(b.description || '').trim(),
      })
      .select()
      .single();
    if (error) throw error;
    await writeActivityLog(req.user, 'olt_management', 'DEVICE_CREATE', deviceName, `Menambah perangkat OLT ${deviceName} (${managementIp}:${port})`);
    res.status(201).json({ device: sanitizeDevice(data, true) });
  })
);

router.put(
  '/devices/:id',
  authenticateToken,
  requirePermission('olt_cli.manage_devices'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const id = Number(req.params.id);
    const { data: existing, error: exErr } = await supabase.from('olt_devices').select('*').eq('id', id).eq('workspace_id', wsId).maybeSingle();
    if (exErr) throw exErr;
    if (!existing) return res.status(404).json({ error: 'Perangkat OLT tidak ditemukan.' });

    const b = req.body || {};
    const protocol = ['telnet', 'snmp'].includes(String(b.connection_protocol || '').toLowerCase()) ? String(b.connection_protocol).toLowerCase() : 'ssh';
    const port = parseInt(b.connection_port || existing.connection_port, 10);

    let nextEnc = existing.encrypted_credentials;
    if (b.username !== undefined || (b.password && String(b.password).length > 0)) {
      let curCreds = { username: '', password: '', enablePassword: '' };
      try { curCreds = cliEngine.decryptCredentials(existing.encrypted_credentials); } catch (_) {}
      nextEnc = cliEngine.encryptCredentials({
        username: b.username !== undefined ? b.username : curCreds.username,
        password: (b.password && String(b.password).length > 0) ? b.password : curCreds.password,
        enablePassword: b.enable_password !== undefined ? b.enable_password : curCreds.enablePassword,
      });
    }

    const { data, error } = await supabase
      .from('olt_devices')
      .update({
        device_name: String(b.device_name || existing.device_name).trim(),
        brand_id: b.brand_id ? Number(b.brand_id) : existing.brand_id,
        model_id: b.model_id ? Number(b.model_id) : existing.model_id,
        firmware_profile_id: b.firmware_profile_id !== undefined ? (b.firmware_profile_id ? Number(b.firmware_profile_id) : null) : existing.firmware_profile_id,
        pop_id: b.pop_id !== undefined ? String(b.pop_id || '').trim() : existing.pop_id,
        pop_name: b.pop_name !== undefined ? String(b.pop_name || '').trim() : existing.pop_name,
        management_ip: String(b.management_ip || existing.management_ip).trim(),
        connection_protocol: protocol,
        connection_port: Number.isFinite(port) && port > 0 ? port : existing.connection_port,
        encrypted_credentials: nextEnc,
        firmware: b.firmware !== undefined ? String(b.firmware || '').trim() : existing.firmware,
        description: b.description !== undefined ? String(b.description || '').trim() : existing.description,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('workspace_id', wsId)
      .select()
      .single();
    if (error) throw error;
    res.json({ device: sanitizeDevice(data, true) });
  })
);

router.delete(
  '/devices/:id',
  authenticateToken,
  requirePermission('olt_cli.manage_devices'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const id = Number(req.params.id);
    const { error } = await supabase.from('olt_devices').delete().eq('id', id).eq('workspace_id', wsId);
    if (error) throw error;
    res.json({ ok: true });
  })
);

router.post(
  '/devices/:id/test-connection',
  authenticateToken,
  requirePermission('olt_cli.terminal'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const id = Number(req.params.id);
    const { data: device } = await supabase.from('olt_devices').select('*').eq('id', id).eq('workspace_id', wsId).maybeSingle();
    if (!device) return res.status(404).json({ error: 'Perangkat OLT tidak ditemukan.' });

    let fwProfile = null;
    if (device.firmware_profile_id) {
      const { data: fw } = await supabase.from('olt_firmware_profiles').select('*').eq('id', device.firmware_profile_id).maybeSingle();
      fwProfile = fw;
    }

    try {
      const result = await cliEngine.testDeviceConnection({ device, firmwareProfile: fwProfile, timeoutMs: 12000 });
      await supabase.from('olt_devices').update({
        status: 'online',
        last_connected_at: new Date().toISOString(),
        last_error: '',
        updated_at: new Date().toISOString(),
      }).eq('id', id);
      await supabase.from('olt_connection_logs').insert({
        workspace_id: wsId,
        device_id: id,
        device_name_snapshot: device.device_name,
        user_id: req.user.id || null,
        user_name_snapshot: req.user.full_name || req.user.username,
        connection_status: 'connected',
        disconnected_at: new Date().toISOString(),
      });
      res.json(result);
    } catch (err) {
      await supabase.from('olt_devices').update({
        status: 'offline',
        last_error: err.message || 'Koneksi gagal',
        updated_at: new Date().toISOString(),
      }).eq('id', id);
      await supabase.from('olt_connection_logs').insert({
        workspace_id: wsId,
        device_id: id,
        device_name_snapshot: device.device_name,
        user_id: req.user.id || null,
        user_name_snapshot: req.user.full_name || req.user.username,
        connection_status: /timeout/i.test(err.message) ? 'timeout' : 'failed',
        error_message: err.message,
      });
      res.status(502).json({ ok: false, error: err.message });
    }
  })
);

// ==================== CLI CATEGORIES & COMMAND LIBRARY ====================
router.post(
  '/categories',
  authenticateToken,
  requirePermission('olt_cli.manage_commands'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const categoryName = String(req.body?.category_name || '').trim();
    if (!categoryName) return res.status(400).json({ error: 'Nama kategori CLI wajib diisi.' });
    const { data, error } = await supabase
      .from('olt_cli_categories')
      .insert({
        workspace_id: wsId,
        category_name: categoryName,
        description: String(req.body?.description || '').trim(),
        status: 'active',
      })
      .select()
      .single();
    if (error) throw error;
    res.status(201).json({ category: data });
  })
);

router.post(
  '/commands',
  authenticateToken,
  requirePermission('olt_cli.manage_commands'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const b = req.body || {};
    // PENTING: Simpan cli_command persis sebagaimana ditulis administrator, tanpa menerjemahkan/mengubah sintaks!
    const cliCommand = String(b.cli_command ?? '');
    const commandName = String(b.command_name || '').trim();
    if (!commandName || !cliCommand.trim() || !b.brand_id || !b.model_id) {
      return res.status(400).json({ error: 'Nama command, sintaks CLI, merek, dan model wajib diisi.' });
    }

    const { data, error } = await supabase
      .from('olt_cli_commands')
      .insert({
        workspace_id: wsId,
        brand_id: Number(b.brand_id),
        model_id: Number(b.model_id),
        firmware_profile_id: b.firmware_profile_id ? Number(b.firmware_profile_id) : null,
        category_id: b.category_id ? Number(b.category_id) : null,
        command_name: commandName,
        cli_command: cliCommand,
        description: String(b.description || '').trim(),
        parameter_schema: Array.isArray(b.parameter_schema) ? b.parameter_schema : [],
        required_mode: String(b.required_mode || 'privileged').trim(),
        timeout: Math.max(2000, parseInt(b.timeout || 15000, 10) || 15000),
        pagination_enabled: b.pagination_enabled !== false,
        permission_level: ['monitoring', 'operator', 'config', 'admin'].includes(b.permission_level) ? b.permission_level : 'monitoring',
        version: 1,
        status: b.status === 'inactive' ? 'inactive' : 'active',
      })
      .select()
      .single();
    if (error) throw error;
    res.status(201).json({ command: data });
  })
);

router.put(
  '/commands/:id',
  authenticateToken,
  requirePermission('olt_cli.manage_commands'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const id = Number(req.params.id);
    const b = req.body || {};
    const { data: existing } = await supabase.from('olt_cli_commands').select('*').eq('id', id).eq('workspace_id', wsId).maybeSingle();
    if (!existing) return res.status(404).json({ error: 'Command CLI tidak ditemukan.' });

    // Jika save_as_version = true, simpan versi baru tanpa menghapus versi lama
    if (b.save_as_version) {
      await supabase.from('olt_cli_commands').update({ status: 'archived', updated_at: new Date().toISOString() }).eq('id', id);
      const { data: nextVer, error: vErr } = await supabase
        .from('olt_cli_commands')
        .insert({
          workspace_id: wsId,
          brand_id: Number(b.brand_id || existing.brand_id),
          model_id: Number(b.model_id || existing.model_id),
          firmware_profile_id: b.firmware_profile_id !== undefined ? (b.firmware_profile_id ? Number(b.firmware_profile_id) : null) : existing.firmware_profile_id,
          category_id: b.category_id !== undefined ? (b.category_id ? Number(b.category_id) : null) : existing.category_id,
          command_name: String(b.command_name || existing.command_name).trim(),
          cli_command: String(b.cli_command ?? existing.cli_command),
          description: String(b.description ?? existing.description).trim(),
          parameter_schema: Array.isArray(b.parameter_schema) ? b.parameter_schema : existing.parameter_schema,
          required_mode: String(b.required_mode || existing.required_mode).trim(),
          timeout: Math.max(2000, parseInt(b.timeout || existing.timeout, 10) || 15000),
          pagination_enabled: b.pagination_enabled !== undefined ? Boolean(b.pagination_enabled) : existing.pagination_enabled,
          permission_level: ['monitoring', 'operator', 'config', 'admin'].includes(b.permission_level) ? b.permission_level : existing.permission_level,
          version: Number(existing.version || 1) + 1,
          parent_command_id: existing.parent_command_id || existing.id,
          status: 'active',
        })
        .select()
        .single();
      if (vErr) throw vErr;
      return res.json({ command: nextVer, versioned: true });
    }

    const { data, error } = await supabase
      .from('olt_cli_commands')
      .update({
        brand_id: b.brand_id ? Number(b.brand_id) : existing.brand_id,
        model_id: b.model_id ? Number(b.model_id) : existing.model_id,
        firmware_profile_id: b.firmware_profile_id !== undefined ? (b.firmware_profile_id ? Number(b.firmware_profile_id) : null) : existing.firmware_profile_id,
        category_id: b.category_id !== undefined ? (b.category_id ? Number(b.category_id) : null) : existing.category_id,
        command_name: String(b.command_name || existing.command_name).trim(),
        cli_command: b.cli_command !== undefined ? String(b.cli_command) : existing.cli_command,
        description: b.description !== undefined ? String(b.description).trim() : existing.description,
        parameter_schema: Array.isArray(b.parameter_schema) ? b.parameter_schema : existing.parameter_schema,
        required_mode: b.required_mode !== undefined ? String(b.required_mode).trim() : existing.required_mode,
        timeout: b.timeout ? Math.max(2000, parseInt(b.timeout, 10) || 15000) : existing.timeout,
        pagination_enabled: b.pagination_enabled !== undefined ? Boolean(b.pagination_enabled) : existing.pagination_enabled,
        permission_level: ['monitoring', 'operator', 'config', 'admin'].includes(b.permission_level) ? b.permission_level : existing.permission_level,
        status: ['active', 'inactive', 'archived'].includes(b.status) ? b.status : existing.status,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('workspace_id', wsId)
      .select()
      .single();
    if (error) throw error;
    res.json({ command: data });
  })
);

router.delete(
  '/commands/:id',
  authenticateToken,
  requirePermission('olt_cli.manage_commands'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const { error } = await supabase.from('olt_cli_commands').delete().eq('id', Number(req.params.id)).eq('workspace_id', wsId);
    if (error) throw error;
    res.json({ ok: true });
  })
);

// ==================== LIVE CLI TERMINAL & EXECUTION ENGINE ====================
router.post(
  '/sessions/connect',
  authenticateToken,
  requirePermission('olt_cli.terminal'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const deviceId = Number(req.body?.device_id);
    if (!deviceId) return res.status(400).json({ error: 'Pilih perangkat OLT terlebih dahulu.' });

    const { data: device } = await supabase.from('olt_devices').select('*').eq('id', deviceId).eq('workspace_id', wsId).maybeSingle();
    if (!device) return res.status(404).json({ error: 'Perangkat OLT tidak ditemukan.' });

    let fwProfile = null;
    if (device.firmware_profile_id) {
      const { data: fw } = await supabase.from('olt_firmware_profiles').select('*').eq('id', device.firmware_profile_id).maybeSingle();
      fwProfile = fw;
    }

    try {
      const sessionInfo = await cliEngine.openSession({
        device,
        firmwareProfile: fwProfile,
        userId: req.user.id,
        timeoutMs: 15000,
      });

      await supabase.from('olt_devices').update({
        status: 'online',
        last_connected_at: new Date().toISOString(),
        last_error: '',
        updated_at: new Date().toISOString(),
      }).eq('id', deviceId);

      const { data: connLog } = await supabase.from('olt_connection_logs').insert({
        workspace_id: wsId,
        device_id: deviceId,
        device_name_snapshot: device.device_name,
        user_id: req.user.id || null,
        user_name_snapshot: req.user.full_name || req.user.username,
        connection_status: 'connected',
      }).select('id').single();

      res.json({
        ...sessionInfo,
        deviceName: device.device_name,
        managementIp: device.management_ip,
        connectionLogId: connLog?.id || null,
      });
    } catch (err) {
      await supabase.from('olt_devices').update({
        status: 'offline',
        last_error: err.message || 'Gagal terhubung',
        updated_at: new Date().toISOString(),
      }).eq('id', deviceId);

      await supabase.from('olt_connection_logs').insert({
        workspace_id: wsId,
        device_id: deviceId,
        device_name_snapshot: device.device_name,
        user_id: req.user.id || null,
        user_name_snapshot: req.user.full_name || req.user.username,
        connection_status: /timeout/i.test(err.message) ? 'timeout' : 'failed',
        error_message: err.message,
      });
      res.status(502).json({ error: err.message });
    }
  })
);

router.post(
  '/sessions/:sessionId/execute',
  authenticateToken,
  requirePermission('olt_cli.execute'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const isSuper = normalizeRole(req.user.role) === 'superadmin';
    const session = cliEngine.getSession(req.params.sessionId, req.user.id, isSuper);
    if (!session) {
      return res.status(404).json({ error: 'Sesi terminal tidak ditemukan atau sudah berakhir. Silakan Connect ulang.' });
    }

    const b = req.body || {};
    let cmdToRun = String(b.command ?? '');
    let cmdRecord = null;
    let timeoutMs = Math.max(2000, parseInt(b.timeout || 15000, 10) || 15000);
    let paginationEnabled = b.pagination_enabled !== false;

    if (b.command_id) {
      const { data: rec } = await supabase.from('olt_cli_commands').select('*').eq('id', Number(b.command_id)).eq('workspace_id', wsId).maybeSingle();
      if (!rec) return res.status(404).json({ error: 'Command library tidak ditemukan.' });
      cmdRecord = rec;
      timeoutMs = rec.timeout || timeoutMs;
      paginationEnabled = rec.pagination_enabled !== false;
      cmdToRun = cliEngine.resolveCommandTemplate(rec.cli_command, rec.parameter_schema, b.params || {});
    }

    if (!cmdToRun.trim()) return res.status(400).json({ error: 'Perintah CLI kosong.' });

    const needsConfigPerm = (cmdRecord && (cmdRecord.permission_level === 'config' || cmdRecord.permission_level === 'admin')) || cliEngine.isRiskyCommand(cmdToRun);
    if (needsConfigPerm && !hasPermission(req.user, 'olt_cli.config')) {
      await supabase.from('olt_cli_execution_logs').insert({
        workspace_id: wsId,
        device_id: session.deviceId,
        user_id: req.user.id || null,
        user_name_snapshot: req.user.full_name || req.user.username,
        command_id: cmdRecord?.id || null,
        executed_command: cmdToRun,
        execution_status: 'blocked',
        error_message: 'Izin olt_cli.config diperlukan untuk perintah konfigurasi/berisiko.',
      });
      return res.status(403).json({ error: 'Akses ditolak: Anda tidak memiliki izin menjalankan perintah konfigurasi/berisiko (olt_cli.config).' });
    }

    const { data: dev } = await supabase.from('olt_devices').select('device_name').eq('id', session.deviceId).maybeSingle();

    try {
      const result = await session.execute(cmdToRun, timeoutMs, paginationEnabled);
      await supabase.from('olt_cli_execution_logs').insert({
        workspace_id: wsId,
        device_id: session.deviceId,
        device_name_snapshot: dev?.device_name || '',
        user_id: req.user.id || null,
        user_name_snapshot: req.user.full_name || req.user.username,
        command_id: cmdRecord?.id || null,
        executed_command: cmdToRun,
        execution_status: 'success',
        output: result.output,
        execution_duration: result.durationMs,
      });
      res.json({
        executed_command: cmdToRun,
        output: result.output,
        prompt: result.prompt,
        durationMs: result.durationMs,
        executedAt: new Date().toISOString(),
      });
    } catch (err) {
      await supabase.from('olt_cli_execution_logs').insert({
        workspace_id: wsId,
        device_id: session.deviceId,
        device_name_snapshot: dev?.device_name || '',
        user_id: req.user.id || null,
        user_name_snapshot: req.user.full_name || req.user.username,
        command_id: cmdRecord?.id || null,
        executed_command: cmdToRun,
        execution_status: /timeout/i.test(err.message) ? 'timeout' : 'error',
        error_message: err.message,
      });
      res.status(502).json({ error: err.message });
    }
  })
);

router.post(
  '/sessions/:sessionId/disconnect',
  authenticateToken,
  requirePermission('olt_cli.terminal'),
  asyncHandler(async (req, res) => {
    const closed = cliEngine.closeSession(req.params.sessionId);
    if (req.body?.connectionLogId) {
      await supabase.from('olt_connection_logs').update({
        connection_status: 'disconnected',
        disconnected_at: new Date().toISOString(),
      }).eq('id', Number(req.body.connectionLogId));
    }
    res.json({ ok: true, closed });
  })
);

// ==================== CLI COMMAND TESTER ====================
router.post(
  '/tester/run',
  authenticateToken,
  requirePermission('olt_cli.manage_commands'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const b = req.body || {};
    const deviceId = Number(b.device_id);
    if (!deviceId) return res.status(400).json({ error: 'Pilih perangkat OLT untuk pengujian.' });

    const cmdToRun = cliEngine.resolveCommandTemplate(b.cli_command, b.parameter_schema || [], b.params || {});
    const { data: device } = await supabase.from('olt_devices').select('*').eq('id', deviceId).eq('workspace_id', wsId).maybeSingle();
    if (!device) return res.status(404).json({ error: 'Perangkat OLT tidak ditemukan.' });

    let fwProfile = null;
    if (device.firmware_profile_id) {
      const { data: fw } = await supabase.from('olt_firmware_profiles').select('*').eq('id', device.firmware_profile_id).maybeSingle();
      fwProfile = fw;
    }

    let opened = null;
    try {
      opened = await cliEngine.openSession({ device, firmwareProfile: fwProfile, userId: `tester_${req.user.id}`, timeoutMs: 12000 });
      const sess = cliEngine.getSession(opened.sessionId, `tester_${req.user.id}`, true);
      const result = await sess.execute(cmdToRun, Number(b.timeout || 15000), b.pagination_enabled !== false);
      cliEngine.closeSession(opened.sessionId);

      await supabase.from('olt_cli_execution_logs').insert({
        workspace_id: wsId,
        device_id: deviceId,
        device_name_snapshot: device.device_name,
        user_id: req.user.id || null,
        user_name_snapshot: req.user.full_name || req.user.username,
        executed_command: cmdToRun,
        execution_status: 'success',
        output: result.output,
        execution_duration: result.durationMs,
      });

      res.json({
        ok: true,
        deviceName: device.device_name,
        executed_command: cmdToRun,
        output: result.output,
        prompt: result.prompt,
        durationMs: result.durationMs,
        testedAt: new Date().toISOString(),
      });
    } catch (err) {
      if (opened?.sessionId) cliEngine.closeSession(opened.sessionId);
      await supabase.from('olt_cli_execution_logs').insert({
        workspace_id: wsId,
        device_id: deviceId,
        device_name_snapshot: device.device_name,
        user_id: req.user.id || null,
        user_name_snapshot: req.user.full_name || req.user.username,
        executed_command: cmdToRun,
        execution_status: 'error',
        error_message: err.message,
      });
      res.status(502).json({ ok: false, error: err.message });
    }
  })
);

// ==================== 5-STAGE OLT SYNC & CONFIG PIPELINE ====================
async function resolvePipelineDevice(body = {}, wsId) {
  if (body.device_id) {
    const { data: dev } = await supabase
      .from('olt_devices')
      .select('*')
      .eq('id', Number(body.device_id))
      .eq('workspace_id', wsId)
      .maybeSingle();
    if (!dev) throw Object.assign(new Error('Perangkat OLT tidak ditemukan.'), { statusCode: 404 });
    let fwProfile = null;
    if (dev.firmware_profile_id) {
      const { data: fw } = await supabase.from('olt_firmware_profiles').select('*').eq('id', dev.firmware_profile_id).maybeSingle();
      fwProfile = fw;
    }
    return { device: dev, firmwareProfile: fwProfile, plainCredentials: null };
  }
  const ip = String(body.management_ip || '').trim();
  if (!ip) throw Object.assign(new Error('IP Address OLT wajib diisi.'), { statusCode: 400 });
  const proto = String(body.connection_protocol || 'telnet').toLowerCase() === 'ssh' ? 'ssh' : 'telnet';
  const port = parseInt(body.connection_port || (proto === 'ssh' ? 22 : 23), 10);
  return {
    device: {
      id: `pipeline_${ip}`,
      device_name: String(body.device_name || ip).trim(),
      brand_id: body.brand_id ? Number(body.brand_id) : null,
      model_id: body.model_id ? Number(body.model_id) : null,
      management_ip: ip,
      connection_protocol: proto,
      connection_port: Number.isFinite(port) ? port : (proto === 'ssh' ? 22 : 23),
    },
    firmwareProfile: null,
    plainCredentials: {
      username: String(body.username || '').trim(),
      password: String(body.password || ''),
    },
  };
}

// Stage 2: OLT Detection (Vendor, Model, Firmware, Slot/Card & Kondisi Perangkat)
router.post(
  '/pipeline/detect',
  authenticateToken,
  requirePermission('olt_cli.terminal'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const { device, firmwareProfile, plainCredentials } = await resolvePipelineDevice(req.body || {}, wsId);
    const started = Date.now();
    const isVercel = Boolean(process.env.VERCEL);
    const deadline = started + (isVercel ? 8200 : 16000);
    let opened = null;
    try {
      const proto = String(device.connection_protocol || '').toLowerCase();
      if (proto === 'snmp') {
        const community = String(plainCredentials?.password || plainCredentials?.username || req.body?.community || 'public').trim() || 'public';
        const snmpRes = await snmpClient.syncOltViaSnmp({
          brand: req.body?.brand_name || '',
          host: device.management_ip,
          port: Number(device.connection_port || 161) || 161,
          community,
          timeoutMs: isVercel ? 6000 : 10000,
        });
        return res.json({
          ok: true,
          condition: 'Online / Siap (SNMP)',
          latencyMs: snmpRes.latencyMs || (Date.now() - started),
          prompt: `SNMP (${snmpRes.sysName || 'OK'})`,
          detectedVendor: req.body?.brand_name || (/hsgq/i.test(snmpRes.sysDescr || '') ? 'HSGQ' : 'SNMP'),
          detectedModel: req.body?.model_name || snmpRes.sysName || 'SNMP Device',
          detectedFirmware: 'SNMP v2c',
          detectedSlots: [],
          rawOutput: `${snmpRes.sysDescr || ''}\n${snmpRes.reason || ''}`.trim(),
        });
      }
      opened = await cliEngine.openSession({
        device,
        firmwareProfile,
        userId: `detect_${req.user.id}`,
        timeoutMs: isVercel ? 4500 : 9000,
        plainCredentials,
      });
      const sess = cliEngine.getSession(opened.sessionId, `detect_${req.user.id}`, true);
      const remAfterOpen = deadline - Date.now();
      if (remAfterOpen >= 1500) {
        try { await sess.execute('terminal length 0', Math.min(1800, remAfterOpen), false); } catch (_) {}
      }

      const probeOutputs = [opened.banner || ''];
      for (const probeCmd of ['show version', 'show card']) {
        const rem = deadline - Date.now();
        if (rem < 1200) break;
        try {
          const r = await sess.execute(probeCmd, Math.min(2800, rem), false);
          if (r?.output) probeOutputs.push(r.output);
        } catch (_) {}
      }
      cliEngine.closeSession(opened.sessionId);

      const combined = probeOutputs.join('\n');
      const detected = cliEngine.parseOltDetectionOutput(combined, req.body?.brand_name || '', req.body?.model_name || '');
      const durationMs = Date.now() - started;

      if (req.body?.device_id) {
        await supabase.from('olt_devices').update({
          status: 'online',
          firmware: detected.firmware !== 'Unknown' ? detected.firmware : device.firmware,
          last_connected_at: new Date().toISOString(),
          last_error: '',
          updated_at: new Date().toISOString(),
        }).eq('id', Number(req.body.device_id));
      }

      res.json({
        ok: true,
        condition: 'Online / Siap',
        latencyMs: durationMs,
        prompt: opened.prompt || '#',
        detectedVendor: detected.vendor,
        detectedModel: detected.model,
        detectedFirmware: detected.firmware,
        detectedSlots: detected.detectedSlots,
        rawOutput: combined.slice(0, 3000),
      });
    } catch (err) {
      if (opened?.sessionId) cliEngine.closeSession(opened.sessionId);
      const portNum = Number(device?.connection_port || 0);
      if (/ECONNREFUSED|ETIMEDOUT/i.test(String(err?.message || '')) && portNum > 0 && portNum !== 22 && portNum !== 23) {
        try {
          const community = String(plainCredentials?.password || plainCredentials?.username || req.body?.community || 'public').trim() || 'public';
          const snmpRes = await snmpClient.syncOltViaSnmp({
            brand: req.body?.brand_name || '',
            host: device.management_ip,
            port: portNum,
            community,
            timeoutMs: 3500,
          });
          if (snmpRes && snmpRes.online) {
            return res.json({
              ok: true,
              condition: 'Online / Siap (Auto SNMP)',
              latencyMs: snmpRes.latencyMs || (Date.now() - started),
              prompt: `SNMP (${snmpRes.sysName || 'OK'})`,
              detectedVendor: req.body?.brand_name || 'HSGQ',
              detectedModel: req.body?.model_name || snmpRes.sysName || 'SNMP Device',
              detectedFirmware: 'SNMP v2c',
              detectedSlots: [],
              rawOutput: `${snmpRes.sysDescr || ''}\n${snmpRes.reason || ''}`.trim(),
            });
          }
        } catch (_) {}
      }
      if (req.body?.device_id) {
        await supabase.from('olt_devices').update({
          status: 'offline',
          last_error: err.message,
          updated_at: new Date().toISOString(),
        }).eq('id', Number(req.body.device_id));
      }
      res.status(502).json({ ok: false, condition: 'Offline / Gagal Terhubung', error: err.message });
    }
  })
);

// Stage 3: Configuration Engine (Membuat konfigurasi/perintah sesuai template & kebutuhan)
router.post(
  '/pipeline/generate',
  authenticateToken,
  requirePermission('olt_cli.view'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const b = req.body || {};
    const brandId = b.brand_id ? Number(b.brand_id) : null;
    const modelId = b.model_id ? Number(b.model_id) : null;
    const params = b.params || {};
    const mode = String(b.mode || 'sync_pon_rx');

    let q = supabase.from('olt_cli_commands').select('*').eq('workspace_id', wsId).eq('status', 'active');
    if (brandId) q = q.eq('brand_id', brandId);
    if (modelId) q = q.eq('model_id', modelId);
    const { data: libCmds } = await q.order('id', { ascending: true });

    const generated = [];
    if (zteFoundation.ZTE_TEMPLATES[mode]) {
      const built = zteFoundation.buildZteCliBlock(mode, params);
      built.commands.forEach((cmdStr, idx) => {
        generated.push({
          command_id: null,
          command_name: `${built.name} (#${idx + 1})`,
          cli_command: cmdStr,
          resolved_command: cmdStr,
          permission_level: built.risky ? 'config' : 'monitoring',
          is_risky: cliEngine.isRiskyCommand(cmdStr),
        });
      });
      return res.json({
        ok: true,
        mode,
        templateName: built.name,
        commands: generated,
        availableLibraryCount: (libCmds || []).length,
      });
    }

    const fillParams = (tpl, schema = []) => {
      try {
        return cliEngine.resolveCommandTemplate(tpl, schema, params);
      } catch (_) {
        let out = String(tpl || '');
        Object.entries(params).forEach(([k, v]) => {
          if (v !== undefined && v !== '') out = out.replace(new RegExp(`\\{${k}\\}`, 'gi'), String(v));
        });
        return out;
      }
    };

    if (Array.isArray(b.command_ids) && b.command_ids.length > 0 && Array.isArray(libCmds)) {
      const idSet = new Set(b.command_ids.map((x) => Number(x)));
      libCmds.filter((c) => idSet.has(Number(c.id))).forEach((c) => {
        const resolved = fillParams(c.cli_command, c.parameter_schema);
        generated.push({
          command_id: c.id,
          command_name: c.command_name,
          cli_command: c.cli_command,
          resolved_command: resolved,
          permission_level: c.permission_level,
          is_risky: cliEngine.isRiskyCommand(resolved),
        });
      });
    } else if (Array.isArray(libCmds) && libCmds.length > 0) {
      const wantedRe = mode === 'sync_pon_rx'
        ? /onu-rx|baseinfo|onu\s+state|optical|redaman|description/i
        : mode === 'vlan_interconnection'
        ? /vlan|interface|tcont|dba/i
        : /show/i;
      const picked = libCmds.filter((c) => wantedRe.test(`${c.command_name} ${c.cli_command}`)).slice(0, 4);
      const source = picked.length > 0 ? picked : libCmds.slice(0, 3);
      source.forEach((c) => {
        const resolved = fillParams(c.cli_command, c.parameter_schema);
        generated.push({
          command_id: c.id,
          command_name: c.command_name,
          cli_command: c.cli_command,
          resolved_command: resolved,
          permission_level: c.permission_level,
          is_risky: cliEngine.isRiskyCommand(resolved),
        });
      });
    }

    res.json({
      ok: true,
      mode,
      commands: generated,
      availableLibraryCount: (libCmds || []).length,
    });
  })
);

// Stage 4: CLI Validation (Memeriksa sintaks, parameter, VLAN, interface & kompatibilitas)
router.post(
  '/pipeline/validate',
  authenticateToken,
  requirePermission('olt_cli.execute'),
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const commands = Array.isArray(b.commands) ? b.commands : [];
    const params = b.params || {};
    const detectedSlots = Array.isArray(b.detectedSlots) ? b.detectedSlots : [];
    const canConfig = hasPermission(req.user, 'olt_cli.config');
    const report = cliEngine.validateCliPlan({ commands, params, detectedSlots, canConfig });
    res.json(report);
  })
);

// Stage 5: Execution & Verification (Wajib persetujuan operator + verifikasi hasil nyata)
router.post(
  '/pipeline/execute',
  authenticateToken,
  requirePermission('olt_cli.execute'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const b = req.body || {};
    if (b.operator_approved !== true) {
      return res.status(400).json({ error: 'Persetujuan operator wajib dicentang sebelum eksekusi perintah ke perangkat OLT.' });
    }
    const commands = Array.isArray(b.commands) ? b.commands.map((c) => String(c || '').trim()).filter(Boolean) : [];
    if (commands.length === 0) {
      return res.status(400).json({ error: 'Daftar perintah CLI kosong.' });
    }

    const canConfig = hasPermission(req.user, 'olt_cli.config');
    const valReport = cliEngine.validateCliPlan({ commands, params: b.params || {}, detectedSlots: b.detectedSlots || [], canConfig });
    if (!valReport.valid) {
      return res.status(400).json({ error: valReport.errors.join(' | '), validation: valReport });
    }

    const { device, firmwareProfile, plainCredentials } = await resolvePipelineDevice(b, wsId);
    let opened = null;
    const results = [];
    const allOutputs = [];
    let allVerified = true;

    const isVercel = Boolean(process.env.VERCEL);
    const deadline = Date.now() + (isVercel ? 8500 : 45000);
    try {
      opened = await cliEngine.openSession({
        device,
        firmwareProfile,
        userId: `pipe_${req.user.id}`,
        timeoutMs: isVercel ? 4500 : 12000,
        plainCredentials,
      });
      const sess = cliEngine.getSession(opened.sessionId, `pipe_${req.user.id}`, true);
      const remInit = deadline - Date.now();
      if (remInit >= 1500) {
        try { await sess.execute('terminal length 0', Math.min(1800, remInit), false); } catch (_) {}
      }

      for (const cmd of commands) {
        const rem = deadline - Date.now();
        if (rem < 1200) {
          results.push({ command: cmd, status: 'warning', durationMs: 0, output: 'Batas waktu eksekusi server tercapai.' });
          allVerified = false;
          continue;
        }
        try {
          const r = await sess.execute(cmd, Math.min(isVercel ? 3500 : 15000, rem), true);
          const out = r?.output || '';
          allOutputs.push(out);
          const hasDeviceErr = /(%Code|% Invalid|Unknown command|Error:|Syntax error)/i.test(out);
          if (hasDeviceErr) allVerified = false;
          results.push({
            command: cmd,
            status: hasDeviceErr ? 'warning' : 'success',
            durationMs: r?.durationMs || 0,
            output: out,
          });
          await supabase.from('olt_cli_execution_logs').insert({
            workspace_id: wsId,
            device_id: b.device_id ? Number(b.device_id) : null,
            device_name_snapshot: device.device_name,
            user_id: req.user.id || null,
            user_name_snapshot: req.user.full_name || req.user.username,
            executed_command: cmd,
            execution_status: hasDeviceErr ? 'error' : 'success',
            output: out,
            execution_duration: r?.durationMs || 0,
          });
        } catch (cmdErr) {
          allVerified = false;
          results.push({ command: cmd, status: 'error', durationMs: 0, output: '', error: cmdErr.message });
        }
      }

      cliEngine.closeSession(opened.sessionId);
      const parsedOnus = oltService.parseVendorOnusFromCli(allOutputs.join('\n'), parseInt(b.ponCount || 8, 10) || 8) || [];
      res.json({
        ok: true,
        verified: allVerified,
        deviceName: device.device_name,
        results,
        parsedOnus,
        executedAt: new Date().toISOString(),
      });
    } catch (err) {
      if (opened?.sessionId) cliEngine.closeSession(opened.sessionId);
      res.status(502).json({ ok: false, verified: false, error: err.message, results });
    }
  })
);

module.exports = router;
