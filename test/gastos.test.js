// Tarifas con fecha, gasto mensual, límites con respuesta (subir, posponer, ignorar), avisos al celular
// y «Actualizar tarifas».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { calcularCoste, buscarTarifa } from '../servidor/costes.js';
import { aplicarTarifas, compararTarifas, leerListaDeTarifas, descargarTarifas } from '../servidor/tarifas.js';
import { crearAvisador, canalesAvisos, temaAleatorio } from '../servidor/avisos.js';
import { crearServidor, restaurar, cargarTarifas } from '../servidor/index.js';
import { validarCambios } from '../servidor/configuracion.js';
import { nuevoSistema, TARIFAS } from './ayuda.js';

const DIA = 24 * 3600_000;
const AYER = Date.UTC(2026, 10, 26, 15), HOY = Date.UTC(2026, 10, 27, 15);
const ev = (x) => ({ modelo: 'claude-sonnet-5-5', proveedor: 'anthropic', tokens_in: 1_000_000, tokens_out: 1_000_000, fuente: 'api', ...x });

/* ---------- Tarifas con fecha ---------- */

const CON_HISTORIA = { modelos: [
  { patron: 'claude-sonnet-5-5', proveedor: 'anthropic', entrada: 3, salida: 15, verificado: true },
  { patron: 'claude-sonnet-5-5', proveedor: 'anthropic', entrada: 2, salida: 10, verificado: true, desde: new Date(HOY - 3600_000).toISOString() },
] };

test('cada gasto se cobra con la tarifa de su día', () => {
  assert.equal(calcularCoste(ev({ ts: AYER }), CON_HISTORIA).usd, 18); // precio viejo
  assert.equal(calcularCoste(ev({ ts: HOY }), CON_HISTORIA).usd, 12); // precio nuevo
});

test('una tarifa de otro proveedor no se usa', () => {
  assert.equal(buscarTarifa('claude-sonnet-5-5', CON_HISTORIA, { proveedor: 'openrouter' }), null);
  assert.ok(buscarTarifa('claude-sonnet-5-5', CON_HISTORIA, { proveedor: 'anthropic' }));
});

test('precio de caché propio de cada modelo y tramo de prompt largo', () => {
  const T = { modelos: [
    { patron: 'claude-sonnet-5-5', proveedor: 'anthropic', entrada: 2, salida: 10, cache_lectura: 0.1, verificado: true },
    { patron: 'claude-haiku-5-5', proveedor: 'anthropic', entrada: 0.1, salida: 0.5, cache_lectura: 0.01, verificado: true,
      largo: { desde_tokens: 100_000, entrada: 0.5, salida: 2.5, cache_lectura: 0.05 } },
    { patron: 'gpt-4o-mini', proveedor: 'openai', entrada: 0.15, salida: 0.6, cache_lectura: 0.075, verificado: true },
    { patron: 'gpt-x', proveedor: 'openai', entrada: 1, salida: 1, verificado: true },
  ] };
  // Sonnet 5.5: 500k normales × 2 + 500k de caché × 0.10 = 1.05
  assert.equal(calcularCoste(ev({ tokens_out: 0, cache_lectura: 500_000 }), T).usd, 1.05);
  // Haiku 5.5 corto (50k) y largo (200k)
  assert.equal(calcularCoste(ev({ modelo: 'claude-haiku-5-5', tokens_in: 50_000, tokens_out: 0 }), T).usd, 0.005);
  assert.equal(calcularCoste(ev({ modelo: 'claude-haiku-5-5', tokens_in: 200_000, tokens_out: 0 }), T).usd, 0.1);
  // OpenAI con caché conocida
  assert.equal(calcularCoste(ev({ modelo: 'gpt-4o-mini', proveedor: 'openai', tokens_in: 1_000_000, tokens_out: 0, cache_lectura: 1_000_000 }), T).usd, 0.075);
  // OpenAI sin precio de caché: se cobra como entrada normal (nunca por debajo de lo real)
  assert.equal(calcularCoste(ev({ modelo: 'gpt-x', proveedor: 'openai', tokens_out: 0, cache_lectura: 1_000_000 }), T).usd, 1);
});

test('las tarifas de fábrica tienen los precios oficiales de Sonnet, Opus y Haiku 5.5', () => {
  const t = JSON.parse(fs.readFileSync(new URL('../config/tarifas.json', import.meta.url), 'utf8'));
  const p = (m, prov = 'anthropic') => buscarTarifa(m, t, { proveedor: prov });
  assert.deepEqual([p('claude-sonnet-5-5').entrada, p('claude-sonnet-5-5').salida], [2, 10]);
  assert.deepEqual([p('claude-opus-5-5').entrada, p('claude-opus-5-5').salida], [4, 20]);
  assert.deepEqual([p('claude-haiku-5-5').entrada, p('claude-haiku-5-5').salida], [0.1, 0.5]);
  assert.equal(p('gpt-4o-mini', 'openai').entrada, 0.15);
  assert.equal(p('claude-sonnet-raro').verificado, false); // regla de respaldo: aproximada
});

