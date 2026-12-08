param(
  [switch]$SetupOnly
)

$ErrorActionPreference = 'Stop'
$appRoot = Split-Path -Parent $PSScriptRoot
Set-Location $appRoot

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Write-Oms([string]$msg) {
  Write-Host "[OMS] $msg"
}

function Get-NodeMajor([string]$nodeExe) {
  try {
    $verOut = & $nodeExe -p "process.versions.node.split('.')[0]" 2>$null
    if ($LASTEXITCODE -eq 0 -and $verOut -match '^\d+$') {
      return [int]$verOut
    }
  } catch {}
  return 0
}

function Find-SystemOrLocalNode {
  $localNode = Join-Path $appRoot '.runtime\node\node.exe'
  $candidates = New-Object System.Collections.Generic.List[string]

  $cmdNode = Get-Command 'node' -ErrorAction SilentlyContinue
  if ($cmdNode -and $cmdNode.Source) {
    $candidates.Add($cmdNode.Source)
  }
  foreach ($fixed in @(
    'C:\Program Files\nodejs\node.exe',
    "$env:LOCALAPPDATA\Programs\nodejs\node.exe",
    $localNode
  )) {
    if ($fixed -and (Test-Path $fixed)) {
      $candidates.Add($fixed)
    }
  }

  foreach ($cand in ($candidates | Select-Object -Unique)) {
    if ((Get-NodeMajor $cand) -ge 18) {
      $dir = Split-Path -Parent $cand
      $npmNear = Join-Path $dir 'npm.cmd'
      $npmCmd = if (Test-Path $npmNear) { $npmNear } else {
        $foundNpm = Get-Command 'npm.cmd' -ErrorAction SilentlyContinue
        if ($foundNpm) { $foundNpm.Source } else { $null }
      }
      return @{
        NodeExe = $cand
        NpmCmd  = $npmCmd
        BinDir  = $dir
      }
    }
  }
  return $null
}

function Install-PortableNode {
  $runtimeRoot = Join-Path $appRoot '.runtime'
  $targetDir = Join-Path $runtimeRoot 'node'
  $tempExtract = Join-Path $runtimeRoot ("node_extract_" + [guid]::NewGuid().ToString('N').Substring(0, 8))
  $zipPath = Join-Path $runtimeRoot 'node-lts-win.zip'

  New-Item -ItemType Directory -Force -Path $runtimeRoot | Out-Null

  $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
  Write-Oms "Mengambil informasi Node.js LTS resmi (win-$arch)..."
  $releases = Invoke-RestMethod -Uri 'https://nodejs.org/dist/index.json' -TimeoutSec 20
  $lts = $releases | Where-Object {
    $_.lts -and $_.lts -ne $false -and $_.version -match '^v(\d+)\.' -and ([int]$Matches[1] -ge 20)
  } | Select-Object -First 1

  if (-not $lts) {
    throw 'Tidak dapat menemukan rilis Node.js LTS pada nodejs.org/dist/index.json.'
  }

  $ver = $lts.version
  $zipName = "node-$ver-win-$arch.zip"
  $zipUrl = "https://nodejs.org/dist/$ver/$zipName"
  $shaUrl = "https://nodejs.org/dist/$ver/SHASUMS256.txt"

  Write-Oms "Mengunduh Node.js $ver ($arch) ke runtime lokal..."
  $shaText = (Invoke-WebRequest -Uri $shaUrl -UseBasicParsing -TimeoutSec 20).Content
  $expectedSha = $null
  foreach ($line in ($shaText -split "`r?`n")) {
    if ($line -match ("^([a-fA-F0-9]{64})\s+\*?$([regex]::Escape($zipName))$")) {
      $expectedSha = $Matches[1].ToLowerInvariant()
      break
    }
  }
  if (-not $expectedSha) {
    throw "Hash SHA256 untuk $zipName tidak ditemukan."
  }

  Invoke-WebRequest -Uri $zipUrl -OutFile $zipPath -UseBasicParsing -TimeoutSec 180
  $actualSha = (Get-FileHash -Path $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actualSha -ne $expectedSha) {
    Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
    throw "Verifikasi SHA256 gagal untuk $zipName ($actualSha != $expectedSha)."
  }

  Write-Oms "Mengekstrak Node.js $ver (terverifikasi SHA256)..."
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [System.IO.Compression.ZipFile]::ExtractToDirectory($zipPath, $tempExtract)

  $innerDir = Get-ChildItem -Path $tempExtract -Directory | Select-Object -First 1
  if (-not $innerDir -or -not (Test-Path (Join-Path $innerDir.FullName 'node.exe'))) {
    throw 'Struktur arsip Node.js tidak valid.'
  }

  if (Test-Path $targetDir) {
    Remove-Item $targetDir -Recurse -Force
  }
  Move-Item -Path $innerDir.FullName -Destination $targetDir
  Remove-Item $tempExtract -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item $zipPath -Force -ErrorAction SilentlyContinue

  return @{
    NodeExe = (Join-Path $targetDir 'node.exe')
    NpmCmd  = (Join-Path $targetDir 'npm.cmd')
    BinDir  = $targetDir
  }
}

function Test-DependenciesReady {
  $markers = @(
    'node_modules\express\package.json',
    'node_modules\@supabase\supabase-js\package.json',
    'node_modules\dotenv\package.json',
    'node_modules\bcryptjs\package.json',
    'node_modules\jsonwebtoken\package.json'
  )
  foreach ($m in $markers) {
    if (-not (Test-Path (Join-Path $appRoot $m))) {
      return $false
    }
  }
  return $true
}

