import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { crearServidor } from '../servidor/index.js';
import { nuevoSistema } from './ayuda.js';

let srv, base, conToken, baseTk;

before(async () => {
  const lim = [{ id: 'd', ambito: 'total', medida: 'usd', periodo: 'dia', tope: 1, umbrales: [1], pausar: true }];
  srv = crearServidor({ sistema: nuevoSistema({ limites: lim, ahora: Date.now() }).s });
  conToken = crearServidor({ sistema: nuevoSistema().s, token: 'secreto' });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  await new Promise((r) => conToken.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  baseTk = `http://127.0.0.1:${conToken.address().port}`;
});
after(() => { srv.close(); conToken.close(); srv.closeAllConnections?.(); conToken.closeAllConnections?.(); });

const enviar = (url, cuerpo, headers = {}) => fetch(`${url}/evento`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
  body: typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo),
});

test('POST /evento válido → 201 con coste', async () => {
  const r = await enviar(base, { modelo: 'claude-x', tokens_in: 1000, tokens_out: 1000 });
  assert.equal(r.status, 201);
  const d = await r.json();
  assert.equal(d.evento.coste.usd, 0.006);
});

test('JSON roto o inválido → 400 con motivo', async () => {
  assert.equal((await enviar(base, '{no es json')).status, 400);
  const r = await enviar(base, { modelo: 'x' });
  assert.equal(r.status, 400);
  assert.ok((await r.json()).errores.length > 0);
});

test('cuerpo demasiado grande → 413', async () => {
  const r = await enviar(base, { modelo: 'x'.repeat(40_000), tokens_in: 1, tokens_out: 1 });
  assert.equal(r.status, 413);
});

test('con TOKEN_EVENTOS exige la cabecera', async () => {
  const ev = { modelo: 'claude-x', tokens_in: 1, tokens_out: 1 };
  assert.equal((await enviar(baseTk, ev)).status, 401);
  assert.equal((await enviar(baseTk, ev, { Authorization: 'Bearer otro' })).status, 401);
  assert.equal((await enviar(baseTk, ev, { Authorization: 'Bearer secreto' })).status, 201);
});

test('/flujo entrega el estado inicial y los eventos nuevos en vivo', async () => {
  const recibidos = await new Promise((ok, mal) => {
    const req = http.get(`${base}/flujo`, (res) => {
      let buf = '';
      res.on('data', (p) => {
        buf += p;
        if (buf.includes('event: inicio') && !req.enviado) { req.enviado = true; enviar(base, { modelo: 'gpt-x', agente: 'zorro', tokens_in: 1, tokens_out: 1 }); }
        if (buf.includes('event: evento')) { req.destroy(); ok(buf); }
      });
    });
    req.on('error', (e) => { if (e.code !== 'ECONNRESET') mal(e); });
    setTimeout(() => mal(new Error('sin evento')), 3000);
  });
  assert.match(recibidos, /"agente":"zorro"/);
});

test('/permiso se apaga al pasar el límite con pausa', async () => {
  assert.equal((await (await fetch(`${base}/permiso?agente=lobo`)).json()).permitido, true);
  const r = await (await enviar(base, { modelo: 'claude-x', tokens_in: 2_000_000, tokens_out: 0 })).json();
  assert.equal(r.alertas[0].pausa, true);
  assert.equal((await (await fetch(`${base}/permiso?agente=lobo`)).json()).permitido, false);
  assert.equal((await fetch(`${base}/permiso?agente=condor`)).status, 400);
});

test('PUT /limites valida y reemplaza', async () => {
  const H = { 'Content-Type': 'application/json' };
  const mal = await fetch(`${base}/limites`, { method: 'PUT', headers: H, body: JSON.stringify({ limites: [{ id: 'x' }] }) });
  assert.equal(mal.status, 400);
  const bien = await fetch(`${base}/limites`, { method: 'PUT', headers: H, body: JSON.stringify({ limites: [] }) });
  assert.equal(bien.status, 200);
  assert.equal((await (await fetch(`${base}/permiso?agente=lobo`)).json()).permitido, true);
});

test('/exportar en CSV y JSON', async () => {
  const csv = await fetch(`${base}/exportar?formato=csv`);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.match(await csv.text(), /^﻿?id,ts,fecha/);
  assert.ok(Array.isArray(await (await fetch(`${base}/exportar?formato=json`)).json()));
  assert.equal((await fetch(`${base}/exportar?formato=xml`)).status, 400);
});

test('/salud responde', async () => {
  const d = await (await fetch(`${base}/salud`)).json();
  assert.equal(d.ok, true);
  assert.ok(d.eventos > 0);
});

test('no deja salir de public/', async () => {
  const codigo = await new Promise((ok) => {
    http.get({ host: '127.0.0.1', port: srv.address().port, path: '/..%2f..%2fpackage.json' }, (res) => { res.resume(); ok(res.statusCode); });
  });
  assert.ok([403, 404].includes(codigo));
  assert.equal((await fetch(`${base}/`)).status, 200);
});

test('POST /borrar con solo_prueba deja los reales', async () => {
  await enviar(base, { modelo: 'claude-x', tokens_in: 1, tokens_out: 1, prueba: true });
  const r = await (await fetch(`${base}/borrar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ solo_prueba: true }) })).json();
  assert.equal(r.ok, true);
  assert.ok(r.borrados >= 1);
  const ev = await (await fetch(`${base}/exportar?formato=json`)).json();
  assert.ok(ev.length > 0 && ev.every((e) => !e.prueba));
});

test('POST /borrar exige token si hay token', async () => {
  assert.equal((await fetch(`${baseTk}/borrar`, { method: 'POST', headers: { 'Content-Type': 'application/json' } })).status, 401);
});

test('rechaza pedidos con un Host que no es local (DNS rebinding)', async () => {
  const { hostPermitido } = await import('../servidor/index.js');
  assert.equal(hostPermitido('127.0.0.1:4321'), true);
  assert.equal(hostPermitido('localhost:4321'), true);
  assert.equal(hostPermitido('evil.example.com:4321'), false);
  assert.equal(hostPermitido('192.168.1.5:4321'), false);
  assert.equal(hostPermitido('192.168.1.5:4321', ['192.168.1.5']), true);
});

test('direcciones raras no dan error interno: mal escritas → 400, con byte nulo → 404, y salir de public/ → 403', async () => {
  const pedir = (ruta) => new Promise((ok, mal) => {
    http.get({ host: '127.0.0.1', port: srv.address().port, path: ruta }, (r) => { r.resume(); r.on('end', () => ok(r.statusCode)); }).on('error', mal);
  });
  assert.equal(await pedir('/%E0%A4%A'), 400);
  assert.equal(await pedir('/index.html%00'), 404);
  assert.equal(await pedir('/..%2f.env'), 403);
  assert.equal(await pedir('/datos/eventos.jsonl'), 404);
});

test('las respuestas llevan cabeceras de seguridad (página y API)', async () => {
  for (const ruta of ['/', '/salud']) {
    const r = await fetch(`${base}${ruta}`);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff', ruta);
    assert.equal(r.headers.get('x-frame-options'), 'DENY', ruta);
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer', ruta);
  }
});
