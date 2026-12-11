import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { nuevoSistema } from './ayuda.js';
import { usoEnCodigo, planDeEnv } from '../servidor/escaner.js';

test('el equipo empieza vacío y un modelo nuevo trae a su animal', () => {
  const { s } = nuevoSistema();
  assert.equal(s.equipo.length, 0);
  let avisos = 0; s.alCambiarEquipo = () => avisos++;
  s.registrar({ modelo: 'claude-sonnet-4-5', tokens_in: 1, tokens_out: 1 });
  assert.deepEqual(s.equipo, [{ agente: 'lobo', modelo: 'claude-sonnet-4-5', auto: true }]);
  s.registrar({ modelo: 'claude-sonnet-4-5', tokens_in: 1, tokens_out: 1 });
  assert.equal(s.equipo.length, 1);
  assert.equal(avisos, 1);
});

test('tú eliges qué modelo es cada animal, y las llamadas lo respetan', () => {
  const { s } = nuevoSistema();
  assert.ok(s.agregarAlEquipo('jaguar', 'claude-opus').ok);
  assert.equal(s.registrar({ modelo: 'claude-opus-4-1', tokens_in: 1, tokens_out: 1 }).evento.agente, 'jaguar');
  assert.ok(s.cambiarModelo('jaguar', 'gpt-4o-mini').ok);
  assert.equal(s.registrar({ modelo: 'gpt-4o-mini', tokens_in: 1, tokens_out: 1 }).evento.agente, 'jaguar');
  assert.equal(s.agregarAlEquipo('jaguar', 'x').ok, false, 'un animal no se repite');
  assert.equal(s.agregarAlEquipo('cuy', 'modelo con espacios').ok, false);
});

test('quitar saca al animal; borrar datos poda solo los que entraron solos', () => {
  const { s } = nuevoSistema();
  s.agregarAlEquipo('llama', 'gpt-5');
  s.registrar({ modelo: 'claude-haiku-4-5', tokens_in: 1, tokens_out: 1 });
  assert.deepEqual(s.equipo.map((e) => e.agente).sort(), ['llama', 'pelicano']);
  s.borrar(); s.podarEquipo();
  assert.deepEqual(s.equipo.map((e) => e.agente), ['llama']);
  assert.ok(s.quitarDelEquipo('llama').ok);
  assert.equal(s.equipo.length, 0);
});

test('el código dice qué IA usa un proyecto, aunque tenga más llaves', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'codigo-'));
  fs.writeFileSync(path.join(raiz, 'package.json'), '{"dependencies":{"@anthropic-ai/sdk":"^0.30.0"}}');
  fs.mkdirSync(path.join(raiz, 'src'));
  fs.writeFileSync(path.join(raiz, 'src', 'bot.ts'), "const r = await claude.messages.create({ model: 'claude-sonnet-4-5', max_tokens: 10 })");
  const codigo = usoEnCodigo(raiz);
  assert.deepEqual([...codigo.usa], ['anthropic']);
  assert.deepEqual(codigo.modelos, ['claude-sonnet-4-5']);
  const plan = planDeEnv('ANTHROPIC_API_KEY=a\nOPENAI_API_KEY=b\n', 'Bot', 'http://127.0.0.1:4321', codigo);
  assert.deepEqual(plan.lineas.map((l) => l.variable), ['ANTHROPIC_BASE_URL']);
  assert.deepEqual(plan.ias, ['Claude']);
  assert.deepEqual(plan.sinUso, ['OpenAI']);
  fs.rmSync(raiz, { recursive: true });
});

test('sin pistas en el código, se guía por las llaves', () => {
  const plan = planDeEnv('ANTHROPIC_API_KEY=a\nOPENAI_API_KEY=b\n', 'X', 'http://127.0.0.1:4321', { usa: new Set(), modelos: [] });
  assert.equal(plan.lineas.length, 2);
});

test('"openai/gpt-oss-120b" y "gpt-oss-120b" son el mismo animal y una sola fila en Costes', async () => {
  const { modeloCanonico } = await import('../servidor/sistema.js');
  assert.equal(modeloCanonico('openai/gpt-oss-120b'), 'gpt-oss-120b');
  assert.equal(modeloCanonico('openai/gpt-4o'), 'openai/gpt-4o', 'solo se toca gpt-oss');
  const { s } = nuevoSistema();
  const a = s.registrar({ modelo: 'openai/gpt-oss-120b', proveedor: 'groq', tokens_in: 1, tokens_out: 1 }).evento.agente;
  const b = s.registrar({ modelo: 'gpt-oss-120b', proveedor: 'groq', tokens_in: 1, tokens_out: 1 }).evento.agente;
  assert.equal(a, b);
  assert.equal(s.equipo.length, 1);
  const mes = s.porMes()[0];
  assert.deepEqual(Object.keys(mes.por_modelo), ['gpt-oss-120b']);
});
