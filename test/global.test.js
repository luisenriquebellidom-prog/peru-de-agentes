import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { crearModoGlobal, nodeSoportaImport } from '../servidor/global.js';

const preparar = () => {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'casa-'));
  const dir = path.join(casa, '.peru-de-agentes');
  fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'sonda.mjs'), '');
  return { casa, dir };
};

test('Windows: suma la sonda a tu NODE_OPTIONS y al apagar deja la tuya', async () => {
  const { casa, dir } = preparar();
  let variable = '--max-old-space-size=4096';
  const ejecutar = async (cmd, args, env) => {
    assert.equal(cmd, 'powershell');
    const c = args.at(-1);
    if (c.includes('GetEnvironmentVariable')) return variable;
    variable = c.includes('$null') ? '' : env.PDA_VALOR;
    return '';
  };
  const g = crearModoGlobal({ dirSonda: () => dir, plataforma: 'win32', casa, ejecutar });
  assert.equal((await g.estado()).activo, false);
  await g.activar();
  assert.match(variable, /^--max-old-space-size=4096 --import=file:\/\/.*\.peru-de-agentes\/sonda\.mjs$/);
  assert.equal((await g.estado()).activo, true);
  await g.activar(); // dos veces no la duplica
  assert.equal(variable.match(/--import/g).length, 1);
  await g.desactivar();
  assert.equal(variable, '--max-old-space-size=4096');
});

test('Windows sin NODE_OPTIONS previo: al apagar, la variable se borra', async () => {
  const { casa, dir } = preparar();
  let variable = '';
  const ejecutar = async (cmd, args, env) => { const c = args.at(-1); if (c.includes('Get')) return variable; variable = c.includes('$null') ? '' : env.PDA_VALOR; return ''; };
  const g = crearModoGlobal({ dirSonda: () => dir, plataforma: 'win32', casa, ejecutar });
  await g.activar(); assert.ok(variable.startsWith('--import='));
  await g.desactivar(); assert.equal(variable, '');
});

test('macOS / Linux: bloque marcado en los perfiles de shell, y se quita limpio', async () => {
  const { casa, dir } = preparar();
  fs.writeFileSync(path.join(casa, '.zshrc'), 'alias ll="ls -la"\n');
  const g = crearModoGlobal({ dirSonda: () => dir, plataforma: 'darwin', casa });
  await g.activar();
  const z = fs.readFileSync(path.join(casa, '.zshrc'), 'utf8');
  assert.match(z, /^alias ll="ls -la"\n# >>> Perú de Agentes.*\nexport NODE_OPTIONS="\$\{NODE_OPTIONS:\+\$NODE_OPTIONS \}--import=file:\/\/.*sonda\.mjs"\n# <<< Perú de Agentes\n$/);
  assert.equal((await g.estado()).activo, true);
  await g.desactivar();
  assert.equal(fs.readFileSync(path.join(casa, '.zshrc'), 'utf8'), 'alias ll="ls -la"\n');
  assert.equal((await g.estado()).activo, false);
});

test('no se activa sin sonda instalada ni con un Node antiguo', async () => {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'casa-'));
  const g = crearModoGlobal({ dirSonda: () => path.join(casa, 'nada'), plataforma: 'linux', casa });
  await assert.rejects(g.activar(), /Primero conecta un proyecto/);
  const { dir } = preparar();
  await assert.rejects(crearModoGlobal({ dirSonda: () => dir, plataforma: 'linux', casa, versionNode: '20.5.0' }).activar(), /Node 20\.6/);
  assert.equal(nodeSoportaImport('22.1.0'), true);
  assert.equal(nodeSoportaImport('18.12.0'), false);
});
