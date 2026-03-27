/*
 * Copyright (c) 2026 ferrumfox.
 * All rights reserved.
 * SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
 */
'use strict';

const DEFAULT_API = 'http://127.0.0.1:8765';
const LEGACY_PREFIX = '.vksec:';
const VK_API_VER = '5.199';

const elConvList = document.getElementById('conv-list');
const elConvStatus = document.getElementById('conv-status');
const elMsgList = document.getElementById('msg-list');
const elMsgScroll = document.getElementById('msg-scroll');
const elInput = document.getElementById('msg-input');
const elSend = document.getElementById('btn-send');
const elTitle = document.getElementById('chat-title');
const elSub = document.getElementById('chat-sub');
const elKeySelect = document.getElementById('key-select');
const elEncToggle = document.getElementById('encryption-enabled');
const elProxyStatus = document.getElementById('proxy-status');
const elRefreshConv = document.getElementById('btn-refresh-conv');
const elOpenVk = document.getElementById('btn-open-vk');
const elKeysPanel = document.getElementById('btn-keys-panel');
const elKeysDrawer = document.getElementById('keys-drawer');
const elBtnMediaSettings = document.getElementById('btn-media-settings');
const elMediaDrawer = document.getElementById('media-drawer');
const elMediaAutoloadImages = document.getElementById('media-autoload-images');
const elMediaAutoloadVideos = document.getElementById('media-autoload-videos');
const elMediaAutoloadAudio = document.getElementById('media-autoload-audio');
const elMediaAutoloadFiles = document.getElementById('media-autoload-files');
const elMediaMaxAutoloadMb = document.getElementById('media-max-autoload-mb');
const elMediaMaxAutoloadAgeDays = document.getElementById('media-max-autoload-age-days');
const elMediaCacheEnabled = document.getElementById('media-cache-enabled');
const elMediaCacheMaxMb = document.getElementById('media-cache-max-mb');
const elBtnMediaClearCache = document.getElementById('btn-media-clear-cache');
const elGen = document.getElementById('btn-gen');
const elGenPass = document.getElementById('btn-gen-pass');
const elAddKey = document.getElementById('btn-add-key');
const elRenameKey = document.getElementById('btn-rename-key');
const elDeleteKey = document.getElementById('btn-delete-key');
const elExportActive = document.getElementById('btn-export-active');
const elExportAll = document.getElementById('btn-export-all');
const elImport = document.getElementById('btn-import');
const elImportArea = document.getElementById('import-area');
const elDoImport = document.getElementById('btn-do-import');
const elFileInput = document.getElementById('file-input');
const elBtnAttach = document.getElementById('btn-attach');
const LEGACY_FILE_MARKER = '__AESXY_FILE__';

let currentPeerId = null;
let currentTitle = '';
let pollTimer = null;
let cipherPrefix = LEGACY_PREFIX;
let fileMarkerPrefix = LEGACY_FILE_MARKER;

/** Профили/группы с последнего getHistory (для имён и аватарок) */
let lastHistoryContext = {
  profileMap: {},
  groupMap: {},
  selfId: null
};

/** Интервал фонового опроса (мс) */
const POLL_MS = 4500;

/** Лимит размера файла до шифрования (байт) */
const MAX_ATTACH_BYTES = 28 * 1024 * 1024;
const MEDIA_PREFS_KEY = 'aesxyChatMediaPrefs';
const DEFAULT_MEDIA_PREFS = {
  autoloadImages: true,
  autoloadVideos: false,
  autoloadAudio: false,
  autoloadFiles: false,
  maxAutoloadMb: 20,
  maxAutoloadAgeDays: 30,
  cacheEnabled: true,
  cacheMaxMb: 256
};
let mediaPrefs = { ...DEFAULT_MEDIA_PREFS };
const mediaBlobCache = new Map();
const mediaLoadingTasks = new Map();
let mediaCacheBytes = 0;
let mediaViewportObserver = null;

/**
 * Файлы из буфера обмена (скриншот, копирование файла в Проводнике и т.д.).
 * @param {DataTransfer|null} data — e.clipboardData
 * @returns {File[]}
 */
function filesFromClipboard(data) {
  if (!data) return [];
  const out = [];
  if (data.files && data.files.length) {
    for (let i = 0; i < data.files.length; i++) {
      const f = data.files[i];
      if (f && f.size > 0) out.push(f);
    }
    if (out.length) return out;
  }
  const items = data.items;
  if (!items || !items.length) return [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.kind !== 'file') continue;
    const f = it.getAsFile();
    if (f && f.size > 0) out.push(f);
  }
  return out;
}

function isEncryptedText(text) {
  return (
    typeof text === 'string' &&
    Boolean(text) &&
    (text.startsWith(cipherPrefix) || text.startsWith(LEGACY_PREFIX))
  );
}

function isLikelyFileMarkerText(text) {
  if (typeof text !== 'string') return false;
  const t = text.trim();
  if (!t) return false;
  if (t.startsWith(LEGACY_FILE_MARKER + ':')) return true;
  const pref = String(fileMarkerPrefix || '').trim();
  if (pref && t.startsWith(pref + ':')) return true;
  // Fallback for already-decrypted messages where marker prefix changed,
  // while message has only marker payload and no user-visible text.
  return /^[A-Za-z0-9]{8,24}:[A-Za-z0-9]{8,40}$/.test(t);
}

function randomContainerName() {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const extAlphabet = 'abcdefghijklmnopqrstuvwxyz';
  let id = '';
  const arr = new Uint8Array(12);
  crypto.getRandomValues(arr);
  for (const b of arr) id += alphabet[b % alphabet.length];
  let ext = '';
  const extLen = 2 + (arr[0] % 5); // 2..6
  for (let i = 0; i < extLen; i++) ext += extAlphabet[arr[(i + 1) % arr.length] % extAlphabet.length];
  return id + '.' + ext;
}

function randomFileMarker() {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const arr = new Uint8Array(14);
  crypto.getRandomValues(arr);
  let tok = '';
  for (const b of arr) tok += alphabet[b % alphabet.length];
  const pref = String(fileMarkerPrefix || LEGACY_FILE_MARKER);
  return pref + ':' + tok;
}

function isScrollNearBottom(thresholdPx = 160) {
  const el = elMsgScroll;
  return el.scrollHeight - el.scrollTop - el.clientHeight < thresholdPx;
}

