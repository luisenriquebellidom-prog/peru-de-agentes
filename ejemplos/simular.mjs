// Manda eventos de PRUEBA al servidor para ver el modo real sin gastar en ninguna API.
// Van marcados con prueba=true y fuente=estimado, así nunca se confunden con datos medidos.
//   npm run simular            → 40 eventos, uno cada 1.5 s
//   node ejemplos/simular.mjs 100 500

const URL_BASE = process.env.URL_AGENTES ?? `http://127.0.0.1:${process.env.PUERTO ?? 4321}`;
const total = Number(process.argv[2] ?? 40);
const cadaMs = Number(process.argv[3] ?? 1500);

const MODELOS = ['claude-haiku-5-5', 'claude-sonnet-5-5', 'gpt-prueba', 'gemini-prueba', 'ollama/llama3.2'];
const TAREAS = ['Resumir un correo', 'Traducir una ficha', 'Revisar código', 'Buscar precios', 'Ordenar etiquetas'];
const azar = (a, b) => Math.round(a + Math.random() * (b - a));
const elegir = (l) => l[Math.floor(Math.random() * l.length)];

for (let i = 1; i <= total; i++) {
  const evento = {
    modelo: elegir(MODELOS), tarea: elegir(TAREAS),
    tokens_in: azar(200, 4000), tokens_out: azar(50, 1500), latencia_ms: azar(300, 6000),
    error: Math.random() < 0.08, fuente: 'estimado', prueba: true,
  };
  try {
    const r = await fetch(`${URL_BASE}/evento`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(process.env.TOKEN_EVENTOS ? { Authorization: `Bearer ${process.env.TOKEN_EVENTOS}` } : {}) },
      body: JSON.stringify(evento),
    });
    const d = await r.json();
    if (!r.ok) { console.error('Rechazado:', d.errores); process.exit(1); }
    console.log(`${i}/${total}  ${d.evento.agente.padEnd(10)} ${evento.modelo.padEnd(18)} $${d.evento.coste.usd.toFixed(5)}${d.alertas.length ? '  ⚠ ' + d.alertas.map((a) => a.mensaje).join(' | ') : ''}`);
  } catch (e) {
    console.error(`No pude conectar con ${URL_BASE}. ¿Corriste "npm start"?`); process.exit(1);
  }
  if (i < total) await new Promise((r) => setTimeout(r, cadaMs));
}
