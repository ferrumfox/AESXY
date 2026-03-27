#!/usr/bin/env bash
# Copyright (c) 2026 ferrumfox. All rights reserved.
# SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
set -euo pipefail

# AESXY 2.2.0 — Uninstall script (Linux/macOS)
# Stops AESXY, disables system proxy (best-effort), and removes mitmproxy CA (best-effort).
#
# Usage:
#   ./uninstall.sh                 # disable proxy + remove CA best-effort
#   ./uninstall.sh --purge-keys   # additionally delete ~/.aesxy

PURGE_KEYS=0
if [ "${1:-}" = "--purge-keys" ]; then
  PURGE_KEYS=1
fi

AESXY_ROOT="$(cd "$(dirname "$0")" && pwd)"
PROXY_DIR="$AESXY_ROOT/proxy"
MITM_PORT=8080
API_PORT=8765

echo "AESXY uninstall ($OSTYPE)"

# 1) Stop AESXY (best-effort)
pkill -f "aesxy/proxy/start.py" 2>/dev/null || true
pkill -f "mitm_addon.py" 2>/dev/null || true

# 2) Disable proxy (best-effort)
if [ "$(uname -s)" = "Darwin" ]; then
  SVC="$(networksetup -listallnetworkservices | sed -n 's/^\\* //p' | head -n 1 | awk '{$1=$1;print}')"
  if [ -n "$SVC" ]; then
    sudo networksetup -setwebproxy "$SVC" off 2>/dev/null || true
    sudo networksetup -setsecurewebproxy "$SVC" off 2>/dev/null || true
  fi
else
  # GNOME: disable manual proxy if possible
  if command -v gsettings &>/dev/null; then
    gsettings set org.gnome.system.proxy mode 'none' 2>/dev/null || true
  fi
fi

# 2.1) Remove autostart cron entry (best-effort)
if command -v crontab &>/dev/null; then
  (crontab -l 2>/dev/null | grep -v "AESXY_AUTOSTART" || true) | crontab - 2>/dev/null || true
fi

# 3) Remove mitmproxy CA (best-effort)
MITM_CERT_DIR="$HOME/.mitmproxy"
MITM_CERT_PEM="$MITM_CERT_DIR/mitmproxy-ca-cert.pem"

if [ "$(uname -s)" = "Darwin" ]; then
  # Delete certificates by common name "mitmproxy"
  # Find-certificate returns fingerprints; delete-certificate needs the SHA-1 fingerprint.
  if command -v security &>/dev/null; then
    FPS="$(security find-certificate -a -c mitmproxy 2>/dev/null | awk '/SHA-1 hash:/ {print $3}')"
    for fp in $FPS; do
      sudo security delete-certificate -Z "$fp" 2>/dev/null || true
    done
  fi
else
  # Linux: remove the copied cert file if it exists
  if [ -f /usr/local/share/ca-certificates/mitmproxy-aesxy.crt ]; then
    sudo rm -f /usr/local/share/ca-certificates/mitmproxy-aesxy.crt 2>/dev/null || true
    sudo update-ca-certificates 2>/dev/null || true
  else
    # If install copied a different filename, skip.
    true
  fi
fi

# 4) Purge keys/settings (optional)
if [ "$PURGE_KEYS" -eq 1 ]; then
  if [ -d "$HOME/.aesxy" ]; then
    echo "Purging $HOME/.aesxy ..."
    rm -rf "$HOME/.aesxy"
  fi
fi

echo "Uninstall finished. If Chrome shows trust warnings, restart it once."