function getRenderedMessageIds() {
  return [...elMsgList.querySelectorAll('.msg-row')].map((n) => n.dataset.msgId || '');
}

function buildSenderContext(resp) {
  const profileMap = {};
  const groupMap = {};
  (resp.profiles || []).forEach((p) => {
    profileMap[p.id] = p;
  });
  (resp.groups || []).forEach((g) => {
    groupMap[g.id] = g;
  });
  let selfId = null;
  for (const m of resp.items || []) {
    if (m.out === 1 && m.from_id != null) {
      selfId = m.from_id;
      break;
    }
  }
  return { profileMap, groupMap, selfId };
}

function senderInfo(m, ctx) {
  const out = m.out === 1;
  const fid = m.from_id;
  if (out) {
    const me = ctx.selfId != null ? ctx.profileMap[ctx.selfId] : null;
    const photo = me ? me.photo_100 || me.photo_50 || me.photo || '' : '';
    const full = me ? [me.first_name, me.last_name].filter(Boolean).join(' ') : '';
    return { name: full ? full + ' · Вы' : 'Вы', photo };
  }
  if (fid == null) return { name: '…', photo: '' };
  if (fid < 0) {
    const gid = Math.abs(fid);
    const g = ctx.groupMap[gid];
    return {
      name: g ? g.name || 'Сообщество' : 'id ' + fid,
      photo: g ? g.photo_100 || g.photo_50 || g.photo || '' : ''
    };
  }
  const p = ctx.profileMap[fid];
  if (p) {
    return {
      name: [p.first_name, p.last_name].filter(Boolean).join(' ') || 'id ' + fid,
      photo: p.photo_100 || p.photo_50 || p.photo || ''
    };
  }
  return { name: 'id ' + fid, photo: '' };
}

function createAvatarEl(photoUrl, displayName) {
  if (photoUrl) {
    const img = document.createElement('img');
    img.className = 'msg-avatar';
    img.src = photoUrl;
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.loading = 'lazy';
    img.addEventListener('error', function onErr() {
      img.removeEventListener('error', onErr);
      const ph = createAvatarPlaceholder(displayName);
      img.replaceWith(ph);
    });
    return img;
  }
  return createAvatarPlaceholder(displayName);
}

function createAvatarPlaceholder(displayName) {
  const d = document.createElement('div');
  d.className = 'msg-avatar msg-avatar-placeholder';
  const ch = (displayName && displayName.trim().charAt(0)) || '?';
  d.textContent = ch.toUpperCase();
  d.setAttribute('aria-hidden', 'true');
  return d;
}

/** Стабильный id для слияния (VK: id или conversation_message_id). Не должен быть пустым — иначе ломается merge и каждый опрос перерисовывает весь чат. */
function msgStableId(m) {
  if (!m || typeof m !== 'object') return 'x';
  if (m.id != null) return String(m.id);
  if (m.conversation_message_id != null) return 'cm_' + String(m.conversation_message_id);
  return (
    'g_' +
    String(m.peer_id ?? '') +
    '_' +
    String(m.date ?? 0) +
    '_' +
    String(m.from_id ?? '') +
    '_' +
    String(m.random_id ?? 0)
  );
}

/** Только новые сообщения в конце (тот же префикс id), без полной перерисовки */
function isAppendOnlyMerge(prevIds, nextIds) {
  if (!prevIds.length || nextIds.length <= prevIds.length) return false;
  for (let i = 0; i < prevIds.length; i++) {
    if (prevIds[i] !== nextIds[i]) return false;
  }
  return true;
}

async function getApiUrl() {
  const o = await chrome.storage.local.get({ aesxyApiUrl: DEFAULT_API });
  return o.aesxyApiUrl || DEFAULT_API;
}

function normalizeMediaPrefs(raw) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const maxMb = Number.isFinite(Number(p.maxAutoloadMb))
    ? Math.max(1, Math.min(500, Math.round(Number(p.maxAutoloadMb))))
    : DEFAULT_MEDIA_PREFS.maxAutoloadMb;
  const maxAgeDays = Number.isFinite(Number(p.maxAutoloadAgeDays))
    ? Math.max(0, Math.min(3650, Math.round(Number(p.maxAutoloadAgeDays))))
    : DEFAULT_MEDIA_PREFS.maxAutoloadAgeDays;
  const cacheMaxMb = Number.isFinite(Number(p.cacheMaxMb))
    ? Math.max(16, Math.min(4096, Math.round(Number(p.cacheMaxMb))))
    : DEFAULT_MEDIA_PREFS.cacheMaxMb;
  return {
    autoloadImages:
      typeof p.autoloadImages === 'boolean' ? p.autoloadImages : DEFAULT_MEDIA_PREFS.autoloadImages,
    autoloadVideos:
      typeof p.autoloadVideos === 'boolean' ? p.autoloadVideos : DEFAULT_MEDIA_PREFS.autoloadVideos,
    autoloadAudio:
      typeof p.autoloadAudio === 'boolean' ? p.autoloadAudio : DEFAULT_MEDIA_PREFS.autoloadAudio,
    autoloadFiles:
      typeof p.autoloadFiles === 'boolean' ? p.autoloadFiles : DEFAULT_MEDIA_PREFS.autoloadFiles,
    maxAutoloadMb: maxMb,
    maxAutoloadAgeDays: maxAgeDays,
    cacheEnabled:
      typeof p.cacheEnabled === 'boolean' ? p.cacheEnabled : DEFAULT_MEDIA_PREFS.cacheEnabled,
    cacheMaxMb
  };
}

function applyMediaPrefsToUi() {
  if (!elMediaDrawer) return;
  elMediaAutoloadImages.checked = mediaPrefs.autoloadImages;
  elMediaAutoloadVideos.checked = mediaPrefs.autoloadVideos;
  elMediaAutoloadAudio.checked = mediaPrefs.autoloadAudio;
  elMediaAutoloadFiles.checked = mediaPrefs.autoloadFiles;
  elMediaMaxAutoloadMb.value = String(mediaPrefs.maxAutoloadMb);
  elMediaMaxAutoloadAgeDays.value = String(mediaPrefs.maxAutoloadAgeDays);
  elMediaCacheEnabled.checked = mediaPrefs.cacheEnabled;
  elMediaCacheMaxMb.value = String(mediaPrefs.cacheMaxMb);
}

