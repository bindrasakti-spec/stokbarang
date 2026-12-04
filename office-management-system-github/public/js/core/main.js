/**
 * OMS Unified Bootstrap Entry Point — Menginisialisasi Single Login, Shell, Inventory & ISP Maps.
 */
(function (global) {
  'use strict';

  const OMS = (global.OMS = global.OMS || {});
  const REMEMBER_USERNAME_KEY = 'oms_remember_username';

  function refreshLucideIcons() {
    try {
      if (global.lucide && typeof global.lucide.createIcons === 'function') {
        global.lucide.createIcons();
      }
    } catch {
      // ignore icon init failure if offline
    }
  }
  global.refreshLucideIcons = refreshLucideIcons;

  function showToast(message, type = 'success') {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast ${type === 'error' ? 'error' : 'success'}`;
    toast.textContent = String(message || '');
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      setTimeout(() => toast.remove(), 250);
    }, 3600);
  }
  global.showToast = showToast;

  function updateHeaderDateDisplay() {
    const el = document.getElementById('current-date-display');
    if (!el) return;
    const now = new Date();
    el.textContent = now.toLocaleDateString('id-ID', {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }

  const PUBLIC_PLANS_VISIBILITY_KEY = 'oms_show_public_plans';

  function applyPublicPlansVisibility(show = true) {
    const visible = show !== false;
    try {
      localStorage.setItem(PUBLIC_PLANS_VISIBILITY_KEY, visible ? '1' : '0');
    } catch {}
    document.getElementById('public-navbar')?.classList.toggle('hidden', !visible);
    document.getElementById('login-register-switch')?.classList.toggle('hidden', !visible);
    document.querySelectorAll('.public-nav-btn[data-pub-tab="pricing"], .public-nav-btn[data-pub-tab="register"], .public-nav-btn[data-pub-tab="login"]').forEach((btn) => {
      btn.classList.toggle('hidden', !visible);
    });
    if (!visible) {
      document.getElementById('public-pricing-section')?.classList.add('hidden');
      const activeTab = document.querySelector('.public-nav-btn.active')?.getAttribute('data-pub-tab');
      if (activeTab === 'pricing' || activeTab === 'register') switchPublicTab('login');
    }
  }
  OMS.applyPublicPlansVisibility = applyPublicPlansVisibility;

  async function loadPublicPlansVisibility() {
    let localShow = true;
    try {
      localShow = localStorage.getItem(PUBLIC_PLANS_VISIBILITY_KEY) !== '0';
    } catch {}
    applyPublicPlansVisibility(localShow);
    if (global.location?.protocol === 'file:' || OMS.preview?.isActive?.()) return;
    try {
      const res = await fetch('/api/saas/public-display', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (typeof data?.show_on_login === 'boolean') {
          applyPublicPlansVisibility(data.show_on_login);
        }
      }
    } catch {}
  }

  function switchPublicTab(tabName = 'login') {
    let showPricing = true;
    try { showPricing = localStorage.getItem(PUBLIC_PLANS_VISIBILITY_KEY) !== '0'; } catch {}
    if ((tabName === 'pricing' || tabName === 'register') && !showPricing) tabName = 'login';

    const authContainer = document.getElementById('public-auth-container');
    const pricingSec = document.getElementById('public-pricing-section');
    const loginCard = document.getElementById('login-card-panel');
    const regCard = document.getElementById('register-card-panel');

    document.querySelectorAll('.public-nav-btn[data-pub-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-pub-tab') === tabName);
    });

    if (tabName === 'pricing') {
      authContainer?.classList.add('hidden');
      pricingSec?.classList.remove('hidden');
    } else if (tabName === 'register') {
      pricingSec?.classList.add('hidden');
      authContainer?.classList.remove('hidden');
      loginCard?.classList.add('hidden');
      regCard?.classList.remove('hidden');
    } else {
      pricingSec?.classList.add('hidden');
      authContainer?.classList.remove('hidden');
      regCard?.classList.add('hidden');
      loginCard?.classList.remove('hidden');
    }
    refreshLucideIcons();
  }
  global.switchPublicTab = switchPublicTab;

  function showLoginScreen(errMsg = '') {
    document.documentElement.classList.remove('auth-booting');
    document.getElementById('app-screen')?.classList.add('hidden');
    document.getElementById('login-screen')?.classList.remove('hidden');
    document.body.classList.remove('logged-in');
    switchPublicTab('login');

    const errEl = document.getElementById('login-error');
    if (errEl) {
      if (errMsg) {
        errEl.textContent = errMsg;
        errEl.classList.remove('hidden');
      } else {
        errEl.classList.add('hidden');
      }
    }
  }
  global.showLoginScreen = showLoginScreen;

  async function enterUnifiedApp(options = {}) {
    const isFreshLogin = Boolean(options?.isFreshLogin);
    const user = OMS.auth.getUser();
    if (!user) return showLoginScreen();

    document.documentElement.classList.remove('auth-booting');
    document.getElementById('login-screen')?.classList.add('hidden');
    document.getElementById('app-screen')?.classList.remove('hidden');
    document.body.classList.add('logged-in');

    updateHeaderDateDisplay();
    OMS.auth.applyRbacToDom();
    OMS.auth.scheduleSessionTimeout();
    if (!OMS.preview?.isActive?.() && OMS.api.getToken() && global.location?.protocol !== 'file:') {
      OMS.auth.refreshSessionFromServer?.().catch(() => {});
    }

    try {
      if (global.InventoryModule?.onUserSessionReady) {
        await global.InventoryModule.onUserSessionReady(user, { isFreshLogin });
      }
    } catch (err) {
      console.error('[OMS] Inventory session init error:', err);
    }
    try {
      if (global.BNMModule?.onUserSessionReady) {
        global.BNMModule.onUserSessionReady(user);
      }
    } catch (err) {
      console.error('[OMS] Maps session init error:', err);
    }

    const urlParams = new URLSearchParams(global.location.search || '');
    const reqFolder = String(urlParams.get('folder') || '').toUpperCase();
    const reqView = String(urlParams.get('view') || '').trim();
    let startView = OMS.router.getDefaultAllowedView();
    let startExtra = null;
    if (reqFolder === 'GMDP' && OMS.auth.hasPermission('customers_folder.view')) startView = 'gmdp';
    else if (reqFolder === 'GENAP' && OMS.auth.hasPermission('customers_folder.view')) startView = 'genap';
    else if (reqView) startView = reqView;
    else if (!isFreshLogin) {
      const saved = OMS.router.getSavedView?.();
      if (saved?.view) {
        startView = saved.view;
        startExtra = saved.extra || null;
      }
    }
    try {
      await OMS.router.navigate(startView, startExtra);
    } catch (err) {
      console.error('[OMS] Initial route navigation error:', err);
      showToast(err?.message || 'Sebagian data gagal dimuat saat inisialisasi.', 'error');
    }
    refreshLucideIcons();
  }
  global.enterUnifiedApp = enterUnifiedApp;

  function initLiquidWaterCursor() {
    const canvas = document.getElementById('liquid-cursor-canvas');
    if (!canvas || !canvas.getContext) return;
    if (global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const ctx = canvas.getContext('2d');
    const ripples = [];
    let w = 0;
    let h = 0;
    let lastSpawn = 0;

    function resize() {
      w = canvas.width = canvas.offsetWidth || global.innerWidth;
      h = canvas.height = canvas.offsetHeight || global.innerHeight;
    }
    resize();
    global.addEventListener('resize', resize);

    canvas.parentElement?.addEventListener('pointermove', (e) => {
      const now = performance.now();
      if (now - lastSpawn < 55) return;
      lastSpawn = now;
      const rect = canvas.getBoundingClientRect();
      ripples.push({
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
        r: 4,
        maxR: 68,
        alpha: 0.24,
      });
      if (ripples.length > 26) ripples.shift();
    });

    function tick() {
      ctx.clearRect(0, 0, w, h);
      for (let i = ripples.length - 1; i >= 0; i--) {
        const rp = ripples[i];
        rp.r += 1.4;
        rp.alpha *= 0.945;
        if (rp.alpha < 0.01 || rp.r >= rp.maxR) {
          ripples.splice(i, 1);
          continue;
        }
        ctx.beginPath();
        ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(99, 179, 237, ${rp.alpha.toFixed(3)})`;
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
      if (!document.getElementById('login-screen')?.classList.contains('hidden')) {
        global.requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, w, h);
      }
    }
    global.requestAnimationFrame(tick);
  }

  async function checkServerHealthBadge() {
    const badge = document.getElementById('connection-badge');
    const storageEl = document.getElementById('storage-mode-indicator');
    const previewBox = document.getElementById('preview-mode-box');

    if (global.location?.protocol === 'file:') {
      if (badge) {
        badge.className = 'badge badge-info';
        badge.textContent = '🖥️ Mode HTML Lokal (Tanpa Server Backend)';
      }
      if (storageEl) storageEl.textContent = '📄 Preview HTML';
      previewBox?.classList.remove('hidden');
      return;
    }

    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        const cloudOk = Boolean(data.supabaseConfigured && data.dbReady);
        if (badge) {
          badge.className = cloudOk ? 'badge badge-in' : 'badge badge-warning';
          badge.textContent = cloudOk
            ? '🟢 Sudah Terhubung Gess'
            : data.placeholderDetected
            ? '⚠️ Isi SUPABASE_URL & Key asli di file .env (masih contoh)'
            : data.supabaseConfigured
            ? `⚠️ Server Online (DB: ${data.dbError || 'Perlu Migrasi SQL'})`
            : '🖥️ Server Aktif (Supabase belum diisi di .env)';
        }
        if (storageEl) {
          storageEl.textContent = OMS.preview?.isActive?.()
            ? '👁️ Preview UI'
            : cloudOk
            ? '☁️ Supabase Cloud'
            : '🖥️ Server Lokal';
        }
        if (!cloudOk || OMS.preview?.hasPreviewQuery?.()) {
          previewBox?.classList.remove('hidden');
        }
        return;
      }
    } catch {
      // fall through
    }
    if (badge) {
      badge.className = 'badge badge-warning';
      badge.textContent = '⚠️ Koneksi server sedang memeriksa ulang';
    }
    previewBox?.classList.remove('hidden');
  }

  function bindAuthForms() {
    // Remember username
    try {
      const savedUser = localStorage.getItem(REMEMBER_USERNAME_KEY);
      const userInput = document.getElementById('login-username');
      const remCb = document.getElementById('remember-username');
      if (savedUser && userInput) {
        userInput.value = savedUser;
        if (remCb) remCb.checked = true;
      }
    } catch {
      // ignore storage failure
    }

    // Password visibility toggle
    document.getElementById('toggle-login-password')?.addEventListener('click', () => {
      const pwdInput = document.getElementById('login-password');
      if (!pwdInput) return;
      const show = pwdInput.type === 'password';
      pwdInput.type = show ? 'text' : 'password';
      const btn = document.getElementById('toggle-login-password');
      if (btn) {
        btn.innerHTML = show ? '<i data-lucide="eye-off"></i>' : '<i data-lucide="eye"></i>';
        refreshLucideIcons();
      }
    });

    const loginForm = document.getElementById('login-form');
    if (loginForm) {
      loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = document.getElementById('btn-login-submit');
        const btnTxt = document.getElementById('login-btn-text');
        const btnSpin = document.getElementById('login-btn-spinner');
        const errEl = document.getElementById('login-error');
        const username = document.getElementById('login-username')?.value.trim() || '';
        const password = document.getElementById('login-password')?.value || '';
        const remember = document.getElementById('remember-username')?.checked;

        if (errEl) errEl.classList.add('hidden');
        if (btn) btn.disabled = true;
        if (btnTxt) btnTxt.textContent = 'Memeriksa Sesi...';
        if (btnSpin) btnSpin.classList.remove('hidden');

        try {
          await OMS.auth.login(username, password);
          try {
            if (remember) localStorage.setItem(REMEMBER_USERNAME_KEY, username);
            else localStorage.removeItem(REMEMBER_USERNAME_KEY);
          } catch {
            // ignore
          }
          showToast(`Selamat datang, ${OMS.auth.getUser()?.full_name || username}!`);
          await enterUnifiedApp({ isFreshLogin: true });
        } catch (err) {
          if (errEl) {
            errEl.textContent = err.message || 'Gagal login';
            errEl.classList.remove('hidden');
          }
        } finally {
          if (btn) btn.disabled = false;
          if (btnTxt) btnTxt.textContent = 'Masuk ke Sistem';
          if (btnSpin) btnSpin.classList.add('hidden');
        }
      });
    }

    document.querySelectorAll('.public-nav-btn[data-pub-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchPublicTab(btn.getAttribute('data-pub-tab') || 'login');
      });
    });

    document.getElementById('btn-show-register')?.addEventListener('click', () => {
      switchPublicTab('register');
    });

    document.getElementById('btn-back-to-login')?.addEventListener('click', () => {
      switchPublicTab('login');
    });

    document.getElementById('btn-notif-goto-items')?.addEventListener('click', () => {
      document.getElementById('low-stock-popover')?.classList.add('hidden');
      OMS.router.navigate('master');
    });

    document.getElementById('btn-enter-ui-preview')?.addEventListener('click', async () => {
      if (OMS.preview?.enable) {
        OMS.preview.enable();
        if (global.InventoryModule?.init) {
          await global.InventoryModule.init().catch(() => {});
        }
        const storageEl = document.getElementById('storage-mode-indicator');
        if (storageEl) storageEl.textContent = '👁️ Preview UI';
        showToast('Mode Preview UI aktif (data contoh non-produksi).');
        await enterUnifiedApp({ isFreshLogin: true });
      }
    });

    document.getElementById('btn-exit-preview-mode')?.addEventListener('click', () => {
      OMS.auth.logout('Keluar dari Mode Preview UI.');
    });
  }

  global.addEventListener('load', refreshLucideIcons);

  document.addEventListener('DOMContentLoaded', async () => {
    // Failsafe anti white-screen jika auth-booting masih aktif > 4 detik
    setTimeout(() => {
      const appVis = !document.getElementById('app-screen')?.classList.contains('hidden');
      const loginVis = !document.getElementById('login-screen')?.classList.contains('hidden');
      if (!appVis && !loginVis) {
        document.documentElement.classList.remove('auth-booting');
        showLoginScreen();
      }
    }, 4000);

    try {
      refreshLucideIcons();
      updateHeaderDateDisplay();
      bindAuthForms();
      OMS.router.bindShellEvents();
      OMS.settings.init();
      OMS.users.init();
      loadPublicPlansVisibility();

      const previewBoot = Boolean(OMS.preview?.hasPreviewQuery?.() || OMS.preview?.isActive?.());
      if (previewBoot && OMS.preview?.enable) {
        OMS.preview.enable();
      }

      checkServerHealthBadge();
      initLiquidWaterCursor();

      if (global.InventoryModule?.init) {
        await global.InventoryModule.init().catch((err) => {
          console.warn('[OMS] Init paket publik gagal:', err);
        });
      }

      if (previewBoot) {
        const storageEl = document.getElementById('storage-mode-indicator');
        if (storageEl) storageEl.textContent = '👁️ Preview UI';
        await enterUnifiedApp();
        return;
      }

      const token = OMS.api.getToken();
      const cachedUser = OMS.auth.getUser();
      if (token && cachedUser && global.location?.protocol !== 'file:') {
        const fresh = await OMS.auth.refreshSessionFromServer();
        if (fresh) {
          await enterUnifiedApp();
          return;
        }
      }
      showLoginScreen();
    } catch (err) {
      console.error('[OMS] Fatal startup recovery:', err);
      showLoginScreen('Terjadi gangguan saat memuat sesi. Silakan login kembali.');
    }
  });
})(window);
