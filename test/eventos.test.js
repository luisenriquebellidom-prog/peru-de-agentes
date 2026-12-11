import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validarEvento, deducirProveedor } from '../servidor/eventos.js';
import { IDS } from './ayuda.js';

const ctx = { ids: IDS, ahora: 1_000_000_000_000 };
const base = { modelo: 'claude-haiku-5-5', tokens_in: 100, tokens_out: 50 };

test('acepta un evento mínimo y completa valores por defecto', () => {
  const r = validarEvento(base, ctx);
  assert.equal(r.ok, true);
  assert.equal(r.evento.proveedor, 'anthropic');
  assert.equal(r.evento.fuente, 'api');
  assert.equal(r.evento.confianza, 'alta');
  assert.equal(r.evento.error, false);
  assert.equal(r.evento.latencia_ms, null);
  assert.equal(r.evento.ts, ctx.ahora);
});

test('rechaza campos desconocidos para atrapar errores de tipeo', () => {
  const r = validarEvento({ ...base, tokns_out: 3 }, ctx);
  assert.equal(r.ok, false);
  assert.match(r.errores.join(), /tokns_out/);
});

test('exige modelo y tokens', () => {
  const r = validarEvento({}, ctx);
  assert.equal(r.ok, false);
  assert.equal(r.errores.length, 3);
});

for (const [campo, valor] of [['tokens_in', -1], ['tokens_in', 1.5], ['tokens_out', '20'], ['latencia_ms', -3],
  ['error', 'no'], ['fuente', 'adivinado'], ['confianza', 'total'], ['agente', 'condor'], ['coste_usd', Infinity]]) {
  test(`rechaza ${campo} = ${String(valor)}`, () => {
    assert.equal(validarEvento({ ...base, [campo]: valor }, ctx).ok, false);
  });
}

test('acepta proyecto y caché, y la caché no puede pasar a tokens_in', () => {
  const r = validarEvento({ ...base, proyecto: 'Finkiva', cache_lectura: 60 }, ctx);
  assert.equal(r.evento.proyecto, 'Finkiva');
  assert.equal(r.evento.cache_lectura, 60);
  assert.equal(validarEvento({ ...base, cache_lectura: 101 }, ctx).ok, false);
});

test('rechaza cuerpos que no son objeto', () => {
  for (const c of [null, [], 'hola', 5]) assert.equal(validarEvento(c, ctx).ok, false);
});

test('la confianza por defecto depende de la fuente', () => {
  assert.equal(validarEvento({ ...base, fuente: 'equivalente' }, ctx).evento.confianza, 'baja');
  assert.equal(validarEvento({ ...base, fuente: 'estimado' }, ctx).evento.confianza, 'media');
  assert.equal(validarEvento({ ...base, fuente: 'estimado', confianza: 'baja' }, ctx).evento.confianza, 'baja');
});

test('acepta ts en ISO y rechaza fechas futuras', () => {
  const iso = new Date(ctx.ahora - 5000).toISOString();
  assert.equal(validarEvento({ ...base, ts: iso }, ctx).evento.ts, ctx.ahora - 5000);
  assert.equal(validarEvento({ ...base, ts: ctx.ahora + 3_600_000 }, ctx).ok, false);
  assert.equal(validarEvento({ ...base, ts: 'ayer' }, ctx).ok, false);
});

test('deduce el proveedor por el nombre del modelo', () => {
  assert.equal(deducirProveedor('claude-sonnet-5-5'), 'anthropic');
  assert.equal(deducirProveedor('gpt-5'), 'openai');
  assert.equal(deducirProveedor('o3-mini'), 'openai');
  assert.equal(deducirProveedor('gemini-2.5-flash'), 'google');
  assert.equal(deducirProveedor('ollama/llama3.2'), 'ollama');
  assert.equal(deducirProveedor('deepseek-chat'), 'deepseek');
  assert.equal(deducirProveedor('algo-raro'), 'otro');
});

test('flujo: opcional, con caracteres seguros y hasta 60', () => {
  const ctx = { ids: ['lobo'], ahora: Date.now() };
  const base = { modelo: 'claude-haiku-5-5', tokens_in: 1, tokens_out: 1 };
  assert.equal(validarEvento({ ...base, flujo: 'landing KORA 1' }, ctx).evento.flujo, 'landing KORA 1');
  assert.equal(validarEvento(base, ctx).evento.flujo, undefined);
  assert.equal(validarEvento({ ...base, flujo: '<b>x</b>' }, ctx).ok, false);
  assert.equal(validarEvento({ ...base, flujo: 'a'.repeat(61) }, ctx).ok, false);
});