function clearMediaCache() {
  for (const v of mediaBlobCache.values()) {
    try {
      URL.revokeObjectURL(v.objectUrl);
    } catch (_) {}
  }
  mediaBlobCache.clear();
  mediaCacheBytes = 0;
}

function mediaCacheLimitBytes() {
  return Math.max(16, Number(mediaPrefs.cacheMaxMb || DEFAULT_MEDIA_PREFS.cacheMaxMb)) * 1024 * 1024;
}

function touchMediaCacheEntry(key, entry) {
  mediaBlobCache.delete(key);
  mediaBlobCache.set(key, entry);
}

function enforceMediaCacheLimit() {
  const limit = mediaCacheLimitBytes();
  while (mediaCacheBytes > limit && mediaBlobCache.size) {
    const oldestKey = mediaBlobCache.keys().next().value;
    const oldest = mediaBlobCache.get(oldestKey);
    mediaBlobCache.delete(oldestKey);
    mediaCacheBytes -= Number(oldest?.bytes || 0);
    try {
      URL.revokeObjectURL(oldest?.objectUrl || '');
    } catch (_) {}
  }
  if (mediaCacheBytes < 0) mediaCacheBytes = 0;
}

function putMediaCacheEntry(key, entry) {
  if (mediaBlobCache.has(key)) {
    const prev = mediaBlobCache.get(key);
    mediaCacheBytes -= Number(prev?.bytes || 0);
    try {
      URL.revokeObjectURL(prev?.objectUrl || '');
    } catch (_) {}
  }
  mediaBlobCache.set(key, entry);
  mediaCacheBytes += Number(entry?.bytes || 0);
  enforceMediaCacheLimit();
}

async function saveMediaPrefsFromUi() {
  if (!elMediaDrawer) return;
  mediaPrefs = normalizeMediaPrefs({
    autoloadImages: elMediaAutoloadImages.checked,
    autoloadVideos: elMediaAutoloadVideos.checked,
    autoloadAudio: elMediaAutoloadAudio.checked,
    autoloadFiles: elMediaAutoloadFiles.checked,
    maxAutoloadMb: Number(elMediaMaxAutoloadMb.value || DEFAULT_MEDIA_PREFS.maxAutoloadMb),
    maxAutoloadAgeDays: Number(
      elMediaMaxAutoloadAgeDays.value || DEFAULT_MEDIA_PREFS.maxAutoloadAgeDays
    ),
    cacheEnabled: elMediaCacheEnabled.checked,
    cacheMaxMb: Number(elMediaCacheMaxMb.value || DEFAULT_MEDIA_PREFS.cacheMaxMb)
  });
  if (!mediaPrefs.cacheEnabled) clearMediaCache();
  else enforceMediaCacheLimit();
  await chrome.storage.local.set({ [MEDIA_PREFS_KEY]: mediaPrefs });
}

async function loadMediaPrefs() {
  try {
    const o = await chrome.storage.local.get({ [MEDIA_PREFS_KEY]: DEFAULT_MEDIA_PREFS });
    mediaPrefs = normalizeMediaPrefs(o[MEDIA_PREFS_KEY]);
  } catch (_) {
    mediaPrefs = { ...DEFAULT_MEDIA_PREFS };
  }
  applyMediaPrefsToUi();
}

function setConvStatus(text, isErr) {
  elConvStatus.textContent = text || '';
  elConvStatus.className = 'mini-status' + (isErr ? ' err' : '');
}

function setProxyStatus(text, isErr, isOk) {
  elProxyStatus.textContent = text || '';
  elProxyStatus.className =
    'proxy-line' + (isErr ? ' err' : '') + (isOk ? ' ok' : '');
}

function escapeHtml(s) {
  const d = document.createElement('div');
  d.textContent = s;
  return d.innerHTML;
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToArrayBuffer(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

/**
 * Разбор ответа POST на upload_url ВК (docs/messages).
 * Прямой fetch со страницы расширения обходит лимит размера chrome.tabs.sendMessage (большие base64 «висели» на скрепке).
 */
function parseVkUploadFileFieldFromText(txt, httpOk) {
  let j = null;
  try {
    j = JSON.parse(txt);
  } catch (_) {}
  const errVk = j && (j.error || j.error_msg);
  const fileField =
    (j && j.file) ||
    (j && j.response && typeof j.response === 'object' && j.response.file) ||
    (typeof j?.response === 'string' ? j.response : '') ||
    '';
  if (errVk) throw new Error(String(errVk));
  if (!httpOk) throw new Error('HTTP ошибка загрузки в ВК: ' + String(txt || '').slice(0, 120));
  if (!fileField) throw new Error('Нет поля file в ответе ВК');
  return fileField;
}

async function uploadDocToVkViaFetch(uploadUrl, fileBase64, fileName) {
  const binStr = atob(fileBase64);
  const n = binStr.length;
  const bin = new Uint8Array(n);
  for (let i = 0; i < n; i++) bin[i] = binStr.charCodeAt(i);
  const blob = new Blob([bin], { type: 'application/octet-stream' });
  const fd = new FormData();
  fd.append('file', blob, fileName || randomContainerName());
  const r = await fetch(uploadUrl, { method: 'POST', body: fd });
  const txt = await r.text();
  return parseVkUploadFileFieldFromText(txt, r.ok);
}

/** Загрузка через вкладку ВК (если прямой fetch недоступен из-за CORS/хоста). */
function vkRelayUpload(uploadUrl, fileBase64, fileName) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(
      {
        type: 'AESXY_VK_API',
        action: 'uploadDoc',
        uploadUrl,
        fileBase64,
        fileName
      },
      (res) => {
        const le = chrome.runtime.lastError;
        if (le) {
          reject(new Error(le.message));
          return;
        }
        if (!res.ok) {
          reject(new Error(res.error || 'Ошибка загрузки файла в ВК'));
          return;
        }
        const field = res.fileField || (res.upload && res.upload.json && res.upload.json.file) || '';
        if (!field) reject(new Error('Пустой ответ загрузки (file)'));
        else resolve(field);
      }
    );
  });
}

async function uploadDocToVkWithFallback(uploadUrl, fileBase64, fileName) {
  try {
    return await uploadDocToVkViaFetch(uploadUrl, fileBase64, fileName);
  } catch (e) {
    try {
      return await vkRelayUpload(uploadUrl, fileBase64, fileName);
    } catch (e2) {
      const a = e && e.message ? e.message : String(e);
      const b = e2 && e2.message ? e2.message : String(e2);
      throw new Error(a + ' · ' + b);
    }
  }
}

