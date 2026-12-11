import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { crearServidor } from '../servidor/index.js';
import { elegirProveedor, proveedoresListos } from '../servidor/proveedores.js';
import { nuevoSistema } from './ayuda.js';

// Proveedor falso: no gasta dinero ni necesita internet.
const llamadas = [];
async function llamarFalso(proveedor, texto) {
  llamadas.push(proveedor);
  if (texto === 'falla') throw new Error('Gemini respondió 401. Revisa la llave en tu .env.');
  if (texto === 'lento') await new Promise((r) => setTimeout(r, 300));
  // claude-x y gemini-x tienen tarifa en las pruebas, así el gasto cuenta para los límites.
  return { texto: `hola desde ${proveedor}`, modelo: proveedor === 'google' ? 'gemini-x' : 'claude-x', tokens_in: 1000, tokens_out: 1000 };
}

let srv, base, sinLlaves, baseSin;
before(async () => {
  const env = { GEMINI_API_KEY: 'x', GEMINI_MODELO: 'gemini-x' }; // solo Gemini configurado
  const lim = [{ id: 'mono', ambito: 'agente:mono', medida: 'usd', periodo: 'dia', tope: 0.001, umbrales: [1], pausar: true }];
  srv = crearServidor({ sistema: nuevoSistema({ limites: lim, ahora: Date.now() }).s, env, llamar: llamarFalso });
  sinLlaves = crearServidor({ sistema: nuevoSistema().s, env: {}, llamar: llamarFalso });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  await new Promise((r) => sinLlaves.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  baseSin = `http://127.0.0.1:${sinLlaves.address().port}`;
});
after(() => { srv.close(); sinLlaves.close(); srv.closeAllConnections?.(); sinLlaves.closeAllConnections?.(); });

const tarea = (url, cuerpo) => fetch(`${url}/tarea`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });

test('elige el proveedor de la región o uno que sí tenga llave', () => {
  const listos = proveedoresListos({ GEMINI_API_KEY: 'x', GEMINI_MODELO: 'g' });
  assert.deepEqual(elegirProveedor('google', listos), { proveedor: 'google', sustituto: false });
  assert.deepEqual(elegirProveedor('anthropic', listos), { proveedor: 'google', sustituto: true });
  assert.equal(elegirProveedor('google', proveedoresListos({})), null);
});

test('/proveedores dice cuáles están listos y nunca muestra las llaves', async () => {
  const txt = await (await fetch(`${base}/proveedores`)).text();
  const d = JSON.parse(txt);
  assert.equal(d.alguno, true);
  assert.equal(d.proveedores.google.listo, true);
  assert.equal(d.proveedores.anthropic.listo, false);
  assert.ok(!txt.includes('"x"'));
});

test('una tarea real responde y queda registrada con coste', async () => {
  const r = await tarea(base, { agente: 'jaguar', texto: 'hola' });
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.respuesta, 'hola desde google');
  assert.equal(d.sustituto, false);
  assert.equal(d.evento.agente, 'jaguar');
  assert.equal(d.evento.fuente, 'api');
  assert.ok(d.evento.latencia_ms >= 0);
});

test('un animal de la costa usa Gemini si Claude no tiene llave', async () => {
  const d = await (await tarea(base, { agente: 'lobo', texto: 'hola' })).json();
  assert.equal(d.sustituto, true);
  assert.equal(d.evento.proveedor, 'google');
});

test('si la IA falla, responde 502 y el fallo queda como error', async () => {
  const r = await tarea(base, { agente: 'cuy', texto: 'falla' });
  assert.equal(r.status, 502);
  assert.match((await r.json()).errores[0], /Revisa la llave/);
  const ev = await (await fetch(`${base}/exportar?formato=json`)).json();
  assert.equal(ev.at(-1).error, true);
  assert.equal(ev.at(-1).agente, 'cuy');
});

test('un animal no hace dos tareas a la vez', async () => {
  const primera = tarea(base, { agente: 'llama', texto: 'lento' });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await tarea(base, { agente: 'llama', texto: 'hola' })).status, 409);
  assert.equal((await primera).status, 200);
});

test('respeta los límites: un animal en pausa no llama a la IA', async () => {
  await tarea(base, { agente: 'mono', texto: 'hola' }); // gasta más que el tope de 0.001
  const antes = llamadas.length;
  const r = await tarea(base, { agente: 'mono', texto: 'hola' });
  assert.equal(r.status, 429);
  assert.equal(llamadas.length, antes);
});

test('valida agente, texto y llaves', async () => {
  assert.equal((await tarea(base, { agente: 'condor', texto: 'hola' })).status, 400);
  assert.equal((await tarea(base, { agente: 'cuy', texto: '   ' })).status, 400);
  const r = await tarea(baseSin, { agente: 'cuy', texto: 'hola' });
  assert.equal(r.status, 400);
  assert.match((await r.json()).errores[0], /Conectar/);
});

