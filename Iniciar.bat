@echo off
chcp 65001 >nul
title Peru de Agentes
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Necesitas Node.js 20 o superior para usar Peru de Agentes.
  echo  Descargalo gratis en https://nodejs.org ^(version LTS^), instalalo y vuelve a abrir este archivo.
  echo.
  pause
  exit /b 1
)
node -e "process.exit(+process.versions.node.split('.')[0] < 20 ? 1 : 0)"
if errorlevel 1 (
  echo.
  echo  Tu Node.js es muy antiguo. Instala la version LTS desde https://nodejs.org
  echo.
  pause
  exit /b 1
)
echo.
if not exist "datos\acceso.listo" (
  if not exist "datos" mkdir "datos"
  echo  Quieres un icono de Peru de Agentes en tu Escritorio para abrirlo con un clic?
  choice /c SN /n /m "  Escribe S para si o N para no: "
  if not errorlevel 2 call :acceso
  echo listo> "datos\acceso.listo"
)
echo.
echo  Peru de Agentes se esta abriendo en tu navegador.
echo  Deja esta ventana abierta mientras lo usas. Para cerrarlo, cierra esta ventana.
echo.
node servidor/index.js --abrir
pause
exit /b 0

:acceso
set "PDA=%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$w=New-Object -ComObject WScript.Shell; $d=[Environment]::GetFolderPath('Desktop'); $a=$w.CreateShortcut((Join-Path $d 'Peru de Agentes.lnk')); $a.TargetPath=($env:PDA+'Iniciar.bat'); $a.WorkingDirectory=$env:PDA; $a.IconLocation=($env:PDA+'public\icono.ico,0'); $a.Description='Abrir Peru de Agentes'; $a.Save()" >nul 2>nul
if errorlevel 1 (
  echo  No pude crear el icono. Puedes hacer clic derecho en Iniciar.bat, Enviar a, Escritorio.
) else (
  echo  Listo: busca "Peru de Agentes" en tu Escritorio y abrelo con doble clic.
)
exit /b 0