function vkApi(method, params) {
  return new Promise((resolve, reject) => {
    const p = { ...params, v: VK_API_VER };
    chrome.runtime.sendMessage({ type: 'AESXY_VK_API', method, params: p }, (res) => {
      const le = chrome.runtime.lastError;
      if (le) {
        reject(new Error(le.message));
        return;
      }
      if (!res || !res.ok) {
        reject(new Error(res?.error || 'VK API'));
        return;
      }
      resolve(res.response);
    });
  });
}

async function apiFetch(path, opts = {}) {
  const base = await getApiUrl();
  const r = await fetch(base + path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) }
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || r.statusText || String(r.status));
  return data;
}

function buildProfileMaps(extended) {
  const profileMap = {};
  const groupMap = {};
  (extended?.profiles || []).forEach((p) => {
    profileMap[p.id] = p;
  });
  (extended?.groups || []).forEach((g) => {
    groupMap[g.id] = g;
  });
  return { profileMap, groupMap };
}

function dialogTitle(it, profileMap, groupMap) {
  const c = it.conversation;
  const peer = c.peer;
  if (c.chat_settings && c.chat_settings.title) return c.chat_settings.title;
  if (peer.type === 'user') {
    const pr = profileMap[peer.id];
    if (pr) {
      const n = [pr.first_name, pr.last_name].filter(Boolean).join(' ');
      if (n) return n;
    }
  }
  if (peer.type === 'group') {
    const g = groupMap[Math.abs(peer.id)];
    if (g && g.name) return g.name;
  }
  return 'peer ' + peer.id;
}

async function loadConversations() {
  setConvStatus('Загрузка…');
  elConvList.innerHTML = '';
  try {
    const resp = await vkApi('messages.getConversations', {
      count: 40,
      offset: 0,
      extended: 1,
      filter: 'all'
    });
    const items = resp?.items || [];
    const { profileMap, groupMap } = buildProfileMaps(resp);
    if (!items.length) {
      setConvStatus('Нет диалогов');
      return;
    }
    setConvStatus('');
    const urlPeer = new URLSearchParams(location.search).get('peer');
    let autoSel = null;
    for (const it of items) {
      const peerId = it.conversation.peer.id;
      const title = dialogTitle(it, profileMap, groupMap);
      const last = it.last_message?.text || '';
      const preview = isEncryptedText(last) ? '🔒 зашифровано' : last.slice(0, 80);
      const div = document.createElement('div');
      div.className = 'conv-item';
      div.dataset.peerId = String(peerId);
      div.dataset.title = title;
      div.innerHTML =
        '<div class="conv-item-title"></div><div class="conv-item-preview"></div>';
      div.querySelector('.conv-item-title').textContent = title;
      div.querySelector('.conv-item-preview').textContent = preview;
      div.addEventListener('click', () => selectPeer(peerId, title, div));
      elConvList.appendChild(div);
      if (urlPeer && String(peerId) === String(urlPeer)) autoSel = { peerId, title, div };
    }
    if (autoSel) {
      autoSel.div.classList.add('active');
      await selectPeer(autoSel.peerId, autoSel.title, autoSel.div);
    }
  } catch (e) {
    setConvStatus(String(e.message || e), true);
  }
}

function scrollMessagesToEnd() {
  elMsgScroll.scrollTop = elMsgScroll.scrollHeight;
}

/** Сохранить расстояние от низа (для перерисовки без прыжка к картинке / к началу). */
function captureMsgScrollAnchor() {
  const el = elMsgScroll;
  const fromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
  return {
    fromBottom,
    nearBottom: fromBottom < 160
  };
}

function restoreMsgScrollAnchor(anchor) {
  if (!anchor) return;
  if (anchor.nearBottom) {
    scrollMessagesToEnd();
    return;
  }
  const el = elMsgScroll;
  const target = el.scrollHeight - el.clientHeight - anchor.fromBottom;
  el.scrollTop = Math.max(0, target);
}

function revokeMediaUrlsIn(root) {
  const cachedUrls = new Set([...mediaBlobCache.values()].map((v) => v.objectUrl));
  root.querySelectorAll('.file-slot[data-object-url]').forEach((el) => {
    if (cachedUrls.has(el.dataset.objectUrl)) return;
    try {
      URL.revokeObjectURL(el.dataset.objectUrl);
    } catch (_) {}
  });
}

function isAesxyDoc(doc) {
  if (!doc) return false;
  const ext = (doc.ext || '').toLowerCase();
  const t = (doc.title || '').toLowerCase();
  return ext === 'aesxy' || t.endsWith('.aesxy') || t.includes('aesxy');
}

function mediaKindByMime(mime) {
  const m = String(mime || '').toLowerCase();
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  return 'file';
}

function mediaCacheKey(docRef) {
  return String(docRef.owner_id || '') + '_' + String(docRef.id || '') + '_' + String(docRef.size || '');
}

function shouldAutoloadDoc(docRef, mimeHint, messageDateSec) {
  const kind = mediaKindByMime(mimeHint);
  if (kind === 'image' && !mediaPrefs.autoloadImages) return false;
  if (kind === 'video' && !mediaPrefs.autoloadVideos) return false;
  if (kind === 'audio' && !mediaPrefs.autoloadAudio) return false;
  if (kind === 'file' && !mediaPrefs.autoloadFiles) return false;
  if (Number(mediaPrefs.maxAutoloadAgeDays) > 0 && Number.isFinite(Number(messageDateSec))) {
    const ageMs = Date.now() - Number(messageDateSec) * 1000;
    const maxAgeMs = Number(mediaPrefs.maxAutoloadAgeDays) * 24 * 60 * 60 * 1000;
    if (ageMs > maxAgeMs) return false;
  }
  const maxBytes = Math.max(1, Number(mediaPrefs.maxAutoloadMb || 20)) * 1024 * 1024;
  const sz = Number(docRef.size || 0);
  return !sz || sz <= maxBytes;
}