function Get-ConfiguredPort {
  $envPath = Join-Path $appRoot '.env'
  if (Test-Path $envPath) {
    foreach ($line in (Get-Content $envPath)) {
      if ($line -match '^\s*PORT\s*=\s*(\d+)') {
        return [int]$Matches[1]
      }
    }
  }
  return 3000
}

function Test-OmsAlive([int]$Port) {
  try {
    $rootResp = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/" -UseBasicParsing -TimeoutSec 2
    if ($rootResp.StatusCode -eq 200 -and ($rootResp.Content -match 'Office Management System')) {
      return $true
    }
  } catch {}
  try {
    $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/health" -UseBasicParsing -TimeoutSec 4
    if ($resp.StatusCode -eq 200) {
      $json = $resp.Content | ConvertFrom-Json
      if ($json -and $json.app -eq 'Office Management System') {
        return $true
      }
    }
  } catch {}
  return $false
}

function Test-PortFree([int]$Port) {
  $listeners = @()
  try {
    $listeners = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
  } catch {}
  if ($listeners | Where-Object { $_.Port -eq $Port }) {
    return $false
  }
  return $true
}

# 1. Cek / siapkan .env
$envFile = Join-Path $appRoot '.env'
$envExample = Join-Path $appRoot '.env.example'
if (-not (Test-Path $envFile) -and (Test-Path $envExample)) {
  Copy-Item $envExample $envFile -Force
  Write-Oms 'File .env dibuat dari .env.example. Pastikan konfigurasi Supabase di .env sudah diisi.'
} elseif (Test-Path $envFile) {
  $envRaw = Get-Content $envFile -Raw
  if ($envRaw -match 'PROJECT_ID_ANDA|your-project|ISI_SERVICE_ROLE_KEY') {
    Write-Oms 'PERHATIAN: File .env masih berisi placeholder (PROJECT_ID_ANDA / ISI_SERVICE_ROLE_KEY).'
    Write-Oms "Isi SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY asli Anda di: $envFile"
  }
}

# 2. Cari atau siapkan runtime Node.js
$runtime = Find-SystemOrLocalNode
$useElectronNode = $false
$antigravityExe = "$env:LOCALAPPDATA\Programs\antigravity\Antigravity.exe"

if (-not $runtime) {
  try {
    $runtime = Install-PortableNode
  } catch {
    if ((Test-DependenciesReady) -and (Test-Path $antigravityExe)) {
      Write-Oms ("Unduh Node.js gagal (" + $_.Exception.Message + "), memakai fallback runtime Antigravity.")
      $useElectronNode = $true
    } else {
      throw
    }
  }
}

# 3. Pastikan node_modules lengkap
if (-not (Test-DependenciesReady)) {
  if (-not $runtime -or -not $runtime.NpmCmd) {
    throw 'npm tidak ditemukan untuk menginstal dependensi node_modules.'
  }
  Write-Oms 'Menginstal dependensi Node.js (npm install)...'
  $env:PATH = "$($runtime.BinDir);$env:PATH"
  & $runtime.NpmCmd install --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) {
    throw "npm install gagal dengan exit code $LASTEXITCODE."
  }
}

if ($SetupOnly) {
  $verLabel = if ($runtime) { (& $runtime.NodeExe -v) } else { 'Antigravity-Electron' }
  Write-Oms "Setup selesai. Runtime=$verLabel | DependenciesReady=$(Test-DependenciesReady)"
  exit 0
}

# 4. Cek port & instance aktif
$port = Get-ConfiguredPort
if (Test-OmsAlive $port) {
  Write-Oms "Server sudah berjalan di http://localhost:$port. Membuka aplikasi di browser..."
  Start-Process "http://localhost:$port"
  Start-Sleep -Seconds 2
  exit 0
}

if (-not (Test-PortFree $port)) {
  $origPort = $port
  $foundFree = $false
  for ($p = $origPort + 1; $p -le $origPort + 20; $p++) {
    if (Test-PortFree $p) {
      $port = $p
      $foundFree = $true
      break
    }
  }
  if (-not $foundFree) {
    throw "Port $origPort-$($origPort + 20) sedang terpakai semua."
  }
  Write-Oms "Port $origPort sedang dipakai proses lain. Menggunakan port $port..."
}

$env:PORT = "$port"
if ($runtime -and $runtime.BinDir) {
  $env:PATH = "$($runtime.BinDir);$env:PATH"
}

Write-Oms "Memulai Office Management System di http://localhost:$port ..."
Write-Oms "Browser akan terbuka otomatis begitu server siap. (Tekan Ctrl+C untuk berhenti)"

$waiterScript = Join-Path $PSScriptRoot 'open-when-ready.ps1'
Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -ArgumentList @(
  '-NoProfile',
  '-ExecutionPolicy', 'Bypass',
  '-File', "`"$waiterScript`"",
  '-Port', "$port",
  '-ParentPid', "$PID"
) | Out-Null

if ($useElectronNode) {
  $env:ELECTRON_RUN_AS_NODE = '1'
  $proc = Start-Process -FilePath $antigravityExe -ArgumentList @('server.js') -NoNewWindow -PassThru -Wait
  exit $proc.ExitCode
} else {
  & $runtime.NodeExe 'server.js'
  exit $LASTEXITCODE
}
