import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { crearServidor } from '../servidor/index.js';
import { calcularDelMapa, comparar, rangoDePeriodo, resumirComparaciones, validarComparacion } from '../servidor/comparar.js';
import { nuevoSistema } from './ayuda.js';

const AHORA = new Date(2026, 10, 15, 14, 30).getTime(); // 15 nov 2026, 14:30 hora local
const ev = (o) => ({ prueba: false, proveedor: 'anthropic', error: false, coste: { usd: 0.01, clase: 'medido', origen: 'tarifa' }, ts: AHORA - 60_000, ...o });

test('rangoDePeriodo: hoy empieza a las 12 de la noche y ayer es el día completo anterior', () => {
  const h = rangoDePeriodo('hoy', AHORA);
  assert.equal(new Date(h.desde).getHours(), 0);
  assert.equal(h.hasta, AHORA);
  const a = rangoDePeriodo('ayer', AHORA);
  assert.equal(a.hasta, h.desde - 1);
  assert.equal(new Date(a.desde).getDate(), 14);
  const m = rangoDePeriodo('mes_pasado', AHORA);
  assert.equal(new Date(m.desde).getMonth(), 9);
  assert.equal(new Date(m.hasta).getMonth(), 9);
  assert.equal(new Date(m.hasta).getDate(), 31);
  assert.equal(rangoDePeriodo('nunca', AHORA), null);
});

test('calcularDelMapa: solo el proveedor y período pedidos, sin pruebas, separando medido de aproximado', () => {
  const eventos = [
    ev({}),
    ev({ coste: { usd: 0.02, clase: 'aproximado', origen: 'tarifa' } }),
    ev({ proveedor: 'openai' }),
    ev({ prueba: true }),
    ev({ ts: AHORA - 3 * 86_400_000 }),
    ev({ error: true, coste: { usd: 0, clase: 'aproximado', origen: 'sin_tarifa' } }),
  ];
  const r = calcularDelMapa(eventos, { proveedor: 'anthropic', periodo: 'hoy' }, AHORA);
  assert.equal(r.llamadas, 3);
  assert.equal(r.medido, 0.01);
  assert.equal(r.aproximado, 0.02);
  assert.equal(r.total, 0.03);
  assert.equal(r.errores, 1);
  assert.equal(r.sin_tarifa, 1);
  assert.equal(calcularDelMapa(eventos, { proveedor: 'anthropic', periodo: 'semana' }, AHORA).llamadas, 4);
});

test('comparar: negativo si el mapa calculó de menos, positivo si de más; sin % si la factura es 0', () => {
  assert.deepEqual(comparar({ total: 0.0398 }, 0.0412), { dif_usd: -0.0014, dif_pct: -3.4 });
  assert.deepEqual(comparar({ total: 0.5 }, 0.4), { dif_usd: 0.1, dif_pct: 25 });
  assert.equal(comparar({ total: 0.1 }, 0).dif_pct, null);
});

test('validarComparacion acepta coma decimal y rechaza datos malos', () => {
  const ok = validarComparacion({ proveedor: 'groq', periodo: 'hoy', factura: '0,41' }, ['groq']);
  assert.equal(ok.ok, true); assert.equal(ok.factura, 0.41);
  for (const mal of [{ proveedor: 'x', periodo: 'hoy', factura: 1 }, { proveedor: 'groq', periodo: 'ayer-ayer', factura: 1 }, { proveedor: 'groq', periodo: 'hoy', factura: -1 }, { proveedor: 'groq', periodo: 'hoy', factura: 'abc' }, { proveedor: 'groq', periodo: 'hoy', factura: 1e9 }, null]) {
    assert.equal(validarComparacion(mal, ['groq']).ok, false);
  }
});

test('resumirComparaciones: promedia el error absoluto y no cuenta las de factura 0 o sin llamadas', () => {
  const r = resumirComparaciones([
    { factura: 1, mapa: 0.96, llamadas: 5, dif_pct: -4 }, { factura: 1, mapa: 1.02, llamadas: 5, dif_pct: 2 },
    { factura: 0, mapa: 0.5, llamadas: 5, dif_pct: null }, { factura: 1, mapa: 0, llamadas: 0, dif_pct: -100 },
  ]);
  assert.equal(r.n, 4); assert.equal(r.utiles, 2); assert.equal(r.error_medio_pct, 3);
  assert.equal(r.total_factura, 2); assert.equal(r.total_mapa, 1.98); assert.equal(r.total_pct, -1);
  assert.equal(resumirComparaciones([]).error_medio_pct, null);
});

let srv, base;
before(async () => {
  srv = crearServidor({ sistema: nuevoSistema({ ahora: Date.now() }).s });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => { srv.close(); srv.closeAllConnections?.(); });
const post = (ruta, cuerpo) => fetch(base + ruta, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });

test('HTTP: compara con lo que el mapa vio, lo guarda, lo lista y se puede quitar', async () => {
  const e = await post('/evento', { modelo: 'claude-sonnet-5-5', proveedor: 'anthropic', tokens_in: 1000, tokens_out: 500, fuente: 'api' });
  assert.equal(e.status, 201);
  const r = await post('/comparar', { proveedor: 'anthropic', periodo: 'hoy', factura: 0.05, nota: 'consola' });
  assert.equal(r.status, 201);
  const d = await r.json();
  assert.equal(d.comparacion.llamadas, 1);
  assert.ok(d.comparacion.mapa > 0);
  assert.equal(d.comparacion.factura, 0.05);
  assert.equal(d.comparacion.nota, 'consola');
  assert.equal(d.resumen.utiles, 1);
  const lista = (await (await fetch(base + '/comparar')).json()).lista;
  assert.equal(lista.length, 1);
  const q = await (await post('/comparar', { accion: 'quitar', id: lista[0].id })).json();
  assert.equal(q.lista.length, 0);
});

test('HTTP: datos inválidos → 400 con el motivo; otro proveedor no se mezcla', async () => {
  const mal = await post('/comparar', { proveedor: 'anthropic', periodo: 'hoy', factura: 'mucho' });
  assert.equal(mal.status, 400);
  assert.ok((await mal.json()).errores[0].includes('dólares'));
  const otro = await (await post('/comparar', { proveedor: 'groq', periodo: 'hoy', factura: 1 })).json();
  assert.equal(otro.comparacion.llamadas, 0);
  assert.equal(otro.comparacion.dif_pct, -100);
});