function renderMediaContent(slot, objectUrl, mime) {
  slot.textContent = '';
  slot.dataset.objectUrl = objectUrl;
  const kind = mediaKindByMime(mime);
  if (kind === 'image') {
    const im = document.createElement('img');
    im.className = 'inline-media';
    im.src = objectUrl;
    im.alt = '';
    slot.appendChild(im);
  } else if (kind === 'video') {
    const v = document.createElement('video');
    v.className = 'inline-media';
    v.src = objectUrl;
    v.controls = true;
    v.playsInline = true;
    v.preload = 'metadata';
    slot.appendChild(v);
  } else if (kind === 'audio') {
    const au = document.createElement('audio');
    au.src = objectUrl;
    au.controls = true;
    au.preload = 'metadata';
    slot.appendChild(au);
  }
  const actions = document.createElement('div');
  actions.className = 'file-actions';
  const a = document.createElement('a');
  a.href = objectUrl;
  a.target = '_blank';
  a.rel = 'noopener';
  a.download = '';
  a.className = 'btn ghost small';
  a.textContent = kind === 'file' ? 'Скачать файл' : 'Открыть в новой вкладке';
  actions.appendChild(a);
  if (kind === 'file') slot.textContent = '';
  slot.appendChild(actions);
}

async function decryptDocToBlob(docRef) {
  const url = docRef.url || docRef.url_unsafe;
  if (!url) throw new Error('Ссылка на файл недоступна');
  const fr = await fetch(url);
  if (!fr.ok) throw new Error('HTTP ' + fr.status);
  const encBuf = await fr.arrayBuffer();
  const encB64 = arrayBufferToBase64(encBuf);
  const dec = await apiFetch('/decrypt_file', {
    method: 'POST',
    body: JSON.stringify({ encryptedBase64: encB64 })
  });
  const plainBuf = base64ToArrayBuffer(dec.fileBase64);
  const mime = dec.mime || 'application/octet-stream';
  return { blob: new Blob([plainBuf], { type: mime }), mime };
}

async function getOrDecryptDocMedia(docRef) {
  const key = mediaCacheKey(docRef);
  if (mediaPrefs.cacheEnabled && mediaBlobCache.has(key)) {
    const cached = mediaBlobCache.get(key);
    touchMediaCacheEntry(key, cached);
    return cached;
  }
  if (mediaLoadingTasks.has(key)) return mediaLoadingTasks.get(key);
  const t = (async () => {
    const { blob, mime } = await decryptDocToBlob(docRef);
    const objectUrl = URL.createObjectURL(blob);
    const v = { objectUrl, mime, bytes: Number(blob.size || 0) };
    if (mediaPrefs.cacheEnabled) putMediaCacheEntry(key, v);
    return v;
  })();
  mediaLoadingTasks.set(key, t);
  try {
    return await t;
  } finally {
    mediaLoadingTasks.delete(key);
  }
}

function observeForViewportAutoload(slot, doLoad) {
  if (typeof IntersectionObserver !== 'function') {
    void doLoad();
    return;
  }
  if (!mediaViewportObserver) {
    mediaViewportObserver = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const node = e.target;
          mediaViewportObserver.unobserve(node);
          if (typeof node.__aesxyLoadMedia === 'function') {
            void node.__aesxyLoadMedia();
          }
        }
      },
      { root: elMsgScroll, rootMargin: '280px 0px', threshold: 0.01 }
    );
  }
  slot.__aesxyLoadMedia = doLoad;
  mediaViewportObserver.observe(slot);
}

function mountAttachmentSlot(docRef, host, messageDateSec) {
  const slot = document.createElement('div');
  slot.className = 'file-slot wait';
  const name = docRef.title || 'Файл';
  const kb = docRef.size ? ' · ' + Math.round(docRef.size / 1024) + ' KB' : '';
  const mimeHint = docRef.preview && docRef.preview.photo ? 'image/jpeg' : '';
  slot.textContent = name + kb;
  host.appendChild(slot);

  const doLoad = async () => {
    if (slot.dataset.loading === '1' || slot.dataset.loaded === '1') return;
    slot.dataset.loading = '1';
    slot.classList.remove('file-err');
    slot.classList.remove('wait');
    slot.textContent = 'Загрузка и расшифровка…';
    try {
      const media = await getOrDecryptDocMedia(docRef);
      renderMediaContent(slot, media.objectUrl, media.mime || mimeHint || 'application/octet-stream');
      slot.dataset.loaded = '1';
    } catch (e) {
      slot.textContent = (e && e.message) || String(e);
      slot.classList.add('file-err');
    } finally {
      slot.dataset.loading = '0';
    }
  };

  if (shouldAutoloadDoc(docRef, mimeHint, messageDateSec)) {
    observeForViewportAutoload(slot, doLoad);
  } else {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn ghost small';
    btn.textContent = 'Загрузить';
    btn.addEventListener('click', () => void doLoad());
    slot.appendChild(btn);
  }
}

/** Вложения рисуются сразу; загрузка и расшифровка управляются настройками автозагрузки. */
function scheduleAttachmentDecrypt(m, wrap) {
  const list = m.attachments || [];
  const box = document.createElement('div');
  box.className = 'bubble-files';
  const markerByText = isEncryptedText(m.text || '') || isLikelyFileMarkerText(m.text || '');
  for (const a of list) {
    if (a.type !== 'doc' || !a.doc || (!isAesxyDoc(a.doc) && !markerByText)) continue;
    mountAttachmentSlot(a.doc, box, Number(m.date || 0));
  }
  if (!box.children.length) return;
  wrap.appendChild(box);
}

function peerNameById(id, ctx) {
  if (id == null) return '';
  const n = Number(id);
  if (!Number.isFinite(n)) return String(id);
  if (n < 0) {
    const g = ctx.groupMap[Math.abs(n)];
    return g?.name || 'сообщество';
  }
  const p = ctx.profileMap[n];
  if (!p) return 'id ' + n;
  return [p.first_name, p.last_name].filter(Boolean).join(' ') || 'id ' + n;
}

function systemActionText(m, ctx) {
  const a = m && m.action;
  if (!a || !a.type) return '';
  switch (a.type) {
    case 'chat_create':
      return 'Создан чат: ' + (a.text || 'без названия');
    case 'chat_title_update':
      return 'Изменено название чата: ' + (a.text || 'без названия');
    case 'chat_photo_update':
      return 'Обновлена фотография чата';
    case 'chat_photo_remove':
      return 'Удалена фотография чата';
    case 'chat_invite_user':
      return 'Добавлен участник: ' + peerNameById(a.member_id, ctx);
    case 'chat_kick_user':
      return 'Удален участник: ' + peerNameById(a.member_id, ctx);
    case 'chat_pin_message':
      return 'Закреплено сообщение';
    case 'chat_unpin_message':
      return 'Откреплено сообщение';
    case 'chat_invite_user_by_link':
      return 'Участник присоединился по ссылке';
    default:
      return 'Системное событие: ' + a.type;
  }
}

