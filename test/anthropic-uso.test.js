import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConexionAnthropic, coincide } from '../servidor/anthropic-uso.js';
import { nuevoSistema } from './ayuda.js';

const AHORA = new Date(2026, 10, 26, 15, 30).getTime();
const MIN = (m) => new Date(new Date(2026, 10, 26, 15, m).getTime()).toISOString();
const LLAVES = [
  { id: 'apikey_rura', name: 'RuraPage', partial_key_hint: 'sk-ant-api03-AAAA...zz11' },
  { id: 'apikey_fink', name: 'Finkiva', partial_key_hint: 'sk-ant-api03-BBBB...zz22' },
  { id: 'apikey_mapa', name: 'Perú de Agentes', partial_key_hint: 'sk-ant-api03-CCCC...zz33' },
];
const fila = (model, api_key_id, uncached, out, extra = {}) => ({
  model, api_key_id, uncached_input_tokens: uncached, output_tokens: out, cache_read_input_tokens: extra.cr ?? 0,
  cache_creation: { ephemeral_5m_input_tokens: extra.c5 ?? 0, ephemeral_1h_input_tokens: 0 },
});

/** Anthropic falso: responde según lo que la prueba ponga en `datos`. */
function falso(datos, pedidos = []) {
  return async (url, opciones) => {
    pedidos.push({ url, opciones });
    if (datos.status) return new Response('{}', { status: datos.status });
    if (url.includes('/api_keys')) return Response.json({ data: LLAVES, has_more: false, last_id: 'apikey_mapa' });
    const u = new URL(url);
    const pagina = u.searchParams.get('page');
    const buckets = datos.paginas ? datos.paginas[pagina ?? 0] : datos.buckets;
    const sig = datos.paginas && !pagina ? '1' : null;
    return Response.json({ data: buckets, has_more: !!sig, next_page: sig });
  };
}

function armar(datos, extra = {}) {
  const { s } = nuevoSistema({ ahora: AHORA });
  const pedidos = [];
  const c = new ConexionAnthropic({ claveAdmin: 'sk-ant-admin01-x', registrar: (e) => s.registrar(e), fetchFn: falso(datos, pedidos), reloj: () => AHORA, ...extra });
  return { s, c, pedidos };
}

test('reconoce una llave por la pista de Anthropic', () => {
  assert.equal(coincide('sk-ant-api03-CCCCxxxxxxxxxzz33', 'sk-ant-api03-CCCC...zz33'), true);
  assert.equal(coincide('sk-ant-api03-CCCCxxxxxxxxxzz34', 'sk-ant-api03-CCCC...zz33'), false);
  assert.equal(coincide('', 'x...y'), false);
});

test('pide por minuto, agrupado por modelo y llave, desde el inicio de hoy, con la llave de admin', async () => {
  const { c, pedidos } = armar({ buckets: [] });
  await c.leer();
  const uso = pedidos.find((p) => p.url.includes('usage_report'));
  const u = new URL(uso.url);
  assert.equal(u.searchParams.get('bucket_width'), '1m');
  assert.deepEqual(u.searchParams.getAll('group_by[]'), ['model', 'api_key_id']);
  assert.equal(Date.parse(u.searchParams.get('starting_at')), new Date(2026, 10, 26).getTime());
  assert.equal(uso.opciones.headers['x-api-key'], 'sk-ant-admin01-x');
});

test('cada modelo cae en su animal y cada llave es un proyecto', async () => {
  const { s, c } = armar({ buckets: [
    { starting_at: MIN(10), results: [fila('claude-sonnet-5-5', 'apikey_rura', 1_000_000, 0), fila('claude-sonnet-5-5', 'apikey_fink', 2_000_000, 0)] },
    { starting_at: MIN(11), results: [fila('claude-haiku-5-5', 'apikey_fink', 1_000_000, 0)] },
  ] });
  const regs = await c.leer();
  assert.equal(regs.length, 3);
  const r = s.resumen();
  assert.deepEqual(r.por_agente.lobo.por_proyecto, { RuraPage: 1, Finkiva: 2 });
  assert.deepEqual(r.por_agente.pelicano.por_proyecto, { Finkiva: 1 });
  assert.equal(c.estado.error, null);
});

