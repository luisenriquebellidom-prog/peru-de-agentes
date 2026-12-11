#!/usr/bin/env bash
# Perú de Agentes en tu propio VPS (Ubuntu o Debian): Hostinger VPS, DigitalOcean, Hetzner, Contabo, AWS…
#
#   git clone https://github.com/luisenriquebellidom-prog/peru-de-agentes.git
#   cd peru-de-agentes
#   sudo bash vps/instalar.sh
#
# Qué hace (y nada más):
#   1. Instala Node 22 (si no tienes 20 o más) y Caddy, que pone el HTTPS solo (certificado gratis de Let's Encrypt).
#   2. Copia el mapa a /opt/peru-de-agentes y lo corre con un usuario sin permisos especiales.
#   3. Crea tu clave de acceso y el token de tus proyectos, al azar, y los guarda en /opt/peru-de-agentes/.env (permiso 600).
#   4. Lo deja prendido siempre: arranca solo si se reinicia el VPS y se levanta solo si se cae.
# Volver a correrlo actualiza el código y mantiene tu .env y tus datos.
#
# Sin preguntas:  sudo DOMINIO=mapa.tudominio.com bash vps/instalar.sh
set -euo pipefail

DESTINO=/opt/peru-de-agentes
USUARIO=peruagentes
PUERTO=4321
ORIGEN="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

rojo() { printf '\033[31m%s\033[0m\n' "$*"; }
verde() { printf '\033[32m%s\033[0m\n' "$*"; }
paso() { printf '\n\033[1m▸ %s\033[0m\n' "$*"; }

[ "$(id -u)" -eq 0 ] || { rojo "Córrelo con sudo:  sudo bash vps/instalar.sh"; exit 1; }
command -v apt-get >/dev/null || { rojo "Este instalador es para Ubuntu o Debian. En otros sistemas usa Docker: bash vps/docker.sh"; exit 1; }
[ -f "$ORIGEN/servidor/index.js" ] || { rojo "No encuentro el proyecto en $ORIGEN"; exit 1; }

# ¿Otro programa ya usa el puerto 80 o 443? (Apache, Nginx, un panel de control…)
ocupado() { ss -ltnp 2>/dev/null | awk '{print $4, $6}' | grep -E "[:.]$1 " | grep -v caddy || true; }
for p in 80 443; do
  if [ -n "$(ocupado $p)" ]; then
    rojo "El puerto $p ya lo usa otro programa:"; ocupado $p
    rojo "Caddy necesita los puertos 80 y 443 para el HTTPS. Detén ese programa o usa un VPS limpio."
    exit 1
  fi
done

paso "Dominio"
if [ -z "${DOMINIO:-}" ]; then
  echo "Escribe el dominio o subdominio para tu mapa (por ejemplo mapa.tudominio.com)."
  echo "Antes, en tu proveedor de dominio, crea un registro A que apunte a la IP de este VPS."
  echo "Si no tienes dominio, deja vacío y presiona Enter: uso uno gratis con la IP del VPS."
  read -rp "Dominio: " DOMINIO || true
