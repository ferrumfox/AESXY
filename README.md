<!--
  Copyright (c) 2026 ferrumfox.
  All rights reserved.
  SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
-->
# AESXY

**Version:** 2.2.0  

Client-side AES-GCM encryption for VK Messenger traffic via a **host proxy**. Keys are stored only on the host; the browser never sees key material. Traffic is modified on send and receive (similar to Burp Suite / OWASP ZAP).

## Product Overview

AESXY is a secure messaging layer over VK with a familiar messenger UX:

- **Private-by-design messaging:** outgoing text and file payloads are encrypted with the active key before VK send.
- **Pattern-resistant ciphertext layout:** text/file framing metadata is stored in the key, not hardcoded in app constants.
- **Key management for teams and personal use:** generate random keys, derive from passphrase, import/export JSON, rename/delete, switch active key.
- **AESXY Chat UI:** dialogs list, sender names/avatars, inline media preview, attachment upload (button and paste), media autoload settings and cache.
- **VK-native compatibility:** you can use AESXY Chat or keep working in native `vk.com/im` with extension-assisted encryption/decryption.
- **Local trust boundary:** key material remains on host in keystore; extension uses only local API and never stores raw AES keys.

---

## Architecture

```
[Browser + Extension]  <--plaintext UI-->  [AESXY Proxy]  <--encrypted-->  [VK API]
       |                        |                              |
       |  encrypt/decrypt API   |   keys on disk               |  key-specific encrypted payloads
       |  (no keys)             |   (keystore)                 |
       +------------------------+------------------------------+
```

- **Proxy (Python):** Runs on localhost. Intercepts HTTPS traffic to VK (via mitmproxy), encrypts outgoing message bodies and decrypts incoming ones. Exposes a small HTTP API for the extension: encrypt/decrypt and key management. Keys live only in the proxy’s keystore on disk.
- **Extension (Chrome/Firefox):** Lightweight popup + content script + **AESXY Chat** (`chat/chat.html`): список диалогов через VK API (мост с вкладки `vk.com`), расшифровка через прокси, отправка с автошифрованием. **Композер** и **`http://127.0.0.1:8765/compose/`** — упрощённый ввод без поля ВК (копирование или инжект).

---

## Requirements

- Python 3.10+
- Chrome (or Chromium) with the AESXY extension
- Proxy and extension both running for full flow

---

## Installation (recommended)

One-click installers are included, so you do not need to type PowerShell/terminal commands manually.

| OS      | One-click installer |
|---------|---------------------|
| Windows | Double-click `install.cmd` |
| Linux   | Run `./install-linux.sh` (or double-click if your desktop allows executable launch) |
| macOS   | Double-click `install.command` |

Advanced/manual (optional):
- Windows: `powershell -ExecutionPolicy Bypass -File install.ps1`
- Linux/macOS: `chmod +x install.sh && ./install.sh`

After the installer finishes, AESXY should be running.  
The installer now keeps **system proxy OFF** to avoid host internet loss after reboot.
Next: load the extension in Chrome, open `https://vk.com/im`, and enable **VK proxy route** in popup.

---

## Understanding the proxy and “traffic is not going through mitmproxy”

AESXY uses **mitmproxy** to intercept HTTPS traffic to VK. For that to work:

1. **Your browser must send VK traffic through the proxy**  
   - AESXY now does this with extension PAC routing (**VK domains only**).
   - If the browser does **not** use this proxy, it talks to the internet directly. Then when you open **http://mitm.it**, you see:  
   **“If you can see this, traffic is not going through mitmproxy.”**  
   That page is served by mitmproxy when the request **did** go through it. If you see it, it means the request **did not** go through the proxy (mitmproxy is telling you: “you’re seeing this help page because you’re not proxied”).
2. **Correct setup**  
   - In extension popup, enable **VK proxy route**.
   - **Then** open **http://mitm.it**. You should see the **mitmproxy certificate download page** (per OS), not the “traffic is not going through” text.
   - Install the certificate as instructed so the proxy can decrypt HTTPS (e.g. to vk.com).

