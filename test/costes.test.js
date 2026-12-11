import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcularCoste, buscarTarifa } from '../servidor/costes.js';
import { TARIFAS } from './ayuda.js';

const ev = (x) => ({ modelo: 'claude-haiku', tokens_in: 1_000_000, tokens_out: 1_000_000, fuente: 'api', ...x });

test('tokens × tarifa por millón', () => {
  const c = calcularCoste(ev(), TARIFAS);
  assert.equal(c.usd, 6); // 1 + 5
  assert.equal(c.origen, 'tarifa');
  assert.equal(c.clase, 'medido');
});

test('elige el patrón más largo que coincide', () => {
  assert.equal(buscarTarifa('claude-opus-5', TARIFAS).entrada, 10);
  assert.equal(buscarTarifa('CLAUDE-haiku', TARIFAS).entrada, 1);
});

test('una tarifa sin verificar nunca cuenta como medido', () => {
  const c = calcularCoste(ev({ modelo: 'gpt-5' }), TARIFAS);
  assert.equal(c.usd, 10);
  assert.equal(c.tarifa_verificada, false);
  assert.equal(c.clase, 'aproximado');
});

test('fuente estimada, equivalente o manual siempre es aproximado', () => {
  for (const fuente of ['estimado', 'equivalente', 'manual']) {
    assert.equal(calcularCoste(ev({ fuente }), TARIFAS).clase, 'aproximado');
  }
});

test('el coste que manda el proveedor tiene prioridad', () => {
  const c = calcularCoste(ev({ coste_usd: 0.42 }), TARIFAS);
  assert.deepEqual([c.usd, c.origen, c.clase], [0.42, 'proveedor', 'medido']);
});

test('modelo sin tarifa: coste 0 y se marca', () => {
  const c = calcularCoste(ev({ modelo: 'misterio-1' }), TARIFAS);
  assert.deepEqual([c.usd, c.origen, c.clase], [0, 'sin_tarifa', 'aproximado']);
});

test('local con Ollama cuesta 0 y es medido', () => {
  const c = calcularCoste(ev({ modelo: 'ollama/llama3.2' }), TARIFAS);
  assert.deepEqual([c.usd, c.clase], [0, 'medido']);
});

test('la caché de Anthropic se cobra con sus multiplicadores', () => {
  // 1M de entrada: 400k normales, 300k lectura (0.1×), 200k escritura 5 min (1.25×), 100k escritura 1 h (2×)
  const c = calcularCoste(ev({ tokens_out: 0, cache_lectura: 300_000, cache_escritura_5m: 200_000, cache_escritura_1h: 100_000 }), TARIFAS);
  assert.equal(c.usd, 0.88); // 0.4 + 0.03 + 0.25 + 0.2
});

test('no arrastra ruido de coma flotante', () => {
  const c = calcularCoste(ev({ tokens_in: 100_000, tokens_out: 200_000 }), TARIFAS); // 0.1 + 1.0
  assert.equal(c.usd, 1.1);
});
