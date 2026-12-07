param(
  [switch]$WithBackend
)

$ErrorActionPreference = 'Stop'
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$FrontendDir = Join-Path $RootDir 'frontend'
$BackendDir = Join-Path $RootDir 'backend'

if (-not (Test-Path (Join-Path $FrontendDir 'package.json'))) {
  Write-Error "Folder frontend/package.json tidak ditemukan di $FrontendDir"
  exit 1
}

if (-not (Test-Path (Join-Path $FrontendDir 'node_modules'))) {
  Write-Host '[Digilib UIM] Menginstal dependensi frontend...' -ForegroundColor Yellow
  Push-Location $FrontendDir
  try {
    npm install
  } finally {
    Pop-Location
  }
}

$backendJob = $null
if ($WithBackend -and (Test-Path (Join-Path $BackendDir 'main.py'))) {
  Write-Host '[Digilib UIM] Menjalankan Backend Rekomendasi FastAPI (port 8000)...' -ForegroundColor Cyan
  $backendJob = Start-Job -ScriptBlock {
    param($dir)
    Set-Location $dir
    python -m uvicorn main:app --host 0.0.0.0 --port 8000 --reload
  } -ArgumentList $BackendDir
}

Write-Host '[Digilib UIM] Menjalankan Frontend React + Vite...' -ForegroundColor Green
Push-Location $FrontendDir
try {
  npm run dev
} finally {
  Pop-Location
  if ($backendJob) {
    Stop-Job $backendJob -ErrorAction SilentlyContinue
    Remove-Job $backendJob -ErrorAction SilentlyContinue
  }
}
