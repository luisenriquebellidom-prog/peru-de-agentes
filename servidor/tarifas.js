// «Actualizar tarifas»: trae una lista de precios, la valida y muestra qué cambiaría.
// Nada se aplica solo: tú ves los cambios y aceptas. Solo se descargan DATOS (un JSON), nunca código.
//
// Formatos aceptados:
//  - el de este proyecto: { "modelos": [ { patron, proveedor, entrada, salida, ... } ] }  (precio por millón)
//  - el de LiteLLM (model_prices_and_context_window.json), una lista que mantiene la comunidad (precio por token).

import { buscarTarifa, vigenteDesde } from './costes.js';

export const URL_TARIFAS_DEFECTO = 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';
export const MAX_DESCARGA = 12 * 1024 * 1024;

// Proveedores que el mapa entiende, con el nombre que usan los eventos.
const PROVEEDORES = { anthropic: 'anthropic', openai: 'openai', gemini: 'google', google: 'google', deepseek: 'deepseek', xai: 'xai', groq: 'groq', mistral: 'mistral', ollama: 'ollama' };
const PATRON = /^[a-z0-9][a-z0-9._:\/@-]{0,99}$/i;
const precio = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 10_000;

/** Valida una regla de tarifa (precios por millón). Devuelve la regla limpia o null. */
export function limpiarTarifa(t) {
  if (!t || typeof t !== 'object') return null;
  const proveedor = PROVEEDORES[t.proveedor];
  if (!proveedor || typeof t.patron !== 'string' || !PATRON.test(t.patron) || !precio(t.entrada) || !precio(t.salida)) return null;
  const out = { patron: t.patron.toLowerCase(), proveedor, entrada: t.entrada, salida: t.salida };
  for (const k of ['cache_lectura', 'cache_5m', 'cache_1h']) if (t[k] !== undefined) { if (!precio(t[k])) return null; out[k] = t[k]; }
  if (t.largo !== undefined) {
    const l = t.largo;
    if (!l || !Number.isInteger(l.desde_tokens) || l.desde_tokens < 1 || !precio(l.entrada) || !precio(l.salida)) return null;
    out.largo = { desde_tokens: l.desde_tokens, entrada: l.entrada, salida: l.salida };
    for (const k of ['cache_lectura', 'cache_5m', 'cache_1h']) if (l[k] !== undefined) { if (!precio(l[k])) return null; out.largo[k] = l[k]; }
  }
  return out;
}

/** Convierte el texto descargado en una lista de reglas válidas. */
export function leerListaDeTarifas(texto) {
  let d;
  try { d = JSON.parse(texto); } catch { return { ok: false, errores: ['La lista descargada no es JSON válido.'] }; }
  if (!d || typeof d !== 'object') return { ok: false, errores: ['La lista descargada está vacía.'] };
  const modelos = [];
  if (Array.isArray(d.modelos)) {
    for (const t of d.modelos) { const x = limpiarTarifa(t); if (x) modelos.push(x); }
  } else {
    // Formato LiteLLM: { "gpt-4o-mini": { input_cost_per_token, output_cost_per_token, litellm_provider, mode } }
    const M = 1e6, r = (x) => Math.round(x * M * 1e6) / 1e6;
    for (const [nombre, v] of Object.entries(d)) {
      if (!v || typeof v !== 'object' || nombre === 'sample_spec') continue;
      if (v.mode && !['chat', 'responses', 'completion'].includes(v.mode)) continue;
      const prov = PROVEEDORES[v.litellm_provider];
      if (!prov || typeof v.input_cost_per_token !== 'number' || typeof v.output_cost_per_token !== 'number') continue;
      const patron = nombre.includes('/') ? nombre.slice(nombre.indexOf('/') + 1) : nombre;
      const t = { patron, proveedor: prov, entrada: r(v.input_cost_per_token), salida: r(v.output_cost_per_token) };
      if (typeof v.cache_read_input_token_cost === 'number') t.cache_lectura = r(v.cache_read_input_token_cost);
      if (typeof v.cache_creation_input_token_cost === 'number') t.cache_5m = r(v.cache_creation_input_token_cost);
      if (typeof v.input_cost_per_token_above_200k_tokens === 'number' && typeof v.output_cost_per_token_above_200k_tokens === 'number') {
        t.largo = { desde_tokens: 200_000, entrada: r(v.input_cost_per_token_above_200k_tokens), salida: r(v.output_cost_per_token_above_200k_tokens) };
      }
      const x = limpiarTarifa(t);
      if (x) modelos.push(x);
    }
  }
  // Una regla por patrón y proveedor (si la lista repite, gana la primera).
  const vistos = new Set();
  const unicos = modelos.filter((t) => { const k = `${t.proveedor}|${t.patron}`; if (vistos.has(k)) return false; vistos.add(k); return true; });
  if (!unicos.length) return { ok: false, errores: ['La lista no trae ningún precio que el mapa entienda.'] };
  return { ok: true, modelos: unicos };
}