test('cambiar tarifas no reescribe lo ya cobrado; solo completa lo que no tenía precio', () => {
  const { s } = nuevoSistema({ ahora: HOY });
  s.registrar({ modelo: 'claude-x', tokens_in: 1_000_000, tokens_out: 0 });
  s.registrar({ modelo: 'misterio-1', proveedor: 'otro', tokens_in: 1_000_000, tokens_out: 0 });
  assert.deepEqual(s.eventos.map((e) => e.coste.usd), [1, 0]);
  const n = s.ponerTarifas({ modelos: [
    { patron: 'claude', proveedor: 'anthropic', entrada: 99, salida: 99, verificado: true },
    { patron: 'misterio', proveedor: 'otro', entrada: 4, salida: 4, verificado: true },
  ] });
  assert.equal(n, 1);
  assert.deepEqual(s.eventos.map((e) => e.coste.usd), [1, 4]);
});

test('al reiniciar se respeta el coste guardado, y los datos viejos se migran una vez', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pda-'));
  const f = path.join(dir, 'eventos.jsonl');
  fs.writeFileSync(f, [
    JSON.stringify({ ts: AYER, modelo: 'claude-x', proveedor: 'anthropic', agente: 'zorro', tokens_in: 1_000_000, tokens_out: 0, _coste: { usd: 7, origen: 'tarifa', clase: 'medido', tarifa_verificada: true } }),
    JSON.stringify({ ts: AYER, modelo: 'claude-x', proveedor: 'anthropic', agente: 'zorro', tokens_in: 1_000_000, tokens_out: 0 }),
  ].join('\n') + '\n');
  const { s } = nuevoSistema({ ahora: HOY });
  assert.equal(restaurar(s, f), 2);
  assert.deepEqual(s.eventos.map((e) => e.coste.usd), [7, 1]);
  const lineas = fs.readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lineas.map((l) => l._coste.usd), [7, 1]); // la segunda quedó fijada
});

test('cargarTarifas suma lo aceptado a las tarifas de fábrica', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pda-'));
  const f = path.join(dir, 'tarifas.json');
  fs.writeFileSync(f, JSON.stringify({ actualizado: '2026-12-01', modelos: [{ patron: 'nuevo-1', proveedor: 'openai', entrada: 1, salida: 2, verificado: true }] }));
  const t = cargarTarifas({ actualizado: '2026-11-27', modelos: [...TARIFAS.modelos] }, f);
  assert.equal(t.modelos.length, TARIFAS.modelos.length + 1);
  assert.equal(t.actualizado, '2026-12-01');
});

/* ---------- Actualizar tarifas ---------- */

test('lee el formato de LiteLLM: precio por token → por millón, solo chat y proveedores conocidos', () => {
  const r = leerListaDeTarifas(JSON.stringify({
    sample_spec: { input_cost_per_token: 1 },
    'claude-sonnet-5-5': { litellm_provider: 'anthropic', mode: 'chat', input_cost_per_token: 2e-6, output_cost_per_token: 1e-5, cache_read_input_token_cost: 1e-7 },
    'gemini/gemini-2.5-pro': { litellm_provider: 'gemini', mode: 'chat', input_cost_per_token: 1.25e-6, output_cost_per_token: 1e-5,
      input_cost_per_token_above_200k_tokens: 2.5e-6, output_cost_per_token_above_200k_tokens: 1.5e-5 },
    'text-embedding-3-small': { litellm_provider: 'openai', mode: 'embedding', input_cost_per_token: 2e-8, output_cost_per_token: 0 },
    'bedrock/claude-x': { litellm_provider: 'bedrock', mode: 'chat', input_cost_per_token: 1e-6, output_cost_per_token: 1e-6 },
    'raro': { litellm_provider: 'openai', mode: 'chat', input_cost_per_token: -1, output_cost_per_token: 1 },
  }));
  assert.ok(r.ok);
  assert.deepEqual(r.modelos.map((m) => m.patron), ['claude-sonnet-5-5', 'gemini-2.5-pro']);
  assert.deepEqual(r.modelos[0], { patron: 'claude-sonnet-5-5', proveedor: 'anthropic', entrada: 2, salida: 10, cache_lectura: 0.1 });
  assert.equal(r.modelos[1].proveedor, 'google');
  assert.deepEqual(r.modelos[1].largo, { desde_tokens: 200_000, entrada: 2.5, salida: 15 });
});

test('rechaza listas que no son JSON o no traen nada útil', () => {
  assert.equal(leerListaDeTarifas('<html>').ok, false);
  assert.equal(leerListaDeTarifas('{"modelos":[{"patron":"x","proveedor":"marte","entrada":1,"salida":1}]}').ok, false);
});

