# Copyright (c) 2026 ferrumfox. All rights reserved.
# SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
param()

$ErrorActionPreference = 'Stop'

$AESXY_ROOT = $PSScriptRoot
$PROXY_DIR = Join-Path $AESXY_ROOT 'proxy'
$marker = Join-Path $PROXY_DIR '.venv_path'
if (Test-Path $marker) {
  $venvRoot = (Get-Content -Path $marker -Raw).Trim()
} else {
  $venvRoot = Join-Path $PROXY_DIR '.venv'
}
$VENV_PY = Join-Path $venvRoot 'Scripts\python.exe'
$API_PORT = 8765

if (-not (Test-Path $VENV_PY)) {
  Write-Host 'ERROR: Python venv not found. Run install.cmd first.' -ForegroundColor Red
  exit 1
}

try {
  $health = Invoke-RestMethod -Method GET -Uri ("http://127.0.0.1:{0}/health" -f $API_PORT) -TimeoutSec 2
  if ($health -and $health.ok) {
    Write-Host 'AESXY is already running.'
    exit 0
  }
} catch {}

Push-Location $PROXY_DIR
$proc = Start-Process -FilePath $VENV_PY -ArgumentList @('start.py') -PassThru -WindowStyle Hidden
Pop-Location

for ($i = 0; $i -lt 20; $i++) {
  try {
    $health = Invoke-RestMethod -Method GET -Uri ("http://127.0.0.1:{0}/health" -f $API_PORT) -TimeoutSec 2
    if ($health -and $health.ok) {
      Write-Host ('AESXY started (PID {0}).' -f $proc.Id)
      exit 0
    }
  } catch {}
  Start-Sleep -Milliseconds 500
}

Write-Host 'WARNING: Process started, but API health check failed.' -ForegroundColor Yellow
exit 1
