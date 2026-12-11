// El núcleo: recibe eventos, los asigna a un animal, calcula coste y evalúa límites.
// No sabe nada de HTTP ni de disco, por eso se puede probar entero sin levantar el servidor.

import { validarEvento } from './eventos.js';
import { calcularCoste, buscarTarifa, redondear } from './costes.js';
import { estadoLimites, nuevasAlertas, permiso, validarLimites, inicioPeriodo } from './alertas.js';

const MAX_EN_MEMORIA = 50_000;

/**
 * El mismo modelo puede llegar con dos nombres: Groq lo llama "openai/gpt-oss-120b" y otros
 * "gpt-oss-120b". Para agrupar (mismo animal, una sola fila en Costes) se usa este nombre.
 */
export function modeloCanonico(modelo) {
  return String(modelo ?? '').trim().toLowerCase().replace(/^openai\/(?=gpt-oss)/, '');
}

export class Sistema {
  constructor({ agentes, proveedores, tarifas, limites, reglas = [], equipo = [], reloj = Date.now }) {
    this.reglas = reglas;
    // Tu equipo: qué animal es qué modelo. Solo estos aparecen en el mapa con datos reales.
    // [{ agente, modelo, auto }]  auto=true: entró solo porque un proyecto usó ese modelo.
    this.equipo = [];
    this.alCambiarEquipo = () => {};
    this.agentes = agentes;
    this.ids = agentes.map((a) => a.id);
    this.regionDe = Object.fromEntries(agentes.map((a) => [a.id, a.region]));
    this.proveedores = proveedores;
    this.tarifas = tarifas;
    this.reloj = reloj;
    this.eventos = [];
    this.alertas = [];
    this.avisados = new Set();
    this.n = 0;
    this.corregidos = 0; // costes guardados que se rehicieron porque usaban una tarifa menos específica que la vigente ese día
    // Límites silenciados con «Posponer» o «Ignorar hoy»: { [id]: { hasta, recordar } }
    this.silencios = {};
    this.porRecordar = new Set(); // límites pospuestos cuyo plazo venció: su próxima alerta es un recordatorio
    this.alCambiarLimites = () => {};
    this.nombres = Object.fromEntries(agentes.map((a) => [a.id, a.nombre ?? a.id]));
    this.ponerLimites(limites);
    for (const e of equipo) this.agregarAlEquipo(e.agente, e.modelo, { auto: !!e.auto, avisar: false });
  }

  /* ---------- Equipo ---------- */

  /** El animal del equipo cuyo modelo encaja con este (exacto, o "claude-sonnet" para cualquier Sonnet). */
  delEquipo(modelo) {
    const m = modeloCanonico(modelo);
    let mejor = null, largo = -1;
    for (const e of this.equipo) {
      const em = modeloCanonico(e.modelo);
      if ((m === em || m.startsWith(em)) && em.length > largo) { mejor = e; largo = em.length; }
    }
    return mejor;
  }

  agregarAlEquipo(agente, modelo, { auto = false, avisar = true } = {}) {
    if (!this.ids.includes(agente)) return { ok: false, errores: [`El animal "${agente}" no existe.`] };
    if (!esModelo(modelo)) return { ok: false, errores: ['Escribe un nombre de modelo válido, por ejemplo claude-sonnet-4-5 o gpt-4o-mini.'] };
    if (this.equipo.some((e) => e.agente === agente)) return { ok: false, errores: ['Ese animal ya está en tu equipo.'] };
    this.equipo.push({ agente, modelo: modelo.trim(), auto });
    if (avisar) this.alCambiarEquipo();
    return { ok: true };
  }

  cambiarModelo(agente, modelo) {
    const e = this.equipo.find((x) => x.agente === agente);
    if (!e) return { ok: false, errores: ['Ese animal no está en tu equipo.'] };
    if (!esModelo(modelo)) return { ok: false, errores: ['Escribe un nombre de modelo válido.'] };
    e.modelo = modelo.trim(); e.auto = false;
    this.alCambiarEquipo();
    return { ok: true };
  }

  quitarDelEquipo(agente) {
    const antes = this.equipo.length;
    this.equipo = this.equipo.filter((e) => e.agente !== agente);
    if (this.equipo.length === antes) return { ok: false, errores: ['Ese animal no está en tu equipo.'] };
    this.alCambiarEquipo();
    return { ok: true };
  }

