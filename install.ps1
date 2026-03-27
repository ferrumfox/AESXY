# Copyright (c) 2026 ferrumfox. All rights reserved.
# SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
# AESXY 2.2.0 - Windows installer (minimal user intervention)
# Responsibilities:
# - Create venv + install dependencies
# - Generate mitmproxy CA if missing, install it to trusted roots
# - Start AESXY (API + mitmproxy)
# - Register autostart at user logon
# - Keep system proxy disabled (VK-only routing is handled by extension PAC)
# - Generate a default key if no keys exist

$ErrorActionPreference = 'Stop'

$AESXY_ROOT = $PSScriptRoot
$PROXY_DIR = Join-Path $AESXY_ROOT 'proxy'
$VENV_DIR = Join-Path $PROXY_DIR '.venv'
$MITM_PORT = 8080
$API_PORT = 8765

function Say { param([string]$Msg) Write-Host $Msg }
function SayColor {
  param(
    [string]$Msg,
    [ValidateSet('Black','DarkBlue','Green','Cyan','Red','Yellow','White')][string]$Color = 'White'
  )
  Write-Host $Msg -ForegroundColor $Color
}

function Is-Admin {
  return ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
  ).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Ensure-AdminIfNeeded {
  $inProgramFiles = $AESXY_ROOT.ToLower().StartsWith($env:ProgramFiles.ToLower())
  if ($inProgramFiles -and -not (Is-Admin)) {
    SayColor 'Launching as Administrator...' Yellow
    $psExe = (Get-Command powershell).Source
    Start-Process -FilePath $psExe -ArgumentList @('-ExecutionPolicy','Bypass','-File',$PSCommandPath) -Verb RunAs
    exit 0
  }
}

function Assert-WriteAccess {
  param([string]$PathToTest)
  try {
    $testFile = Join-Path $PathToTest '.__aesxy_write_test__'
    Set-Content -Path $testFile -Value 'ok' -Encoding ascii
    Remove-Item $testFile -Force -ErrorAction SilentlyContinue
    return $true
  } catch {
    return $false
  }
}

function Resolve-RealPythonExe {
  $pyLauncher = Get-Command py -ErrorAction SilentlyContinue
  if ($pyLauncher) {
    try {
      $oldEap = $ErrorActionPreference
      $ErrorActionPreference = 'SilentlyContinue'
      $out = & py -3 -c "import sys; print(sys.executable)" 2>$null
      $ErrorActionPreference = $oldEap
      if ($out) {
        $line = ($out | Select-Object -Last 1).ToString().Trim()
        if ($line -and (Test-Path -LiteralPath $line)) { return $line }
      }
    } catch {}
  }
  foreach ($name in @('python3', 'python')) {
    $c = Get-Command $name -ErrorAction SilentlyContinue
    if (-not $c) { continue }
    $p = $c.Source
    if ($p -match 'WindowsApps') { continue }
    if (Test-Path -LiteralPath $p) { return $p }
  }
  return $null
}

function Test-VenvHasPythonExe {
  param([string]$VenvRoot)
  $exe = Join-Path $VenvRoot 'Scripts\python.exe'
  return (Test-Path -LiteralPath $exe)
}

function New-VenvVerified {
  param(
    [string]$PythonExe,
    [string]$VenvRoot
  )
  $oldEap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  $null = & $PythonExe -m venv $VenvRoot 2>&1
  $ErrorActionPreference = $oldEap
  Start-Sleep -Milliseconds 400
  if (-not (Test-VenvHasPythonExe $VenvRoot)) {
    return $false
  }
  return $true
}

Ensure-AdminIfNeeded

SayColor 'AESXY 2.2.0 - Installer (Windows)' Cyan
Write-Host ''

# Temporarily disable system proxy for dependency installation.
$regPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
$savedProxyEnable = 0
$savedProxyServer = ''
try {
  $savedProxyEnable = (Get-ItemProperty -Path $regPath -Name ProxyEnable -ErrorAction SilentlyContinue).ProxyEnable
  if ($null -eq $savedProxyEnable) { $savedProxyEnable = 0 }
  $savedProxyServer = (Get-ItemProperty -Path $regPath -Name ProxyServer -ErrorAction SilentlyContinue).ProxyServer
  if ($null -eq $savedProxyServer) { $savedProxyServer = '' }
} catch {}
Set-ItemProperty -Path $regPath -Name ProxyEnable -Value 0 -Type DWord -ErrorAction SilentlyContinue

$savedHttp = $env:HTTP_PROXY
$savedHttps = $env:HTTPS_PROXY
$savedNo = $env:NO_PROXY
$env:HTTP_PROXY = ''
$env:HTTPS_PROXY = ''
$env:http_proxy = ''
$env:https_proxy = ''
$env:NO_PROXY = '*'

