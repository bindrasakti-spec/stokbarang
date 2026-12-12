'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const cliEngine = require('../services/olt-cli-engine.service');
const oltService = require('../services/olt.service');
const { hasPermission } = require('../config/permissions');

test('OLT Vault: enkripsi dan dekripsi kredensial AES-256-GCM bekerja akurat', () => {
  const enc = cliEngine.encryptCredentials({ username: 'noc_admin', password: 'SuperSecret#2026' });
  assert.ok(enc.startsWith('v1:'));
  assert.ok(!enc.includes('SuperSecret#2026'));
  const dec = cliEngine.decryptCredentials(enc);
  assert.equal(dec.username, 'noc_admin');
  assert.equal(dec.password, 'SuperSecret#2026');
});

test('OLT Dynamic CLI Parameter: substitusi verbatim dan blokir injeksi', () => {
  const resolved = cliEngine.resolveCommandTemplate(
    'show ont info {FRAME}/{SLOT} {PORT}',
    [
      { name: 'FRAME', type: 'number', default: '0', required: true },
      { name: 'SLOT', type: 'number', default: '1', required: true },
      { name: 'PORT', type: 'number', required: true },
    ],
    { PORT: '3' }
  );
  assert.equal(resolved, 'show ont info 0/1 3');

  assert.throws(
    () => cliEngine.resolveCommandTemplate('show ont info {PORT}', [{ name: 'PORT', type: 'text', required: true }], { PORT: '1; reload' }),
    /karakter terlarang/i
  );
});

test('OLT CLI Safety & RBAC: deteksi perintah berisiko dan pembatasan role Teknisi vs Superadmin', () => {
  assert.equal(cliEngine.isRiskyCommand('show ont info all'), false);
  assert.equal(cliEngine.isRiskyCommand('reload'), true);
  assert.equal(cliEngine.isRiskyCommand('configure terminal'), true);

  assert.equal(hasPermission({ role: 'superadmin' }, 'olt_cli.manage_commands'), true);
  assert.equal(hasPermission({ role: 'teknisi' }, 'olt_cli.execute'), true);
  assert.equal(hasPermission({ role: 'teknisi' }, 'olt_cli.manage_commands'), false);
  assert.equal(hasPermission({ role: 'teknisi' }, 'olt_cli.config'), false);
});

test('ZTE C320 CLI Parser: membaca redaman RX per PON dan mengisi nama ONU dari deskripsi masing-masing', () => {
  const sampleZteOutput = [
    'ZXAN#show pon power onu-rx gpon-olt_1/2/1',
    'Onu                 Rx power',
    '------------------------------------',
    'gpon-onu_1/2/1:1    -18.452(dbm)',
    'gpon-onu_1/2/1:2    -22.105(dbm)',
    'gpon-onu_1/2/1:3    N/A',
    'ZXAN#show interface description | include gpon-onu_1/2/1:',
    'gpon-onu_1/2/1:1    up      up      Budi_Santoso_RT02',
    'interface gpon-onu_1/2/1:2',
    '  name Toko_Sinar_Jaya',
    '  description Toko_Sinar_Jaya_Blok_B',
    '!',
  ].join('\n');
  const onus = oltService.parseVendorOnusFromCli(sampleZteOutput, 8);
  assert.equal(onus.length, 3);
  assert.equal(onus[0].ponPort, 'PON 1');
  assert.equal(onus[0].rxPowerDbm, -18.452);
  assert.equal(onus[0].name, 'Budi_Santoso_RT02');
  assert.equal(onus[0].status, 'Online');
  assert.equal(onus[1].rxPowerDbm, -22.105);
  assert.equal(onus[1].name, 'Toko_Sinar_Jaya_Blok_B');
  assert.equal(onus[2].status, 'Offline');
});