function attachmentSummary(a) {
  if (!a || !a.type) return '';
  if (a.type === 'wall') return 'Репост со стены';
  if (a.type === 'wall_reply') return 'Комментарий к посту';
  if (a.type === 'photo') return 'Фото';
  if (a.type === 'video') return 'Видео';
  if (a.type === 'audio') return 'Аудио';
  if (a.type === 'audio_message') return 'Голосовое сообщение';
  if (a.type === 'doc') return isAesxyDoc(a.doc) ? 'Зашифрованный файл AESXY' : 'Документ';
  if (a.type === 'sticker') return 'Стикер';
  if (a.type === 'gift') return 'Подарок';
  if (a.type === 'link') return 'Ссылка';
  if (a.type === 'poll') return 'Опрос';
  if (a.type === 'call') return 'Звонок';
  return 'Вложение: ' + a.type;
}

function fallbackMessageText(m, ctx) {
  const parts = [];
  const sys = systemActionText(m, ctx);
  if (sys) parts.push(sys);
  const list = (m.attachments || []).map(attachmentSummary).filter(Boolean);
  if (list.length) parts.push(list.join(', '));
  if ((m.fwd_messages || []).length) {
    parts.push('Пересланные сообщения: ' + m.fwd_messages.length);
  }
  if (m.reply_message) parts.push('Ответ на сообщение');
  if (m.geo) parts.push('Геопозиция');
  return parts.join('\n');
}

async function renderMessage(m, ctx) {
  const c = ctx || lastHistoryContext;
  const out = m.out === 1;
  const { name, photo } = senderInfo(m, c);
  const raw = m.text || '';
  let html = escapeHtml(raw);
  if (isEncryptedText(raw)) {
    try {
      const d = await apiFetch('/decrypt', {
        method: 'POST',
        body: JSON.stringify({ ciphertext: raw })
      });
      if (d.plaintext != null) {
        const p = String(d.plaintext || '');
        if (isLikelyFileMarkerText(p)) {
          html = '<em>Вложение AESXY</em>';
        }
        else html = escapeHtml(d.plaintext);
      }
    } catch (_) {
      html = '<em>не удалось расшифровать</em>';
    }
  } else if (isLikelyFileMarkerText(raw)) {
    html = '<em>Вложение AESXY</em>';
  }
  if (!raw.trim()) {
    const fallback = fallbackMessageText(m, c);
    if (fallback) html = escapeHtml(fallback).replace(/\n/g, '<br>');
  }
  const dt = m.date ? new Date(m.date * 1000) : null;
  const meta = dt ? dt.toLocaleString() : '';

  const row = document.createElement('div');
  row.className = 'msg-row ' + (out ? 'msg-row-out' : 'msg-row-in');
  row.dataset.msgId = msgStableId(m);

  const av = createAvatarEl(photo, name);
  const stack = document.createElement('div');
  stack.className = 'msg-stack';
  const head = document.createElement('div');
  head.className = 'msg-sender-name';
  head.textContent = name;

  const bubble = document.createElement('div');
  bubble.className = 'bubble ' + (out ? 'out' : 'in');
  bubble.innerHTML = html + '<div class="bubble-meta">' + escapeHtml(meta) + '</div>';
  scheduleAttachmentDecrypt(m, bubble);

  stack.appendChild(head);
  stack.appendChild(bubble);
  row.appendChild(av);
  row.appendChild(stack);
  return row;
}

/**
 * @param {{ silent?: boolean }} opts — silent: без очистки списка при неизменных данных, без строки «Загрузка…»
 */
async function loadMessages(opts = {}) {
  const silent = Boolean(opts.silent);
  if (currentPeerId == null) return;

  const listEmpty = elMsgList.children.length === 0;
  if (listEmpty) {
    setProxyStatus('Загрузка сообщений…');
  } else if (!silent) {
    setProxyStatus('');
  }

  try {
    const resp = await vkApi('messages.getHistory', {
      peer_id: currentPeerId,
      count: 50,
      offset: 0,
      extended: 1
    });
    lastHistoryContext = buildSenderContext(resp);
    const items = resp?.items || [];
    items.reverse();
    const nextIds = items.map((m) => msgStableId(m));
    const mergeOk = nextIds.every((id) => id.length > 0);

    const prevIds = getRenderedMessageIds();

    if (silent && mergeOk && prevIds.length && nextIds.length === prevIds.length) {
      let same = true;
      for (let i = 0; i < prevIds.length; i++) {
        if (prevIds[i] !== nextIds[i]) {
          same = false;
          break;
        }
      }
      if (same) {
        return;
      }
    }

    if (silent && mergeOk && isAppendOnlyMerge(prevIds, nextIds)) {
      const stickBottom = isScrollNearBottom();
      const frag = document.createDocumentFragment();
      for (let i = prevIds.length; i < items.length; i++) {
        frag.appendChild(await renderMessage(items[i], lastHistoryContext));
      }
      elMsgList.appendChild(frag);
      if (stickBottom) scrollMessagesToEnd();
      return;
    }

    const scrollAnchor = captureMsgScrollAnchor();
    const stickBottom = listEmpty || scrollAnchor.nearBottom;
    if (mediaViewportObserver) mediaViewportObserver.disconnect();
    revokeMediaUrlsIn(elMsgList);
    elMsgList.replaceChildren();
    const frag = document.createDocumentFragment();
    for (const m of items) {
      frag.appendChild(await renderMessage(m, lastHistoryContext));
    }
    elMsgList.appendChild(frag);

    if (!items.length) {
      setProxyStatus('Нет сообщений', false, false);
    } else if (!silent || listEmpty) {
      setProxyStatus('', false, false);
    }
    if (stickBottom) {
      requestAnimationFrame(() => {
        scrollMessagesToEnd();
        requestAnimationFrame(() => scrollMessagesToEnd());
      });
    } else {
      requestAnimationFrame(() => {
        restoreMsgScrollAnchor(scrollAnchor);
        requestAnimationFrame(() => restoreMsgScrollAnchor(scrollAnchor));
      });
    }
  } catch (e) {
    setProxyStatus(String(e.message || e), true);
  }
}

