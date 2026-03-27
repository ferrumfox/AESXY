<!--
  Copyright (c) 2026 ferrumfox.
  All rights reserved.
  SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
-->
# AESXY Proxy

Host-side proxy for AESXY 2.2.0: HTTP API (keys, encrypt/decrypt) and optional mitmproxy addon to rewrite VK API traffic.

## License

Proprietary software, all rights reserved.
See [`../../LICENSE`](../../LICENSE).

## Proxy setup and “traffic is not going through mitmproxy”

For HTTPS interception, the **browser must use the proxy** (host **127.0.0.1**, port **8080**). If it doesn’t, when you open **http://mitm.it** you see:

**“If you can see this, traffic is not going through mitmproxy.”**

That means the request did **not** go through the proxy. Fix it:

1. Enable **VK proxy route** in AESXY extension popup (routes VK domains to **127.0.0.1:8080**).
2. Restart the browser, then open **http://mitm.it** again. You should see the **mitmproxy certificate download page**, not the “traffic is not going through” text.
3. Install the certificate as shown so the proxy can decrypt HTTPS (e.g. vk.com).

The installer keeps **system proxy OFF** to avoid host internet issues when AESXY is stopped.

## Setup

```bash
cd aesxy/proxy
python -m venv .venv
.venv\Scripts\activate   # Windows
# source .venv/bin/activate  # macOS/Linux
pip install -r requirements.txt
```

## Run API server

```bash
python main.py
```

- Listens on **http://127.0.0.1:8765**
- First run creates `~/.aesxy/` (or `%USERPROFILE%\.aesxy\` on Windows) with `keys.json` and `settings.json`
- **Secure Composer (beta):** **`http://127.0.0.1:8765/compose/`** — HTML UI: type plaintext here (not in vk.com), call **`POST /encrypt`**, copy `.vksec:` into VK. The extension can open the same flow in-tab and inject/send without typing ciphertext in the VK composer manually.

## Run MITM proxy (optional)

In a **second terminal**, from the same `proxy` directory:

```bash
set PYTHONPATH=.   # Windows
# export PYTHONPATH=.  # macOS/Linux
mitmdump -s aesxy/mitm_addon.py -p 8080
```

- Set browser (or system) proxy to **127.0.0.1:8080**
- Install mitmproxy CA when prompted (visit http://mitm.it after starting)
- The addon encrypts outgoing VK message bodies and decrypts incoming ones using the active key from the keystore

## Keystore

- **Location:** `~/.aesxy/keys.json` (or `%USERPROFILE%\.aesxy\keys.json`)
- **Format:** JSON array of `{ "name": "...", "key": "base64-32-bytes", "created": "YYYY-MM-DD" }`
- **Settings:** `~/.aesxy/settings.json` — `{ "active_key_name": "...", "enabled": true }`
- Create keys via API: `POST /keys/generate` with `{"name": "default"}` or from the extension popup

## Environment

- `AESXY_HOME` — override config directory (default `~/.aesxy`)