test('aplicar: nuevo sin fecha, cambio con fecha, igual se marca verificado', () => {
  const base = { modelos: [
    { patron: 'claude-sonnet-5-5', proveedor: 'anthropic', entrada: 3, salida: 15, verificado: false },
    { patron: 'gpt-4o-mini', proveedor: 'openai', entrada: 0.15, salida: 0.6, verificado: false },
  ] };
  const { tarifas, agregados, cambiados } = aplicarTarifas(base, [
    { patron: 'claude-sonnet-5-5', proveedor: 'anthropic', entrada: 2, salida: 10 },
    { patron: 'gpt-4o-mini', proveedor: 'openai', entrada: 0.15, salida: 0.6 },
    { patron: 'gpt-6-luna', proveedor: 'openai', entrada: 0.1, salida: 0.5 },
  ], { ahora: HOY });
  assert.deepEqual([agregados, cambiados], [1, 1]);
  assert.equal(base.modelos[1].verificado, false); // no muta lo que recibe
  assert.equal(tarifas.modelos[1].verificado, true);
  const luna = tarifas.modelos.find((t) => t.patron === 'gpt-6-luna');
  assert.equal(luna.desde, undefined);
  const nueva = tarifas.modelos.find((t) => t.patron === 'claude-sonnet-5-5' && t.desde);
  assert.equal(nueva.desde, new Date(HOY).toISOString());
  // lo de ayer sigue con el precio viejo
  assert.equal(calcularCoste(ev({ ts: AYER }), tarifas).usd, 18);
  assert.equal(calcularCoste(ev({ ts: HOY + 1 }), tarifas).usd, 12);
});

test('comparar muestra cómo cambia el precio de TUS modelos', () => {
  const base = { modelos: [{ patron: 'claude-sonnet', proveedor: 'anthropic', entrada: 3, salida: 15, verificado: false }] };
  const c = compararTarifas(base, [{ patron: 'claude-sonnet-5-5', proveedor: 'anthropic', entrada: 2, salida: 10 }],
    { usados: [{ modelo: 'claude-sonnet-5-5', proveedor: 'anthropic' }, { modelo: 'gpt-x', proveedor: 'openai' }], ahora: HOY });
  assert.equal(c.agregados, 1);
  assert.deepEqual(c.tuyos[0], { modelo: 'claude-sonnet-5-5', cambia: true,
    antes: { patron: 'claude-sonnet', entrada: 3, salida: 15, verificado: false }, despues: { patron: 'claude-sonnet-5-5', entrada: 2, salida: 10, verificado: true } });
  assert.deepEqual(c.tuyos[1], { modelo: 'gpt-x', antes: null, despues: null, cambia: false });
});

test('descargar: solo https y con tamaño máximo', async () => {
  assert.equal((await descargarTarifas('http://ejemplo.com/x.json', async () => { throw new Error('no debía llamar'); })).ok, false);
  const r = await descargarTarifas('https://x/precios.json', async () => new Response('{}', { headers: { 'content-length': String(50 * 1024 * 1024) } }));
  assert.match(r.errores[0], /grande/);
  const s = await descargarTarifas('https://x/precios.json', async () => { throw new Error('fetch failed'); });
  assert.match(s.errores[0], /internet/);
});

/* ---------- Gasto por mes ---------- */

test('gasto por mes, animal, proyecto y día; sin pruebas', () => {
  const { s, reloj } = nuevoSistema({ ahora: HOY });
  s.registrar({ modelo: 'claude-x', tokens_in: 1_000_000, tokens_out: 0, proyecto: 'NveritAI', ts: Date.UTC(2026, 9, 10, 15) });
  s.registrar({ modelo: 'claude-x', tokens_in: 2_000_000, tokens_out: 0, proyecto: 'NveritAI', ts: AYER });
  s.registrar({ modelo: 'claude-x', tokens_in: 1_000_000, tokens_out: 0, proyecto: 'Finkiva', ts: HOY });
  s.registrar({ modelo: 'claude-x', tokens_in: 9_000_000, tokens_out: 0, prueba: true, ts: HOY });
  reloj.t = HOY;
  const m = s.porMes();
  assert.deepEqual(m.map((x) => [x.mes, x.usd, x.llamadas]), [['2026-11', 3, 2], ['2026-10', 1, 1]]);
  assert.deepEqual(m[0].por_proyecto, { NveritAI: 2, Finkiva: 1 }); // ordenado de mayor a menor
  assert.equal(Object.values(m[0].por_agente).reduce((a, b) => a + b), 3);
  assert.equal(Object.values(m[0].por_dia).reduce((a, b) => a + b), 3);
});

/* ---------- Límites con respuesta ---------- */

const LIM = [{ id: 'dia', ambito: 'total', medida: 'usd', periodo: 'dia', tope: 2, umbrales: [0.8, 1], pausar: true }];