test('no cuenta dos veces: solo importa lo nuevo de cada minuto', async () => {
  const datos = { buckets: [{ starting_at: MIN(10), results: [fila('claude-sonnet-5-5', 'apikey_rura', 100, 10)] }] };
  const { s, c } = armar(datos);
  await c.leer();
  assert.equal((await c.leer()).length, 0);                       // nada cambió
  datos.buckets[0].results[0] = fila('claude-sonnet-5-5', 'apikey_rura', 150, 30); // Anthropic completó ese minuto
  const regs = await c.leer();
  assert.equal(regs.length, 1);
  assert.deepEqual([regs[0].evento.tokens_in, regs[0].evento.tokens_out], [50, 20]);
  assert.equal(s.resumen().tokens_in, 150);
});

test('la caché entra a la entrada y al coste con sus multiplicadores', async () => {
  const { c } = armar({ buckets: [{ starting_at: MIN(10), results: [fila('claude-sonnet-5-5', 'apikey_rura', 400, 0, { cr: 500, c5: 100 })] }] });
  const [r] = await c.leer();
  assert.equal(r.evento.tokens_in, 1000);
  assert.equal(r.evento.cache_lectura, 500);
  assert.equal(r.evento.cache_escritura_5m, 100);
});

test('las tareas del mapa no se cuentan otra vez cuando llegan en el reporte', async () => {
  const datos = { buckets: [] };
  const { s, c } = armar(datos, { claveMapa: 'sk-ant-api03-CCCCsecretozz33' });
  await c.leer();                                                     // aprende cuál es la llave del mapa
  c.anotarTareaDelMapa({ modelo: 'claude-haiku-5-5', tokens_in: 300, tokens_out: 50 });
  datos.buckets = [{ starting_at: MIN(20), results: [fila('claude-haiku-5-5', 'apikey_mapa', 300, 50), fila('claude-haiku-5-5', 'apikey_fink', 70, 7)] }];
  const regs = await c.leer();
  assert.equal(regs.length, 1);
  assert.equal(regs[0].evento.proyecto, 'Finkiva');
  assert.equal(s.eventos.length, 1);
});

test('lee todas las páginas', async () => {
  const { c } = armar({ paginas: {
    0: [{ starting_at: MIN(1), results: [fila('claude-opus-5-5', 'apikey_rura', 10, 1)] }],
    1: [{ starting_at: MIN(2), results: [fila('claude-opus-5-5', 'apikey_rura', 20, 2)] }],
  } });
  assert.equal((await c.leer()).length, 2);
});

test('respeta las llaves excluidas', async () => {
  const { c } = armar({ buckets: [{ starting_at: MIN(5), results: [fila('claude-sonnet-5-5', 'apikey_rura', 10, 1)] }] }, { excluir: ['apikey_rura'] });
  assert.equal((await c.leer()).length, 0);
});

test('si la llave es mala, avisa con un mensaje claro y no rompe nada', async () => {
  const { c } = armar({ status: 401 });
  assert.deepEqual(await c.leer(), []);
  assert.match(c.estado.error, /sk-ant-admin/);
  assert.ok(!JSON.stringify(c.info()).includes('sk-ant-admin01-x'));
});

test('al reiniciar recuerda lo ya importado', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pda-'));
  const archivoEstado = path.join(dir, 'visto.json');
  const datos = { buckets: [{ starting_at: MIN(10), results: [fila('claude-sonnet-5-5', 'apikey_rura', 100, 10)] }] };
  assert.equal((await armar(datos, { archivoEstado }).c.leer()).length, 1);
  assert.equal((await armar(datos, { archivoEstado }).c.leer()).length, 0);
  fs.rmSync(dir, { recursive: true });
});
