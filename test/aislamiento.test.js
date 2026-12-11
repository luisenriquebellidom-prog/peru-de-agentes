// Las pruebas nunca deben leer tu .env: si lo hacen, ven tus llaves y mandan avisos reales.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const INDEX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'servidor', 'index.js');

test('importar el servidor no carga el .env (solo arrancarlo)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pda-env-'));
  const env = path.join(dir, '.env');
  fs.writeFileSync(env, 'TELEGRAM_BOT_TOKEN=123:falso\nAVISOS_NTFY_TEMA=tema-falso\n');
  const codigo = `await import(${JSON.stringify(pathToFileURL(INDEX).href)});
    process.stdout.write(JSON.stringify([process.env.TELEGRAM_BOT_TOKEN ?? null, process.env.AVISOS_NTFY_TEMA ?? null]));`;
  const limpio = { ...process.env, ARCHIVO_ENV: env };
  delete limpio.TELEGRAM_BOT_TOKEN; delete limpio.AVISOS_NTFY_TEMA;
  const salida = execFileSync(process.execPath, ['--input-type=module', '-e', codigo], { env: limpio, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(salida), [null, null]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('dentro de las pruebas, un límite cruzado no manda avisos a internet aunque haya token', async () => {
  const { crearServidor } = await import('../servidor/index.js');
  const { nuevoSistema } = await import('./ayuda.js');
  const salidas = [];
  const real = globalThis.fetch;
  globalThis.fetch = (u, o) => { const t = String(u); if (!/127\.0\.0\.1/.test(t)) { salidas.push(t); return Promise.resolve(new Response('{}')); } return real(u, o); };
  const limites = [{ id: 'dia', ambito: 'total', medida: 'usd', periodo: 'dia', tope: 0.000001, umbrales: [1], pausar: false }];
  const srv = crearServidor({ sistema: nuevoSistema({ limites, ahora: Date.now() }).s,
    env: { TELEGRAM_BOT_TOKEN: '1:falso', TELEGRAM_CHAT_ID: '1', AVISOS_NTFY_TEMA: 'tema-falso' } });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  try {
    const r = await real(`http://127.0.0.1:${srv.address().port}/evento`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modelo: 'claude-x', tokens_in: 1_000_000, tokens_out: 0 }) });
    const d = await r.json();
    assert.ok(d.alertas?.length, 'el límite se cruzó');
    await new Promise((ok) => setTimeout(ok, 50));
  } finally { globalThis.fetch = real; srv.close(); srv.closeAllConnections?.(); }
  assert.deepEqual(salidas, []);
});
