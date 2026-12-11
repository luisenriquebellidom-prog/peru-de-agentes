import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validarLimites, inicioPeriodo } from '../servidor/alertas.js';
import { nuevoSistema } from './ayuda.js';

// claude con tarifa 1/5: 100k entrada + 100k salida = $0.60
const llamada = (x) => ({ modelo: 'claude-haiku', tokens_in: 100_000, tokens_out: 100_000, ...x });
const limiteDia = { id: 'dia', ambito: 'total', medida: 'usd', periodo: 'dia', tope: 2, umbrales: [0.5, 0.8, 1], pausar: true };

test('avisa al cruzar cada umbral y una sola vez', () => {
  const { s } = nuevoSistema({ limites: [limiteDia] });
  assert.deepEqual(s.registrar(llamada()).alertas, []);                           // $0.60 → 30%
  assert.deepEqual(s.registrar(llamada()).alertas.map((a) => a.umbral), [0.5]);   // $1.20 → 60%
  assert.deepEqual(s.registrar(llamada()).alertas.map((a) => a.umbral), [0.8]);   // $1.80 → 90%
  const r = s.registrar(llamada());                                               // $2.40 → 120%
  assert.deepEqual(r.alertas.map((a) => a.umbral), [1]);
  assert.equal(r.alertas[0].pausa, true);
  assert.equal(r.permiso.permitido, false);
  assert.deepEqual(s.registrar(llamada()).alertas, []);                           // ya avisado
});

test('un salto grande avisa solo el umbral más alto y no repite los de abajo', () => {
  const { s } = nuevoSistema({ limites: [limiteDia] });
  const r = s.registrar(llamada({ tokens_in: 1_000_000, tokens_out: 1_000_000 })); // $6
  assert.deepEqual(r.alertas.map((a) => a.umbral), [1]);
  assert.deepEqual(s.registrar(llamada()).alertas, []);
});

test('el periodo nuevo reinicia el uso y los avisos', () => {
  const { s, reloj } = nuevoSistema({ limites: [limiteDia] });
  s.registrar(llamada({ tokens_in: 1_000_000, tokens_out: 1_000_000 }));
  assert.equal(s.permiso('pelicano').permitido, false);
  reloj.t += 24 * 3600 * 1000;
  assert.equal(s.permiso('pelicano').permitido, true);
  assert.equal(s.registrar(llamada({ tokens_in: 1_000_000, tokens_out: 1_000_000 })).alertas.length, 1);
});

test('los límites por región solo cuentan su región y solo pausan su región', () => {
  const lim = { id: 'costa', ambito: 'region:costa', medida: 'usd', periodo: 'mes', tope: 1, umbrales: [1], pausar: true };
  const { s } = nuevoSistema({ limites: [lim] });
  s.registrar(llamada({ modelo: 'ollama/llama3.2', agente: 'jaguar', tokens_in: 9e6 })); // selva y gratis
  s.registrar(llamada({ agente: 'jaguar' }));                                           // selva, $0.60
  assert.equal(s.resumen().limites[0].uso, 0);
  const r = s.registrar(llamada({ agente: 'lobo', tokens_in: 1_000_000 }));             // costa, $1.50
  assert.equal(r.alertas.length, 1);
  assert.equal(s.permiso('pinguino').permitido, false);
  assert.equal(s.permiso('jaguar').permitido, true);
});

test('límite por tokens y sin pausa solo avisa', () => {
  const lim = { id: 't', ambito: 'agente:zorro', medida: 'tokens', periodo: 'hora', tope: 1000, umbrales: [1], pausar: false };
  const { s } = nuevoSistema({ limites: [lim] });
  const r = s.registrar({ modelo: 'gpt-x', agente: 'zorro', tokens_in: 800, tokens_out: 300 });
  assert.equal(r.alertas.length, 1);
  assert.match(r.alertas[0].mensaje, /1[.,\s]?100 de 1[.,\s]?000 tokens/);
  assert.equal(r.permiso.permitido, true);
});

test('el inicio de periodo es de calendario', () => {
  const t = new Date(2026, 10, 22, 15, 47, 12).getTime();
  assert.equal(inicioPeriodo('hora', t), new Date(2026, 10, 22, 15).getTime());
  assert.equal(inicioPeriodo('dia', t), new Date(2026, 10, 22).getTime());
  assert.equal(inicioPeriodo('mes', t), new Date(2026, 10, 1).getTime());
});

test('valida la lista de límites', () => {
  assert.equal(validarLimites([limiteDia]).ok, true);
  assert.equal(validarLimites('no').ok, false);
  assert.equal(validarLimites([limiteDia, limiteDia]).ok, false);                 // id repetido
  for (const malo of [{ ambito: 'galaxia' }, { medida: 'soles' }, { periodo: 'semana' }, { tope: 0 }, { umbrales: [1.5] }]) {
    assert.equal(validarLimites([{ ...limiteDia, ...malo }]).ok, false, JSON.stringify(malo));
  }
});

test('los eventos de prueba no gastan el presupuesto ni pausan a nadie', () => {
  const { s } = nuevoSistema({ limites: [limiteDia] });
  const r = s.registrar(llamada({ tokens_in: 5_000_000, prueba: true }));
  assert.deepEqual(r.alertas, []);
  assert.equal(r.permiso.permitido, true);
  assert.equal(s.resumen().limites[0].uso, 0);
});
