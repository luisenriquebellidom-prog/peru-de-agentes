// «Comparar con tu factura»: tú escribes lo que te marca el panel del proveedor y el mapa te dice
// cuánto calculó él para el mismo período y proveedor. Es una resta y una división: no usa IA ni llama a nadie.
// Sirve para saber, con datos reales, qué tan cerca está el cálculo de lo que de verdad te cobran.

export const PERIODOS_FACTURA = ['hoy', 'ayer', 'semana', 'mes', 'mes_pasado'];
export const NOMBRE_PERIODO_FACTURA = { hoy: 'hoy', ayer: 'ayer', semana: 'los últimos 7 días', mes: 'este mes', mes_pasado: 'el mes pasado' };
const MAX_GUARDADAS = 200;

/** Inicio y fin del período, en hora local (el mismo calendario que usan los límites). */
export function rangoDePeriodo(periodo, ahora = Date.now()) {
  const d = new Date(ahora);
  const hoy0 = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  switch (periodo) {
    case 'hoy': return { desde: hoy0, hasta: ahora };
    case 'ayer': return { desde: new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1).getTime(), hasta: hoy0 - 1 };
    case 'semana': return { desde: new Date(d.getFullYear(), d.getMonth(), d.getDate() - 6).getTime(), hasta: ahora };
    case 'mes': return { desde: new Date(d.getFullYear(), d.getMonth(), 1).getTime(), hasta: ahora };
    case 'mes_pasado': return { desde: new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime(), hasta: new Date(d.getFullYear(), d.getMonth(), 1).getTime() - 1 };
    default: return null;
  }
}

/** Lo que calculó el mapa para ese proveedor y período (sin eventos de prueba). */
export function calcularDelMapa(eventos, { proveedor, periodo }, ahora = Date.now()) {
  const r = rangoDePeriodo(periodo, ahora);
  if (!r) return null;
  let medido = 0, aprox = 0, llamadas = 0, sinTarifa = 0, errores = 0;
  for (const e of eventos) {
    if (e.prueba || e.proveedor !== proveedor || e.ts < r.desde || e.ts > r.hasta) continue;
    llamadas++;
    if (e.error) errores++;
    const c = e.coste;
    if (!c) continue;
    if (c.origen === 'sin_tarifa') sinTarifa++;
    if (c.clase === 'medido') medido += c.usd; else aprox += c.usd;
  }
  const total = medido + aprox;
  return { llamadas, errores, sin_tarifa: sinTarifa, medido: redondear(medido), aproximado: redondear(aprox), total: redondear(total), desde: r.desde, hasta: r.hasta };
}

const redondear = (x) => Math.round(x * 1e8) / 1e8;

/** Compara con la factura. Devuelve la diferencia en dólares y en %, con signo: negativo = el mapa calculó de menos. */
export function comparar(del_mapa, factura) {
  const dif = redondear(del_mapa.total - factura);
  const pct = factura > 0 ? Math.round((dif / factura) * 1000) / 10 : null;
  return { dif_usd: dif, dif_pct: pct };
}

export function validarComparacion(d, proveedoresValidos) {
  const errores = [];
  if (!d || typeof d !== 'object') return { ok: false, errores: ['Falta el cuerpo.'] };
  if (!proveedoresValidos.includes(d.proveedor)) errores.push('Elige un proveedor de la lista.');
  if (!PERIODOS_FACTURA.includes(d.periodo)) errores.push('Elige un período de la lista.');
  const f = typeof d.factura === 'string' ? Number(d.factura.replace(',', '.')) : d.factura;
  if (typeof f !== 'number' || !Number.isFinite(f) || f < 0 || f > 1_000_000) errores.push('Escribe cuánto te cobró el proveedor, en dólares (por ejemplo 0.41).');
  const nota = typeof d.nota === 'string' ? d.nota.trim().slice(0, 120) : '';
  return errores.length ? { ok: false, errores } : { ok: true, proveedor: d.proveedor, periodo: d.periodo, factura: f, nota };
}

/**
 * Resumen de las comparaciones guardadas. Solo cuenta las que tienen factura mayor que cero y al menos una llamada,
 * porque con $0 de factura el porcentaje no significa nada.
 */
export function resumirComparaciones(lista) {
  const utiles = lista.filter((c) => c.factura > 0 && c.llamadas > 0 && c.dif_pct !== null);
  if (!utiles.length) return { n: lista.length, utiles: 0, error_medio_pct: null, total_factura: 0, total_mapa: 0, total_pct: null };
  const errMedio = utiles.reduce((s, c) => s + Math.abs(c.dif_pct), 0) / utiles.length;
  const tf = utiles.reduce((s, c) => s + c.factura, 0), tm = utiles.reduce((s, c) => s + c.mapa, 0);
  return {
    n: lista.length, utiles: utiles.length,
    error_medio_pct: Math.round(errMedio * 10) / 10,
    total_factura: redondear(tf), total_mapa: redondear(tm),
    total_pct: tf > 0 ? Math.round(((tm - tf) / tf) * 1000) / 10 : null,
  };
}

export function agregarComparacion(lista, c) {
  const nueva = [c, ...lista];
  return nueva.slice(0, MAX_GUARDADAS);
}
