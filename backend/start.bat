@echo off
REM GuateTransparente — Backend launcher
REM Módulos en C:\dev\guatetransparente-deps para evitar sync de OneDrive

set NODE_PATH=C:\dev\guatetransparente-deps\node_modules
cd /d "%~dp0"
echo Iniciando API en http://localhost:3001
node --experimental-sqlite src/index.js
