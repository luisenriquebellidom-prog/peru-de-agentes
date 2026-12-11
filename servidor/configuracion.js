// Configuración desde el mapa: guardar llaves en el .env, probarlas y listar modelos.
// Nada de esto devuelve llaves: solo dice si están puestas.

import fs from 'node:fs';
import { escribirSeguro } from './archivos.js';
import { COMPATIBLES, llaveDeOtro } from './proveedores.js';

/** Lo único que se puede cambiar desde el mapa. */
export const CAMPOS_CONFIG = {
  ANTHROPIC_API_KEY: 'llave', ANTHROPIC_MODELO: 'texto', ANTHROPIC_ADMIN_KEY: 'llave',
  OPENAI_API_KEY: 'llave', OPENAI_MODELO: 'texto', OPENAI_BASE_URL: 'url',
  GEMINI_API_KEY: 'llave', GEMINI_MODELO: 'texto',
  ...Object.fromEntries(Object.values(COMPATIBLES).flatMap((c) => [[c.llave, 'llave'], [c.modelo, 'texto']])),
  USAR_OLLAMA: 'bandera', OLLAMA_URL: 'url', OLLAMA_MODELO: 'texto',
  // Avisos al celular
  AVISOS_NTFY_TEMA: 'tema', AVISOS_NTFY_URL: 'url', TELEGRAM_BOT_TOKEN: 'llave', TELEGRAM_CHAT_ID: 'chat',
  AVISOS_DISCORD_WEBHOOK: 'webhook', AVISOS_SLACK_WEBHOOK: 'webhook',
  AVISOS_ERRORES: 'bandera', AVISOS_TAREAS: 'bandera', AVISOS_TAREAS_TEXTO: 'bandera', AVISOS_RESUMEN: 'bandera', AVISOS_RESUMEN_HORA: 'hora',
};

/** Estado visible: qué llaves hay (sí/no) y los valores que no son secretos. */
export function verConfig(env) {
  const out = {};
  for (const [k, tipo] of Object.entries(CAMPOS_CONFIG)) {
    out[k] = (tipo === 'llave' || tipo === 'webhook') ? { puesta: !!env[k] } : { valor: env[k] ?? '' };
  }
  return out;
}

