#!/usr/bin/env bash
# Copyright (c) 2026 ferrumfox. All rights reserved.
# SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
set -euo pipefail

# AESXY 2.2.0 — Install script for Linux/macOS (minimal user intervention)
# What it does:
# - Create venv + install dependencies
# - Generate mitmproxy CA and install it into trusted roots (best-effort)
# - Start AESXY (API + mitmproxy) locally
# - Register best-effort autostart (@reboot cron)
# - Keep system proxy disabled (VK-only routing is handled by extension PAC)
# - Generate a default key if no keys exist

AESXY_ROOT="$(cd "$(dirname "$0")" && pwd)"
PROXY_DIR="$AESXY_ROOT/proxy"
VENV_DIR="$PROXY_DIR/.venv"
API_PORT=8765
MITM_PORT=8080
RUN_AS_USER="${SUDO_USER:-}"
if [ -z "$RUN_AS_USER" ] && [ "$(id -u)" -eq 0 ]; then
  RUN_AS_USER="$(stat -c '%U' "$AESXY_ROOT" 2>/dev/null || true)"
fi
if [ -z "$RUN_AS_USER" ]; then
  RUN_AS_USER="$(id -un)"
fi
RUN_AS_HOME="$(getent passwd "$RUN_AS_USER" | cut -d: -f6)"
if [ -z "$RUN_AS_HOME" ]; then
  RUN_AS_HOME="$HOME"
fi

require_cmd() {
  local cmd="$1"
  local pkg_hint="${2:-$1}"
  if ! command -v "$cmd" &>/dev/null; then
    echo "ERROR: required command not found: $cmd (install package: $pkg_hint)"
    exit 1
  fi
}

install_linux_pkg_if_missing() {
  local cmd="$1"
  local pkg="$2"
  if command -v "$cmd" &>/dev/null; then
    return 0
  fi
  echo "Installing missing package for $cmd: $pkg"
  if command -v apt-get &>/dev/null; then
    sudo apt-get update -y >/dev/null 2>&1 || true
    sudo apt-get install -y "$pkg" >/dev/null 2>&1 || true
  elif command -v dnf &>/dev/null; then
    sudo dnf install -y "$pkg" >/dev/null 2>&1 || true
  elif command -v yum &>/dev/null; then
    sudo yum install -y "$pkg" >/dev/null 2>&1 || true
  elif command -v pacman &>/dev/null; then
    sudo pacman -Sy --noconfirm "$pkg" >/dev/null 2>&1 || true
  elif command -v zypper &>/dev/null; then
    sudo zypper --non-interactive install "$pkg" >/dev/null 2>&1 || true
  fi
}

import_nss_cert() {
  local nss_db="$1"
  local cert_file="$2"
  local cert_name="AESXY mitmproxy"
  if [ ! -d "$nss_db" ]; then
    mkdir -p "$nss_db" 2>/dev/null || true
  fi
  if [ ! -f "$nss_db/cert9.db" ] && [ ! -f "$nss_db/cert8.db" ]; then
    certutil -N -d "sql:$nss_db" --empty-password >/dev/null 2>&1 || true
  fi
  certutil -d "sql:$nss_db" -D -n "$cert_name" >/dev/null 2>&1 || true
  certutil -d "sql:$nss_db" -A -t "C,," -n "$cert_name" -i "$cert_file" >/dev/null 2>&1 || true
}

as_user() {
  if [ "$(id -u)" -eq 0 ] && [ "$RUN_AS_USER" != "root" ]; then
    sudo -u "$RUN_AS_USER" -H bash -lc "$1"
  else
    bash -lc "$1"
  fi
}

echo "AESXY 2.2.0 — Installer ($OSTYPE)"
echo ""

if command -v python3 &>/dev/null; then
  PYTHON=python3
elif command -v python &>/dev/null; then
  PYTHON=python
else
  echo "ERROR: Python 3 not found."
  exit 1
fi

echo "[1/7] Python: $($PYTHON --version)"
require_cmd curl curl

cd "$PROXY_DIR"

# 1) Venv + deps
VENV_PY="$VENV_DIR/bin/python"
if [ ! -x "$VENV_PY" ]; then
  rm -rf "$VENV_DIR" 2>/dev/null || true
  $PYTHON -m venv "$VENV_DIR"
  echo "[2/7] Created venv: $VENV_DIR"
