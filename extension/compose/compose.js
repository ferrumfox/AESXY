/*
 * Copyright (c) 2026 ferrumfox.
 * All rights reserved.
 * SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
 */
'use strict';

const DEFAULT_API = 'http://127.0.0.1:8765';
const LEGACY_PREFIX = '.vksec:';
let cipherPrefix = LEGACY_PREFIX;

const peerEl = document.getElementById('peer');
const plainEl = document.getElementById('plain');
const outEl = document.getElementById('out');
const statusEl = document.getElementById('status');
const btnEnc = document.getElementById('btn-encrypt');
const btnSend = document.getElementById('btn-send-vk');
const btnCopy = document.getElementById('btn-copy');
const btnOpenIm = document.getElementById('btn-open-im');
const linkProxy = document.getElementById('link-proxy-compose');

async function getApiUrl() {
  const o = await chrome.storage.local.get({ aesxyApiUrl: DEFAULT_API });
  return o.aesxyApiUrl || DEFAULT_API;
}

function setStatus(msg, isErr) {
  statusEl.textContent = msg || '';
  statusEl.className = 'status' + (isErr ? ' err' : msg ? ' ok' : '');
}

let lastCipher = '';

async function apiPost(path, body) {
  const base = await getApiUrl();
  const r = await fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || r.statusText || String(r.status));
  return data;
}

async function encrypt() {
  setStatus('');
  const plaintext = plainEl.value;
  if (!plaintext) {
    setStatus('Введите текст', true);
    return;
  }
  btnEnc.disabled = true;
  try {
    const data = await apiPost('/encrypt', { plaintext });
    lastCipher = data.ciphertext || '';
    if (!lastCipher.startsWith(cipherPrefix) && !lastCipher.startsWith(LEGACY_PREFIX)) {
      throw new Error('Неверный ответ encrypt');
    }
    outEl.textContent = lastCipher;
    btnSend.disabled = false;
    btnCopy.disabled = false;
    setStatus('Готово. Отправьте в VK или скопируйте.', false);
  } catch (e) {
    lastCipher = '';
    outEl.textContent = '—';
    btnSend.disabled = true;
    btnCopy.disabled = true;
    setStatus(String(e.message || e), true);
  } finally {
    btnEnc.disabled = false;
  }
}

btnEnc.addEventListener('click', () => void encrypt());

btnCopy.addEventListener('click', async () => {
  if (!lastCipher) return;
  try {
    await navigator.clipboard.writeText(lastCipher);
    setStatus('Скопировано', false);
  } catch (e) {
    setStatus('Копирование: ' + (e.message || e), true);
  }
});

btnSend.addEventListener('click', () => {
  if (!lastCipher) return;
  chrome.runtime.sendMessage(
    { type: 'AESXY_COMPOSE_TO_VK', ciphertext: lastCipher },
    (res) => {
      const err = chrome.runtime.lastError;
      if (err) {
        setStatus(err.message || String(err), true);
        return;
      }
      if (res && res.ok) {
        setStatus('Отправлено в открытый чат VK.', false);
        plainEl.value = '';
        lastCipher = '';
        outEl.textContent = '—';
        btnSend.disabled = true;
        btnCopy.disabled = true;
      } else {
        setStatus((res && res.error) || 'Ошибка отправки', true);
      }
    }
  );
});

function openIm() {
  const sel = (peerEl.value || '').trim();
  const url = sel
    ? 'https://vk.com/im?sel=' + encodeURIComponent(sel)
    : 'https://vk.com/im';
  chrome.tabs.create({ url, active: true });
}

btnOpenIm.addEventListener('click', () => openIm());

(function init() {
  const params = new URLSearchParams(location.search);
  const qPeer = params.get('peer');
  if (qPeer) peerEl.value = qPeer;

  getApiUrl().then((base) => {
    const u = base.replace(/\/$/, '') + '/compose/?peer=' + encodeURIComponent(peerEl.value || qPeer || '');
    linkProxy.href = u;
  });
  getApiUrl()
    .then((base) => fetch(base + '/health'))
    .then((r) => (r.ok ? r.json() : null))
    .then((h) => {
      if (h && typeof h.cipher_prefix === 'string' && h.cipher_prefix) cipherPrefix = h.cipher_prefix;
    })
    .catch(() => {});
})();
