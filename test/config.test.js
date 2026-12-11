import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { crearServidor } from '../servidor/index.js';
import { validarCambios, escribirEnv, verConfig, probarProveedor } from '../servidor/configuracion.js';
import { nuevoSistema } from './ayuda.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pda-config-'));
const archivoEnv = path.join(dir, '.env');
const plantilla = path.join(dir, '.env.example');
fs.writeFileSync(plantilla, '# comentario que no se toca\nPUERTO=4321\nGEMINI_API_KEY=\nGEMINI_MODELO=\n');

let srv, base, env, cambios = 0, probados = [];
before(async () => {
  env = {};
  srv = crearServidor({ sistema: nuevoSistema().s, env, archivoEnv, plantillaEnv: plantilla,
    alCambiarConfig: () => { cambios++; },
    probar: async (prov, e) => { probados.push([prov, e.GEMINI_API_KEY]); return e.GEMINI_API_KEY === 'buena' ? { ok: true, modelos: ['gemini-a', 'gemini-b'] } : { ok: false, error: 'La llave no es válida o no tiene permiso.' }; } });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => { srv.close(); srv.closeAllConnections?.(); fs.rmSync(dir, { recursive: true }); });

const post = (ruta, cuerpo, headers = {}) => fetch(`${base}${ruta}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(cuerpo) });

test('valida lo que se puede guardar', () => {
  assert.equal(validarCambios({ GEMINI_API_KEY: 'AIza-bien_1' }).ok, true);
  assert.equal(validarCambios({ PUERTO: '80' }).ok, false);                          // no se toca desde el mapa
  assert.equal(validarCambios({ GEMINI_API_KEY: 'a\nPUERTO=1' }).ok, false);         // no se pueden colar líneas
  assert.equal(validarCambios({ ANTHROPIC_ADMIN_KEY: 'sk-ant-api03-x' }).ok, false); // llave normal en el campo admin
  assert.equal(validarCambios({ ANTHROPIC_API_KEY: 'sk-ant-admin01-x' }).ok, false); // admin en el campo normal
  assert.equal(validarCambios({ OLLAMA_URL: 'javascript:alert(1)' }).ok, false);
  assert.equal(validarCambios({ GEMINI_API_KEY: '' }).ok, true);                     // vacío = borrar
});

test('escribe el .env sin tocar comentarios ni otras líneas', () => {
  const f = path.join(dir, 'otro.env');
  escribirEnv(f, plantilla, { GEMINI_API_KEY: 'k1', OLLAMA_MODELO: 'llama3.2' });
  const t = fs.readFileSync(f, 'utf8');
  assert.match(t, /# comentario que no se toca/);
  assert.match(t, /^PUERTO=4321$/m);
  assert.match(t, /^GEMINI_API_KEY=k1$/m);
  assert.match(t, /^OLLAMA_MODELO=llama3\.2$/m);
  escribirEnv(f, plantilla, { GEMINI_API_KEY: 'k2' });
  assert.equal(fs.readFileSync(f, 'utf8').match(/GEMINI_API_KEY=/g).length, 1);
});

test('GET /config dice qué hay pero nunca muestra una llave', async () => {
  env.GEMINI_API_KEY = 'secreta-123';
  const txt = await (await fetch(`${base}/config`)).text();
  assert.ok(!txt.includes('secreta-123'));
  const d = JSON.parse(txt);
  assert.equal(d.config.GEMINI_API_KEY.puesta, true);
  assert.equal(d.editable, true);
  delete env.GEMINI_API_KEY;
});

test('probar usa lo escrito sin guardarlo, y devuelve los modelos', async () => {
  const r = await post('/config/probar', { proveedor: 'google', valores: { GEMINI_API_KEY: 'buena' } });
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).modelos, ['gemini-a', 'gemini-b']);
  assert.equal(env.GEMINI_API_KEY, undefined);
  const mala = await post('/config/probar', { proveedor: 'google', valores: { GEMINI_API_KEY: 'mala' } });
  assert.equal(mala.status, 400);
  assert.match((await mala.json()).errores[0], /no es válida/);
});

test('guardar escribe el .env, aplica sin reiniciar y avisa', async () => {
  const r = await post('/config', { cambios: { GEMINI_API_KEY: 'buena', GEMINI_MODELO: 'gemini-a' } });
  assert.equal(r.status, 200);
  assert.equal(env.GEMINI_API_KEY, 'buena');
  assert.equal(cambios, 1);
  assert.match(fs.readFileSync(archivoEnv, 'utf8'), /^GEMINI_MODELO=gemini-a$/m);
  assert.ok(!JSON.stringify(await r.json()).includes('buena'));
  // y el proveedor queda listo para las tareas
  assert.equal((await (await fetch(`${base}/proveedores`)).json()).proveedores.google.listo, true);
});

test('otra página web no puede guardar llaves ni dar tareas', async () => {
  assert.equal((await post('/config', { cambios: { GEMINI_API_KEY: 'x' } }, { Origin: 'https://malo.example' })).status, 403);
  assert.equal((await post('/tarea', { agente: 'cuy', texto: 'gasta' }, { Origin: 'https://malo.example' })).status, 403);
  // un formulario de texto plano (que no necesita permiso CORS) tampoco
  const r = await fetch(`${base}/config`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ cambios: { GEMINI_API_KEY: 'x' } }) });
  assert.equal(r.status, 403);
  assert.equal(env.GEMINI_API_KEY, 'buena');
});

test('la propia página sí puede', async () => {
  const r = await post('/config', { cambios: { GEMINI_MODELO: 'gemini-b' } }, { Origin: base });
  assert.equal(r.status, 200);
});

test('probar Gemini filtra modelos que no generan texto y no gasta', async () => {
  let pedido;
  const r = await probarProveedor('google', { GEMINI_API_KEY: 'k' }, async (url, o) => { pedido = { url, o };
    return Response.json({ models: [{ name: 'models/gemini-x', supportedGenerationMethods: ['generateContent'] }, { name: 'models/embedding-1', supportedGenerationMethods: ['embedContent'] }] }); });
  assert.deepEqual(r.modelos, ['gemini-x']);
  assert.match(pedido.url, /\/v1beta\/models/);
  assert.equal(pedido.o.headers['x-goog-api-key'], 'k');
});

test('verConfig no expone llaves', () => {
  const v = verConfig({ ANTHROPIC_API_KEY: 'sk-ant-api03-zzz', ANTHROPIC_MODELO: 'claude-haiku-5-5' });
  assert.ok(!JSON.stringify(v).includes('zzz'));
  assert.equal(v.ANTHROPIC_MODELO.valor, 'claude-haiku-5-5');
});

test('los proyectos agregados aparecen esperando hasta su primera llamada', async () => {
  const p = (r, c) => post(r, c);
  assert.equal((await p('/proyectos', { nombre: 'NveritAI', ia: 'anthropic' })).status, 200);
  let lista = (await (await fetch(`${base}/proyectos`)).json()).proyectos;
  assert.deepEqual(lista.map((x) => [x.nombre, x.estado, x.ia]), [['NveritAI', 'sin-linea', 'anthropic']]);
  assert.equal((await p('/proyectos', { nombre: '<script>' })).status, 400);
  assert.equal((await post('/proyectos', { nombre: 'X' }, { Origin: 'https://malo.example' })).status, 403);
  await p('/proyectos/quitar', { nombre: 'NveritAI' });
  lista = (await (await fetch(`${base}/proyectos`)).json()).proyectos;
  assert.equal(lista.length, 0);
});
