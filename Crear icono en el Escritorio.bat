@echo off
chcp 65001 >nul
title Crear icono de Peru de Agentes
call :acceso
echo.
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
