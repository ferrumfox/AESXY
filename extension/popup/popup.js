/*
 * Copyright (c) 2026 ferrumfox.
 * All rights reserved.
 * SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
 */
'use strict';

const DEFAULT_API = 'http://127.0.0.1:8765';
const statusEl = document.getElementById('status');
const keySelect = document.getElementById('key-select');
const apiUrlInput = document.getElementById('api-url');
const generateBtn = document.getElementById('generate-key');
const saveApiBtn = document.getElementById('save-api');
const btnGenerateFromPassphrase = document.getElementById('btn-generate-from-passphrase');
const btnAddKey = document.getElementById('btn-add-key');
const btnRenameKey = document.getElementById('btn-rename-key');
const btnDeleteKey = document.getElementById('btn-delete-key');
const btnExportActive = document.getElementById('btn-export-active');
const btnExportAll = document.getElementById('btn-export-all');
const importJsonEl = document.getElementById('import-json');
const btnImportKeys = document.getElementById('btn-import-keys');
const showRawCipherEl = document.getElementById('show-raw-cipher');
const btnVerifyEncryption = document.getElementById('btn-verify-encryption');
const encryptionEnabledEl = document.getElementById('encryption-enabled');
const vkProxyEnabledEl = document.getElementById('vk-proxy-enabled');
const btnHostCheck = document.getElementById('btn-host-check');
const btnSecureCompose = document.getElementById('btn-secure-compose');
const btnAesxyChat = document.getElementById('btn-aesxy-chat');

const VK_PAC_SCRIPT = `
function FindProxyForURL(url, host) {
  host = (host || "").toLowerCase();
  if (dnsDomainIs(host, "vk.com") ||
      shExpMatch(host, "*.vk.com") ||
      dnsDomainIs(host, "vk.ru") ||
      shExpMatch(host, "*.vk.ru") ||
      dnsDomainIs(host, "vkuservideo.net") ||
      shExpMatch(host, "*.vkuservideo.net")) {
    return "PROXY 127.0.0.1:8080; DIRECT";
  }
  return "DIRECT";
}
`;

async function getApiUrl() {
  const o = await chrome.storage.local.get({ aesxyApiUrl: DEFAULT_API });
  return o.aesxyApiUrl || DEFAULT_API;
}

async function fetchApi(path, opts = {}) {
  const base = await getApiUrl();
  const r = await fetch(base + path, opts);
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}

async function syncCipherPrefixFromHealth() {
  try {
    const h = await fetchApi('/health');
    if (h && typeof h.cipher_prefix === 'string' && h.cipher_prefix) {
      await chrome.storage.local.set({ aesxyCipherPrefix: h.cipher_prefix });
    }
    if (h && typeof h.file_marker_prefix === 'string' && h.file_marker_prefix) {
      await chrome.storage.local.set({ aesxyFileMarkerPrefix: h.file_marker_prefix });
    }
  } catch (_) {}
}

function setStatus(msg, isError = false) {
  statusEl.textContent = msg;
  statusEl.className = 'status' + (isError ? ' error' : ' ok');
}

function setVkProxyRouting(enabled) {
  return new Promise((resolve, reject) => {
    const onDone = () => {
      const err = chrome.runtime.lastError;
      if (err) reject(new Error(err.message || 'proxy settings failed'));
      else resolve();
    };
    if (enabled) {
      chrome.proxy.settings.set({
        value: { mode: 'pac_script', pacScript: { data: VK_PAC_SCRIPT } },
        scope: 'regular'
      }, onDone);
    } else {
      chrome.proxy.settings.clear({ scope: 'regular' }, onDone);
    }
  });
}

