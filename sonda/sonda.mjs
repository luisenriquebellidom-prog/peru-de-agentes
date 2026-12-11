// Sonda de Perú de Agentes para proyectos Node.
//
// El mapa la activa solo, con una línea en el .npmrc del proyecto:
//   node-options=--import=file:///…/.peru-de-agentes/sonda.mjs?proyecto=MiApp&puerto=4321
// Así Node la carga antes que tu código, sin cambiar nada de tu proyecto.
//
// Qué hace: cuando tu proyecto llama a Claude, OpenAI, Gemini, DeepSeek, Groq, Mistral, OpenRouter o
// xAI —con su librería oficial, con fetch hecho a mano, axios o node-fetch—, manda esa llamada por el
// mapa para que cuente tokens, costo y errores. Si el mapa está cerrado, la llamada va directo a la
// IA como siempre: tu proyecto nunca se rompe por el mapa.
// Qué NO hace: no lee ni guarda tus llaves, no toca ninguna otra llamada (base de datos, pagos, etc.).

import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import * as modulo from 'node:module';

/**
 * ¿A qué proyecto pertenece este programa?
 *  - Con .npmrc el mapa pasa el proyecto en la dirección: sonda.mjs?proyecto=X&puerto=4321
 *  - Sin eso (modo «toda la computadora» o Bun) se busca en ~/.peru-de-agentes/proyectos.json la
 *    carpeta conectada que contiene el archivo que se está ejecutando. Si no está en ninguna, la sonda
 *    no hace NADA: así no se mete con otros programas Node de tu computadora.
 */
function configuracion() {
  const q = new URL(import.meta.url).searchParams;
  if (q.get('proyecto')) return { proyecto: q.get('proyecto'), puerto: Number(q.get('puerto')) || 4321 };
  let lista;
  try {
    const dir = process.env.PDA_SONDA_DIR || path.join(os.homedir(), '.peru-de-agentes');
    lista = JSON.parse(fs.readFileSync(path.join(dir, 'proyectos.json'), 'utf8'));
  } catch { return null; }
  const win = process.platform === 'win32';
  const norm = (p) => { const r = path.resolve(p); return win ? r.toLowerCase() : r; };
  const dentro = (archivo, raiz) => archivo === raiz || archivo.startsWith(raiz.endsWith(path.sep) ? raiz : raiz + path.sep);
  // El archivo que se ejecuta (node src/index.js, npx next dev…). En Bun, que se carga solo en su carpeta, sirve la carpeta actual.
  const candidatos = [process.argv[1], process.versions.bun ? process.cwd() : null].filter(Boolean).map(norm);
  for (const c of candidatos) {
    let mejor = null;
    for (const p of Array.isArray(lista) ? lista : []) {
      if (typeof p?.raiz !== 'string' || typeof p?.proyecto !== 'string') continue;
      const r = norm(p.raiz);
      if (dentro(c, r) && (!mejor || r.length > norm(mejor.raiz).length)) mejor = p;
    }
    if (mejor) return { proyecto: mejor.proyecto, puerto: Number(mejor.puerto) || 4321 };
  }
  return null;
}

const CONF = configuracion();
const PUERTO = CONF?.puerto ?? 4321;
const PROYECTO = encodeURIComponent(CONF?.proyecto ?? 'proyecto');
const MAPA = `http://127.0.0.1:${PUERTO}`;

// Servidor real → [ruta en el mapa, parte de la dirección que el mapa ya conoce]
const DESTINOS = {
  'api.anthropic.com': ['anthropic', ''],
  'api.openai.com': ['openai', ''],
  'generativelanguage.googleapis.com': ['gemini', ''],
  'api.deepseek.com': ['deepseek', ''],
  'api.groq.com': ['groq', '/openai'],
  'api.mistral.ai': ['mistral', ''],
  'openrouter.ai': ['openrouter', '/api'],
  'api.x.ai': ['xai', ''],
};
const REGRESO = Object.fromEntries(Object.entries(DESTINOS).map(([h, [r, p]]) => [r, `https://${h}${p}`]));

