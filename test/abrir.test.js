import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { comandoAbrir } from '../servidor/index.js';

const URL_MAPA = 'http://127.0.0.1:4321';

test('Windows con Chrome: abre el mapa en su propia ventana', () => {
  const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const [cmd, args] = comandoAbrir(URL_MAPA, { plataforma: 'win32', env: { PROGRAMFILES: 'C:\\Program Files' }, existe: (r) => r === chrome });
  assert.equal(cmd, chrome);
  assert.ok(args.includes(`--app=${URL_MAPA}`));
});

test('Windows solo con Edge: usa Edge en modo ventana', () => {
  const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  const [cmd, args] = comandoAbrir(URL_MAPA, { plataforma: 'win32', env: { 'PROGRAMFILES(X86)': 'C:\\Program Files (x86)' }, existe: (r) => r === edge });
  assert.equal(cmd, edge);
  assert.ok(args.includes(`--app=${URL_MAPA}`));
});

test('sin Chrome ni Edge, o con ABRIR_COMO_APP=0: navegador de siempre', () => {
  assert.deepEqual(comandoAbrir(URL_MAPA, { plataforma: 'win32', env: {}, existe: () => false }), ['cmd', ['/c', 'start', '', URL_MAPA]]);
  assert.deepEqual(comandoAbrir(URL_MAPA, { plataforma: 'darwin', env: { ABRIR_COMO_APP: '0' }, existe: () => true }), ['open', [URL_MAPA]]);
  assert.deepEqual(comandoAbrir(URL_MAPA, { plataforma: 'linux', env: {}, existe: () => false }), ['xdg-open', [URL_MAPA]]);
});

test('Mac con Chrome: open -na con --app', () => {
  const [cmd, args] = comandoAbrir(URL_MAPA, { plataforma: 'darwin', env: {}, existe: (r) => r === '/Applications/Google Chrome.app' });
  assert.equal(cmd, 'open');
  assert.deepEqual(args.slice(0, 4), ['-na', 'Google Chrome', '--args', `--app=${URL_MAPA}`]);
});

test('el mapa se puede instalar como app y sus archivos usan rutas relativas (sirven también en GitHub Pages)', () => {
  const m = JSON.parse(fs.readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'));
  assert.equal(m.display, 'standalone');
  for (const ic of m.icons) assert.ok(fs.existsSync(new URL('../public/' + ic.src, import.meta.url)), ic.src);
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /<link rel="manifest" href="manifest\.webmanifest">/);
  assert.doesNotMatch(html, /["(]\/(vendor|fuentes|icono|manifest)/);
});

test('la bienvenida existe y se puede volver a abrir con «?»', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="bienvenida"/);
  assert.match(html, /id="abrirBienvenida"/);
});
