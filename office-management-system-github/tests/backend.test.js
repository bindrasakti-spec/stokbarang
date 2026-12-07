'use strict';

// Isolasikan unit test agar tidak memanggil Supabase produksi dari .env lokal
process.env.SUPABASE_URL = '';
process.env.NEXT_PUBLIC_SUPABASE_URL = '';
process.env.SUPABASE_SERVICE_ROLE_KEY = '';
process.env.SUPABASE_SECRET_KEY = '';
process.env.MAPS_SUPABASE_URL = '';
process.env.MAPS_SUPABASE_SERVICE_ROLE_KEY = '';

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

const perms = require('../config/permissions');
const envCfg = require('../config/env');
const rbac = require('../middleware/rbac');
const auth = require('../middleware/auth');
const oltService = require('../services/olt.service');
const popService = require('../services/pop-inventory.service');

test('RBAC: normalizeRole memetakan role legacy & baru secara konsisten', () => {
  assert.equal(perms.normalizeRole('superadmin'), 'superadmin');
  assert.equal(perms.normalizeRole('Owner'), 'superadmin');
  assert.equal(perms.normalizeRole('Supervisor'), 'supervisor');
  assert.equal(perms.normalizeRole('admin_network'), 'admin_network');
  assert.equal(perms.normalizeRole('spesial'), 'spesial');
  assert.equal(perms.normalizeRole('staff'), 'staff_gudang');
  assert.equal(perms.normalizeRole('admin'), 'admin');
  assert.equal(perms.normalizeRole('viewer'), 'viewer');
  assert.equal(perms.normalizeRole('unknown_role'), 'teknisi');

  const supPerms = perms.getDefaultPermissionsForRole('supervisor');
  assert.equal(supPerms.includes('users.manage'), true);
  assert.equal(supPerms.includes('inventory.edit'), true);
  assert.equal(supPerms.includes('inventory.reasons'), true);
  assert.equal(perms.getDefaultPermissionsForRole('teknisi').includes('inventory.reasons'), false);
  assert.equal(perms.hasPermission({ role: 'admin_inventory', permissions: ['inventory.view', 'inventory.reasons'] }, 'inventory.reasons'), true);
  const spesPerms = perms.getDefaultPermissionsForRole('spesial');
  assert.equal(spesPerms.includes('inventory.view'), true);
  assert.equal(spesPerms.includes('maps.view'), true);
  assert.equal(spesPerms.includes('users.manage'), false);
  assert.equal(spesPerms.includes('inventory.edit'), false);
});

test('RBAC: Superadmin memiliki seluruh permission, Teknisi terbatas, Viewer read+export saja', () => {
  const superUser = { role: 'superadmin' };
  const tekUser = { role: 'teknisi', areas: ['AREA-1'] };
  const viewUser = { role: 'viewer' };

  assert.equal(perms.hasPermission(superUser, 'users.manage'), true);
  assert.equal(perms.hasPermission(superUser, 'maps.backbone.edit'), true);
  assert.equal(perms.getAllowedAreas(superUser), null);

  assert.equal(perms.hasPermission(tekUser, 'inventory.create'), true);
  assert.equal(perms.hasPermission(tekUser, 'inventory.delete'), false);
  assert.equal(perms.hasPermission(tekUser, 'maps.customer.edit'), true);
  assert.equal(perms.hasPermission(tekUser, 'maps.backbone.edit'), false);
  assert.equal(perms.needsDeleteApproval(tekUser), true);
  assert.deepEqual(perms.getAllowedAreas(tekUser), ['AREA-1']);

  assert.equal(perms.hasPermission(viewUser, 'inventory.view'), true);
  assert.equal(perms.hasPermission(viewUser, 'maps.view'), true);
  assert.equal(perms.hasPermission(viewUser, 'inventory.create'), false);
  assert.equal(perms.hasPermission(viewUser, 'maps.customer.edit'), false);
});