test('OLT 5-Stage Pipeline: Detection parser & CLI Validation (VLAN, Slot, Sintaks, RBAC)', () => {
  const det = cliEngine.parseOltDetectionOutput(
    'ZTE ZXA10 C320 Software Version V2.1.0\n1 1 1 GTGO 8 INSERVICE\n1 1 2 GTGH 16 INSERVICE',
    '',
    ''
  );
  assert.equal(det.vendor, 'ZTE');
  assert.equal(det.model, 'ZXA10 C320');
  assert.equal(det.detectedSlots.length, 2);

  const okVal = cliEngine.validateCliPlan({
    commands: ['show pon power onu-rx gpon-olt_1/2/1'],
    params: { VLAN: '100' },
    detectedSlots: det.detectedSlots,
    canConfig: false,
  });
  assert.equal(okVal.valid, true);

  const badVlan = cliEngine.validateCliPlan({
    commands: ['show pon power onu-rx gpon-olt_1/2/{PON}'],
    params: { VLAN: '5000' },
    detectedSlots: det.detectedSlots,
    canConfig: false,
  });
  assert.equal(badVlan.valid, false);
  assert.ok(badVlan.errors.length >= 2);
});

test('ZTE CLI foundation: prompt regex and GPON/EPON template builder', () => {
  const zteFoundation = require('../services/zte-cli-foundation');

  assert.equal(zteFoundation.ZTE_PROMPT_REGEX.test('ZXAN>'), true);
  assert.equal(zteFoundation.ZTE_PROMPT_REGEX.test('ZXAN#'), true);
  assert.equal(zteFoundation.ZTE_PROMPT_REGEX.test('ZXAN(config)#'), true);
  assert.equal(zteFoundation.ZTE_PROMPT_REGEX.test('ZXAN(config-if)#'), true);
  assert.equal(zteFoundation.ZTE_PROMPT_REGEX.test('ZXAN(gpon-onu-mng)#'), true);
  assert.equal(zteFoundation.ZTE_PROMPT_REGEX.test('OTHER#'), false);

  const gponBlock = zteFoundation.buildZteCliBlock('gpon_register_broadband', {
    FRAME: '1',
    SLOT: '2',
    PON: '3',
    ONU_ID: '10',
    ONU_TYPE: 'ZTEG-F620',
    SN: 'ZTEGC1234567',
    VLAN: '100',
    GEMPORT: '1',
    TCONT: '1',
    TCONT_PROFILE: 'T100M',
    SERVICE_NAME: 'HSI',
    ETH_PORT: 'eth_0/1',
  });
  assert.equal(gponBlock.key, 'gpon_register_broadband');
  assert.ok(gponBlock.commands.includes('interface gpon-olt_1/2/3'));
  assert.ok(gponBlock.commands.includes('onu 10 type ZTEG-F620 sn ZTEGC1234567'));
  assert.ok(gponBlock.commands.includes('interface gpon-onu_1/2/3:10'));
  assert.ok(gponBlock.commands.includes('service-port 1 vport 1 user-vlan 100 vlan 100'));
  assert.ok(gponBlock.commands.includes('pon-onu-mng gpon-onu_1/2/3:10'));
  assert.ok(gponBlock.commands.includes('vlan port eth_0/1 mode tag vlan 100 priority 0'));

  const eponBlock = zteFoundation.buildZteCliBlock('epon_register_broadband', {
    FRAME: '1',
    SLOT: '1',
    PON: '4',
    ONU_ID: '5',
    ONU_TYPE: 'ZTE-F420',
    MAC: '0019.c638.1122',
    VLAN: '200',
    SLA_PROFILE: 'SLA_50M',
    ETH_PORT: 'eth_0/1',
  });
  assert.equal(eponBlock.key, 'epon_register_broadband');
  assert.ok(eponBlock.commands.includes('interface epon-olt_1/1/4'));
  assert.ok(eponBlock.commands.includes('onu 5 type ZTE-F420 mac 0019.c638.1122'));
  assert.ok(eponBlock.commands.includes('interface epon-onu_1/1/4:5'));
  assert.ok(eponBlock.commands.includes('sla-profile SLA_50M'));
  assert.ok(eponBlock.commands.includes('pon-onu-mng epon-onu_1/1/4:5'));
});

