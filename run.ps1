# Windows: .\run.ps1 C:\path\to\riftbound_meta.db [port]
param([string]$Db = "data\riftbound_meta.db", [int]$Port = 8000)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
if (-not (Test-Path $Db)) { Write-Error "Database not found: $Db"; exit 1 }
$env:RIFTBOUND_DB = (Resolve-Path $Db).Path
if (-not (Test-Path .venv)) { python -m venv .venv }
& .\.venv\Scripts\Activate.ps1
pip install -q -r backend\requirements.txt
if (-not (Test-Path frontend\dist\index.html)) { Push-Location frontend; npm ci; npm run build; Pop-Location }
Write-Host "Riftbound Meta Dashboard -> http://127.0.0.1:$Port"
Set-Location backend
uvicorn app.main:app --host 127.0.0.1 --port $Port
