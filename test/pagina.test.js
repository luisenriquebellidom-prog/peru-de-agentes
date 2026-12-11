import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

test('el JavaScript del mapa no tiene errores de sintaxis', () => {
  const bloques = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(bloques.length > 0);
  for (const b of bloques) assert.doesNotThrow(() => new vm.Script(b), 'un <script> del mapa no compila');
});

test('el mapa no muestra texto externo sin escapar en los lugares de riesgo', () => {
  // Nombres de proyecto, tareas y alertas vienen de afuera: siempre pasan por esc().
  assert.match(html, /<span class="hn">'\+esc\(x\.nombre\)/);
  assert.match(html, /<p class="alerta">'\+esc\(x\)/);
  assert.match(html, /<span>'\+esc\(n\)\+'<\/span>/);
});

test('la versión del mapa coincide con la del servidor (para avisar si hay que reiniciar)', () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.match(html, new RegExp(`VERSION_MAPA='${pkg.version.replace(/\./g, '\\.')}'`));
});