test('OLT CLI Library Defaults: fixed brand presets & parameter extraction', () => {
  const defaults = require('../services/olt-cli-library-defaults');

  assert.equal(defaults.normalizeBrandKey('C-Data'), 'CDATA');
  assert.equal(defaults.normalizeBrandKey('zte'), 'ZTE');

  const zte = defaults.getFixedPresetForBrand('ZTE');
  assert.ok(zte);
  assert.equal(zte.syncPonCli, 'show pon power onu-rx gpon-olt_{FRAME}/{SLOT}/{PON}');
  assert.ok(zte.commands.length >= 10);

  const hsgq = defaults.getFixedPresetForBrand('HSGQ');
  assert.ok(hsgq);
  assert.equal(hsgq.syncPonCli, 'show onu-info all');

  const params = defaults.extractParamSchemaFromCli('show pon power onu-rx gpon-olt_{FRAME}/{SLOT}/{PON}');
  assert.deepEqual(
    params.map((p) => p.name),
    ['FRAME', 'SLOT', 'PON']
  );

  const { parseVendorOnusFromCli } = require('../services/olt.service');
  const zteSample = [
    'gpon-onu_1/1/3:2   -19.45(dbm)',
    'gpon-onu_1/1/3:2   working',
  ].join('\n');
  const zteParsed = parseVendorOnusFromCli(zteSample, 8);
  assert.equal(zteParsed[0].ponPort, 'PON 3');
  assert.equal(zteParsed[0].ponName, '1/1/3');

  const hsgqSample = [
    '1/1 1   Pelanggan_A   00:11:22:33:44:55   online   -18.50',
    '1/2 2   Pelanggan_B   00:11:22:33:44:66   online   -20.10',
  ].join('\n');
  const hsgqParsed = parseVendorOnusFromCli(hsgqSample, 8);
  assert.equal(hsgqParsed[0].ponPort, 'PON 1');
  assert.equal(hsgqParsed[0].ponName, '1/1');
  assert.equal(hsgqParsed[1].ponPort, 'PON 2');
  assert.equal(hsgqParsed[1].ponName, '1/2');
});

test('SNMP Client: BER encode/decode OID, GetResponse, and HSGQ scaling', () => {
  const snmp = require('../services/snmp-client.service');

  const pkt = snmp.buildSnmpPacket({
    version: 1,
    community: 'public',
    pduTag: 0xa0,
    requestId: 12345,
    oids: ['1.3.6.1.2.1.1.1.0', '1.3.6.1.4.1.50224.3.3.2.1.2.1.1'],
  });
  const decoded = snmp.decodeSnmpResponse(pkt);
  assert.equal(decoded.version, 1);
  assert.equal(decoded.requestId, 12345);
  assert.equal(decoded.varbinds.length, 2);
  assert.equal(decoded.varbinds[0].oid, '1.3.6.1.2.1.1.1.0');
  assert.equal(decoded.varbinds[1].oid, '1.3.6.1.4.1.50224.3.3.2.1.2.1.1');

  assert.equal(snmp.scaleHsgqRxDbm(-1950), -19.5);
  assert.equal(snmp.scaleHsgqRxDbm(-214), -21.4);
  assert.equal(snmp.scaleHsgqRxDbm(-18.5), -18.5);
  assert.equal(snmp.scaleHsgqRxDbm(0), null);

  const idx1 = snmp.decodeHsgqIndex(['1', '3']);
  assert.equal(idx1.ponNum, '1');
  assert.equal(idx1.ponName, '0/1');
  assert.equal(idx1.onuIdx, '3');

  const idx2 = snmp.decodeHsgqIndex(['1', '2', '5']);
  assert.equal(idx2.ponNum, '2');
  assert.equal(idx2.ponName, '1/2');
  assert.equal(idx2.onuIdx, '5');
});

