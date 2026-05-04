@echo off
REM Seed inicial de datos

set NODE_PATH=C:\dev\guatetransparente-deps\node_modules
cd /d "%~dp0"
echo Cargando datos de ejemplo...
node --experimental-sqlite src/seed.js
echo Listo.
pause
