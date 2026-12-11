import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buscarSecretos, revisar, tapar } from '../scripts/revisar-publicacion.mjs';

// Las llaves falsas se arman por partes para que este archivo no salte en la revisión.
const falsa = {
  anthropic: 'sk-' + 'ant-api03-' + 'A'.repeat(40),
  groq: 'gsk' + '_' + 'b'.repeat(52),
  telegram: '123456789' + ':' + 'A'.repeat(35),
  discord: 'https://discord.com/api/web' + 'hooks/' + '1234567890/' + 'x'.repeat(60),
  slack: 'https://hooks.slack.com/serv' + 'ices/T0123456/B0123456/' + 'a'.repeat(24),
};

test('encuentra llaves reales y no salta con ejemplos cortos', () => {
  for (const [k, v] of Object.entries(falsa)) assert.equal(buscarSecretos('X=' + v).length, 1, k);
  assert.equal(buscarSecretos("GROQ_API_KEY=gsk_x ANTHROPIC='sk-ant-api03-x' ph:'gsk_…'").length, 0);
  assert.equal(buscarSecretos('línea 1\nTOKEN=' + falsa.groq)[0].linea, 2);
});

test('nunca imprime la llave entera', () => {
  const t = tapar(falsa.groq);
  assert.ok(!t.includes(falsa.groq) && t.startsWith('gsk_bbbb'));
});

test('el propio repo está limpio', (t) => {
  const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  // Sin git no se sabe qué se va a subir (tu .env local saldría como «filtrado» aunque esté en .gitignore).
  if (!fs.existsSync(path.join(raiz, '.git'))) return t.skip('sin git: corre «npm run revisar» después de git init');
  const r = revisar(raiz);
  assert.deepEqual(r.graves, []);
});

test('una carpeta con una llave filtrada no pasa', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pda-pub-'));
  fs.writeFileSync(path.join(d, 'config.js'), 'const k = "' + falsa.anthropic + '";\n');
  fs.writeFileSync(path.join(d, 'server.key'), 'x');
  const r = revisar(d);
  assert.equal(r.graves.length, 2);
  assert.match(r.graves.join('\n'), /Anthropic/);
  assert.ok(!r.graves.join('\n').includes(falsa.anthropic));
  fs.rmSync(d, { recursive: true, force: true });
});
