// Modo VPS: el mapa vive en un servidor en internet, así que nada es «de confianza» por venir de la
// misma máquina (Caddy, el proxy HTTPS, también está en la misma máquina). Hay dos formas de entrar:
//  - Tú, en el navegador: con tu clave de acceso → cookie de sesión (HttpOnly, Secure, SameSite=Strict).
//  - Tus proyectos: con el token en la dirección, https://tu-dominio/k/<TOKEN>/anthropic/<proyecto>,
//    porque la cabecera Authorization ya la usa la llave de tu proveedor. Esa dirección solo sirve para
//    mandar llamadas y eventos: no abre el mapa ni cambia la configuración.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const DIAS_SESION = 30;
const MAX_FALLOS = 5;
const VENTANA_FALLOS = 15 * 60_000;

const igual = (a, b) => timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest());

export function validarAcceso({ clave, token }) {
  const errores = [];
  if (!clave || clave.length < 12) errores.push('CLAVE_ACCESO tiene que tener al menos 12 caracteres.');
  if (!token || token.length < 16) errores.push('TOKEN_EVENTOS tiene que tener al menos 16 caracteres.');
  if (token && !/^[A-Za-z0-9_-]+$/.test(token)) errores.push('TOKEN_EVENTOS solo puede tener letras, números, guion y guion bajo (va dentro de una dirección).');
  return errores;
}

export function crearAcceso({ clave, token, reloj = Date.now }) {
  const sesiones = new Map(); // id → vence
  const fallos = new Map(); // ip → [tiempos]

  const cookies = (req) => Object.fromEntries((req.headers.cookie ?? '').split(';').map((c) => c.trim().split('=')).filter((p) => p.length === 2));

  /** IP real del visitante. Detrás de Caddy llega en X-Forwarded-For (Caddy la reemplaza, no la copia del visitante). */
  const ipDe = (req) => {
    const xff = req.headers['x-forwarded-for'];
    return (typeof xff === 'string' && xff.split(',').pop().trim()) || req.socket.remoteAddress || '?';
  };

  const fallosRecientes = (ip) => (fallos.get(ip) ?? []).filter((t) => reloj() - t < VENTANA_FALLOS);

  return {
    activo: true,

    sesion(req) {
      const id = cookies(req).pda_sesion;
      if (!id) return false;
      const vence = sesiones.get(id);
      if (!vence) return false;
      if (vence < reloj()) { sesiones.delete(id); return false; }
      return true;
    },

    /** /k/<token>/resto → { ok, resto } ; null si la ruta no empieza con /k/ */
    prefijo(ruta) {
      const m = ruta.match(/^\/k\/([^/]+)(\/.*)?$/);
      if (!m) return null;
      return { ok: igual(m[1], token), resto: m[2] || '/' };
    },

    /** Devuelve { ok, cookie? , error?, estado } */
    entrar(req, dada) {
      const ip = ipDe(req);
      const recientes = fallosRecientes(ip);
      if (recientes.length >= MAX_FALLOS) return { ok: false, estado: 429, error: 'Demasiados intentos. Espera 15 minutos.' };
      if (typeof dada !== 'string' || !igual(dada, clave)) {
        fallos.set(ip, [...recientes, reloj()]);
        return { ok: false, estado: 401, error: 'Clave incorrecta.' };
      }
      fallos.delete(ip);
      const id = randomBytes(32).toString('base64url');
      sesiones.set(id, reloj() + DIAS_SESION * 86_400_000);
      return { ok: true, cookie: `pda_sesion=${id}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${DIAS_SESION * 86_400}` };
    },

    salir(req) {
      const id = cookies(req).pda_sesion;
      if (id) sesiones.delete(id);
      return 'pda_sesion=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0';
    },

    prefijoProyectos: `/k/${token}`,
  };
}

export function paginaAcceso(error = '') {
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Perú de Agentes · Entrar</title><meta name="robots" content="noindex">
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#e9e4dc;font:16px system-ui,sans-serif;color:#2b2622}
form{background:#fff;padding:28px;border-radius:10px;box-shadow:0 2px 12px #0002;width:min(340px,90vw)}h1{font-size:22px;margin:0 0 6px}
p{margin:0 0 18px;color:#6b625a;font-size:14px}input{width:100%;box-sizing:border-box;padding:10px;font-size:16px;border:1px solid #cfc7bd;border-radius:6px}
button{margin-top:14px;width:100%;padding:11px;font-size:16px;border:0;border-radius:6px;background:#d62631;color:#fff;cursor:pointer}
.err{color:#b3121d;font-size:14px;margin:10px 0 0}</style></head><body>
<form method="post" action="/acceso"><h1>Perú de Agentes</h1><p>Tu mapa en el VPS. Escribe tu clave de acceso.</p>
<input type="password" name="clave" autocomplete="current-password" aria-label="Clave de acceso" autofocus required>
${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}<button type="submit">Entrar</button></form></body></html>`;
}
