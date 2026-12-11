// Revisión de todos los proveedores: a quién se le asigna cada modelo, a qué dirección llama y qué precio usa.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { crearServidor } from '../servidor/index.js';
import { llamar } from '../servidor/proveedores.js';
import { buscarTarifa, calcularCoste, enPunta } from '../servidor/costes.js';
import { nuevoSistema } from './ayuda.js';

const TARIFAS = JSON.parse(fs.readFileSync(new URL('../config/tarifas.json', import.meta.url), 'utf8'));
const CASOS = {
  anthropic: { env: { ANTHROPIC_API_KEY: 'sk-ant-api03-x' }, url: 'https://api.anthropic.com/v1/messages', modelos: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'] },
  openai: { env: { OPENAI_API_KEY: 'sk-x', OPENAI_MODELO: 'gpt-5-mini' }, url: 'https://api.openai.com/v1/chat/completions', modelos: ['gpt-5.5', 'gpt-5-mini', 'o4-mini', 'gpt-4o-mini'] },
  google: { env: { GEMINI_API_KEY: 'AIza-x', GEMINI_MODELO: 'gemini-3.5-flash-lite' }, url: 'https://generativelanguage.googleapis.com/', modelos: ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-2.5-pro'] },
  deepseek: { env: { DEEPSEEK_API_KEY: 'sk-x', DEEPSEEK_MODELO: 'deepseek-flash' }, url: 'https://api.deepseek.com/v1/chat/completions', modelos: ['deepseek-flash', 'deepseek-v4-pro', 'deepseek-v4-flash'] },
  xai: { env: { XAI_API_KEY: 'xai-x', XAI_MODELO: 'grok-4.3' }, url: 'https://api.x.ai/v1/chat/completions', modelos: ['grok-4.3', 'grok-4-1-fast-reasoning', 'grok-4.7'] },
  mistral: { env: { MISTRAL_API_KEY: 'k', MISTRAL_MODELO: 'mistral-small-latest' }, url: 'https://api.mistral.ai/v1/chat/completions', modelos: ['mistral-small-latest', 'mistral-medium-latest', 'ministral-14b-2512', 'codestral-latest', 'devstral-medium-latest'] },
  groq: { env: { GROQ_API_KEY: 'gsk_x', GROQ_MODELO: 'openai/gpt-oss-120b' }, url: 'https://api.groq.com/openai/v1/chat/completions', modelos: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'moonshotai/kimi-k2-instruct-0905', 'meta-llama/llama-4-scout-17b-16e-instruct'] },
  openrouter: { env: { OPENROUTER_API_KEY: 'sk-or-x', OPENROUTER_MODELO: 'google/gemini-2.5-flash' }, url: 'https://openrouter.ai/api/v1/chat/completions', modelos: ['google/gemini-2.5-flash', 'anthropic/claude-sonnet-4.5', 'deepseek/deepseek-chat-v3:free'] },
  ollama: { env: { USAR_OLLAMA: '1', OLLAMA_URL: 'http://localhost:11434/v1', OLLAMA_MODELO: 'llama3.3' }, url: 'http://localhost:11434/v1/chat/completions', modelos: ['ollama/llama3.3', 'ollama/qwen3'] },
};

async function planDe(env, agente, modelo) {
  const sis = nuevoSistema({ ahora: Date.now() }).s;
  sis.agregarAlEquipo(agente, modelo, { avisar: false });
  const srv = crearServidor({ sistema: sis, env });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try { return (await (await fetch(`http://127.0.0.1:${srv.address().port}/plan-tarea?agente=${agente}`)).json()).plan; }
  finally { srv.close(); srv.closeAllConnections?.(); }
}

for (const [prov, c] of Object.entries(CASOS)) {
  test(`${prov}: cada modelo trabaja con ${prov} y sin sustituto`, async () => {
    for (const m of c.modelos) {
      const p = await planDe(c.env, 'cuy', m);
      assert.equal(p?.proveedor, prov, `${m} → ${JSON.stringify(p)}`);
      assert.equal(p.sustituto, false, m);
      assert.equal(p.modelo, m.replace(/^ollama\//, ''), m);
    }
  });

  test(`${prov}: llama a su dirección oficial`, async () => {
    const original = globalThis.fetch; let visto = null;
    globalThis.fetch = async (url, op) => {
      visto = { url: String(url), body: JSON.parse(op.body) };
      return Response.json(prov === 'anthropic' ? { content: [{ text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 } }
        : prov === 'google' ? { candidates: [{ content: { parts: [{ text: 'ok' }] } }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 } }
        : { choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
    };
    try {
      const r = await llamar(prov, 'hola', { env: c.env, modelo: c.modelos[0].replace(/^ollama\//, '') });
      assert.equal(r.texto, 'ok');
    } finally { globalThis.fetch = original; }
    assert.ok(visto.url.startsWith(c.url), `${prov} llamó a ${visto.url}`);
    if (prov === 'openrouter') assert.deepEqual(visto.body.usage, { include: true });
  });

  test(`${prov}: todos sus modelos tienen precio`, () => {
    for (const m of c.modelos) {
      const t = buscarTarifa(m, TARIFAS, { proveedor: prov });
      if (prov === 'openrouter' && !m.endsWith(':free')) continue; // OpenRouter manda el coste exacto en la respuesta
      assert.ok(t, `${prov} ${m} no tiene tarifa`);
    }
  });
}

test('si solo tienes OpenRouter, un modelo "marca/modelo" usa OpenRouter', async () => {
  const p = await planDe(CASOS.openrouter.env, 'cuy', 'meta-llama/llama-4-scout-17b-16e-instruct');
  assert.equal(p.proveedor, 'openrouter');
});

test('DeepSeek cobra la mitad fuera de hora punta', () => {
  const punta = Date.UTC(2026, 10, 25, 7); // miércoles 07:00 UTC
  const valle = Date.UTC(2026, 10, 25, 15); // miércoles 15:00 UTC
  const t = buscarTarifa('deepseek-flash', TARIFAS, { proveedor: 'deepseek' });
  assert.equal(enPunta(t.valle, punta), true);
  assert.equal(enPunta(t.valle, Date.UTC(2026, 10, 28, 7)), false); // sábado
  const ev = (ts) => ({ modelo: 'deepseek-flash', proveedor: 'deepseek', tokens_in: 1_000_000, tokens_out: 0, ts, fuente: 'api' });
  assert.equal(calcularCoste(ev(punta), TARIFAS).usd, 0.3);
  assert.equal(calcularCoste(ev(valle), TARIFAS).usd, 0.15);
});

test('OpenRouter: el coste exacto de la respuesta pasa al evento', async () => {
  const { usoDeRespuesta } = await import('../servidor/intermediario.js');
  const u = usoDeRespuesta('openrouter', { model: 'x/y', usage: { prompt_tokens: 5, completion_tokens: 2, cost: 0.00042 } });
  assert.equal(u.coste_usd, 0.00042);
});

test('cada proveedor avisa cuando la respuesta se cortó por el máximo de salida', async () => {
  const { llamar } = await import('../servidor/proveedores.js');
  const casos = [
    ['anthropic', { ANTHROPIC_API_KEY: 'k', ANTHROPIC_MODELO: 'm' }, { content: [{ text: 'a' }], stop_reason: 'max_tokens' }],
    ['openai', { OPENAI_API_KEY: 'k', OPENAI_MODELO: 'm' }, { choices: [{ message: { content: 'a' }, finish_reason: 'length' }] }],
    ['groq', { GROQ_API_KEY: 'k', GROQ_MODELO: 'm' }, { choices: [{ message: { content: 'a' }, finish_reason: 'length' }] }],
    ['google', { GEMINI_API_KEY: 'k', GEMINI_MODELO: 'm' }, { candidates: [{ content: { parts: [{ text: 'a' }] }, finishReason: 'MAX_TOKENS' }] }],
  ];
  const original = globalThis.fetch;
  try {
    for (const [prov, env, cuerpo] of casos) {
      globalThis.fetch = async () => new Response(JSON.stringify(cuerpo), { status: 200 });
      assert.equal((await llamar(prov, 'hola', { env })).cortada, true, prov);
    }
  } finally { globalThis.fetch = original; }
});
