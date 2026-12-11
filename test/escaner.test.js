import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { escanear, conectarEnv, desconectarEnv, planDeEnv, modelosDeEnv } from '../servidor/escaner.js';
import { crearServidor } from '../servidor/index.js';
import { nuevoSistema } from './ayuda.js';

const BASE = 'http://127.0.0.1:4321';
let raiz;
const escribir = (rel, txt) => { const f = path.join(raiz, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, txt); return f; };

before(() => {
  raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'pda-esc-'));
  escribir('NveritAI/apps/bot/.env', '# bot\nANTHROPIC_API_KEY=sk-ant-api03-SECRETA\nPUERTO=3000\n');
  escribir('NveritAI/apps/bot/node_modules/x/.env', 'ANTHROPIC_API_KEY=no-cuenta\n');
  escribir('RuraPage/.env', 'OPENAI_API_KEY=sk-x\r\nANTHROPIC_API_KEY=sk-ant-y\r\n');
  escribir('BotDeepSeek/.env', 'OPENAI_API_KEY=sk-ds\nOPENAI_BASE_URL=https://api.deepseek.com\n');
  escribir('Tienda/.env', 'GEMINI_API_KEY=AIza\n');
  escribir('SinIA/.env', 'DATABASE_URL=postgres://x\n');
});
after(() => fs.rmSync(raiz, { recursive: true }));

test('encuentra los .env con llaves de IA y su proyecto, sin node_modules ni proyectos sin IA', () => {
  const l = escanear(raiz, BASE).sort((a, b) => a.proyecto.localeCompare(b.proyecto));
  assert.deepEqual(l.map((x) => [x.proyecto, x.ias.join('+')]), [['BotDeepSeek', 'DeepSeek'], ['NveritAI', 'Claude'], ['RuraPage', 'Claude+OpenAI'], ['Tienda', 'Gemini']]);
  assert.ok(!JSON.stringify(l.map(({ proyecto, relativo, ias, avisos }) => ({ proyecto, relativo, ias, avisos }))).includes('SECRETA'));
});

test('arma la línea correcta para cada IA, incluso APIs compatibles', () => {
  assert.equal(planDeEnv('OPENAI_API_KEY=x\nOPENAI_BASE_URL=https://api.groq.com/openai/v1\n', 'p', BASE).lineas[0].valor, `${BASE}/groq/p/v1`);
  assert.equal(planDeEnv('ANTHROPIC_API_KEY=x\n', 'Mi App', BASE).lineas[0].valor, `${BASE}/anthropic/Mi%20App`);
  assert.equal(planDeEnv('OPENAI_API_KEY=x\nOPENAI_BASE_URL=https://raro.example/v1\n', 'p', BASE).lineas.length, 0);
});

test('conectar y desconectar deja el archivo exactamente como estaba', () => {
  for (const rel of ['NveritAI/apps/bot/.env', 'RuraPage/.env', 'BotDeepSeek/.env']) {
    const f = path.join(raiz, rel), antes = fs.readFileSync(f, 'utf8');
    const r = conectarEnv(f, rel.split('/')[0], BASE);
    assert.equal(r.cambiado, true);
    const conectado = fs.readFileSync(f, 'utf8');
    assert.match(conectado, /Perú de Agentes/);
    // Conectar dos veces no duplica
    conectarEnv(f, rel.split('/')[0], BASE);
    assert.equal(fs.readFileSync(f, 'utf8'), conectado);
    desconectarEnv(f);
    assert.equal(fs.readFileSync(f, 'utf8'), antes, rel);
  }
});

test('reemplaza una dirección previa dejándola comentada, y la recupera al desconectar', () => {
  const f = path.join(raiz, 'BotDeepSeek/.env');
  conectarEnv(f, 'BotDeepSeek', BASE);
  const t = fs.readFileSync(f, 'utf8');
  assert.match(t, /^# \[Perú de Agentes\] OPENAI_BASE_URL=https:\/\/api\.deepseek\.com$/m);
  assert.match(t, /^OPENAI_BASE_URL=http:\/\/127\.0\.0\.1:4321\/deepseek\/BotDeepSeek\/v1$/m);
  desconectarEnv(f);
  assert.match(fs.readFileSync(f, 'utf8'), /^OPENAI_BASE_URL=https:\/\/api\.deepseek\.com$/m);
});

test('por HTTP: busca, conecta solo lo encontrado y registra los proyectos', async () => {
  const srv = crearServidor({ sistema: nuevoSistema().s });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const b = `http://127.0.0.1:${srv.address().port}`;
  const post = (ruta, c) => fetch(b + ruta, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(c) }).then((r) => r.json());
  const fuera = path.join(raiz, 'SinIA/.env');
  const r0 = await post('/proyectos/conectar', { envs: [fuera] });
  assert.equal(r0.resultados[0].ok, false);                                       // no se buscó: no se toca
  const bus = await post('/proyectos/buscar', { carpeta: raiz });
  assert.ok(!JSON.stringify(bus).includes('SECRETA'));
  const nv = bus.encontrados.find((x) => x.proyecto === 'NveritAI');
  const r1 = await post('/proyectos/conectar', { envs: [nv.env] });
  assert.equal(r1.resultados[0].cambiado, true);
  assert.match(fs.readFileSync(nv.env, 'utf8'), new RegExp(`ANTHROPIC_BASE_URL=${b}/anthropic/NveritAI`));
  const lista = (await (await fetch(`${b}/proyectos`)).json()).proyectos;
  assert.deepEqual(lista.map((x) => [x.nombre, x.estado]), [['NveritAI', 'esperando']]);
  await post('/proyectos/desconectar', { envs: [nv.env] });
  assert.ok(!fs.readFileSync(nv.env, 'utf8').includes('Perú de Agentes'));
  assert.equal((await post('/proyectos/buscar', { carpeta: path.join(raiz, 'no-existe') })).errores[0], 'Esa carpeta no existe.');
  srv.close(); srv.closeAllConnections?.();
});