**If you still see “traffic is not going through mitmproxy”:**

- Make sure extension popup has **VK proxy route = ON**.
- Ensure AESXY host helper is running (`start-proxy` script if needed).
- Restart Chrome, then open **http://mitm.it** again.

**If you see “No internet” or ERR_PROXY_CONNECTION_FAILED after install:**  
With 1.0.8+ this should not happen because system proxy is forced OFF and only VK is routed via extension PAC. If it still happens, disable any old manual system proxy in OS settings.

**If you see “Подключение не защищено” / ERR_CERT_AUTHORITY_INVALID on HTTPS sites (e.g. support.google.com):**  
Chrome does not trust the proxy’s certificate. You must install the **mitmproxy CA** as a **trusted root**:

1. **AESXY must be running** (so the proxy is listening on 8080).
2. In Chrome, open **http://mitm.it** (over HTTP; do not use HTTPS).
3. On the mitm.it page, click **Windows** and download the certificate.
4. Open the downloaded file (e.g. `mitmproxy-ca-cert.cer`).  
   - Click **“Install certificate…”** / «Установить сертификат…».  
   - Choose **“Local machine”** / «Для локального компьютера» (you may need to confirm with admin).  
   - Click **Next** → select **“Place all certificates in the following store”** / «Поместить все сертификаты в следующее хранилище» → **Browse** → **“Trusted Root Certification Authorities”** / «Доверенные корневые центры сертификации» → OK → Next → Finish.
5. Restart Chrome. HTTPS sites (including support.google.com) should then load without the warning.

If you installed the cert only for the current user, use **“Current user”** and the same store **“Trusted Root Certification Authorities”**.

### Linux Mint note (`net::ERR_CERT_AUTHORITY_INVALID`)

On Linux Mint/Chrome you may need NSS trust in addition to system CA:

```bash
sudo apt-get update
sudo apt-get install -y libnss3-tools ca-certificates
certutil -d sql:$HOME/.pki/nssdb -D -n "AESXY mitmproxy" 2>/dev/null || true
certutil -d sql:$HOME/.pki/nssdb -A -t "C,," -n "AESXY mitmproxy" -i "$HOME/.mitmproxy/mitmproxy-ca-cert.pem"
sudo cp "$HOME/.mitmproxy/mitmproxy-ca-cert.pem" /usr/local/share/ca-certificates/mitmproxy-aesxy.crt
sudo update-ca-certificates
```

Then fully restart Chrome/Chromium.

---

## Quick Start (manual)

### 1. Proxy (host)

```bash
cd aesxy/proxy
python -m venv .venv
.venv\Scripts\activate   # Windows
# source .venv/bin/activate  # macOS/Linux
pip install -r requirements.txt
python start.py
```

- **API:** `http://127.0.0.1:8765` (keys, encrypt, decrypt).
- **MITM proxy:** `127.0.0.1:8080` — do not set system proxy globally; use popup toggle **VK proxy route**.

