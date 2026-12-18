# Lance le convertisseur : http://localhost:8000
Set-Location $PSScriptRoot
if (-not (Test-Path frontend\dist)) { Push-Location frontend; npm run build; Pop-Location }
Start-Process "http://localhost:8000"
& backend\.venv\Scripts\python.exe -m uvicorn app:app --app-dir backend --port 8000
