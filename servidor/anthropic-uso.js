// Conexión con la API de uso de Anthropic.
//
// Con una llave de administrador, el mapa pregunta cada minuto cuántos tokens gastó cada modelo
// en cada llave (proyecto) y los convierte en eventos. Tus proyectos no se tocan: basta con que
// cada uno use su propia llave de API, con el nombre del proyecto.
//
// Reglas para no contar dos veces:
//  - Anthropic puede corregir un minuto ya informado. Por eso se guarda lo ya importado de cada
//    (minuto, modelo, llave) y solo se registra la diferencia.
//  - Las tareas que das desde el mapa ya se registraron al momento. Cuando aparecen en el reporte,
//    se descuentan de un "saldo" por modelo para la llave del propio mapa.

import fs from 'node:fs';

const BASE = 'https://api.anthropic.com/v1/organizations';
const VERSION = '2023-06-01';
const NOMBRES_CADA_MS = 10 * 60_000;

const ceros = () => ({ in: 0, out: 0, cr: 0, c5: 0, c1: 0 });

export class ConexionAnthropic {
  /**
   * @param {object} o
   * @param {string} o.claveAdmin     sk-ant-admin01-...
   * @param {string} [o.claveMapa]    ANTHROPIC_API_KEY del mapa, para reconocer su llave en el reporte
   * @param {string[]} [o.excluir]    ids de llaves que no se importan
   * @param {(crudo:object)=>object} o.registrar  función que registra un evento (Sistema.registrar)
   * @param {string|null} [o.archivoEstado]
   */
  constructor({ claveAdmin, claveMapa = '', excluir = [], registrar, archivoEstado = null, fetchFn = fetch, reloj = Date.now, base = BASE }) {
    this.base = base.replace(/\/$/, '');
    this.claveAdmin = claveAdmin;
    this.claveMapa = claveMapa;
    this.excluir = new Set(excluir);
    this.registrar = registrar;
    this.archivoEstado = archivoEstado;
    this.fetch = fetchFn;
    this.reloj = reloj;
    this.nombres = {};        // apikey_... → nombre que le pusiste en la consola
    this.nombresEn = 0;
    this.llaveMapa = null;    // id de la llave que usa el propio mapa
    this.visto = {};          // "minuto|modelo|llave" → tokens ya importados
    this.saldo = {};          // "llave|modelo" → tokens ya registrados en vivo que aún no llegan en el reporte
    this.pistas = {};         // apikey_... → pista visible de la llave ("sk-ant-api03-R2D...igAA")
    this.estado = { activa: true, ultima_lectura: null, error: null, importados: 0 };
    this.cargarEstado();
  }

  /** Lo que se puede mostrar en el mapa. Nunca incluye llaves. */
  info() {
    return { ...this.estado, proyectos: Object.values(this.nombres).sort(), llave_del_mapa: this.llaveMapa ? this.nombres[this.llaveMapa] ?? this.llaveMapa : null };
  }

  /** Id de la llave (apikey_...) a partir de la llave secreta, usando las pistas de Anthropic. */
  idDeClave(clave) {
    if (!clave) return null;
    for (const [id, h] of Object.entries(this.pistas)) if (coincide(clave, h)) return id;
    return null;
  }

  /** Nombre del proyecto de una llave secreta, si Anthropic la conoce. */
  nombreDeClave(clave) { const id = this.idDeClave(clave); return id ? this.nombres[id] ?? null : null; }

  /**
   * Una llamada que el mapa ya registró en vivo (tarea del mapa o intermediario).
   * Queda en el saldo para no contarla de nuevo cuando llegue en el reporte de Anthropic.
   */
  anotarLlamada(ev, clave) {
    const s = (this.saldo[`${this.idDeClave(clave) ?? '?'}|${ev.modelo}`] ??= ceros());
    s.in += ev.tokens_in; s.out += ev.tokens_out;
    s.cr += ev.cache_lectura ?? 0; s.c5 += ev.cache_escritura_5m ?? 0; s.c1 += ev.cache_escritura_1h ?? 0;
    this.guardarEstado();
  }

  anotarTareaDelMapa(ev) { this.anotarLlamada(ev, this.claveMapa); }

