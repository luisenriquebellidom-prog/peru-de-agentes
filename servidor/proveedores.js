// Llamadas reales a los modelos, para las tareas que das desde el mapa.
// Las llaves salen del .env de tu computadora y nunca se mandan al navegador.
//
// Cada región tiene su proveedor preferido (costa = Claude, sierra = OpenAI, selva = Gemini).
// Si ese no está configurado, se usa el siguiente que sí lo esté: los proveedores son sustituibles.

/** Proveedores que hablan el formato de OpenAI: cada uno con su llave, su modelo y su dirección oficial. */
export const COMPATIBLES = {
  deepseek: { nombre: 'DeepSeek', llave: 'DEEPSEEK_API_KEY', modelo: 'DEEPSEEK_MODELO', base: 'https://api.deepseek.com/v1' },
  xai: { nombre: 'xAI (Grok)', llave: 'XAI_API_KEY', modelo: 'XAI_MODELO', base: 'https://api.x.ai/v1' },
  mistral: { nombre: 'Mistral', llave: 'MISTRAL_API_KEY', modelo: 'MISTRAL_MODELO', base: 'https://api.mistral.ai/v1' },
  groq: { nombre: 'Groq', llave: 'GROQ_API_KEY', modelo: 'GROQ_MODELO', base: 'https://api.groq.com/openai/v1' },
  openrouter: { nombre: 'OpenRouter', llave: 'OPENROUTER_API_KEY', modelo: 'OPENROUTER_MODELO', base: 'https://openrouter.ai/api/v1' },
};

const ORDEN = ['anthropic', 'openai', 'google', ...Object.keys(COMPATIBLES), 'ollama'];

/** Qué proveedores tienen llave y modelo en el .env. Nunca devuelve las llaves. */
export function proveedoresListos(env = process.env) {
  return {
    // Claude solo necesita la llave: cada animal de la costa usa su propio modelo (Haiku, Sonnet, Opus).
    anthropic: { listo: !!env.ANTHROPIC_API_KEY, modelo: env.ANTHROPIC_MODELO || null },
    openai: { listo: !!(env.OPENAI_API_KEY && env.OPENAI_MODELO), modelo: env.OPENAI_MODELO || null },
    google: { listo: !!(env.GEMINI_API_KEY && env.GEMINI_MODELO), modelo: env.GEMINI_MODELO || null },
    ...Object.fromEntries(Object.entries(COMPATIBLES).map(([id, c]) => [id, { listo: !!(env[c.llave] && env[c.modelo]), modelo: env[c.modelo] || null }])),
    ollama: { listo: !!(env.OLLAMA_URL && env.OLLAMA_MODELO && env.USAR_OLLAMA === '1'), modelo: env.OLLAMA_MODELO ? `ollama/${env.OLLAMA_MODELO}` : null },
  };
}

/** Elige proveedor: el preferido de la región si está listo; si no, el primero listo. */
export function elegirProveedor(preferido, listos) {
  if (preferido && listos[preferido]?.listo) return { proveedor: preferido, sustituto: false };
  const otro = ORDEN.find((p) => listos[p]?.listo);
  return otro ? { proveedor: otro, sustituto: !!preferido } : null;
}

const SISTEMA = 'Eres un agente de un equipo de trabajo. Responde en español, claro y breve.';

/**
 * Hace la llamada. Devuelve { texto, modelo, tokens_in, tokens_out, coste_usd? }.
 * Lanza un Error con un mensaje entendible si falla.
 */
export async function llamar(proveedor, texto, opciones = {}) {
  const r = await llamarCrudo(proveedor, texto, opciones);
  if (!r.texto.trim()) {
    // Pasa con modelos que "piensan": gastan todos los tokens de salida razonando y no les queda para responder.
    r.texto = '(El modelo no devolvió texto. Si es un modelo que razona, sube MAX_TOKENS_SALIDA en tu .env.)';
  }
  return r;
}

/** Si la llave tiene la forma de otro proveedor, lo dice (el error más común: la llave de Groq en la tarjeta de OpenAI). */
export function llaveDeOtro(proveedor, llave) {
  const l = String(llave ?? '');
  const de = l.startsWith('gsk_') ? 'groq' : l.startsWith('sk-ant-') ? 'anthropic' : l.startsWith('AIza') ? 'google'
    : l.startsWith('xai-') ? 'xai' : l.startsWith('sk-or-') ? 'openrouter' : null;
  if (!de || de === proveedor) return null;
  const NOMBRES = { groq: 'Groq', anthropic: 'Claude', google: 'Gemini', xai: 'Grok (xAI)', openrouter: 'OpenRouter' };
  return `Esa llave parece de ${NOMBRES[de]}, no de este proveedor: quítala de aquí y ponla en la tarjeta de ${NOMBRES[de]}.`;
}

