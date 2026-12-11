// Intermediario en vivo: tus proyectos le hablan al mapa como si fuera el proveedor.
//
//   ANTHROPIC_BASE_URL=http://127.0.0.1:4321/anthropic/finkiva
//   OPENAI_BASE_URL=http://127.0.0.1:4321/openai/finkiva/v1
//
// El mapa reenvía cada llamada tal cual (con la llave de tu proyecto, que no se guarda), devuelve la
// respuesta en cuanto llega —pedazo a pedazo si es streaming— y anota los tokens EXACTOS que trae
// la propia respuesta, la latencia y si hubo error. El nombre después del proveedor es el proyecto.

// Ruta en el mapa → servidor real. Solo se reenvía a estos destinos: el mapa no es un proxy abierto.
// La ruta del cliente sigue con /v1/... (o /v1beta/... en Gemini), que se agrega a este destino.
export const DESTINOS = {
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com',
  gemini: 'https://generativelanguage.googleapis.com',
  deepseek: 'https://api.deepseek.com',
  groq: 'https://api.groq.com/openai',
  mistral: 'https://api.mistral.ai',
  openrouter: 'https://openrouter.ai/api',
  xai: 'https://api.x.ai',
  ollama: 'http://localhost:11434',
};
/** Formato de cada ruta: casi todos hablan como OpenAI. */
export const formatoDe = (ruta) => (ruta === 'anthropic' || ruta === 'gemini' ? ruta : 'openai');
const RUTA = new RegExp(`^/(${Object.keys(DESTINOS).join('|')})(/.*)?$`);
const MAX_PEDIDO = 100 * 1024 * 1024; // imágenes y PDF pueden pesar
const VERSIONES = /^v\d+(alpha|beta)?\d*$/;
// Cabeceras que no se copian: las maneja cada conexión o las cambia el reenvío.
const NO_COPIAR_PEDIDO = new Set(['host', 'connection', 'content-length', 'accept-encoding', 'transfer-encoding', 'keep-alive', 'x-pda-proyecto', 'x-pda-flujo']);
const NO_COPIAR_RESPUESTA = new Set(['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'keep-alive']);

/** ¿Qué rutas son llamadas a un modelo (las demás se reenvían sin anotar)? */
export function esInferencia(ruta_, metodo, ruta) {
  const proveedor = formatoDe(ruta_);
  if (metodo !== 'POST') return false;
  if (proveedor === 'anthropic') return /\/v1\/messages$/.test(ruta);
  if (proveedor === 'openai') return /\/(chat\/completions|responses|completions|embeddings)$/.test(ruta);
  if (proveedor === 'gemini') return /:(generateContent|streamGenerateContent|embedContent)$/.test(ruta);
  return false;
}

/** "/anthropic/finkiva/v1/messages" → { proveedor, proyecto, resto } */
export function partirRuta(ruta) {
  const m = ruta.match(RUTA);
  if (!m) return null;
  const partes = (m[2] ?? '/').split('/').filter(Boolean);
  let proyecto = null;
  if (partes.length && !VERSIONES.test(partes[0])) {
    try { proyecto = decodeURIComponent(partes.shift()); } catch { return null; }
    if (!/^[\p{L}\p{N} _.\-]{1,60}$/u.test(proyecto)) return null;
  }
  let resto = '/' + partes.join('/');
  // El AI SDK de Vercel (@ai-sdk/anthropic) espera que la dirección ya traiga /v1 y pide ".../messages".
  // Toda la API de Anthropic vive bajo /v1, así que se completa aquí y funcionan los dos SDK.
  if (m[1] === 'anthropic' && resto !== '/' && !/^\/v1(\/|$)/.test(resto)) resto = '/v1' + resto;
  return { proveedor: m[1], proyecto, resto };
}

/** Lee tokens de una respuesta completa (no streaming). */
export function usoDeRespuesta(ruta, d) {
  const proveedor = formatoDe(ruta);
  if (!d || typeof d !== 'object') return null;
  if (proveedor === 'anthropic' && d.usage) return usoAnthropic(d.usage, d.model);
  if (proveedor === 'openai' && d.usage) return usoOpenAI(d.usage, d.model ?? d.response?.model);
  if (proveedor === 'gemini' && d.usageMetadata) return usoGemini(d.usageMetadata);
  return null;
}

function usoAnthropic(u, modelo) {
  const c5 = u.cache_creation?.ephemeral_5m_input_tokens ?? (u.cache_creation ? 0 : u.cache_creation_input_tokens ?? 0);
  const c1 = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  const cr = u.cache_read_input_tokens ?? 0;
  return { modelo, tokens_in: (u.input_tokens ?? 0) + cr + c5 + c1, tokens_out: u.output_tokens ?? 0,
           cache_lectura: cr, cache_escritura_5m: c5, cache_escritura_1h: c1 };
}
function usoOpenAI(u, modelo) {
  // La parte de la entrada que salió de la caché se anota aparte: cada modelo tiene su propio descuento
  // (está en config/tarifas.json). Si el modelo no tiene precio de caché, se cobra como entrada normal.
  const tin = u.prompt_tokens ?? u.input_tokens ?? 0;
  const cr = Math.min(tin, u.prompt_tokens_details?.cached_tokens ?? u.input_tokens_details?.cached_tokens ?? 0);
  // OpenRouter devuelve el coste exacto en usage.cost: si viene, manda sobre la tarifa.
  return { modelo, tokens_in: tin, tokens_out: u.completion_tokens ?? u.output_tokens ?? 0, ...(cr ? { cache_lectura: cr } : {}),
           ...(typeof u.cost === 'number' ? { coste_usd: u.cost } : {}) };
}
function usoGemini(u) {
  // Los tokens de "pensamiento" se cobran como salida. Los de la caché de contexto van aparte.
  const tin = u.promptTokenCount ?? 0;
  const cr = Math.min(tin, u.cachedContentTokenCount ?? 0);
  return { tokens_in: tin, tokens_out: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0), ...(cr ? { cache_lectura: cr } : {}) };
}

/** Lector de streaming: recibe pedazos de texto SSE y va guardando el último uso visto. */
export class LectorDeUso {
  constructor(ruta) { this.proveedor = formatoDe(ruta); this.resto = ''; this.uso = null; this.modelo = null; this.u = {}; }
  agregar(texto) {
    this.resto += texto;
    const lineas = this.resto.split('\n');
    this.resto = lineas.pop();
    for (const l of lineas) this.linea(l.trim());
  }
  terminar() { if (this.resto) this.linea(this.resto.trim()); this.resto = ''; return this.uso; }
  linea(l) {
    if (!l.startsWith('data:')) return;
    const txt = l.slice(5).trim();
    if (!txt || txt === '[DONE]') return;
    let d; try { d = JSON.parse(txt); } catch { return; }
    if (this.proveedor === 'anthropic') {
      // message_start trae la entrada; message_delta, la salida acumulada.
      if (d.type === 'message_start' && d.message) { this.modelo = d.message.model; Object.assign(this.u, d.message.usage ?? {}); }
      if (d.type === 'message_delta' && d.usage) Object.assign(this.u, Object.fromEntries(Object.entries(d.usage).filter(([, v]) => v !== null)));
      if (Object.keys(this.u).length) this.uso = usoAnthropic(this.u, this.modelo);
    } else if (this.proveedor === 'openai') {
      if (d.model) this.modelo = d.model;
      if (d.usage) this.uso = usoOpenAI(d.usage, this.modelo);
      if (d.type === 'response.completed' && d.response?.usage) this.uso = usoOpenAI(d.response.usage, d.response.model);
    } else if (this.proveedor === 'gemini') {
      if (d.usageMetadata) this.uso = usoGemini(d.usageMetadata); // es acumulado: vale el último
    }
  }
}

/**
 * Crea el manejador. `anotar(eventoCrudo, { proveedor, clave })` registra la llamada en el mapa.
 * Devuelve una función (req, res, url) → Promise<boolean> (false si la ruta no es del intermediario).
 */
export function crearIntermediario({ anotar, alEmpezar = () => {}, fetchFn = fetch, destinos = {}, reloj = Date.now, incluirUsoOpenAI = true }) {
  const dest = { ...DESTINOS, ...Object.fromEntries(Object.entries(destinos).filter(([, v]) => v)) };

  return async function manejar(req, res, url) {
    const p = partirRuta(url.pathname);
    if (!p) return false;
    const t0 = reloj();
    const anotarla = esInferencia(p.proveedor, req.method, p.resto);
    const proyecto = p.proyecto ?? (typeof req.headers['x-pda-proyecto'] === 'string' ? req.headers['x-pda-proyecto'].slice(0, 60) : null);
    // Opcional: una marca para juntar varias llamadas en un mismo trabajo (se ve en Gastos → Por trabajo completo).
    const flujoH = typeof req.headers['x-pda-flujo'] === 'string' && /^[\p{L}\p{N} _.:\-]{1,60}$/u.test(req.headers['x-pda-flujo']) ? req.headers['x-pda-flujo'] : undefined;

    // Pedido
    let cuerpo = null;
    if (!['GET', 'HEAD'].includes(req.method)) {
      cuerpo = await leerTodo(req, MAX_PEDIDO);
      if (cuerpo === null) { responderError(res, 413, 'El pedido pasa de 100 MB.'); return true; }
    }
    let pedido = null;
    if (anotarla && cuerpo?.length) { try { pedido = JSON.parse(cuerpo.toString('utf8')); } catch { /* se reenvía igual */ } }

    // OpenAI solo manda el uso en streaming si se le pide. Se pide sin cambiar nada más.
    if (incluirUsoOpenAI && formatoDe(p.proveedor) === 'openai' && pedido?.stream === true && /chat\/completions$/.test(p.resto) && !pedido.stream_options?.include_usage) {
      pedido.stream_options = { ...(pedido.stream_options ?? {}), include_usage: true };
      cuerpo = Buffer.from(JSON.stringify(pedido));
    }

    // OpenRouter da el coste exacto de cada llamada si se le pide. Se pide sin cambiar nada más.
    if (p.proveedor === 'openrouter' && pedido && typeof pedido === 'object' && pedido.usage === undefined && /chat\/completions$/.test(p.resto)) {
      pedido.usage = { include: true };
      cuerpo = Buffer.from(JSON.stringify(pedido));
    }

    const cabeceras = {};
    for (const [k, v] of Object.entries(req.headers)) if (!NO_COPIAR_PEDIDO.has(k)) cabeceras[k] = v;
    const clave = req.headers['x-api-key'] || (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '') || req.headers['x-goog-api-key'] || url.searchParams.get('key') || '';
    const modeloPedido = nombreModelo(p.proveedor, p.proveedor === 'gemini' ? (p.resto.match(/models\/([^:/]+)/)?.[1] ?? null) : pedido?.model ?? null);
    const anotarError = (estado) => {
      if (!anotarla) return;
      anotar({ modelo: modeloPedido ?? `${p.proveedor}-desconocido`, proveedor: proveedorEvento(p.proveedor), proyecto: proyecto ?? undefined, flujo: flujoH,
        tokens_in: 0, tokens_out: 0, latencia_ms: Math.min(reloj() - t0, 600_000), error: true, fuente: 'api',
        tarea: `Llamada fallida${estado ? ` (${estado})` : ''}` }, { proveedor: p.proveedor, clave });
    };

    // El animal se pone a trabajar apenas sale la llamada, no cuando termina.
    if (anotarla) alEmpezar({ modelo: modeloPedido ?? `${p.proveedor}-desconocido`, proveedor: proveedorEvento(p.proveedor), proyecto });

    let r;
    try {
      r = await fetchFn(dest[p.proveedor].replace(/\/$/, '') + p.resto + url.search, {
        method: req.method, headers: cabeceras, body: cuerpo ?? undefined, redirect: 'manual',
      });
    } catch {
      anotarError(null);
      responderError(res, 502, `No pude conectar con ${p.proveedor}. Revisa tu internet.`);
      return true;
    }

    // Respuesta: se copia estado y cabeceras, y el cuerpo se va pasando tal como llega.
    const hdr = {};
    r.headers.forEach((v, k) => { if (!NO_COPIAR_RESPUESTA.has(k)) hdr[k] = v; });
    res.writeHead(r.status, hdr);
    const esStream = (r.headers.get('content-type') ?? '').includes('text/event-stream');
    const lector = anotarla && esStream ? new LectorDeUso(p.proveedor) : null;
    const decod = new TextDecoder();
    const partes = [];
    let tam = 0, cortado = false;
    try {
      if (r.body) {
        for await (const pedazo of r.body) {
          res.write(pedazo);
          if (lector) lector.agregar(decod.decode(pedazo, { stream: true }));
          else if (anotarla && tam < 20 * 1024 * 1024) { partes.push(pedazo); tam += pedazo.length; }
        }
      }
    } catch { cortado = true; }
    res.end();

    if (!anotarla) return true;
    if (r.status >= 400 || cortado) { anotarError(cortado ? 'conexión cortada' : r.status); return true; }
    let uso = null;
    if (lector) uso = lector.terminar();
    else { try { uso = usoDeRespuesta(p.proveedor, JSON.parse(Buffer.concat(partes).toString('utf8'))); } catch { /* sin JSON */ } }
    if (!uso) return true; // respuesta sin uso: no se inventa nada
    anotar({
      ...uso, modelo: nombreModelo(p.proveedor, uso.modelo) ?? modeloPedido ?? `${p.proveedor}-desconocido`, proveedor: proveedorEvento(p.proveedor),
      proyecto: proyecto ?? undefined, flujo: flujoH, latencia_ms: Math.min(reloj() - t0, 600_000), fuente: 'api',
      tarea: proyecto ? `Llamada de ${proyecto}` : 'Llamada por el intermediario',
    }, { proveedor: p.proveedor, clave });
    return true;
  };
}

const proveedorEvento = (p) => (p === 'gemini' ? 'google' : p);
// Los modelos de Ollama llevan el prefijo "ollama/" para que su tarifa sea 0 (corren en tu compu).
const nombreModelo = (ruta, m) => (m && ruta === 'ollama' && !m.startsWith('ollama/') ? `ollama/${m}` : m);

function leerTodo(req, max) {
  return new Promise((ok, mal) => {
    let tam = 0, pasado = false; const partes = [];
    req.on('data', (p) => { tam += p.length; if (tam > max) pasado = true; else partes.push(p); });
    req.on('end', () => ok(pasado ? null : Buffer.concat(partes)));
    req.on('error', mal);
  });
}

function responderError(res, estado, mensaje) {
  if (res.headersSent) { res.end(); return; }
  res.writeHead(estado, { 'Content-Type': 'application/json; charset=utf-8' });
  // Formato parecido al de los proveedores, para que los SDK muestren el mensaje.
  res.end(JSON.stringify({ type: 'error', error: { type: 'proxy_error', message: `[Perú de Agentes] ${mensaje}` } }));
}
