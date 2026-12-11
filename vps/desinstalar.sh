#!/usr/bin/env bash
# Apaga y quita Perú de Agentes del VPS. Tus datos y tu .env quedan en /opt/peru-de-agentes,
# salvo que pongas BORRAR_TODO=1:   sudo BORRAR_TODO=1 bash vps/desinstalar.sh
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Córrelo con sudo."; exit 1; }
systemctl disable --now peru-de-agentes 2>/dev/null || true
rm -f /etc/systemd/system/peru-de-agentes.service
systemctl daemon-reload
rm -f /etc/caddy/sitios/peru-de-agentes.caddy
systemctl reload caddy 2>/dev/null || true
if [ "${BORRAR_TODO:-0}" = 1 ]; then rm -rf /opt/peru-de-agentes; userdel peruagentes 2>/dev/null || true; echo "Borrado todo."; 
else echo "Apagado y quitado. Tus datos siguen en /opt/peru-de-agentes (bórralos con BORRAR_TODO=1)."; fi
echo "Caddy y Node quedan instalados por si los usas para otra cosa."
