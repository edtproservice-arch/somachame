# Construit l'application de bureau SOMACHAME (Tauri) et son installeur Windows.
#   1. empaquette le moteur Python (PyInstaller) en un seul .exe
#   2. le place à côté de l'application (sidecar Tauri)
#   3. compile l'application et l'installeur NSIS
# Résultat : frontend\src-tauri\target\release\bundle\nsis\*-setup.exe
$ErrorActionPreference = 'Stop'
$racine = $PSScriptRoot
$py = Join-Path $racine 'backend\.venv\Scripts\python.exe'

Push-Location (Join-Path $racine 'backend')
& $py -m pip install -q -r requirements.txt pyinstaller
& $py -m PyInstaller --noconfirm --clean --onefile --name somachame-moteur `
    --add-data '../modeles;modeles' --collect-submodules uvicorn --collect-all rapidocr_onnxruntime `
    --hidden-import sqlalchemy.dialects.sqlite --exclude-module psycopg --exclude-module psycopg_binary `
    --exclude-module pytest --exclude-module tkinter `
    --distpath build/dist --workpath build/work --specpath build moteur.py
Pop-Location

$triple = (rustc --print host-tuple).Trim()
$bin = Join-Path $racine 'frontend\src-tauri\binaries'
New-Item -ItemType Directory -Force $bin | Out-Null
Copy-Item (Join-Path $racine 'backend\build\dist\somachame-moteur.exe') (Join-Path $bin "somachame-moteur-$triple.exe") -Force

Push-Location (Join-Path $racine 'frontend')
npm install --no-audit --no-fund
npx tauri build
Pop-Location
Get-ChildItem (Join-Path $racine 'frontend\src-tauri\target\release\bundle\nsis') -Filter *.exe | Select-Object FullName, Length
