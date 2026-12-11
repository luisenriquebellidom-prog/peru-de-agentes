// Envoltorio mínimo: pregunta si hay permiso, llama al modelo, mide y reporta.
// Úsalo dentro de tu propio agente:  import { conReporte } from './reportar.mjs'

const URL_BASE = process.env.URL_AGENTES ?? `http://127.0.0.1:${process.env.PUERTO ?? 4321}`;
const cabeceras = () => ({ 'Content-Type': 'application/json',
  ...(process.env.TOKEN_EVENTOS ? { Authorization: `Bearer ${process.env.TOKEN_EVENTOS}` } : {}) });

export async function reportar(evento) {
  try {
    const r = await fetch(`${URL_BASE}/evento`, { method: 'POST', headers: cabeceras(), body: JSON.stringify(evento) });
    const d = await r.json();
    if (!r.ok) console.warn('[Perú de Agentes] evento rechazado:', d.errores);
    for (const a of d.alertas ?? []) console.warn('[Perú de Agentes] ⚠', a.mensaje);
    return d;
  } catch {
    // Si el mapa está apagado, tu agente sigue trabajando igual. El mapa es opcional.
    return null;
  }
}

export async function hayPermiso({ agente, proveedor } = {}) {
  try {
    const q = new URLSearchParams(Object.entries({ agente, proveedor }).filter(([, v]) => v));
    const r = await fetch(`${URL_BASE}/permiso?${q}`);
    return (await r.json()).permitido !== false;
  } catch {
    return true; // sin mapa no hay límites locales; el freno real es el de tu consola
  }
}

/**
 * Ejecuta `llamada()` y reporta tokens, latencia y error.
 * `leerUso(respuesta)` debe devolver { tokens_in, tokens_out, coste_usd? }.
 */
export async function conReporte({ modelo, agente, tarea, proveedor }, llamada, leerUso) {
  if (!(await hayPermiso({ agente, proveedor }))) throw new Error(`Límite alcanzado: ${agente ?? proveedor ?? 'sistema'} en pausa.`);
  const t0 = performance.now();
  try {
    const respuesta = await llamada();
    const uso = leerUso(respuesta);
    await reportar({ modelo, agente, tarea, proveedor, ...uso, latencia_ms: Math.round(performance.now() - t0), fuente: 'api' });
    return respuesta;
  } catch (e) {
    // Una llamada fallida también cuenta: puede haber gastado tokens de entrada.
    await reportar({ modelo, agente, tarea, proveedor, tokens_in: 0, tokens_out: 0,
      latencia_ms: Math.round(performance.now() - t0), error: true, fuente: 'api' });
    throw e;
  }
}
