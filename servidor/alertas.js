// Límites y alertas. Reglas deterministas: sumar y comparar contra un número.
// No hay IA aquí a propósito: las alertas tienen que funcionar aunque todos los proveedores caigan.

export const AMBITOS = /^(total|region:(costa|sierra|selva)|agente:[a-z]+|proveedor:[a-z0-9-]+|proyecto:[\p{L}\p{N} _.\-]{1,60})$/u;
const MEDIDAS = ['usd', 'tokens'];
const PERIODOS = ['hora', 'dia', 'mes'];

/** Valida la lista de límites (de config/limites.json o de POST /limites). */
export function validarLimites(lista) {
  const errores = [];
  if (!Array.isArray(lista)) return { ok: false, errores: ['"limites" debe ser una lista.'] };
  const ids = new Set();
  lista.forEach((l, i) => {
    const d = `Límite ${i + 1}`;
    if (!l || typeof l !== 'object') { errores.push(`${d}: debe ser un objeto.`); return; }
    if (typeof l.id !== 'string' || !l.id) errores.push(`${d}: falta "id".`);
    else if (ids.has(l.id)) errores.push(`${d}: el id "${l.id}" está repetido.`);
    else ids.add(l.id);
    if (!AMBITOS.test(l.ambito ?? '')) errores.push(`${d}: "ambito" no válido (${l.ambito}).`);
    if (!MEDIDAS.includes(l.medida)) errores.push(`${d}: "medida" debe ser usd o tokens.`);
    if (!PERIODOS.includes(l.periodo)) errores.push(`${d}: "periodo" debe ser hora, dia o mes.`);
    if (typeof l.tope !== 'number' || !(l.tope > 0)) errores.push(`${d}: "tope" debe ser mayor que 0.`);
    const u = l.umbrales ?? [1];
    if (!Array.isArray(u) || !u.length || u.some((x) => typeof x !== 'number' || x <= 0 || x > 1)) {
      errores.push(`${d}: "umbrales" deben ser números entre 0 y 1, por ejemplo [0.5, 0.8, 1].`);
    }
  });
  if (errores.length) return { ok: false, errores };
  return {
    ok: true,
    limites: lista.map((l) => ({
      id: l.id, ambito: l.ambito, medida: l.medida, periodo: l.periodo, tope: l.tope,
      umbrales: [...(l.umbrales ?? [1])].sort((a, b) => a - b), pausar: !!l.pausar,
    })),
  };
}

/** Inicio del periodo actual en hora local (calendario, no ventana móvil). */
export function inicioPeriodo(periodo, ahora) {
  const d = new Date(ahora);
  if (periodo === 'hora') d.setMinutes(0, 0, 0);
  else if (periodo === 'dia') d.setHours(0, 0, 0, 0);
  else { d.setDate(1); d.setHours(0, 0, 0, 0); }
  return d.getTime();
}

/** ¿El evento cae dentro del ámbito del límite? (el evento ya trae agente y region asignados) */
export function enAmbito(ambito, ev) {
  if (ambito === 'total') return true;
  const [tipo, valor] = ambito.split(':');
  if (tipo === 'region') return ev.region === valor;
  if (tipo === 'agente') return ev.agente === valor;
  if (tipo === 'proveedor') return ev.proveedor === valor;
  if (tipo === 'proyecto') return (ev.proyecto ?? 'Sin proyecto') === ambito.slice('proyecto:'.length);
  return false;
}

/**
 * Uso actual de cada límite, y quién gastó más dentro de él (animal + modelo + proyecto).
 * `silencios` = { [idLimite]: { hasta, recordar } }: un límite silenciado no avisa ni pausa hasta esa hora.
 */
export function estadoLimites(eventos, limites, ahora, silencios = {}) {
  return limites.map((l) => {
    const desde = inicioPeriodo(l.periodo, ahora);
    let uso = 0;
    const quienes = new Map();
    for (const ev of eventos) {
      // Los eventos de prueba (npm run simular) nunca gastan presupuesto real.
      if (ev.prueba || ev.ts < desde || !enAmbito(l.ambito, ev)) continue;
      const x = l.medida === 'usd' ? ev.coste.usd : ev.tokens_in + ev.tokens_out;
      uso += x;
      const k = `${ev.agente}|${ev.modelo}|${ev.proyecto ?? ''}`;
      quienes.set(k, (quienes.get(k) ?? 0) + x);
    }
    let principal = null;
    for (const [k, v] of quienes) if (!principal || v > principal.uso) {
      const [agente, modelo, proyecto] = k.split('|');
      principal = { agente, modelo, proyecto: proyecto || null, uso: v };
    }
    const s = silencios[l.id];
    return { limite: l, desde, uso, fraccion: uso / l.tope, principal, silenciado: s && s.hasta > ahora ? s.hasta : null };
  });
}

