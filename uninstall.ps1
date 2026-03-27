# Copyright (c) 2026 ferrumfox. All rights reserved.
# SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
# AESXY 2.2.0 — Uninstall script (Windows)
#
# Goal: remove AESXY runtime changes:
# - stop AESXY (API+mitm) if running
# - disable system proxy (HKCU)
# - remove autostart registration
# - remove mitmproxy CA from trusted roots (best-effort)
# - optionally purge keys/settings from ~/.aesxy
#
# Note: removal from trusted roots may require Administrator privileges.

param(
  [switch]$PurgeKeys,
  [switch]$PurgeMitmproxyDir,
  [switch]$PurgeVenv
)

$ErrorActionPreference = 'SilentlyContinue'

$AESXY_ROOT = $PSScriptRoot
$PROXY_DIR = Join-Path $AESXY_ROOT 'proxy'
$VENV_DIR = Join-Path $PROXY_DIR '.venv'
$MITM_PORT = 8080
$API_PORT = 8765

function Write-Info($msg) { Write-Host $msg -ForegroundColor Cyan }
function Write-Warn($msg) { Write-Host $msg -ForegroundColor Yellow }

Write-Info 'AESXY uninstall (Windows)'

# 1) Stop processes started by AESXY (best-effort)
try {
  $procs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -match 'aesxy\\proxy\\start\.py' -or $_.CommandLine -match 'mitm_addon\.py' }
  foreach ($p in $procs) {
    try {
      Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
    } catch { }
  }
} catch { }

# 2) Disable proxy in HKCU (we can't restore previous values without install_state)
$regPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
try {
  if (Test-Path $regPath) {
    Set-ItemProperty -Path $regPath -Name ProxyEnable -Value 0 -Type DWord -ErrorAction SilentlyContinue
    Set-ItemProperty -Path $regPath -Name ProxyServer -Value '' -ErrorAction SilentlyContinue
  }
} catch { }

# 2.1) Remove autostart entry
try {
  $runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
  Remove-ItemProperty -Path $runKey -Name 'AESXYProxy' -ErrorAction SilentlyContinue
} catch { }

# 2.2) Remove venv path marker (fallback venv lives under LocalAppData)
Remove-Item (Join-Path $PROXY_DIR '.venv_path') -Force -ErrorAction SilentlyContinue

# 3) Remove mitmproxy CA from Root store (best-effort)
$mitmCertDir = Join-Path $env:USERPROFILE '.mitmproxy'
$mitmCertCer = Join-Path $mitmCertDir 'mitmproxy-ca-cert.cer'
$mitmCertPem = Join-Path $mitmCertDir 'mitmproxy-ca-cert.pem'

function Is-Admin {
  return ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
  ).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

if (Test-Path $mitmCertCer -or (Test-Path $mitmCertPem)) {
  $certToDel = $null
  if (Test-Path $mitmCertCer) { $certToDel = $mitmCertCer }
  elseif (Test-Path $mitmCertPem) { $certToDel = $mitmCertPem }

  try {
    if (Is-Admin) {
      certutil -delstore 'Root' $certToDel 2>&1 | Out-Null
    } else {
      certutil -user -delstore 'Root' $certToDel 2>&1 | Out-Null
    }
    Write-Info 'Removed mitmproxy CA from trusted roots (best-effort).'
  } catch {
    Write-Warn 'Could not remove CA automatically. You may need to remove the mitmproxy CA manually from Windows Certificate Manager.'
  }
} else {
  Write-Warn 'mitmproxy CA certificate file not found in ~/.mitmproxy; skipping CA removal.'
}

# 4) Optional purge
if ($PurgeKeys) {
  $aesxyHome = $env:AESXY_HOME
  if (-not $aesxyHome) {
    $aesxyHome = Join-Path $env:USERPROFILE '.aesxy'
  }
  if (Test-Path $aesxyHome) {
    Write-Warn ('Purging keys/settings directory: ' + $aesxyHome)
    try { Remove-Item -Recurse -Force $aesxyHome -ErrorAction SilentlyContinue } catch { }
  }
}

if ($PurgeMitmproxyDir) {
  if (Test-Path $mitmCertDir) {
    Write-Warn ('Purging mitmproxy directory: ' + $mitmCertDir)
    try { Remove-Item -Recurse -Force $mitmCertDir -ErrorAction SilentlyContinue } catch { }
  }
}

if ($PurgeVenv) {
  $localVenv = Join-Path $env:LOCALAPPDATA 'aesxy\venv'
  if (Test-Path $localVenv) {
    Write-Warn ('Purging LocalAppData venv: ' + $localVenv)
    try { Remove-Item -Recurse -Force $localVenv -ErrorAction SilentlyContinue } catch { }
  }
  if (Test-Path $VENV_DIR) {
    Write-Warn ('Purging project venv: ' + $VENV_DIR)
    try { Remove-Item -Recurse -Force $VENV_DIR -ErrorAction SilentlyContinue } catch { }
  }
}

Write-Info 'Uninstall finished.'
Write-Info 'If you still see trust warnings: restart Chrome and clear cache once.'

