/**
 * OMS Core Auth & RBAC Helper — Autentikasi terpusat, sesi, role & permission matrix.
 */
(function (global) {
  'use strict';

  const OMS = (global.OMS = global.OMS || {});
  const SESSION_MAX_MS = 6 * 60 * 60 * 1000; // 6 jam
  const USER_KEY = 'oms_user';
  const LEGACY_USER_KEY = 'stokpintar_user';
  const LOGIN_AT_KEY = 'oms_login_at';
  const LEGACY_LOGIN_AT_KEY = 'stokpintar_login_at';
  const LAST_VIEW_KEY = 'oms_last_view_v1';

  const state = {
    user: null,
    workspace: null,
    subscription: null,
    sessionTimer: null,
    listeners: new Set(),
  };

  const ROLE_LABELS = {
    superadmin: 'Super Admin',
    supervisor: 'Supervisor',
    admin_inventory: 'Admin Inventory',
    admin_network: 'Admin Network',
    teknisi: 'Teknisi',
    staff_gudang: 'Staff Gudang',
    admin: 'Admin Pelanggan',
    spesial: 'Spesial Operasional',
    viewer: 'Viewer',
  };

  function getUser() {
    if (state.user) return state.user;
    try {
      const raw = sessionStorage.getItem(USER_KEY) || sessionStorage.getItem(LEGACY_USER_KEY);
      if (!raw) return null;
      const loginAt = Number(sessionStorage.getItem(LOGIN_AT_KEY) || sessionStorage.getItem(LEGACY_LOGIN_AT_KEY) || 0);
      if (loginAt && Date.now() - loginAt > SESSION_MAX_MS) {
        clearSession();
        return null;
      }
      state.user = JSON.parse(raw);
      return state.user;
    } catch {
      return null;
    }
  }

  function setSession({ token, user, workspace = null, subscription = null, preserveLoginAt = false }) {
    if (token) OMS.api.setToken(token);
    state.user = user || null;
    state.workspace = workspace || null;
    state.subscription = subscription || null;

    if (user) {
      const json = JSON.stringify(user);
      const existingLoginAt = sessionStorage.getItem(LOGIN_AT_KEY) || sessionStorage.getItem(LEGACY_LOGIN_AT_KEY);
      const nowStr = (preserveLoginAt && existingLoginAt) ? existingLoginAt : String(Date.now());
      sessionStorage.setItem(USER_KEY, json);
      sessionStorage.setItem(LEGACY_USER_KEY, json);
      sessionStorage.setItem(LOGIN_AT_KEY, nowStr);
      sessionStorage.setItem(LEGACY_LOGIN_AT_KEY, nowStr);
    }
    notifyListeners();
  }

  function clearSession() {
    OMS.api.setToken('');
    state.user = null;
    state.workspace = null;
    state.subscription = null;
    [USER_KEY, LEGACY_USER_KEY, LOGIN_AT_KEY, LEGACY_LOGIN_AT_KEY, LAST_VIEW_KEY].forEach((k) => sessionStorage.removeItem(k));
    if (state.sessionTimer) {
      clearTimeout(state.sessionTimer);
      state.sessionTimer = null;
    }
    notifyListeners();
  }

  function isSuperRole(user) {
    if (!user) return false;
    const r = String(user.role || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
    return r === 'superadmin' || r === 'super_admin' || r === 'owner';
  }

  function hasPermission(perm) {
    const u = getUser();
    if (!u) return false;
    if (isSuperRole(u)) return true;
    return Array.isArray(u.permissions) && u.permissions.includes(perm);
  }

  function hasAnyPermission(perms = []) {
    const u = getUser();
    if (!u) return false;
    if (isSuperRole(u)) return true;
    const set = new Set(Array.isArray(u.permissions) ? u.permissions : []);
    return perms.some((p) => set.has(p));
  }

  function getAllowedAreas() {
    const u = getUser();
    if (!u) return [];
    const role = String(u.role || '').toLowerCase();
    if (isSuperRole(u) || role === 'spesial') return null;
    const areas = Array.isArray(u.areas) ? u.areas.filter(Boolean) : [];
    if (areas.length === 0 || areas.includes('ALL')) return null;
    return areas;
  }

  function isSuperadmin() {
    return isSuperRole(getUser());
  }

  function isPlatformAdmin() {
    const u = getUser();
    return Boolean(u && (u.is_platform_admin || isSuperadmin() || String(u.username || '').toLowerCase() === 'superadmin'));
  }

  function canViewDeviceSecrets() {
    const u = getUser();
    if (!u) return false;
    const r = String(u.role || '').toLowerCase();
    return r === 'superadmin' || r === 'supervisor' || r === 'owner';
  }

  function getRoleLabel(role) {
    const r = String(role || '').toLowerCase();
    return ROLE_LABELS[r] || role || '-';
  }

  function notifyListeners() {
    state.listeners.forEach((cb) => {
      try { cb(state.user); } catch { /* ignore */ }
    });
  }

  function onChange(cb) {
    if (typeof cb === 'function') state.listeners.add(cb);
  }

  function applyRbacToDom() {
    const u = getUser();
    if (!u) return;

    document.querySelectorAll('[data-perm]').forEach((el) => {
      const p = el.getAttribute('data-perm');
      if (!p) return;
      el.classList.toggle('hidden', !hasPermission(p));
    });

    document.querySelectorAll('[data-any-perm]').forEach((el) => {
      const raw = el.getAttribute('data-any-perm') || '';
      const list = raw.split(',').map((s) => s.trim()).filter(Boolean);
      el.classList.toggle('hidden', !hasAnyPermission(list));
    });

    document.querySelectorAll('.platform-admin-only').forEach((el) => {
      el.classList.toggle('hidden', !isPlatformAdmin());
    });

    // Sembunyikan grup sidebar (.sidebar-divider & .nav-section) jika tidak ada item visible
    const dividers = Array.from(document.querySelectorAll('#app-sidebar .sidebar-divider'));
    dividers.forEach((divEl) => {
      let hasVisible = false;
      let el = divEl.nextElementSibling;
      while (el && !el.classList.contains('sidebar-divider')) {
        const directVisible = el.classList.contains('nav-item') && !el.classList.contains('hidden');
        const nestedVisible = Boolean(el.querySelector && el.querySelector('.nav-item:not(.hidden)'));
        if (directVisible || nestedVisible) {
          hasVisible = true;
          break;
        }
        el = el.nextElementSibling;
      }
      divEl.classList.toggle('hidden', !hasVisible);
    });

    document.querySelectorAll('.nav-section').forEach((sec) => {
      const visibleItems = Array.from(sec.querySelectorAll('.nav-item')).filter((b) => !b.classList.contains('hidden'));
      sec.classList.toggle('hidden', visibleItems.length === 0);
    });

    // Update header & sidebar identitas user
    const displayName = u.full_name || u.username || '-';
    const roleName = u.custom_role_name || getRoleLabel(u.role);
    const initials = displayName
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => (s[0] || '').toUpperCase())
      .join('') || 'U';

    const elMap = {
      'current-user-name': displayName,
      'current-user-role': roleName,
      'current-user-avatar': initials,
      'sidebar-user-name': displayName,
      'sidebar-user-role': roleName,
      'sidebar-avatar': initials,
      'header-avatar-dot': initials,
      'topbar-user-name': displayName,
      'topbar-role-badge': roleName,
      'header-user-name': displayName,
      'header-user-role': roleName,
    };
    Object.entries(elMap).forEach(([id, val]) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    });
    if (typeof global.refreshLucideIcons === 'function') global.refreshLucideIcons();
  }

  function scheduleSessionTimeout() {
    if (state.sessionTimer) clearTimeout(state.sessionTimer);
    const loginAt = Number(sessionStorage.getItem(LOGIN_AT_KEY) || Date.now());
    const remaining = Math.max(1000, SESSION_MAX_MS - (Date.now() - loginAt));
    state.sessionTimer = setTimeout(() => {
      logout('Sesi login 6 jam telah berakhir. Silakan login kembali.');
    }, remaining);
  }

  async function refreshSessionFromServer() {
    const token = OMS.api.getToken();
    if (!token) return null;
    try {
      const me = await OMS.api.apiFetch('/api/auth/me');
      if (me && me.user) {
        setSession({
          token,
          user: me.user,
          workspace: me.workspace || null,
          subscription: me.subscription || null,
          preserveLoginAt: true,
        });
        applyRbacToDom();
        return me.user;
      }
    } catch {
      clearSession();
    }
    return null;
  }

  async function login(username, password) {
    const res = await OMS.api.apiFetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    if (!res || !res.token || !res.user) {
      throw new Error('Respons login dari server tidak valid');
    }
    setSession({
      token: res.token,
      user: res.user,
      workspace: res.workspace || null,
      subscription: res.subscription || null,
    });
    scheduleSessionTimeout();
    return res;
  }

  async function logout(reasonMsg = '') {
    const wasPreview = Boolean(OMS.preview?.isActive?.());
    if (wasPreview && typeof OMS.preview?.disable === 'function') {
      OMS.preview.disable();
    }
    try {
      if (!wasPreview && OMS.api.getToken() && global.location?.protocol !== 'file:') {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${OMS.api.getToken()}` },
        }).catch(() => {});
      }
    } catch {
      // ignore
    }
    clearSession();
    if (typeof global.showLoginScreen === 'function') {
      global.showLoginScreen(reasonMsg);
    } else {
      document.getElementById('app-screen')?.classList.add('hidden');
      document.getElementById('login-screen')?.classList.remove('hidden');
      document.body.classList.remove('logged-in');
    }
  }

  function handleUnauthorized() {
    logout('Sesi Anda telah berakhir. Silakan login kembali.');
  }

  OMS.auth = {
    getUser,
    getWorkspace: () => state.workspace,
    getSubscription: () => state.subscription,
    setSession,
    clearSession,
    hasPermission,
    hasAnyPermission,
    getAllowedAreas,
    isSuperadmin,
    isPlatformAdmin,
    canViewDeviceSecrets,
    getRoleLabel,
    applyRbacToDom,
    scheduleSessionTimeout,
    refreshSessionFromServer,
    login,
    logout,
    handleUnauthorized,
    onChange,
  };
})(window);
