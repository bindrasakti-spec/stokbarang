-- Reset seluruh data operasional Inventory, Pelanggan Folder, Activity Log, ISP Maps, dan POP Devices
-- (Data akun users, roles, workspaces, dan paket langganan SaaS tetap dipertahankan untuk deploy)

TRUNCATE TABLE
  public.transactions,
  public.items,
  public.folder_logs,
  public.folder_monthly_manual,
  public.folder_deleted_months,
  public.folder_yearly_manual,
  public.folder_deleted_years,
  public.pop_device_photos,
  public.pop_device_monitoring,
  public.pop_device_history,
  public.pop_device_maintenance,
  public.pop_devices
RESTART IDENTITY CASCADE;

UPDATE public.folder_settings SET base_customers = 0;

DELETE FROM public.activity_logs
WHERE target NOT IN ('WA_LOW_STOCK_SETTINGS', 'BACKUP_EMAIL_SCHEDULE', 'CUSTOMER_FOLDERS_LIST', 'PUBLIC_PLANS_DISPLAY');

UPDATE public.bnm_app_state
SET payload = '{
  "areas": [],
  "pops": [],
  "odcs": [],
  "odps": [],
  "customers": [],
  "jointboxes": [],
  "poles": [],
  "spareCables": [],
  "cables": [],
  "olts": [],
  "oltOdcLinks": [],
  "customMarkerIcons": {},
  "auditLogs": []
}'::jsonb,
updated_at = NOW();
