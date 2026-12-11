# Perú de Agentes en tu propio VPS

Así tu mapa queda prendido las 24 horas, aunque apagues tu computadora. Lo pones en **tu** servidor y lo pagas tú, con tus llaves, que se quedan en tu servidor. El proyecto no tiene ningún servidor central.

## Qué necesitas

- Un **VPS con Ubuntu o Debian** y acceso por SSH. Sirve cualquiera: Hostinger VPS, DigitalOcean, Hetzner, Contabo, Vultr, AWS Lightsail, Oracle Cloud… Con 1 GB de RAM alcanza.
- Opcional: un **dominio o subdominio** (por ejemplo `mapa.tudominio.com`). Si no tienes, el instalador usa uno gratis con la IP de tu VPS (`1-2-3-4.sslip.io`).

> **Hostinger Horizons no sirve para esto.** Horizons es su creador de páginas con IA: no tiene SSH ni deja correr un servidor propio. En Hostinger tienes que contratar un **VPS** (los planes KVM) con Ubuntu.

> **Hosting compartido tampoco** (el de WordPress, cPanel, hPanel sin VPS): no deja dejar un programa prendido todo el día.

## Opción 1: instalador (recomendado)

1. Si tienes dominio, en el panel de tu dominio crea un **registro A** que apunte a la IP de tu VPS. Espera unos minutos.
2. Entra a tu VPS por SSH (en Hostinger: panel del VPS → **Terminal del navegador**, o `ssh root@IP-DE-TU-VPS`).
3. Copia y pega:

```bash
git clone https://github.com/luisenriquebellidom-prog/peru-de-agentes.git
cd peru-de-agentes
sudo bash vps/instalar.sh
```

4. Te pregunta el dominio (o Enter para usar uno gratis). Al final te muestra:
   - La dirección de tu mapa: `https://tu-dominio`
   - **Tu clave de acceso.** Guárdala en tu gestor de contraseñas.
   - Las líneas para conectar tus proyectos.

Eso es todo. El mapa arranca solo si se reinicia el VPS y se levanta solo si se cae.

### Qué instala y qué toca

| | |
|---|---|
| Node 22 | Solo si no tienes Node 20 o más. |
| [Caddy](https://caddyserver.com) | Pone el HTTPS y renueva el certificado solo (Let's Encrypt, gratis). |
| `/opt/peru-de-agentes` | El mapa, con tu `.env` (permiso 600) y tus datos. |
| Usuario `peruagentes` | El mapa corre con este usuario, sin permisos de administrador. |
| Servicio `peru-de-agentes` | Lo mantiene prendido (systemd). |
| `/etc/caddy/sitios/peru-de-agentes.caddy` | La dirección de tu mapa. Si ya usabas Caddy para otra cosa, tu configuración se respeta. |

Si el puerto 80 o 443 ya lo usa otro programa (Apache, Nginx, un panel), el instalador se detiene y te avisa, sin cambiar nada.

## Opción 2: Docker

Si tu VPS ya tiene Docker (Hostinger y otros tienen plantillas con Docker):

```bash
git clone https://github.com/luisenriquebellidom-prog/peru-de-agentes.git
cd peru-de-agentes
bash vps/docker.sh
```

Levanta dos contenedores: el mapa y Caddy (HTTPS). Tu configuración y tus datos quedan en la carpeta `datos/`.

## Conectar tus proyectos

Entra a tu mapa, pulsa **Conectar → Mis proyectos**, escribe el nombre del proyecto y copia la línea. Se ve así:

```bash
ANTHROPIC_BASE_URL=https://tu-dominio/k/TU-TOKEN/anthropic/mi-proyecto
OPENAI_BASE_URL=https://tu-dominio/k/TU-TOKEN/openai/mi-proyecto/v1
```

Pégala en el `.env` del proyecto, esté en tu computadora, en Vercel o en otro servidor, y reinícialo.

- **La línea lleva tu token**: trátala como una contraseña y no la subas a GitHub.
- Ese token **solo sirve para mandar llamadas** a la IA y eventos. No abre el mapa ni cambia nada.
- Para mandar eventos a mano: `POST https://tu-dominio/evento` con `Authorization: Bearer TU-TOKEN`.
- Si el VPS se cae, el proyecto no puede llamar a la IA hasta que vuelva o quites la línea. Por eso el servicio se levanta solo.

## Seguridad

- **Tu clave de acceso** abre el mapa. Después de 5 claves malas desde la misma IP, se bloquea 15 minutos.
- La sesión dura 30 días, en una cookie que JavaScript no puede leer (`HttpOnly`), solo viaja por HTTPS (`Secure`) y no la manda otra web (`SameSite=Strict`).
- **Nada es de confianza por venir del mismo servidor**: sin sesión o token no se puede hacer nada, aunque el pedido llegue desde `127.0.0.1`.
- Solo responde a tu dominio. Otro nombre en la dirección se rechaza.
- En el VPS se apagan las funciones que tocan carpetas (buscar proyectos, la sonda): no tienen sentido en un servidor.
- Tus llaves de IA viven en el `.env` del VPS y nunca vuelven al navegador.
- Pon también un **límite de gasto en la consola de cada proveedor**. Es el único freno que corta de verdad.

Si tu clave se filtra: borra `CLAVE_ACCESO` del `.env` y corre de nuevo `sudo bash vps/instalar.sh` (crea otra). Si se filtra el token, haz lo mismo con `TOKEN_EVENTOS` y actualiza la línea de tus proyectos.

## Mantenimiento

```bash
journalctl -u peru-de-agentes -f          # ver qué pasa
sudo systemctl restart peru-de-agentes    # reiniciar
cd peru-de-agentes && git pull && sudo bash vps/instalar.sh   # actualizar (mantiene tu .env y tus datos)
sudo bash vps/desinstalar.sh              # quitarlo (tus datos quedan)
```

## Si no abre

- **El navegador dice que no encuentra el sitio:** el dominio todavía no apunta a tu VPS. Revisa el registro A.
- **Se queda cargando o da error de certificado:** abre los puertos **80 y 443** en el firewall de tu proveedor (en Hostinger: panel del VPS → Firewall). Caddy los necesita para pedir el certificado.
- **"Clave incorrecta":** la tienes en `/opt/peru-de-agentes/.env`, línea `CLAVE_ACCESO` (`sudo grep CLAVE /opt/peru-de-agentes/.env`).
- **Otra cosa:** `journalctl -u peru-de-agentes -n 50` y `journalctl -u caddy -n 50`.