First run creates `~/.aesxy/` (or `%USERPROFILE%\.aesxy\` on Windows) with `keys.json` and `settings.json`.

### 2. Route VK and install CA

1. In popup, enable **VK proxy route** (routes VK domains to **127.0.0.1:8080**, everything else goes direct).
2. Open **http://mitm.it** in the browser. You must see the **certificate install page**, not “traffic is not going through mitmproxy”.
3. Install the certificate for your OS.

### 3. Extension

1. Chrome → `chrome://extensions` → “Load unpacked”.
2. Select folder **aesxy/extension**.
3. Optionally set API URL in the popup (default `http://127.0.0.1:8765`).

#### Firefox (instead of Chrome)

AESXY uses standard **WebExtensions** (Manifest V3). Chromium (Chrome, Edge, Brave) and **Firefox 109+** are supported from the **same** `aesxy/extension` folder.

1. Start the host proxy (`install` / `start-proxy` as usual). The installer places the mitmproxy CA in the **OS trust store** and, from **1.0.8**, appends `user_pref("security.enterprise_roots.enabled", true);` to each Firefox profile’s **`user.js`** so Firefox **trusts the same CAs as the OS** — **no manual certificate import** in most cases. **Restart Firefox** after install so `user.js` is applied.
2. Load the add-on: **`about:debugging` → This Firefox → Load Temporary Add-on…** → choose **`aesxy/extension/manifest.json`**.  
   - *Temporary* add-ons are cleared when Firefox closes; for everyday use, load again or use a signed build / Developer Edition workflow.
3. Open the AESXY toolbar popup and enable **VK proxy route** (same PAC idea as in Chrome: only VK hostnames use `127.0.0.1:8080`).

If you still see TLS errors, import the CA manually once (**Settings → Privacy & Security → Certificates → Authorities → Import** → `%USERPROFILE%\.mitmproxy\mitmproxy-ca-cert.pem`). If Firefox was installed **after** AESXY, re-run the installer or execute **`firefox-trust-os-ca.ps1`** (Windows) / **`./firefox-trust-os-ca.sh`** (Linux/macOS) from the `aesxy` folder.

If outgoing messages stay plaintext while incoming decrypt works, ensure you are on **AESXY 1.0.7+** (older builds did not encrypt on **Enter** in the composer — only on clicking the send button).

If anything fails, check **Tools → Browser Tools → Browser Console** for extension errors. Alternative without our extension: use an extension such as **FoxyProxy** to send only `*.vk.com` / `vk.com` to HTTP proxy `127.0.0.1:8080`, and manage keys via the HTTP API only (`http://127.0.0.1:8765`).

### 4. Keys

- **From extension popup:** “Generate key” (e.g. name `default`), then select “Active key”. Keys stay on host.
- **From proxy API:** `POST /keys/generate` or `POST /keys/add`, `POST /keys/active` to set active key.
- **File:** add keys manually in `~/.aesxy/keys.json` (see `proxy/README.md`).

---

## Next steps after install
1. **Load extension:** Chrome → `chrome://extensions` → Load unpacked → **aesxy/extension** (or Firefox → `about:debugging` → Load Temporary Add-on → **aesxy/extension/manifest.json** — see *Firefox* above).
2. Open **https://vk.com/im** and use the extension popup to select/generate a key.
3. If host helper is offline after reboot, run `start-proxy.cmd` (Windows) or `./start-proxy.sh` (Linux/macOS).
4. If the browser still shows certificate warnings, use **http://mitm.it** (Chromium) or manual CA import (Firefox); restart the browser after **1.0.8** `user.js` / OS trust changes.

## Windows install troubleshooting

- **`Scripts\python.exe` not found / pip “not recognized”:** Often the **Microsoft Store Python alias** (`…\WindowsApps\python.exe`) or a broken PATH entry. Install **Python 3.10+** from **python.org**, tick **Add python.exe to PATH**, then re-run `install.cmd`. Optionally turn off the Store stubs: **Settings → Apps → Advanced app settings → App execution aliases** (disable `python.exe` / `python3.exe` aliases). From **1.0.5** the installer prefers the **`py -3`** launcher when present and checks that `venv` actually created `Scripts\python.exe`.

## Uninstall

### Windows
```powershell
# one-click
uninstall.cmd
# or manual
powershell -ExecutionPolicy Bypass -File uninstall.ps1
# optional: also remove stored keys/settings
powershell -ExecutionPolicy Bypass -File uninstall.ps1 -PurgeKeys
# optional: also remove venv (project + LocalAppData fallback)
powershell -ExecutionPolicy Bypass -File uninstall.ps1 -PurgeVenv
```

### Linux/macOS
```bash
# one-click wrappers
./uninstall-linux.sh   # Linux
./uninstall.command    # macOS
# or manual
./uninstall.sh
# optional: also delete ~/.aesxy
./uninstall.sh --purge-keys
```

---

## Project layout

```
aesxy/
├── VERSION                   # Current release string (bump with each fix release)
├── README.md                 # This file
├── install.cmd               # Windows one-click installer
├── uninstall.cmd             # Windows one-click uninstaller
├── start-proxy.cmd           # Windows manual start helper
├── stop-proxy.cmd            # Windows manual stop helper
├── install.ps1               # Windows installer (run with PowerShell)
├── start-proxy.ps1           # Windows start script (used for autostart)
├── stop-proxy.ps1            # Windows stop script
├── install.command           # macOS one-click installer
├── uninstall.command         # macOS one-click uninstaller
├── install-linux.sh          # Linux one-click installer wrapper
├── uninstall-linux.sh        # Linux one-click uninstaller wrapper
├── start-proxy.sh            # Linux/macOS manual start helper
├── stop-proxy.sh             # Linux/macOS manual stop helper
├── install.sh                # Linux/macOS installer (chmod +x install.sh)
├── uninstall.sh              # Linux/macOS uninstaller
├── firefox-trust-os-ca.ps1   # Windows: enable Firefox OS CA trust (user.js)
├── firefox-trust-os-ca.sh    # Linux/macOS: same (optional manual re-run)
├── proxy/                    # Python proxy (host)
│   ├── .venv_path            # optional (Windows): absolute path to venv if not proxy/.venv
│   ├── requirements.txt
│   ├── main.py               # API server only
│   ├── start.py              # API + mitmdump in one process
│   ├── aesxy/
│   │   ├── __init__.py
│   │   ├── api.py            # HTTP API + /compose/ static
│   │   ├── static_compose/   # Secure Composer HTML (beta)
│   │   ├── crypto.py         # AES-GCM
│   │   ├── keystore.py       # Keys on disk
│   │   └── mitm_addon.py     # Request/response rewriting for VK
│   └── README.md
└── extension/                # Chromium / Firefox (MV3)
    ├── manifest.json
    ├── background.js         # compose/chat tabs, VK API relay, MAIN hook inject
    ├── vk_page_world.js      # MAIN world: token + VK method relay
    ├── vk_api_bridge.js      # isolated: postMessage bridge
    ├── chat/                 # AESXY Chat (dialogs, full UI)
    ├── compose/              # Secure Composer (lightweight)
    ├── popup/                # popup.html, popup.js, popup.css
    ├── content_script.js
    └── ...
```

---

## API (proxy, port 8765)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/health` | Proxy and keystore status |
| GET | `/compose/` | Secure Composer UI (HTML; beta) |
| GET | `/keys` | List key meta (name, created); no key material |
| POST | `/keys/active` | Set active key: `{"name": "keyname"}` |
| POST | `/keys/generate` | Create key: `{"name": "keyname"}` |
| POST | `/keys/generate_from_passphrase` | Create derived key: `{"name":"...","passphrase":"..."}` |
| POST | `/keys/add` | Add key: `{"name": "...", "key": "base64"}` |
| POST | `/keys/rename` | Rename: `{"oldName":"...","newName":"..."}` |
| DELETE | `/keys/<name>` | Delete key |
| GET | `/keys/export/active` | Export active key (includes key material) |
| GET | `/keys/export/all` | Export all keys (includes key material) |
| POST | `/keys/import` | Import keys: `{"jsonText":"..."}` |
| POST | `/encrypt` | Body: `{"plaintext": "..."}` → `{"ciphertext": "<prefix-from-key><base64>"}` |
| POST | `/decrypt` | Body: `{"ciphertext": "<prefix-from-key><base64>"}` → `{"plaintext": "..."}` |
| POST | `/encrypt_file` | Body: `{"fileBase64":"...","mime":"image/jpeg"}` → `{"encryptedBase64":"..."}` (файловый layout из активного ключа, до ~32 МБ) |
| POST | `/decrypt_file` | Body: `{"encryptedBase64":"..."}` → `{"mime":"...","fileBase64":"..."}` |

All responses JSON. CORS allows extension origin and localhost.

---

## Windows Beta 2.x (docs + spec folder)

Secure Composer / AESXY Chat описаны в [`../AESXY_win_beta2/`](../AESXY_win_beta2/); текущий код — в `aesxy/` (версия **2.2.0**).

---

## Security

- **Keys:** Stored only in the proxy’s keystore on the host (`~/.aesxy/keys.json`). Restrict file permissions (e.g. `chmod 600`).
- **Browser:** Extension receives only ciphertext/plaintext and key **names**; it never receives key bytes.
- **Proxy:** Bind API to `127.0.0.1` only. Do not expose the proxy to the network.

---

## License

This project is proprietary software.

- Copyright (c) 2026 `ferrumfox`
- License: **All Rights Reserved**
- No use, copying, modification, distribution, sublicensing, or reverse engineering is allowed without prior written permission.

See the root [`LICENSE`](../LICENSE) file for full legal terms.

---

## Version history

Each maintenance release bumps **`aesxy/VERSION`**, extension `manifest.json`, proxy `/health` version, installer banners, and adds a line below.

- **2.2.0** — Argon2id для passphrase-ключей; рандомные контейнеры файлов и служебный формат file-сообщений; улучшенное управление ключами в AESXY Chat; кнопка AESXY в `vk.com/im` перенесена в правый верхний угол.
- **2.1.2** — key-specific ciphertext/file layout: флаги и компоновка шифротекста/файлов в ключе; генерация random для обычного ключа, deterministic от passphrase для passphrase-ключа; обратная совместимость для legacy `.vksec:` и старого файлового формата.
- **2.0.0-beta.2** — **AESXY Chat:** диалоги (`messages.getConversations` / `getHistory` / `send`) через мост `vk_page_world.js` (MAIN) + `vk_api_bridge.js`, фоновый `scripting` + `tabs.onUpdated` для раннего хука токена. UI: `chat/chat.html`, выбор ключа, импорт, автообновление.
- **2.0.0-beta.1** — Secure Composer: host `http://127.0.0.1:8765/compose/`, `compose/compose.html`, popup, плавающая кнопка, инжект `.vksec:`.
- **1.0.8 Stable** — Firefox: automatic CA trust via `security.enterprise_roots.enabled` in profile `user.js` (`firefox-trust-os-ca.ps1` / `firefox-trust-os-ca.sh`, run from installer after OS CA install).
- **1.0.7 Stable** — Firefox: fixed outgoing encryption when sending with **Enter** (content script previously only matched clicks on the send button). MITM: recursively encrypt JSON `message` fields for nested request bodies.
- **1.0.6 Stable** — Firefox: documented load path + CA import; `manifest.json` includes `browser_specific_settings.gecko` and `https://*.vk.com/*` for content script / host permissions.
- **1.0.5 Stable** — Windows installer: resolves real Python via `py -3` when possible; skips Microsoft Store stubs; verifies `Scripts\python.exe` exists after `venv` (fixes broken/empty venv and `pip` not found).
- **1.0.4 Stable** — Windows: if the project folder cannot host a writable venv (Desktop/OneDrive, policies), the installer uses `%LOCALAPPDATA%\aesxy\venv` and writes `proxy/.venv_path` so autostart still works.
- **1.0.3 Stable** — Windows installer: Python version detection no longer uses `python --version` (stderr caused `NativeCommandError` on some locales). Linux installer: CA/NSS trust and startup run as the real desktop user when `sudo` is used.
- **1.0.2 Stable** — One-click UX polish, proxy startup hardening (autostart + manual start/stop scripts), and VK-only proxy routing from extension (system proxy kept OFF).
- **1.0.1** — Added outgoing encryption ON/OFF toggle (plain-send mode), improved popup layout, and UX polish.
- **1.0.0** — Stable release: host proxy + key manager (passphrase-derived keys, import/export, key operations), paranoid raw-cipher view, verification tools.
- **0.0.1** — Initial release: proxy (API + mitm addon), keystore on host, lightweight extension, README.