test('cada animal de Claude trabaja con su modelo: el Pingüino con Opus, el Pelícano con Haiku', async () => {
  const usados = [];
  const sis = nuevoSistema({ ahora: Date.now() }).s;
  const srvC = crearServidor({ sistema: sis, env: { ANTHROPIC_API_KEY: 'sk-ant-api03-x' },
    // Anthropic falso: lista de modelos, los más nuevos primero.
    fetchProveedores: async (url) => Response.json({ data: [{ id: 'claude-opus-9' }, { id: 'claude-sonnet-9' }, { id: 'claude-haiku-9' }, { id: 'claude-opus-8' }] }),
    llamar: async (prov, texto, o) => { usados.push([prov, o.modelo]); return { texto: 'ok', modelo: o.modelo, tokens_in: 1, tokens_out: 1 }; } });
  await new Promise((r) => srvC.listen(0, '127.0.0.1', r));
  const b = `http://127.0.0.1:${srvC.address().port}`;
  const plan = async (a) => (await (await fetch(`${b}/plan-tarea?agente=${a}`)).json()).plan;
  assert.deepEqual(await plan('pinguino'), { proveedor: 'anthropic', modelo: 'claude-opus-9', sustituto: false });
  assert.equal((await plan('pelicano')).modelo, 'claude-haiku-9');
  assert.equal((await tarea(b, { agente: 'pinguino', texto: 'hola' })).status, 200);
  assert.deepEqual(usados.at(-1), ['anthropic', 'claude-opus-9']);
  assert.equal(sis.eventos.at(-1).agente, 'pinguino');
  assert.equal(sis.eventos.at(-1).proyecto, 'Tareas del mapa');
  // Si tus proyectos ya usan otra versión de Opus, el Pingüino sigue con esa.
  sis.registrar({ modelo: 'claude-opus-8', proveedor: 'anthropic', proyecto: 'RuraPage', tokens_in: 1, tokens_out: 1 });
  assert.equal((await plan('pinguino')).modelo, 'claude-opus-8');
  // Un animal de la sierra sin llave de OpenAI usa Claude como sustituto.
  assert.equal((await plan('zorro')).sustituto, true);
  srvC.close(); srvC.closeAllConnections?.();
});

test('un modelo sin regla no se queda con un animal guardado para otro, y se arregla lo viejo', async () => {
  const { s } = nuevoSistema({ ahora: Date.now() });
  const reservados = s.reservados();
  for (let i = 0; i < 30; i++) {
    const ag = s.asignar({ modelo: `llama-prueba-${i}`, proveedor: 'groq' }, { soloMirar: true });
    assert.ok(!reservados.has(ag), `llama-prueba-${i} cayó en ${ag}`);
  }
  // Datos de antes: un Llama metido en el Pelícano.
  s.agregarAlEquipo('pelicano', 'llama-3.3-70b', { auto: true, avisar: false });
  s.registrar({ agente: 'pelicano', modelo: 'llama-3.3-70b', proveedor: 'groq', tokens_in: 1, tokens_out: 1 });
  assert.equal(s.reubicarAutos(), 1);
  const nuevo = s.equipo.find((e) => e.modelo === 'llama-3.3-70b').agente;
  assert.ok(!reservados.has(nuevo));
  assert.equal(s.eventos.at(-1).agente, nuevo);
  assert.equal(s.reubicarAutos(), 0);
});

test('si el modelo del animal no está conectado, la tarea lo dice', async () => {
  const sis = nuevoSistema({ ahora: Date.now() }).s;
  sis.agregarAlEquipo('cuy', 'llama-3.3-70b', { avisar: false });
  const srvC = crearServidor({ sistema: sis, env: { GEMINI_API_KEY: 'k', GEMINI_MODELO: 'gemini-3.5-flash-lite' } });
  await new Promise((r) => srvC.listen(0, '127.0.0.1', r));
  const b = `http://127.0.0.1:${srvC.address().port}`;
  const plan = (await (await fetch(`${b}/plan-tarea?agente=cuy`)).json()).plan;
  assert.deepEqual(plan, { proveedor: 'google', modelo: 'gemini-3.5-flash-lite', sustituto: true, falta: 'groq' });
  srvC.close(); srvC.closeAllConnections?.();
});

test('"openai/gpt-oss-120b" es de Groq: el animal trabaja con Groq', async () => {
  const sis = nuevoSistema({ ahora: Date.now() }).s;
  sis.agregarAlEquipo('cuy', 'openai/gpt-oss-120b', { avisar: false });
  const srvC = crearServidor({ sistema: sis, env: { GROQ_API_KEY: 'gsk_x', GROQ_MODELO: 'openai/gpt-oss-120b', ANTHROPIC_API_KEY: 'sk-ant-api03-x' } });
  await new Promise((r) => srvC.listen(0, '127.0.0.1', r));
  const plan = (await (await fetch(`http://127.0.0.1:${srvC.address().port}/plan-tarea?agente=cuy`)).json()).plan;
  assert.deepEqual(plan, { proveedor: 'groq', modelo: 'openai/gpt-oss-120b', sustituto: false });
  srvC.close(); srvC.closeAllConnections?.();
});

