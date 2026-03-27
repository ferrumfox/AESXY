# Copyright (c) 2026 ferrumfox. All rights reserved.
# SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
# AESXY — enable Firefox trust for OS certificate store (mitmproxy CA via installer).
# Appends user.js in each Firefox profile. Idempotent.
param(
  [string]$HomePath = $env:USERPROFILE
)

$ErrorActionPreference = 'SilentlyContinue'
$marker = 'AESXY mitmproxy enterprise roots'
$profilesRoot = Join-Path $HomePath 'AppData\Roaming\Mozilla\Firefox\Profiles'

if (-not (Test-Path -LiteralPath $profilesRoot)) {
  exit 0
}

$utf8NoBom = New-Object System.Text.UTF8Encoding $false
$block = "`r`n// $marker`r`nuser_pref(`"security.enterprise_roots.enabled`", true);`r`n"

Get-ChildItem -LiteralPath $profilesRoot -Directory | ForEach-Object {
  $userJs = Join-Path $_.FullName 'user.js'
  $skip = $false
  if (Test-Path -LiteralPath $userJs) {
    $txt = [System.IO.File]::ReadAllText($userJs)
    if ($txt -match [regex]::Escape($marker)) { $skip = $true }
  }
  if (-not $skip) {
    [System.IO.File]::AppendAllText($userJs, $block, $utf8NoBom)
  }
}

exit 0
