import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sonda-'));
process.env.PDA_SONDA_DIR = path.join(tmp, 'casa');
const { conectarEnv, desconectarEnv, estaConectado, metodoPara, escanear } = await import('../servidor/escaner.js');
const BASE = 'http://127.0.0.1:4321';
const escribir = (rel, txt) => { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, txt); return f; };
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('monorepo Node: la sonda entra por .npmrc (raíz y paquete) y sale limpia', () => {
  escribir('mono/package.json', '{"workspaces":["apps/*","packages/*"]}');
  escribir('mono/packages/core/src/ia.js', "fetch('https://api.anthropic.com/v1/messages', {})");
  escribir('mono/apps/bot/package.json', '{"name":"@x/bot"}');
  const env = escribir('mono/apps/bot/.env', 'ANTHROPIC_API_KEY=a\n');
  escribir('mono/.npmrc', 'save-exact=true\nnode-options=--max-old-space-size=4096\n');
  assert.equal(metodoPara(env).metodo, 'node');
  const [x] = escanear(path.join(tmp, 'mono'), BASE);
  assert.deepEqual(x.ias, ['Claude'], 'mira el código de todo el monorepo');
  const r = conectarEnv(env, 'bot', BASE);
  assert.equal(r.metodo, 'node');
  const raiz = fs.readFileSync(path.join(tmp, 'mono/.npmrc'), 'utf8');
  assert.match(raiz, /node-options=--max-old-space-size=4096 --import=file:\/\/.*sonda\.mjs\?proyecto=bot&puerto=4321/);
  assert.ok(fs.existsSync(path.join(tmp, 'casa', 'sonda.mjs')));
  assert.equal(fs.readFileSync(env, 'utf8'), 'ANTHROPIC_API_KEY=a\n', 'el .env no se toca');
  assert.ok(estaConectado(env));
  desconectarEnv(env);
  assert.equal(fs.readFileSync(path.join(tmp, 'mono/.npmrc'), 'utf8'), 'save-exact=true\nnode-options=--max-old-space-size=4096\n');
  assert.ok(!fs.existsSync(path.join(tmp, 'mono/apps/bot/.npmrc')), 'el .npmrc que creó el mapa se borra');
  assert.ok(!estaConectado(env));
});

test('Python con entorno virtual: la sonda entra por un .pth', () => {
  escribir('py/requirements.txt', 'httpx\n');
  escribir('py/.venv/pyvenv.cfg', 'home = /usr\n');
  fs.mkdirSync(path.join(tmp, 'py/.venv/lib/python3.12/site-packages'), { recursive: true });
  const env = escribir('py/.env', 'OPENAI_API_KEY=b\n');
  const r = conectarEnv(env, 'MiPy', BASE);
  assert.equal(r.metodo, 'python');
  const pth = path.join(tmp, 'py/.venv/lib/python3.12/site-packages/peru_de_agentes.pth');
  assert.match(fs.readFileSync(pth, 'utf8'), /'PROYECTO': "MiPy"/);
  assert.ok(estaConectado(env));
  desconectarEnv(env);
  assert.ok(!fs.existsSync(pth));
});

test('sin package.json ni entorno virtual: la línea del .env, como antes', () => {
  const env = escribir('go/.env', 'ANTHROPIC_API_KEY=c\n');
  escribir('go/go.mod', 'module x\n');
  assert.equal(conectarEnv(env, 'go', BASE).metodo, 'env');
  assert.match(fs.readFileSync(env, 'utf8'), /ANTHROPIC_BASE_URL=http:\/\/127\.0\.0\.1:4321\/anthropic\/go/);
});