test('SNMP Client: C-DATA RX scaling, 32-bit packed index, and MIB table parsing', () => {
  const snmp = require('../services/snmp-client.service');

  assert.equal(snmp.scaleCdataRxDbm(-2510), -25.1);
  assert.equal(snmp.scaleCdataRxDbm(281), -15.51);
  assert.equal(snmp.scaleCdataRxDbm(65535), null);

  // 32-bit NSCRTV packed index: slot=1, pon=2, onu=7 => (1<<24)|(2<<16)|(7<<8) = 16909824
  const packedIdx = String((1 << 24) | (2 << 16) | (7 << 8));
  const decodedPacked = snmp.decodeHsgqIndex([packedIdx]);
  assert.equal(decodedPacked.ponNum, '2');
  assert.equal(decodedPacked.ponName, '1/2');
  assert.equal(decodedPacked.onuIdx, '7');

  const nscrtvEponOnus = snmp.parseCdataOnuTables({
    mibFamily: 'nscrtv-epon',
    tablePrefix: '1.3.6.1.4.1.17409.2.3.4.1.1',
    optRoot: '1.3.6.1.4.1.17409.2.3.4.2.1.4',
    onuRows: [
      { oid: `1.3.6.1.4.1.17409.2.3.4.1.1.2.${packedIdx}`, value: 'Rumah_Budi' },
      { oid: `1.3.6.1.4.1.17409.2.3.4.1.1.6.${packedIdx}`, value: '', raw: Buffer.from([0x00, 0x11, 0x22, 0x33, 0x44, 0x55]) },
      { oid: `1.3.6.1.4.1.17409.2.3.4.1.1.7.${packedIdx}`, value: 1 },
    ],
    optRows: [
      { oid: `1.3.6.1.4.1.17409.2.3.4.2.1.4.${packedIdx}`, value: -2140 },
    ],
    targetPon: 2,
  });
  assert.equal(nscrtvEponOnus.length, 1);
  assert.equal(nscrtvEponOnus[0].name, 'Rumah_Budi');
  assert.equal(nscrtvEponOnus[0].mac, '00:11:22:33:44:55');
  assert.equal(nscrtvEponOnus[0].status, 'Online');
  assert.equal(nscrtvEponOnus[0].rxPowerDbm, -21.4);
  assert.equal(nscrtvEponOnus[0].ponPort, 'PON 2');

  const fdOnuOnus = snmp.parseCdataOnuTables({
    mibFamily: 'fd-onu',
    tablePrefix: '1.3.6.1.4.1.34592.1.3.4.1.1',
    optRoot: '',
    onuRows: [
      { oid: '1.3.6.1.4.1.34592.1.3.4.1.1.2.1.3.4', value: 'Toko_Maju' },
      { oid: '1.3.6.1.4.1.34592.1.3.4.1.1.7.1.3.4', value: '', raw: Buffer.from([0xAA, 0xBB, 0xCC, 0xDD, 0xEE, 0xFF]) },
      { oid: '1.3.6.1.4.1.34592.1.3.4.1.1.11.1.3.4', value: 3 },
      { oid: '1.3.6.1.4.1.34592.1.3.4.1.1.36.1.3.4', value: 281 },
    ],
    optRows: [],
  });
  assert.equal(fdOnuOnus.length, 1);
  assert.equal(fdOnuOnus[0].name, 'Toko_Maju');
  assert.equal(fdOnuOnus[0].mac, 'AA:BB:CC:DD:EE:FF');
  assert.equal(fdOnuOnus[0].status, 'Online');
  assert.equal(fdOnuOnus[0].rxPowerDbm, -15.51);
  assert.equal(fdOnuOnus[0].ponPort, 'PON 3');
});