test('la alerta dice quién gastó: animal, modelo y proyecto', () => {
  const { s } = nuevoSistema({ limites: LIM, ahora: HOY });
  s.registrar({ modelo: 'claude-x', tokens_in: 300_000, tokens_out: 0, proyecto: 'Finkiva' });
  const r = s.registrar({ modelo: 'claude-x', tokens_in: 1_800_000, tokens_out: 0, proyecto: 'NveritAI' });
  const a = r.alertas[0];
  assert.equal(a.nivel, 'tope');
  assert.equal(a.quien.proyecto, 'NveritAI');
  assert.equal(a.quien.modelo, 'claude-x');
  assert.match(a.mensaje, /Lo que más gastó: .+ \(claude-x\) en NveritAI, \$1\.8000/);
  assert.equal(a.paso, 1);
});

test('límite por proyecto', () => {
  const { s } = nuevoSistema({ limites: [{ id: 'nv', ambito: 'proyecto:NveritAI', medida: 'usd', periodo: 'mes', tope: 1, umbrales: [1] }], ahora: HOY });
  assert.equal(s.registrar({ modelo: 'claude-x', tokens_in: 5_000_000, tokens_out: 0, proyecto: 'Finkiva' }).alertas.length, 0);
  const a = s.registrar({ modelo: 'claude-x', tokens_in: 1_000_000, tokens_out: 0, proyecto: 'NveritAI' }).alertas[0];
  assert.match(a.mensaje, /^El proyecto NveritAI llegó a su límite este mes/);
});

test('subir el límite: no repite el aviso ya dado y vuelve a avisar cerca del tope nuevo', () => {
  const { s } = nuevoSistema({ limites: LIM, ahora: HOY });
  s.registrar({ modelo: 'claude-x', tokens_in: 2_000_000, tokens_out: 0 }); // $2: tope
  assert.equal(s.permiso('zorro').permitido, false);
  assert.ok(s.subirLimite('dia', 3).ok);
  assert.equal(s.permiso('zorro').permitido, true);
  assert.equal(s.registrar({ modelo: 'claude-x', tokens_in: 100_000, tokens_out: 0 }).alertas.length, 0); // $2.10 = 70%
  const a = s.registrar({ modelo: 'claude-x', tokens_in: 400_000, tokens_out: 0 }).alertas; // $2.50 = 83%
  assert.equal(a[0].umbral, 0.8);
  assert.equal(s.subirLimite('dia', -1).ok, false);
});

test('posponer: calla una hora y luego recuerda si sigues pasado', () => {
  const { s, reloj } = nuevoSistema({ limites: LIM, ahora: HOY });
  s.registrar({ modelo: 'claude-x', tokens_in: 2_000_000, tokens_out: 0 });
  assert.ok(s.posponerLimite('dia', 60).ok);
  assert.equal(s.permiso('zorro').permitido, true); // sin pausa mientras está pospuesto
  reloj.t += 30 * 60_000;
  assert.equal(s.registrar({ modelo: 'claude-x', tokens_in: 100_000, tokens_out: 0 }).alertas.length, 0);
  reloj.t += 31 * 60_000;
  const a = s.registrar({ modelo: 'claude-x', tokens_in: 100_000, tokens_out: 0 }).alertas;
  assert.equal(a.length, 1);
  assert.equal(a[0].recordatorio, true);
  assert.match(a[0].mensaje, /^Recordatorio:/);
  assert.equal(s.permiso('zorro').permitido, false);
});

test('ignorar hoy: nada hasta la medianoche', () => {
  const { s, reloj } = nuevoSistema({ limites: LIM, ahora: HOY });
  s.registrar({ modelo: 'claude-x', tokens_in: 2_000_000, tokens_out: 0 });
  const r = s.ignorarLimite('dia');
  assert.ok(r.ok);
  assert.equal(new Date(r.hasta).getHours(), 0);
  reloj.t += 3 * 3600_000;
  assert.equal(s.registrar({ modelo: 'claude-x', tokens_in: 100_000, tokens_out: 0 }).alertas.length, 0);
  assert.equal(s.permiso('zorro').permitido, true);
  assert.equal(s.ignorarLimite('no-existe').ok, false);
});

/* ---------- Avisos al celular ---------- */

test('sin canales no sale nada a internet', async () => {
  const llamadas = [];
  const av = crearAvisador({ env: {}, fetchFn: async (u) => { llamadas.push(u); return new Response('ok'); } });
  const r = await av.alerta({ nivel: 'tope', mensaje: 'x' });
  assert.equal(r.ok, false);
  assert.equal(llamadas.length, 0);
  assert.deepEqual(canalesAvisos({}), { ntfy: false, telegram: false, discord: false, slack: false });
});