async function refresh() {
  try {
    apiUrlInput.value = await getApiUrl();
    const ui = await chrome.storage.local.get({
      aesxyShowRawCipher: false,
      aesxyEncryptionEnabled: true,
      aesxyVkProxyEnabled: true
    });
    if (showRawCipherEl) showRawCipherEl.checked = Boolean(ui.aesxyShowRawCipher);
    if (vkProxyEnabledEl) vkProxyEnabledEl.checked = Boolean(ui.aesxyVkProxyEnabled);
    if (vkProxyEnabledEl) {
      await setVkProxyRouting(Boolean(ui.aesxyVkProxyEnabled));
    }
    const [health, keys] = await Promise.all([
      fetchApi('/health'),
      fetchApi('/keys')
    ]);
    if (typeof health.cipher_prefix === 'string' && health.cipher_prefix) {
      await chrome.storage.local.set({ aesxyCipherPrefix: health.cipher_prefix });
    }
    if (typeof health.file_marker_prefix === 'string' && health.file_marker_prefix) {
      await chrome.storage.local.set({ aesxyFileMarkerPrefix: health.file_marker_prefix });
    }
    if (encryptionEnabledEl) {
      const enabledFromHost = typeof health.encryption_enabled === 'boolean'
        ? health.encryption_enabled
        : Boolean(ui.aesxyEncryptionEnabled);
      encryptionEnabledEl.checked = enabledFromHost;
      await chrome.storage.local.set({ aesxyEncryptionEnabled: enabledFromHost });
    }
    setStatus('Proxy: ' + (health.active_key || 'no key'), false);
    keySelect.innerHTML = '';
    const opt0 = document.createElement('option');
    opt0.value = '';
    opt0.textContent = keys.length ? '— Select key —' : 'No keys (generate below)';
    keySelect.appendChild(opt0);
    keys.forEach(k => {
      const opt = document.createElement('option');
      opt.value = k.name;
      const derivedMark = k.passphraseDerived ? ' [P]' : '';
      opt.textContent = k.name + (k.created ? ' (' + k.created + ')' : '') + derivedMark;
      if (k.name === health.active_key) opt.selected = true;
      keySelect.appendChild(opt);
    });
  } catch (e) {
    setStatus('Proxy unreachable: ' + e.message, true);
    keySelect.innerHTML = '<option value="">— No proxy —</option>';
  }
}

if (vkProxyEnabledEl) {
  vkProxyEnabledEl.addEventListener('change', async () => {
    const enabled = Boolean(vkProxyEnabledEl.checked);
    try {
      await setVkProxyRouting(enabled);
      await chrome.storage.local.set({ aesxyVkProxyEnabled: enabled });
      setStatus(enabled ? 'VK proxy route enabled' : 'VK proxy route disabled', false);
    } catch (e) {
      vkProxyEnabledEl.checked = !enabled;
      setStatus('Failed to update VK proxy route: ' + e.message, true);
    }
  });
}

if (btnHostCheck) {
  btnHostCheck.addEventListener('click', async () => {
    try {
      const h = await fetchApi('/health');
      setStatus('Host helper is running: ' + (h.version || 'ok'), false);
    } catch (e) {
      const msg = 'Host helper is offline. Start manually: install.cmd (first install) or start-proxy script in aesxy folder.';
      setStatus(msg, true);
    }
  });
}

if (encryptionEnabledEl) {
  encryptionEnabledEl.addEventListener('change', async () => {
    const enabled = Boolean(encryptionEnabledEl.checked);
    try {
      await fetchApi('/settings/encryption', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled })
      });
      await chrome.storage.local.set({ aesxyEncryptionEnabled: enabled });
      setStatus(enabled ? 'Outgoing encryption enabled' : 'Outgoing encryption disabled (plain send)', false);
    } catch (e) {
      encryptionEnabledEl.checked = !enabled;
      setStatus('Failed to update host encryption setting: ' + e.message, true);
    }
  });
}

if (showRawCipherEl) {
  showRawCipherEl.addEventListener('change', async () => {
    await chrome.storage.local.set({ aesxyShowRawCipher: Boolean(showRawCipherEl.checked) });
    setStatus(showRawCipherEl.checked ? 'Raw ciphertext view enabled' : 'Auto decrypt view enabled', false);
  });
}

function getSelectedKeyName() {
  return keySelect?.value || '';
}

async function copyToClipboard(text) {
  await navigator.clipboard.writeText(text);
}

keySelect.addEventListener('change', async () => {
  if (!keySelect.value) return;
  try {
    await fetchApi('/keys/active', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: keySelect.value })
    });
    await syncCipherPrefixFromHealth();
    setStatus('Active key: ' + keySelect.value, false);
  } catch (e) {
    setStatus(e.message, true);
  }
});

saveApiBtn.addEventListener('click', async () => {
  const url = apiUrlInput.value.trim() || DEFAULT_API;
  await chrome.storage.local.set({ aesxyApiUrl: url });
  setStatus('API URL saved', false);
  refresh();
});

generateBtn.addEventListener('click', async () => {
  const name = prompt('Key name:', 'default');
  if (!name) return;
  try {
    await fetchApi('/keys/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name.trim() })
    });
    setStatus('Key created: ' + name, false);
    refresh();
  } catch (e) {
    setStatus(e.message, true);
  }
});

if (btnGenerateFromPassphrase) {
  btnGenerateFromPassphrase.addEventListener('click', async () => {
    const name = prompt('Key name:', 'default');
    if (!name) return;
    const passphrase = prompt('Passphrase (Argon2id, fixed params for AESXY):');
    if (!passphrase) return;
    try {
      await fetchApi('/keys/generate_from_passphrase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), passphrase })
      });
      setStatus('Key derived from passphrase: ' + name, false);
      await refresh();
    } catch (e) {
      setStatus(e.message, true);
    }
  });
}

