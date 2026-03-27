/*
 * Copyright (c) 2026 ferrumfox.
 * All rights reserved.
 * SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
 */
/* AESXY — runs in MAIN world on vk.com: capture access_token + serve VK API from page context */
(function () {
  if (window.__AESXY_VK_WORLD_INIT__) return;
  window.__AESXY_VK_WORLD_INIT__ = true;

  let token = null;
  const origFetch = window.fetch.bind(window);
  const AUTH_ERROR_CODES = new Set([5, 28, 1117]);

  function setToken(t) {
    if (!t || typeof t !== 'string') return false;
    token = t;
    window.__AESXY_VK_TOKEN__ = t;
    return true;
  }

  function captureTokenFromUrl(urlStr) {
    try {
      const u = new URL(String(urlStr), location.origin);
      const t = u.searchParams.get('access_token');
      if (t) {
        setToken(t);
      }
    } catch (_) {}
  }

  function captureTokenFromBody(body) {
    if (typeof body !== 'string' || body.indexOf('access_token=') === -1) return;
    try {
      const params = new URLSearchParams(body);
      const t = params.get('access_token');
      if (t) {
        setToken(t);
      }
    } catch (_) {
      const m = body.match(/access_token=([^&]+)/);
      if (m) {
        setToken(decodeURIComponent(m[1]));
      }
    }
  }

  function tokenFromStorageLike() {
    const storages = [window.localStorage, window.sessionStorage];
    const rx = /([A-Za-z0-9_-]{60,})/g;
    for (const st of storages) {
      if (!st) continue;
      try {
        for (let i = 0; i < st.length; i++) {
          const k = st.key(i) || '';
          if (!/token|auth|oauth|api/i.test(k)) continue;
          const v = String(st.getItem(k) || '');
          if (!v) continue;
          const m = v.match(rx);
          if (m && m[0]) return m[0];
        }
      } catch (_) {}
    }
    return '';
  }

  function ensureToken() {
    if (token || window.__AESXY_VK_TOKEN__) {
      return token || window.__AESXY_VK_TOKEN__;
    }
    const t = tokenFromStorageLike();
    if (t) setToken(t);
    return token || window.__AESXY_VK_TOKEN__ || null;
  }

  function isAuthExpiredResponse(data) {
    const e = data && data.error;
    const code = Number(e && e.error_code);
    return AUTH_ERROR_CODES.has(code);
  }

  window.fetch = function (...args) {
    try {
      const input = args[0];
      const init = args[1] || {};
      const u = typeof input === 'string' ? input : input && input.url;
      if (u && String(u).indexOf('api.vk.com') !== -1) {
        captureTokenFromUrl(u);
      }
      if (init.body) {
        if (typeof init.body === 'string') captureTokenFromBody(init.body);
      }
    } catch (_) {}
    return origFetch.apply(window, args);
  };

  const XOpen = XMLHttpRequest.prototype.open;
  const XSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__aesxy_url = url;
    try {
      const u = String(url || '');
      if (u.indexOf('api.vk.com') !== -1) {
        const abs = u.startsWith('http') ? u : 'https://api.vk.com' + (u.startsWith('/') ? u : '/' + u);
        captureTokenFromUrl(abs);
      }
    } catch (_) {}
    return XOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    try {
      const u = this.__aesxy_url;
      if (u && String(u).indexOf('api.vk.com') !== -1) {
        if (typeof body === 'string') captureTokenFromBody(body);
      }
    } catch (_) {}
    return XSend.apply(this, arguments);
  };

  window.addEventListener(
    'message',
    async function (ev) {
      if (ev.source !== window || !ev.data || ev.data.type !== 'AESXY_FROM_CS') return;
      const { requestId, method, params, action, uploadUrl, fileBase64, fileName } = ev.data;

      if (action === 'uploadDoc' && uploadUrl && fileBase64) {
        try {
          const binStr = atob(fileBase64);
          const n = binStr.length;
          const bin = new Uint8Array(n);
          for (let i = 0; i < n; i++) bin[i] = binStr.charCodeAt(i);
          const blob = new Blob([bin], { type: 'application/octet-stream' });
          const fd = new FormData();
          fd.append('file', blob, fileName || 'encrypted.aesxy');
          const r = await origFetch(uploadUrl, { method: 'POST', body: fd });
          const txt = await r.text();
          let j = null;
          try {
            j = JSON.parse(txt);
          } catch (_) {}
          window.postMessage(
            {
              type: 'AESXY_FROM_PAGE',
              requestId,
              data: { aesxy_upload: true, httpOk: r.ok, status: r.status, json: j, raw: txt }
            },
            '*'
          );
        } catch (e) {
          window.postMessage(
            {
              type: 'AESXY_FROM_PAGE',
              requestId,
              error: String(e && e.message ? e.message : e)
            },
            '*'
          );
        }
        return;
      }

      const t = ensureToken();
      if (!t) {
        window.postMessage(
          {
            type: 'AESXY_FROM_PAGE',
            requestId,
            error: 'no_token',
            hint: 'Откройте vk.com/im и подождите загрузки (нужен запрос к API ВК).'
          },
          '*'
        );
        return;
      }
      const p = params && typeof params === 'object' ? params : {};
      const ver = p.v || '5.199';
      const body = new URLSearchParams();
      body.set('access_token', t);
      body.set('v', ver);
      for (const k of Object.keys(p)) {
        if (k === 'v') continue;
        let val = p[k];
        if (val === undefined || val === null) continue;
        if (typeof val === 'object') val = JSON.stringify(val);
        body.set(k, String(val));
      }
      try {
        async function callApi(accessToken) {
          const body2 = new URLSearchParams(body.toString());
          body2.set('access_token', accessToken);
          const r = await origFetch('https://api.vk.com/method/' + method, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
            body: body2.toString()
          });
          return r.json();
        }
        let data = await callApi(t);
        if (isAuthExpiredResponse(data)) {
          const discovered = tokenFromStorageLike();
          if (discovered && discovered !== t) {
            setToken(discovered);
            data = await callApi(discovered);
          }
        }
        window.postMessage({ type: 'AESXY_FROM_PAGE', requestId, data }, '*');
      } catch (e) {
        window.postMessage(
          {
            type: 'AESXY_FROM_PAGE',
            requestId,
            error: String(e && e.message ? e.message : e)
          },
          '*'
        );
      }
    },
    false
  );
})();
