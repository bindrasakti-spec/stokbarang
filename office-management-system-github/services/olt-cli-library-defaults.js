'use strict';

/**
 * Default / Fixed CLI Library per OLT Brand.
 * Berisi perintah CLI yang sudah teruji untuk ZTE C320 (V1.2.5), HSGQ,
 * C-DATA, VSOL, Hioso, Huawei, dan Fiberhome agar otomatis tersedia
 * di CLI Library dan langsung tertanam saat memilih brand/merk OLT.
 */

const FIXED_CLI_PRESETS = {
  ZTE: {
    label: 'ZTE GPON (ZXA10 C320 V1.2.5)',
    defaultModel: {
      model_name: 'ZXA10 C320',
      model_code: 'C320',
      firmware_version: 'V1.2.5',
      cli_access_type: 'ssh_telnet',
      default_prompt: 'ZXAN#',
      description: 'ZTE ZXA10 C320 GPON/EPON OLT (V1.2.5)',
    },
    syncPonCli: 'show pon power onu-rx gpon-olt_{FRAME}/{SLOT}/{PON}',
    onuListCli: 'show gpon onu state gpon-olt_{FRAME}/{SLOT}/{PON}',
    commands: [
      {
        category: 'RX / TX Power',
        command_name: 'Cek Redaman RX Semua ONU per PON',
        cli_command: 'show pon power onu-rx gpon-olt_{FRAME}/{SLOT}/{PON}',
        description: 'Menampilkan redaman RX optik (dBm) seluruh ONU pada 1 port PON ZTE C320',
        parameter_schema: [
          { name: 'FRAME', type: 'number', default: '1', required: true },
          { name: 'SLOT', type: 'number', default: '2', required: true },
          { name: 'PON', type: 'number', default: '1', required: true },
        ],
      },
      {
        category: 'RX / TX Power',
        command_name: 'Cek Redaman TX Semua ONU per PON',
        cli_command: 'show pon power onu-tx gpon-olt_{FRAME}/{SLOT}/{PON}',
        description: 'Menampilkan daya TX optik (dBm) seluruh ONU pada 1 port PON',
        parameter_schema: [
          { name: 'FRAME', type: 'number', default: '1', required: true },
          { name: 'SLOT', type: 'number', default: '2', required: true },
          { name: 'PON', type: 'number', default: '1', required: true },
        ],
      },
      {
        category: 'RX / TX Power',
        command_name: 'Cek Redaman OLT RX per PON',
        cli_command: 'show pon power olt-rx gpon-olt_{FRAME}/{SLOT}/{PON}',
        description: 'Menampilkan daya terima OLT dari seluruh ONU pada 1 port PON',
        parameter_schema: [
          { name: 'FRAME', type: 'number', default: '1', required: true },
          { name: 'SLOT', type: 'number', default: '2', required: true },
          { name: 'PON', type: 'number', default: '1', required: true },
        ],
      },
      {
        category: 'Optical Power',
        command_name: 'Cek Attenuation (Redaman) per PON',
        cli_command: 'show pon power attenuation gpon-olt_{FRAME}/{SLOT}/{PON}',
        description: 'Menampilkan total redaman upstream/downstream per port PON',
        parameter_schema: [
          { name: 'FRAME', type: 'number', default: '1', required: true },
          { name: 'SLOT', type: 'number', default: '2', required: true },
          { name: 'PON', type: 'number', default: '1', required: true },
        ],
      },
      {
        category: 'ONU Status',
        command_name: 'Status Semua ONU per PON',
        cli_command: 'show gpon onu state gpon-olt_{FRAME}/{SLOT}/{PON}',
        description: 'Menampilkan status working/offline/LOS/DyingGasp semua ONU di port PON',
        parameter_schema: [
          { name: 'FRAME', type: 'number', default: '1', required: true },
          { name: 'SLOT', type: 'number', default: '2', required: true },
          { name: 'PON', type: 'number', default: '1', required: true },
        ],
      },
      {
        category: 'ONU / ONT Information',
        command_name: 'Daftar ONU & SN per PON (BaseInfo)',
        cli_command: 'show gpon onu baseinfo gpon-olt_{FRAME}/{SLOT}/{PON}',
        description: 'Menampilkan tipe ONU, Serial Number, dan nama pelanggan per port PON',
        parameter_schema: [
          { name: 'FRAME', type: 'number', default: '1', required: true },
          { name: 'SLOT', type: 'number', default: '2', required: true },
          { name: 'PON', type: 'number', default: '1', required: true },
        ],
      },
      {
        category: 'ONU / ONT Information',
        command_name: 'Detail Informasi 1 ONU',
        cli_command: 'show gpon onu detail-info gpon-onu_{FRAME}/{SLOT}/{PON}:{ONU_ID}',
        description: 'Menampilkan detail lengkap 1 ONU (nama, jarak, uptime, log offline)',
        parameter_schema: [
          { name: 'FRAME', type: 'number', default: '1', required: true },
          { name: 'SLOT', type: 'number', default: '2', required: true },
          { name: 'PON', type: 'number', default: '1', required: true },
          { name: 'ONU_ID', type: 'number', default: '1', required: true },
        ],
      },
      {
        category: 'ONU Registration',
        command_name: 'Cek ONU Baru Belum Terdaftar (Uncfg)',
        cli_command: 'show gpon onu uncfg',
        description: 'Menampilkan seluruh ONU baru (autofind) di semua port PON',
        parameter_schema: [],
      },
      {
        category: 'Device Information',
        command_name: 'Status Card / Slot Board OLT',
        cli_command: 'show card',
        description: 'Menampilkan daftar slot board (GTGO/GTGH/ETGO/SMXA) beserta statusnya',
        parameter_schema: [],
      },
      {
        category: 'VLAN Configuration',
        command_name: 'Cek VLAN Port Uplink / Smartgroup',
        cli_command: 'show vlan port {PORT}',
        description: 'Menampilkan konfigurasi VLAN tagged/untagged pada port uplink (mis. gei_1/3/1)',
        parameter_schema: [{ name: 'PORT', type: 'text', default: 'gei_1/3/1', required: true }],
      },
      {
        category: 'ONU / ONT Information',
        command_name: 'Daftar Tipe ONU GPON',
        cli_command: 'show onu-type gpon',
        description: 'Menampilkan tipe ONU GPON bawaan/kustom (F601, F620, F660, dll.)',
        parameter_schema: [],
      },
      {
        category: 'ONU / ONT Information',
        command_name: 'Daftar Tipe ONU EPON',
        cli_command: 'show onu-type epon',
        description: 'Menampilkan tipe ONU EPON pada ZXA10 C320',
        parameter_schema: [],
      },
    ],
  },
  HSGQ: {
    label: 'HSGQ (EPON / GPON)',
    defaultModel: {
      model_name: 'HSGQ-XE08ID',
      model_code: 'XE08ID',
      firmware_version: 'V2.x',
      cli_access_type: 'ssh_telnet',
      default_prompt: '#',
      description: 'OLT HSGQ EPON/GPON 4/8/16 PON',
    },
    syncPonCli: 'show onu-info all',
    onuListCli: 'show onu-info all',
    commands: [
      {
        category: 'RX / TX Power',
        command_name: 'Cek Redaman & Optical Diag per PON',
        cli_command: 'show optical-diag {PON}',
        description: 'Menampilkan redaman RX/TX seluruh ONU pada port PON HSGQ',
        parameter_schema: [{ name: 'PON', type: 'number', default: '1', required: true }],
      },
      {
        category: 'ONU / ONT Information',
        command_name: 'Daftar Semua ONU (EPON/GPON)',
        cli_command: 'show onu-info all',
        description: 'Menampilkan seluruh daftar ONU, MAC/SN, dan status pada HSGQ',
        parameter_schema: [],
      },
      {
        category: 'ONU / ONT Information',
        command_name: 'Daftar Semua ONU (Varian Info)',
        cli_command: 'show onu info all',
        description: 'Varian perintah daftar ONU untuk firmware HSGQ tertentu',
        parameter_schema: [],
      },
      {
        category: 'ONU Status',
        command_name: 'Status ONU GPON',
        cli_command: 'show gpon onu state',
        description: 'Menampilkan status seluruh ONU GPON HSGQ',
        parameter_schema: [],
      },
    ],
  },
  CDATA: {
    label: 'C-DATA (FD1108 / FD1608)',
    defaultModel: {
      model_name: 'FD1608S',
      model_code: 'FD1608S',
      firmware_version: 'V2.x',
      cli_access_type: 'ssh_telnet',
      default_prompt: '#',
      description: 'OLT C-DATA GPON/EPON',
    },
    syncPonCli: 'show ont info {FRAME}/{SLOT} {PON} all',
    onuListCli: 'show ont info 0/0 1 all',
    commands: [
      {
        category: 'ONU / ONT Information',
        command_name: 'Daftar ONT per PON C-DATA',
        cli_command: 'show ont info {FRAME}/{SLOT} {PON} all',
        description: 'Menampilkan daftar ONT (PON, ONU ID, MAC/SN, Status) pada port PON C-DATA',
        parameter_schema: [
          { name: 'FRAME', type: 'number', default: '0', required: true },
          { name: 'SLOT', type: 'number', default: '0', required: true },
          { name: 'PON', type: 'number', default: '1', required: true },
        ],
      },
      {
        category: 'RX / TX Power',
        command_name: 'Cek Redaman & Optical Info per PON C-DATA',
        cli_command: 'show ont optical-info {FRAME}/{SLOT} {PON} all',
        description: 'Menampilkan redaman RX/TX seluruh ONT pada port PON C-DATA',
        parameter_schema: [
          { name: 'FRAME', type: 'number', default: '0', required: true },
          { name: 'SLOT', type: 'number', default: '0', required: true },
          { name: 'PON', type: 'number', default: '1', required: true },
        ],
      },
      {
        category: 'ONU / ONT Information',
        command_name: 'Daftar Semua ONU C-DATA',
        cli_command: 'show onu info all',
        description: 'Menampilkan seluruh daftar ONU terhubung pada OLT C-DATA',
        parameter_schema: [],
      },
      {
        category: 'ONU / ONT Information',
        command_name: 'Daftar ONU EPON C-DATA',
        cli_command: 'show epon onu-info',
        description: 'Menampilkan daftar ONU EPON C-DATA',
        parameter_schema: [],
      },
    ],
  },
  VSOL: {
    label: 'VSOL (V1600D / V1600G)',
    defaultModel: {
      model_name: 'V1600D8',
      model_code: 'V1600D8',
      firmware_version: 'V2.x',
      cli_access_type: 'ssh_telnet',
      default_prompt: '#',
      description: 'OLT VSOL EPON/GPON',
    },
    syncPonCli: 'show optical-diag {PON}',
    onuListCli: 'show onu info all',
    commands: [
      {
        category: 'RX / TX Power',
        command_name: 'Cek Redaman & Optical Diag per PON',
        cli_command: 'show optical-diag {PON}',
        description: 'Menampilkan redaman RX/TX seluruh ONU pada port PON VSOL',
        parameter_schema: [{ name: 'PON', type: 'number', default: '1', required: true }],
      },
      {
        category: 'ONU / ONT Information',
        command_name: 'Daftar Semua ONU VSOL',
        cli_command: 'show onu info all',
        description: 'Menampilkan seluruh daftar ONU terhubung pada OLT VSOL',
        parameter_schema: [],
      },
      {
        category: 'ONU / ONT Information',
        command_name: 'Daftar ONU EPON VSOL',
        cli_command: 'show epon onu-info',
        description: 'Menampilkan daftar ONU EPON VSOL',
        parameter_schema: [],
      },
    ],
  },
  HIOSO: {
    label: 'Hioso (HA7304 / HA7308)',
    defaultModel: {
      model_name: 'HA7308',
      model_code: 'HA7308',
      firmware_version: 'V1.x',
      cli_access_type: 'ssh_telnet',
      default_prompt: '#',
      description: 'OLT Hioso EPON 4/8 PON',
    },
    syncPonCli: 'show optical-diag {PON}',
    onuListCli: 'show epon onu-info',
    commands: [
      {
        category: 'RX / TX Power',
        command_name: 'Cek Optical Diag per PON',
        cli_command: 'show optical-diag {PON}',
        description: 'Menampilkan redaman RX/TX per PON pada OLT Hioso',
        parameter_schema: [{ name: 'PON', type: 'number', default: '1', required: true }],
      },
      {
        category: 'ONU / ONT Information',
        command_name: 'Daftar ONU EPON Hioso',
        cli_command: 'show epon onu-info',
        description: 'Menampilkan daftar ONU EPON Hioso',
        parameter_schema: [],
      },
    ],
  },
  HUAWEI: {
    label: 'Huawei (MA5608T / MA5800)',
    defaultModel: {
      model_name: 'MA5608T',
      model_code: 'MA5608T',
      firmware_version: 'V800R018',
      cli_access_type: 'ssh_telnet',
      default_prompt: '>',
      description: 'OLT Huawei SmartAX MA5600/MA5800 Series',
    },
    syncPonCli: 'display ont optical-info {FRAME} {SLOT} {PON} all',
    onuListCli: 'display ont info {FRAME} {SLOT} {PON} all',
    commands: [
      {
        category: 'RX / TX Power',
        command_name: 'Cek Optical Info per PON',
        cli_command: 'display ont optical-info {FRAME} {SLOT} {PON} all',
        description: 'Menampilkan daya RX/TX ONT pada 1 port PON Huawei',
        parameter_schema: [
          { name: 'FRAME', type: 'number', default: '0', required: true },
          { name: 'SLOT', type: 'number', default: '1', required: true },
          { name: 'PON', type: 'number', default: '0', required: true },
        ],
      },
      {
        category: 'ONU / ONT Information',
        command_name: 'Daftar Status ONT per PON',
        cli_command: 'display ont info {FRAME} {SLOT} {PON} all',
        description: 'Menampilkan daftar ONT, SN, dan status online/offline Huawei',
        parameter_schema: [
          { name: 'FRAME', type: 'number', default: '0', required: true },
          { name: 'SLOT', type: 'number', default: '1', required: true },
          { name: 'PON', type: 'number', default: '0', required: true },
        ],
      },
    ],
  },
  FIBERHOME: {
    label: 'Fiberhome (AN5516 / AN6000)',
    defaultModel: {
      model_name: 'AN5516-06',
      model_code: 'AN5516_06',
      firmware_version: 'RP1000',
      cli_access_type: 'ssh_telnet',
      default_prompt: '#',
      description: 'OLT FiberHome AN5516/AN6000 Series',
    },
    syncPonCli: 'show onu optical-info slot {SLOT} pon {PON}',
    onuListCli: 'show onu state slot {SLOT} pon {PON}',
    commands: [
      {
        category: 'RX / TX Power',
        command_name: 'Cek Optical Power ONU per PON',
        cli_command: 'show onu optical-info slot {SLOT} pon {PON}',
        description: 'Menampilkan redaman optik ONU pada port PON FiberHome',
        parameter_schema: [
          { name: 'SLOT', type: 'number', default: '1', required: true },
          { name: 'PON', type: 'number', default: '1', required: true },
        ],
      },
      {
        category: 'ONU Status',
        command_name: 'Daftar Status ONU per PON',
        cli_command: 'show onu state slot {SLOT} pon {PON}',
        description: 'Menampilkan status online/offline ONU pada port PON FiberHome',
        parameter_schema: [
          { name: 'SLOT', type: 'number', default: '1', required: true },
          { name: 'PON', type: 'number', default: '1', required: true },
        ],
      },
    ],
  },
};