test('SNMP Client: HiOSO 25355 MIB table parsing & float dBm RX power', () => {
  const snmp = require('../services/snmp-client.service');

  const hiosoOnus = snmp.parseHiosoOnuTables({
    tablePrefix: '1.3.6.1.4.1.25355.3.2.6.3.2.1',
    optRoot: '1.3.6.1.4.1.25355.3.2.6.14.2.1.8',
    onuRows: [
      { oid: '1.3.6.1.4.1.25355.3.2.6.3.2.1.37.1.2.4', value: 'Pelanggan_CST' },
      { oid: '1.3.6.1.4.1.25355.3.2.6.3.2.1.11.1.2.4', value: '', raw: Buffer.from([0x10, 0x20, 0x30, 0x40, 0x50, 0x60]) },
      { oid: '1.3.6.1.4.1.25355.3.2.6.3.2.1.39.1.2.4', value: 1 },
      { oid: '1.3.6.1.4.1.25355.3.2.6.3.2.1.37.1.1.1', value: 'NA' },
      { oid: '1.3.6.1.4.1.25355.3.2.6.3.2.1.39.1.1.1', value: 2 },
    ],
    optRows: [
      { oid: '1.3.6.1.4.1.25355.3.2.6.14.2.1.8.1.2.4', value: '-18.50' },
    ],
  });

  assert.equal(hiosoOnus.length, 2);
  assert.equal(hiosoOnus[0].ponPort, 'PON 2');
  assert.equal(hiosoOnus[0].ponName, '1/2');
  assert.equal(hiosoOnus[0].onuId, '1/2:4');
  assert.equal(hiosoOnus[0].name, 'Pelanggan_CST');
  assert.equal(hiosoOnus[0].mac, '10:20:30:40:50:60');
  assert.equal(hiosoOnus[0].status, 'Online');
  assert.equal(hiosoOnus[0].rxPowerDbm, -18.5);
  assert.equal(hiosoOnus[1].name, 'ONU-1-1');
  assert.equal(hiosoOnus[1].status, 'Offline');
});

test('C-DATA CLI Parser: show ont info {F/S} {P} all + show ont optical-info {F/S} {P} all', () => {
  const { parseVendorOnusFromCli } = require('../services/olt.service');
  const sample = [
    'PoP-Sidoagung(config)# show ont info 0/0 1 all',
    '0/0   1   0    14:6b:9a:ba:a2:fb    active    online   normal  match   no   Rumah_Siti',
    '0/0   1   1    CDTC12345678         active    offline  normal  match   no',
    'PoP-Sidoagung(config)# show ont optical-info 0/0 1 all',
    '0/0   1   0    -20.46         2.15           -21.10       45       3.28',
  ].join('\n');

  const onus = parseVendorOnusFromCli(sample, 8);
  assert.equal(onus.length, 2);
  assert.equal(onus[0].ponPort, 'PON 1');
  assert.equal(onus[0].ponName, '0/0/1');
  assert.equal(onus[0].onuId, '0/0/1:0');
  assert.equal(onus[0].mac, '14:6B:9A:BA:A2:FB');
  assert.equal(onus[0].name, 'Rumah_Siti');
  assert.equal(onus[0].status, 'Online');
  assert.equal(onus[0].rxPowerDbm, -20.46);
  assert.equal(onus[1].onuId, '0/0/1:1');
  assert.equal(onus[1].mac, 'CDTC12345678');
  assert.equal(onus[1].status, 'Offline');
});

