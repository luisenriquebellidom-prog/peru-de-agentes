// Escritura segura de archivos de configuración (.env, .npmrc, bunfig.toml).
// - No sigue enlaces simbólicos: si el archivo es un enlace, no lo toca (podría apuntar a otro lugar).
// - Escribe en un archivo temporal y lo renombra: si se corta la luz a medias, queda el original entero.
import fs from 'node:fs';
import path from 'node:path';

/**
 * `privado: true` deja el archivo con permiso 0600 (solo tu usuario), incluso si ya existía más abierto.
 * Sin `privado`, un archivo que ya existía conserva sus permisos.
 */
export function escribirSeguro(archivo, texto, { privado = false } = {}) {
  let modo = privado ? 0o600 : 0o644;
  let existe = false;
  try {
    const st = fs.lstatSync(archivo);
    if (st.isSymbolicLink()) throw new Error(`${path.basename(archivo)} es un enlace simbólico; no lo modifico.`);
    existe = true;
    if (!privado) modo = st.mode & 0o777;
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  const tmp = `${archivo}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.writeFileSync(tmp, texto, { mode: modo, flag: 'wx' });
    if (existe || privado) fs.chmodSync(tmp, modo);
    fs.renameSync(tmp, archivo);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* ya no está */ }
    throw e;
  }
}
