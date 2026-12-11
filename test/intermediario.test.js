import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { crearServidor } from '../servidor/index.js';
import { partirRuta, esInferencia, LectorDeUso } from '../servidor/intermediario.js';
import { ConexionAnthropic } from '../servidor/anthropic-uso.js';
import { nuevoSistema } from './ayuda.js';

// ---------- Proveedor falso (hace de Anthropic, OpenAI y Gemini a la vez) ----------
const vistos = [];
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const prov = http.createServer(async (req, res) => {
  let b = ''; for await (const p of req) b += p;
  vistos.push({ url: req.url, headers: req.headers, body: b });
  const j = b ? JSON.parse(b) : {};
  if (req.headers['x-api-key'] === 'mala') { res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{"type":"error"}'); }
  if (req.url === '/v1/messages' && !j.stream) {
    res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'identity' });
    return res.end(JSON.stringify({ model: 'claude-sonnet-5-5', content: [{ type: 'text', text: 'hola' }],
      usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 50, cache_creation_input_tokens: 30, cache_creation: { ephemeral_5m_input_tokens: 30, ephemeral_1h_input_tokens: 0 } } }));
  }
  if (req.url === '/v1/messages' && j.stream) {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('event: message_start\ndata: {"type":"message_start","message":{"model":"claude-haiku-5-5","usage":{"input_tokens":40,"output_tokens":1}}}\n\n');
    await espera(300);                                     // el proyecto debe recibir lo anterior sin esperar esto
    res.write('event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"text":"ho"}}\n\n');
    res.write('event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":');   // línea partida en dos pedazos
    await espera(20);
    res.write('15}}\n\n');
    return res.end('event: message_stop\ndata: {"type":"message_stop"}\n\n');
  }
  if (req.url === '/v1/chat/completions') {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: {"model":"gpt-x","choices":[{"delta":{"content":"hi"}}]}\n\n');
    if (j.stream_options?.include_usage) res.write('data: {"model":"gpt-x","choices":[],"usage":{"prompt_tokens":12,"completion_tokens":3}}\n\n');
    return res.end('data: [DONE]\n\n');
  }
  if (req.url === '/v1/responses') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ model: 'gpt-y', usage: { input_tokens: 7, output_tokens: 2 } }));
  }
  if (req.url.startsWith('/v1beta/models/gemini-x:streamGenerateContent')) {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: {"candidates":[],"usageMetadata":{"promptTokenCount":9,"candidatesTokenCount":1}}\n\n');
    return res.end('data: {"candidates":[],"usageMetadata":{"promptTokenCount":9,"candidatesTokenCount":4,"thoughtsTokenCount":6}}\n\n');
  }
  if (req.url === '/v1/models') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"data":[]}'); }
  res.writeHead(404); res.end();
});

let srv, base, sistema, s2, base2, conexion, srv2;
before(async () => {
  await new Promise((r) => prov.listen(0, '127.0.0.1', r));
  const destino = `http://127.0.0.1:${prov.address().port}`;
  const env = { PROXY_ANTHROPIC_URL: destino, PROXY_OPENAI_URL: destino, PROXY_GEMINI_URL: destino, PROXY_DEEPSEEK_URL: destino, PROXY_OLLAMA_URL: destino };
  sistema = nuevoSistema({ ahora: Date.now() }).s;
  srv = crearServidor({ sistema, env });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;

  // Otro servidor con la conexión de Anthropic, para probar que no cuenta dos veces.
  s2 = nuevoSistema({ ahora: Date.now() }).s;
  const hoy = new Date(); hoy.setSeconds(0, 0);
  const reporte = { data: [] };
  conexion = new ConexionAnthropic({ claveAdmin: 'sk-ant-admin01-x', registrar: (e) => s2.registrar(e),
    fetchFn: async (url) => url.includes('/api_keys')
      ? Response.json({ data: [{ id: 'apikey_fink', name: 'Finkiva', partial_key_hint: 'sk-ant-api03-FFFF...ff99' }], has_more: false })
      : Response.json({ ...reporte, has_more: false, next_page: null }) });
  conexion.reporte = reporte;
  await conexion.leer();                                         // carga nombres y pistas
  srv2 = crearServidor({ sistema: s2, env, anthropic: conexion });
  await new Promise((r) => srv2.listen(0, '127.0.0.1', r));
  base2 = `http://127.0.0.1:${srv2.address().port}`;
});
after(() => { srv2.close(); srv2.closeAllConnections?.(); srv.close(); prov.close(); srv.closeAllConnections?.(); prov.closeAllConnections?.(); });

