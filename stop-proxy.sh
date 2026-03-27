#!/usr/bin/env bash
# Copyright (c) 2026 ferrumfox. All rights reserved.
# SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
set -euo pipefail

pkill -f "aesxy/proxy/start.py" >/dev/null 2>&1 || true
pkill -f "mitm_addon.py" >/dev/null 2>&1 || true
echo "AESXY stop command executed."