  /** Tras borrar eventos: se van los animales que entraron solos y ya no tienen nada. Los que agregaste tú se quedan. */
  podarEquipo() {
    const conDatos = new Set(this.eventos.map((e) => e.agente));
    const antes = this.equipo.length;
    this.equipo = this.equipo.filter((e) => !e.auto || conDatos.has(e.agente));
    if (this.equipo.length !== antes) this.alCambiarEquipo();
  }

  /** Para cuando no hay equipo guardado: arma uno con lo que ya tienen los eventos. */
  equipoDesdeEventos() {
    for (let i = this.eventos.length - 1; i >= 0; i--) {
      const ev = this.eventos[i];
      if (!this.equipo.some((e) => e.agente === ev.agente)) this.equipo.push({ agente: ev.agente, modelo: ev.modelo, auto: true });
    }
  }

  ponerLimites(lista, { avisar = false } = {}) {
    const r = validarLimites(lista);
    if (!r.ok) return r;
    // Un límite que no cambió conserva lo ya avisado; uno nuevo o cambiado avisa desde cero.
    const firma = (l) => JSON.stringify([l.ambito, l.medida, l.periodo, l.tope, l.umbrales]);
    const antes = new Map((this.limites ?? []).map((l) => [l.id, firma(l)]));
    const iguales = new Set(r.limites.filter((l) => antes.get(l.id) === firma(l)).map((l) => l.id));
    this.avisados = new Set([...this.avisados].filter((k) => iguales.has(k.split('|')[0])));
    const ids = new Set(r.limites.map((l) => l.id));
    for (const id of Object.keys(this.silencios)) if (!ids.has(id) || !iguales.has(id)) delete this.silencios[id];
    this.limites = r.limites;
    if (avisar) this.alCambiarLimites();
    return r;
  }

  /* ---------- Las tres respuestas a una alerta ---------- */

  /** «Subir el límite»: nuevo tope. Lo ya cruzado no vuelve a avisar; avisa de nuevo al acercarse al tope nuevo. */
  subirLimite(id, tope) {
    const l = this.limites.find((x) => x.id === id);
    if (!l) return { ok: false, errores: ['Ese límite no existe.'] };
    if (typeof tope !== 'number' || !Number.isFinite(tope) || tope <= 0 || tope > 1e9) return { ok: false, errores: ['El nuevo tope debe ser un número mayor que 0.'] };
    l.tope = tope;
    delete this.silencios[id];
    this.avisados = new Set([...this.avisados].filter((k) => k.split('|')[0] !== id));
    nuevasAlertas(this.estado().filter((e) => e.limite.id === id), this.avisados, this.reloj());
    this.alCambiarLimites();
    return { ok: true, limite: l };
  }

  /** «Posponer»: sin avisos ni pausa por un rato; si al volver sigues pasado, avisa otra vez. */
  posponerLimite(id, minutos = 60) {
    if (!this.limites.some((x) => x.id === id)) return { ok: false, errores: ['Ese límite no existe.'] };
    if (!Number.isInteger(minutos) || minutos < 1 || minutos > 24 * 60) return { ok: false, errores: ['Pospón entre 1 minuto y 24 horas.'] };
    this.silencios[id] = { hasta: this.reloj() + minutos * 60_000, recordar: true };
    this.alCambiarLimites();
    return { ok: true, hasta: this.silencios[id].hasta };
  }

  /** «Ignorar hoy»: sin avisos ni pausa hasta la medianoche. */
  ignorarLimite(id) {
    if (!this.limites.some((x) => x.id === id)) return { ok: false, errores: ['Ese límite no existe.'] };
    const manana = inicioPeriodo('dia', this.reloj()) + 24 * 3600_000;
    this.silencios[id] = { hasta: manana, recordar: false };
    this.alCambiarLimites();
    return { ok: true, hasta: manana };
  }