test('ntfy y Telegram reciben el texto de la alerta', async () => {
  const llamadas = [];
  const env = { AVISOS_NTFY_TEMA: 'peru-agentes-secreto1', TELEGRAM_BOT_TOKEN: '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ', TELEGRAM_CHAT_ID: '42' };
  const av = crearAvisador({ env, fetchFn: async (u, o) => { llamadas.push([u, o]); return new Response('ok'); } });
  const r = await av.alerta({ nivel: 'tope', mensaje: 'Tu gasto total llegó a su límite hoy: $2.0100 de $2.' });
  assert.deepEqual(r.enviados.sort(), ['ntfy', 'telegram']);
  const [ntfy] = llamadas.find(([u]) => u.startsWith('https://ntfy.sh/'));
  assert.equal(ntfy, 'https://ntfy.sh/peru-agentes-secreto1');
  const n = llamadas.find(([u]) => u.startsWith('https://ntfy.sh/'))[1];
  assert.match(n.body, /llegó a su límite/);
  assert.equal(n.headers.Priority, '5');
  assert.match(n.headers.Title, /^=\?UTF-8\?B\?/); // ASCII válido aunque el título tenga tildes
  const t = JSON.parse(llamadas.find(([u]) => u.includes('telegram'))[1].body);
  assert.equal(t.chat_id, '42');
  assert.match(t.text, /llegó a su límite/);
});

test('un error de Telegram nunca muestra el token', async () => {
  const env = { TELEGRAM_BOT_TOKEN: '123456:SECRETOSECRETOSECRETOSECRETO', TELEGRAM_CHAT_ID: '42' };
  const av = crearAvisador({ env, fetchFn: async () => new Response('', { status: 401 }), alFallar: () => {} });
  const r = await av.probar();
  assert.equal(r.ok, false);
  assert.doesNotMatch(JSON.stringify(r), /SECRETO/);
  assert.match(r.errores[0], /token/);
});

test('tema aleatorio y validación de la configuración de avisos', () => {
  assert.match(temaAleatorio(), /^peru-agentes-[a-z0-9]{12}$/);
  assert.notEqual(temaAleatorio(), temaAleatorio());
  assert.ok(validarCambios({ AVISOS_NTFY_TEMA: 'peru-agentes-abc123', TELEGRAM_BOT_TOKEN: '123456:ABCDEFGHIJKLMNOPQRSTUV', TELEGRAM_CHAT_ID: '-100123' }).ok);
  assert.equal(validarCambios({ AVISOS_NTFY_TEMA: 'corto' }).ok, false);
  assert.equal(validarCambios({ TELEGRAM_BOT_TOKEN: 'no-es-token' }).ok, false);
  assert.equal(validarCambios({ TELEGRAM_CHAT_ID: 'abc' }).ok, false);
});

/* ---------- Rutas ---------- */

async function servidor(opciones = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pda-'));
  const { s } = nuevoSistema({ limites: LIM, ahora: Date.now() });
  const srv = crearServidor({ sistema: s, env: {}, archivoLimites: path.join(dir, 'limites.json'), archivoTarifas: path.join(dir, 'tarifas.json'),
    archivoEventos: path.join(dir, 'eventos.jsonl'), tarifasBase: { modelos: s.tarifas.modelos }, ...opciones });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (ruta, cuerpo, headers = {}) => fetch(base + ruta, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(cuerpo) });
  return { s, srv, base, dir, post, cerrar: () => { srv.close(); srv.closeAllConnections?.(); } };
}

test('rutas de límites: subir, posponer, ignorar y se guardan', async () => {
  const x = await servidor();
  try {
    assert.equal((await x.post('/limites/accion', { id: 'dia', accion: 'subir', tope: 5 })).status, 200);
    assert.equal((await x.post('/limites/accion', { id: 'dia', accion: 'posponer', minutos: 30 })).status, 200);
    const g = JSON.parse(fs.readFileSync(path.join(x.dir, 'limites.json'), 'utf8'));
    assert.equal(g.limites[0].tope, 5);
    assert.ok(g.silencios.dia.hasta > Date.now());
    assert.equal((await x.post('/limites/accion', { id: 'dia', accion: 'borrar' })).status, 400);
    assert.equal((await x.post('/limites/accion', { id: 'dia', accion: 'ignorar' }, { Origin: 'https://malo.example' })).status, 403);
    // Al crear otro servidor con el mismo archivo, los límites guardados vuelven.
    const y = await servidor({ archivoLimites: path.join(x.dir, 'limites.json') });
    try { assert.equal(y.s.limites[0].tope, 5); assert.ok(y.s.silencios.dia); } finally { y.cerrar(); }
  } finally { x.cerrar(); }
});