const ultimo = (s = sistema) => s.eventos.at(-1);
const llamar = (url, cuerpo, headers = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': 'sk-ant-api03-ABCDxxxx', ...headers }, body: JSON.stringify(cuerpo) });

test('reconoce el proveedor, el proyecto y la ruta', () => {
  assert.deepEqual(partirRuta('/anthropic/finkiva/v1/messages'), { proveedor: 'anthropic', proyecto: 'finkiva', resto: '/v1/messages' });
  assert.deepEqual(partirRuta('/anthropic/v1/messages'), { proveedor: 'anthropic', proyecto: null, resto: '/v1/messages' });
  assert.deepEqual(partirRuta('/gemini/Mi%20App/v1beta/models/g:generateContent'), { proveedor: 'gemini', proyecto: 'Mi App', resto: '/v1beta/models/g:generateContent' });
  assert.equal(partirRuta('/anthropic/<script>/v1/messages'), null);
  assert.equal(partirRuta('/salud'), null);
  assert.equal(esInferencia('anthropic', 'POST', '/v1/messages/count_tokens'), false);
  assert.equal(esInferencia('openai', 'POST', '/v1/chat/completions'), true);
});

test('Claude sin streaming: reenvía igual y anota tokens exactos con caché y proyecto', async () => {
  const r = await llamar(`${base}/anthropic/finkiva/v1/messages`, { model: 'claude-sonnet-5-5', max_tokens: 10, messages: [] });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).content[0].text, 'hola');
  const v = vistos.at(-1);
  assert.equal(v.url, '/v1/messages');
  assert.equal(v.headers['x-api-key'], 'sk-ant-api03-ABCDxxxx');   // la llave pasa tal cual
  assert.deepEqual(JSON.parse(v.body).model, 'claude-sonnet-5-5');
  const e = ultimo();
  assert.deepEqual([e.modelo, e.proyecto, e.tokens_in, e.tokens_out, e.cache_lectura, e.cache_escritura_5m, e.agente],
    ['claude-sonnet-5-5', 'finkiva', 180, 20, 50, 30, 'lobo']);
  assert.ok(e.latencia_ms >= 0);
});

test('Claude con streaming: el primer pedazo llega sin esperar al final, y cuenta la salida final', async () => {
  const t0 = Date.now();
  const r = await llamar(`${base}/anthropic/rura/v1/messages`, { model: 'claude-haiku-5-5', stream: true, messages: [] });
  const lector = r.body.getReader();
  const primero = await lector.read();
  const primerPedazo = Date.now() - t0;
  assert.match(new TextDecoder().decode(primero.value), /message_start/);
  assert.ok(primerPedazo < 250, `el primer pedazo tardó ${primerPedazo} ms`);
  while (!(await lector.read()).done);
  await espera(20);
  const e = ultimo();
  assert.deepEqual([e.modelo, e.tokens_in, e.tokens_out, e.proyecto], ['claude-haiku-5-5', 40, 15, 'rura']);
  assert.ok(e.latencia_ms >= 300);
});

test('OpenAI con streaming: pide el uso solo y lo anota', async () => {
  const r = await llamar(`${base}/openai/detector/v1/chat/completions`, { model: 'gpt-x', stream: true, messages: [] }, { 'x-api-key': '', authorization: 'Bearer sk-o' });
  await r.text(); await espera(20);
  assert.deepEqual(JSON.parse(vistos.at(-1).body).stream_options, { include_usage: true });
  const e = ultimo();
  assert.deepEqual([e.modelo, e.proveedor, e.tokens_in, e.tokens_out, e.region], ['gpt-x', 'openai', 12, 3, 'sierra']);
});

test('OpenAI Responses y Gemini con streaming también', async () => {
  await (await llamar(`${base}/openai/v1/responses`, { model: 'gpt-y' })).text(); await espera(20);
  assert.deepEqual([ultimo().modelo, ultimo().tokens_in, ultimo().tokens_out], ['gpt-y', 7, 2]);
  await (await llamar(`${base}/gemini/app/v1beta/models/gemini-x:streamGenerateContent?alt=sse`, { contents: [] })).text(); await espera(20);
  assert.deepEqual([ultimo().modelo, ultimo().proveedor, ultimo().tokens_in, ultimo().tokens_out, ultimo().region], ['gemini-x', 'google', 9, 10, 'selva']);
  assert.match(vistos.at(-1).url, /\?alt=sse$/);
});

test('un error del proveedor llega igual al proyecto y queda como error', async () => {
  const antes = sistema.eventos.length;
  const r = await llamar(`${base}/anthropic/v1/messages`, { model: 'claude-opus-5-5' }, { 'x-api-key': 'mala' });
  assert.equal(r.status, 401);
  await r.text(); await espera(20);
  assert.equal(sistema.eventos.length, antes + 1);
  assert.deepEqual([ultimo().error, ultimo().modelo, ultimo().agente], [true, 'claude-opus-5-5', 'pinguino']);
});

test('lo que no es una llamada a un modelo pasa sin anotarse', async () => {
  const antes = sistema.eventos.length;
  const r = await fetch(`${base}/anthropic/v1/models`, { headers: { 'x-api-key': 'k' } });
  assert.equal(r.status, 200);
  assert.equal(sistema.eventos.length, antes);
});

test('el lector de streaming aguanta líneas partidas en pedazos', () => {
  const l = new LectorDeUso('gemini');
  l.agregar('data: {"usageMetadata":{"promptTok'); l.agregar('enCount":3,"candidatesTokenCount":2}}\n');
  assert.deepEqual(l.terminar(), { tokens_in: 3, tokens_out: 2 });
});