  /** Vuelve a avisar los límites cuyo «Posponer» ya venció. */
  revisarSilencios(ahora = this.reloj()) {
    let cambio = false;
    for (const [id, s] of Object.entries(this.silencios)) {
      if (s.hasta > ahora) continue;
      delete this.silencios[id]; cambio = true;
      if (s.recordar) { this.avisados = new Set([...this.avisados].filter((k) => k.split('|')[0] !== id)); this.porRecordar.add(id); }
    }
    if (cambio) this.alCambiarLimites();
  }

  estado(ahora = this.reloj()) { return estadoLimites(this.eventos, this.limites, ahora, this.silencios); }

  /* ---------- Tarifas ---------- */

  /**
   * Cambia las tarifas. Lo ya cobrado NO se toca (cada gasto queda con el precio de su día);
   * solo se completan las llamadas que no tenían tarifa. Devuelve cuántas se completaron.
   */
  ponerTarifas(tarifas) {
    this.tarifas = tarifas;
    let n = 0;
    for (const ev of this.eventos) {
      if (ev.coste.origen !== 'sin_tarifa') continue;
      const c = calcularCoste(ev, tarifas);
      if (c.origen !== 'sin_tarifa') { ev.coste = c; n++; }
    }
    return n;
  }

  /** Modelos usados que no tienen tarifa, o que caen en una regla de respaldo (aproximada). */
  modelosSinPrecio() {
    const sin = new Map(), aprox = new Map();
    for (const ev of this.eventos) {
      if (ev.prueba) continue;
      if (ev.coste.origen === 'sin_tarifa') sin.set(ev.modelo, (sin.get(ev.modelo) ?? 0) + 1);
      else if (ev.coste.origen === 'tarifa' && !ev.coste.tarifa_verificada) aprox.set(ev.modelo, (aprox.get(ev.modelo) ?? 0) + 1);
    }
    return { sin_tarifa: [...sin].map(([modelo, llamadas]) => ({ modelo, llamadas })),
             aproximados: [...aprox].map(([modelo, llamadas]) => ({ modelo, llamadas })) };
  }

  /* ---------- Gasto por mes ---------- */

  /** Gasto agrupado por mes (hora local), sin pruebas. El último mes trae además el detalle por día. */
  /**
   * Trabajos completos: llamadas que comparten un mismo `flujo` (por ejemplo, un animal hace la página y otro la mejora).
   * Solo cuentan los que tienen 2 llamadas o más; una llamada suelta no es un trabajo.
   */
  flujos() {
    const g = new Map();
    for (const ev of this.eventos) {
      if (ev.prueba || !ev.flujo) continue;
      const f = g.get(ev.flujo) ?? { id: ev.flujo, titulo: ev.tarea || ev.flujo, usd: 0, tokens: 0, llamadas: 0, errores: 0, animales: [], desde: ev.ts, hasta: ev.ts };
      g.set(ev.flujo, f);
      if (ev.ts < f.desde) { f.desde = ev.ts; f.titulo = ev.tarea || f.titulo; }
      f.hasta = Math.max(f.hasta, ev.ts);
      f.usd += ev.coste.usd; f.tokens += ev.tokens_in + ev.tokens_out; f.llamadas++; if (ev.error) f.errores++;
      if (!f.animales.includes(ev.agente)) f.animales.push(ev.agente);
    }
    return [...g.values()].filter((f) => f.llamadas >= 2).map((f) => ({ ...f, usd: redondear(f.usd) })).sort((a, b) => b.hasta - a.hasta);
  }

