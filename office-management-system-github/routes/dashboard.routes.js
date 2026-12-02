'use strict';

const express = require('express');
const router = express.Router();

const {
  supabase,
  mapsSupabase,
  isSupabaseConfigured,
  isMapsConfigured,
  loadBnmState,
} = require('../services/supabase.service');
const {
  hasPermission,
  getAllowedAreas,
  normalizeRole,
} = require('../config/permissions');
const {
  asyncHandler,
  authenticateToken,
} = require('../middleware/auth');
const { requirePermission } = require('../middleware/rbac');

const INTERNAL_LOG_TARGETS = new Set([
  'ITEM_NOTIF_PREFS',
  'BACKUP_EMAIL_SCHEDULE',
  'WA_LOW_STOCK_SETTINGS',
]);

router.use(authenticateToken);

router.get(
  '/summary',
  requirePermission('dashboard.view'),
  asyncHandler(async (req, res) => {
    const wsId = req.user.workspace_id || 1;
    const canInventory = hasPermission(req.user, 'inventory.view');
    const canMaps = hasPermission(req.user, 'maps.view');
    const canPop = hasPermission(req.user, 'pop.view');
    const canCustomersFolder = hasPermission(req.user, 'customers_folder.view');

    const now = new Date();
    const wibDate = new Date(now.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);

    let inventorySummary = null;
    let mapsSummary = null;
    let popSummary = null;
    let recentActivities = [];

    if ((canInventory || canCustomersFolder) && isSupabaseConfigured && supabase) {
      const [itemsRes, txTodayRes, folderSettingsRes, folderLogsRes] = await Promise.all([
        canInventory
          ? supabase.from('items').select('id, sku, name, category, stock:current_stock, current_stock, min_stock, unit, price').eq('workspace_id', wsId)
          : Promise.resolve({ data: [] }),
        canInventory
          ? supabase
              .from('transactions')
              .select('id, item_id, type, quantity, reason, total_sell_price, date, created_at')
              .eq('workspace_id', wsId)
              .eq('date', wibDate)
          : Promise.resolve({ data: [] }),
        canCustomersFolder
          ? supabase.from('folder_settings').select('company, base_customers')
          : Promise.resolve({ data: [] }),
        canCustomersFolder
          ? supabase.from('folder_logs').select('company, type, count')
          : Promise.resolve({ data: [] }),
      ]);

      let folderNetGmdp = 0;
      let folderNetGenap = 0;
      (folderSettingsRes.data || []).forEach((s) => {
        if (s.company === 'GMDP') folderNetGmdp += Number(s.base_customers || 0);
        if (s.company === 'GENAP') folderNetGenap += Number(s.base_customers || 0);
      });
      (folderLogsRes.data || []).forEach((l) => {
        const delta = l.type === 'OUT' ? -Number(l.count || 0) : Number(l.count || 0);
        if (l.company === 'GMDP') folderNetGmdp += delta;
        if (l.company === 'GENAP') folderNetGenap += delta;
      });

      const items = itemsRes.data || [];
      const txToday = txTodayRes.data || [];

      let totalStock = 0;
      let totalValue = 0;
      const lowStockItems = [];
      items.forEach((it) => {
        const s = Number(it.current_stock || 0);
        const min = Number(it.min_stock || 0);
        const price = Number(it.price || 0);
        totalStock += s;
        totalValue += s * price;
        if (s <= min) {
          lowStockItems.push({
            id: it.id,
            sku: it.sku,
            name: it.name,
            category: it.category,
            current_stock: s,
            min_stock: min,
            unit: it.unit,
          });
        }
      });

      let inToday = 0;
      let dismantleToday = 0;
      let outToday = 0;
      txToday.forEach((tx) => {
        const qty = Number(tx.quantity || 0);
        if (tx.type === 'IN') {
          if (/\[?dismantle\]?/i.test(tx.reason || '')) dismantleToday += qty;
          else inToday += qty;
        } else if (tx.type === 'OUT') {
          outToday += qty;
        }
      });

      inventorySummary = {
        totalItems: items.length,
        totalStock,
        totalValue,
        inToday,
        dismantleToday,
        outToday,
        lowStockCount: lowStockItems.length,
        lowStockItems: lowStockItems.slice(0, 8),
        totalCustomersGmdp: folderNetGmdp,
        totalCustomersGenap: folderNetGenap,
      };
    }

    if (canMaps && isMapsConfigured) {
      try {
        const loaded = await loadBnmState(wsId);
        const data = loaded?.state || {};
        const role = normalizeRole(req.user.role);
        const allowedAreas = getAllowedAreas(req.user);
        const areaRestricted = role !== 'superadmin' && role !== 'admin_network' && Array.isArray(allowedAreas) && allowedAreas.length > 0;
        const areaSet = new Set((allowedAreas || []).map((a) => a.toLowerCase()));

        const filterByArea = (arr = []) => {
          if (!Array.isArray(arr)) return [];
          if (!areaRestricted) return arr;
          return arr.filter((item) => {
            const a = String(item.areaId || item.area_id || item.area || '').trim().toLowerCase();
            return !a || areaSet.has(a);
          });
        };

        const pops = filterByArea(data.pops);
        const odcs = filterByArea(data.odcs);
        const odps = filterByArea(data.odps);
        const customers = filterByArea(data.customers);
        const cables = filterByArea(data.cables);
        const olts = filterByArea(data.olts);
        const areas = Array.isArray(data.areas) ? data.areas : [];

        const onlineCustomers = customers.filter((c) => !/offline|los|down/i.test(String(c.status || 'Online'))).length;
        const offlineCustomers = customers.length - onlineCustomers;
        const oltOnline = olts.filter((o) => !/offline|down/i.test(String(o.status || 'Online'))).length;

        mapsSummary = {
          totalPops: pops.length,
          totalOdcs: odcs.length,
          totalOdps: odps.length,
          totalCustomers: customers.length,
          customersOnline: onlineCustomers,
          customersOffline: offlineCustomers,
          totalCables: cables.length,
          totalOlts: olts.length,
          oltOnline,
          totalAreas: areas.length,
        };
      } catch {
        mapsSummary = null;
      }
    }

    if (canPop && isMapsConfigured && mapsSupabase) {
      try {
        const { data: devs, error } = await mapsSupabase
          .from('pop_devices')
          .select('id, inventory_status, monitoring_status, workspace_id, deleted_at')
          .is('deleted_at', null);
        if (!error && devs) {
          const scoped = devs.filter((d) => !d.workspace_id || Number(d.workspace_id) === Number(wsId));
          popSummary = {
            totalDevices: scoped.length,
            activeDevices: scoped.filter((d) => d.inventory_status === 'Active').length,
            maintenanceDevices: scoped.filter((d) => d.inventory_status === 'Maintenance').length,
            spareDevices: scoped.filter((d) => d.inventory_status === 'Spare').length,
            offlineMonitoring: scoped.filter((d) => d.monitoring_status === 'Offline').length,
          };
        }
      } catch {
        popSummary = null;
      }
    }

    if (isSupabaseConfigured && supabase) {
      try {
        const { data: logs } = await supabase
          .from('activity_logs')
          .select('id, username, full_name, role, action_type, target, detail, module, created_at')
          .eq('workspace_id', wsId)
          .order('id', { ascending: false })
          .limit(60);

        recentActivities = (logs || [])
          .filter((l) => !INTERNAL_LOG_TARGETS.has(l.target))
          .filter((l) => {
            const mod = l.module || 'inventory';
            if (mod === 'inventory') return canInventory || canCustomersFolder;
            if (mod === 'maps') return canMaps || canPop;
            return true;
          })
          .slice(0, 15);
      } catch {
        recentActivities = [];
      }
    }

    res.json({
      ok: true,
      generatedAt: now.toISOString(),
      inventory: inventorySummary,
      maps: mapsSummary,
      pop: popSummary,
      recentActivities,
    });
  })
);

module.exports = router;
