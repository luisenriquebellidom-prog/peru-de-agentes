// OpenAI y cualquier API compatible: DeepSeek, Mistral, Groq, OpenRouter, xAI, Ollama...
//   node --env-file=.env ejemplos/compatible-openai.mjs "tu pregunta"
//   OLLAMA=1 node --env-file=.env ejemplos/compatible-openai.mjs "hola"   ← local y gratis
import { conReporte } from './reportar.mjs';

const local = process.env.OLLAMA === '1';
const base = local ? process.env.OLLAMA_URL : process.env.OPENAI_BASE_URL;
const clave = local ? 'ollama' : process.env.OPENAI_API_KEY;
const modelo = local ? process.env.OLLAMA_MODELO : process.env.OPENAI_MODELO;
if (!base || !clave || !modelo) { console.error('Completa OPENAI_API_KEY, OPENAI_MODELO y OPENAI_BASE_URL (u OLLAMA_*) en .env'); process.exit(1); }

const respuesta = await conReporte(
  // Ollama se reporta con prefijo "ollama/" para que su tarifa sea 0.
  { modelo: local ? `ollama/${modelo}` : modelo, tarea: 'Pregunta desde la terminal' },
  async () => {
    const r = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${clave}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelo, messages: [{ role: 'user', content: process.argv[2] ?? 'Saluda en una línea.' }] }),
    });
    if (!r.ok) throw new Error(`La API respondió ${r.status}: ${await r.text()}`);
    return r.json();
  },
  // OpenRouter además devuelve usage.cost: si viene, se usa como coste real.
  (d) => ({ tokens_in: d.usage?.prompt_tokens ?? 0, tokens_out: d.usage?.completion_tokens ?? 0,
            ...(typeof d.usage?.cost === 'number' ? { coste_usd: d.usage.cost } : {}) }),
);
console.log(respuesta.choices[0].message.content);