async function selectPeer(peerId, title, rowEl) {
  const n = Number(peerId);
  currentPeerId = Number.isFinite(n) && !Number.isNaN(n) ? n : peerId;
  currentTitle = title;
  elTitle.textContent = title;
  elSub.textContent = 'peer_id: ' + peerId;
  document.querySelectorAll('.conv-item').forEach((n) => n.classList.remove('active'));
  if (rowEl) rowEl.classList.add('active');
  elInput.disabled = false;
  elSend.disabled = false;
  if (elBtnAttach) elBtnAttach.disabled = false;
  await loadMessages({ silent: false });
}

async function sendEncryptedAttachment(file) {
  if (!file || currentPeerId == null) return;
  if (file.size > MAX_ATTACH_BYTES) {
    setProxyStatus('Файл слишком большой (макс. ~28 МБ)', true);
    return;
  }
  elSend.disabled = true;
  if (elBtnAttach) elBtnAttach.disabled = true;
  setProxyStatus('Шифрование файла на прокси…');
  try {
    const buf = await file.arrayBuffer();
    const b64 = arrayBufferToBase64(buf);
    const enc = await apiFetch('/encrypt_file', {
      method: 'POST',
      body: JSON.stringify({
        fileBase64: b64,
        mime: file.type || 'application/octet-stream'
      })
    });
    const encB64 = enc.encryptedBase64;
    if (!encB64) throw new Error('Нет encryptedBase64');

    setProxyStatus('Загрузка в ВК…');
    const upSrv = await vkApi('docs.getMessagesUploadServer', {
      peer_id: currentPeerId,
      type: 'doc'
    });
    const uploadUrl = upSrv && upSrv.upload_url;
    if (!uploadUrl) throw new Error('Нет upload_url от docs.getMessagesUploadServer');

    const containerName = randomContainerName();
    const fileField = await uploadDocToVkWithFallback(uploadUrl, encB64, containerName);

    const saved = await vkApi('docs.save', {
      file: fileField,
      title: containerName
    });
    let doc = null;
    if (Array.isArray(saved)) {
      const x = saved[0];
      doc = x && (x.doc || x);
    } else if (saved && typeof saved === 'object') {
      doc = saved.doc || saved;
    }
    if (!doc || doc.id == null || doc.owner_id == null) {
      throw new Error('docs.save: не удалось получить документ');
    }
    const attach = 'doc' + doc.owner_id + '_' + doc.id;

    const markerEnc = await apiFetch('/encrypt', {
      method: 'POST',
      body: JSON.stringify({ plaintext: randomFileMarker() })
    });
    await vkApi('messages.send', {
      peer_id: currentPeerId,
      random_id: Math.floor(Math.random() * 2e9),
      message: markerEnc.ciphertext || '',
      attachment: attach
    });
    setProxyStatus('Файл отправлен', false, true);
    if (elFileInput) elFileInput.value = '';
    await loadMessages({ silent: true });
  } catch (e) {
    setProxyStatus(String(e.message || e), true);
  } finally {
    elSend.disabled = false;
    if (elBtnAttach) elBtnAttach.disabled = false;
  }
}

async function sendEncryptedAttachments(files) {
  const list = Array.from(files || []).filter(Boolean);
  if (!list.length) return;
  for (let i = 0; i < list.length; i++) {
    setProxyStatus('Отправка файла ' + (i + 1) + ' из ' + list.length + '…');
    await sendEncryptedAttachment(list[i]);
  }
}

async function sendMessage() {
  const text = elInput.value.trim();
  if (!text || currentPeerId == null) return;
  elSend.disabled = true;
  setProxyStatus('Шифрование и отправка…');
  try {
    const enc = await apiFetch('/encrypt', {
      method: 'POST',
      body: JSON.stringify({ plaintext: text })
    });
    const cipher = enc.ciphertext;
    if (!cipher || !isEncryptedText(cipher)) throw new Error('Нет ciphertext');
    await vkApi('messages.send', {
      peer_id: currentPeerId,
      random_id: Math.floor(Math.random() * 2e9),
      message: cipher
    });
    elInput.value = '';
    setProxyStatus('Отправлено', false, true);
    await loadMessages({ silent: true });
  } catch (e) {
    setProxyStatus(String(e.message || e), true);
  } finally {
    elSend.disabled = false;
  }
}

async function refreshKeys() {
  try {
    const [health, keys] = await Promise.all([apiFetch('/health'), apiFetch('/keys')]);
    elKeySelect.innerHTML = '';
    const opt0 = document.createElement('option');
    opt0.value = '';
    opt0.textContent = keys.length ? '— ключ —' : 'Нет ключей';
    elKeySelect.appendChild(opt0);
    keys.forEach((k) => {
      const o = document.createElement('option');
      o.value = k.name;
      o.textContent = k.name + (k.passphraseDerived ? ' [P]' : '');
      if (k.name === health.active_key) o.selected = true;
      elKeySelect.appendChild(o);
    });
    if (typeof health.encryption_enabled === 'boolean') {
      elEncToggle.checked = health.encryption_enabled;
    }
    if (typeof health.cipher_prefix === 'string' && health.cipher_prefix) {
      cipherPrefix = health.cipher_prefix;
    }
    if (typeof health.file_marker_prefix === 'string' && health.file_marker_prefix) {
      fileMarkerPrefix = health.file_marker_prefix;
    }
    setProxyStatus('Прокси: ' + (health.active_key || 'OK'), false, true);
  } catch (e) {
    setProxyStatus('Прокси недоступен: ' + (e.message || e), true);
  }
}

elKeySelect.addEventListener('change', async () => {
  const name = elKeySelect.value;
  if (!name) return;
  try {
    await apiFetch('/keys/active', {
      method: 'POST',
      body: JSON.stringify({ name })
    });
    const h = await apiFetch('/health');
    if (h && typeof h.cipher_prefix === 'string' && h.cipher_prefix) {
      cipherPrefix = h.cipher_prefix;
      await chrome.storage.local.set({ aesxyCipherPrefix: h.cipher_prefix });
    }
    if (h && typeof h.file_marker_prefix === 'string' && h.file_marker_prefix) {
      fileMarkerPrefix = h.file_marker_prefix;
      await chrome.storage.local.set({ aesxyFileMarkerPrefix: h.file_marker_prefix });
    }
    setProxyStatus('Активный ключ: ' + name, false, true);
    await loadMessages({ silent: false });
  } catch (e) {
    setProxyStatus(e.message || String(e), true);
  }
});