# 1) Python — resolve real interpreter (avoid Microsoft Store stub in WindowsApps)
$pyExe = Resolve-RealPythonExe
if (-not $pyExe) {
  SayColor 'ERROR: No usable Python 3 found. Install from https://www.python.org/downloads/ and check "Add python.exe to PATH".' Red
  SayColor 'If only the Microsoft Store Python alias is present, disable it (Settings > Apps > Advanced app settings > App execution aliases) or install python.org Python.' Red
  exit 1
}
$oldEap1 = $ErrorActionPreference
$ErrorActionPreference = 'SilentlyContinue'
$pyVer = & $pyExe -c "import sys; print(sys.version.split()[0])" 2>$null
$ErrorActionPreference = $oldEap1
if ($pyVer) { $pyVer = ($pyVer | Select-Object -Last 1).ToString().Trim() } else { $pyVer = 'unknown' }
Say ('[1/6] Python: ' + $pyVer + ' (' + $pyExe + ')')

# 2) Venv (recreate if broken)
$pythonExeCandidate = Join-Path $VENV_DIR 'Scripts\python.exe'
$venvOk = $false
if (Test-Path -LiteralPath $pythonExeCandidate) {
  try {
    & $pythonExeCandidate -c 'import flask' 2>$null
    if ($LASTEXITCODE -eq 0) { $venvOk = $true }
  } catch {}
}
if (-not $venvOk) {
  if (Test-Path $VENV_DIR) {
    SayColor '[2/6] Recreating broken venv...' Yellow
    Remove-Item -Recurse -Force $VENV_DIR -ErrorAction SilentlyContinue
  }
  if (-not (New-VenvVerified -PythonExe $pyExe -VenvRoot $VENV_DIR)) {
    SayColor 'ERROR: python -m venv did not create Scripts\python.exe. Try: py -3 -m venv (install Python from python.org).' Red
    exit 1
  }
  Say '[2/6] Created venv'
} else {
  Say '[2/6] Venv exists'
}

$pythonExe = Join-Path $VENV_DIR 'Scripts\python.exe'
$sitePackages = Join-Path $VENV_DIR 'Lib\site-packages'
if (-not (Test-Path $sitePackages)) {
  try { New-Item -ItemType Directory -Path $sitePackages -Force | Out-Null } catch {}
}

if (-not (Assert-WriteAccess -PathToTest $sitePackages)) {
  SayColor '[2/6] Cannot write Python packages into the project folder (Desktop/OneDrive, policy, or permissions). Using venv in LocalAppData...' Yellow
  try { Remove-Item -Recurse -Force (Join-Path $PROXY_DIR '.venv') -ErrorAction SilentlyContinue } catch {}
  $VENV_DIR = Join-Path $env:LOCALAPPDATA 'aesxy\venv'
  $aesxyLocal = Join-Path $env:LOCALAPPDATA 'aesxy'
  if (-not (Test-Path $aesxyLocal)) {
    New-Item -ItemType Directory -Path $aesxyLocal -Force | Out-Null
  }
  if (Test-Path $VENV_DIR) {
    try { Remove-Item -Recurse -Force $VENV_DIR -ErrorAction SilentlyContinue } catch {}
  }
  if (-not (New-VenvVerified -PythonExe $pyExe -VenvRoot $VENV_DIR)) {
    SayColor 'ERROR: Could not create venv under LocalAppData. Check Python install (python.org, not Store stub).' Red
    exit 1
  }
  $marker = Join-Path $PROXY_DIR '.venv_path'
  Set-Content -Path $marker -Value $VENV_DIR -Encoding ascii
  Say ('[2/6] Created venv: ' + $VENV_DIR)
  $pythonExe = Join-Path $VENV_DIR 'Scripts\python.exe'
  $sitePackages = Join-Path $VENV_DIR 'Lib\site-packages'
  if (-not (Test-Path $sitePackages)) {
    try { New-Item -ItemType Directory -Path $sitePackages -Force | Out-Null } catch {}
  }
} else {
  Remove-Item (Join-Path $PROXY_DIR '.venv_path') -Force -ErrorAction SilentlyContinue
}

if (-not (Test-Path -LiteralPath $pythonExe)) {
  SayColor ('ERROR: venv python.exe is missing: ' + $pythonExe) Red
  exit 1
}

if (-not (Assert-WriteAccess -PathToTest $sitePackages)) {
  SayColor 'ERROR: No write access to venv (even under LocalAppData). Check antivirus, or run install from a writable folder.' Red
  exit 1
}

# 3) Dependencies
Push-Location $PROXY_DIR
SayColor '[3/6] Installing dependencies...' Cyan
& $pythonExe -m pip install --upgrade pip
if ($LASTEXITCODE -ne 0) { Pop-Location; throw 'pip upgrade failed' }
& $pythonExe -m pip install -r requirements.txt
if ($LASTEXITCODE -ne 0) { Pop-Location; throw 'pip install failed' }
Pop-Location
Say '[3/6] Dependencies installed'

$env:HTTP_PROXY = $savedHttp
$env:HTTPS_PROXY = $savedHttps
$env:NO_PROXY = $savedNo

# 4) Generate mitmproxy CA cert
$mitmCertDir = Join-Path $env:USERPROFILE '.mitmproxy'
$mitmCertCer = Join-Path $mitmCertDir 'mitmproxy-ca-cert.cer'
$mitmCertPem = Join-Path $mitmCertDir 'mitmproxy-ca-cert.pem'

