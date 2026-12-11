// Llama a Claude por API y lo reporta al mapa.   node --env-file=.env ejemplos/anthropic.mjs "tu pregunta"
import { conReporte } from './reportar.mjs';

const clave = process.env.ANTHROPIC_API_KEY;
const modelo = process.env.ANTHROPIC_MODELO;
if (!clave || !modelo) { console.error('Completa ANTHROPIC_API_KEY y ANTHROPIC_MODELO en .env'); process.exit(1); }

const respuesta = await conReporte(
  { modelo, tarea: 'Pregunta desde la terminal' },
  async () => {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': clave, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: modelo, max_tokens: 300, messages: [{ role: 'user', content: process.argv[2] ?? 'Saluda en una línea.' }] }),
    });
    if (!r.ok) throw new Error(`Anthropic respondió ${r.status}: ${await r.text()}`);
    return r.json();
  },
  (d) => ({ tokens_in: d.usage.input_tokens, tokens_out: d.usage.output_tokens }),
);
console.log(respuesta.content.map((c) => c.text ?? '').join(''));