elEncToggle.addEventListener('change', async () => {
  try {
    await apiFetch('/settings/encryption', {
      method: 'POST',
      body: JSON.stringify({ enabled: elEncToggle.checked })
    });
    await chrome.storage.local.set({ aesxyEncryptionEnabled: elEncToggle.checked });
  } catch (e) {
    setProxyStatus(e.message || String(e), true);
  }
});

elSend.addEventListener('click', () => void sendMessage());

if (elBtnAttach && elFileInput) {
  elBtnAttach.addEventListener('click', () => elFileInput.click());
  elFileInput.addEventListener('change', () => {
    const files = elFileInput.files ? Array.from(elFileInput.files) : [];
    if (files.length) void sendEncryptedAttachments(files);
  });
}

elInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    void sendMessage();
  }
});

elInput.addEventListener('paste', (e) => {
  if (currentPeerId == null || elInput.disabled) return;
  const files = filesFromClipboard(e.clipboardData);
  if (!files.length) return;
  e.preventDefault();
  void (async () => {
    await sendEncryptedAttachments(files);
  })();
});

elRefreshConv.addEventListener('click', () => void loadConversations());

elOpenVk.addEventListener('click', () => {
  if (currentPeerId == null) {
    chrome.tabs.create({ url: 'https://vk.com/im', active: true });
    return;
  }
  chrome.tabs.create({
    url: 'https://vk.com/im?sel=' + encodeURIComponent(currentPeerId),
    active: true
  });
});

elKeysPanel.addEventListener('click', () => {
  elKeysDrawer.classList.toggle('hidden');
});

if (elBtnMediaSettings && elMediaDrawer) {
  elBtnMediaSettings.addEventListener('click', () => {
    elMediaDrawer.classList.toggle('hidden');
  });
  const mediaInputs = [
    elMediaAutoloadImages,
    elMediaAutoloadVideos,
    elMediaAutoloadAudio,
    elMediaAutoloadFiles,
    elMediaMaxAutoloadMb,
    elMediaMaxAutoloadAgeDays,
    elMediaCacheEnabled,
    elMediaCacheMaxMb
  ];
  mediaInputs.forEach((el) => {
    el.addEventListener('change', () => void saveMediaPrefsFromUi());
  });
  elBtnMediaClearCache.addEventListener('click', () => {
    clearMediaCache();
    setProxyStatus('Кэш медиа очищен', false, true);
  });
}

elGen.addEventListener('click', async () => {
  const name = prompt('Имя ключа:', 'default');
  if (!name) return;
  try {
    await apiFetch('/keys/generate', {
      method: 'POST',
      body: JSON.stringify({ name: name.trim() })
    });
    await refreshKeys();
  } catch (e) {
    alert(e.message || String(e));
  }
});

elGenPass.addEventListener('click', async () => {
  const name = prompt('Имя ключа:', 'default');
  if (!name) return;
  const pass = prompt('Пароль (Argon2id AESXY):');
  if (!pass) return;
  try {
    await apiFetch('/keys/generate_from_passphrase', {
      method: 'POST',
      body: JSON.stringify({ name: name.trim(), passphrase: pass })
    });
    await refreshKeys();
  } catch (e) {
    alert(e.message || String(e));
  }
});

if (elAddKey) {
  elAddKey.addEventListener('click', async () => {
    const name = prompt('Имя ключа:');
    if (!name) return;
    const key = prompt('Base64 AES-256 key (32 bytes):');
    if (!key) return;
    try {
      await apiFetch('/keys/add', { method: 'POST', body: JSON.stringify({ name: name.trim(), key: key.trim() }) });
      await refreshKeys();
    } catch (e) {
      alert(e.message || String(e));
    }
  });
}

if (elRenameKey) {
  elRenameKey.addEventListener('click', async () => {
    const oldName = prompt('Старое имя ключа:', elKeySelect.value || '');
    if (!oldName) return;
    const newName = prompt('Новое имя ключа:');
    if (!newName) return;
    try {
      await apiFetch('/keys/rename', {
        method: 'POST',
        body: JSON.stringify({ oldName: oldName.trim(), newName: newName.trim() })
      });
      await refreshKeys();
    } catch (e) {
      alert(e.message || String(e));
    }
  });
}

if (elDeleteKey) {
  elDeleteKey.addEventListener('click', async () => {
    const name = prompt('Удалить ключ:', elKeySelect.value || '');
    if (!name) return;
    if (!confirm('Удалить ключ "' + name + '"?')) return;
    try {
      await apiFetch('/keys/' + encodeURIComponent(name), { method: 'DELETE' });
      await refreshKeys();
    } catch (e) {
      alert(e.message || String(e));
    }
  });
}

if (elExportActive) {
  elExportActive.addEventListener('click', async () => {
    try {
      const data = await apiFetch('/keys/export/active');
      await navigator.clipboard.writeText(JSON.stringify(data, null, 2));
      setProxyStatus('Active key скопирован в буфер', false, true);
    } catch (e) {
      alert(e.message || String(e));
    }
  });
}

if (elExportAll) {
  elExportAll.addEventListener('click', async () => {
    try {
      const data = await apiFetch('/keys/export/all');
      await navigator.clipboard.writeText(JSON.stringify(data, null, 2));
      setProxyStatus('Все ключи скопированы в буфер', false, true);
    } catch (e) {
      alert(e.message || String(e));
    }
  });
}

elImport.addEventListener('click', () => {
  elImportArea.focus();
});

elDoImport.addEventListener('click', async () => {
  const jsonText = elImportArea.value.trim();
  if (!jsonText) return;
  try {
    await apiFetch('/keys/import', {
      method: 'POST',
      body: JSON.stringify({ jsonText })
    });
    elImportArea.value = '';
    await refreshKeys();
  } catch (e) {
    alert(e.message || String(e));
  }
});

function startPoll() {
  stopPoll();
  pollTimer = setInterval(() => {
    if (currentPeerId != null && document.visibilityState === 'visible') void loadMessages({ silent: true });
  }, POLL_MS);
}

function stopPoll() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && currentPeerId != null) void loadMessages({ silent: true });
});

(async function init() {
  try {
    await loadMediaPrefs();
    await refreshKeys();
    await loadConversations();
    startPoll();
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    if (elConvStatus) {
      elConvStatus.textContent = 'Ошибка UI: ' + msg;
      elConvStatus.className = 'mini-status err';
    }
    console.error('AESXY chat init', e);
  }
})();
