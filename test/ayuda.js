import fs from 'node:fs';
import { Sistema } from '../servidor/sistema.js';

const leer = (f) => JSON.parse(fs.readFileSync(new URL(`../config/${f}`, import.meta.url), 'utf8'));
export const CFG = leer('agentes.json');
export const IDS = CFG.agentes.map((a) => a.id);

// Tarifas fijas para pruebas: no dependen de lo que el usuario ponga en config/.
export const TARIFAS = { modelos: [
  { patron: 'claude', proveedor: 'anthropic', entrada: 1, salida: 5, verificado: true },
  { patron: 'claude-opus', proveedor: 'anthropic', entrada: 10, salida: 50, verificado: true },
  { patron: 'gpt-', proveedor: 'openai', entrada: 2, salida: 8, verificado: false },
  { patron: 'gemini', proveedor: 'google', entrada: 1, salida: 5, verificado: true },
  { patron: 'ollama/', proveedor: 'ollama', entrada: 0, salida: 0, verificado: true },
] };

export function nuevoSistema({ limites = [], ahora = Date.UTC(2026, 10, 22, 15, 30) } = {}) {
  const reloj = { t: ahora };
  const s = new Sistema({ agentes: CFG.agentes, proveedores: CFG.proveedores, reglas: CFG.modelos, tarifas: TARIFAS, limites, reloj: () => reloj.t });
  return { s, reloj };
}
