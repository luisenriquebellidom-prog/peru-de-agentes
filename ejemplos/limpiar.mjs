// Borra eventos guardados.
//   npm run limpiar              → borra solo los eventos de prueba (los del simulador)
//   npm run limpiar -- --todo    → borra todo
// Funciona con el servidor prendido (le pide que borre) o apagado (limpia el archivo).
import fs from 'node:fs';

const todo = process.argv.includes('--todo');
const URL_BASE = process.env.URL_AGENTES ?? `http://127.0.0.1:${process.env.PUERTO ?? 4321}`;
const archivo = new URL('../datos/eventos.jsonl', import.meta.url);

try {
  const r = await fetch(`${URL_BASE}/borrar`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(process.env.TOKEN_EVENTOS ? { Authorization: `Bearer ${process.env.TOKEN_EVENTOS}` } : {}) },
    body: JSON.stringify({ solo_prueba: !todo }),
  });
  const d = await r.json();
  if (!r.ok) { console.error('No se pudo borrar:', d.errores); process.exit(1); }
  console.log(`Listo: borré ${d.borrados} eventos${todo ? '' : ' de prueba'}. Quedan ${d.quedan}.`);
} catch {
  // Servidor apagado: se limpia el archivo directamente.
  if (!fs.existsSync(archivo)) { console.log('No hay eventos guardados.'); process.exit(0); }
  const lineas = fs.readFileSync(archivo, 'utf8').split('\n').filter(Boolean);
  const quedan = todo ? [] : lineas.filter((l) => { try { return !JSON.parse(l).prueba; } catch { return false; } });
  fs.writeFileSync(archivo, quedan.map((l) => l + '\n').join(''));
  console.log(`Listo (servidor apagado): borré ${lineas.length - quedan.length} eventos${todo ? '' : ' de prueba'}. Quedan ${quedan.length}.`);
}