// ¿La lista nueva dice lo mismo que ya tenemos? Solo se comparan los datos que trae la lista:
// si no trae precio de caché, eso no cuenta como cambio (no se pierde lo que ya sabíamos).
const CAMPOS_PRECIO = ['entrada', 'salida', 'cache_lectura', 'cache_5m', 'cache_1h', 'largo'];
const mismoPrecio = (actual, nueva) => CAMPOS_PRECIO.every((k) => nueva[k] === undefined || JSON.stringify(actual[k]) === JSON.stringify(nueva[k]));

/** Regla vigente hoy para un patrón y proveedor exactos. */
function vigente(tarifas, patron, proveedor, ahora) {
  let mejor = null;
  for (const t of tarifas.modelos) {
    if (t.patron.toLowerCase() !== patron || (t.proveedor ?? proveedor) !== proveedor || vigenteDesde(t) > ahora) continue;
    if (!mejor || vigenteDesde(t) >= vigenteDesde(mejor)) mejor = t;
  }
  return mejor;
}

/**
 * Aplica la lista nueva sin perder historia:
 *  - modelo nuevo → se agrega sin fecha (vale también para llamadas pasadas que no tenían precio);
 *  - precio distinto → se agrega con "desde" = ahora (lo anterior sigue cobrándose con el precio viejo);
 *  - igual → no cambia nada (si estaba sin verificar, se marca verificado).
 */
export function aplicarTarifas(tarifas, nuevas, { ahora = Date.now(), fuente = '' } = {}) {
  const modelos = tarifas.modelos.map((t) => ({ ...t }));
  const desde = new Date(ahora).toISOString();
  let agregados = 0, cambiados = 0;
  for (const n of nuevas) {
    const v = vigente({ modelos }, n.patron, n.proveedor, ahora);
    if (!v) { modelos.push({ ...n, verificado: true, ...(fuente ? { fuente } : {}) }); agregados++; continue; }
    if (mismoPrecio(v, n)) { v.verificado = true; continue; }
    // Cambio de precio: se completa con lo que ya sabíamos y la lista no trae (por ejemplo, la caché).
    const { desde: _d, fuente: _f, ...previo } = v;
    modelos.push({ ...previo, ...n, verificado: true, desde, ...(fuente ? { fuente } : {}) });
    cambiados++;
  }
  return { tarifas: { ...tarifas, actualizado: desde.slice(0, 10), modelos }, agregados, cambiados };
}

/**
 * Qué cambiaría: cuántos modelos nuevos y con precio distinto, y —lo que más importa— cómo queda
 * el precio de los modelos que tú usas.
 */
export function compararTarifas(tarifas, nuevas, { usados = [], ahora = Date.now() } = {}) {
  const { tarifas: despues, agregados, cambiados } = aplicarTarifas(tarifas, nuevas, { ahora });
  const resumen = (t) => (t ? { patron: t.patron, entrada: t.entrada, salida: t.salida, verificado: !!t.verificado } : null);
  const tuyos = [];
  for (const { modelo, proveedor } of usados) {
    const a = buscarTarifa(modelo, tarifas, { ts: ahora, proveedor });
    const b = buscarTarifa(modelo, despues, { ts: ahora + 1, proveedor });
    const ra = resumen(a), rb = resumen(b);
    tuyos.push({ modelo, antes: ra, despues: rb, cambia: JSON.stringify(ra) !== JSON.stringify(rb) });
  }
  return { agregados, cambiados, total: nuevas.length, tuyos };
}

/** Descarga la lista (máximo MAX_DESCARGA bytes). */
export async function descargarTarifas(url, fetchFn = fetch) {
  if (!/^https:\/\/[^\s]+$/.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url)) return { ok: false, errores: ['La dirección de la lista debe empezar con https://'] };
  let r;
  try { r = await fetchFn(url, { signal: AbortSignal.timeout(30_000), headers: { Accept: 'application/json' } }); }
  catch { return { ok: false, errores: ['No pude descargar la lista de precios. ¿Hay internet?'] }; }
  if (!r.ok) return { ok: false, errores: [`El servidor de la lista respondió ${r.status}.`] };
  const largo = Number(r.headers.get('content-length') ?? 0);
  if (largo > MAX_DESCARGA) return { ok: false, errores: ['La lista es demasiado grande.'] };
  const texto = await r.text();
  if (texto.length > MAX_DESCARGA) return { ok: false, errores: ['La lista es demasiado grande.'] };
  return leerListaDeTarifas(texto);
}