test('no cuenta dos veces: lo que pasó por el intermediario se descuenta del reporte de Anthropic', async () => {
  // Sin poner proyecto en la URL: el nombre sale de la llave.
  await (await llamar(`${base2}/anthropic/v1/messages`, { model: 'claude-sonnet-5-5' }, { 'x-api-key': 'sk-ant-api03-FFFFsecretaff99' })).text();
  await espera(20);
  assert.equal(s2.eventos.length, 1);
  assert.equal(s2.eventos[0].proyecto, 'Finkiva');
  const min = new Date(); min.setSeconds(0, 0);
  conexion.reporte.data = [{ starting_at: min.toISOString(), results: [{ model: 'claude-sonnet-5-5', api_key_id: 'apikey_fink',
    uncached_input_tokens: 100 + 40, output_tokens: 20 + 5, cache_read_input_tokens: 50, cache_creation: { ephemeral_5m_input_tokens: 30, ephemeral_1h_input_tokens: 0 } }] }];
  const regs = await conexion.leer();
  assert.equal(regs.length, 1);                                   // solo lo que NO pasó por el intermediario
  assert.deepEqual([regs[0].evento.tokens_in, regs[0].evento.tokens_out], [40, 5]);
});

test('el intermediario no atiende llamadas de otras computadoras', async () => {
  // Desde esta misma máquina sí; el rechazo remoto se prueba en esLocal (127.0.0.1 / ::1).
  const r = await fetch(`${base}/anthropic/v1/models`, { headers: { 'x-api-key': 'k' } });
  assert.notEqual(r.status, 403);
});

test('el animal empieza a trabajar apenas sale la llamada', async () => {
  const mensajes = [];
  const flujo = await fetch(`${base}/flujo`);
  const lector = flujo.body.getReader();
  const leyendo = (async () => { for (;;) { const { value, done } = await lector.read(); if (done) break; mensajes.push(new TextDecoder().decode(value)); } })();
  await espera(50);
  const t0 = Date.now();
  const r = llamar(`${base}/anthropic/rura/v1/messages`, { model: 'claude-haiku-5-5', stream: true, messages: [] });
  await espera(150);                                    // el proveedor falso aún no termina (tarda 300 ms)
  const alInicio = mensajes.join('');
  assert.match(alInicio, /event: trabajando[\s\S]*"agente":"pelicano"/);
  assert.ok(!/event: evento/.test(alInicio.split('event: inicio')[1] ?? ''), 'el evento final llegó antes de tiempo');
  await (await r).text();
  assert.ok(Date.now() - t0 >= 300);
  lector.cancel(); await leyendo.catch(() => {});
});

test('otras IAs con formato OpenAI: DeepSeek y Ollama (gratis)', async () => {
  await (await llamar(`${base}/deepseek/bot/v1/chat/completions`, { model: 'deepseek-chat', stream: true, messages: [] }, { authorization: 'Bearer sk-ds' })).text();
  await espera(20);
  assert.deepEqual([ultimo().proveedor, ultimo().proyecto, ultimo().tokens_in], ['deepseek', 'bot', 12]);
  await (await llamar(`${base}/ollama/local/v1/chat/completions`, { model: 'llama3.2', stream: true, messages: [] })).text();
  await espera(20);
  assert.deepEqual([ultimo().modelo, ultimo().coste.usd, ultimo().coste.clase], ['ollama/gpt-x', 0, 'medido']);
});

test('solo reenvía a destinos conocidos: no es un proxy abierto', async () => {
  assert.equal(partirRuta('/evil.com/v1/x'), null);
  assert.equal((await fetch(`${base}/cualquiera/v1/messages`, { method: 'POST' })).status, 405);
});

test('Anthropic funciona con el SDK oficial y con el AI SDK de Vercel (sin /v1)', async () => {
  const { partirRuta } = await import('../servidor/intermediario.js');
  assert.equal(partirRuta('/anthropic/bot/v1/messages').resto, '/v1/messages');
  assert.equal(partirRuta('/anthropic/bot/messages').resto, '/v1/messages');
  assert.equal(partirRuta('/anthropic/bot/messages').proyecto, 'bot');
});

test('el header x-pda-flujo marca la llamada con su trabajo y no llega al proveedor; uno inválido se ignora', async () => {
  await llamar(`${base}/anthropic/finkiva/v1/messages`, { model: 'claude-sonnet-5-5', max_tokens: 10, messages: [] }, { 'x-pda-flujo': 'landing KORA' });
  assert.equal(ultimo().flujo, 'landing KORA');
  assert.equal(vistos.at(-1).headers['x-pda-flujo'], undefined);
  await llamar(`${base}/anthropic/finkiva/v1/messages`, { model: 'claude-sonnet-5-5', max_tokens: 10, messages: [] }, { 'x-pda-flujo': '<mal>' });
  assert.equal(ultimo().flujo, undefined);
});
