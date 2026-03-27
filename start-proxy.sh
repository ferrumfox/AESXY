#!/usr/bin/env bash
# Copyright (c) 2026 ferrumfox. All rights reserved.
# SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROXY_DIR="$ROOT_DIR/proxy"
VENV_DIR="$PROXY_DIR/.venv"
API_PORT=8765
LOG_FILE="$ROOT_DIR/aesxy.log"

if [ ! -x "$VENV_DIR/bin/python" ]; then
  echo "ERROR: venv not found. Run install.sh first."
  exit 1
fi

if command -v curl >/dev/null 2>&1; then
  if curl -fsS "http://127.0.0.1:${API_PORT}/health" >/dev/null 2>&1; then
    echo "AESXY is already running."
    exit 0
  fi
fi

nohup "$VENV_DIR/bin/python" "$PROXY_DIR/start.py" >"$LOG_FILE" 2>&1 &
sleep 1

if command -v curl >/dev/null 2>&1; then
  if curl -fsS "http://127.0.0.1:${API_PORT}/health" >/dev/null 2>&1; then
    echo "AESXY started."
    exit 0
  fi
fi

echo "WARNING: started, but health check not ready yet."
