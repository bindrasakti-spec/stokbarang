-- ============================================================================
-- OFFICE MANAGEMENT SYSTEM — SEED CLI COMMAND LIBRARY ZTE C320 (v1.0)
-- Menambahkan Model ZTE C320, Profil Firmware, dan Library CLI ZTE GPON lengkap
-- (termasuk cek redaman optical power per PON) secara aman & idempoten.
-- ============================================================================

DO $$
DECLARE
  v_brand_id BIGINT;
  v_model_id BIGINT;
  v_fw_id BIGINT;
  v_cat_rx BIGINT;
  v_cat_opt BIGINT;
  v_cat_onu_info BIGINT;
  v_cat_onu_stat BIGINT;
  v_cat_onu_reg BIGINT;
  v_cat_pon BIGINT;
  v_cat_traffic BIGINT;
  v_cat_vlan BIGINT;
  v_cat_dba BIGINT;
  v_cat_alarm BIGINT;
  v_cat_sys BIGINT;
  v_cat_dev BIGINT;
  v_cat_bak BIGINT;
BEGIN
  -- 1. Pastikan Brand ZTE ada
  SELECT id INTO v_brand_id FROM public.olt_brands WHERE workspace_id = 1 AND UPPER(code) = 'ZTE' LIMIT 1;
  IF v_brand_id IS NULL THEN
    INSERT INTO public.olt_brands (workspace_id, name, code, manufacturer, description, status)
    VALUES (1, 'ZTE', 'ZTE', 'ZTE Corporation', 'OLT ZTE GPON/EPON (C300, C320, C100, dll.)', 'active')
    RETURNING id INTO v_brand_id;
  END IF;

  -- 2. Pastikan Model C320 ada
  SELECT id INTO v_model_id FROM public.olt_models WHERE workspace_id = 1 AND brand_id = v_brand_id AND UPPER(model_code) = 'C320' LIMIT 1;
  IF v_model_id IS NULL THEN
    INSERT INTO public.olt_models (workspace_id, brand_id, model_name, model_code, firmware_version, cli_access_type, default_prompt, description, status)
    VALUES (1, v_brand_id, 'ZXA10 C320', 'C320', 'V2.1.0', 'ssh_telnet', '#', 'ZTE ZXA10 C320 GPON OLT', 'active')
    RETURNING id INTO v_model_id;
  END IF;

  -- 3. Profil Firmware V1.2.5 & V2.1.0 (sesuai Manual CLI ZXA10 C320)
  SELECT id INTO v_fw_id FROM public.olt_firmware_profiles WHERE workspace_id = 1 AND model_id = v_model_id AND firmware_version = 'V1.2.5' LIMIT 1;
  IF v_fw_id IS NULL THEN
    INSERT INTO public.olt_firmware_profiles (workspace_id, model_id, firmware_version, prompt_pattern, pagination_config, compatibility_notes)
    VALUES (
      1, v_model_id, 'V1.2.5', '^ZXAN(?:\\([a-z0-9_-]+\\))?[>#]\\s*$',
      '{"enabled":true,"promptPattern":"--More--","continueKey":" "}'::jsonb,
      'ZXA10 C320 Configuration Manual (CLI) V1.2.5 / V2.1.0 GPON & EPON'
    ) RETURNING id INTO v_fw_id;
  END IF;

  -- 4. Ambil ID Kategori CLI
  SELECT id INTO v_cat_rx FROM public.olt_cli_categories WHERE workspace_id = 1 AND LOWER(category_name) = 'rx / tx power' LIMIT 1;
  SELECT id INTO v_cat_opt FROM public.olt_cli_categories WHERE workspace_id = 1 AND LOWER(category_name) = 'optical power' LIMIT 1;
  SELECT id INTO v_cat_onu_info FROM public.olt_cli_categories WHERE workspace_id = 1 AND LOWER(category_name) = 'onu / ont information' LIMIT 1;
  SELECT id INTO v_cat_onu_stat FROM public.olt_cli_categories WHERE workspace_id = 1 AND LOWER(category_name) = 'onu status' LIMIT 1;
  SELECT id INTO v_cat_onu_reg FROM public.olt_cli_categories WHERE workspace_id = 1 AND LOWER(category_name) = 'onu registration' LIMIT 1;
  SELECT id INTO v_cat_pon FROM public.olt_cli_categories WHERE workspace_id = 1 AND LOWER(category_name) = 'pon information' LIMIT 1;
  SELECT id INTO v_cat_traffic FROM public.olt_cli_categories WHERE workspace_id = 1 AND LOWER(category_name) = 'traffic monitoring' LIMIT 1;
  SELECT id INTO v_cat_vlan FROM public.olt_cli_categories WHERE workspace_id = 1 AND LOWER(category_name) = 'vlan configuration' LIMIT 1;
  SELECT id INTO v_cat_dba FROM public.olt_cli_categories WHERE workspace_id = 1 AND LOWER(category_name) = 'dba profile' LIMIT 1;
  SELECT id INTO v_cat_alarm FROM public.olt_cli_categories WHERE workspace_id = 1 AND LOWER(category_name) = 'alarm monitoring' LIMIT 1;
  SELECT id INTO v_cat_sys FROM public.olt_cli_categories WHERE workspace_id = 1 AND LOWER(category_name) = 'system information' LIMIT 1;
  SELECT id INTO v_cat_dev FROM public.olt_cli_categories WHERE workspace_id = 1 AND LOWER(category_name) = 'device information' LIMIT 1;
  SELECT id INTO v_cat_bak FROM public.olt_cli_categories WHERE workspace_id = 1 AND LOWER(category_name) = 'configuration backup' LIMIT 1;

  -- 5. Insert CLI Commands ZTE C320 (jika belum ada nama command yang sama pada model C320)
  INSERT INTO public.olt_cli_commands (
    workspace_id, brand_id, model_id, firmware_profile_id, category_id,
    command_name, cli_command, description, parameter_schema, required_mode, timeout, permission_level, status
  )
  SELECT 1, v_brand_id, v_model_id, v_fw_id, c.cat_id, c.cmd_name, c.cli_cmd, c.descr, c.params::jsonb, 'privileged', 15000, 'monitoring', 'active'
  FROM (VALUES
    (v_cat_rx, 'Cek Redaman RX Semua ONU per PON', 'show pon power onu-rx gpon-olt_{FRAME}/{SLOT}/{PON}', 'Menampilkan redaman RX optik (dBm) seluruh ONU pada 1 port PON ZTE C320', '[{"name":"FRAME","type":"number","default":"1","required":true},{"name":"SLOT","type":"number","default":"2","required":true},{"name":"PON","type":"number","default":"1","required":true}]'),
    (v_cat_rx, 'Cek Redaman TX Semua ONU per PON', 'show pon power onu-tx gpon-olt_{FRAME}/{SLOT}/{PON}', 'Menampilkan daya TX optik (dBm) seluruh ONU pada 1 port PON', '[{"name":"FRAME","type":"number","default":"1","required":true},{"name":"SLOT","type":"number","default":"2","required":true},{"name":"PON","type":"number","default":"1","required":true}]'),
    (v_cat_rx, 'Cek Redaman OLT RX per PON', 'show pon power olt-rx gpon-olt_{FRAME}/{SLOT}/{PON}', 'Menampilkan daya terima OLT dari seluruh ONU pada 1 port PON', '[{"name":"FRAME","type":"number","default":"1","required":true},{"name":"SLOT","type":"number","default":"2","required":true},{"name":"PON","type":"number","default":"1","required":true}]'),
    (v_cat_opt, 'Cek Attenuation (Redaman) per PON', 'show pon power attenuation gpon-olt_{FRAME}/{SLOT}/{PON}', 'Menampilkan total redaman upstream/downstream per port PON', '[{"name":"FRAME","type":"number","default":"1","required":true},{"name":"SLOT","type":"number","default":"2","required":true},{"name":"PON","type":"number","default":"1","required":true}]'),
    (v_cat_opt, 'Cek Redaman Detail 1 ONU', 'show pon power attenuation gpon-onu_{FRAME}/{SLOT}/{PON}:{ONU_ID}', 'Menampilkan detail optical power & redaman untuk 1 ONU spesifik', '[{"name":"FRAME","type":"number","default":"1","required":true},{"name":"SLOT","type":"number","default":"2","required":true},{"name":"PON","type":"number","default":"1","required":true},{"name":"ONU_ID","type":"number","default":"1","required":true}]'),
    (v_cat_onu_stat, 'Status Semua ONU per PON', 'show gpon onu state gpon-olt_{FRAME}/{SLOT}/{PON}', 'Menampilkan status working/offline/LOS/DyingGasp semua ONU di port PON', '[{"name":"FRAME","type":"number","default":"1","required":true},{"name":"SLOT","type":"number","default":"2","required":true},{"name":"PON","type":"number","default":"1","required":true}]'),
    (v_cat_onu_info, 'Daftar ONU & SN per PON (BaseInfo)', 'show gpon onu baseinfo gpon-olt_{FRAME}/{SLOT}/{PON}', 'Menampilkan tipe ONU, Serial Number, dan nama pelanggan per port PON', '[{"name":"FRAME","type":"number","default":"1","required":true},{"name":"SLOT","type":"number","default":"2","required":true},{"name":"PON","type":"number","default":"1","required":true}]'),
    (v_cat_onu_info, 'Detail Informasi 1 ONU', 'show gpon onu detail-info gpon-onu_{FRAME}/{SLOT}/{PON}:{ONU_ID}', 'Menampilkan detail lengkap 1 ONU (nama, jarak, uptime, log offline)', '[{"name":"FRAME","type":"number","default":"1","required":true},{"name":"SLOT","type":"number","default":"2","required":true},{"name":"PON","type":"number","default":"1","required":true},{"name":"ONU_ID","type":"number","default":"1","required":true}]'),
    (v_cat_onu_info, 'Cari ONU Berdasarkan Serial Number', 'show gpon onu by sn {SN}', 'Mencari lokasi Frame/Slot/PON ONU berdasarkan Serial Number', '[{"name":"SN","type":"text","default":"","required":true}]'),
    (v_cat_onu_reg, 'Cek ONU Baru Belum Terdaftar (Uncfg)', 'show gpon onu uncfg', 'Menampilkan seluruh ONU baru (autofind) di semua port PON', '[]'),
    (v_cat_onu_reg, 'Cek ONU Uncfg per PON', 'show gpon onu uncfg gpon-olt_{FRAME}/{SLOT}/{PON}', 'Menampilkan ONU baru yang terdeteksi pada port PON tertentu', '[{"name":"FRAME","type":"number","default":"1","required":true},{"name":"SLOT","type":"number","default":"2","required":true},{"name":"PON","type":"number","default":"1","required":true}]'),
    (v_cat_pon, 'Status Interface GPON-OLT per PON', 'show interface gpon-olt_{FRAME}/{SLOT}/{PON}', 'Menampilkan status operasional & informasi port PON', '[{"name":"FRAME","type":"number","default":"1","required":true},{"name":"SLOT","type":"number","default":"2","required":true},{"name":"PON","type":"number","default":"1","required":true}]'),
    (v_cat_traffic, 'Monitoring Trafik Port PON', 'show interface gpon-olt_{FRAME}/{SLOT}/{PON} statistics', 'Menampilkan statistik trafik RX/TX paket & bandwidth pada port PON', '[{"name":"FRAME","type":"number","default":"1","required":true},{"name":"SLOT","type":"number","default":"2","required":true},{"name":"PON","type":"number","default":"1","required":true}]'),
    (v_cat_dev, 'Status Card / Slot Board OLT', 'show card', 'Menampilkan daftar slot board (GTGO/GTGH/SMXA) beserta statusnya', '[]'),
    (v_cat_sys, 'Informasi Versi Firmware & System', 'show version', 'Menampilkan versi software, hardware, dan uptime ZTE C320', '[]'),
    (v_cat_alarm, 'Cek Alarm Aktif OLT', 'show alarm active', 'Menampilkan daftar alarm perangkat yang sedang aktif', '[]'),
    (v_cat_vlan, 'Ringkasan VLAN OLT', 'show vlan summary', 'Menampilkan ringkasan VLAN aktif pada perangkat OLT', '[]'),
    (v_cat_dba, 'Daftar DBA / T-CONT Profile', 'show gpon profile tcont', 'Menampilkan daftar profil bandwidth T-CONT GPON', '[]'),
    (v_cat_onu_info, 'Daftar Tipe ONU GPON', 'show onu-type gpon', 'Menampilkan tipe ONU GPON bawaan/kustom (F601, F620, F660, dll.)', '[]'),
    (v_cat_onu_info, 'Daftar Tipe ONU EPON', 'show onu-type epon', 'Menampilkan tipe ONU EPON pada ZXA10 C320', '[]'),
    (v_cat_onu_reg, 'Cek ONU EPON Unauthenticated', 'show onu unauthentication epon-olt_{FRAME}/{SLOT}/{PON}', 'Menampilkan ONU EPON baru yang belum terautentikasi', '[{"name":"FRAME","type":"number","default":"1","required":true},{"name":"SLOT","type":"number","default":"2","required":true},{"name":"PON","type":"number","default":"1","required":true}]'),
    (v_cat_onu_info, 'Detail ONU EPON', 'show onu detail-info epon-onu_{FRAME}/{SLOT}/{PON}:{ONU_ID}', 'Menampilkan status & MAC detail 1 ONU EPON', '[{"name":"FRAME","type":"number","default":"1","required":true},{"name":"SLOT","type":"number","default":"2","required":true},{"name":"PON","type":"number","default":"1","required":true},{"name":"ONU_ID","type":"number","default":"1","required":true}]'),
    (v_cat_vlan, 'Cek VLAN Port Uplink / Smartgroup', 'show vlan port {PORT}', 'Menampilkan konfigurasi VLAN tagged/untagged pada port uplink (mis. gei_1/3/1)', '[{"name":"PORT","type":"text","default":"gei_1/3/1","required":true}]'),
    (v_cat_vlan, 'Cek Service-Port VLAN ONU', 'show service-port interface {ONU_IF}', 'Menampilkan mapping service-port & VLAN pada interface ONU', '[{"name":"ONU_IF","type":"text","default":"gpon-onu_1/1/1:1","required":true}]'),
    (v_cat_dev, 'Status Fan & Suhu Chassis', 'show fan', 'Menampilkan kecepatan fan tray & suhu lingkungan ZXA10 C320', '[]'),
    (v_cat_sys, 'Status SSH & Security Server', 'show ssh', 'Menampilkan konfigurasi SSH server pada ZXA10 C320', '[]'),
    (v_cat_bak, 'Lihat Running Config Port PON', 'show running-config interface gpon-olt_{FRAME}/{SLOT}/{PON}', 'Menampilkan konfigurasi aktif pada port PON terpilih', '[{"name":"FRAME","type":"number","default":"1","required":true},{"name":"SLOT","type":"number","default":"2","required":true},{"name":"PON","type":"number","default":"1","required":true}]')
  ) AS c(cat_id, cmd_name, cli_cmd, descr, params)
  WHERE NOT EXISTS (
    SELECT 1 FROM public.olt_cli_commands ex
    WHERE ex.workspace_id = 1 AND ex.model_id = v_model_id AND LOWER(ex.command_name) = LOWER(c.cmd_name)
  );
END $$;