  async pedir(ruta) {
    let r;
    try {
      r = await this.fetch(`${this.base}${ruta}`, { headers: { 'x-api-key': this.claveAdmin, 'anthropic-version': VERSION }, signal: AbortSignal.timeout(30_000) });
    } catch {
      throw new Error('No pude conectar con Anthropic. ¿Tienes internet?');
    }
    if (r.status === 401 || r.status === 403) {
      throw new Error('Anthropic rechazó la llave de administrador. Revisa ANTHROPIC_ADMIN_KEY: tiene que empezar con sk-ant-admin y ser de una organización.');
    }
    if (!r.ok) throw new Error(`Anthropic respondió ${r.status}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
    return r.json();
  }

  /** Nombres de las llaves (proyectos) y cuál es la del mapa. */
  async actualizarNombres() {
    const nombres = {};
    let despues = null, hint = {};
    do {
      const q = new URLSearchParams({ limit: '1000' });
      if (despues) q.set('after_id', despues);
      const d = await this.pedir(`/api_keys?${q}`);
      for (const k of d.data ?? []) { nombres[k.id] = k.name || k.id; if (k.partial_key_hint) hint[k.id] = k.partial_key_hint; }
      despues = d.has_more ? d.last_id : null;
    } while (despues);
    this.nombres = nombres;
    this.pistas = hint;
    this.nombresEn = this.reloj();
    this.llaveMapa = null;
    if (this.claveMapa) {
      for (const [id, h] of Object.entries(hint)) if (coincide(this.claveMapa, h)) this.llaveMapa = id;
    }
  }

  /** Una lectura. Devuelve los resultados de registrar (eventos nuevos y alertas). */
  async leer() {
    const ahora = this.reloj();
    try {
      if (ahora - this.nombresEn > NOMBRES_CADA_MS) await this.actualizarNombres();

      // Desde el inicio de hoy (hora local): siempre menos de 1440 minutos, el máximo por página.
      const hoy = new Date(ahora); hoy.setHours(0, 0, 0, 0);
      const desde = hoy.getTime();
      const buckets = [];
      let pagina = null;
      do {
        const q = new URLSearchParams({ starting_at: new Date(desde).toISOString(), bucket_width: '1m', limit: '1440' });
        q.append('group_by[]', 'model'); q.append('group_by[]', 'api_key_id');
        if (pagina) q.set('page', pagina);
        const d = await this.pedir(`/usage_report/messages?${q}`);
        buckets.push(...(d.data ?? []));
        pagina = d.has_more ? d.next_page : null;
      } while (pagina);

      const salidas = [];
      for (const b of buckets) {
        const ts = Date.parse(b.starting_at);
        for (const r of b.results ?? []) {
          if (!r.model) continue;
          const llave = r.api_key_id ?? 'consola';
          if (this.excluir.has(llave)) continue;
          const nuevo = {
            cr: r.cache_read_input_tokens ?? 0,
            c5: r.cache_creation?.ephemeral_5m_input_tokens ?? 0,
            c1: r.cache_creation?.ephemeral_1h_input_tokens ?? 0,
            out: r.output_tokens ?? 0,
          };
          nuevo.in = (r.uncached_input_tokens ?? 0) + nuevo.cr + nuevo.c5 + nuevo.c1;
          const clave = `${b.starting_at}|${r.model}|${llave}`;
          const antes = this.visto[clave] ?? ceros();
          const delta = {};
          for (const k of Object.keys(nuevo)) delta[k] = Math.max(0, nuevo[k] - antes[k]);
          this.visto[clave] = Object.fromEntries(Object.keys(nuevo).map((k) => [k, Math.max(nuevo[k], antes[k])]));

          // Lo que el mapa ya registró en vivo (tareas o intermediario) no se vuelve a contar.
          for (const id of [`${llave}|${r.model}`, `?|${r.model}`]) {
            const s = this.saldo[id];
            if (!s) continue;
            for (const k of Object.keys(delta)) { const usar = Math.min(s[k], delta[k]); s[k] -= usar; delta[k] -= usar; }
            if (Object.values(s).every((v) => v === 0)) delete this.saldo[id];
          }
          // La caché es parte de la entrada: nunca puede sumar más que ella.
          delta.cr = Math.min(delta.cr, delta.in); delta.c5 = Math.min(delta.c5, delta.in - delta.cr); delta.c1 = Math.min(delta.c1, delta.in - delta.cr - delta.c5);
          if (delta.in === 0 && delta.out === 0) continue;

          const proyecto = llave === 'consola' ? 'Consola de Anthropic' : (this.nombres[llave] ?? llave);
          const reg = this.registrar({
            modelo: r.model, proveedor: 'anthropic', proyecto, ts: Math.min(ts, ahora),
            tokens_in: delta.in, tokens_out: delta.out,
            cache_lectura: delta.cr, cache_escritura_5m: delta.c5, cache_escritura_1h: delta.c1,
            fuente: 'api', tarea: `Uso de ${proyecto}`.slice(0, 120),
          });
          if (reg.ok) { salidas.push(reg); this.estado.importados++; }
        }
      }

      // Se olvida lo de días anteriores: ya no vuelve a aparecer en la consulta.
      for (const k of Object.keys(this.visto)) if (Date.parse(k.split('|')[0]) < desde) delete this.visto[k];
      this.estado.ultima_lectura = ahora;
      this.estado.error = null;
      this.guardarEstado();
      return salidas;
    } catch (e) {
      this.estado.error = e.message;
      return [];
    }
  }

  cargarEstado() {
    if (!this.archivoEstado || !fs.existsSync(this.archivoEstado)) return;
    try {
      const d = JSON.parse(fs.readFileSync(this.archivoEstado, 'utf8'));
      this.visto = d.visto ?? {};
      this.saldo = d.saldo ?? {};
    } catch { /* archivo dañado: se empieza de cero */ }
  }

  guardarEstado() {
    if (!this.archivoEstado) return;
    try { fs.writeFileSync(this.archivoEstado, JSON.stringify({ visto: this.visto, saldo: this.saldo })); }
    catch (e) { console.error('No pude guardar el estado de Anthropic:', e.message); }
  }
}

/** ¿Esta llave coincide con la pista que muestra Anthropic ("sk-ant-api03-R2D...igAA")? */
export function coincide(clave, pista) {
  if (!clave || !pista || !pista.includes('...')) return false;
  const [ini, fin] = pista.split('...');
  return ini.length >= 8 && clave.startsWith(ini) && clave.endsWith(fin);
}