test('si eliges la carpeta del proyecto, todo se llama como el proyecto y encuentra varios .env', () => {
  const p = path.join(raiz, 'Monorepo');
  escribir('Monorepo/package.json', '{}');
  escribir('Monorepo/apps/bot/.env', 'ANTHROPIC_API_KEY=x\n');
  escribir('Monorepo/apps/web/.env.local', 'OPENAI_API_KEY=y\n');
  escribir('Monorepo/apps/web/.env.production', 'OPENAI_API_KEY=y\n');
  const l = escanear(p, BASE);
  assert.deepEqual(l.map((x) => [x.proyecto, x.relativo.split(path.sep).join('/')]).sort(),
    [['Monorepo', 'apps/bot/.env'], ['Monorepo', 'apps/web/.env.local']]);   // producción no se toca
});

test('«Quitar» un proyecto borra las líneas que puso el mapa y deja el .env como estaba', async () => {
  const srv = crearServidor({ sistema: nuevoSistema().s });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const b = `http://127.0.0.1:${srv.address().port}`;
  const post = (ruta, c) => fetch(b + ruta, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(c) }).then((r) => r.json());
  const f = path.join(raiz, 'RuraPage/.env'), antes = fs.readFileSync(f, 'utf8');
  await post('/proyectos/buscar', { carpeta: raiz });
  await post('/proyectos/conectar', { envs: [f] });
  assert.notEqual(fs.readFileSync(f, 'utf8'), antes);
  let lista = (await (await fetch(`${b}/proyectos`)).json()).proyectos;
  assert.equal(lista.find((x) => x.nombre === 'RuraPage').estado, 'esperando');
  const r = await post('/proyectos/quitar', { nombre: 'RuraPage' });
  assert.deepEqual(r.limpiados, [f]);
  assert.equal(fs.readFileSync(f, 'utf8'), antes);
  lista = (await (await fetch(`${b}/proyectos`)).json()).proyectos;
  assert.ok(!lista.find((x) => x.nombre === 'RuraPage'));
  srv.close(); srv.closeAllConnections?.();
});

test('modelosDeEnv: .env.local manda sobre .env y solo devuelve nombres de modelo, nunca llaves', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pda-modelos-'));
  fs.writeFileSync(path.join(dir, '.env'), 'GEMINI_API_KEY=AIzaSECRETO123\nGEMINI_MODEL=gemini-3.8-flash\nOPENAI_MODEL=gpt-5.4-mini\nAPP_MODEL_NAME=hola\n');
  fs.writeFileSync(path.join(dir, '.env.local'), 'GEMINI_MODEL=gemini-3.5-flash-lite\n');
  const r = modelosDeEnv(path.join(dir, '.env.local'));
  assert.deepEqual(r.map((m) => [m.variable, m.valor, m.archivo]), [['GEMINI_MODEL', 'gemini-3.5-flash-lite', '.env.local'], ['OPENAI_MODEL', 'gpt-5.4-mini', '.env']]);
  assert.ok(!JSON.stringify(r).includes('SECRETO'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('la ruta de búsqueda devuelve modelosEnv (el modelo que pide el .env.local)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pda-ruta-'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"demo"}');
  fs.writeFileSync(path.join(dir, '.env.local'), 'GEMINI_API_KEY=AIzaNOSEVE\nGEMINI_MODEL=gemini-3.5-flash-lite\n');
  fs.writeFileSync(path.join(dir, 'a.js'), "import { GoogleGenAI } from '@google/genai'; const m = process.env.GEMINI_MODEL || 'gemini-3.8-flash';");
  const r = escanear(dir, BASE);
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].modelosEnv.map((m) => m.valor), ['gemini-3.5-flash-lite']);
  assert.deepEqual(r[0].modelos, ['gemini-3.8-flash']);
  fs.rmSync(dir, { recursive: true, force: true });
});
