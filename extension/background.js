/*
 * Copyright (c) 2026 ferrumfox.
 * All rights reserved.
 * SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
 */
'use strict';

/** Вкладки веб-ВК (vk.com / vk.ru), где есть мост и токен API */
const VK_HOST_RE = /^https:\/\/([a-z0-9-]+\.)?(vk\.com|vk\.ru)\//i;
const VK_IM_RE = /^https:\/\/([a-z0-9-]+\.)?(vk\.com|vk\.ru)\/im/i;

function composePageUrl(peer) {
  const base = chrome.runtime.getURL('compose/compose.html');
  const p = (peer || '').trim();
  return p ? base + '?peer=' + encodeURIComponent(p) : base;
}

function chatPageUrl(peer) {
  const base = chrome.runtime.getURL('chat/chat.html');
  const p = (peer || '').trim();
  return p ? base + '?peer=' + encodeURIComponent(p) : base;
}

async function findVkTabIm() {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  const active = tabs.find((t) => t.active);
  if (active?.url && VK_IM_RE.test(active.url)) return active.id;
  return (
    tabs.find((t) => {
      const u = t.url || '';
      return VK_IM_RE.test(u);
    })?.id ?? null
  );
}

/** Любая вкладка ВК — для захвата токена и VK API. */
async function findAnyVkTab() {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  const active = tabs.find((t) => t.active);
  if (active?.url && VK_HOST_RE.test(active.url)) return active.id;
  return (
    tabs.find((t) => {
      const u = t.url || '';
      return VK_HOST_RE.test(u);
    })?.id ?? null
  );
}

async function ensureMainWorldHook(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['vk_page_world.js'],
      world: 'MAIN'
    });
  } catch (_) {}
}

async function sendVkRelayWithAutoRetry(tabId, payload) {
  let res = await chrome.tabs.sendMessage(tabId, payload);
  if (res && (res.noToken || res.authExpired)) {
    // Auto self-heal: reinject MAIN hook and retry once.
    await ensureMainWorldHook(tabId);
    await new Promise((r) => setTimeout(r, 180));
    res = await chrome.tabs.sendMessage(tabId, payload);
  }
  return res;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === 'AESXY_OPEN_COMPOSE') {
    const url = composePageUrl(msg.peer || '');
    chrome.tabs.create({ url, active: true }, () => {
      const err = chrome.runtime.lastError;
      sendResponse(err ? { ok: false, error: err.message } : { ok: true });
    });
    return true;
  }

  if (msg && msg.type === 'AESXY_OPEN_CHAT') {
    const url = chatPageUrl(msg.peer || '');
    chrome.tabs.create({ url, active: true }, () => {
      const err = chrome.runtime.lastError;
      sendResponse(err ? { ok: false, error: err.message } : { ok: true });
    });
    return true;
  }

  if (msg && msg.type === 'AESXY_VK_API') {
    void (async () => {
      const tabId = await findAnyVkTab();
      if (!tabId) {
        sendResponse({
          ok: false,
          error: 'Нет вкладки vk.com в этом окне. Откройте ВК (например vk.com/im).'
        });
        return;
      }
      await ensureMainWorldHook(tabId);
      try {
        const payload = {
          type: 'AESXY_VK_RELAY',
          method: msg.method,
          params: msg.params || {},
          action: msg.action,
          uploadUrl: msg.uploadUrl,
          fileBase64: msg.fileBase64,
          fileName: msg.fileName
        };
        const res = await sendVkRelayWithAutoRetry(tabId, payload);
        sendResponse(res || { ok: false, error: 'Пустой ответ моста' });
      } catch (e) {
        const m = e && e.message ? e.message : String(e);
        sendResponse({
          ok: false,
          error: m.includes('Could not establish connection')
            ? 'Обновите вкладку VK или перезагрузите страницу (мост не подключён).'
            : m
        });
      }
    })();
    return true;
  }

  if (!msg || msg.type !== 'AESXY_COMPOSE_TO_VK') {
    return;
  }
  const ciphertext = msg.ciphertext;
  if (!ciphertext || typeof ciphertext !== 'string') {
    sendResponse({ ok: false, error: 'missing ciphertext' });
    return;
  }

  void (async () => {
    try {
      const tabId = await findVkTabIm();
      if (!tabId) {
        sendResponse({
          ok: false,
          error: 'Нет вкладки vk.com/im в этом окне. Откройте мессенджер VK.'
        });
        return;
      }
      const res = await chrome.tabs.sendMessage(tabId, {
        type: 'AESXY_INJECT_SEND',
        ciphertext
      });
      if (res && res.ok === false) {
        sendResponse(res);
        return;
      }
      sendResponse({ ok: true });
    } catch (e) {
      const err = e && e.message ? e.message : String(e);
      sendResponse({
        ok: false,
        error: err.includes('Could not establish connection')
          ? 'Обновите вкладку VK или откройте vk.com/im заново (content script не загружен).'
          : err
      });
    }
  })();

  return true;
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'loading' || !tab?.url) return;
  if (!VK_HOST_RE.test(tab.url)) return;
  void chrome.scripting
    .executeScript({
      target: { tabId },
      files: ['vk_page_world.js'],
      world: 'MAIN'
    })
    .catch(() => {});
});
