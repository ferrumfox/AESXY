#!/usr/bin/env bash
# Copyright (c) 2026 ferrumfox. All rights reserved.
# SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT_DIR"

echo "AESXY 2.2.0 - One-click uninstaller (macOS)"
chmod +x "$ROOT_DIR/uninstall.sh"
"$ROOT_DIR/uninstall.sh"

echo
echo "Uninstall completed."
read -r -p "Press Enter to close..."
