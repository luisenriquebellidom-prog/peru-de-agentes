// Llama a Gemini por API y lo reporta al mapa.   node --env-file=.env ejemplos/gemini.mjs "tu pregunta"
import { conReporte } from './reportar.mjs';

const clave = process.env.GEMINI_API_KEY;
const modelo = process.env.GEMINI_MODELO;
if (!clave || !modelo) { console.error('Completa GEMINI_API_KEY y GEMINI_MODELO en .env'); process.exit(1); }

const respuesta = await conReporte(
  { modelo, tarea: 'Pregunta desde la terminal' },
  async () => {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': clave, 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: process.argv[2] ?? 'Saluda en una línea.' }] }] }),
    });
    if (!r.ok) throw new Error(`Gemini respondió ${r.status}: ${await r.text()}`);
    return r.json();
  },
  (d) => ({ tokens_in: d.usageMetadata?.promptTokenCount ?? 0, tokens_out: d.usageMetadata?.candidatesTokenCount ?? 0 }),
);
console.log(respuesta.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') ?? '');