test('rutas de tarifas: buscar muestra cambios, aplicar guarda y completa lo que no tenía precio', async () => {
  const lista = { modelos: [{ patron: 'misterio', proveedor: 'openai', entrada: 4, salida: 4 }, { patron: 'claude', proveedor: 'anthropic', entrada: 1, salida: 5 }] };
  const x = await servidor({ fetchExterno: async () => new Response(JSON.stringify(lista)) });
  try {
    x.s.registrar({ modelo: 'misterio-9', proveedor: 'openai', tokens_in: 1_000_000, tokens_out: 0 });
    const t = await (await fetch(`${x.base}/tarifas`)).json();
    assert.deepEqual(t.sin_tarifa, [{ modelo: 'misterio-9', llamadas: 1 }]);
    const b = await (await x.post('/tarifas/buscar', {})).json();
    assert.equal(b.ok, true);
    assert.equal(b.agregados, 1);
    assert.equal(b.tuyos.find((m) => m.modelo === 'misterio-9').cambia, true);
    assert.equal(x.s.eventos[0].coste.usd, 0); // todavía no se aplicó
    const a = await (await x.post('/tarifas/aplicar', { id: b.id })).json();
    assert.deepEqual([a.ok, a.agregados, a.completadas], [true, 1, 1]);
    assert.equal(x.s.eventos[0].coste.usd, 4);
    const guardado = JSON.parse(fs.readFileSync(path.join(x.dir, 'tarifas.json'), 'utf8'));
    assert.deepEqual(guardado.modelos.map((m) => m.patron), ['misterio']); // solo lo nuevo
    assert.equal((await x.post('/tarifas/aplicar', { id: b.id })).status, 400); // no se aplica dos veces
  } finally { x.cerrar(); }
});

test('ruta de gastos y de avisos', async () => {
  const llamadas = [];
  const env = { AVISOS_NTFY_TEMA: 'peru-agentes-prueba99' };
  const x = await servidor({ env, fetchExterno: async (u) => { llamadas.push(u); return new Response('ok'); } });
  try {
    x.s.registrar({ modelo: 'claude-x', tokens_in: 1_000_000, tokens_out: 0, proyecto: 'NveritAI' });
    const g = await (await fetch(`${x.base}/gastos`)).json();
    assert.equal(g.meses[0].usd, 1);
    const av = await (await fetch(`${x.base}/avisos`)).json();
    assert.deepEqual(av.canales, { ntfy: true, telegram: false, discord: false, slack: false });
    assert.equal((await x.post('/avisos/probar', {})).status, 200);
    assert.deepEqual(llamadas, ['https://ntfy.sh/peru-agentes-prueba99']);
  } finally { x.cerrar(); }
});

test('una lista con menos detalle no borra el precio de caché que ya teníamos', () => {
  const base = { modelos: [{ patron: 'gpt-4o-mini', proveedor: 'openai', entrada: 0.15, salida: 0.6, cache_lectura: 0.075, verificado: true }] };
  const igual = aplicarTarifas(base, [{ patron: 'gpt-4o-mini', proveedor: 'openai', entrada: 0.15, salida: 0.6 }], { ahora: HOY });
  assert.equal(igual.cambiados, 0);
  const sube = aplicarTarifas(base, [{ patron: 'gpt-4o-mini', proveedor: 'openai', entrada: 0.2, salida: 0.8 }], { ahora: HOY });
  assert.equal(sube.cambiados, 1);
  assert.equal(sube.tarifas.modelos.at(-1).cache_lectura, 0.075);
});

test('Gemini 3.8 Flash: precio de lanzamiento hasta 2026-12-31 y el doble desde 2027-01-01 (tarifa de fábrica)', () => {
  const fabrica = JSON.parse(fs.readFileSync(new URL('../config/tarifas.json', import.meta.url), 'utf8'));
  const ev = (ts) => ({ modelo: 'gemini-3.8-flash', proveedor: 'google', ts: Date.parse(ts), tokens_in: 1e6, tokens_out: 1e6 });
  assert.equal(calcularCoste(ev('2026-12-31T12:00:00Z'), fabrica).usd, 4.5); // 0.75 + 3.75
  assert.equal(calcularCoste(ev('2027-01-02T12:00:00Z'), fabrica).usd, 9);   // 1.50 + 7.50
});

test('Grok, Mistral y gpt-oss en Groq traen tarifa de fábrica por proveedor', () => {
  const fabrica = JSON.parse(fs.readFileSync(new URL('../config/tarifas.json', import.meta.url), 'utf8'));
  const c = (modelo, proveedor, tin = 1e6, tout = 1e6) => calcularCoste({ modelo, proveedor, ts: Date.parse('2026-11-27T12:00:00Z'), tokens_in: tin, tokens_out: tout }, fabrica);
  assert.equal(c('grok-4.7', 'xai', 100000, 100000).usd, 0.8);       // prompt corto: 0.2 + 0.6
  assert.equal(c('grok-4.7', 'xai', 300000, 0).usd, 1.2);            // por encima de 200k de prompt: $4 por millón
  assert.equal(c('mistral-small-2603', 'mistral').usd, 0.75);        // 0.15 + 0.6
  assert.equal(c('openai/gpt-oss-120b', 'groq').usd, 0.75);          // 0.15 + 0.6
  assert.equal(c('ollama/llama3.3', 'ollama').usd, 0);               // local: gratis
});

