// Servidor HTTP sin dependencias. Sirve el mapa y recibe eventos de tus agentes.
//   npm start            → http://127.0.0.1:4321
//
// Rutas:
//   POST /evento         registra una llamada a un modelo
//   GET  /flujo          eventos y alertas en vivo (Server-Sent Events)
//   GET  /resumen        totales: medido vs aproximado, por agente, por proveedor, límites
//   GET  /permiso        ?agente=zorro&proveedor=openai → ¿puede trabajar?
//   GET  /limites        límites actuales      PUT /limites  reemplaza la lista
//   POST /limites/accion {id, accion: subir|posponer|ignorar} → las tres respuestas a una alerta
//   GET  /gastos         gasto por mes, por animal, por proyecto y por modelo
//   GET  /tarifas        precios vigentes y modelos sin precio
//   POST /tarifas/buscar descarga una lista de precios y muestra qué cambiaría   POST /tarifas/aplicar  la acepta
//   GET  /avisos         canales del celular configurados    POST /avisos/probar  manda un mensaje de prueba
//   GET  /exportar       ?formato=csv|json
//   GET  /proveedores    qué proveedores tienen llave en el .env (sin mostrar las llaves)
//   POST /tarea          {agente, texto} → el animal llama de verdad a la IA y responde
//   *    /anthropic/[proyecto]/...  /openai/...  /gemini/...  /deepseek/...  /groq/...  /mistral/...
//        /openrouter/...  /xai/...  /ollama/...   intermediario en vivo
//   GET  /config         qué llaves hay (sin mostrarlas)     POST /config  guarda llaves en .env (solo local)
//   POST /config/probar  prueba una llave y lista sus modelos, sin gastar
//   GET  /conexiones     estado de la conexión con la API de uso de Anthropic
//   POST /borrar         borra todo, o solo las pruebas con {"solo_prueba": true}
//   GET  /salud          estado del servidor

import http from 'node:http';
import fs from 'node:fs';
import { escribirSeguro } from './archivos.js';
import { agregarComparacion, calcularDelMapa, comparar, resumirComparaciones, validarComparacion, NOMBRE_PERIODO_FACTURA } from './comparar.js';
import { crearAcceso, paginaAcceso, validarAcceso } from './acceso.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { Sistema, aCSV } from './sistema.js';
import { COMPATIBLES, proveedoresListos, elegirProveedor, llamar as llamarReal } from './proveedores.js';
import { ConexionAnthropic } from './anthropic-uso.js';
import { verConfig, validarCambios, escribirEnv, probarProveedor } from './configuracion.js';
import { crearIntermediario, DESTINOS } from './intermediario.js';
import { crearModoGlobal } from './global.js';
import { crearAvisador, canalesAvisos, temaAleatorio, detectarChatTelegram } from './avisos.js';
import { crearNovedades, opcionesNovedades } from './novedades.js';
import { descargarTarifas, compararTarifas, aplicarTarifas, URL_TARIFAS_DEFECTO } from './tarifas.js';
import { tarifasVigentes, redondear } from './costes.js';
import { escanear, conectarEnv, desconectarEnv, estaConectado, instalarSonda, carpetaSonda, comandosDe, escribirListaSonda } from './escaner.js';
import os from 'node:os';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = JSON.parse(fs.readFileSync(path.join(RAIZ, 'package.json'), 'utf8')).version;
const MAX_CUERPO = 32 * 1024;
// «Mandar a otro animal»: el trabajo anterior viaja junto a la tarea. Más espacio solo para /tarea.
const MAX_CONTEXTO = 100_000, MAX_CUERPO_TAREA = 256 * 1024;

// En Docker el .env vive en datos/ (ARCHIVO_ENV), para que sobreviva a cada actualización del contenedor.
// Se lee solo al arrancar el mapa (abajo), nunca al importar este archivo: así las pruebas
// no ven tus llaves ni mandan avisos reales a tu Telegram, Discord, Slack o ntfy.
const ARCHIVO_ENV = process.env.ARCHIVO_ENV ? path.resolve(process.env.ARCHIVO_ENV) : path.join(RAIZ, '.env');

const leerJSON = (f) => JSON.parse(fs.readFileSync(path.join(RAIZ, f), 'utf8'));

