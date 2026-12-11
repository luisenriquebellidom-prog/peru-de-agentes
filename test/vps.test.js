import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { crearServidor } from '../servidor/index.js';
import { crearAcceso, validarAcceso } from '../servidor/acceso.js';
import { nuevoSistema } from './ayuda.js';

const CLAVE = 'una-clave-larga-123';
const TOKEN = 'tok_ABCDEFGHIJKLMNOP1234';
let srv, base, falso, baseFalso, recibido;

before(async () => {
  // Un «Anthropic» falso para ver que el intermediario funciona con /k/<TOKEN>/.
  falso = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
      recibido = { url: req.url, llave: req.headers['x-api-key'] };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: 'm', type: 'message', model: 'claude-x', content: [], usage: { input_tokens: 10, output_tokens: 5 } }));
    });
  });
  await new Promise((r) => falso.listen(0, '127.0.0.1', r));
  baseFalso = `http://127.0.0.1:${falso.address().port}`;
  srv = crearServidor({
    sistema: nuevoSistema({ ahora: Date.now() }).s, token: TOKEN, dominio: 'mapa.ejemplo.com',
    acceso: crearAcceso({ clave: CLAVE, token: TOKEN }), env: { PROXY_ANTHROPIC_URL: baseFalso },
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => { srv.close(); falso.close(); srv.closeAllConnections?.(); falso.closeAllConnections?.(); });

// fetch no deja cambiar Host: se usa http.request para simular que el pedido llega por el dominio (como desde Caddy).
function pedir(ruta, { method = 'GET', headers = {}, body = null, host = 'mapa.ejemplo.com' } = {}) {
  return new Promise((ok, mal) => {
    const r = http.request(`${base}${ruta}`, { method, headers: { Host: host, ...headers } }, (res) => {
      let t = ''; res.on('data', (c) => (t += c)); res.on('end', () => ok({ estado: res.statusCode, headers: res.headers, texto: t, json: () => JSON.parse(t) }));
    });
    r.on('error', mal);
    if (body) r.write(body);
    r.end();
  });
}
async function entrar(clave = CLAVE, ip = '9.9.9.9') {
  return pedir('/acceso', { method: 'POST', body: `clave=${encodeURIComponent(clave)}`, headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Forwarded-For': ip } });
}
const galleta = (r) => r.headers['set-cookie'][0].split(';')[0];

test('validarAcceso exige clave y token largos', () => {
  assert.equal(validarAcceso({ clave: 'corta', token: 'x' }).length, 2);
  assert.deepEqual(validarAcceso({ clave: CLAVE, token: TOKEN }), []);
  assert.equal(validarAcceso({ clave: CLAVE, token: 'tiene espacios y mas de 16' }).length, 1);
});

test('sin sesión: el mapa redirige a /acceso y las rutas de datos responden 401', async () => {
  const r = await pedir('/');
  assert.equal(r.estado, 303);
  assert.equal(r.headers.location, '/acceso');
  for (const ruta of ['/config', '/flujo', '/resumen', '/exportar', '/limites', '/index.js']) assert.equal((await pedir(ruta)).estado, 401, ruta);
  assert.equal((await pedir('/acceso')).estado, 200);
});

test('aunque el pedido venga de 127.0.0.1 (Caddy), sin sesión no se puede cambiar nada', async () => {
  const r = await pedir('/config', { method: 'POST', host: '127.0.0.1', headers: { 'Content-Type': 'application/json' }, body: '{"valores":{}}' });
  assert.equal(r.estado, 401);
});

test('/salud sin sesión solo dice que está vivo', async () => {
  const d = (await pedir('/salud')).json();
  assert.deepEqual(Object.keys(d).sort(), ['acceso', 'ok', 'version']);
});

test('otro dominio en Host se rechaza', async () => {
  assert.equal((await pedir('/acceso', { host: 'malo.com' })).estado, 421);
});

test('clave incorrecta → 401; con la buena → cookie segura y entra', async () => {
  const mal = await entrar('no-es-la-clave', '1.1.1.1');
  assert.equal(mal.estado, 401);
  assert.equal(mal.headers['set-cookie'], undefined);
  const r = await entrar();
  assert.equal(r.estado, 303);
  const c = r.headers['set-cookie'][0];
  for (const x of ['HttpOnly', 'Secure', 'SameSite=Strict']) assert.ok(c.includes(x), x);
  const cfg = await pedir('/config', { headers: { Cookie: galleta(r) } });
  assert.equal(cfg.estado, 200);
  const d = cfg.json();
  assert.equal(d.vps.prefijo, `/k/${TOKEN}`);
  assert.ok(!JSON.stringify(d.config).includes(CLAVE));
});

test('con sesión se pueden cambiar cosas desde la página (origen https del dominio)', async () => {
  const c = galleta(await entrar());
  const ok = await pedir('/limites', { method: 'PUT', headers: { Cookie: c, 'Content-Type': 'application/json', Origin: 'https://mapa.ejemplo.com' }, body: JSON.stringify({ limites: [] }) });
  assert.equal(ok.estado, 200);
  const otra = await pedir('/limites', { method: 'PUT', headers: { Cookie: c, 'Content-Type': 'application/json', Origin: 'https://malo.com' }, body: JSON.stringify({ limites: [] }) });
  assert.equal(otra.estado, 403);
});

test('en el VPS no se buscan carpetas ni se instala la sonda', async () => {
  const c = galleta(await entrar());
  const r = await pedir('/proyectos/buscar', { method: 'POST', headers: { Cookie: c, 'Content-Type': 'application/json' }, body: '{"carpeta":"/"}' });
  assert.equal(r.estado, 400);
});

test('después de 5 claves malas desde la misma IP, bloquea 15 minutos (aunque ponga la buena)', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await entrar('mala-mala-mala', '5.5.5.5')).estado, 401);
  assert.equal((await entrar(CLAVE, '5.5.5.5')).estado, 429);
  assert.equal((await entrar(CLAVE, '6.6.6.6')).estado, 303);
});

