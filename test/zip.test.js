// «Pedir archivos»: el navegador saca los archivos de la respuesta y arma un ZIP válido que nunca escribe fuera de su carpeta.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const codigo = html.slice(html.indexOf('function nombreSeguro('), html.indexOf('/* ---------- Conectar: llaves'));
const ctx = { TextEncoder, Blob, Uint32Array, DataView, ArrayBuffer };
vm.runInNewContext(codigo + ';this.f={nombreSeguro,archivosDeRespuesta,hacerZip};', ctx);
const { nombreSeguro, archivosDeRespuesta, hacerZip } = ctx.f;

test('nombres de archivo seguros', () => {
  assert.equal(nombreSeguro('../../Escritorio/malo.txt'), 'Escritorio/malo.txt');
  assert.equal(nombreSeguro('/etc/passwd'), 'etc/passwd');
  assert.equal(nombreSeguro('C:\\Windows\\x.py'), 'C/Windows/x.py');
  assert.equal(nombreSeguro('..'), '');
});

test('saca los archivos con nombre y arma un ZIP válido', async () => {
  const r = 'Hola\n\n`index.html`\n```html\n<h1>ñ</h1>\n```\n\n**css/a.css**\n```css\nb{}\n```\n\n`../../x.txt`\n```\nhack\n```\n\n```bash\nnpm start\n```';
  const a = archivosDeRespuesta(r);
  assert.equal(JSON.stringify(a.map((x) => x.nombre)), JSON.stringify(['index.html', 'css/a.css', 'x.txt']));
  const buf = Buffer.from(await hacerZip(a).arrayBuffer());
  assert.equal(buf.readUInt32LE(0), 0x04034b50);
  assert.equal(buf.readUInt32LE(buf.length - 22), 0x06054b50);
  assert.equal(buf.readUInt16LE(buf.length - 12), 3);
  assert.ok(buf.includes(Buffer.from('<h1>ñ</h1>')));
});
