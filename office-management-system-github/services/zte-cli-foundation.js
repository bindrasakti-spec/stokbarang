'use strict';

/**
 * Fondasi CLI OLT ZTE (berdasarkan ZXA10 C320 Configuration Manual CLI V1.2.5)
 * Menyediakan definisi mode/prompt CLI, pola interface, dan template konfigurasi
 * GPON, EPON, VLAN, Uplink, dan Diagnostik untuk Configuration Engine.
 */

const ZTE_CLI_MODES = {
  operator: { promptExample: 'ZXAN>', enterCmd: '', exitCmd: 'quit' },
  privileged: { promptExample: 'ZXAN#', enterCmd: 'enable', exitCmd: 'disable' },
  global_config: { promptExample: 'ZXAN(config)#', enterCmd: 'configure terminal', exitCmd: 'exit' },
  interface: { promptExample: 'ZXAN(config-if)#', enterCmd: 'interface {IF_NAME}', exitCmd: 'exit' },
  gpon: { promptExample: 'ZXAN(config-gpon)#', enterCmd: 'gpon', exitCmd: 'exit' },
  pon: { promptExample: 'ZXAN(config-pon)#', enterCmd: 'pon', exitCmd: 'exit' },
  epon: { promptExample: 'ZXAN(config-epon)#', enterCmd: 'epon', exitCmd: 'exit' },
  gpon_onu_mng: { promptExample: 'ZXAN(gpon-onu-mng)#', enterCmd: 'pon-onu-mng gpon-onu_{FRAME}/{SLOT}/{PON}:{ONU_ID}', exitCmd: 'end' },
  epon_onu_mng: { promptExample: 'ZXAN(epon-onu-mng)#', enterCmd: 'pon-onu-mng epon-onu_{FRAME}/{SLOT}/{PON}:{ONU_ID}', exitCmd: 'end' },
  vlan: { promptExample: 'ZXAN(config-vlan)#', enterCmd: 'vlan {VLAN}', exitCmd: 'exit' },
};