test('salir borra la sesión', async () => {
  const c = galleta(await entrar());
  await pedir('/salir', { headers: { Cookie: c } });
  assert.equal((await pedir('/config', { headers: { Cookie: c } })).estado, 401);
});

test('proyectos: /k/<TOKEN>/anthropic/... pasa al proveedor y se anota; token malo → 401', async () => {
  const cuerpo = JSON.stringify({ model: 'claude-x', max_tokens: 5, messages: [{ role: 'user', content: 'hola' }] });
  const h = { 'Content-Type': 'application/json', 'x-api-key': 'sk-ant-del-proyecto' };
  const r = await pedir(`/k/${TOKEN}/anthropic/finkiva/v1/messages`, { method: 'POST', headers: h, body: cuerpo });
  assert.equal(r.estado, 200);
  assert.equal(recibido.url, '/v1/messages');
  assert.equal(recibido.llave, 'sk-ant-del-proyecto');
  const malo = await pedir('/k/token-equivocado-123456/anthropic/finkiva/v1/messages', { method: 'POST', headers: h, body: cuerpo });
  assert.equal(malo.estado, 401);
  // Sin /k/ ni sesión, el intermediario no se abre.
  assert.equal((await pedir('/anthropic/finkiva/v1/messages', { method: 'POST', headers: h, body: cuerpo })).estado, 401);
});

test('el token de proyecto no abre el mapa ni la configuración', async () => {
  assert.equal((await pedir(`/k/${TOKEN}/config`)).estado, 404);
  assert.equal((await pedir(`/k/${TOKEN}/`)).estado, 404);
  assert.equal((await pedir(`/k/${TOKEN}/permiso`)).estado, 200);
});

test('/evento con Authorization: Bearer <TOKEN> funciona sin sesión', async () => {
  const r = await pedir('/evento', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ modelo: 'claude-x', tokens_in: 1, tokens_out: 1 }) });
  assert.equal(r.estado, 201);
  const sin = await pedir('/evento', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ modelo: 'claude-x', tokens_in: 1, tokens_out: 1 }) });
  assert.equal(sin.estado, 401);
});