  porMes() {
    const meses = new Map();
    const lista = this.flujos(), multi = new Set(lista.map((f) => f.id)), nombresFlujo = new Map(), usados = new Set();
    for (const f of lista) { let k = f.titulo; if (usados.has(k)) k = `${k} · ${f.id.slice(-4)}`; usados.add(k); nombresFlujo.set(f.id, k); }
    for (const ev of this.eventos) {
      if (ev.prueba) continue;
      const d = new Date(ev.ts);
      const mes = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const m = meses.get(mes) ?? { mes, usd: 0, tokens: 0, llamadas: 0, errores: 0, por_agente: {}, por_proyecto: {}, por_modelo: {}, por_flujo: {}, por_dia: {} };
      meses.set(mes, m);
      const u = ev.coste.usd;
      m.usd += u; m.tokens += ev.tokens_in + ev.tokens_out; m.llamadas++; if (ev.error) m.errores++;
      m.por_agente[ev.agente] = (m.por_agente[ev.agente] ?? 0) + u;
      const p = ev.proyecto ?? 'Sin proyecto';
      m.por_proyecto[p] = (m.por_proyecto[p] ?? 0) + u;
      const mk = modeloCanonico(ev.modelo);
      m.por_modelo[mk] = (m.por_modelo[mk] ?? 0) + u;
      if (ev.flujo && multi.has(ev.flujo)) { const k = nombresFlujo.get(ev.flujo); m.por_flujo[k] = (m.por_flujo[k] ?? 0) + u; }
      m.por_dia[d.getDate()] = (m.por_dia[d.getDate()] ?? 0) + u;
    }
    const red = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, redondear(v)]).sort((a, b) => b[1] - a[1]));
    return [...meses.values()].sort((a, b) => b.mes.localeCompare(a.mes)).map((m) => ({
      ...m, usd: redondear(m.usd), por_agente: red(m.por_agente), por_proyecto: red(m.por_proyecto), por_modelo: red(m.por_modelo), por_flujo: red(m.por_flujo),
      por_dia: Object.fromEntries(Object.entries(m.por_dia).map(([k, v]) => [k, redondear(v)])),
    }));
  }

  /**
   * Borra eventos. Con soloPrueba=true borra solo los del simulador y deja los reales.
   * Devuelve cuántos borró.
   */
  borrar({ soloPrueba = false } = {}) {
    const antes = this.eventos.length;
    this.eventos = soloPrueba ? this.eventos.filter((e) => !e.prueba) : [];
    this.alertas = [];
    this.avisados = new Set();
    this.sincronizarAvisos(); // lo que queda no vuelve a avisar umbrales ya cruzados
    return antes - this.eventos.length;
  }

  /**
   * Elige el animal. Cada animal representa un modelo:
   *  1. si el evento pide un agente, ese;
   *  2. si una regla de config/agentes.json coincide con el modelo, la del patrón más largo;
   *  3. si no, un animal fijo de la región del proveedor, elegido por el nombre del modelo
   *     (así el mismo modelo cae siempre en el mismo animal).
   */
  asignar(ev, { soloMirar = false } = {}) {
    if (ev.agente) return ev.agente;
    // 1. El animal de tu equipo que tiene ese modelo.
    const suyo = this.delEquipo(ev.modelo);
    if (suyo) return suyo.agente;
    // 2. Un modelo nuevo: entra un animal libre (el de la regla, o uno de la región de su proveedor).
    const m = modeloCanonico(ev.modelo);
    const libres = new Set(this.ids.filter((id) => !this.equipo.some((e) => e.agente === id)));
    let mejor = null;
    for (const r of this.reglas) {
      const pat = r.patron.toLowerCase();
      if (m.includes(pat) && this.ids.includes(r.agente) && (!mejor || pat.length > mejor.patron.length)) mejor = r;
    }
    const region = this.proveedores[ev.proveedor];
    const grupo = region ? this.agentes.filter((a) => a.region === region) : this.agentes;
    let elegido = mejor && libres.has(mejor.agente) ? mejor.agente : null;
    if (!elegido) elegido = this.animalLibre(m, grupo, libres);
    if (elegido) {
      if (!soloMirar) this.agregarAlEquipo(elegido, ev.modelo, { auto: true });
      return elegido;
    }
    // 3. Todos los animales ya están ocupados: comparte con uno de su región (siempre el mismo).
    if (mejor) return mejor.agente;
    return grupo[hash(m) % grupo.length].id;
  }

  /** Animales que una regla guarda para un modelo (el Pelícano para Haiku, por ejemplo). */
  reservados() { return new Set(this.reglas.map((r) => r.agente)); }

  /**
   * Un animal libre para un modelo sin regla. Primero los que no están guardados para otro modelo:
   * así un Llama no se queda con el Pelícano de Haiku. Siempre el mismo para el mismo modelo.
   */
  animalLibre(m, grupo, libres) {
    const res = this.reservados();
    const opciones = [
      grupo.filter((a) => libres.has(a.id) && !res.has(a.id)),
      this.agentes.filter((a) => libres.has(a.id) && !res.has(a.id)),
      grupo.filter((a) => libres.has(a.id)),
      this.agentes.filter((a) => libres.has(a.id)),
    ];
    const pool = opciones.find((o) => o.length);
    return pool ? pool[hash(m) % pool.length].id : null;
  }

  /**
   * Arregla animales que entraron solos a un lugar guardado para otro modelo (pasaba antes de la v1.7.4).
   * Mueve el animal del equipo y sus llamadas a uno libre. Devuelve cuántos movió.
   */
  reubicarAutos() {
    const res = this.reservados();
    let movidos = 0;
    for (const e of this.equipo) {
      if (!e.auto || !res.has(e.agente)) continue;
      const m = e.modelo.toLowerCase();
      if (this.reglas.some((r) => r.agente === e.agente && m.includes(r.patron.toLowerCase()))) continue;
      const libres = new Set(this.ids.filter((id) => !this.equipo.some((x) => x.agente === id) && !res.has(id)));
      const nuevo = this.animalLibre(m, this.agentes, libres);
      if (!nuevo) continue;
      for (const ev of this.eventos) if (ev.agente === e.agente && modeloCanonico(ev.modelo) === modeloCanonico(m)) ev.agente = nuevo;
      e.agente = nuevo; movidos++;
    }
    return movidos;
  }

  /** Registra un evento crudo. Devuelve lo mismo que responde POST /evento. */
  registrar(crudo, { restaurando = false, coste = null } = {}) {
    const ahora = this.reloj();
    const v = validarEvento(crudo, { ids: this.ids, ahora });
    if (!v.ok) return v;

    const ev = v.evento;
    ev.id = ++this.n;
    ev.agente = this.asignar(ev, { soloMirar: restaurando });
    ev.region = this.regionDe[ev.agente];
    // Al restaurar se respeta el coste guardado el día del evento: cambiar tarifas no reescribe el pasado.
    // Solo se recalcula si ese día no había tarifa.
    let guardado = coste && typeof coste.usd === 'number' && coste.origen !== 'sin_tarifa';
    // Excepción: si se cobró con una regla más general (p. ej. «gemini-3.5-flash» para un «…-flash-lite») y ya existe
    // una más específica que regía ese mismo día, el coste guardado era un error de emparejado: se rehace una vez.
    if (guardado && coste.origen === 'tarifa' && coste.tarifa) {
      const t = buscarTarifa(ev.modelo, this.tarifas, { ts: ev.ts, proveedor: ev.proveedor });
      if (t && t.patron !== coste.tarifa && t.patron.length > coste.tarifa.length) { guardado = false; this.corregidos++; }
    }
    ev.coste = guardado ? { ...coste } : calcularCoste(ev, this.tarifas);
    this.eventos.push(ev);
    if (this.eventos.length > MAX_EN_MEMORIA) this.eventos.splice(0, this.eventos.length - MAX_EN_MEMORIA);

    // Al restaurar no se evalúa evento por evento (sería lento); se llama a sincronizarAvisos() al final.
    if (restaurando) return { ok: true, evento: ev, alertas: [], permiso: null };

    this.revisarSilencios(ahora);
    const estado = this.estado(ahora);
    const alertas = nuevasAlertas(estado, this.avisados, ahora, { nombres: this.nombres });
    for (const a of alertas) if (this.porRecordar.delete(a.limite)) { a.recordatorio = true; a.mensaje = `Recordatorio: ${a.mensaje}`; }
    this.alertas.push(...alertas);
    if (this.alertas.length > 200) this.alertas.splice(0, this.alertas.length - 200);

    return { ok: true, evento: ev, alertas, permiso: this.permiso(ev.agente, ev.proveedor, estado) };
  }

  /** Marca como ya avisados los umbrales cruzados por eventos viejos, para no repetir alertas al reiniciar. */
  sincronizarAvisos() {
    nuevasAlertas(this.estado(), this.avisados, this.reloj());
  }

  permiso(agente, proveedor, estado = this.estado()) {
    return permiso(estado, { agente, region: this.regionDe[agente], proveedor });
  }

  /** Resumen para el panel de costes. Separa siempre lo medido de lo aproximado. */
  resumen() {
    const r = { eventos: 0, errores: 0, tokens_in: 0, tokens_out: 0,
                usd: { medido: 0, aproximado: 0, total: 0 }, sin_tarifa: 0,
                por_agente: {}, por_proveedor: {}, por_proyecto: {}, proyectos: {} };
    for (const ev of this.eventos) {
      r.eventos++; if (ev.error) r.errores++;
      r.tokens_in += ev.tokens_in; r.tokens_out += ev.tokens_out;
      r.usd[ev.coste.clase] += ev.coste.usd;
      if (ev.coste.origen === 'sin_tarifa') r.sin_tarifa++;
      const a = (r.por_agente[ev.agente] ??= { eventos: 0, errores: 0, tokens: 0, usd: 0, lat_total: 0, lat_n: 0, por_proyecto: {}, modelos: {} });
      const proy = ev.proyecto ?? 'Sin proyecto';
      a.por_proyecto[proy] = redondear((a.por_proyecto[proy] ?? 0) + ev.coste.usd);
      a.modelos[modeloCanonico(ev.modelo)] = true;
      r.por_proyecto[proy] = redondear((r.por_proyecto[proy] ?? 0) + ev.coste.usd);
      const pd = (r.proyectos[proy] ??= { modelos: {}, llamadas: 0, errores: 0, usd: 0, ultima: 0 });
      pd.modelos[modeloCanonico(ev.modelo)] = (pd.modelos[modeloCanonico(ev.modelo)] ?? 0) + 1; pd.llamadas++; if (ev.error) pd.errores++;
      pd.usd = redondear(pd.usd + ev.coste.usd); pd.ultima = Math.max(pd.ultima, ev.ts);
      a.eventos++; if (ev.error) a.errores++; a.tokens += ev.tokens_in + ev.tokens_out; a.usd += ev.coste.usd;
      if (ev.latencia_ms !== null) { a.lat_total += ev.latencia_ms; a.lat_n++; }
      r.por_proveedor[ev.proveedor] = redondear((r.por_proveedor[ev.proveedor] ?? 0) + ev.coste.usd);
    }
    r.usd.medido = redondear(r.usd.medido);
    r.usd.aproximado = redondear(r.usd.aproximado);
    r.usd.total = redondear(r.usd.medido + r.usd.aproximado);
    for (const a of Object.values(r.por_agente)) {
      a.usd = redondear(a.usd);
      a.latencia_media_ms = a.lat_n ? Math.round(a.lat_total / a.lat_n) : null;
      a.modelos = Object.keys(a.modelos);
      delete a.lat_total; delete a.lat_n;
    }
    r.limites = this.estado()
      .map(({ limite, uso, fraccion, silenciado, principal }) => ({ ...limite, uso: redondear(uso), fraccion: redondear(fraccion), silenciado,
        principal: principal ? { ...principal, uso: redondear(principal.uso), nombre: this.nombres[principal.agente] ?? principal.agente } : null }));
    return r;
  }
}