/**
 * Devuelve las alertas nuevas (umbrales cruzados que aún no se avisaron en este periodo), una por límite como máximo.
 * `avisados` es un Set que se modifica para no repetir avisos. `nombres` traduce el id del animal a su nombre.
 */
export function nuevasAlertas(estado, avisados, ahora, { nombres = {} } = {}) {
  const salida = [];
  for (const { limite: l, desde, uso, fraccion, principal, silenciado } of estado) {
    if (silenciado) continue;
    // Si un salto grande cruza varios umbrales a la vez, se avisa solo el más alto.
    let u = null;
    for (const x of l.umbrales) {
      if (fraccion < x) continue;
      const clave = `${l.id}|${desde}|${x}`;
      if (avisados.has(clave)) continue;
      avisados.add(clave);
      u = x;
    }
    if (u !== null) {
      const quien = principal ? { ...principal, nombre: nombres[principal.agente] ?? principal.agente } : null;
      salida.push({
        ts: ahora, limite: l.id, ambito: l.ambito, medida: l.medida, periodo: l.periodo,
        umbral: u, uso, tope: l.tope, nivel: u >= 1 ? 'tope' : u >= 0.8 ? 'alto' : 'aviso',
        pausa: u >= 1 && l.pausar, quien, paso: pasoSugerido(l),
        mensaje: mensajeAlerta(l, u, uso, quien, nombres),
      });
    }
  }
  return salida;
}

/** Cuánto subir un límite con un clic: $1 si es chico, si no una cuarta parte (redondeada). */
export function pasoSugerido(l) {
  if (l.medida === 'tokens') return Math.max(10_000, Math.round(l.tope * 0.25 / 10_000) * 10_000);
  return l.tope <= 5 ? 1 : Math.max(1, Math.round(l.tope * 0.25));
}

/** Límites que ya llegaron al tope y piden pausar. */
export function limitesEnPausa(estado) {
  return estado.filter((e) => e.limite.pausar && e.fraccion >= 1 && !e.silenciado).map((e) => e.limite);
}

/** ¿Puede trabajar este agente / proveedor ahora? */
export function permiso(estado, { agente, region, proveedor }) {
  const ev = { agente, region, proveedor };
  for (const l of limitesEnPausa(estado)) {
    if (enAmbito(l.ambito, ev)) {
      return { permitido: false, motivo: `Límite "${l.id}" alcanzado (${l.ambito}, por ${l.periodo}).` };
    }
  }
  return { permitido: true, motivo: null };
}

const NOMBRE_PERIODO = { hora: 'esta hora', dia: 'hoy', mes: 'este mes' };

/** Nombre de un ámbito para leerlo en una frase. */
export function nombreAmbito(ambito, nombres = {}) {
  if (ambito === 'total') return 'Tu gasto total';
  const [tipo] = ambito.split(':');
  const valor = ambito.slice(tipo.length + 1);
  if (tipo === 'agente') return nombres[valor] ?? valor;
  if (tipo === 'region') return `La ${valor}`;
  if (tipo === 'proyecto') return `El proyecto ${valor}`;
  return `La IA de ${valor}`;
}

function mensajeAlerta(l, u, uso, quien, nombres) {
  const sujeto = nombreAmbito(l.ambito, nombres);
  const cuanto = l.medida === 'usd'
    ? `$${uso.toFixed(4)} de $${l.tope}`
    : `${Math.round(uso).toLocaleString('es-PE')} de ${l.tope.toLocaleString('es-PE')} tokens`;
  let culpa = '';
  if (quien && quien.uso > 0) {
    const parte = l.medida === 'usd' ? `$${quien.uso.toFixed(4)}` : `${Math.round(quien.uso).toLocaleString('es-PE')} tokens`;
    const enProyecto = quien.proyecto && !l.ambito.startsWith('proyecto:') ? ` en ${quien.proyecto}` : '';
    culpa = ` Lo que más gastó: ${quien.nombre} (${quien.modelo})${enProyecto}, ${parte}.`;
  }
  if (u >= 1) return `${sujeto} llegó a su límite ${NOMBRE_PERIODO[l.periodo]}: ${cuanto}.${culpa}${l.pausar ? ' Las tareas del mapa quedan en pausa.' : ''}`;
  return `${sujeto} ya usó el ${Math.round(u * 100)}% de su límite ${NOMBRE_PERIODO[l.periodo]}: ${cuanto}.${culpa}`;
}
