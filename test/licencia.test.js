import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const leer = (f) => fs.readFileSync(path.join(raiz, f), 'utf8');

test('la licencia es PolyForm Shield en todos lados, con su aviso y su línea de negocio', () => {
  const l = leer('LICENSE');
  assert.match(l, /^# PolyForm Shield License 1\.0\.0\n/);
  assert.match(l, /^Required Notice: Copyright .*Luis Enrique Bellido Machahuay/m);
  assert.match(l, /^Licensor Line of Business: /m);
  for (const s of ['## Noncompete', '## Competition', '## Distribution License', '## Changes and New Works License', '## Violations', '## No Liability']) assert.ok(l.includes(s), s);
  assert.equal(JSON.parse(leer('package.json')).license, 'PolyForm-Shield-1.0.0');
  for (const f of ['README.md', 'README.en.md']) assert.ok(leer(f).includes('PolyForm Shield'), f);
  assert.match(leer('CONTRIBUTING.md'), /PolyForm Shield/);
});

test('no quedan textos que digan que el proyecto es MIT', () => {
  for (const f of ['README.md', 'README.en.md', 'CONTRIBUTING.md', 'docs/post-linkedin.md', 'package.json']) assert.ok(!/\bMIT\b/.test(leer(f)), f);
  assert.ok(!/MIT License/.test(leer('LICENSE')));
});
