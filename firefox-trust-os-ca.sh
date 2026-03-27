#!/usr/bin/env bash
# Copyright (c) 2026 ferrumfox. All rights reserved.
# SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
# AESXY — enable Firefox trust for OS certificate store (mitmproxy CA via installer).
# Appends user.js in each Firefox profile. Idempotent.
set -euo pipefail

TARGET_HOME="${1:-$HOME}"
MARKER="AESXY mitmproxy enterprise roots"

FF_BASES=()
if [ "$(uname -s)" = "Darwin" ]; then
  FF_BASES+=("$TARGET_HOME/Library/Application Support/Firefox/Profiles")
else
  FF_BASES+=("$TARGET_HOME/.mozilla/firefox")
  # Snap / Flatpak (Linux)
  [ -d "$TARGET_HOME/snap/firefox/common/.mozilla/firefox" ] && FF_BASES+=("$TARGET_HOME/snap/firefox/common/.mozilla/firefox")
  [ -d "$TARGET_HOME/.var/app/org.mozilla.firefox/data/mozilla/firefox" ] && FF_BASES+=("$TARGET_HOME/.var/app/org.mozilla.firefox/data/mozilla/firefox")
fi

append_enterprise_roots() {
  local base="$1"
  [ -d "$base" ] || return 0
  while IFS= read -r -d '' profile; do
    [ -d "$profile" ] || continue
    local uj="$profile/user.js"
    if [ -f "$uj" ] && grep -qF "$MARKER" "$uj" 2>/dev/null; then
      continue
    fi
    {
      echo ""
      echo "// $MARKER"
      echo 'user_pref("security.enterprise_roots.enabled", true);'
    } >>"$uj"
  done < <(find "$base" -mindepth 1 -maxdepth 1 -type d -print0 2>/dev/null || true)
}

for fb in "${FF_BASES[@]}"; do
  append_enterprise_roots "$fb"
done

exit 0