test('con "archivos" la tarea espera más y puede salir más larga; si se corta, lo avisa', async () => {
  const vistas = [];
  const falso = async (proveedor, texto, op) => { vistas.push(op); return { texto: 'x', modelo: 'gemini-x', tokens_in: 10, tokens_out: 10, cortada: op.maxSalida > 1500 }; };
  const s2 = crearServidor({ sistema: nuevoSistema().s, env: { GEMINI_API_KEY: 'x', GEMINI_MODELO: 'gemini-x' }, llamar: falso });
  await new Promise((r) => s2.listen(0, '127.0.0.1', r));
  const b2 = `http://127.0.0.1:${s2.address().port}`;
  const normal = await (await tarea(b2, { agente: 'jaguar', texto: 'hola' })).json();
  const grande = await (await tarea(b2, { agente: 'mono', texto: 'hola', archivos: true })).json();
  s2.close(); s2.closeAllConnections?.();
  assert.equal(vistas[0].timeoutMs, 60_000); assert.equal(vistas[0].maxSalida, 1500); assert.equal(normal.cortada, false);
  assert.equal(vistas[1].timeoutMs, 300_000); assert.equal(vistas[1].maxSalida, 16000); assert.equal(grande.cortada, true);
});

test('el trabajo de otro animal viaja como contexto, sin ensuciar el resumen y con su propio límite', async () => {
  const vistos = [];
  const falso = async (proveedor, texto) => { vistos.push(texto); return { texto: 'ok', modelo: 'gemini-x', tokens_in: 10, tokens_out: 10 }; };
  const s2 = crearServidor({ sistema: nuevoSistema().s, env: { GEMINI_API_KEY: 'x', GEMINI_MODELO: 'gemini-x' }, llamar: falso });
  await new Promise((r) => s2.listen(0, '127.0.0.1', r));
  const b2 = `http://127.0.0.1:${s2.address().port}`;
  const largo = 'a'.repeat(60_000); // pasa los 32 KB de antes
  const r = await (await tarea(b2, { agente: 'jaguar', texto: 'Mejora esto', contexto: largo, archivos: true })).json();
  assert.equal(r.ok, true);
  assert.match(vistos[0], /^Mejora esto\n\n--- TRABAJO ANTERIOR/);
  assert.ok(vistos[0].includes(largo) && vistos[0].includes('Entrega el resultado como archivos'));
  assert.equal(r.evento.tarea, 'Mejora esto', 'el mapa muestra solo tu instrucción');
  const demasiado = await tarea(b2, { agente: 'mono', texto: 'x', contexto: 'a'.repeat(100_001) });
  assert.equal(demasiado.status, 400);
  s2.close(); s2.closeAllConnections?.();
});

test('flujo: los pasos de un mismo trabajo se suman, y una tarea suelta no cuenta como trabajo', async () => {
  const falso = async () => ({ texto: 'ok', modelo: 'claude-x', tokens_in: 1000, tokens_out: 1000 });
  const sis = nuevoSistema().s;
  const s2 = crearServidor({ sistema: sis, env: { GEMINI_API_KEY: 'x', GEMINI_MODELO: 'gemini-x' }, llamar: falso });
  await new Promise((r) => s2.listen(0, '127.0.0.1', r));
  const b2 = `http://127.0.0.1:${s2.address().port}`;
  const a = await (await tarea(b2, { agente: 'jaguar', texto: 'Haz la página' })).json();
  assert.match(a.flujo, /^fl-/);
  assert.equal(a.flujo_total.llamadas, 1);
  const b = await (await tarea(b2, { agente: 'mono', texto: 'Mejórala', contexto: 'trabajo', flujo: a.flujo })).json();
  assert.equal(b.flujo, a.flujo);
  assert.equal(b.flujo_total.llamadas, 2);
  assert.ok(Math.abs(b.flujo_total.usd - (a.evento.coste.usd + b.evento.coste.usd)) < 1e-6);
  await tarea(b2, { agente: 'cuy', texto: 'otra cosa suelta' }); // su propio flujo, 1 llamada
  const lista = (await (await fetch(`${b2}/flujos`)).json()).flujos;
  assert.equal(lista.length, 1, 'solo el trabajo de 2 pasos');
  assert.equal(lista[0].titulo, 'Haz la página');
  assert.deepEqual(lista[0].animales.sort(), ['jaguar', 'mono']);
  const mes = (await (await fetch(`${b2}/gastos`)).json()).meses[0];
  assert.deepEqual(Object.keys(mes.por_flujo), ['Haz la página']);
  const mala = await tarea(b2, { agente: 'zorro', texto: 'x', flujo: '<script>' }); // flujo inválido: se ignora y se crea otro
  assert.match((await mala.json()).flujo, /^fl-/);
  s2.close(); s2.closeAllConnections?.();
});