else
  if ! "$VENV_PY" -c "import flask" >/dev/null 2>&1; then
    echo "[2/7] Recreating broken venv..."
    rm -rf "$VENV_DIR" 2>/dev/null || true
    $PYTHON -m venv "$VENV_DIR"
    echo "[2/7] Created fresh venv: $VENV_DIR"
  else
    echo "[2/7] Venv exists"
  fi
fi

VENV_PY="$VENV_DIR/bin/python"
"$VENV_PY" -m ensurepip --upgrade >/dev/null 2>&1 || true
"$VENV_PY" -m pip install -q --upgrade pip
"$VENV_PY" -m pip install -r requirements.txt
echo "[2/7] Dependencies installed"

# 2) Generate mitmproxy CA (in real desktop user profile)
MITM_CERT_DIR="$RUN_AS_HOME/.mitmproxy"
MITM_CERT_PEM="$MITM_CERT_DIR/mitmproxy-ca-cert.pem"
MITM_CERT_PEM_FILE="$MITM_CERT_PEM"

if [ ! -f "$MITM_CERT_PEM_FILE" ]; then
  echo "[3/7] Generating mitmproxy CA cert..."
  ADDON="$PROXY_DIR/aesxy/mitm_addon.py"
  if [ -f "$VENV_DIR/bin/mitmdump" ]; then
    as_user "HOME='$RUN_AS_HOME' '$VENV_DIR/bin/mitmdump' -s '$ADDON' -p '$MITM_PORT' >/dev/null 2>&1 & echo \$! > '$AESXY_ROOT/.aesxy_mitm_gen.pid'"
  else
    as_user "HOME='$RUN_AS_HOME' PYTHONPATH='$PROXY_DIR' '$VENV_PY' -m mitmproxy.tools.mitmdump -s '$ADDON' -p '$MITM_PORT' >/dev/null 2>&1 & echo \$! > '$AESXY_ROOT/.aesxy_mitm_gen.pid'"
  fi
  MITM_PID="$(cat "$AESXY_ROOT/.aesxy_mitm_gen.pid" 2>/dev/null || true)"
  sleep 4
  if [ -n "${MITM_PID:-}" ]; then
    kill "$MITM_PID" >/dev/null 2>&1 || true
  fi
  rm -f "$AESXY_ROOT/.aesxy_mitm_gen.pid" >/dev/null 2>&1 || true
  sleep 1
fi

if [ ! -f "$MITM_CERT_PEM_FILE" ]; then
  echo "[3/7] WARNING: CA cert not found; HTTPS trust may fail."
fi

# 3) Install CA cert (best-effort)
echo "[4/7] Installing CA cert..."
if [ "$(uname -s)" = "Darwin" ]; then
  # macOS
  if [ -f "$MITM_CERT_PEM_FILE" ]; then
    sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain "$MITM_CERT_PEM_FILE" 2>/dev/null || true
  fi
else
  # Linux
  install_linux_pkg_if_missing certutil libnss3-tools
  install_linux_pkg_if_missing update-ca-certificates ca-certificates
  if [ -f "$MITM_CERT_PEM_FILE" ]; then
    if [ -d /usr/local/share/ca-certificates ]; then
      sudo cp "$MITM_CERT_PEM_FILE" /usr/local/share/ca-certificates/mitmproxy-aesxy.crt 2>/dev/null || true
      sudo update-ca-certificates 2>/dev/null || true
    fi
    # Trust in NSS DBs used by Chromium family (Mint/Ubuntu).
    if command -v certutil &>/dev/null; then
      import_nss_cert "$RUN_AS_HOME/.pki/nssdb" "$MITM_CERT_PEM_FILE"
      for browser_dir in \
        "$RUN_AS_HOME/.config/google-chrome" \
        "$RUN_AS_HOME/.config/google-chrome-beta" \
        "$RUN_AS_HOME/.config/chromium" \
        "$RUN_AS_HOME/.config/microsoft-edge"; do
        if [ -d "$browser_dir" ]; then
          import_nss_cert "$browser_dir" "$MITM_CERT_PEM_FILE"
          if [ -d "$browser_dir/Default" ]; then
            import_nss_cert "$browser_dir/Default" "$MITM_CERT_PEM_FILE"
          fi
          for profile in "$browser_dir"/Profile*; do
            [ -d "$profile" ] || continue
            import_nss_cert "$profile" "$MITM_CERT_PEM_FILE"
          done
        fi
      done
      certutil -L -d "sql:$RUN_AS_HOME/.pki/nssdb" >/dev/null 2>&1 || true
    fi
  fi