const COLUMNAS = ['id', 'ts', 'fecha', 'agente', 'region', 'proveedor', 'modelo', 'proyecto', 'tarea', 'tokens_in', 'tokens_out',
  'latencia_ms', 'error', 'fuente', 'confianza', 'usd', 'clase', 'origen_coste', 'tarifa_verificada', 'prueba'];

/** CSV listo para Excel o Power BI. */
export function aCSV(eventos) {
  const celda = (v) => {
    if (v === undefined || v === null) return '';
    const s = String(v);
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const filas = eventos.map((e) => [e.id, e.ts, new Date(e.ts).toISOString(), e.agente, e.region, e.proveedor, e.modelo,
    e.proyecto, e.tarea, e.tokens_in, e.tokens_out, e.latencia_ms, e.error, e.fuente, e.confianza, e.coste.usd, e.coste.clase,
    e.coste.origen, e.coste.tarifa_verificada, e.prueba].map(celda).join(','));
  return [COLUMNAS.join(','), ...filas].join('\n') + '\n';
}

/** Nombre de modelo razonable: letras, números y . _ - : / (nada de espacios ni símbolos raros). */
function esModelo(m) {
  return typeof m === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,79}$/.test(m.trim());
}

// Hash simple y estable (FNV-1a) para repartir modelos sin regla.
function hash(texto) {
  let h = 2166136261;
  for (let i = 0; i < texto.length; i++) { h ^= texto.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
