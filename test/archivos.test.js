import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { escribirSeguro } from '../servidor/archivos.js';
import { escribirEnv } from '../servidor/configuracion.js';

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pda-arch-'));

test('escribe, reemplaza y no deja temporales', () => {
  const d = dir(), f = path.join(d, '.env');
  escribirSeguro(f, 'A=1\n'); escribirSeguro(f, 'A=2\n');
  assert.equal(fs.readFileSync(f, 'utf8'), 'A=2\n');
  assert.deepEqual(fs.readdirSync(d), ['.env']);
});

test('no escribe sobre un enlace simbólico y no toca su destino', (t) => {
  const d = dir(), real = path.join(d, 'real.txt'), enlace = path.join(d, '.env');
  fs.writeFileSync(real, 'ORIGINAL\n');
  // Windows sin «Modo de programador» no deja crear enlaces simbólicos: ahí no hay nada que probar.
  try { fs.symlinkSync(real, enlace); } catch (e) { if (e.code === 'EPERM') return t.skip('este Windows no permite crear enlaces simbólicos'); throw e; }
  assert.throws(() => escribirSeguro(enlace, 'X=1\n'), /enlace simbólico/);
  assert.equal(fs.readFileSync(real, 'utf8'), 'ORIGINAL\n');
});

test('privado deja 0600 aunque el archivo ya existiera abierto', { skip: process.platform === 'win32' }, () => {
  const d = dir(), f = path.join(d, '.env');
  fs.writeFileSync(f, 'A=1\n', { mode: 0o644 }); fs.chmodSync(f, 0o644);
  escribirEnv(f, null, { B: '2' });
  assert.equal(fs.statSync(f).mode & 0o777, 0o600);
});

test('sin privado conserva los permisos del archivo', { skip: process.platform === 'win32' }, () => {
  const d = dir(), f = path.join(d, '.npmrc');
  fs.writeFileSync(f, 'a=1\n'); fs.chmodSync(f, 0o640);
  escribirSeguro(f, 'a=2\n');
  assert.equal(fs.statSync(f).mode & 0o777, 0o640);
});
