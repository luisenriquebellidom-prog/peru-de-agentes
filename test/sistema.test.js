import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aCSV } from '../servidor/sistema.js';
import { nuevoSistema } from './ayuda.js';

test('cada animal es un modelo: las reglas de config deciden', () => {
  const { s } = nuevoSistema();
  const ag = (modelo) => s.registrar({ modelo, tokens_in: 1, tokens_out: 1 }).evento.agente;
  assert.equal(ag('claude-sonnet-5-5'), 'lobo');
  assert.equal(ag('claude-haiku-5-5'), 'pelicano');
  assert.equal(ag('claude-opus-5-5'), 'pinguino');
});

test('un modelo sin regla cae siempre en el mismo animal de su región', () => {
  const { s } = nuevoSistema();
  const ag = (modelo) => s.registrar({ modelo, tokens_in: 1, tokens_out: 1 }).evento;
  const a = ag('gpt-raro'), b = ag('gpt-raro');
  assert.equal(a.agente, b.agente);
  assert.equal(a.region, 'sierra');
  assert.equal(ag('gemini-x').region, 'selva');
});

test('el resumen separa el gasto de cada animal por proyecto', () => {
  const { s } = nuevoSistema();
  s.registrar({ modelo: 'claude-sonnet-5-5', proyecto: 'RuraPage', tokens_in: 1_000_000, tokens_out: 0 });
  s.registrar({ modelo: 'claude-sonnet-5-5', proyecto: 'Finkiva', tokens_in: 2_000_000, tokens_out: 0 });
  s.registrar({ modelo: 'claude-haiku-5-5', proyecto: 'Finkiva', tokens_in: 1_000_000, tokens_out: 0 });
  const r = s.resumen();
  assert.deepEqual(r.por_agente.lobo.por_proyecto, { RuraPage: 1, Finkiva: 2 });
  assert.equal(r.por_agente.lobo.usd, 3);
  assert.deepEqual(r.por_proyecto, { RuraPage: 1, Finkiva: 3 });
});

test('respeta el agente pedido', () => {
  const { s } = nuevoSistema();
  const e = s.registrar({ modelo: 'claude-x', agente: 'mono', tokens_in: 1, tokens_out: 1 }).evento;
  assert.deepEqual([e.agente, e.region], ['mono', 'selva']);
});

test('el resumen separa medido de aproximado', () => {
  const { s } = nuevoSistema();
  s.registrar({ modelo: 'claude-x', tokens_in: 1_000_000, tokens_out: 0 });                  // $1 medido
  s.registrar({ modelo: 'gpt-x', tokens_in: 1_000_000, tokens_out: 0 });                     // $2 tarifa sin verificar
  s.registrar({ modelo: 'claude-x', tokens_in: 1_000_000, tokens_out: 0, fuente: 'manual' }); // $1 aproximado
  s.registrar({ modelo: 'raro', tokens_in: 5, tokens_out: 5, error: true, latencia_ms: 100 });
  const r = s.resumen();
  assert.deepEqual(r.usd, { medido: 1, aproximado: 3, total: 4 });
  assert.equal(r.sin_tarifa, 1);
  assert.equal(r.errores, 1);
  assert.equal(r.eventos, 4);
});

test('latencia media por agente ignora eventos sin latencia', () => {
  const { s } = nuevoSistema();
  s.registrar({ modelo: 'claude-x', agente: 'lobo', tokens_in: 1, tokens_out: 1, latencia_ms: 100 });
  s.registrar({ modelo: 'claude-x', agente: 'lobo', tokens_in: 1, tokens_out: 1, latencia_ms: 300 });
  s.registrar({ modelo: 'claude-x', agente: 'lobo', tokens_in: 1, tokens_out: 1 });
  assert.equal(s.resumen().por_agente.lobo.latencia_media_ms, 200);
});

test('al restaurar no repite alertas viejas', () => {
  const lim = { id: 'd', ambito: 'total', medida: 'usd', periodo: 'dia', tope: 1, umbrales: [1], pausar: true };
  const { s } = nuevoSistema({ limites: [lim] });
  const r = s.registrar({ modelo: 'claude-x', tokens_in: 2_000_000, tokens_out: 0 }, { restaurando: true });
  assert.deepEqual(r.alertas, []);
  s.sincronizarAvisos();
  assert.deepEqual(s.registrar({ modelo: 'claude-x', tokens_in: 1, tokens_out: 0 }).alertas, []);
  assert.equal(s.permiso('lobo').permitido, false);
});

test('CSV escapa comas, comillas y saltos de línea', () => {
  const { s } = nuevoSistema();
  s.registrar({ modelo: 'claude-x', tarea: 'Hola, "mundo"\nfin', tokens_in: 1, tokens_out: 1 });
  const csv = aCSV(s.eventos);
  assert.match(csv, /"Hola, ""mundo""\nfin"/);
  assert.equal(csv.split('\n')[0].split(',').length, 20);
});

test('borrar solo pruebas deja los eventos reales', () => {
  const { s } = nuevoSistema();
  s.registrar({ modelo: 'claude-x', tokens_in: 10, tokens_out: 1, prueba: true });
  s.registrar({ modelo: 'claude-x', tokens_in: 20, tokens_out: 2 });
  assert.equal(s.borrar({ soloPrueba: true }), 1);
  assert.equal(s.eventos.length, 1);
  assert.equal(s.eventos[0].prueba, false);
  assert.equal(s.borrar(), 1);
  assert.equal(s.resumen().eventos, 0);
});

test('el resumen lista cada proyecto con los modelos que usa', () => {
  const { s } = nuevoSistema();
  s.registrar({ modelo: 'claude-haiku-5-5', proyecto: 'RuraPage', tokens_in: 1, tokens_out: 1 });
  s.registrar({ modelo: 'claude-sonnet-5-5', proyecto: 'RuraPage', tokens_in: 1, tokens_out: 1 });
  s.registrar({ modelo: 'claude-sonnet-5-5', proyecto: 'NveritAI', tokens_in: 1, tokens_out: 1 });
  const p = s.resumen().proyectos;
  assert.deepEqual(Object.keys(p.RuraPage.modelos).sort(), ['claude-haiku-5-5', 'claude-sonnet-5-5']);
  assert.deepEqual(Object.keys(p.NveritAI.modelos), ['claude-sonnet-5-5']);
  assert.equal(s.resumen().por_agente.lobo.por_proyecto.RuraPage !== undefined && s.resumen().por_agente.lobo.por_proyecto.NveritAI !== undefined, true);
});