fi
DOMINIO="$(echo "${DOMINIO:-}" | tr '[:upper:]' '[:lower:]' | sed -E 's#^https?://##; s#/.*$##')"
if [ -z "$DOMINIO" ]; then
  IP="$(curl -fsS4 --max-time 8 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')"
  [[ "$IP" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || { rojo "No pude saber la IP pública. Corre de nuevo con DOMINIO=..."; exit 1; }
  DOMINIO="${IP//./-}.sslip.io"
  echo "Usaré $DOMINIO (sslip.io apunta solo a tu IP; sirve para empezar)."
fi
[[ "$DOMINIO" =~ ^[a-z0-9.-]+$ ]] || { rojo "Ese dominio no es válido: $DOMINIO"; exit 1; }

paso "Paquetes"
apt-get update -qq
apt-get install -y -qq curl ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https openssl >/dev/null
NODE_MAYOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "$NODE_MAYOR" -lt 20 ]; then
  echo "Instalando Node 22…"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
echo "Node $(node -v)"
if ! command -v caddy >/dev/null; then
  echo "Instalando Caddy…"
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -qq && apt-get install -y -qq caddy >/dev/null
fi
echo "$(caddy version | head -1 | cut -d' ' -f1 | sed 's/^/Caddy /')"

paso "Copiando el mapa a $DESTINO"
id "$USUARIO" >/dev/null 2>&1 || useradd --system --home "$DESTINO" --shell /usr/sbin/nologin "$USUARIO"
mkdir -p "$DESTINO"
if [ "$ORIGEN" != "$DESTINO" ]; then
  tar -C "$ORIGEN" --exclude=./.env --exclude=./datos --exclude=./.git -cf - . | tar -C "$DESTINO" -xf -
fi
mkdir -p "$DESTINO/datos"

paso "Clave de acceso y token"
ENV="$DESTINO/.env"
[ -f "$ENV" ] || { cp "$DESTINO/.env.example" "$ENV" 2>/dev/null || touch "$ENV"; }
leer() { grep -E "^$1=" "$ENV" | tail -1 | cut -d= -f2- || true; }
poner() { # reemplaza o agrega KEY=valor
  if grep -qE "^$1=" "$ENV"; then sed -i "s#^$1=.*#$1=$2#" "$ENV"; else echo "$1=$2" >> "$ENV"; fi
}
CLAVE="$(leer CLAVE_ACCESO)"; NUEVA_CLAVE=0
if [ "${#CLAVE}" -lt 12 ]; then CLAVE="$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9' | head -c 20)"; NUEVA_CLAVE=1; fi
TOKEN="$(leer TOKEN_EVENTOS)"
if [ "${#TOKEN}" -lt 16 ] || ! [[ "$TOKEN" =~ ^[A-Za-z0-9_-]+$ ]]; then TOKEN="$(openssl rand -hex 24)"; fi
poner MODO_VPS 1
poner CLAVE_ACCESO "$CLAVE"
poner TOKEN_EVENTOS "$TOKEN"
poner DOMINIO "$DOMINIO"
poner HOST 127.0.0.1
poner PUERTO "$PUERTO"
poner ABRIR_NAVEGADOR 0
chown -R "$USUARIO:$USUARIO" "$DESTINO"
chmod 600 "$ENV"

paso "Servicio (siempre prendido)"
cat > /etc/systemd/system/peru-de-agentes.service <<UNIT
[Unit]
Description=Perú de Agentes
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$USUARIO
WorkingDirectory=$DESTINO
ExecStart=$(command -v node) servidor/index.js
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=$DESTINO

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now peru-de-agentes >/dev/null 2>&1
systemctl restart peru-de-agentes

paso "HTTPS con Caddy"
mkdir -p /etc/caddy/sitios
cat > /etc/caddy/sitios/peru-de-agentes.caddy <<SITIO
$DOMINIO {
	encode gzip
	reverse_proxy 127.0.0.1:$PUERTO {
		flush_interval -1
	}
	header {
		Strict-Transport-Security "max-age=31536000"
		X-Content-Type-Options nosniff
		Referrer-Policy no-referrer
		-Server
	}
}
SITIO
CADDYFILE=/etc/caddy/Caddyfile
# El Caddyfile que trae Caddy de fábrica es solo una página de ejemplo: se reemplaza. Si ya tenías el tuyo, solo se agrega una línea.
if [ ! -f "$CADDYFILE" ] || grep -q '/usr/share/caddy' "$CADDYFILE"; then
  echo 'import sitios/*.caddy' > "$CADDYFILE"
elif ! grep -q 'import sitios/' "$CADDYFILE"; then
  printf '\nimport sitios/*.caddy\n' >> "$CADDYFILE"
fi
caddy validate --config "$CADDYFILE" --adapter caddyfile >/dev/null 2>&1 || { rojo "La configuración de Caddy tiene un error:"; caddy validate --config "$CADDYFILE" --adapter caddyfile; exit 1; }
systemctl enable --now caddy >/dev/null 2>&1
systemctl reload caddy || systemctl restart caddy

if command -v ufw >/dev/null && ufw status | grep -q 'Status: active'; then
  ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; echo "Firewall: abrí los puertos 80 y 443."
fi

paso "Comprobando"
for _ in $(seq 1 20); do curl -fsS "http://127.0.0.1:$PUERTO/salud" >/dev/null 2>&1 && break; sleep 0.5; done
if curl -fsS "http://127.0.0.1:$PUERTO/salud" >/dev/null 2>&1; then verde "El mapa está corriendo."; else
  rojo "El mapa no arrancó. Mira qué pasó con:  journalctl -u peru-de-agentes -n 50"; exit 1; fi

echo
verde "════════════════════════════════════════════════════════════"
verde " Listo. Tu mapa: https://$DOMINIO"
verde "════════════════════════════════════════════════════════════"
if [ "$NUEVA_CLAVE" = 1 ]; then
  echo " Clave de acceso:  $CLAVE"
  echo " Guárdala en tu gestor de contraseñas. También está en $ENV"
else
  echo " Clave de acceso: la misma de antes (está en $ENV)."
fi
echo
echo " Para tus proyectos (en su .env), por ejemplo:"
echo "   ANTHROPIC_BASE_URL=https://$DOMINIO/k/$TOKEN/anthropic/mi-proyecto"
echo "   OPENAI_BASE_URL=https://$DOMINIO/k/$TOKEN/openai/mi-proyecto/v1"
echo " El mapa te arma estas líneas en «Conectar → Conectar uno a mano»."
echo
echo " El certificado HTTPS tarda hasta un minuto la primera vez."
echo " Si no abre: revisa que el dominio apunte a la IP de este VPS y que el firewall"
echo " de tu proveedor (por ejemplo, el panel de Hostinger) deje pasar los puertos 80 y 443."
echo
echo " Ver registros:   journalctl -u peru-de-agentes -f"
echo " Actualizar:      git pull  y  sudo bash vps/instalar.sh"
echo " Desinstalar:     sudo bash vps/desinstalar.sh"