test('RBAC Middleware: menolak user tanpa permission dengan status 403', () => {
  const middleware = rbac.requirePermission('users.manage');
  let statusCode = 200;
  let body = null;
  let nextCalled = false;

  const mockRes = {
    status(c) { statusCode = c; return this; },
    json(b) { body = b; return this; },
  };

  middleware({ user: { role: 'staff_gudang' } }, mockRes, () => { nextCalled = true; });
  assert.equal(statusCode, 403);
  assert.equal(nextCalled, false);
  assert.match(body.error, /Akses ditolak/i);

  statusCode = 200;
  nextCalled = false;
  middleware({ user: { role: 'superadmin' } }, mockRes, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
  assert.equal(statusCode, 200);
});

test('JWT Middleware: menolak request tanpa token (401) & menerima JWT valid', (_, done) => {
  let code = 200;
  const mockRes = {
    status(c) { code = c; return this; },
    json() { return this; },
  };
  auth.authenticateToken({ headers: {} }, mockRes, () => {});
  assert.equal(code, 401);

  const token = jwt.sign(
    { id: 99, username: 'tester', role: 'admin_inventory', workspace_id: 1 },
    auth.JWT_SECRET,
    { expiresIn: '1h' }
  );

  const mockValidRes = {
    status(c) { this._c = c; return this; },
    json(b) { done(new Error(`Unexpected HTTP ${this._c}: ${JSON.stringify(b)}`)); return this; },
  };
  auth.authenticateToken({ headers: { authorization: `Bearer ${token}` } }, mockValidRes, () => {
    done();
  });
});

test('Env Config: mendeteksi role key Supabase & fallback maps config', () => {
  const anonJwt = `eyJ.${Buffer.from(JSON.stringify({ role: 'anon' })).toString('base64url')}.sig`;
  const svcJwt = `eyJ.${Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url')}.sig`;
  assert.equal(envCfg.inspectSupabaseKeyRole(anonJwt), 'anon');
  assert.equal(envCfg.inspectSupabaseKeyRole(svcJwt), 'service_role');
  assert.equal(envCfg.inspectSupabaseKeyRole('sb_publishable_xxx'), 'publishable');
  assert.equal(envCfg.inspectSupabaseKeyRole('sb_secret_xxx'), 'service_role');
  assert.equal(envCfg.validateSupabasePair('https://demo.supabase.co', 'sb_publishable_xxx').configured, false);
  assert.equal(envCfg.validateSupabasePair('https://demo.supabase.co', 'sb_secret_xxx').configured, true);
  assert.equal(envCfg.validateSupabasePair('https://PROJECT_ID_ANDA.supabase.co', 'ISI_SERVICE_ROLE_KEY_SUPABASE_ANDA').configured, false);
  assert.equal(envCfg.validateSupabasePair('https://PROJECT_ID_ANDA.supabase.co', 'ISI_SERVICE_ROLE_KEY_SUPABASE_ANDA').isPlaceholder, true);
});

test('OLT & Maps Utilities: ekstraksi koordinat GMaps, Plus Code, dan parser ONU', () => {
  const c1 = oltService.extractCoordsFromText('https://www.google.com/maps/place/Test/@-6.914744,107.609810,17z');
  assert.ok(c1);
  assert.equal(Number(c1.lat.toFixed(4)), -6.9147);
  assert.equal(Number(c1.lng.toFixed(4)), 107.6098);

  const c2 = oltService.extractCoordsFromText('https://www.google.com/maps/place/Test/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d-7.67221!4d109.66112!16s');
  assert.deepEqual(c2, { lat: -7.67221, lng: 109.66112 });

  const c3 = oltService.extractCoordsFromText('https://maps.google.com/?q=loc:-7.6755%2C109.6542');
  assert.deepEqual(c3, { lat: -7.6755, lng: 109.6542 });

  const c4 = oltService.extractCoordsFromText('https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d100!2d109.6625!3d-7.6731');
  assert.deepEqual(c4, { lat: -7.6731, lng: 109.6625 });

  const c5 = oltService.extractCoordsFromText(`7°40'19.9"S 109°39'40.0"E`);
  assert.ok(c5 && Math.abs(c5.lat - (-7.672194)) < 0.001 && Math.abs(c5.lng - 109.661111) < 0.001);

  const plusFull = oltService.extractCoordsFromText('https://maps.google.com/?q=6P4F8MJ6%2B4C');
  assert.ok(plusFull && plusFull.lat < 0 && plusFull.lng > 100);

  const plus = oltService.recoverPlusCodeNear('3JP5+XX', -6.9147, 107.6098);
  assert.ok(plus && Math.abs(plus.lat - (-6.9147)) < 1 && Math.abs(plus.lng - 107.6098) < 1);

  assert.equal(oltService.isBlockedHost('169.254.169.254'), true);
  assert.equal(oltService.isBlockedHost('192.168.10.2'), false);

  const htmlOnus = oltService.parseVendorOnusFromHtml(
    '<table><tr><td>0/1/1:2</td><td>BJM-BUDI</td><td>AA:BB:CC:11:22:33</td><td>-21.45 dBm</td><td>Online</td></tr></table>',
    4
  );
  assert.equal(htmlOnus.length, 1);
  assert.equal(htmlOnus[0].mac, 'AA:BB:CC:11:22:33');
  assert.equal(htmlOnus[0].rxPowerDbm, -21.45);
  assert.equal(htmlOnus[0].status, 'Online');
});

test('POP Device Sanitizer: menormalisasi payload perangkat POP', () => {
  const clean = popService.sanitizeDevicePayload({
    pop_id: ' POP-01 ',
    name: ' Core Router CCR2004 ',
    device_type: 'Router',
    brand: 'MikroTik',
    status: 'Active',
    management_port: '8291',
  });
  assert.equal(clean.pop_id, 'POP-01');
  assert.equal(clean.device_name, 'Core Router CCR2004');
  assert.equal(clean.category, 'Router');
  assert.equal(clean.vendor, 'MikroTik');
  assert.equal(clean.inventory_status, 'Active');
  assert.equal(clean.management_port, 8291);
});

test('RBAC Matrix: override role, custom user permissions, _permissionsResolved & __NONE__ (0 izin) berlaku akurat', () => {
  const roleOverrides = { teknisi: ['dashboard.view', 'maps.view'], viewer: [] };
  assert.deepEqual(
    perms.getEffectivePermissions({ role: 'teknisi', permissions: [] }, roleOverrides),
    ['dashboard.view', 'maps.view']
  );
  assert.deepEqual(
    perms.getEffectivePermissions({ role: 'teknisi', permissions: ['inventory.view'] }, roleOverrides),
    ['inventory.view']
  );
  assert.deepEqual(
    perms.getEffectivePermissions({ role: 'teknisi', permissions: ['__NONE__'] }, roleOverrides),
    []
  );
  // Pastikan 0 izin yang sudah ter-resolve di auth middleware tidak jatuh kembali ke default role
  assert.deepEqual(
    perms.getEffectivePermissions({ role: 'viewer', permissions: [], _permissionsResolved: true }),
    []
  );
  assert.equal(perms.hasPermission({ role: 'viewer', permissions: [], _permissionsResolved: true }, 'inventory.view'), false);
  // Role supervisor terpetakan benar & seluruh permission aktif valid
  assert.equal(perms.toBnmUiRole('supervisor'), 'supervisor');
  assert.equal(perms.ALL_PERMISSIONS.includes('pop.categories'), false);
  assert.equal(perms.ALL_PERMISSIONS.includes('maps.approvals.review'), false);
  assert.equal(perms.ALL_PERMISSIONS.includes('approvals.review'), true);
  assert.equal(perms.ALL_PERMISSIONS.includes('customers_folder.delete'), true);
});

test('OLT CLI & HTML Parser: redaman PON 1-8 terbaca akurat dan tidak tercemar tanggal', () => {
  const cliSample = [
    'OLT(config)# show onu-info all',
    '0/1:1  Online  aa:bb:cc:dd:ee:01  Pelanggan-PON1  2026-12-03',
    '0/2:1  Online  aa:bb:cc:dd:ee:02  Pelanggan-PON2  2026-12-03',
    '0/3:2  Online  aa:bb:cc:dd:ee:03  Pelanggan-PON3  2026-12-03',
    '0/8:4  Online  aa:bb:cc:dd:ee:08  Pelanggan-PON8  2026-12-03',
    'OLT(config)# show optical-diag 1',
    '1  45.1  3.30  12.2  2.10  -18.42',
    'OLT(config)# show optical-diag 2',
    '1  44.8  3.31  11.5  2.05  -21.65',
    'OLT(config)# show optical-diag 3',
    '0/2  43.0  3.29  10.8  2.12  -24.10',
    'OLT(config)# show optical-diag 8',
    '8/4  42.5  3.30  11.0  2.01  -26.75',
  ].join('\n');

  const parsed = oltService.parseVendorOnusFromCli(cliSample, 8);
  const byMac = Object.fromEntries(parsed.map((o) => [o.mac, o]));
  assert.equal(byMac['AA:BB:CC:DD:EE:01'].ponPort, 'PON 1');
  assert.equal(byMac['AA:BB:CC:DD:EE:01'].rxPowerDbm, -18.42);
  assert.equal(byMac['AA:BB:CC:DD:EE:02'].ponPort, 'PON 2');
  assert.equal(byMac['AA:BB:CC:DD:EE:02'].rxPowerDbm, -21.65);
  assert.equal(byMac['AA:BB:CC:DD:EE:03'].ponPort, 'PON 3');
  assert.equal(byMac['AA:BB:CC:DD:EE:03'].rxPowerDbm, -24.1);
  assert.equal(byMac['AA:BB:CC:DD:EE:08'].ponPort, 'PON 8');
  assert.equal(byMac['AA:BB:CC:DD:EE:08'].rxPowerDbm, -26.75);

  const htmlSample = '<table><tr><td>2/1</td><td>aa:bb:cc:dd:ee:22</td><td>CUST-22</td><td>2026-12-03</td><td>-22.35 dBm</td></tr></table>';
  const htmlParsed = oltService.parseVendorOnusFromHtml(htmlSample, 8, '2');
  assert.equal(htmlParsed[0].ponPort, 'PON 2');
  assert.equal(htmlParsed[0].rxPowerDbm, -22.35);
});

test('RBAC Device Secrets: hanya supervisor dan superadmin yang dapat melihat IP/Port/Password perangkat', () => {
  assert.equal(perms.canViewDeviceSecrets({ role: 'supervisor' }), true);
  assert.equal(perms.canViewDeviceSecrets({ role: 'superadmin' }), true);
  assert.equal(perms.canViewDeviceSecrets({ role: 'admin_network' }), false);
  assert.equal(perms.canViewDeviceSecrets({ role: 'teknisi' }), false);
  assert.equal(perms.canViewDeviceSecrets({ role: 'spesial' }), false);
  assert.equal(perms.canViewDeviceSecrets({ role: 'viewer' }), false);
  assert.equal(perms.needsDeleteApproval({ role: 'admin_inventory' }), false);
  assert.equal(perms.needsDeleteApproval({ role: 'Admin Inventory' }), false);
  assert.equal(perms.needsDeleteApproval({ role: 'teknisi' }), true);
  assert.equal(perms.needsDeleteApproval({ role: 'staff_gudang' }), true);
});
