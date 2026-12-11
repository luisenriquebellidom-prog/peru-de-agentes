// Cálculo de coste de un evento. Puro y determinista: misma entrada, mismo resultado.
//
// Tarifas con fecha: una regla puede tener "desde" (fecha ISO). Para un evento solo cuentan las reglas
// que ya regían cuando ocurrió, así un cambio de precio de hoy no reescribe lo que gastaste ayer.

/** Milisegundos desde los que rige una regla (sin "desde" = desde siempre). */
export function vigenteDesde(t) {
  if (!t.desde) return -Infinity;
  const ms = Date.parse(t.desde);
  return Number.isFinite(ms) ? ms : -Infinity;
}

/**
 * Busca la tarifa de un modelo en un momento dado.
 *  - gana el patrón más largo contenido en el nombre del modelo;
 *  - entre reglas del mismo patrón, la más reciente que ya regía en `ts`;
 *  - si se conoce el proveedor, solo valen reglas de ese proveedor (o sin proveedor).
 */
export function buscarTarifa(modelo, tarifas, { ts = Infinity, proveedor } = {}) {
  const m = String(modelo).toLowerCase();
  // Los modelos ":free" de OpenRouter no cobran nada, aunque su nombre se parezca al de uno de pago.
  if (m.endsWith(':free')) return { patron: ':free', proveedor: 'openrouter', entrada: 0, salida: 0, verificado: true };
  let mejor = null;
  for (const t of tarifas.modelos) {
    const p = t.patron.toLowerCase();
    if (!m.includes(p)) continue;
    if (proveedor && t.proveedor && t.proveedor !== proveedor) continue;
    const d = vigenteDesde(t);
    if (d > ts) continue;
    if (!mejor || p.length > mejor.patron.length || (p.length === mejor.patron.length && d > vigenteDesde(mejor))) mejor = t;
  }
  return mejor;
}

/** ¿La hora (UTC) cae en hora punta? punta_utc: [[desde, hasta), …]; dias: 0 = domingo. */
export function enPunta(valle, ts) {
  const d = new Date(ts), h = d.getUTCHours();
  if (valle.dias && !valle.dias.includes(d.getUTCDay())) return false;
  return (valle.punta_utc ?? []).some(([a, b]) => h >= a && h < b);
}

/** Precios por millón para la caché, con los valores por defecto de cada proveedor. */
function preciosDe(t, tokensPrompt) {
  const base = t.largo && tokensPrompt > t.largo.desde_tokens ? { ...t, ...t.largo } : t;
  // Anthropic: lectura 0.1×, escritura 1.25× (5 min) y 2× (1 h). Otros: si no se sabe, la caché se cobra entera,
  // así el coste nunca sale por debajo de lo real.
  const anth = t.proveedor === 'anthropic';
  return {
    entrada: base.entrada, salida: base.salida,
    lectura: base.cache_lectura ?? base.entrada * (anth ? 0.1 : 1),
    e5: base.cache_5m ?? base.entrada * (anth ? 1.25 : 1),
    e1: base.cache_1h ?? base.entrada * (anth ? 2 : 1),
  };
}

/**
 * Devuelve el coste de un evento ya validado.
 *  - origen 'proveedor': el coste vino en el evento (p. ej. OpenRouter lo devuelve).
 *  - origen 'tarifa':    tokens × tarifa vigente el día del evento.
 *  - origen 'sin_tarifa': no hay tarifa para ese modelo; coste 0 y se avisa.
 * clase:
 *  - 'medido'     si los tokens vienen de la API y el precio es fiable.
 *  - 'aproximado' en cualquier otro caso (estimado, equivalente, manual o tarifa sin verificar).
 */
export function calcularCoste(evento, tarifas) {
  const deApi = evento.fuente === 'api';

  if (evento.coste_usd !== undefined) {
    return { usd: evento.coste_usd, origen: 'proveedor', tarifa_verificada: null,
             clase: deApi ? 'medido' : 'aproximado' };
  }

  const t = buscarTarifa(evento.modelo, tarifas, { ts: evento.ts ?? Infinity, proveedor: evento.proveedor });
  if (!t) {
    return { usd: 0, origen: 'sin_tarifa', tarifa_verificada: false, clase: 'aproximado' };
  }

  // tokens_in incluye la caché.
  const lect = evento.cache_lectura ?? 0, e5 = evento.cache_escritura_5m ?? 0, e1 = evento.cache_escritura_1h ?? 0;
  const normal = evento.tokens_in - lect - e5 - e1;
  const p = preciosDe(t, evento.tokens_in);
  let usd = (normal * p.entrada + lect * p.lectura + e5 * p.e5 + e1 * p.e1 + evento.tokens_out * p.salida) / 1e6;
  // Proveedores con hora punta (DeepSeek): fuera de ella cobran menos. Sin hora, se cobra punta (nunca por debajo).
  if (t.valle && evento.ts && !enPunta(t.valle, evento.ts)) usd *= t.valle.factor;
  return {
    usd: redondear(usd),
    origen: 'tarifa',
    tarifa_verificada: !!t.verificado,
    clase: deApi && t.verificado ? 'medido' : 'aproximado',
    tarifa: t.patron,
  };
}

/** Las reglas que rigen hoy (una por patrón y proveedor), para mostrarlas. */
export function tarifasVigentes(tarifas, ahora = Date.now()) {
  const por = new Map();
  for (const t of tarifas.modelos) {
    if (vigenteDesde(t) > ahora) continue;
    const k = `${t.proveedor ?? ''}|${t.patron.toLowerCase()}`;
    const ya = por.get(k);
    if (!ya || vigenteDesde(t) >= vigenteDesde(ya)) por.set(k, t);
  }
  return [...por.values()];
}

// Evita ruido de coma flotante (0.1 + 0.2) sin perder centavos de centavo.
export function redondear(x) { return Math.round(x * 1e8) / 1e8; }
