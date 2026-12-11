import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const leer = (f) => fs.readFileSync(path.join(raiz, f));

test('el icono del acceso directo existe y es un .ico de verdad con varios tamaños', () => {
  const b = leer('public/icono.ico');
  assert.deepEqual([...b.subarray(0, 4)], [0, 0, 1, 0], 'cabecera ICO');
  assert.ok(b.readUInt16LE(4) >= 5, 'varios tamaños (16 a 256)');
  assert.ok(fs.existsSync(path.join(raiz, 'public/icono.svg')) && fs.existsSync(path.join(raiz, 'public/icono.png')));
});

test('Iniciar.bat ofrece el icono y apunta al archivo correcto; el otro .bat usa el mismo bloque', () => {
  const norm = (t) => t.toString().replace(/\r\n/g, '\n');
  const ini = norm(leer('Iniciar.bat')), suelto = norm(leer('Crear icono en el Escritorio.bat'));
  assert.match(ini, /choice \/c SN/);
  assert.match(ini, /call :acceso/);
  assert.ok(ini.includes("public\\icono.ico,0'"));
  const bloque = (t) => t.slice(t.indexOf('\n:acceso'));
  assert.equal(bloque(ini), bloque(suelto), 'mismo código para crear el acceso directo');
  assert.ok(!/curl|Invoke-WebRequest|DownloadFile|http/i.test(bloque(ini)), 'no descarga nada');
});