if (-not (Test-Path $mitmCertCer) -and -not (Test-Path $mitmCertPem)) {
  SayColor '[4/6] Generating mitmproxy CA cert...' Yellow
  $addon = Join-Path $PROXY_DIR 'aesxy\mitm_addon.py'
  $env:PYTHONPATH = $PROXY_DIR
  $mitmdumpExe = Join-Path $VENV_DIR 'Scripts\mitmdump.exe'
  if (Test-Path $mitmdumpExe) {
    $proc = Start-Process -FilePath $mitmdumpExe -ArgumentList @('-s',$addon,'-p',[string]$MITM_PORT) -PassThru -WindowStyle Hidden
  } else {
    $proc = Start-Process -FilePath $pythonExe -ArgumentList @('-m','mitmproxy.tools.mitmdump','-s',$addon,'-p',[string]$MITM_PORT) -PassThru -WindowStyle Hidden
  }
  Start-Sleep -Seconds 4
  Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
}

# Install CA to trusted roots (best-effort)
$mitmCertToInstall = $null
if (Test-Path $mitmCertCer) { $mitmCertToInstall = $mitmCertCer }
elseif (Test-Path $mitmCertPem) { $mitmCertToInstall = $mitmCertPem }

if ($mitmCertToInstall -ne $null) {
  try {
    if (Is-Admin) {
      certutil -addstore 'Root' $mitmCertToInstall 2>&1 | Out-Null
      Say '[4/6] CA installed (system store)'
    } else {
      certutil -user -addstore 'Root' $mitmCertToInstall 2>&1 | Out-Null
      Say '[4/6] CA installed (current user store)'
    }
  } catch {
    SayColor '[4/6] Auto CA install failed. Install manually from http://mitm.it after starting proxy.' Yellow
  }
} else {
  SayColor '[4/6] CA cert not found; HTTPS warnings may appear.' Yellow
}

# Firefox: trust OS CA store (mitmproxy already in Windows Root / user Root)
$ffTrustScript = Join-Path $AESXY_ROOT 'firefox-trust-os-ca.ps1'
if (Test-Path -LiteralPath $ffTrustScript) {
  try {
    & $ffTrustScript -HomePath $env:USERPROFILE
    Say '[4/6] Firefox: OS CA trust enabled via user.js (restart Firefox once)'
  } catch {
    SayColor '[4/6] Firefox user.js step skipped (Firefox not installed yet is OK).' Yellow
  }
}

# Start AESXY before writing autostart/proxy route guidance.
SayColor '[5/6] Starting AESXY...' Cyan
Push-Location $PROXY_DIR
$startProc = Start-Process -FilePath $pythonExe -ArgumentList @('start.py') -PassThru -WindowStyle Hidden
Pop-Location

$healthUrl = ('http://127.0.0.1:{0}/health' -f $API_PORT)
$ready = $false
for ($i=0; $i -lt 30; $i++) {
  try {
    $h = Invoke-RestMethod -Method GET -Uri $healthUrl -TimeoutSec 2
    if ($h -and $h.ok) { $ready = $true; break }
  } catch {}
  Start-Sleep -Seconds 1
}

if (-not $ready) {
  SayColor 'ERROR: AESXY API did not start.' Red
  exit 1
}

# Keep system proxy disabled to avoid host internet outage when AESXY is not running.
Set-ItemProperty -Path $regPath -Name ProxyEnable -Value 0 -Type DWord -ErrorAction SilentlyContinue
Set-ItemProperty -Path $regPath -Name ProxyServer -Value '' -ErrorAction SilentlyContinue

# Register autostart (current user) so proxy starts after reboot.
try {
  $runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
  $startScript = Join-Path $AESXY_ROOT 'start-proxy.ps1'
  $cmd = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $startScript + '"'
  Set-ItemProperty -Path $runKey -Name 'AESXYProxy' -Value $cmd -ErrorAction SilentlyContinue
  Say '[5/6] Autostart registered (HKCU Run: AESXYProxy)'
} catch {
  SayColor '[5/6] WARNING: failed to register autostart.' Yellow
}

# Ensure default key exists
try {
  if ($h.keys_count -eq 0) {
    Invoke-RestMethod -Method POST -Uri ('http://127.0.0.1:{0}/keys/generate' -f $API_PORT) -ContentType 'application/json' -Body '{ "name": "default" }' | Out-Null
    Invoke-RestMethod -Method POST -Uri ('http://127.0.0.1:{0}/keys/active' -f $API_PORT) -ContentType 'application/json' -Body '{ "name": "default" }' | Out-Null
  }
} catch {}

SayColor '[6/6] Done' Green
Write-Host ''
Say 'Next:'
Say '1) Chrome -> chrome://extensions -> Load unpacked -> select: ' + (Join-Path $AESXY_ROOT 'extension')
Say '2) Open https://vk.com/im and use the extension popup.'
Say '3) Use "VK proxy route" toggle in popup (system proxy remains OFF).'
Write-Host ''

