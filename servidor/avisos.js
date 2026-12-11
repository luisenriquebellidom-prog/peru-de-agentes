// Avisos al celular: manda las alertas de gasto a ntfy o a Telegram.
// Es opcional: si no configuras nada, el mapa no sale a internet para esto.
// Solo se manda el texto de la alerta (montos, animal, modelo y proyecto). Nunca llaves ni el contenido de tus llamadas.
//
// ntfy:     instala la app ntfy, suscríbete a un tema secreto y pon AVISOS_NTFY_TEMA en el .env.
//           AVISOS_NTFY_URL cambia el servidor (por defecto https://ntfy.sh; puedes usar uno tuyo).
// Telegram: crea un bot con @BotFather, pon TELEGRAM_BOT_TOKEN y TELEGRAM_CHAT_ID.
// Discord:  webhook del canal (Editar canal → Integraciones → Webhooks) en AVISOS_DISCORD_WEBHOOK.
// Slack:    webhook entrante (app «Incoming Webhooks») en AVISOS_SLACK_WEBHOOK.

const NIVEL_TITULO = { aviso: 'Aviso de gasto', alto: 'Gasto alto', tope: 'Llegaste a tu límite', recordatorio: 'Sigues pasado de tu límite', prueba: 'Prueba de Perú de Agentes' };
const PRIORIDAD = { aviso: '3', alto: '4', tope: '5', recordatorio: '4', prueba: '3', error: '4', recuperado: '3', tarea: '3', resumen: '2' };

/** ¿Qué canales están configurados? (sin mostrar secretos) */
export function canalesAvisos(env) {
  return {
    ntfy: !!env.AVISOS_NTFY_TEMA,
    telegram: !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID),
    discord: !!env.AVISOS_DISCORD_WEBHOOK,
    slack: !!env.AVISOS_SLACK_WEBHOOK,
  };
}

/** Tema de ntfy difícil de adivinar (quien conoce el tema puede leer tus avisos). */
export function temaAleatorio() {
  const abc = 'abcdefghijkmnpqrstuvwxyz23456789';
  let s = '';
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  for (const b of bytes) s += abc[b % abc.length];
  return `peru-agentes-${s}`;
}

/**
 * Crea el avisador. `env` se lee en cada envío, así un cambio en la configuración vale al instante.
 */