/** Valida los cambios. Una llave vacía significa "borrarla". */
export function validarCambios(cambios) {
  const errores = [];
  if (!cambios || typeof cambios !== 'object' || Array.isArray(cambios)) return { ok: false, errores: ['Manda un objeto con los campos a cambiar.'] };
  const limpio = {};
  for (const [k, v] of Object.entries(cambios)) {
    const tipo = CAMPOS_CONFIG[k];
    if (!tipo) { errores.push(`No se puede cambiar "${k}" desde el mapa.`); continue; }
    if (typeof v !== 'string') { errores.push(`"${k}" debe ser texto.`); continue; }
    const t = v.trim();
    if (/[\r\n]/.test(t) || t.length > 400) { errores.push(`"${k}" tiene un formato inválido.`); continue; }
    if (k === 'TELEGRAM_BOT_TOKEN' && t && !/^\d{5,15}:[A-Za-z0-9_-]{20,80}$/.test(t)) { errores.push('El token del bot de Telegram se ve así: 123456789:ABC-def… (te lo da @BotFather).'); continue; }
    if (tipo === 'llave' && k !== 'TELEGRAM_BOT_TOKEN' && t && !/^[A-Za-z0-9_\-.]+$/.test(t)) { errores.push(`"${k}" no parece una llave: revisa que la copiaste completa y sin espacios.`); continue; }
    if (tipo === 'llave' && k === 'ANTHROPIC_ADMIN_KEY' && t && !t.startsWith('sk-ant-admin')) { errores.push('La llave de administrador empieza con sk-ant-admin. Esa parece una llave normal.'); continue; }
    if (tipo === 'llave' && k === 'ANTHROPIC_API_KEY' && t.startsWith('sk-ant-admin')) { errores.push('Esa es una llave de administrador: va en el campo de administrador, no en el de Claude.'); continue; }
    if (tipo === 'url' && t && !/^https?:\/\/[^\s]+$/.test(t)) { errores.push(`"${k}" debe ser una dirección http(s).`); continue; }
    if (k === 'AVISOS_DISCORD_WEBHOOK' && t && !/^https:\/\/(discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/.test(t)) { errores.push('El webhook de Discord se ve así: https://discord.com/api/webhooks/123…/abc… (Canal → Editar → Integraciones → Webhooks).'); continue; }
    if (k === 'AVISOS_SLACK_WEBHOOK' && t && !/^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+$/.test(t)) { errores.push('El webhook de Slack se ve así: https://hooks.slack.com/services/T…/B…/… (app «Incoming Webhooks»).'); continue; }
    if (tipo === 'hora' && t && !/^([01]?\d|2[0-3])$/.test(t)) { errores.push('La hora del resumen es un número de 0 a 23 (por ejemplo 21).'); continue; }
    if (tipo === 'bandera' && !['0', '1'].includes(t)) { errores.push(`"${k}" debe ser 0 o 1.`); continue; }
    if (tipo === 'tema' && t && !/^[A-Za-z0-9_-]{8,64}$/.test(t)) { errores.push('El tema de ntfy debe tener de 8 a 64 letras, números, - o _. Usa uno difícil de adivinar.'); continue; }
    if (tipo === 'chat' && t && !/^-?\d{1,20}$/.test(t)) { errores.push('El chat id de Telegram es un número (por ejemplo 123456789).'); continue; }
    if (tipo === 'texto' && t && !/^[A-Za-z0-9_\-.:/]+$/.test(t)) { errores.push(`"${k}" tiene caracteres raros.`); continue; }
    limpio[k] = t;
  }
  return errores.length ? { ok: false, errores } : { ok: true, cambios: limpio };
}

/**
 * Escribe los cambios en el .env sin tocar el resto del archivo (comentarios incluidos).
 * Si no existe, lo crea a partir de .env.example.
 */
export function escribirEnv(archivo, plantilla, cambios) {
  let texto = fs.existsSync(archivo) ? fs.readFileSync(archivo, 'utf8') : (plantilla && fs.existsSync(plantilla) ? fs.readFileSync(plantilla, 'utf8') : '');
  const pendientes = { ...cambios };
  const lineas = texto.split('\n').map((l) => {
    const m = l.match(/^\s*([A-Z0-9_]+)\s*=/);
    if (m && m[1] in pendientes) { const v = pendientes[m[1]]; delete pendientes[m[1]]; return `${m[1]}=${v}`; }
    return l;
  });
  for (const [k, v] of Object.entries(pendientes)) lineas.push(`${k}=${v}`);
  texto = lineas.join('\n');
  if (!texto.endsWith('\n')) texto += '\n';
  escribirSeguro(archivo, texto, { privado: true });
}

/**
 * Prueba una llave sin gastar: pide la lista de modelos, que es gratis.
 * Devuelve { ok, modelos?, error? }.
 */
export async function probarProveedor(proveedor, env, fetchFn = fetch) {
  const pedir = async (url, headers) => {
    let r;
    try { r = await fetchFn(url, { headers, signal: AbortSignal.timeout(15_000) }); }
    catch { return { error: proveedor === 'ollama' ? 'No pude conectar con Ollama. ¿Está instalado y prendido?' : 'No pude conectar. ¿Tienes internet?' }; }
    if (r.status === 401 || r.status === 403) {
      const llave = proveedor === 'openai' ? env.OPENAI_API_KEY : proveedor === 'anthropic' ? env.ANTHROPIC_API_KEY : proveedor === 'google' ? env.GEMINI_API_KEY
        : COMPATIBLES[proveedor] ? env[COMPATIBLES[proveedor].llave] : null;
      const otra = llaveDeOtro(proveedor, llave);
      return { error: otra ? `La llave no es válida aquí. ${otra}` : 'La llave no es válida o no tiene permiso.' };
    }
    if (!r.ok) return { error: `El proveedor respondió ${r.status}.` };
    return { datos: await r.json() };
  };

  if (proveedor === 'anthropic') {
    if (!env.ANTHROPIC_API_KEY) return { ok: false, error: 'Falta la llave.' };
    const r = await pedir('https://api.anthropic.com/v1/models?limit=100', { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' });
    if (r.error) return { ok: false, error: r.error };
    return { ok: true, modelos: (r.datos.data ?? []).map((m) => m.id) };
  }
  if (proveedor === 'anthropic_admin') {
    if (!env.ANTHROPIC_ADMIN_KEY) return { ok: false, error: 'Falta la llave de administrador.' };
    const r = await pedir('https://api.anthropic.com/v1/organizations/api_keys?limit=100', { 'x-api-key': env.ANTHROPIC_ADMIN_KEY, 'anthropic-version': '2023-06-01' });
    if (r.error) return { ok: false, error: r.error === 'La llave no es válida o no tiene permiso.' ? 'Anthropic rechazó la llave de administrador. Revisa que sea de una organización y que la copiaste completa.' : r.error };
    return { ok: true, proyectos: (r.datos.data ?? []).map((k) => k.name) };
  }
  if (proveedor === 'openai') {
    if (!env.OPENAI_API_KEY) return { ok: false, error: 'Falta la llave.' };
    const base = (env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
    const r = await pedir(`${base}/models`, { Authorization: `Bearer ${env.OPENAI_API_KEY}` });
    if (r.error) return { ok: false, error: r.error };
    return { ok: true, modelos: (r.datos.data ?? []).map((m) => m.id).sort() };
  }
  if (proveedor === 'google') {
    if (!env.GEMINI_API_KEY) return { ok: false, error: 'Falta la llave.' };
    const r = await pedir('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', { 'x-goog-api-key': env.GEMINI_API_KEY });
    if (r.error) return { ok: false, error: r.error };
    return { ok: true, modelos: (r.datos.models ?? [])
      .filter((m) => (m.supportedGenerationMethods ?? []).includes('generateContent'))
      .map((m) => m.name.replace(/^models\//, '')) };
  }
  if (COMPATIBLES[proveedor]) {
    const c = COMPATIBLES[proveedor];
    if (!env[c.llave]) return { ok: false, error: 'Falta la llave.' };
    const r = await pedir(`${c.base}/models`, { Authorization: `Bearer ${env[c.llave]}` });
    if (r.error) return { ok: false, error: r.error };
    return { ok: true, modelos: (r.datos.data ?? []).map((m) => m.id).sort() };
  }
  if (proveedor === 'ollama') {
    const base = (env.OLLAMA_URL || 'http://localhost:11434/v1').replace(/\/$/, '');
    const r = await pedir(`${base}/models`, {});
    if (r.error) return { ok: false, error: r.error };
    return { ok: true, modelos: (r.datos.data ?? []).map((m) => m.id) };
  }
  return { ok: false, error: 'Proveedor desconocido.' };
}