if (CONF) {
  // ¿Está el mapa abierto? Se pregunta en segundo plano cada 2 s; nunca frena tu proyecto.
  let vivo = null;
  let preguntando = null;
  function comprobar() {
    if (preguntando) return preguntando;
    preguntando = new Promise((listo) => {
      const fin = (v) => { vivo = v; preguntando = null; listo(v); };
      const pedido = http.get(`${MAPA}/salud`, { timeout: 400 }, (res) => {
        let texto = '';
        res.on('data', (d) => { texto += d; });
        res.on('end', () => { try { fin(JSON.parse(texto).ok === true && 'version' in JSON.parse(texto)); } catch { fin(false); } });
      });
      pedido.on('timeout', () => pedido.destroy());
      pedido.on('error', () => fin(false));
    });
    return preguntando;
  }
  comprobar();
  setInterval(comprobar, 2000).unref?.();

  /** Dirección real de una IA → la misma llamada pasando por el mapa (o null si no es una IA). */
  function alMapa(url) {
    if (url.protocol !== 'https:') return null;
    const d = DESTINOS[url.hostname];
    if (!d) return null;
    const [ruta, prefijo] = d;
    if (prefijo && !url.pathname.startsWith(prefijo)) return null;
    return `${MAPA}/${ruta}/${PROYECTO}${url.pathname.slice(prefijo.length)}${url.search}`;
  }

  /** Si el proyecto apunta al mapa (línea vieja del .env) y el mapa está cerrado: directo a la IA. */
  function sinMapa(url) {
    if (url.origin !== MAPA) return null;
    const m = url.pathname.match(/^\/([a-z]+)\/[^/]+(\/.*)$/);
    if (!m || !REGRESO[m[1]]) return null;
    let resto = m[2];
    if (m[1] === 'anthropic' && !resto.startsWith('/v1/')) resto = '/v1' + resto;
    return REGRESO[m[1]] + resto + url.search;
  }

  function urlDe(entrada) {
    try { return new URL(typeof entrada === 'string' || entrada instanceof URL ? entrada : entrada.url); } catch { return null; }
  }

  // ---- fetch (librerías oficiales nuevas, AI SDK de Vercel, fetch hecho a mano) ----
  const fetchOriginal = globalThis.fetch;
  const YA = Symbol.for('peru-de-agentes.sonda');
  if (typeof fetchOriginal === 'function' && !globalThis[YA]) {
    globalThis[YA] = true;
    globalThis.fetch = async function fetchConMapa(entrada, init) {
      const url = urlDe(entrada);
      if (url) {
        const ida = alMapa(url);
        const vuelta = !ida && sinMapa(url);
        if (ida || vuelta) {
          const abierto = vivo ?? await comprobar();
          const destino = ida ? (abierto ? ida : null) : (abierto ? null : vuelta);
          if (destino) {
            const nueva = entrada instanceof Request ? new Request(destino, entrada) : destino;
            try {
              return await fetchOriginal.call(this, nueva, init);
            } catch (e) {
              // El mapa se cerró justo ahora: se reintenta directo si el cuerpo se puede volver a mandar.
              const cuerpo = init?.body;
              const repetible = !(entrada instanceof Request) && (cuerpo == null || typeof cuerpo === 'string' || cuerpo instanceof ArrayBuffer || ArrayBuffer.isView(cuerpo) || cuerpo instanceof URLSearchParams);
              if (ida && repetible) { vivo = false; return fetchOriginal.call(this, entrada, init); }
              throw e;
            }
          }
        }
      }
      return fetchOriginal.call(this, entrada, init);
    };
  }

  // ---- http/https (axios, node-fetch, librerías antiguas) ----
  function desviarPedido(args) {
    let url, opts, cb;
    const [a, b, c] = args;
    if (typeof a === 'string' || a instanceof URL) {
      url = new URL(a);
      if (typeof b === 'function') cb = b; else { opts = b; cb = c; }
    } else {
      opts = a; cb = b;
      if (!opts) return null;
      const host = opts.hostname ?? String(opts.host ?? '').replace(/:\d+$/, '');
      try { url = new URL(`${opts.protocol ?? 'https:'}//${host}${opts.port ? ':' + opts.port : ''}${opts.path ?? '/'}`); } catch { return null; }
    }
    const destino = vivo ? alMapa(url) : null;
    if (!destino) return null;
    const nuevo = new URL(destino);
    const encabezados = { ...(opts?.headers ?? {}) };
    for (const k of Object.keys(encabezados)) if (k.toLowerCase() === 'host') delete encabezados[k];
    const final = { ...(opts ?? {}), protocol: 'http:', hostname: nuevo.hostname, host: nuevo.hostname, port: nuevo.port, path: nuevo.pathname + nuevo.search, headers: encabezados, agent: undefined, servername: undefined };
    if (!final.method) final.method = 'GET';
    return cb ? [final, cb] : [final];
  }
  if (!https.request.pda) {
    const requestOriginal = https.request;
    const getOriginal = https.get;
    https.request = function requestConMapa(...args) {
      const d = desviarPedido(args);
      return d ? http.request(...d) : requestOriginal.apply(this, args);
    };
    https.get = function getConMapa(...args) {
      const d = desviarPedido(args);
      if (!d) return getOriginal.apply(this, args);
      const pedido = http.request(...d);
      pedido.end();
      return pedido;
    };
    https.request.pda = true;
  }
  try { modulo.syncBuiltinESMExports?.(); } catch { /* Bun u otro entorno */ }
}