test('Gemini 3.5 Flash Lite no se cobra como Gemini 3.5 Flash; el coste mal emparejado se corrige una vez al restaurar', () => {
  const fabrica = JSON.parse(fs.readFileSync(new URL('../config/tarifas.json', import.meta.url), 'utf8'));
  const base = { modelo: 'gemini-3.5-flash-lite', proveedor: 'google', ts: Date.parse('2026-11-20T12:00:00Z'), tokens_in: 1e6, tokens_out: 1e6 };
  assert.equal(calcularCoste(base, fabrica).usd, 2.8); // 0.30 + 2.50, no 1.50 + 9
  const { s } = nuevoSistema();
  s.tarifas = fabrica;
  // Coste guardado con la regla general (error de versiones anteriores) → se rehace
  const malo = { usd: 10.5, origen: 'tarifa', tarifa: 'gemini-3.5-flash', tarifa_verificada: true, clase: 'aproximado' };
  const r1 = s.registrar({ ...base }, { restaurando: true, coste: malo });
  assert.equal(r1.evento.coste.usd, 2.8);
  assert.equal(s.corregidos, 1);
  // Coste guardado con la regla correcta → se respeta tal cual, aunque el valor sea otro (el pasado no se reescribe)
  const bueno = { usd: 1.23, origen: 'tarifa', tarifa: 'gemini-3.5-flash-lite', tarifa_verificada: true, clase: 'aproximado' };
  const r2 = s.registrar({ ...base }, { restaurando: true, coste: bueno });
  assert.equal(r2.evento.coste.usd, 1.23);
  assert.equal(s.corregidos, 1);
});