const ZTE_PROMPT_REGEX = /^ZXAN(?:\([a-z0-9_-]+\))?[>#]\s*$/i;

const ZTE_TEMPLATES = {
  gpon_sync_pon_rx: {
    key: 'gpon_sync_pon_rx',
    name: 'GPON: Cek Redaman RX, Status & Deskripsi ONU per PON',
    mode: 'privileged',
    risky: false,
    commands: [
      'show pon power onu-rx gpon-olt_{FRAME}/{SLOT}/{PON}',
      'show gpon onu state gpon-olt_{FRAME}/{SLOT}/{PON}',
      'show gpon onu baseinfo gpon-olt_{FRAME}/{SLOT}/{PON}',
      'show interface description | include gpon-onu_{FRAME}/{SLOT}/{PON}:',
    ],
  },
  gpon_register_broadband: {
    key: 'gpon_register_broadband',
    name: 'GPON: Registrasi ONU Baru + Layanan Internet Broadband (Non-Profile)',
    mode: 'global_config',
    risky: true,
    commands: [
      'configure terminal',
      'interface gpon-olt_{FRAME}/{SLOT}/{PON}',
      'onu {ONU_ID} type {ONU_TYPE} sn {SN}',
      'exit',
      'interface gpon-onu_{FRAME}/{SLOT}/{PON}:{ONU_ID}',
      'name {ONU_NAME}',
      'description {ONU_NAME}',
      'tcont 1 name T1 profile {TCONT_PROFILE}',
      'gemport 1 name gemport1 unicast tcont 1',
      'service-port 1 vport 1 user-vlan {VLAN} vlan {VLAN}',
      'exit',
      'pon-onu-mng gpon-onu_{FRAME}/{SLOT}/{PON}:{ONU_ID}',
      'service HSI type internet gemport 1 cos 0 vlan {VLAN}',
      'vlan port eth_0/1 mode tag vlan {VLAN} priority 0',
      'end',
    ],
  },
  gpon_register_profile: {
    key: 'gpon_register_profile',
    name: 'GPON: Registrasi ONU Baru (Profile Mode: Line + Remote Profile)',
    mode: 'global_config',
    risky: true,
    commands: [
      'configure terminal',
      'interface gpon-olt_{FRAME}/{SLOT}/{PON}',
      'onu {ONU_ID} type {ONU_TYPE} sn {SN}',
      'onu {ONU_ID} profile line {LINE_PROFILE}',
      'onu {ONU_ID} profile remote {REMOTE_PROFILE}',
      'exit',
      'interface gpon-onu_{FRAME}/{SLOT}/{PON}:{ONU_ID}',
      'name {ONU_NAME}',
      'description {ONU_NAME}',
      'service-port 1 vport 1 user-vlan {VLAN} vlan {VLAN}',
      'end',
    ],
  },
  epon_register_broadband: {
    key: 'epon_register_broadband',
    name: 'EPON: Registrasi ONU Baru + SLA Profile + Layanan Broadband',
    mode: 'global_config',
    risky: true,
    commands: [
      'configure terminal',
      'interface epon-olt_{FRAME}/{SLOT}/{PON}',
      'onu {ONU_ID} type {ONU_TYPE} mac {MAC}',
      'exit',
      'interface epon-onu_{FRAME}/{SLOT}/{PON}:{ONU_ID}',
      'admin enable',
      'sla-profile {SLA_PROFILE}',
      'service-port 1 user-vlan {VLAN} vlan {VLAN}',
      'exit',
      'pon-onu-mng epon-onu_{FRAME}/{SLOT}/{PON}:{ONU_ID}',
      'vlan port eth_0/1 mode tag vlan {VLAN} priority 0',
      'end',
    ],
  },
  uplink_vlan_interconnection: {
    key: 'uplink_vlan_interconnection',
    name: 'VLAN & Uplink: Cek & Tambah Tag VLAN pada Port Uplink GEI',
    mode: 'global_config',
    risky: true,
    commands: [
      'configure terminal',
      'interface {UPLINK_IF}',
      'switchport vlan {VLAN} tag',
      'exit',
      'show vlan port {UPLINK_IF}',
    ],
  },
  diagnostic_health: {
    key: 'diagnostic_health',
    name: 'Diagnostik Chassis: Card, Fan, Clock, SSH & Uncfg ONU',
    mode: 'privileged',
    risky: false,
    commands: [
      'show version',
      'show card',
      'show fan',
      'show gpon onu uncfg',
      'show alarm active',
    ],
  },
};

const DEFAULT_ZTE_PARAMS = {
  FRAME: '1',
  SLOT: '1',
  PON: '1',
  ONU_ID: '1',
  ONU_TYPE: 'ZTEG-F620',
  ONU_NAME: 'Pelanggan_Baru',
  SN: 'ZTEG00000001',
  MAC: '0000.0000.0001',
  TCONT_PROFILE: '10M',
  LINE_PROFILE: 'line-ftth',
  REMOTE_PROFILE: 'remote-ftth',
  SLA_PROFILE: '10M',
  VLAN: '100',
  UPLINK_IF: 'gei_1/3/1',
};

function buildZteCliBlock(templateKey, rawParams = {}) {
  const tpl = ZTE_TEMPLATES[templateKey];
  if (!tpl) {
    throw new Error(`Template CLI ZTE "${templateKey}" tidak ditemukan.`);
  }
  const merged = { ...DEFAULT_ZTE_PARAMS };
  Object.entries(rawParams || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      merged[String(k).toUpperCase()] = String(v).trim();
    }
  });

  const resolvedCommands = tpl.commands.map((line) => {
    let out = line;
    Object.entries(merged).forEach(([k, v]) => {
      out = out.replace(new RegExp(`\\{${k}\\}`, 'gi'), String(v));
    });
    return out;
  });

  return {
    key: tpl.key,
    name: tpl.name,
    mode: tpl.mode,
    risky: tpl.risky,
    commands: resolvedCommands,
    params: merged,
  };
}

module.exports = {
  ZTE_CLI_MODES,
  ZTE_PROMPT_REGEX,
  ZTE_TEMPLATES,
  DEFAULT_ZTE_PARAMS,
  buildZteCliBlock,
};
