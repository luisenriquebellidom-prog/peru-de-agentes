// Avisos de actividad al celular (además de los límites de gasto): tarea terminada, errores seguidos y resumen del día.
// Cada uno tiene su interruptor en el .env y se puede cambiar desde Conectar → Avisos.
//   AVISOS_ERRORES=0|1      (por defecto 1)  «NveritAI falló 3 veces seguidas» y «volvió a funcionar»
//   AVISOS_TAREAS=1         (por defecto 0)  «El Jaguar terminó (12 s, $0.004)»
//   AVISOS_TAREAS_TEXTO=1   (por defecto 0)  añade las primeras líneas de la respuesta (ese texto sale a tu canal de avisos)
//   AVISOS_RESUMEN=1        (por defecto 0)  un mensaje al día con gasto, animal más activo y errores
//   AVISOS_RESUMEN_HORA=21  (por defecto 21) hora local del resumen
// Nunca se manda el contenido de tus llamadas, solo la respuesta de una tarea del mapa y solo si activas AVISOS_TAREAS_TEXTO.

export const SEGUIDOS_AVISO = [3, 10]; // a cuántos errores seguidos se avisa

const usd = (n) => `$${n.toFixed(n > 0 && n < 0.01 ? 4 : 2)}`;
const claveDia = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** Opciones leídas del env en cada uso, así un cambio en el mapa vale al instante. */
export function opcionesNovedades(env) {
  const hora = Number(env.AVISOS_RESUMEN_HORA);
  return {
    errores: env.AVISOS_ERRORES !== '0',
    tareas: env.AVISOS_TAREAS === '1',
    tareas_texto: env.AVISOS_TAREAS_TEXTO === '1',
    resumen: env.AVISOS_RESUMEN === '1',
    resumen_hora: Number.isInteger(hora) && hora >= 0 && hora <= 23 ? hora : 21,
  };
}

/** Primeras líneas de una respuesta, cortas y sin saltos largos. */
export function extracto(texto, max = 280) {
  const t = String(texto ?? '').replace(/\r/g, '').split('\n').filter((l) => l.trim()).slice(0, 3).join('\n');
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/**
 * @param enviar  async (titulo, texto, nivel) → manda el mensaje a los canales; nunca debe lanzar
 * @param eventos () → lista de eventos en memoria
 */
export function crearNovedades({ env, enviar, nombres: nombresOFn = {}, eventos = () => [], reloj = () => new Date() }) {
  const nombresDe = () => (typeof nombresOFn === 'function' ? nombresOFn() : nombresOFn); // los animales pueden cambiar con el equipo
  const racha = new Map(); // clave → { n, avisado }
  const ahora0 = reloj();
  let ultimoResumen = ahora0.getHours() >= opcionesNovedades(env).resumen_hora ? claveDia(ahora0) : null;
  const nombreDe = (ev) => ev.proyecto || nombresDe()[ev.agente] || ev.modelo || 'Un proyecto';

  return {
    /** Llamar con cada evento registrado (también los fallidos). */
    evento(ev) {
      if (!ev || ev.prueba) return;
      const clave = ev.proyecto || ev.agente || ev.modelo;
      const r = racha.get(clave) ?? { n: 0, avisado: false };
      if (ev.error) {
        r.n++;
        racha.set(clave, r);
        if (opcionesNovedades(env).errores && SEGUIDOS_AVISO.includes(r.n)) {
          r.avisado = true;
          return enviar('Algo está fallando', `${nombreDe(ev)} falló ${r.n} veces seguidas (último modelo: ${ev.modelo}). Revisa la llave, el saldo o tu conexión.`, 'error');
        }
        return;
      }
      racha.delete(clave);
      if (r.avisado && opcionesNovedades(env).errores) return enviar('Volvió a funcionar', `${nombreDe(ev)} ya responde bien otra vez.`, 'recuperado');
    },

    /** Llamar cuando termina una tarea dada desde el mapa. */
    tarea({ agente, evento, respuesta }) {
      const o = opcionesNovedades(env);
      if (!o.tareas || !evento) return;
      const nombre = nombresDe()[agente] ?? agente;
      let texto = `${(evento.latencia_ms / 1000).toFixed(1)} s · ${usd(evento.coste?.usd ?? 0)} · ${evento.modelo}`;
      if (o.tareas_texto && respuesta) texto += `\n\n${extracto(respuesta)}`;
      return enviar(`${nombre} terminó la tarea`, texto, 'tarea');
    },

    /** Texto del resumen de un día (null si no hubo nada). */
    resumenDe(dia = reloj()) {
      const k = claveDia(dia);
      const hoy = eventos().filter((e) => !e.prueba && claveDia(new Date(e.ts)) === k);
      if (!hoy.length) return null;
      const gasto = hoy.reduce((s, e) => s + (e.coste?.usd ?? 0), 0);
      const errores = hoy.filter((e) => e.error).length;
      const porAgente = new Map();
      for (const e of hoy) { const a = porAgente.get(e.agente) ?? { n: 0, usd: 0 }; a.n++; a.usd += e.coste?.usd ?? 0; porAgente.set(e.agente, a); }
      const [topId, top] = [...porAgente.entries()].sort((a, b) => b[1].n - a[1].n)[0];
      return `Gastaste ${usd(gasto)} en ${hoy.length} llamadas.\nEl que más trabajó: ${nombresDe()[topId] ?? topId} (${top.n} llamadas, ${usd(top.usd)}).\nErrores: ${errores}.`;
    },

    /** Llamar cada minuto: manda el resumen una vez al día, a la hora elegida. */
    tick() {
      const o = opcionesNovedades(env);
      if (!o.resumen) return;
      const ahora = reloj();
      if (ahora.getHours() < o.resumen_hora || ultimoResumen === claveDia(ahora)) return;
      ultimoResumen = claveDia(ahora);
      const t = this.resumenDe(ahora);
      if (t) return enviar('Resumen del día', t, 'resumen');
    },
  };
}