test('los animales de config/agentes.json son los mismos que dibuja el mapa (index.html)', () => {
  const cfg = JSON.parse(fs.readFileSync(new URL('../config/agentes.json', import.meta.url), 'utf8'));
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const enMapa = [...html.matchAll(/\{id:'([a-z]+)', pata:/g)].map((m) => m[1]).sort();
  assert.deepEqual(cfg.agentes.map((a) => a.id).sort(), enMapa);
  assert.equal(cfg.agentes.length, 16);
  for (const id of enMapa) { // cada animal tiene figura, ficha, voz y tareas de ejemplo
    for (const re of [new RegExp(`\\b${id}:\\s*(hacer|function)`), new RegExp(`\\b${id}:\\[\\d,\\d,\\d,\\d,\\d,\\d,\\d,\\d\\]`), new RegExp(`id==='${id}'`), new RegExp(`\\b${id}:\\['`)]) assert.match(html, re, `${id}: falta ${re}`);
  }
});

test('detectar chat de Telegram: encuentra el último chat privado y nunca filtra el token', async () => {
  const { detectarChatTelegram } = await import('../servidor/avisos.js');
  const tk = '123456789:AAHabcdefghijklmnopqrstuvwxyz012';
  const ok = await detectarChatTelegram(tk, async () => ({ ok: true, status: 200, json: async () => ({ ok: true, result: [{ message: { chat: { id: 111, type: 'group' } } }, { message: { chat: { id: 9238750686, type: 'private', first_name: 'Luis' } } }] }) }));
  assert.deepEqual(ok, { ok: true, chat_id: '9238750686', nombre: 'Luis' });
  const vacio = await detectarChatTelegram(tk, async () => ({ ok: true, status: 200, json: async () => ({ ok: true, result: [] }) }));
  assert.equal(vacio.ok, false); assert.match(vacio.errores[0], /Iniciar/);
  const malo = await detectarChatTelegram(tk, async () => ({ ok: false, status: 401 }));
  assert.equal(malo.ok, false); assert.ok(!JSON.stringify(malo).includes(tk));
  assert.equal((await detectarChatTelegram('no-es-token')).ok, false);
});

test('avisos a Discord y Slack: validan el webhook, nunca se muestran y se mandan', async () => {
  const { validarCambios, verConfig } = await import('../servidor/configuracion.js');
  const dc = 'https://discord.com/api/webhooks/123456789/abcDEF_ghi-123';
  const sl = 'https://hooks.slack.com/services/T000/B000/XXXXyyyy';
  assert.equal(validarCambios({ AVISOS_DISCORD_WEBHOOK: dc, AVISOS_SLACK_WEBHOOK: sl }).ok, true);
  assert.equal(validarCambios({ AVISOS_DISCORD_WEBHOOK: 'https://evil.com/api/webhooks/1/x' }).ok, false);
  assert.equal(validarCambios({ AVISOS_SLACK_WEBHOOK: 'http://hooks.slack.com/services/a/b/c' }).ok, false);
  const vista = JSON.stringify(verConfig({ AVISOS_DISCORD_WEBHOOK: dc, AVISOS_SLACK_WEBHOOK: sl }));
  assert.ok(!vista.includes('abcDEF') && !vista.includes('XXXXyyyy'));
  const env = { AVISOS_DISCORD_WEBHOOK: dc, AVISOS_SLACK_WEBHOOK: sl };
  assert.deepEqual(canalesAvisos(env), { ntfy: false, telegram: false, discord: true, slack: true });
  const llamadas = [];
  const av = crearAvisador({ env, fetchFn: async (u, o) => { llamadas.push([u, JSON.parse(o.body)]); return { ok: true, status: 204 }; } });
  const r = await av.probar();
  assert.equal(r.ok, true); assert.deepEqual(r.enviados.sort(), ['discord', 'slack']);
  assert.match(llamadas.find((l) => l[0] === dc)[1].content, /Prueba/);
  assert.deepEqual(llamadas.find((l) => l[0] === dc)[1].allowed_mentions, { parse: [] });
});

test('novedades: errores seguidos, tarea terminada y resumen del día', async () => {
  const { crearNovedades, opcionesNovedades, extracto } = await import('../servidor/novedades.js');
  const env = {};
  const enviados = [];
  let ahora = new Date(2026, 11, 4, 10, 0, 0);
  const evs = [];
  const nov = crearNovedades({ env, enviar: async (t, x, n) => { enviados.push([n, t, x]); }, nombres: { zorro: 'Zorro' }, eventos: () => evs, reloj: () => ahora });
  const ev = (o) => ({ agente: 'zorro', proyecto: 'NveritaAI', modelo: 'm', ts: ahora.getTime(), coste: { usd: 0.01 }, latencia_ms: 1500, ...o });
  // errores seguidos: avisa al 3.º (y al 10.º), no antes; un acierto reinicia y avisa que volvió
  nov.evento(ev({ error: true })); nov.evento(ev({ error: true }));
  assert.equal(enviados.length, 0);
  nov.evento(ev({ error: true }));
  assert.equal(enviados.length, 1); assert.match(enviados[0][2], /NveritaAI falló 3 veces seguidas/);
  nov.evento(ev({ error: true }));
  assert.equal(enviados.length, 1);
  nov.evento(ev({}));
  assert.equal(enviados.at(-1)[0], 'recuperado');
  nov.evento(ev({ error: true })); nov.evento(ev({}));
  assert.equal(enviados.length, 2, 'un solo fallo no avisa ni dice que volvió');
  // interruptor de errores
  env.AVISOS_ERRORES = '0'; for (let i = 0; i < 3; i++) nov.evento(ev({ error: true, proyecto: 'Otro' }));
  assert.equal(enviados.length, 2); env.AVISOS_ERRORES = undefined;
  // tarea terminada: apagado por defecto; el texto de la respuesta solo con su propio interruptor
  nov.tarea({ agente: 'zorro', evento: ev({}), respuesta: 'hola secreto' });
  assert.equal(enviados.length, 2);
  env.AVISOS_TAREAS = '1'; nov.tarea({ agente: 'zorro', evento: ev({}), respuesta: 'hola secreto' });
  assert.match(enviados.at(-1)[1], /Zorro terminó la tarea/); assert.ok(!enviados.at(-1)[2].includes('secreto'));
  env.AVISOS_TAREAS_TEXTO = '1'; nov.tarea({ agente: 'zorro', evento: ev({}), respuesta: 'hola secreto' });
  assert.ok(enviados.at(-1)[2].includes('hola secreto'));
  assert.equal(extracto('a\n\nb\nc\nd').split('\n').length, 3);
  // resumen: una vez al día, pasada la hora, solo si lo activas y si hubo actividad
  evs.push(ev({}), ev({ error: true }), ev({ agente: 'jaguar' }));
  const antes = enviados.length;
  ahora = new Date(2026, 11, 4, 21, 5, 0); nov.tick();
  assert.equal(enviados.length, antes, 'apagado por defecto');
  env.AVISOS_RESUMEN = '1';
  const nov2 = crearNovedades({ env, enviar: async (t, x, n) => { enviados.push([n, t, x]); }, nombres: { zorro: 'Zorro' }, eventos: () => evs, reloj: () => new Date(2026, 11, 4, 9, 0, 0) });
  ahora = new Date(2026, 11, 4, 20, 59, 0); const reloj2 = () => ahora;
  const nov3 = crearNovedades({ env, enviar: async (t, x, n) => { enviados.push([n, t, x]); }, nombres: { zorro: 'Zorro' }, eventos: () => evs, reloj: reloj2 });
  nov3.tick(); assert.equal(enviados.length, antes, 'antes de la hora no manda');
  ahora = new Date(2026, 11, 4, 21, 1, 0); nov3.tick(); nov3.tick();
  assert.equal(enviados.length, antes + 1, 'manda una sola vez');
  assert.match(enviados.at(-1)[2], /3 llamadas/); assert.match(enviados.at(-1)[2], /Errores: 1/);
  assert.equal(opcionesNovedades({ AVISOS_RESUMEN_HORA: '99' }).resumen_hora, 21);
  void nov2;
});