async function llamarCrudo(proveedor, texto, { env = process.env, maxSalida = 1500, timeoutMs = 60_000, modelo: modeloPedido = null } = {}) {
  const senal = AbortSignal.timeout(timeoutMs);
  const pedir = async (url, opciones, nombre) => {
    let r;
    try { r = await fetch(url, { ...opciones, signal: senal }); }
    catch (e) {
      if (e.name === 'TimeoutError') throw new Error(`${nombre} tardó más de ${timeoutMs / 1000} s. Si es una tarea grande, sube TIMEOUT_TAREA_S (o TIMEOUT_ARCHIVOS_S) en tu .env.`);
      throw new Error(`No pude conectar con ${nombre}. ¿Tienes internet${proveedor === 'ollama' ? ' u Ollama prendido' : ''}?`);
    }
    if (!r.ok) {
      const cuerpo = await r.text().catch(() => '');
      const llavePuesta = proveedor === 'openai' ? env.OPENAI_API_KEY : proveedor === 'anthropic' ? env.ANTHROPIC_API_KEY : proveedor === 'google' ? env.GEMINI_API_KEY
        : COMPATIBLES[proveedor] ? env[COMPATIBLES[proveedor].llave] : null;
      const pista = r.status === 401 || r.status === 403 ? ` ${llaveDeOtro(proveedor, llavePuesta) ?? 'Revisa la llave en tu .env.'}`
        : r.status === 404 ? ' Revisa el nombre del modelo en tu .env.'
        : r.status === 429 ? ' Llegaste al límite de uso o de saldo del proveedor.' : '';
      throw new Error(`${nombre} respondió ${r.status}.${pista} ${cuerpo.slice(0, 200)}`.trim());
    }
    return r.json();
  };

  if (proveedor === 'anthropic') {
    const d = await pedir(`${(env.PROXY_ANTHROPIC_URL || 'https://api.anthropic.com').replace(/\/$/, '')}/v1/messages`, {
      method: 'POST',
      headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: modeloPedido ?? env.ANTHROPIC_MODELO, max_tokens: maxSalida, system: SISTEMA, messages: [{ role: 'user', content: texto }] }),
    }, 'Anthropic');
    return { texto: (d.content ?? []).map((c) => c.text ?? '').join(''), modelo: d.model ?? modeloPedido ?? env.ANTHROPIC_MODELO,
             cortada: d.stop_reason === 'max_tokens',
             tokens_in: d.usage?.input_tokens ?? 0, tokens_out: d.usage?.output_tokens ?? 0 };
  }

  if (proveedor === 'openai' || proveedor === 'ollama') {
    const local = proveedor === 'ollama';
    const base = local ? env.OLLAMA_URL : (env.OPENAI_BASE_URL || 'https://api.openai.com/v1');
    const modelo = modeloPedido ?? (local ? env.OLLAMA_MODELO : env.OPENAI_MODELO);
    const d = await pedir(`${base.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${local ? 'ollama' : env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
      // La API oficial de OpenAI pide max_completion_tokens en sus modelos nuevos; las compatibles usan max_tokens.
      body: JSON.stringify({ model: modelo, ...(/api\.openai\.com/.test(base) ? { max_completion_tokens: maxSalida } : { max_tokens: maxSalida }),
                             messages: [{ role: 'system', content: SISTEMA }, { role: 'user', content: texto }] }),
    }, local ? 'Ollama' : 'OpenAI');
    return { texto: d.choices?.[0]?.message?.content ?? '', modelo: local ? `ollama/${modelo}` : modelo,
             cortada: d.choices?.[0]?.finish_reason === 'length',
             tokens_in: d.usage?.prompt_tokens ?? 0, tokens_out: d.usage?.completion_tokens ?? 0,
             ...(typeof d.usage?.cost === 'number' ? { coste_usd: d.usage.cost } : {}) };
  }

  if (COMPATIBLES[proveedor]) {
    const c = COMPATIBLES[proveedor];
    const modelo = modeloPedido ?? env[c.modelo];
    const d = await pedir(`${c.base}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env[c.llave]}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelo, max_tokens: maxSalida, messages: [{ role: 'system', content: SISTEMA }, { role: 'user', content: texto }],
                             ...(proveedor === 'openrouter' ? { usage: { include: true } } : {}) }),
    }, c.nombre);
    return { texto: d.choices?.[0]?.message?.content ?? '', modelo, cortada: d.choices?.[0]?.finish_reason === 'length', tokens_in: d.usage?.prompt_tokens ?? 0, tokens_out: d.usage?.completion_tokens ?? 0,
             ...(typeof d.usage?.cost === 'number' ? { coste_usd: d.usage.cost } : {}) };
  }

  if (proveedor === 'google') {
    const d = await pedir(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modeloPedido ?? env.GEMINI_MODELO)}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': env.GEMINI_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: SISTEMA }] }, contents: [{ role: 'user', parts: [{ text: texto }] }],
                             generationConfig: { maxOutputTokens: maxSalida } }),
    }, 'Gemini');
    const m = d.usageMetadata ?? {};
    return { texto: d.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '', modelo: modeloPedido ?? env.GEMINI_MODELO,
             cortada: d.candidates?.[0]?.finishReason === 'MAX_TOKENS',
             // Los tokens de "pensamiento" de Gemini también se cobran como salida.
             tokens_in: m.promptTokenCount ?? 0, tokens_out: (m.candidatesTokenCount ?? 0) + (m.thoughtsTokenCount ?? 0) };
  }

  throw new Error(`Proveedor desconocido: ${proveedor}`);
}