export function crearServidor({ sistema, token = '', archivoEventos = null, publico = path.join(RAIZ, 'public'),
                                 env = process.env, llamar = llamarReal, anthropic = null,
                                 archivoEnv = null, plantillaEnv = null, probar = probarProveedor, alCambiarConfig = () => {},
                                 fetchProveedores = fetch, archivoProyectos = null, archivoEquipo = null, modoGlobal = crearModoGlobal({ dirSonda: carpetaSonda }),
                                 archivoLimites = null, archivoComparaciones = null, archivoTarifas = null, tarifasBase = null, fetchExterno = fetch, avisador = null, hostsExtra = [], acceso = null, dominio = '' }) {
  // Proyectos que agregaste en «Conectar», aunque todavía no hayan hecho ninguna llamada.
  let proyectos = [];
  if (archivoProyectos && fs.existsSync(archivoProyectos)) { try { proyectos = JSON.parse(fs.readFileSync(archivoProyectos, 'utf8')); } catch { proyectos = []; } }
  const guardarProyectos = () => {
    if (archivoProyectos) fs.writeFileSync(archivoProyectos, JSON.stringify(proyectos, null, 2));
    if (archivoProyectos) { try { escribirListaSonda(proyectos); } catch (e) { console.error('No pude actualizar la lista de la sonda:', e.message); } }
  };
  if (archivoProyectos && proyectos.some((p) => p.metodo && p.metodo !== 'env')) { try { escribirListaSonda(proyectos); } catch { /* sin permiso */ } }
  // Solo se escribe en .env que salieron de una búsqueda: nunca en una ruta cualquiera.
  const envsBuscados = new Map();
  // anthropic puede ser la conexión o una función que la devuelve (cambia al guardar la configuración).
  const anth = () => (typeof anthropic === 'function' ? anthropic() : anthropic);
  const clientes = new Set();
  const ocupados = new Set(); // un animal hace una tarea a la vez
  // Proveedor preferido de cada región (al revés de config: anthropic→costa pasa a costa→anthropic)
  const provDeRegion = Object.fromEntries(Object.entries(sistema.proveedores).map(([p, r]) => [r, p]));
  const inicio = Date.now();

  let novedades = null; // se crea justo después del avisador
  const emitir = (tipo, datos) => {
    const msg = `event: ${tipo}\ndata: ${JSON.stringify(datos)}\n\n`;
    for (const c of clientes) c.write(msg);
    if (tipo === 'evento') novedades?.evento(datos); // errores seguidos
  };
  // Las alertas van al mapa y, si lo configuraste, a tu celular.
  // Segunda barrera: dentro de las pruebas (node --test) los avisos nunca salen a internet,
  // salvo que la prueba pase su propio fetch falso.
  const enPruebas = !!process.env.NODE_TEST_CONTEXT && fetchExterno === fetch;
  const sinRed = () => Promise.reject(new Error('Avisos apagados en las pruebas.'));
  const aviso = avisador ?? crearAvisador({ env, fetchFn: enPruebas ? sinRed : fetchExterno, ...(enPruebas ? { alFallar: () => {} } : {}) });
  novedades = crearNovedades({ env, enviar: (t, x, n) => aviso.texto?.(t, x, n), nombres: () => sistema.nombres, eventos: () => sistema.eventos });
  const relojResumen = setInterval(() => { try { novedades.tick(); } catch (e) { console.error('Resumen del día:', e.message); } }, 60_000); relojResumen.unref?.();
  const alertar = (a) => { emitir('alerta', a); aviso.alerta(a); };

  // Tus límites (y lo que pospusiste o ignoraste) se guardan en datos/limites.json.
  if (archivoLimites && fs.existsSync(archivoLimites)) {
    try {
      const g = JSON.parse(fs.readFileSync(archivoLimites, 'utf8'));
      if (sistema.ponerLimites(g.limites).ok) sistema.silencios = g.silencios ?? {};
    } catch { /* archivo dañado: quedan los de config/limites.json */ }
  }
  sistema.alCambiarLimites = () => {
    if (archivoLimites) { try { fs.writeFileSync(archivoLimites, JSON.stringify({ limites: sistema.limites, silencios: sistema.silencios }, null, 2)); } catch (e) { console.error('No pude guardar los límites:', e.message); } }
    emitir('limites', { limites: sistema.resumen().limites });
  };

  // Listas de precios descargadas que esperan tu «Aceptar» (solo en memoria, 15 minutos).
  const pendientes = new Map();

  // Tus comparaciones con la factura del proveedor (datos/comparaciones.json).
  let comparaciones = [];
  if (archivoComparaciones && fs.existsSync(archivoComparaciones)) {
    try { const l = JSON.parse(fs.readFileSync(archivoComparaciones, 'utf8')); if (Array.isArray(l)) comparaciones = l; } catch { /* archivo dañado: se empieza de nuevo */ }
  }
  const guardarComparaciones = () => { if (archivoComparaciones) { try { escribirSeguro(archivoComparaciones, JSON.stringify(comparaciones, null, 2)); } catch (e) { console.error('No pude guardar las comparaciones:', e.message); } } };

  // Tu equipo de animales se guarda en datos/equipo.json y se avisa al mapa en cada cambio.
  if (archivoEquipo && fs.existsSync(archivoEquipo)) {
    try { for (const e of JSON.parse(fs.readFileSync(archivoEquipo, 'utf8'))) sistema.agregarAlEquipo(e.agente, e.modelo, { auto: !!e.auto, avisar: false }); } catch { /* archivo dañado: se arma de nuevo */ }
  } else sistema.equipoDesdeEventos();
  if (sistema.reubicarAutos()) {
    if (archivoEquipo) { try { fs.writeFileSync(archivoEquipo, JSON.stringify(sistema.equipo, null, 2)); } catch { /* se arregla la próxima vez */ } }
    if (archivoEventos) { try { reescribir(archivoEventos, sistema.eventos); } catch { /* idem */ } }
  }
  sistema.alCambiarEquipo = () => {
    if (archivoEquipo) { try { fs.writeFileSync(archivoEquipo, JSON.stringify(sistema.equipo, null, 2)); } catch (e) { console.error('No pude guardar el equipo:', e.message); } }
    emitir('equipo', { equipo: sistema.equipo });
  };
  /** Modelos para elegir al agregar un animal: el catálogo de tarifas, los de tu cuenta, los de tu .env y los ya vistos. */
  const LOCALES = ['ollama/llama3.3', 'ollama/qwen3', 'ollama/gemma3', 'ollama/mistral', 'ollama/deepseek-r1'];
  function modelosSugeridos() {
    const m = new Set(['claude-haiku', 'claude-sonnet', 'claude-opus']);
    for (const t of sistema.tarifas.modelos ?? []) if (t.patron && !/[-/]$/.test(t.patron) && t.patron !== 'gemini') m.add(t.patron);
    for (const id of modelosClaude.ids) m.add(id);
    for (const k of ['ANTHROPIC_MODELO', 'OPENAI_MODELO', 'GEMINI_MODELO']) if (env[k]) m.add(env[k]);
    for (const e of sistema.eventos) if (e.modelo) m.add(e.modelo);
    for (const id of LOCALES) m.add(id);
    return [...m];
  }
  /** Lee una vez la API de uso de Anthropic y reparte lo nuevo al mapa. */
  async function leerAnthropic() {
    const anthropic = anth();
    if (!anthropic) return;
    const errorAntes = anthropic.estado.error;
    const regs = await anthropic.leer();
    for (const r of regs) {
      if (archivoEventos) guardar(archivoEventos, r.evento);
      emitir('evento', r.evento);
      for (const a of r.alertas) alertar(a);
    }
    if (regs.length || anthropic.estado.error !== errorAntes) emitir('conexion', { anthropic: anthropic.info() });
  }

  // ---- Qué proveedor y qué modelo usa una tarea dada desde el mapa ----
  // Cada animal es un modelo: el Pingüino trabaja con Opus, el Lobo marino con Sonnet, el Pelícano con Haiku.
  let modelosClaude = { ids: [], en: 0 };
  async function listaClaude() {
    if (Date.now() - modelosClaude.en < 10 * 60_000 && modelosClaude.ids.length) return modelosClaude.ids;
    try {
      const base = (env.PROXY_ANTHROPIC_URL || 'https://api.anthropic.com').replace(/\/$/, '');
      const r = await fetchProveedores(`${base}/v1/models?limit=100`, { headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' }, signal: AbortSignal.timeout(10_000) });
      if (r.ok) modelosClaude = { ids: ((await r.json()).data ?? []).map((m) => m.id), en: Date.now() }; // más nuevos primero
    } catch { /* sin lista: se usa lo ya visto o el modelo por defecto */ }
    return modelosClaude.ids;
  }
  /** Modelo exacto para un patrón ("claude-opus"): el último que usó ese animal, o el más nuevo de Anthropic. */
  async function modeloPara(agente, patron) {
    for (let i = sistema.eventos.length - 1; i >= 0; i--) {
      const e = sistema.eventos[i];
      if (e.agente === agente && !e.error && !e.prueba && e.proveedor === 'anthropic' && e.modelo.toLowerCase().includes(patron)) return e.modelo;
    }
    return (await listaClaude()).find((id) => id.toLowerCase().includes(patron)) ?? null;
  }
  async function planTarea(agente) {
    const listos = proveedoresListos(env);
    // Si el animal está en tu equipo, trabaja con SU modelo (Opus es Opus, Sonnet es Sonnet).
    const suyo = sistema.equipo.find((e) => e.agente === agente);
    if (suyo) {
      const prov = proveedorDeModelo(suyo.modelo);
      if (prov && listos[prov]?.listo) {
        let modelo = suyo.modelo.replace(/^ollama\//, '');
        // "claude-sonnet" sin versión: el último Sonnet que usaste, o el más nuevo.
        if (prov === 'anthropic' && /^claude-(haiku|sonnet|opus)$/i.test(modelo)) modelo = await modeloPara(agente, modelo.toLowerCase()) ?? null;
        if (modelo) return { proveedor: prov, modelo, sustituto: false };
      }
      // Su modelo es de un proveedor que no está conectado: trabaja con otro y se avisa.
      if (prov !== 'anthropic' || !listos.anthropic.listo) {
        const e = elegirProveedor(null, listos);
        if (!e) return null;
        let modelo = listos[e.proveedor].modelo;
        if (e.proveedor === 'anthropic' && !modelo) modelo = await modeloPara(agente, 'claude-haiku');
        if (e.proveedor === 'ollama' && modelo) modelo = modelo.replace(/^ollama\//, '');
        return modelo ? { proveedor: e.proveedor, modelo, sustituto: true, falta: prov ?? null } : null;
      }
    }
    const regla = [...sistema.reglas].filter((r) => r.agente === agente).sort((a, b) => b.patron.length - a.patron.length)[0];
    const familia = regla && regla.patron.toLowerCase().startsWith('claude') ? 'anthropic' : null;
    if (familia && listos.anthropic.listo) {
      const modelo = await modeloPara(agente, regla.patron.toLowerCase()) ?? env.ANTHROPIC_MODELO;
      if (modelo) return { proveedor: 'anthropic', modelo, sustituto: false };
    }
    const preferido = familia ?? provDeRegion[sistema.regionDe[agente]];
    const e = elegirProveedor(preferido, listos);
    if (!e) return null;
    let modelo = listos[e.proveedor].modelo;
    if (e.proveedor === 'anthropic' && !modelo) modelo = await modeloPara(agente, 'claude-haiku');
    if (e.proveedor === 'ollama' && modelo) modelo = modelo.replace(/^ollama\//, '');
    return modelo ? { proveedor: e.proveedor, modelo, sustituto: e.sustituto || (familia !== null && e.proveedor !== familia) } : null;
  }

  /** Proveedores que pueden correr ese modelo, el más probable primero. */
  function proveedoresDeModelo(m) {
    const x = m.toLowerCase(), out = [];
    const add = (p) => { if (p && !out.includes(p)) out.push(p); };
    // Primero, el modelo que pusiste en Conectar: "openai/gpt-oss-120b" es de Groq si lo pusiste en Groq.
    for (const [id, c] of Object.entries(COMPATIBLES)) if (env[c.llave] && (env[c.modelo] ?? '').toLowerCase() === x) add(id);
    if (env.OPENAI_API_KEY && (env.OPENAI_MODELO ?? '').toLowerCase() === x) add('openai');
    if (x.startsWith('claude')) add('anthropic');
    if (x.startsWith('gemini')) add('google');
    if (x.startsWith('ollama/')) add('ollama');
    if (/^(openai\/gpt-oss|gpt-oss|llama-|meta-llama\/llama-4|kimi|moonshotai\/|qwen\/qwen3-32b)/.test(x)) add('groq');
    if (/^(gpt-|o[134]\b|o[134]-|chatgpt)/.test(x)) add('openai');
    if (x.startsWith('deepseek')) add('deepseek');
    if (x.startsWith('grok')) add('xai');
    if (/^(mistral|ministral|codestral|magistral|pixtral|devstral)/.test(x)) add('mistral');
    if (x.includes('/')) add('openrouter'); // OpenRouter corre casi todo lo que lleva "marca/modelo"
    return out;
  }
  function proveedorDeModelo(m) {
    const c = proveedoresDeModelo(m);
    return c.find((p) => proveedoresListos(env)[p]?.listo) ?? c[0] ?? null;
  }


  // Intermediario: cada llamada que pasa queda registrada al instante.
  const intermediario = crearIntermediario({
    fetchFn: fetchProveedores,
    // PROXY_<NOMBRE>_URL cambia un destino (por ejemplo, Ollama en otra dirección).
    destinos: Object.fromEntries(Object.keys(DESTINOS).map((k) => [k, env[`PROXY_${k.toUpperCase()}_URL`]
      ?? (k === 'ollama' && env.OLLAMA_URL ? env.OLLAMA_URL.replace(/\/v1\/?$/, '') : undefined)])),
    incluirUsoOpenAI: env.PROXY_OPENAI_INCLUIR_USO !== '0',
    alEmpezar: ({ modelo, proveedor, proyecto }) => {
      const agente = sistema.asignar({ modelo, proveedor });
      emitir('trabajando', { agente, tarea: proyecto ? `Llamada de ${proyecto}` : 'Llamada por el intermediario' });
    },
    anotar: (crudo, { proveedor, clave }) => {
      const conexion = proveedor === 'anthropic' ? anth() : null;
      if (conexion && !crudo.proyecto) crudo.proyecto = conexion.nombreDeClave(clave) ?? undefined;
      const r = sistema.registrar(crudo);
      if (!r.ok) { console.warn('Intermediario: no pude registrar la llamada:', r.errores.join(' ')); return; }
      if (archivoEventos) guardar(archivoEventos, r.evento);
      conexion?.anotarLlamada(r.evento, clave);
      emitir('evento', r.evento);
      for (const a of r.alertas) alertar(a);
    },
  });

  // Mantiene viva la conexión SSE a través de proxies.
  const latido = setInterval(() => { for (const c of clientes) c.write(': latido\n\n'); }, 25_000);
  latido.unref();

  const servidor = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    let ruta = url.pathname;
    if (acceso) {
      // Modo VPS. Todo llega «desde esta máquina» (por Caddy), así que no se confía en eso: hace falta sesión o token.
      req.pdaConfiable = false;
      const host = (req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '');
      if (dominio && host !== dominio && !HOSTS_LOCALES.includes(host)) { res.writeHead(421, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Dirección no reconocida.'); }
      const k = acceso.prefijo(ruta);
      if (k) {
        // Tus proyectos: https://tu-dominio/k/<TOKEN>/... Solo para mandar llamadas y eventos.
        if (!k.ok) return json(res, 401, { ok: false, errores: ['Token incorrecto en la dirección.'] });
        url.pathname = ruta = k.resto;
        if (!(RUTA_INTERMEDIARIO.test(ruta) || ruta === '/evento' || ruta === '/permiso')) return json(res, 404, { ok: false, errores: ['Esa dirección solo sirve para la IA, /evento y /permiso.'] });
        req.pdaConfiable = req.pdaProyecto = true;
      } else if (ruta === '/acceso') {
        if (req.method === 'POST') {
          const cuerpo = await leerCuerpo(req);
          const clave = new URLSearchParams(cuerpo ?? '').get('clave');
          const r = acceso.entrar(req, clave);
          if (!r.ok) return pagina(res, r.estado, paginaAcceso(r.error));
          res.writeHead(303, { Location: '/', 'Set-Cookie': r.cookie, 'Cache-Control': 'no-store' });
          return res.end();
        }
        return pagina(res, 200, paginaAcceso());
      } else if (ruta === '/salir') {
        res.writeHead(303, { Location: '/acceso', 'Set-Cookie': acceso.salir(req), 'Cache-Control': 'no-store' });
        return res.end();
      } else if (acceso.sesion(req)) {
        req.pdaConfiable = req.pdaSesion = true;
      } else if (ruta === '/salud' && req.method === 'GET') {
        return json(res, 200, { ok: true, version: VERSION, acceso: 'requerido' });
      } else if (ruta === '/evento' && req.method === 'POST' && token && autorizado(req, token)) {
        req.pdaConfiable = req.pdaProyecto = true;
      } else if (req.method === 'GET' && (ruta === '/' || ruta.endsWith('.html'))) {
        res.writeHead(303, { Location: '/acceso', 'Cache-Control': 'no-store' });
        return res.end();
      } else {
        return json(res, 401, { ok: false, errores: ['Entra primero con tu clave de acceso.'] });
      }
      if (req.pdaSesion && SOLO_COMPUTADORA.has(ruta)) return json(res, 400, { ok: false, errores: ['Esto es para cuando el mapa corre en tu computadora. En el VPS, conecta cada proyecto con su dirección (Conectar → Conectar uno a mano).'] });
    }
    // Contra DNS rebinding: una web maliciosa que se hace pasar por 127.0.0.1 llega con SU nombre en Host.
    // Desde esta computadora solo se acepta que hablen con localhost (o la dirección que configuraste).
    if (!acceso && esLocal(req) && !hostPermitido(req.headers.host, hostsExtra)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Pedido rechazado: abre el mapa en http://127.0.0.1:4321');
    }
    try {
      // Intermediario: /anthropic/..., /openai/..., /gemini/...
      if (RUTA_INTERMEDIARIO.test(ruta)) {
        if (!esLocal(req) && env.PROXY_REMOTO !== '1') return json(res, 403, { ok: false, errores: ['El intermediario solo acepta llamadas de esta computadora.'] });
        await intermediario(req, res, url);
        return;
      }

      // Rutas que usa el navegador para cambiar cosas o gastar: solo desde esta misma página.
      // Bloquea que otra web abierta en tu navegador las llame a escondidas.
      if (RUTAS_DEL_MAPA.has(ruta) && (req.method === 'POST' || req.method === 'PUT')) {
        const motivo = rechazoDeOrigen(req, !!acceso);
        if (motivo) return json(res, 403, { ok: false, errores: [motivo] });
      }

      if (req.method === 'GET' && ruta === '/config') {
        return json(res, 200, { config: verConfig(env), editable: !!archivoEnv && esLocal(req), vps: acceso ? { prefijo: acceso.prefijoProyectos } : null });
      }

      if (req.method === 'POST' && (ruta === '/config' || ruta === '/config/probar')) {
        if (!archivoEnv) return json(res, 400, { ok: false, errores: ['Este servidor no permite cambiar la configuración desde el mapa.'] });
        if (!esLocal(req)) return json(res, 403, { ok: false, errores: ['La configuración solo se puede cambiar desde la misma computadora.'] });
        if (!autorizado(req, token)) return json(res, 401, { ok: false, errores: ['Token requerido.'] });
        const cuerpo = await leerCuerpo(req);
        let d;
        try { d = JSON.parse(cuerpo ?? ''); } catch { return json(res, 400, { ok: false, errores: ['El cuerpo no es JSON válido.'] }); }

        if (ruta === '/config/probar') {
          const v = validarCambios(d?.valores ?? {});
          if (!v.ok) return json(res, 400, v);
          // Se prueba con lo que escribiste, sin guardarlo todavía.
          const r = await probar(d?.proveedor, { ...env, ...v.cambios });
          return json(res, r.ok ? 200 : 400, r.ok ? r : { ok: false, errores: [r.error] });
        }

        const v = validarCambios(d?.cambios);
        if (!v.ok) return json(res, 400, v);
        escribirEnv(archivoEnv, plantillaEnv, v.cambios);
        for (const [k, val] of Object.entries(v.cambios)) { if (val) env[k] = val; else delete env[k]; }
        await alCambiarConfig(env);
        emitir('config', { cambios: Object.keys(v.cambios) });
        return json(res, 200, { ok: true, config: verConfig(env) });
      }

      if (req.method === 'POST' && ruta === '/evento') {
        if (!autorizado(req, token)) return json(res, 401, { ok: false, errores: ['Falta o no coincide el token (Authorization: Bearer ...).'] });
        const cuerpo = await leerCuerpo(req);
        if (cuerpo === null) return json(res, 413, { ok: false, errores: [`El cuerpo pasa de ${MAX_CUERPO / 1024} KB.`] });
        let crudo;
        try { crudo = JSON.parse(cuerpo); } catch { return json(res, 400, { ok: false, errores: ['El cuerpo no es JSON válido.'] }); }
        const r = sistema.registrar(crudo);
        if (!r.ok) return json(res, 400, r);
        if (archivoEventos) guardar(archivoEventos, r.evento);
        emitir('evento', r.evento);
        for (const a of r.alertas) alertar(a);
        return json(res, 201, r);
      }

      if (req.method === 'GET' && ruta === '/flujo') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        res.write(`event: inicio\ndata: ${JSON.stringify({ eventos: sistema.eventos.slice(-300), alertas: sistema.alertas.slice(-20), resumen: sistema.resumen(), equipo: sistema.equipo })}\n\n`);
        clientes.add(res);
        req.on('close', () => clientes.delete(res));
        return;
      }

      if (req.method === 'GET' && ruta === '/conexiones') {
        return json(res, 200, { anthropic: anth() ? anth().info() : null });
      }

      if (req.method === 'GET' && ruta === '/proyectos') {
        // Lista para «Conectar»: los que agregaste + los que ya llamaron, con su estado.
        const vistos = sistema.resumen().proyectos;
        const nombres = new Set([...proyectos.map((p) => p.nombre), ...Object.keys(vistos).filter((n) => n !== 'Sin proyecto' && n !== 'Pruebas')]);
        const lista = [...nombres].map((n) => {
          const reg = proyectos.find((p) => p.nombre === n), v = vistos[n];
          // ¿La línea sigue puesta en algún .env de este proyecto? Se mira el archivo, no se adivina.
          const lineaPuesta = (reg?.envs ?? []).some((e) => { try { return estaConectado(e); } catch { return false; } });
          return { nombre: n, ia: reg?.ia ?? null, ias: reg?.ias ?? null, agregado: reg?.creado ?? null, registrado: !!reg, metodo: reg?.metodo ?? (reg?.envs?.length ? 'env' : null), comandos: reg?.metodo === 'node' && reg.envs?.[0] ? (() => { try { return comandosDe(reg.envs[0]); } catch { return []; } })() : [],
                   estado: v ? 'conectado' : lineaPuesta ? 'esperando' : 'sin-linea', modelos: v ? Object.keys(v.modelos) : [],
                   llamadas: v?.llamadas ?? 0, usd: v?.usd ?? 0, ultima: v?.ultima ?? null };
        }).sort((a, b) => (b.ultima ?? b.agregado ?? 0) - (a.ultima ?? a.agregado ?? 0));
        return json(res, 200, { proyectos: lista });
      }

      if (req.method === 'POST' && (ruta === '/proyectos' || ruta === '/proyectos/quitar')) {
        if (!esLocal(req)) return json(res, 403, { ok: false, errores: ['Solo desde esta computadora.'] });
        if (!autorizado(req, token)) return json(res, 401, { ok: false, errores: ['Token requerido.'] });
        let d; try { d = JSON.parse((await leerCuerpo(req)) ?? ''); } catch { return json(res, 400, { ok: false, errores: ['El cuerpo no es JSON válido.'] }); }
        const nombre = typeof d?.nombre === 'string' ? d.nombre.trim() : '';
        if (!/^[\p{L}\p{N} _.\-]{1,60}$/u.test(nombre)) return json(res, 400, { ok: false, errores: ['Usa un nombre de 1 a 60 letras, números, espacios, guiones o puntos.'] });
        if (ruta === '/proyectos/quitar') {
          // Quitar deja limpio: borra las líneas que el mapa puso en los .env de ese proyecto.
          const reg = proyectos.find((p) => p.nombre === nombre);
          const limpiados = [], fallidos = [];
          for (const env of reg?.envs ?? []) {
            try { if (desconectarEnv(env).cambiado) limpiados.push(env); } catch { fallidos.push(env); }
          }
          proyectos = proyectos.filter((p) => p.nombre !== nombre);
          guardarProyectos();
          emitir('proyectos', {});
          return json(res, 200, { ok: true, limpiados, fallidos, aMano: !(reg?.envs ?? []).length });
        } else {
          const ia = Object.keys(DESTINOS).includes(d.ia) ? d.ia : null;
          const ya = proyectos.find((p) => p.nombre === nombre);
          if (ya) ya.ia = ia ?? ya.ia; else proyectos.push({ nombre, ia, creado: Date.now() });
        }
        guardarProyectos();
        emitir('proyectos', {});
        return json(res, 200, { ok: true });
      }

      if (req.method === 'POST' && ruta === '/proyectos/elegir-carpeta') {
        if (!esLocal(req)) return json(res, 403, { ok: false, errores: ['Solo desde esta computadora.'] });
        const carpeta = await elegirCarpeta();
        return json(res, 200, carpeta ? { ok: true, carpeta } : { ok: false, errores: ['No se eligió ninguna carpeta, o este sistema no permite abrir el selector. Escribe la ruta a mano.'] });
      }

      if (req.method === 'GET' && ruta === '/proyectos/carpetas') {
        if (!esLocal(req)) return json(res, 403, { ok: false, errores: ['Solo desde esta computadora.'] });
        const casa = os.homedir();
        const candidatas = ['Desktop', 'Escritorio', path.join('OneDrive', 'Desktop'), path.join('OneDrive', 'Escritorio'), 'Documents', 'Documentos', 'Projects', 'proyectos', 'dev', 'code']
          .map((c) => path.join(casa, c)).filter((c) => { try { return fs.statSync(c).isDirectory(); } catch { return false; } });
        return json(res, 200, { carpetas: candidatas });
      }

      if (req.method === 'POST' && ['/proyectos/buscar', '/proyectos/conectar', '/proyectos/desconectar'].includes(ruta)) {
        if (!esLocal(req)) return json(res, 403, { ok: false, errores: ['Solo desde esta computadora.'] });
        if (!autorizado(req, token)) return json(res, 401, { ok: false, errores: ['Token requerido.'] });
        let d; try { d = JSON.parse((await leerCuerpo(req)) ?? ''); } catch { return json(res, 400, { ok: false, errores: ['El cuerpo no es JSON válido.'] }); }
        const base = `http://${req.headers.host}`;
        if (ruta === '/proyectos/buscar') {
          if (typeof d?.carpeta !== 'string' || !d.carpeta.trim()) return json(res, 400, { ok: false, errores: ['Escribe una carpeta.'] });
          let lista;
          try { lista = escanear(d.carpeta.trim(), base); } catch (e) { return json(res, 400, { ok: false, errores: [e.message] }); }
          for (const x of lista) envsBuscados.set(x.env, { proyecto: x.proyecto, ias: x.ias, metodo: x.metodo });
          return json(res, 200, { ok: true, encontrados: lista.map(({ proyecto, env, relativo, ias, lineas, avisos, conectado, modelos, modelosEnv, metodo, como }) =>
            ({ proyecto, env, relativo, ias, avisos, conectado, modelos, modelosEnv, metodo, como, variables: lineas.map((l) => l.variable) })) });
        }
        const pedidos = Array.isArray(d?.envs) ? d.envs : [];
        const salida = [];
        for (const env of pedidos) {
          if (!envsBuscados.has(env)) { salida.push({ env, ok: false, error: 'Primero busca la carpeta: solo se cambian archivos encontrados por el mapa.' }); continue; }
          const { proyecto, ias: iasVistas } = envsBuscados.get(env);
          try {
            if (ruta === '/proyectos/conectar') {
              const r = conectarEnv(env, proyecto, base);
              if (r.cambiado) {
                const ias = r.metodo === 'env' ? r.lineas.map((v) => (v === 'ANTHROPIC_BASE_URL' ? 'Claude' : v === 'GEMINI_BASE_URL' ? 'Gemini' : 'OpenAI')) : iasVistas;
                const ya = proyectos.find((p) => p.nombre === proyecto);
                if (ya) { ya.ias = [...new Set([...(ya.ias ?? []), ...ias])]; ya.envs = [...new Set([...(ya.envs ?? []), env])]; }
                else proyectos.push({ nombre: proyecto, ia: ias.includes('Claude') ? 'anthropic' : ias.includes('Gemini') ? 'gemini' : 'openai', ias, envs: [env], metodo: r.metodo, creado: Date.now() });
                if (ya) ya.metodo = r.metodo;
                (ya ?? proyectos.at(-1)).puerto = Number(new URL(base).port) || 80;
              }
              salida.push({ env, ok: true, cambiado: r.cambiado, metodo: r.metodo, variables: r.lineas });
            } else {
              salida.push({ env, ok: true, ...desconectarEnv(env) });
              for (const p of proyectos) if (p.envs) p.envs = p.envs.filter((e) => e !== env);
            }
          } catch (e) { salida.push({ env, ok: false, error: `No pude escribir el archivo: ${e.message}` }); }
        }
        guardarProyectos();
        emitir('proyectos', {});
        return json(res, 200, { ok: true, resultados: salida });
      }

      if (req.method === 'GET' && ruta === '/plan-tarea') {
        const agente = url.searchParams.get('agente');
        if (!sistema.ids.includes(agente)) return json(res, 400, { ok: false, errores: [`Agente "${agente}" no existe.`] });
        return json(res, 200, { plan: await planTarea(agente) });
      }

      if (req.method === 'GET' && ruta === '/proveedores') {
        const listos = proveedoresListos(env);
        return json(res, 200, { proveedores: listos, alguno: Object.values(listos).some((p) => p.listo), reglas: sistema.reglas });
      }

      if (req.method === 'POST' && ruta === '/tarea') {
        if (!autorizado(req, token)) return json(res, 401, { ok: false, errores: ['Token requerido.'] });
        const cuerpo = await leerCuerpo(req, MAX_CUERPO_TAREA);
        if (cuerpo === null) return json(res, 413, { ok: false, errores: ['La tarea es demasiado larga.'] });
        let d;
        try { d = JSON.parse(cuerpo); } catch { return json(res, 400, { ok: false, errores: ['El cuerpo no es JSON válido.'] }); }
        const agente = d?.agente, texto = typeof d?.texto === 'string' ? d.texto.trim() : '';
        if (!sistema.ids.includes(agente)) return json(res, 400, { ok: false, errores: [`Agente "${agente}" no existe.`] });
        if (!texto || texto.length > 4000) return json(res, 400, { ok: false, errores: ['Escribe una tarea de 1 a 4000 caracteres.'] });
        // El trabajo de otro animal (opcional): va después de la tarea y no aparece en el resumen del evento.
        const contexto = typeof d?.contexto === 'string' ? d.contexto.trim() : '';
        // Todas las tareas llevan un flujo: si vienen de «Mandar a otro animal» siguen el del trabajo anterior, y se suman.
        const flujo = typeof d?.flujo === 'string' && /^[\p{L}\p{N} _.:\-]{1,60}$/u.test(d.flujo) ? d.flujo : `fl-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
        if (contexto.length > MAX_CONTEXTO) return json(res, 400, { ok: false, errores: [`El trabajo que quieres pasar es muy largo (máximo ${MAX_CONTEXTO / 1000} mil caracteres).`] });
        if (ocupados.has(agente)) return json(res, 409, { ok: false, errores: ['Ese animal ya está trabajando. Espera a que termine.'] });

        const plan = await planTarea(agente);
        if (!plan) return json(res, 400, { ok: false, errores: ['No hay ninguna IA conectada para este animal. Pulsa «Conectar» y agrega una llave.'] });
        const { proveedor, sustituto, modelo: modeloTarea } = plan;
        const per = sistema.permiso(agente, proveedor);
        if (!per.permitido) return json(res, 429, { ok: false, errores: [per.motivo] });

        ocupados.add(agente);
        const resumenTarea = texto.length > 120 ? texto.slice(0, 117) + '...' : texto;
        emitir('trabajando', { agente, tarea: resumenTarea });
        const t0 = Date.now();
        try {
          // «Pedir archivos»: se le pide a la IA cada archivo en su bloque con nombre; el ZIP lo arma el navegador.
          const conArchivos = d?.archivos === true;
          const base = contexto ? `${texto}\n\n--- TRABAJO ANTERIOR (de otro asistente) ---\n${contexto}\n--- FIN DEL TRABAJO ANTERIOR ---` : texto;
          const pedido = conArchivos ? `${base}\n\n${INSTRUCCION_ARCHIVOS}` : base;
          const maxSalida = conArchivos ? (Number(env.MAX_TOKENS_ARCHIVOS) || 16000) : (Number(env.MAX_TOKENS_SALIDA) || 1500);
          // Una web completa puede tardar minutos: con archivos se espera más (5 min por defecto; una tarea normal, 1 min).
          const timeoutMs = 1000 * (conArchivos ? (Number(env.TIMEOUT_ARCHIVOS_S) || 300) : (Number(env.TIMEOUT_TAREA_S) || 60));
          const r = await llamar(proveedor, pedido, { env, modelo: modeloTarea, maxSalida, timeoutMs });
          const reg = sistema.registrar({ agente, proveedor, modelo: r.modelo, proyecto: 'Tareas del mapa', tarea: resumenTarea, flujo, tokens_in: r.tokens_in,
            tokens_out: r.tokens_out, latencia_ms: Date.now() - t0, fuente: 'api', ...(r.coste_usd !== undefined ? { coste_usd: r.coste_usd } : {}) });
          if (!reg.ok) throw new Error(reg.errores.join(' '));
          if (archivoEventos) guardar(archivoEventos, reg.evento);
          if (proveedor === 'anthropic') anth()?.anotarTareaDelMapa(reg.evento);
          emitir('evento', reg.evento);
          for (const a of reg.alertas) alertar(a);
          novedades.tarea({ agente, evento: reg.evento, respuesta: r.texto });
          const delFlujo = sistema.eventos.filter((e) => e.flujo === flujo && !e.prueba);
          return json(res, 200, { ok: true, respuesta: r.texto, evento: reg.evento, alertas: reg.alertas, sustituto, cortada: r.cortada === true,
            flujo, flujo_total: { llamadas: delFlujo.length, usd: redondear(delFlujo.reduce((s, e) => s + e.coste.usd, 0)) } });
        } catch (e) {
          // El fallo también queda registrado: el animal se pone en rojo y cuenta en "errores".
          const modelo = proveedor === 'ollama' ? `ollama/${modeloTarea}` : modeloTarea;
          const reg = sistema.registrar({ agente, proveedor, modelo, proyecto: 'Tareas del mapa', tarea: resumenTarea, flujo, tokens_in: 0, tokens_out: 0,
            latencia_ms: Math.min(Date.now() - t0, 600_000), error: true, fuente: 'api' });
          if (reg.ok) { if (archivoEventos) guardar(archivoEventos, reg.evento); emitir('evento', reg.evento); }
          return json(res, 502, { ok: false, errores: [e.message] });
        } finally {
          ocupados.delete(agente);
        }
      }

      if (req.method === 'POST' && ruta === '/borrar') {
        if (!autorizado(req, token)) return json(res, 401, { ok: false, errores: ['Token requerido.'] });
        const cuerpo = await leerCuerpo(req);
        let crudo = {};
        try { if (cuerpo) crudo = JSON.parse(cuerpo); } catch { return json(res, 400, { ok: false, errores: ['El cuerpo no es JSON válido.'] }); }
        const soloPrueba = crudo.solo_prueba === true;
        const borrados = sistema.borrar({ soloPrueba });
        if (archivoEventos) reescribir(archivoEventos, sistema.eventos);
        sistema.podarEquipo(); // se van los animales que entraron solos y ya no tienen datos
        emitir('inicio', { eventos: sistema.eventos.slice(-300), alertas: [], resumen: sistema.resumen(), equipo: sistema.equipo });
        return json(res, 200, { ok: true, borrados, quedan: sistema.eventos.length });
      }

      if (ruta === '/sonda/global' && (req.method === 'GET' || req.method === 'POST')) {
        if (!esLocal(req)) return json(res, 403, { ok: false, errores: ['Solo desde esta computadora.'] });
        if (req.method === 'POST') {
          if (!autorizado(req, token)) return json(res, 401, { ok: false, errores: ['Token requerido.'] });
          let d; try { d = JSON.parse((await leerCuerpo(req)) ?? ''); } catch { return json(res, 400, { ok: false, errores: ['El cuerpo no es JSON válido.'] }); }
          try { if (d?.activar === true) await modoGlobal.activar(); else if (d?.activar === false) await modoGlobal.desactivar(); else throw new Error('Manda {"activar": true} o {"activar": false}.'); }
          catch (e) { return json(res, 400, { ok: false, errores: [e.message], ...(await modoGlobal.estado()) }); }
        }
        return json(res, 200, { ok: true, ...(await modoGlobal.estado()) });
      }

      if (req.method === 'GET' && ruta === '/equipo') {
        if (env.ANTHROPIC_API_KEY) await listaClaude();
        return json(res, 200, { equipo: sistema.equipo, animales: sistema.agentes, sugeridos: modelosSugeridos() });
      }
      if (req.method === 'POST' && ruta === '/equipo') {
        if (!autorizado(req, token)) return json(res, 401, { ok: false, errores: ['Token requerido.'] });
        let d; try { d = JSON.parse((await leerCuerpo(req)) ?? ''); } catch { return json(res, 400, { ok: false, errores: ['El cuerpo no es JSON válido.'] }); }
        const r = d?.accion === 'agregar' ? sistema.agregarAlEquipo(d.agente, d.modelo)
          : d?.accion === 'modelo' ? sistema.cambiarModelo(d.agente, d.modelo)
          : d?.accion === 'quitar' ? sistema.quitarDelEquipo(d.agente)
          : { ok: false, errores: ['Acción desconocida: usa agregar, modelo o quitar.'] };
        return json(res, r.ok ? 200 : 400, { ...r, equipo: sistema.equipo });
      }

      if (req.method === 'POST' && ruta === '/limites/accion') {
        if (!autorizado(req, token)) return json(res, 401, { ok: false, errores: ['Token requerido.'] });
        let d; try { d = JSON.parse((await leerCuerpo(req)) ?? ''); } catch { return json(res, 400, { ok: false, errores: ['El cuerpo no es JSON válido.'] }); }
        const r = d?.accion === 'subir' ? sistema.subirLimite(d.id, d.tope)
          : d?.accion === 'posponer' ? sistema.posponerLimite(d.id, d.minutos ?? 60)
          : d?.accion === 'ignorar' ? sistema.ignorarLimite(d.id)
          : { ok: false, errores: ['Acción desconocida: usa subir, posponer o ignorar.'] };
        return json(res, r.ok ? 200 : 400, r);
      }

      if (req.method === 'GET' && ruta === '/flujos') return json(res, 200, { flujos: sistema.flujos().slice(0, 50) });

      if (req.method === 'GET' && ruta === '/gastos') {
        return json(res, 200, { meses: sistema.porMes(), nombres: sistema.nombres });
      }

      if (ruta === '/comparar') {
        if (req.method === 'GET') return json(res, 200, { lista: comparaciones, resumen: resumirComparaciones(comparaciones), periodos: NOMBRE_PERIODO_FACTURA });
        if (req.method === 'POST') {
          if (!esLocal(req)) return json(res, 403, { ok: false, errores: ['Solo desde esta computadora.'] });
          if (!autorizado(req, token)) return json(res, 401, { ok: false, errores: ['Token requerido.'] });
          let d; try { d = JSON.parse((await leerCuerpo(req)) ?? '{}'); } catch { return json(res, 400, { ok: false, errores: ['El cuerpo no es JSON válido.'] }); }
          if (d.accion === 'quitar') {
            const antes = comparaciones.length;
            comparaciones = comparaciones.filter((c) => c.id !== d.id);
            if (comparaciones.length !== antes) guardarComparaciones();
            return json(res, 200, { ok: true, lista: comparaciones, resumen: resumirComparaciones(comparaciones) });
          }
          const v = validarComparacion(d, PROVEEDORES_COMPARABLES);
          if (!v.ok) return json(res, 400, v);
          const ahora = Date.now();
          const m = calcularDelMapa(sistema.eventos, v, ahora);
          const dif = comparar(m, v.factura);
          const c = { id: ahora.toString(36) + Math.random().toString(36).slice(2, 5), creada: ahora, proveedor: v.proveedor, periodo: v.periodo, desde: m.desde, hasta: m.hasta,
            factura: v.factura, mapa: m.total, medido: m.medido, aproximado: m.aproximado, llamadas: m.llamadas, errores: m.errores, sin_tarifa: m.sin_tarifa,
            dif_usd: dif.dif_usd, dif_pct: dif.dif_pct, ...(v.nota ? { nota: v.nota } : {}) };
          comparaciones = agregarComparacion(comparaciones, c);
          guardarComparaciones();
          return json(res, 201, { ok: true, comparacion: c, lista: comparaciones, resumen: resumirComparaciones(comparaciones) });
        }
      }

      if (req.method === 'GET' && ruta === '/tarifas') {
        return json(res, 200, { actualizado: sistema.tarifas.actualizado ?? null, url: env.TARIFAS_URL || URL_TARIFAS_DEFECTO,
          vigentes: tarifasVigentes(sistema.tarifas), ...sistema.modelosSinPrecio() });
      }

      if (req.method === 'POST' && (ruta === '/tarifas/buscar' || ruta === '/tarifas/aplicar')) {
        if (!esLocal(req)) return json(res, 403, { ok: false, errores: ['Solo desde esta computadora.'] });
        if (!autorizado(req, token)) return json(res, 401, { ok: false, errores: ['Token requerido.'] });
        let d; try { d = JSON.parse((await leerCuerpo(req)) ?? '{}'); } catch { return json(res, 400, { ok: false, errores: ['El cuerpo no es JSON válido.'] }); }
        for (const [k, p] of pendientes) if (Date.now() - p.en > 15 * 60_000) pendientes.delete(k);
        if (ruta === '/tarifas/buscar') {
          const url = env.TARIFAS_URL || URL_TARIFAS_DEFECTO;
          const r = await descargarTarifas(url, fetchExterno);
          if (!r.ok) return json(res, 400, r);
          // Los modelos que usas: los de tus llamadas y los de tu equipo.
          const usados = new Map();
          for (const e of sistema.eventos) if (!e.prueba) usados.set(e.modelo, e.proveedor);
          for (const e of sistema.equipo) if (!usados.has(e.modelo)) usados.set(e.modelo, proveedorDeModelo(e.modelo) ?? undefined);
          const comp = compararTarifas(sistema.tarifas, r.modelos, { usados: [...usados].map(([modelo, proveedor]) => ({ modelo, proveedor })) });
          const id = Math.random().toString(36).slice(2, 10);
          pendientes.set(id, { modelos: r.modelos, url, en: Date.now() });
          return json(res, 200, { ok: true, id, url, ...comp });
        }
        const p = pendientes.get(d?.id);
        if (!p) return json(res, 400, { ok: false, errores: ['Esa búsqueda ya venció. Busca precios otra vez.'] });
        pendientes.delete(d.id);
        const { tarifas, agregados, cambiados } = aplicarTarifas(sistema.tarifas, p.modelos, { fuente: p.url });
        const completadas = sistema.ponerTarifas(tarifas);
        if (archivoTarifas) {
          // Se guarda solo lo que agregaste encima de config/tarifas.json, así una versión nueva del mapa trae sus precios.
          const base = tarifasBase?.modelos?.length ?? 0;
          try { fs.writeFileSync(archivoTarifas, JSON.stringify({ actualizado: tarifas.actualizado, fuente: p.url, modelos: tarifas.modelos.slice(base) }, null, 2)); }
          catch (e) { console.error('No pude guardar las tarifas:', e.message); }
        }
        if (completadas && archivoEventos) reescribir(archivoEventos, sistema.eventos);
        emitir('inicio', { eventos: sistema.eventos.slice(-300), alertas: sistema.alertas.slice(-20), resumen: sistema.resumen(), equipo: sistema.equipo });
        return json(res, 200, { ok: true, agregados, cambiados, completadas });
      }

      if (req.method === 'GET' && ruta === '/avisos') {
        return json(res, 200, { canales: canalesAvisos(env), ntfy_url: env.AVISOS_NTFY_URL || 'https://ntfy.sh', ntfy_tema: env.AVISOS_NTFY_TEMA || '', tema_sugerido: temaAleatorio(), opciones: opcionesNovedades(env) });
      }
      if (req.method === 'POST' && ruta === '/avisos/probar') {
        if (!esLocal(req)) return json(res, 403, { ok: false, errores: ['Solo desde esta computadora.'] });
        if (!autorizado(req, token)) return json(res, 401, { ok: false, errores: ['Token requerido.'] });
        const r = await aviso.probar();
        return json(res, r.ok ? 200 : 400, r.ok ? r : { ok: false, errores: r.errores, enviados: r.enviados });
      }

      if (req.method === 'POST' && ruta === '/avisos/telegram-chat') {
        if (!esLocal(req)) return json(res, 403, { ok: false, errores: ['Solo desde esta computadora.'] });
        if (!autorizado(req, token)) return json(res, 401, { ok: false, errores: ['Token requerido.'] });
        let d = {}; try { d = JSON.parse((await leerCuerpo(req)) || '{}'); } catch { d = {}; }
        const tk = (typeof d?.token === 'string' && d.token.trim()) || env.TELEGRAM_BOT_TOKEN || '';
        const r = await detectarChatTelegram(tk, fetchExterno);
        return json(res, r.ok ? 200 : 400, r);
      }

      if (req.method === 'GET' && ruta === '/resumen') return json(res, 200, sistema.resumen());

      if (req.method === 'GET' && ruta === '/permiso') {
        const agente = url.searchParams.get('agente') || undefined;
        const proveedor = url.searchParams.get('proveedor') || undefined;
        if (agente && !sistema.ids.includes(agente)) return json(res, 400, { ok: false, errores: [`Agente "${agente}" no existe.`] });
        return json(res, 200, sistema.permiso(agente, proveedor));
      }

      if (ruta === '/limites') {
        if (req.method === 'GET') return json(res, 200, { limites: sistema.limites });
        if (req.method === 'PUT') {
          if (!autorizado(req, token)) return json(res, 401, { ok: false, errores: ['Token requerido.'] });
          const cuerpo = await leerCuerpo(req);
          let crudo;
          try { crudo = JSON.parse(cuerpo ?? ''); } catch { return json(res, 400, { ok: false, errores: ['El cuerpo no es JSON válido.'] }); }
          const r = sistema.ponerLimites(crudo?.limites, { avisar: true });
          if (!r.ok) return json(res, 400, r);
          return json(res, 200, { ok: true, limites: sistema.limites });
        }
      }

      if (req.method === 'GET' && ruta === '/exportar') {
        const formato = url.searchParams.get('formato') ?? 'csv';
        const fecha = new Date().toISOString().slice(0, 10);
        if (formato === 'json') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="eventos-${fecha}.json"` });
          return res.end(JSON.stringify(sistema.eventos, null, 2));
        }
        if (formato !== 'csv') return json(res, 400, { ok: false, errores: ['formato debe ser csv o json.'] });
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="eventos-${fecha}.csv"` });
        return res.end('﻿' + aCSV(sistema.eventos)); // BOM para que Excel lea bien las tildes
      }

      if (req.method === 'GET' && ruta === '/salud') {
        return json(res, 200, { ok: true, version: VERSION, eventos: sistema.eventos.length, clientes: clientes.size,
          segundos_activo: Math.round((Date.now() - inicio) / 1000), token_requerido: !!token });
      }

      if (req.method === 'GET' || req.method === 'HEAD') return servirEstatico(publico, ruta, res);
      return json(res, 405, { ok: false, errores: ['Método no permitido.'] });
    } catch (e) {
      console.error(e);
      return json(res, 500, { ok: false, errores: ['Error interno del servidor.'] });
    }
  });

  servidor.on('close', () => { clearInterval(latido); for (const c of clientes) c.end(); });
  servidor.leerAnthropic = leerAnthropic;
  return servidor;
}

/* ---------- utilidades ---------- */

const RUTA_INTERMEDIARIO = new RegExp(`^/(${Object.keys(DESTINOS).join('|')})(/|$)`);
const PROVEEDORES_COMPARABLES = ['anthropic', 'openai', 'google', 'deepseek', 'xai', 'mistral', 'groq', 'openrouter', 'ollama', 'otro'];
const RUTAS_DEL_MAPA = new Set(['/comparar', '/limites/accion', '/tarifas/buscar', '/tarifas/aplicar', '/avisos/probar', '/sonda/global', '/equipo', '/config', '/config/probar', '/tarea', '/borrar', '/limites', '/proyectos', '/proyectos/quitar', '/proyectos/buscar', '/proyectos/conectar', '/proyectos/desconectar', '/proyectos/elegir-carpeta']);

// Funciones que tocan carpetas de la computadora donde corre el mapa: en un VPS no tienen sentido.
const INSTRUCCION_ARCHIVOS = 'Entrega el resultado como archivos. Escribe cada archivo completo en su propio bloque de código, y justo antes de cada bloque pon una línea con solo su ruta entre acentos graves, por ejemplo: `index.html` o `css/estilo.css`. Usa rutas relativas simples, sin ".." ni rutas absolutas. Después de los archivos, explica en 2 o 3 líneas cómo usarlos.';
const SOLO_COMPUTADORA = new Set(['/proyectos/buscar', '/proyectos/conectar', '/proyectos/desconectar', '/proyectos/elegir-carpeta', '/proyectos/carpetas', '/sonda/global']);
const HOSTS_LOCALES = ['127.0.0.1', 'localhost', '[::1]', 'host.docker.internal'];
export function hostPermitido(cabecera, extra = []) {
  if (!cabecera) return true; // programas viejos sin Host: no son un navegador
  const h = cabecera.toLowerCase().replace(/:\d+$/, '');
  return HOSTS_LOCALES.includes(h) || extra.includes(h);
}

// En modo VPS lo decide la sesión o el token (req.pdaConfiable); en tu computadora, la dirección de origen.
function esLocal(req) {
  if (req.pdaConfiable !== undefined) return req.pdaConfiable;
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
}

/** Devuelve un motivo de rechazo, o null si el pedido viene de esta misma página o de un programa. */
function rechazoDeOrigen(req, vps = false) {
  // JSON obligatorio: un formulario de otra web no puede mandarlo sin permiso del servidor (CORS).
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return 'Manda el cuerpo como JSON (Content-Type: application/json).';
  const origen = req.headers.origin;
  if (origen && origen !== `http://${req.headers.host}` && !(vps && origen === `https://${req.headers.host}`)) return 'Pedido rechazado: viene de otra página web.';
  if (vps) return null; // el Host ya se revisó contra DOMINIO al entrar
  // Contra DNS rebinding: el navegador tiene que estar hablando con localhost o 127.0.0.1.
  const host = (req.headers.host ?? '').replace(/:\d+$/, '');
  if (origen && !['127.0.0.1', 'localhost', '[::1]'].includes(host) && esLocal(req)) return 'Pedido rechazado: dirección no reconocida.';
  return null;
}

function pagina(res, estado, html) {
  res.writeHead(estado, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'" });
  res.end(html);
}

// Cabeceras que se ponen a todo: el navegador no adivina tipos, nadie mete el mapa en un marco ajeno y no se filtra la dirección.
const CABECERAS_SEGURAS = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' };

function json(res, estado, datos) {
  res.writeHead(estado, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CABECERAS_SEGURAS });
  res.end(JSON.stringify(datos));
}

function autorizado(req, token) {
  if (!token || req.pdaSesion || req.pdaProyecto) return true;
  const dado = Buffer.from((req.headers.authorization ?? '').replace(/^Bearer\s+/i, ''));
  const real = Buffer.from(token);
  return dado.length === real.length && timingSafeEqual(dado, real);
}

function leerCuerpo(req, max = MAX_CUERPO) {
  return new Promise((ok, mal) => {
    let tam = 0; const partes = []; let pasado = false;
    req.on('data', (p) => { tam += p.length; if (tam > max) pasado = true; else partes.push(p); });
    req.on('end', () => ok(pasado ? null : Buffer.concat(partes).toString('utf8')));
    req.on('error', mal);
  });
}

const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };

function servirEstatico(publico, ruta, res) {
  let rel;
  try { rel = decodeURIComponent(ruta === '/' ? '/index.html' : ruta); } catch { return json(res, 400, { ok: false, errores: ['Dirección mal escrita.'] }); }
  if (rel.includes('\0')) return json(res, 404, { ok: false, errores: ['No encontrado.'] });
  const archivo = path.resolve(publico, '.' + rel);
  // Impide salir de public/ con rutas como /../.env
  if (!archivo.startsWith(publico + path.sep)) return json(res, 403, { ok: false, errores: ['Prohibido.'] });
  fs.readFile(archivo, (err, datos) => {
    if (err) return json(res, 404, { ok: false, errores: ['No encontrado.'] });
    res.writeHead(200, { 'Content-Type': TIPOS[path.extname(archivo)] ?? 'application/octet-stream', ...CABECERAS_SEGURAS });
    res.end(datos);
  });
}

// Solo guarda los campos del evento original; al reiniciar se vuelven a validar.
const CAMPOS_GUARDADOS = ['ts', 'modelo', 'proveedor', 'agente', 'tarea', 'tokens_in', 'tokens_out', 'latencia_ms',
  'error', 'fuente', 'confianza', 'coste_usd', 'prueba', 'proyecto', 'cache_lectura', 'cache_escritura_5m', 'cache_escritura_1h'];
function fila(ev) {
  const f = Object.fromEntries(CAMPOS_GUARDADOS.filter((k) => ev[k] !== undefined && ev[k] !== null).map((k) => [k, ev[k]]));
  // El coste se guarda tal como se cobró ese día: si mañana cambian las tarifas, esto no cambia.
  if (ev.coste) f._coste = { usd: ev.coste.usd, origen: ev.coste.origen, clase: ev.coste.clase, tarifa_verificada: ev.coste.tarifa_verificada, ...(ev.coste.tarifa ? { tarifa: ev.coste.tarifa } : {}) };
  return f;
}
function reescribir(archivo, eventos) {
  fs.writeFileSync(archivo, eventos.map((e) => JSON.stringify(fila(e)) + '\n').join(''));
}
function guardar(archivo, ev) {
  const fila_ = fila(ev);
  fs.appendFile(archivo, JSON.stringify(fila_) + '\n', (e) => { if (e) console.error('No se pudo guardar el evento:', e.message); });
}

export function restaurar(sistema, archivo) {
  if (!fs.existsSync(archivo)) return 0;
  let n = 0, sinCoste = 0;
  for (const linea of fs.readFileSync(archivo, 'utf8').split('\n')) {
    if (!linea.trim()) continue;
    try {
      const crudo = JSON.parse(linea);
      const coste = crudo._coste ?? null; delete crudo._coste;
      if (!coste) sinCoste++;
      if (sistema.registrar(crudo, { restaurando: true, coste }).ok) n++;
    } catch { /* línea dañada: se salta */ }
  }
  // Datos de una versión anterior: se guarda su coste una vez, para que desde ahora quede fijo.
  if (sinCoste || sistema.corregidos) { try { reescribir(archivo, sistema.eventos); } catch { /* sin permiso: se recalcula la próxima vez */ } }
  sistema.sincronizarAvisos();
  return n;
}

/** Tarifas de fábrica + las que aceptaste con «Actualizar tarifas» (datos/tarifas.json). */
export function cargarTarifas(base, archivo) {
  if (!archivo || !fs.existsSync(archivo)) return base;
  try {
    const extra = JSON.parse(fs.readFileSync(archivo, 'utf8'));
    const nuevas = Array.isArray(extra.modelos) ? extra.modelos : [];
    const fecha = [base.actualizado, extra.actualizado].filter(Boolean).sort().at(-1);
    return { ...base, actualizado: fecha, modelos: [...base.modelos, ...nuevas] };
  } catch { return base; }
}

function cargarEnv(archivo) {
  if (!fs.existsSync(archivo)) return;
  for (const linea of fs.readFileSync(archivo, 'utf8').split('\n')) {
    const m = linea.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

/**
 * Abre el selector de carpetas del sistema y devuelve la ruta elegida (o null).
 * Windows: diálogo de .NET por PowerShell, encima de todo. Mac: osascript. Linux: zenity si existe.
 */
function elegirCarpeta() {
  const titulo = 'Elige la carpeta de tu proyecto (o la que contiene tus proyectos)';
  let cmd, args;
  if (process.platform === 'win32') {
    cmd = 'powershell.exe';
    args = ['-NoProfile', '-STA', '-Command',
      "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; " +
      "$f=New-Object System.Windows.Forms.FolderBrowserDialog; $f.Description='" + titulo + "'; $f.ShowNewFolderButton=$false; " +
      "$o=New-Object System.Windows.Forms.Form -Property @{TopMost=$true}; if($f.ShowDialog($o) -eq 'OK'){ [Console]::Out.Write($f.SelectedPath) }"];
  } else if (process.platform === 'darwin') {
    cmd = 'osascript'; args = ['-e', `POSIX path of (choose folder with prompt "${titulo}")`];
  } else {
    cmd = 'zenity'; args = ['--file-selection', '--directory', `--title=${titulo}`];
  }
  return new Promise((ok) => {
    execFile(cmd, args, { timeout: 5 * 60_000, windowsHide: false }, (err, salida) => {
      const ruta = (salida ?? '').toString().trim().replace(/\/$/, '');
      ok(!err && ruta ? ruta : null);
    });
  });
}

/**
 * Cómo abrir el mapa con doble clic. Si hay Chrome o Edge, se abre en su propia ventana, como un
 * programa (sin pestañas ni barra de direcciones). Si no, en el navegador de siempre.
 * ABRIR_COMO_APP=0 en el .env lo desactiva.
 */
export function comandoAbrir(url, { plataforma = process.platform, env = process.env, existe = fs.existsSync } = {}) {
  const normal = plataforma === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : plataforma === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  if (env.ABRIR_COMO_APP === '0') return normal;
  const ventana = [`--app=${url}`, '--window-size=1440,900'];
  if (plataforma === 'win32') {
    const bases = [env.LOCALAPPDATA, env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.ProgramFiles, env['ProgramFiles(x86)']].filter(Boolean);
    const rutas = ['Google\\Chrome\\Application\\chrome.exe', 'Microsoft\\Edge\\Application\\msedge.exe'];
    for (const r of rutas) for (const b of bases) {
      const exe = path.win32.join(b, r);
      if (existe(exe)) return [exe, ventana];
    }
    return normal;
  }
  if (plataforma === 'darwin') {
    for (const app of ['Google Chrome', 'Microsoft Edge', 'Chromium']) {
      if (existe(`/Applications/${app}.app`)) return ['open', ['-na', app, '--args', ...ventana]];
    }
    return normal;
  }
  for (const exe of ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge']) {
    if (existe(exe)) return [exe, ventana];
  }
  return normal;
}

/** Abre el mapa (lo usan los lanzadores de doble clic). Si la ventana tipo app falla, prueba el navegador normal. */
function abrirNavegador(url) {
  const lanzar = ([cmd, args], siFalla) => {
    try {
      spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => siFalla?.()).unref();
    } catch { siFalla?.(); }
  };
  const elegido = comandoAbrir(url);
  const normal = comandoAbrir(url, { env: { ABRIR_COMO_APP: '0' } });
  lanzar(elegido, elegido[0] === normal[0] ? null : () => lanzar(normal));
}

/* ---------- arranque ---------- */

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  cargarEnv(ARCHIVO_ENV);
  const cfg = leerJSON('config/agentes.json');
  const guardarDatos = process.env.GUARDAR_EVENTOS !== '0';
  const tarifasBase = leerJSON('config/tarifas.json');
  const archivoTarifas = guardarDatos ? path.join(RAIZ, 'datos', 'tarifas.json') : null;
  const sistema = new Sistema({
    agentes: cfg.agentes, proveedores: cfg.proveedores, reglas: cfg.modelos ?? [],
    tarifas: cargarTarifas(tarifasBase, archivoTarifas), limites: leerJSON('config/limites.json').limites,
  });
  let archivoEventos = null;
  if (guardarDatos) {
    fs.mkdirSync(path.join(RAIZ, 'datos'), { recursive: true });
    archivoEventos = path.join(RAIZ, 'datos', 'eventos.jsonl');
    const n = restaurar(sistema, archivoEventos);
    if (n) console.log(`Recuperé ${n} eventos guardados.`);
  }
  const host = process.env.HOST || '127.0.0.1';
  const puerto = Number(process.env.PUERTO || 4321);
  const token = process.env.TOKEN_EVENTOS || '';
  const vps = process.env.MODO_VPS === '1';
  const dominio = (process.env.DOMINIO ?? '').trim().toLowerCase();
  if (vps) {
    const errores = validarAcceso({ clave: process.env.CLAVE_ACCESO, token });
    if (errores.length) {
      console.error('Modo VPS: falta configurar el acceso en el .env:');
      for (const e of errores) console.error('  - ' + e);
      console.error('El instalador (vps/instalar.sh) lo hace solo.');
      process.exit(1);
    }
  }
  if (!vps && host !== '127.0.0.1' && host !== 'localhost' && !token) {
    console.warn('⚠  Escuchas fuera de tu computadora sin TOKEN_EVENTOS. Cualquiera en tu red podría mandar eventos.');
  }
  // La conexión con Anthropic se crea, cambia o apaga según la llave de administrador del momento.
  let anthropic = null;
  const configurarAnthropic = () => {
    const clave = process.env.ANTHROPIC_ADMIN_KEY;
    if (!clave) { anthropic = null; return; }
    if (anthropic && anthropic.claveAdmin === clave) { anthropic.claveMapa = process.env.ANTHROPIC_API_KEY; anthropic.nombresEn = 0; return; }
    anthropic = new ConexionAnthropic({
      claveAdmin: clave,
      claveMapa: process.env.ANTHROPIC_API_KEY,
      excluir: (process.env.USO_ANTHROPIC_EXCLUIR ?? '').split(',').map((x) => x.trim()).filter(Boolean),
      registrar: (crudo) => sistema.registrar(crudo),
      archivoEstado: archivoEventos ? path.join(RAIZ, 'datos', 'anthropic-visto.json') : null,
      // Solo para pruebas locales o un proxy propio; normalmente no se toca.
      ...(process.env.ANTHROPIC_ADMIN_URL ? { base: process.env.ANTHROPIC_ADMIN_URL } : {}),
    });
  };
  configurarAnthropic();

  const srv = crearServidor({
    sistema, token, archivoEventos, anthropic: () => anthropic,
    archivoProyectos: archivoEventos ? path.join(RAIZ, 'datos', 'proyectos.json') : null,
    archivoEquipo: archivoEventos ? path.join(RAIZ, 'datos', 'equipo.json') : null,
    archivoComparaciones: archivoEventos ? path.join(RAIZ, 'datos', 'comparaciones.json') : null,
    archivoLimites: archivoEventos ? path.join(RAIZ, 'datos', 'limites.json') : null,
    archivoTarifas, tarifasBase, hostsExtra: host === '0.0.0.0' ? [] : [host.toLowerCase()],
    acceso: vps ? crearAcceso({ clave: process.env.CLAVE_ACCESO, token }) : null, dominio,
    archivoEnv: ARCHIVO_ENV, plantillaEnv: path.join(RAIZ, '.env.example'),
    alCambiarConfig: async () => { configurarAnthropic(); await srv.leerAnthropic(); },
  });
  const leer = () => srv.leerAnthropic().then(() => { if (anthropic?.estado.error) console.warn('Anthropic:', anthropic.estado.error); });
  const abrir = !vps && (process.env.ABRIR_NAVEGADOR === '1' || process.argv.includes('--abrir'));
  const direccion = `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${puerto}`;
  srv.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      console.error(`El puerto ${puerto} ya está ocupado. ¿Ya tienes Perú de Agentes abierto? Prueba en ${direccion}`);
      console.error('Si es otro programa, cambia PUERTO en tu .env.');
      if (abrir) abrirNavegador(direccion);
    } else console.error('No pude arrancar el servidor:', e.message);
    process.exitCode = 1;
  });
  // Un monitor no debería caerse por un error suelto: se anota y sigue. Al apagarlo (Ctrl+C, systemd, Docker) cierra limpio.
  process.on('uncaughtException', (e) => console.error('Error inesperado (sigo funcionando):', e));
  process.on('unhandledRejection', (e) => console.error('Promesa sin atender (sigo funcionando):', e));
  for (const senal of ['SIGINT', 'SIGTERM']) process.on(senal, () => { srv.close(() => process.exit(0)); srv.closeAllConnections?.(); setTimeout(() => process.exit(0), 2000).unref(); });
  // Si ya conectaste proyectos con la sonda, se actualiza con esta versión del mapa.
  try { if (fs.existsSync(path.join(carpetaSonda(), 'sonda.mjs'))) instalarSonda(); } catch { /* sin permiso: sigue la anterior */ }
  srv.listen(puerto, host, () => {
    console.log(`Perú de Agentes listo en ${direccion}`);
    if (vps) console.log(`Modo VPS: entra en ${dominio ? 'https://' + dominio : 'tu dominio'} con tu clave de acceso. Tus proyectos usan https://<dominio>/k/<TOKEN>/<ia>/<proyecto>`);
    if (abrir) abrirNavegador(direccion);
    if (!vps) console.log(`Para ver tus proyectos en vivo, apúntalos aquí:  ANTHROPIC_BASE_URL=${direccion}/anthropic/<proyecto>   OPENAI_BASE_URL=${direccion}/openai/<proyecto>/v1`);
    console.log('Para conectar tus IA, abre el mapa y pulsa «Conectar».');
    if (anthropic) console.log('Conectado a la API de uso de Anthropic: leo el consumo de tus proyectos cada minuto.');
    leer();
    setInterval(leer, 60_000).unref();
  });
}