export function crearAvisador({ env, fetchFn = fetch, alFallar = (m) => console.warn(m) }) {
  async function enviarTexto(titulo, texto, nivel = 'aviso') {
    const canales = canalesAvisos(env);
    const tareas = [];
    if (canales.ntfy) {
      const base = (env.AVISOS_NTFY_URL || 'https://ntfy.sh').replace(/\/$/, '');
      tareas.push(fetchFn(`${base}/${encodeURIComponent(env.AVISOS_NTFY_TEMA)}`, {
        method: 'POST', body: texto,
        // Las cabeceras HTTP solo aceptan ASCII: el título va codificado (ntfy lo entiende con el prefijo =?UTF-8?B?).
        headers: { Title: `=?UTF-8?B?${Buffer.from(titulo).toString('base64')}?=`, Priority: PRIORIDAD[nivel] ?? '3', Tags: nivel === 'tope' ? 'rotating_light' : 'moneybag' },
        signal: AbortSignal.timeout(10_000),
      }).then((r) => { if (!r.ok) throw new Error(`ntfy respondió ${r.status}`); return 'ntfy'; }));
    }
    if (canales.telegram) {
      tareas.push(fetchFn(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: `${titulo}\n${texto}`, disable_web_page_preview: true }),
        signal: AbortSignal.timeout(10_000),
      }).then(async (r) => {
        if (!r.ok) throw new Error(r.status === 401 ? 'Telegram rechazó el token del bot' : r.status === 400 ? 'Telegram no encontró ese chat: escríbele primero a tu bot y revisa el chat id' : `Telegram respondió ${r.status}`);
        return 'telegram';
      }));
    }
    if (canales.discord) {
      tareas.push(fetchFn(env.AVISOS_DISCORD_WEBHOOK, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'Perú de Agentes', content: `**${titulo}**\n${texto}`.slice(0, 1990), allowed_mentions: { parse: [] } }),
        signal: AbortSignal.timeout(10_000),
      }).then((r) => { if (!r.ok) throw new Error(r.status === 404 || r.status === 401 ? 'Discord no encontró ese webhook: créalo otra vez' : `Discord respondió ${r.status}`); return 'discord'; }));
    }
    if (canales.slack) {
      tareas.push(fetchFn(env.AVISOS_SLACK_WEBHOOK, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: `*${titulo}*\n${texto}` }),
        signal: AbortSignal.timeout(10_000),
      }).then((r) => { if (!r.ok) throw new Error(r.status === 404 || r.status === 403 ? 'Slack rechazó ese webhook: créalo otra vez' : `Slack respondió ${r.status}`); return 'slack'; }));
    }
    if (!tareas.length) return { ok: false, enviados: [], errores: ['No hay ningún canal configurado.'] };
    const r = await Promise.allSettled(tareas);
    const enviados = r.filter((x) => x.status === 'fulfilled').map((x) => x.value);
    // El mensaje de error nunca incluye la URL (llevaría el token de Telegram).
    const errores = r.filter((x) => x.status === 'rejected').map((x) => (x.reason?.name === 'TimeoutError' ? 'No hubo respuesta a tiempo.' : x.reason?.message?.includes('fetch failed') ? 'No pude conectar. ¿Hay internet?' : x.reason?.message ?? 'Error'));
    return { ok: enviados.length > 0, enviados, errores };
  }

  return {
    /** Manda una alerta de límite. No lanza errores: si falla, lo anota y sigue. */
    async alerta(a) {
      const nivel = a.recordatorio ? 'recordatorio' : a.nivel;
      const texto = `${a.mensaje}\nAbre el mapa para subir el límite, posponerlo o ignorarlo hoy.`;
      try {
        const r = await enviarTexto(NIVEL_TITULO[nivel] ?? 'Perú de Agentes', texto, nivel);
        const c = canalesAvisos(env);
        if (!r.ok && Object.values(c).some(Boolean)) alFallar(`No pude mandar el aviso: ${r.errores.join(' ')}`);
        return r;
      } catch (e) { alFallar(`No pude mandar el aviso al celular: ${e.message}`); return { ok: false, enviados: [], errores: [e.message] }; }
    },
    /** Mensaje suelto (tarea terminada, errores, resumen). No lanza errores. */
    async texto(titulo, texto, nivel = 'aviso') {
      try {
        const r = await enviarTexto(titulo, texto, nivel);
        if (!r.ok && Object.values(canalesAvisos(env)).some(Boolean)) alFallar(`No pude mandar el aviso: ${r.errores.join(' ')}`);
        return r;
      } catch (e) { alFallar(`No pude mandar el aviso: ${e.message}`); return { ok: false, enviados: [], errores: [e.message] }; }
    },
    /** Botón «Probar»: manda un mensaje de prueba y devuelve el resultado. */
    probar() {
      return enviarTexto(NIVEL_TITULO.prueba, 'Si ves esto, los avisos de gasto te van a llegar aquí.', 'prueba');
    },
  };
}

/**
 * Busca tu chat id en los últimos mensajes que recibió tu bot (getUpdates), para no tener que abrir URLs ni leer JSON.
 * Antes tienes que mandarle /start (o cualquier mensaje) a tu bot. El token nunca sale en los mensajes de error.
 */
export async function detectarChatTelegram(token, fetchFn = fetch) {
  if (!/^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(token ?? '')) return { ok: false, errores: ['Ese no parece un token de bot. Se ve así: 123456789:ABC…'] };
  let r;
  try { r = await fetchFn(`https://api.telegram.org/bot${token}/getUpdates?limit=50`, { signal: AbortSignal.timeout(10_000) }); }
  catch (e) { return { ok: false, errores: [e?.name === 'TimeoutError' ? 'Telegram no respondió a tiempo.' : 'No pude conectar con Telegram. ¿Hay internet?'] }; }
  if (r.status === 401 || r.status === 404) return { ok: false, errores: ['Telegram rechazó el token. Cópialo otra vez de @BotFather.'] };
  if (r.status === 409) return { ok: false, errores: ['Ese bot tiene un webhook puesto. Úsalo solo para avisos o pon tu chat id a mano.'] };
  if (!r.ok) return { ok: false, errores: [`Telegram respondió ${r.status}.`] };
  let d; try { d = await r.json(); } catch { return { ok: false, errores: ['Telegram mandó una respuesta rara.'] }; }
  const chats = (d.result ?? []).map((u) => (u.message ?? u.edited_message ?? u.my_chat_member ?? u.channel_post)?.chat).filter((c) => c && c.type === 'private');
  const c = chats.at(-1);
  if (!c) return { ok: false, errores: ['Todavía no veo tu chat. Abre tu bot en Telegram, pulsa Iniciar (o escríbele /start) y vuelve a pulsar Detectar.'] };
  return { ok: true, chat_id: String(c.id), nombre: [c.first_name, c.last_name].filter(Boolean).join(' ') || c.username || '' };
}
