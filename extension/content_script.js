/*
 * Copyright (c) 2026 ferrumfox.
 * All rights reserved.
 * SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
 */
'use strict';

(function () {
  const LEGACY_PREFIX = '.vksec:';
  const LEGACY_FILE_MARKER = '__AESXY_FILE__:';
  const DEFAULT_API = 'http://127.0.0.1:8765';
  const DEFAULT_SHOW_RAW_CIPHER = false;
  const DEFAULT_ENCRYPTION_ENABLED = true;

  async function getApiUrl() {
    const o = await chrome.storage.local.get({ aesxyApiUrl: DEFAULT_API });
    return o.aesxyApiUrl || DEFAULT_API;
  }

  async function apiPost(path, body) {
    const base = await getApiUrl();
    const r = await fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!r.ok) throw new Error(await r.text());
    return r.json();
  }

  async function apiGet(path) {
    const base = await getApiUrl();
    const r = await fetch(base + path);
    if (!r.ok) throw new Error(await r.text());
    return r.json();
  }

  function extractPayload(text) {
    if (!text) return null;
    const pref = state.cipherPrefix || '';
    if (pref) {
      const esc = pref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const m = text.match(new RegExp(esc + '[A-Za-z0-9+/=]+'));
      if (m) return m[0];
    }
    const legacy = text.match(/\.vksec:[A-Za-z0-9+/=]+/);
    if (legacy) return legacy[0];
    return null;
  }

  const state = {
    scanTimer: null,
    sentCiphertexts: new Set(),
    processed: new WeakSet(),
    showRawCipher: DEFAULT_SHOW_RAW_CIPHER,
    encryptionEnabled: DEFAULT_ENCRYPTION_ENABLED,
    cipherPrefix: LEGACY_PREFIX,
    fileMarkerPrefix: '__AESXY_FILE__'
  };

  function isMessenger() {
    return location.pathname === '/im' || location.pathname.startsWith('/im/');
  }

  function selectors() {
    return '.MessageText, .ConvoMessageWithoutBubble__text, .im-mess--text, [data-testid="msg-text"], ._im_mess_text, .message_text';
  }

  function findEncryptedNodes(root) {
    const set = new Set();
    root.querySelectorAll(selectors()).forEach(el => {
      if (extractPayload(el.textContent || '')) set.add(el);
    });
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      if (n.nodeValue && extractPayload(n.nodeValue) && n.parentElement) {
        const el = n.parentElement.closest(selectors()) || n.parentElement;
        if (el) set.add(el);
      }
    }
    return Array.from(set);
  }

  function findManagedNodes(root = document) {
    const scanRoot = root instanceof Element || root instanceof Document ? root : document;
    if (!('querySelectorAll' in scanRoot)) return [];
    return Array.from(scanRoot.querySelectorAll('[data-aesxy-orig]'));
  }

  async function decryptNode(el) {
    const raw = el.dataset.aesxyOrig || el.textContent?.trim() || '';
    const payload = extractPayload(raw);
    if (!payload) return;
    if (state.showRawCipher) {
      if (!el.dataset.aesxyOrig) el.dataset.aesxyOrig = raw;
      if (el.textContent !== el.dataset.aesxyOrig) {
        el.textContent = el.dataset.aesxyOrig;
      }
      el.dataset.aesxyDone = 'raw:' + payload;
      return;
    }
    if (el.dataset.aesxyDone === payload) return;
    try {
      const res = await apiPost('/decrypt', { ciphertext: payload });
      const plain = res.plaintext;
      if (plain == null) return;
      const p = String(plain || '');
      const marker = String(state.fileMarkerPrefix || '');
      const shown =
        (marker && p.startsWith(marker + ':')) || p.startsWith(LEGACY_FILE_MARKER)
          ? '📎 AESXY файл'
          : plain;
      if (!el.dataset.aesxyOrig) el.dataset.aesxyOrig = raw;
      el.dataset.aesxyDone = payload;
      el.textContent = (el.textContent || '').replace(payload, '\u200B🔓 ' + shown).trim();
    } catch (_) {}
  }

  function scan(root) {
    if (state.scanTimer) clearTimeout(state.scanTimer);
    state.scanTimer = setTimeout(async () => {
      state.scanTimer = null;
      if (!isMessenger()) {
        unmountComposeLauncher();
        return;
      }
      mountComposeLauncher();
      const encryptedNodes = findEncryptedNodes(root || document);
      const managedNodes = findManagedNodes(root || document);
      const nodes = Array.from(new Set([...encryptedNodes, ...managedNodes]));
      for (const el of nodes) await decryptNode(el);
    }, 100);
  }

  function findComposer() {
    return document.querySelector('[contenteditable="true"][role="textbox"], div.im_editable, .ComposerInput__input[contenteditable="true"]') || null;
  }

  function findSendButton() {
    return document.querySelector('button[aria-label*="Send"], button[aria-label*="Отправить"], .im-send-btn_audio, .ConvoComposer__sendButton--mic') || null;
  }

  /**
   * Secure Composer (beta): put ciphertext into VK composer and trigger send.
   * Plaintext never touches vk.com input for this path.
   */
  async function injectCiphertextAndSend(ciphertext) {
    if (!ciphertext || typeof ciphertext !== 'string' || !extractPayload(ciphertext)) {
      throw new Error('Invalid ciphertext');
    }
    const composer = findComposer();
    if (!composer) throw new Error('Поле ввода не найдено');
    composer.focus();
    composer.textContent = ciphertext;
    if ('value' in composer) composer.value = ciphertext;
    composer.dispatchEvent(
      new InputEvent('input', { bubbles: true, cancelable: true, inputType: 'insertText', data: ciphertext })
    );
    await new Promise((r) => setTimeout(r, 80));
    const sendBtn = findSendButton();
    if (sendBtn) {
      sendBtn.click();
      return;
    }
    composer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
  }

  function mountComposeLauncher() {
    if (!isMessenger()) return;
    if (document.getElementById('aesxy-compose-launcher')) return;
    const btn = document.createElement('button');
    btn.id = 'aesxy-compose-launcher';
    btn.type = 'button';
    btn.textContent = 'AESXY';
    btn.title = 'AESXY Чат: диалоги и отправка без ввода в поле ВК';
    btn.setAttribute('aria-label', 'AESXY чат');
    Object.assign(btn.style, {
      position: 'fixed',
      top: '18px',
      right: '20px',
      zIndex: '2147483640',
      padding: '10px 14px',
      borderRadius: '10px',
      border: 'none',
      fontWeight: '600',
      fontSize: '12px',
      letterSpacing: '0.02em',
      cursor: 'pointer',
      background: '#7c9cff',
      color: '#0a0c10',
      boxShadow: '0 4px 16px rgba(0,0,0,0.4)',
      fontFamily: 'system-ui, -apple-system, sans-serif'
    });
    btn.addEventListener('click', () => {
      const sel = new URLSearchParams(location.search).get('sel') || '';
      chrome.runtime.sendMessage({ type: 'AESXY_OPEN_CHAT', peer: sel }, (r) => {
        const le = chrome.runtime.lastError;
        if (le) {
          console.warn('AESXY: не удалось открыть чат —', le.message);
          return;
        }
        if (r && r.ok === false && r.error) console.warn('AESXY:', r.error);
      });
    });
    document.documentElement.appendChild(btn);
  }

  function unmountComposeLauncher() {
    document.getElementById('aesxy-compose-launcher')?.remove();
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || msg.type !== 'AESXY_INJECT_SEND') return;
    void (async () => {
      try {
        await injectCiphertextAndSend(msg.ciphertext);
        sendResponse({ ok: true });
      } catch (e) {
        sendResponse({ ok: false, error: e && e.message ? e.message : String(e) });
      }
    })();
    return true;
  });

  function isEnterToSend(e) {
    if (e.type !== 'keydown') return false;
    if (e.shiftKey) return false;
    return e.key === 'Enter' || e.code === 'Enter' || e.keyCode === 13;
  }

  /**
   * Intercept send when: (1) user clicked the send button, or (2) Enter in composer (Firefox users often
   * use Enter; old logic only matched clicks on the button, so Enter sent plaintext past the hook).
   */
  async function encryptAndSend(e) {
    const composer = findComposer();
    if (!composer) return;

    const text = composer.textContent?.trim();
    if (!text || extractPayload(text) || state.sentCiphertexts.has(text)) {
      if (state.sentCiphertexts.has(text)) state.sentCiphertexts.delete(text);
      return;
    }
    if (!state.encryptionEnabled) return;

    const fromEnter = isEnterToSend(e) && (composer === e.target || composer.contains(e.target));
    const btn = findSendButton();
    const fromClick =
      e.type === 'click' && btn && e.target && (btn === e.target || btn.contains(e.target));

    if (!fromEnter && !fromClick) return;

    e.preventDefault();
    e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();

    try {
      const res = await apiPost('/encrypt', { plaintext: text });
      const cipher = res.ciphertext;
      if (!cipher) return;
      state.sentCiphertexts.add(cipher);
      composer.textContent = cipher;
      if ('value' in composer) composer.value = cipher;
      composer.dispatchEvent(
        new InputEvent('input', { bubbles: true, cancelable: true, inputType: 'insertText', data: cipher })
      );
      const sendBtn = findSendButton();
      if (sendBtn) {
        sendBtn.click();
      } else {
        composer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
      }
    } catch (_) {}
  }

  document.addEventListener('click', (e) => {
    void encryptAndSend(e);
  }, true);
  document.addEventListener('keydown', (e) => {
    void encryptAndSend(e);
  }, true);

  const obs = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type === 'childList')
        m.addedNodes.forEach(n => n instanceof Element && scan(n));
      if (m.type === 'characterData' && m.target.parentElement) scan(m.target.parentElement);
    }
  });
  if (document.body) {
    obs.observe(document.body, { childList: true, subtree: true, characterData: true });
    scan(document);
  }
  chrome.storage.local
    .get({
      aesxyShowRawCipher: DEFAULT_SHOW_RAW_CIPHER,
      aesxyEncryptionEnabled: DEFAULT_ENCRYPTION_ENABLED,
      aesxyCipherPrefix: LEGACY_PREFIX,
      aesxyFileMarkerPrefix: '__AESXY_FILE__'
    })
    .then((o) => {
    state.showRawCipher = Boolean(o.aesxyShowRawCipher);
    state.encryptionEnabled = Boolean(o.aesxyEncryptionEnabled);
    if (typeof o.aesxyCipherPrefix === 'string' && o.aesxyCipherPrefix) {
      state.cipherPrefix = o.aesxyCipherPrefix;
    }
    if (typeof o.aesxyFileMarkerPrefix === 'string' && o.aesxyFileMarkerPrefix) {
      state.fileMarkerPrefix = o.aesxyFileMarkerPrefix;
    }
    return apiGet('/health');
  })
  .then((h) => {
    if (h && typeof h.cipher_prefix === 'string' && h.cipher_prefix) {
      state.cipherPrefix = h.cipher_prefix;
      chrome.storage.local.set({ aesxyCipherPrefix: h.cipher_prefix }).catch(() => {});
    }
    if (h && typeof h.file_marker_prefix === 'string' && h.file_marker_prefix) {
      state.fileMarkerPrefix = h.file_marker_prefix;
      chrome.storage.local.set({ aesxyFileMarkerPrefix: h.file_marker_prefix }).catch(() => {});
    }
    scan(document);
  })
  .catch(() => {
    scan(document);
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.aesxyShowRawCipher) {
      state.showRawCipher = Boolean(changes.aesxyShowRawCipher.newValue);
      scan(document);
    }
    if (changes.aesxyEncryptionEnabled) {
      state.encryptionEnabled = Boolean(changes.aesxyEncryptionEnabled.newValue);
    }
    if (changes.aesxyCipherPrefix) {
      const p = String(changes.aesxyCipherPrefix.newValue || '').trim();
      if (p) state.cipherPrefix = p;
    }
    if (changes.aesxyFileMarkerPrefix) {
      const p = String(changes.aesxyFileMarkerPrefix.newValue || '').trim();
      if (p) state.fileMarkerPrefix = p;
    }
  });
  setInterval(() => scan(document), 3000);
})();
