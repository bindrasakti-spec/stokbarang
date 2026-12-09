param(
  [Parameter(Mandatory = $true)][int]$Port,
  [Parameter(Mandatory = $true)][int]$ParentPid,
  [int]$TimeoutSeconds = 45
)

$ErrorActionPreference = 'SilentlyContinue'
$probeUrl = "http://127.0.0.1:$Port/"
$appUrl = "http://localhost:$Port"
$deadline = (Get-Date).AddSeconds($TimeoutSeconds)

while ((Get-Date) -lt $deadline) {
  $parentAlive = Get-Process -Id $ParentPid
  if (-not $parentAlive) {
    exit 0
  }

  try {
    $resp = Invoke-WebRequest -Uri $probeUrl -UseBasicParsing -TimeoutSec 2
    if ($resp.StatusCode -eq 200) {
      Start-Process $appUrl
      exit 0
    }
  } catch {
    # Server masih dalam proses startup
  }

  Start-Sleep -Milliseconds 250
}
