// Validación y normalización de eventos.
// Un evento describe UNA llamada a un modelo de IA. Es puro: no toca red ni disco.

export const FUENTES = ['api', 'estimado', 'equivalente', 'manual'];
export const CONFIANZAS = ['alta', 'media', 'baja'];

// Confianza por defecto según de dónde salen los números.
const CONFIANZA_POR_FUENTE = { api: 'alta', manual: 'media', estimado: 'media', equivalente: 'baja' };

const CAMPOS = {
  agente: 'texto', modelo: 'texto', proveedor: 'texto', tarea: 'texto',
  tokens_in: 'entero', tokens_out: 'entero', latencia_ms: 'numero',
  error: 'booleano', fuente: 'texto', confianza: 'texto',
  coste_usd: 'numero', ts: 'fecha', prueba: 'booleano',
  proyecto: 'texto', flujo: 'texto', cache_lectura: 'entero', cache_escritura_5m: 'entero', cache_escritura_1h: 'entero',
};

const MAX_TOKENS = 10_000_000;
const MAX_LATENCIA = 600_000; // 10 minutos

// Deduce el proveedor a partir del nombre del modelo cuando no viene.
export function deducirProveedor(modelo) {
  const m = modelo.toLowerCase();
  if (m.startsWith('ollama/')) return 'ollama';
  if (m.includes('claude')) return 'anthropic';
  if (m.includes('gemini')) return 'google';
  if (/^(gpt-|o\d|chatgpt)/.test(m)) return 'openai';
  if (m.includes('deepseek')) return 'deepseek';
  if (/mistral|mixtral|codestral/.test(m)) return 'mistral';
  if (m.includes('grok')) return 'xai';
  return 'otro';
}

/**
 * Valida un evento crudo.
 * @param {unknown} crudo  lo que llegó en el cuerpo del POST
 * @param {{ids:string[], ahora?:number}} ctx  ids de agentes válidos
 * @returns {{ok:true, evento:object} | {ok:false, errores:string[]}}
 */
export function validarEvento(crudo, ctx) {
  const errores = [];
  if (crudo === null || typeof crudo !== 'object' || Array.isArray(crudo)) {
    return { ok: false, errores: ['El cuerpo debe ser un objeto JSON.'] };
  }

  for (const k of Object.keys(crudo)) {
    if (!(k in CAMPOS)) errores.push(`Campo desconocido: "${k}". ¿Un error de tipeo?`);
  }

  const txt = (k, max, obligatorio) => {
    const v = crudo[k];
    if (v === undefined || v === null || v === '') {
      if (obligatorio) errores.push(`Falta "${k}".`);
      return undefined;
    }
    if (typeof v !== 'string') { errores.push(`"${k}" debe ser texto.`); return undefined; }
    const t = v.trim();
    if (t.length > max) { errores.push(`"${k}" no puede pasar de ${max} caracteres.`); return undefined; }
    return t;
  };
  const ent = (k, max, obligatorio) => {
    const v = crudo[k];
    if (v === undefined || v === null) {
      if (obligatorio) errores.push(`Falta "${k}".`);
      return undefined;
    }
    if (!Number.isInteger(v) || v < 0 || v > max) {
      errores.push(`"${k}" debe ser un entero entre 0 y ${max}.`);
      return undefined;
    }
    return v;
  };
  const num = (k, max) => {
    const v = crudo[k];
    if (v === undefined || v === null) return undefined;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) {
      errores.push(`"${k}" debe ser un número entre 0 y ${max}.`);
      return undefined;
    }
    return v;
  };
  const bool = (k) => {
    const v = crudo[k];
    if (v === undefined || v === null) return undefined;
    if (typeof v !== 'boolean') { errores.push(`"${k}" debe ser true o false.`); return undefined; }
    return v;
  };

  const modelo = txt('modelo', 100, true);
  const agente = txt('agente', 40, false);
  const proveedor = txt('proveedor', 40, false);
  const tarea = txt('tarea', 120, false);
  const fuente = txt('fuente', 20, false) ?? 'api';
  const confianza = txt('confianza', 10, false);
  const tokens_in = ent('tokens_in', MAX_TOKENS, true);
  const tokens_out = ent('tokens_out', MAX_TOKENS, true);
  const latencia_ms = num('latencia_ms', MAX_LATENCIA);
  const coste_usd = num('coste_usd', 100_000);
  const proyecto = txt('proyecto', 80, false);
  const flujo = txt('flujo', 60, false);
  if (flujo !== undefined && !/^[\p{L}\p{N} _.:\-]{1,60}$/u.test(flujo)) errores.push('"flujo" solo puede llevar letras, números, espacios y _ . : -');
  const cache_lectura = ent('cache_lectura', MAX_TOKENS, false) ?? 0;
  const cache_escritura_5m = ent('cache_escritura_5m', MAX_TOKENS, false) ?? 0;
  const cache_escritura_1h = ent('cache_escritura_1h', MAX_TOKENS, false) ?? 0;
  const error = bool('error') ?? false;
  const prueba = bool('prueba') ?? false;

  if (tokens_in !== undefined && cache_lectura + cache_escritura_5m + cache_escritura_1h > tokens_in) {
    errores.push('Los tokens de caché son parte de tokens_in: no pueden sumar más que tokens_in.');
  }
  if (agente !== undefined && !ctx.ids.includes(agente)) {
    errores.push(`Agente "${agente}" no existe. Opciones: ${ctx.ids.join(', ')}.`);
  }
  if (!FUENTES.includes(fuente)) errores.push(`"fuente" debe ser una de: ${FUENTES.join(', ')}.`);
  if (confianza !== undefined && !CONFIANZAS.includes(confianza)) {
    errores.push(`"confianza" debe ser una de: ${CONFIANZAS.join(', ')}.`);
  }

  let ts = ctx.ahora ?? Date.now();
  if (crudo.ts !== undefined && crudo.ts !== null) {
    const t = typeof crudo.ts === 'number' ? crudo.ts : Date.parse(crudo.ts);
    if (!Number.isFinite(t)) errores.push('"ts" debe ser una fecha ISO o milisegundos.');
    else if (t > (ctx.ahora ?? Date.now()) + 60_000) errores.push('"ts" no puede estar en el futuro.');
    else ts = t;
  }

  if (errores.length) return { ok: false, errores };

  return {
    ok: true,
    evento: {
      ts, modelo,
      proveedor: (proveedor ?? deducirProveedor(modelo)).toLowerCase(),
      agente, tarea,
      tokens_in, tokens_out,
      latencia_ms: latencia_ms ?? null,
      error, fuente,
      confianza: confianza ?? CONFIANZA_POR_FUENTE[fuente],
      coste_usd, prueba, proyecto, flujo,
      cache_lectura, cache_escritura_5m, cache_escritura_1h,
    },
  };
}
