/**
 * OMS Core API Client — Klien HTTP terpadu (JWT Bearer, 401 session handler).
 */
(function (global) {
  'use strict';

  const OMS = (global.OMS = global.OMS || {});
  const TOKEN_KEY = 'oms_token';
  const LEGACY_TOKEN_KEY = 'stokpintar_token';

  function getToken() {
    return (
      sessionStorage.getItem(TOKEN_KEY) ||
      sessionStorage.getItem(LEGACY_TOKEN_KEY) ||
      ''
    );
  }

  function setToken(token) {
    if (token) {
      sessionStorage.setItem(TOKEN_KEY, token);
      sessionStorage.setItem(LEGACY_TOKEN_KEY, token);
    } else {
      sessionStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(LEGACY_TOKEN_KEY);
    }
  }

  async function apiFetch(url, options = {}) {
    const token = getToken();
    const headers = Object.assign(
      { 'Content-Type': 'application/json' },
      options.headers || {}
    );
    if (options.body instanceof FormData) {
      delete headers['Content-Type'];
    }
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch(url, {
      ...options,
      headers,
      cache: options.cache || 'no-store',
    });

    const contentType = String(res.headers.get('content-type') || '');
    const data = contentType.includes('application/json')
      ? await res.json().catch(() => ({}))
      : await res.text().catch(() => '');

    const isTokenExpired = res.status === 401 || (res.status === 403 && (data?.code === 'TOKEN_EXPIRED' || /token tidak valid|telah berakhir/i.test(String(data?.error || ''))));
    if (isTokenExpired && token && !url.includes('/api/auth/login') && !url.includes('/api/auth/register')) {
      if (typeof OMS.auth?.handleUnauthorized === 'function') {
        OMS.auth.handleUnauthorized();
      }
      const msg = (data && (data.error || data.message)) || 'Sesi login berakhir. Silakan login kembali.';
      throw new Error(msg);
    }

    if (!res.ok) {
      const msg = (data && (data.error || data.message)) || `Permintaan gagal (${res.status})`;
      const err = new Error(msg);
      err.status = res.status;
      err.payload = data;
      throw err;
    }

    return data;
  }

  async function checkHealth() {
    if (global.location && global.location.protocol === 'file:') {
      return { ok: false, fileProtocol: true };
    }
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (!res.ok) return { ok: false };
      return await res.json();
    } catch {
      return { ok: false };
    }
  }

  OMS.api = {
    TOKEN_KEY,
    getToken,
    setToken,
    apiFetch,
    checkHealth,
  };
})(window);