function normalizeBrandKey(codeOrName) {
  const raw = String(codeOrName || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!raw) return '';
  if (raw.includes('ZTE')) return 'ZTE';
  if (raw.includes('HSGQ')) return 'HSGQ';
  if (raw.includes('CDATA')) return 'CDATA';
  if (raw.includes('VSOL')) return 'VSOL';
  if (raw.includes('HIOSO')) return 'HIOSO';
  if (raw.includes('HUAWEI')) return 'HUAWEI';
  if (raw.includes('FIBERHOME')) return 'FIBERHOME';
  return raw;
}

function getFixedPresetForBrand(codeOrName) {
  const key = normalizeBrandKey(codeOrName);
  return FIXED_CLI_PRESETS[key] || null;
}

/**
 * Ekstrak placeholder {PARAM} dari sintaks CLI untuk parameter_schema otomatis.
 */
function extractParamSchemaFromCli(cliText) {
  const seen = new Set();
  const params = [];
  const regex = /\{([A-Z0-9_]+)\}/gi;
  let m;
  while ((m = regex.exec(String(cliText || ''))) !== null) {
    const name = String(m[1]).toUpperCase();
    if (seen.has(name)) continue;
    seen.add(name);
    const isNum = ['FRAME', 'SLOT', 'PON', 'PORT', 'ONU_ID', 'VLAN'].includes(name);
    const defVal = name === 'FRAME' ? '1' : name === 'SLOT' ? '2' : (name === 'PON' || name === 'ONU_ID') ? '1' : '';
    params.push({ name, type: isNum ? 'number' : 'text', default: defVal, required: true });
  }
  return params;
}

module.exports = {
  FIXED_CLI_PRESETS,
  normalizeBrandKey,
  getFixedPresetForBrand,
  extractParamSchemaFromCli,
};