fi

# Firefox: trust OS CA store (same mitmproxy CA as system/NSS above)
FF_SCRIPT="$AESXY_ROOT/firefox-trust-os-ca.sh"
chmod +x "$FF_SCRIPT" 2>/dev/null || true
if [ -f "$FF_SCRIPT" ]; then
  as_user "bash \"$FF_SCRIPT\" \"$RUN_AS_HOME\""
  echo "[4/7] Firefox: OS CA trust enabled via user.js (restart Firefox once)"
fi

# 4) Start AESXY in background
echo "[5/7] Starting AESXY..."
LOG="$AESXY_ROOT/aesxy_install.log"
as_user "HOME='$RUN_AS_HOME' nohup '$VENV_PY' '$PROXY_DIR/start.py' >'$LOG' 2>&1 &"

health_url="http://127.0.0.1:${API_PORT}/health"
ready=0
for i in $(seq 1 30); do
  if command -v curl &>/dev/null; then
    if curl -fsS "$health_url" >/dev/null 2>&1; then
      ready=1
      break
    fi
  else
    # Fallback: quick python check
    if "$VENV_PY" -c "import urllib.request; urllib.request.urlopen('$health_url'); print('ok')" >/dev/null 2>&1; then
      ready=1
      break
    fi
  fi
  sleep 1
done

if [ "$ready" -ne 1 ]; then
  echo "ERROR: AESXY API did not start. Check log: $LOG"
  exit 1
fi

# 5) Keep system proxy disabled and register autostart.
echo "[6/7] Keeping system proxy OFF + registering autostart..."
if [ "$(uname -s)" = "Darwin" ]; then
  SVC="$(networksetup -listallnetworkservices | sed -n 's/^[[:space:]]*//p' | awk '!/^\\*/ && NF{print; exit}')"
  if [ -n "$SVC" ]; then
    sudo networksetup -setwebproxystate "$SVC" off 2>/dev/null || true
    sudo networksetup -setsecurewebproxystate "$SVC" off 2>/dev/null || true
  fi
else
  if command -v gsettings &>/dev/null; then
    gsettings set org.gnome.system.proxy mode 'none' 2>/dev/null || true
  fi
fi

if command -v crontab &>/dev/null; then
  START_CMD="$AESXY_ROOT/start-proxy.sh"
  chmod +x "$START_CMD" || true
  as_user "(crontab -l 2>/dev/null | grep -v 'AESXY_AUTOSTART' || true; echo '@reboot \"$START_CMD\" # AESXY_AUTOSTART') | crontab - 2>/dev/null || true"
fi

# 6) Generate default key if none
echo "[7/7] Ensuring default key exists..."
if command -v curl &>/dev/null; then
  keys_count="$(curl -fsS "$health_url" | $PYTHON -c "import sys,json; print(json.load(sys.stdin).get('keys_count',0))" 2>/dev/null || echo 0)"
  if [ "${keys_count:-0}" -eq 0 ]; then
    curl -fsS -X POST -H "Content-Type: application/json" -d '{"name":"default"}' "http://127.0.0.1:${API_PORT}/keys/generate" >/dev/null 2>&1 || true
    curl -fsS -X POST -H "Content-Type: application/json" -d '{"name":"default"}' "http://127.0.0.1:${API_PORT}/keys/active" >/dev/null 2>&1 || true
  fi
fi

echo ""
echo "=== Installation complete ==="
echo ""
echo "Next:"
echo "1) Load extension: Chrome -> chrome://extensions -> Load unpacked -> $AESXY_ROOT/extension"
echo "2) Open https://vk.com/im and use extension popup to select/generate key."
echo "3) Use popup toggle: VK proxy route ON/OFF (host system proxy stays OFF)."
echo "4) If Chrome/Chromium was open during install: fully restart browser once (required for new CA trust)."
echo ""

