/*
 * Copyright (c) 2026 ferrumfox.
 * All rights reserved.
 * SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
 */
'use strict';

/** Isolated world: relay extension ↔ MAIN (postMessage). */
const pending = new Map();

function randomId() {
  return 'r' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

window.addEventListener(
  'message',
  (e) => {
    if (e.source !== window || e.data?.type !== 'AESXY_FROM_PAGE') return;
    const { requestId, data, error, hint } = e.data;
    const cb = pending.get(requestId);
    if (cb) {
      pending.delete(requestId);
      cb(error, data, hint);
    }
  },
  false
);

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== 'AESXY_VK_RELAY') return;

  const requestId = randomId();
  const isUpload = msg.action === 'uploadDoc';
  const timeoutMs = isUpload ? 120000 : 45000;
  const timeout = setTimeout(() => {
    if (!pending.has(requestId)) return;
    pending.delete(requestId);
    sendResponse({ ok: false, error: 'VK API: таймаут' });
  }, timeoutMs);

  pending.set(requestId, (err, data, hint) => {
    clearTimeout(timeout);
    if (err) {
      sendResponse({
        ok: false,
        error: err === 'no_token' ? (hint || 'Нет токена ВК. Обновите vk.com/im.') : String(err),
        noToken: err === 'no_token'
      });
      return;
    }
    if (data && data.aesxy_upload) {
      const fileField = data.json?.file || extractUploadFileField(data.raw);
      const errVk = data.json && (data.json.error || data.json.error_msg);
      sendResponse({
        ok: data.httpOk === true && Boolean(fileField) && !errVk,
        upload: data,
        fileField: fileField || '',
        error: errVk
          ? String(errVk)
          : !data.httpOk
            ? 'HTTP ' + (data.status || '') + ' ' + (data.raw || '').slice(0, 160)
            : !fileField
              ? 'Нет поля file в ответе загрузки ВК'
              : undefined
      });
      return;
    }
    if (data && data.error) {
      const ve = data.error;
      const msgText =
        typeof ve === 'object' && ve.error_msg ? String(ve.error_msg) : String(ve);
      const code = Number(ve && ve.error_code);
      sendResponse({
        ok: false,
        error: msgText,
        vkError: ve,
        authExpired: code === 5 || code === 28 || code === 1117
      });
      return;
    }
    sendResponse({ ok: true, response: data && data.response });
  });

  const payload = {
    type: 'AESXY_FROM_CS',
    requestId,
    method: msg.method,
    params: msg.params || {}
  };
  if (msg.action) payload.action = msg.action;
  if (msg.uploadUrl) payload.uploadUrl = msg.uploadUrl;
  if (msg.fileBase64) payload.fileBase64 = msg.fileBase64;
  if (msg.fileName) payload.fileName = msg.fileName;
  window.postMessage(payload, '*');

  return true;
});

function extractUploadFileField(raw) {
  if (!raw || typeof raw !== 'string') return '';
  try {
    const j = JSON.parse(raw);
    return j.file || '';
  } catch (_) {
    return '';
  }
}