if (btnAddKey) {
  btnAddKey.addEventListener('click', async () => {
    const name = prompt('Key name:');
    if (!name) return;
    const key = prompt('Base64 AES-256 key (32 bytes):');
    if (!key) return;
    try {
      await fetchApi('/keys/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), key: key.trim() })
      });
      setStatus('Key added: ' + name, false);
      await refresh();
    } catch (e) {
      setStatus(e.message, true);
    }
  });
}

if (btnRenameKey) {
  btnRenameKey.addEventListener('click', async () => {
    const oldName = prompt('Old key name:', getSelectedKeyName());
    if (!oldName) return;
    const newName = prompt('New key name:');
    if (!newName) return;
    try {
      await fetchApi('/keys/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oldName: oldName.trim(), newName: newName.trim() })
      });
      setStatus('Key renamed', false);
      await refresh();
    } catch (e) {
      setStatus(e.message, true);
    }
  });
}

if (btnDeleteKey) {
  btnDeleteKey.addEventListener('click', async () => {
    const name = prompt('Delete key name:', getSelectedKeyName());
    if (!name) return;
    if (!confirm('Delete key "' + name + '"?')) return;
    try {
      await fetchApi('/keys/' + encodeURIComponent(name), { method: 'DELETE' });
      setStatus('Key deleted: ' + name, false);
      await refresh();
    } catch (e) {
      setStatus(e.message, true);
    }
  });
}

if (btnExportActive) {
  btnExportActive.addEventListener('click', async () => {
    try {
      const data = await fetchApi('/keys/export/active');
      await copyToClipboard(JSON.stringify(data, null, 2));
      setStatus('Active key exported to clipboard', false);
    } catch (e) {
      setStatus(e.message, true);
    }
  });
}

if (btnExportAll) {
  btnExportAll.addEventListener('click', async () => {
    try {
      const data = await fetchApi('/keys/export/all');
      await copyToClipboard(JSON.stringify(data, null, 2));
      setStatus('All keys exported to clipboard', false);
    } catch (e) {
      setStatus(e.message, true);
    }
  });
}

if (btnImportKeys) {
  btnImportKeys.addEventListener('click', async () => {
    const textareaValue = importJsonEl?.value?.trim() || '';
    const jsonText = textareaValue || prompt('Paste keys JSON (object or array):');
    if (!jsonText) return;
    try {
      const res = await fetchApi('/keys/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonText })
      });
      setStatus('Imported keys: ' + (res.importedCount || 0), false);
      await refresh();
    } catch (e) {
      setStatus(e.message, true);
    }
  });
}

if (btnVerifyEncryption) {
  btnVerifyEncryption.addEventListener('click', async () => {
    const probe = 'AESXY_SELFTEST_' + Date.now();
    try {
      const health = await fetchApi('/health');
      const pref = (health && health.cipher_prefix) || '.vksec:';
      const enc = await fetchApi('/encrypt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plaintext: probe })
      });
      const ciphertext = enc?.ciphertext || '';
      if (!ciphertext.startsWith(pref) && !ciphertext.startsWith('.vksec:')) {
        throw new Error('Encrypt output does not match active key layout');
      }
      const dec = await fetchApi('/decrypt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ciphertext })
      });
      const plaintext = dec?.plaintext;
      if (plaintext !== probe) {
        throw new Error('Roundtrip mismatch');
      }
      setStatus('Verification passed: encrypt/decrypt roundtrip OK', false);
    } catch (e) {
      setStatus('Verification failed: ' + e.message, true);
    }
  });
}

async function openAesxyChatOrCompose(type) {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const u = tabs[0]?.url || '';
  const m = u.match(/[?&]sel=([^&]+)/);
  const peer = m ? decodeURIComponent(m[1]) : '';
  const path = type === 'chat' ? 'chat/chat.html' : 'compose/compose.html';
  const base = chrome.runtime.getURL(path);
  const url = peer ? base + '?peer=' + encodeURIComponent(peer) : base;
  await new Promise((resolve, reject) => {
    chrome.tabs.create({ url, active: true }, () => {
      const err = chrome.runtime.lastError;
      if (err) reject(new Error(err.message));
      else resolve();
    });
  });
  window.close();
}

if (btnAesxyChat) {
  btnAesxyChat.addEventListener('click', async () => {
    try {
      await openAesxyChatOrCompose('chat');
    } catch (e) {
      setStatus('Не удалось открыть чат: ' + (e.message || String(e)), true);
    }
  });
}

if (btnSecureCompose) {
  btnSecureCompose.addEventListener('click', async () => {
    try {
      await openAesxyChatOrCompose('compose');
    } catch (e) {
      setStatus('Не удалось открыть композер: ' + (e.message || String(e)), true);
    }
  });
}

refresh();
