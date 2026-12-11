// Hace de "proyecto de prueba": manda UNA llamada real a tu IA pasando por el mapa,
// igual que lo haría un proyecto tuyo conectado. Sirve para ver que todo funciona.
//
//   npm run probar              ← usa el primero que tengas configurado
//   npm run probar -- groq      ← groq, mistral, openrouter, deepseek, xai, openai u ollama
//
// Lee las llaves de tu .env (las mismas que pones en Conectar). El mapa tiene que estar abierto.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...process.env };
try {
  for (const l of fs.readFileSync(path.join(RAIZ, '.env'), 'utf8').split('\n')) {
    const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch { /* sin .env */ }

const OPCIONES = {
  groq: ['GROQ_API_KEY', 'GROQ_MODELO'], mistral: ['MISTRAL_API_KEY', 'MISTRAL_MODELO'],
  openrouter: ['OPENROUTER_API_KEY', 'OPENROUTER_MODELO'], deepseek: ['DEEPSEEK_API_KEY', 'DEEPSEEK_MODELO'],
  xai: ['XAI_API_KEY', 'XAI_MODELO'], openai: ['OPENAI_API_KEY', 'OPENAI_MODELO'], ollama: [null, 'OLLAMA_MODELO'],
};
const listo = (p) => { const [k, m] = OPCIONES[p]; return (p === 'ollama' ? env.USAR_OLLAMA === '1' : !!env[k]) && !!env[m]; };
const pedido = process.argv[2]?.toLowerCase();
if (pedido && !OPCIONES[pedido]) { console.error(`No conozco "${pedido}". Usa: ${Object.keys(OPCIONES).join(', ')}`); process.exit(1); }
const prov = pedido ?? Object.keys(OPCIONES).find(listo);
if (!prov || !listo(prov)) {
  console.error(prov ? `Falta la llave o el modelo de ${prov}. Ponlos en el mapa: Conectar → tarjeta de ${prov}.`
                     : 'No tienes ningún proveedor configurado. En el mapa: Conectar → pega una llave y elige un modelo.');
  process.exit(1);
}
const [kLlave, kModelo] = OPCIONES[prov];
const puerto = env.PUERTO || env.PORT || 4321;
const url = `http://127.0.0.1:${puerto}/${prov}/prueba-${prov}/v1/chat/completions`;
console.log(`Llamando a ${prov} (${env[kModelo]}) a través del mapa…`);
let r;
try {
  r = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${prov === 'ollama' ? 'ollama' : env[kLlave]}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: env[kModelo], max_tokens: 200, messages: [{ role: 'user', content: 'Saluda en una línea y di qué modelo eres.' }] }),
  });
} catch { console.error('No encontré el mapa. Ábrelo primero con Iniciar (o npm start) y vuelve a intentar.'); process.exit(1); }
const d = await r.json().catch(() => ({}));
if (!r.ok) { console.error(`${prov} respondió ${r.status}: ${JSON.stringify(d).slice(0, 300)}`); process.exit(1); }
console.log('\nRespuesta:', d.choices?.[0]?.message?.content?.trim());
console.log(`Tokens: ${d.usage?.prompt_tokens ?? '?'} de entrada + ${d.usage?.completion_tokens ?? '?'} de salida`);
console.log(`\nMira el mapa: la llamada aparece en el proyecto "prueba-${prov}" y en el animal de ese modelo.`);
