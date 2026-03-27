# Copyright (c) 2026 ferrumfox. All rights reserved.
# SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
param()

$ErrorActionPreference = 'SilentlyContinue'

$targets = Get-CimInstance Win32_Process |
  Where-Object { $_.CommandLine -match 'aesxy\\proxy\\start\.py' -or $_.CommandLine -match 'mitm_addon\.py' }

foreach ($p in $targets) {
  try { Stop-Process -Id $p.ProcessId -Force } catch {}
}

Write-Host 'AESXY stop command executed.'