test('la sonda desvía fetch hecho a mano al mapa, y con el mapa cerrado va directo', async () => {
  const http = await import('node:http');
  const pedidos = [];
  const mapa = http.createServer((req, res) => {
    if (req.url === '/salud') return res.end(JSON.stringify({ ok: true, version: 'x' }));
    pedidos.push(req.url); res.end('{"desde":"mapa"}');
  });
  await new Promise((r) => mapa.listen(0, '127.0.0.1', r));
  const puerto = mapa.address().port;
  const sonda = path.resolve('sonda/sonda.mjs');
  const codigo = `const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', body: '{}' }); console.log(await r.text());`;
  const salida = await new Promise((listo, falla) => {
    import('node:child_process').then(({ execFile }) => execFile(process.execPath, [`--import=file://${sonda}?proyecto=Mi%20App&puerto=${puerto}`, '--input-type=module', '-e', codigo], (e, out) => (e ? falla(e) : listo(out))));
  });
  mapa.close();
  assert.equal(salida.trim(), '{"desde":"mapa"}');
  assert.deepEqual(pedidos, ['/anthropic/Mi%20App/v1/messages']);
});

test('dice el comando real para reiniciar (el del monorepo primero)', async () => {
  const { comandosDe } = await import('../servidor/escaner.js');
  escribir('cmd/package.json', '{"workspaces":["apps/*"],"scripts":{"test":"x","bot":"x","probar":"x","web":"x","clave":"x"}}');
  escribir('cmd/apps/bot/package.json', '{"scripts":{"dev":"node src/index.js"}}');
  const env = escribir('cmd/apps/bot/.env', 'ANTHROPIC_API_KEY=a\n');
  assert.deepEqual(comandosDe(env), ['npm run bot', 'npm run web']);
});

test('Bun: la sonda entra por bunfig.toml, sin pisar sus secciones, y sale limpia', () => {
  escribir('bun/package.json', '{"name":"b"}');
  escribir('bun/bun.lock', '{}');
  escribir('bun/bunfig.toml', '[install]\nexact = true\n');
  const env = escribir('bun/.env', 'OPENAI_API_KEY=x\n');
  conectarEnv(env, 'b', BASE);
  const toml = fs.readFileSync(path.join(tmp, 'bun/bunfig.toml'), 'utf8');
  assert.match(toml, /^# >>> Perú de Agentes.*\npreload = \[".*sonda\.mjs"\]\n# <<< Perú de Agentes\n\[install\]/);
  desconectarEnv(env);
  assert.equal(fs.readFileSync(path.join(tmp, 'bun/bunfig.toml'), 'utf8'), '[install]\nexact = true\n');
});

test('sin parámetros, la sonda solo se activa en carpetas conectadas', async () => {
  const http = await import('node:http');
  const { execFile } = await import('node:child_process');
  const pedidos = [];
  const mapa = http.createServer((req, res) => {
    if (req.url === '/salud') return res.end(JSON.stringify({ ok: true, version: 'x' }));
    pedidos.push(req.url); res.end('mapa');
  });
  await new Promise((r) => mapa.listen(0, '127.0.0.1', r));
  const puerto = mapa.address().port;
  const casa = path.join(tmp, 'casa');
  fs.mkdirSync(casa, { recursive: true });
  const conectado = escribir('global/conectado/index.mjs', "const r = await fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', body: '{}' }).catch(() => null); console.log(r ? await r.text() : 'directo');");
  const ajeno = escribir('global/ajeno/index.mjs', fs.readFileSync(conectado, 'utf8'));
  fs.writeFileSync(path.join(casa, 'proyectos.json'), JSON.stringify([{ raiz: path.join(tmp, 'global/conectado'), proyecto: 'Mío', puerto }]));
  const correr = (archivo) => new Promise((listo) => execFile(process.execPath, [`--import=file://${path.resolve('sonda/sonda.mjs')}`, archivo],
    { env: { ...process.env, PDA_SONDA_DIR: casa }, timeout: 20000 }, (e, out) => listo(String(out).trim())));
  assert.equal(await correr(conectado), 'mapa');
  await correr(ajeno); // un programa de otra carpeta: la sonda no lo toca (va directo, a donde sea que llegue)
  mapa.close();
  assert.deepEqual(pedidos, ['/openai/M%C3%ADo/v1/chat/completions']);
});