test('SNMP Client: ZTE C300/C320 3902.1012 MIB parsing, SN & RX scaling', () => {
  const snmp = require('../services/snmp-client.service');

  assert.equal(snmp.scaleZteRxDbm(5000), -20);
  assert.equal(snmp.scaleZteRxDbm(5700), -18.6);
  assert.equal(snmp.scaleZteRxDbm(65535), null);

  const ifDescrMap = new Map([['268501248', 'gpon-olt_1/2/1']]);
  const zteOnus = snmp.parseZteOnuTables({
    ifDescrMap,
    onuRows: [
      { oid: '1.3.6.1.4.1.3902.1012.3.28.1.1.2.268501248.1', value: 'Pak_Andi' },
      { oid: '1.3.6.1.4.1.3902.1012.3.28.1.1.5.268501248.1', value: '', raw: Buffer.from([0x5a, 0x54, 0x45, 0x47, 0xc1, 0x23, 0x45, 0x67]) },
      { oid: '1.3.6.1.4.1.3902.1012.3.28.2.1.4.268501248.1', value: 3 },
    ],
    optRows: [
      { oid: '1.3.6.1.4.1.3902.1012.3.50.12.1.1.10.268501248.1', value: 5700 },
    ],
  });

  assert.equal(zteOnus.length, 1);
  assert.equal(zteOnus[0].ponName, 'gpon-olt_1/2/1');
  assert.equal(zteOnus[0].ponPort, 'PON 1');
  assert.equal(zteOnus[0].onuId, '1/2/1:1');
  assert.equal(zteOnus[0].name, 'Pak_Andi');
  assert.equal(zteOnus[0].mac, 'ZTEGC1234567');
  assert.equal(zteOnus[0].status, 'Online');
  assert.equal(zteOnus[0].rxPowerDbm, -18.6);

  const eponDescrMap = new Map([['805834496', 'epon-onu_1/5/1:3']]);
  const eponAliasMap = new Map([['805834496', 'Rumah_ETGO_3']]);
  const etgoOnus = snmp.parseZteEponOnuTables({
    ifDescrMap: eponDescrMap,
    ifAliasMap: eponAliasMap,
    eponRows: [
      { oid: '1.3.6.1.4.1.3902.1015.1010.1.7.4.1.7.805834496', value: '', raw: Buffer.from([0xaa, 0xbb, 0xcc, 0x11, 0x22, 0x33]) },
      { oid: '1.3.6.1.4.1.3902.1015.1010.1.7.4.1.17.805834496', value: 3 },
    ],
    eponOptRows: [
      { oid: '1.3.6.1.4.1.3902.1015.1010.1.1.1.29.1.5.805834496', value: 3740 },
    ],
  });
  assert.equal(etgoOnus.length, 1);
  assert.equal(etgoOnus[0].ponName, 'epon-olt_1/5/1');
  assert.equal(etgoOnus[0].onuId, '1/5/1:3');
  assert.equal(etgoOnus[0].name, 'Rumah_ETGO_3');
  assert.equal(etgoOnus[0].mac, 'AA:BB:CC:11:22:33');
  assert.equal(etgoOnus[0].status, 'Online');
  assert.equal(etgoOnus[0].rxPowerDbm, -22.52);

  // ZTE C300 V2.x (3902.1082.500) + 0.001 dBm scaling
  assert.equal(snmp.scaleZteRxDbm(-19500), -19.5);
  const v2Onus = snmp.parseZteOnuTables({
    ifDescrMap,
    onuRows: [
      { oid: '1.3.6.1.4.1.3902.1082.500.10.2.3.3.1.2.268501248.4', value: 'Kebumen_V2' },
      { oid: '1.3.6.1.4.1.3902.1082.500.10.2.3.3.1.6.268501248.4', value: 'ZTEG11223344' },
      { oid: '1.3.6.1.4.1.3902.1082.500.10.2.3.8.1.4.268501248.4', value: 3 },
    ],
    optRows: [
      { oid: '1.3.6.1.4.1.3902.1082.500.1.2.4.2.1.2.268501248.4', value: -19500 },
    ],
  });
  assert.equal(v2Onus.length, 1);
  assert.equal(v2Onus[0].name, 'Kebumen_V2');
  assert.equal(v2Onus[0].mac, 'ZTEG11223344');
  assert.equal(v2Onus[0].rxPowerDbm, -19.5);

  // ZTE C300 EPON 0x30-prefixed onu_ifIndex bit-decode (806355456 = 0x30100200 => 1/1/1:2)
  const bitEpon = snmp.parseZteEponOnuTables({
    eponRows: [
      { oid: '1.3.6.1.4.1.3902.1015.1010.1.7.4.1.1.806355456', value: '$$MUASIF$$MUASIF HARIYANTO' },
      { oid: '1.3.6.1.4.1.3902.1015.1010.1.7.4.1.7.806355456', value: '', raw: Buffer.from([0xf8, 0x6c, 0xe1, 0x85, 0x3a, 0x3d]) },
      { oid: '1.3.6.1.4.1.3902.1015.1010.1.7.4.1.17.806355456', value: 3 },
    ],
    eponOptRows: [
      { oid: '1.3.6.1.4.1.3902.1015.1010.1.1.1.29.1.5.806355456', value: 3620 },
    ],
  });
  assert.equal(bitEpon.length, 1);
  assert.equal(bitEpon[0].ponName, 'epon-olt_1/1/1');
  assert.equal(bitEpon[0].ponPort, 'PON 1');
  assert.equal(bitEpon[0].onuId, '1/1/1:2');
  assert.equal(bitEpon[0].name, 'MUASIF HARIYANTO');
  assert.equal(bitEpon[0].rxPowerDbm, -22.76);
});
