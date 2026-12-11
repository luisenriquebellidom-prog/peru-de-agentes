#!/usr/bin/env bash
# Perú de Agentes con Docker, en cualquier VPS que tenga Docker (o un plantilla «Docker» de tu proveedor).
#   bash vps/docker.sh                       (te pregunta el dominio)
#   DOMINIO=mapa.tudominio.com bash vps/docker.sh
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
command -v docker >/dev/null || { echo "Falta Docker. Instálalo con:  curl -fsSL https://get.docker.com | sh"; exit 1; }
mkdir -p datos
ENV=datos/.env
touch "$ENV"; chmod 600 "$ENV"
leer() { grep -E "^$1=" "$ENV" | tail -1 | cut -d= -f2- || true; }
poner() { if grep -qE "^$1=" "$ENV"; then sed -i "s#^$1=.*#$1=$2#" "$ENV"; else echo "$1=$2" >> "$ENV"; fi; }
DOMINIO="${DOMINIO:-$(leer DOMINIO)}"
if [ -z "$DOMINIO" ]; then
  echo "Dominio para tu mapa (registro A apuntando a este VPS). Vacío = uno gratis con tu IP."
  read -rp "Dominio: " DOMINIO || true
fi
DOMINIO="$(echo "${DOMINIO:-}" | tr '[:upper:]' '[:lower:]' | sed -E 's#^https?://##; s#/.*$##')"
if [ -z "$DOMINIO" ]; then
  IP="$(curl -fsS4 --max-time 8 https://api.ipify.org)"; DOMINIO="${IP//./-}.sslip.io"
fi
[[ "$DOMINIO" =~ ^[a-z0-9.-]+$ ]] || { echo "Dominio inválido: $DOMINIO"; exit 1; }
CLAVE="$(leer CLAVE_ACCESO)"; NUEVA=0
if [ "${#CLAVE}" -lt 12 ]; then CLAVE="$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9' | head -c 20)"; NUEVA=1; fi
TOKEN="$(leer TOKEN_EVENTOS)"
[ "${#TOKEN}" -ge 16 ] || TOKEN="$(openssl rand -hex 24)"
poner DOMINIO "$DOMINIO"; poner CLAVE_ACCESO "$CLAVE"; poner TOKEN_EVENTOS "$TOKEN"
# El contenedor corre con un usuario sin permisos (uid 1001): necesita poder escribir en datos/.
chown -R 1001:1001 datos 2>/dev/null || chmod -R a+rwX datos
DOMINIO="$DOMINIO" docker compose up -d --build
echo
echo "Listo: https://$DOMINIO"
[ "$NUEVA" = 1 ] && echo "Clave de acceso: $CLAVE  (también en datos/.env)" || echo "Clave de acceso: la misma de antes (datos/.env)."
echo "Proyectos: ANTHROPIC_BASE_URL=https://$DOMINIO/k/$TOKEN/anthropic/mi-proyecto"
