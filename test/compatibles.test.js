import test from 'node:test';
import assert from 'node:assert/strict';
import { proveedoresListos, elegirProveedor, llamar, COMPATIBLES } from '../servidor/proveedores.js';
import { validarCambios, probarProveedor, verConfig } from '../servidor/configuracion.js';

test('cada proveedor compatible está listo solo con llave y modelo', () => {
  const l = proveedoresListos({ DEEPSEEK_API_KEY: 'k', GROQ_API_KEY: 'k', GROQ_MODELO: 'openai/gpt-oss-120b' });
  assert.equal(l.deepseek.listo, false);
  assert.equal(l.groq.listo, true);
  assert.deepEqual(elegirProveedor('anthropic', l), { proveedor: 'groq', sustituto: true });
  assert.deepEqual(Object.keys(COMPATIBLES).sort(), ['deepseek', 'groq', 'mistral', 'openrouter', 'xai']);
});

test('la config acepta las llaves nuevas y no las devuelve', () => {
  const v = validarCambios({ XAI_API_KEY: 'xai-abc123', XAI_MODELO: 'grok-4.3' });
  assert.equal(v.ok, true);
  const c = verConfig({ XAI_API_KEY: 'xai-secreta' });
  assert.deepEqual(c.XAI_API_KEY, { puesta: true });
});

test('llamar a DeepSeek usa su dirección oficial y su llave', async () => {
  const visto = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, op) => { visto.push([url, op.headers.Authorization]); return new Response(JSON.stringify({ choices: [{ message: { content: 'hola' } }], usage: { prompt_tokens: 3, completion_tokens: 2 } })); };
  try {
    const r = await llamar('deepseek', 'hi', { env: { DEEPSEEK_API_KEY: 'abc', DEEPSEEK_MODELO: 'deepseek-chat' } });
    assert.equal(r.texto, 'hola'); assert.equal(r.tokens_out, 2);
  } finally { globalThis.fetch = original; }
  assert.deepEqual(visto[0], ['https://api.deepseek.com/v1/chat/completions', 'Bearer abc']);
});

test('probar una llave de Mistral pide la lista de modelos', async () => {
  const f = async (url) => new Response(JSON.stringify({ data: [{ id: 'b' }, { id: 'a' }] }));
  const r = await probarProveedor('mistral', { MISTRAL_API_KEY: 'k' }, f);
  assert.deepEqual(r, { ok: true, modelos: ['a', 'b'] });
  assert.equal((await probarProveedor('mistral', {}, f)).ok, false);
});

test('los modelos :free de OpenRouter cuestan 0 aunque se parezcan a uno de pago', async () => {
  const { buscarTarifa } = await import('../servidor/costes.js');
  const tarifas = { modelos: [{ patron: 'deepseek', entrada: 1, salida: 2 }] };
  assert.equal(buscarTarifa('deepseek/deepseek-chat-v3:free', tarifas).entrada, 0);
  assert.equal(buscarTarifa('deepseek/deepseek-chat-v3', tarifas).entrada, 1);
});

test('si la llave de Groq está en la tarjeta de OpenAI, el error lo dice claro', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response('{"error":{"message":"Incorrect API key"}}', { status: 401 });
  try {
    await assert.rejects(llamar('openai', 'hola', { env: { OPENAI_API_KEY: 'gsk_abc', OPENAI_MODELO: 'gpt-5-mini', OPENAI_BASE_URL: 'https://api.openai.com/v1' } }),
      /parece de Groq.*tarjeta de Groq/);
  } finally { globalThis.fetch = original; }
});

test('probar: la llave de Groq en la tarjeta de OpenAI dice dónde va', async () => {
  const f = async () => new Response('{}', { status: 401 });
  const r = await probarProveedor('openai', { OPENAI_API_KEY: 'gsk_abc' }, f);
  assert.equal(r.ok, false);
  assert.match(r.error, /parece de Groq.*tarjeta de Groq/);
  assert.equal((await probarProveedor('openai', { OPENAI_API_KEY: 'sk-proj-abc' }, f)).error, 'La llave no es válida o no tiene permiso.');
});
