// Modo «toda la computadora»: la sonda se carga en CUALQUIER programa Node de tu usuario
// (node src/index.js, pm2, el botón Debug de VS Code, lo que arranque un agente…), no solo con npm run.
//
// Cómo: la variable NODE_OPTIONS de tu usuario (Windows) o un bloque marcado en tu perfil de shell
// (macOS / Linux). La sonda, sin parámetros, solo se activa si el archivo que se ejecuta está dentro de
// una carpeta que conectaste; en cualquier otro programa no hace nada.
// Es opcional, viene apagado y se apaga con el mismo botón: deja la variable como estaba.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const INICIO = '# >>> Perú de Agentes: sonda en toda la computadora. Para quitarla usa el mapa (Conectar → Avanzado).';
const FIN = '# <<< Perú de Agentes';
const PERFILES = ['.zshrc', '.bashrc', '.profile'];

const correr = (cmd, args, env) => new Promise((listo, falla) => {
  execFile(cmd, args, { env: { ...process.env, ...env }, timeout: 15000, windowsHide: true }, (e, out, err) => (e ? falla(new Error(String(err || e.message).trim())) : listo(String(out).trim())));
});

const PS = ['-NoProfile', '-NonInteractive', '-Command'];

/** ¿Este Node entiende --import? (18.19+ o 20.6+) */
export function nodeSoportaImport(v = process.versions.node) {
  const [a, b] = v.split('.').map(Number);
  return a > 20 || (a === 20 && b >= 6) || (a === 18 && b >= 19) || a === 19;
}

export function crearModoGlobal({ dirSonda, plataforma = process.platform, casa = os.homedir(), ejecutar = correr, versionNode = process.versions.node } = {}) {
  const sonda = () => pathToFileURL(path.join(dirSonda(), 'sonda.mjs')).href;
  const opcion = () => `--import=${sonda()}`;
  const win = plataforma === 'win32';

  async function leerWindows() {
    return (await ejecutar('powershell', [...PS, "[Environment]::GetEnvironmentVariable('NODE_OPTIONS','User')"])) || '';
  }
  async function escribirWindows(valor) {
    // El valor va por una variable de entorno, no dentro del comando: así no hay problemas de comillas.
    const cmd = valor
      ? "[Environment]::SetEnvironmentVariable('NODE_OPTIONS', $env:PDA_VALOR, 'User')"
      : "[Environment]::SetEnvironmentVariable('NODE_OPTIONS', $null, 'User')";
    await ejecutar('powershell', [...PS, cmd], { PDA_VALOR: valor ?? '' });
  }
  const perfiles = () => PERFILES.map((f) => path.join(casa, f));
  const tieneBloque = (f) => { try { return fs.readFileSync(f, 'utf8').includes(INICIO); } catch { return false; } };
  const quitarBloque = (t) => t.replace(new RegExp(`\\n?${esc(INICIO)}[\\s\\S]*?${esc(FIN)}\\n?`), '\n').replace(/^\n/, '');

  async function estado() {
    const base = { plataforma, soportado: nodeSoportaImport(versionNode), sondaInstalada: fs.existsSync(path.join(dirSonda(), 'sonda.mjs')) };
    try {
      if (win) return { ...base, activo: (await leerWindows()).includes('.peru-de-agentes') };
      return { ...base, activo: perfiles().some(tieneBloque) };
    } catch (e) { return { ...base, activo: false, error: e.message }; }
  }

  async function activar() {
    if (!nodeSoportaImport(versionNode)) throw new Error(`Tu Node (${versionNode}) es antiguo: el modo necesita Node 20.6 o más nuevo.`);
    if (!fs.existsSync(path.join(dirSonda(), 'sonda.mjs'))) throw new Error('Primero conecta un proyecto: así se instala la sonda.');
    if (win) {
      const previo = await leerWindows();
      if (previo.includes('.peru-de-agentes')) return;
      fs.writeFileSync(path.join(dirSonda(), 'global.json'), JSON.stringify({ previo }));
      await escribirWindows([previo, opcion()].filter(Boolean).join(' '));
      return;
    }
    const linea = `export NODE_OPTIONS="\${NODE_OPTIONS:+$NODE_OPTIONS }${opcion().replace(/["$`\\]/g, '\\$&')}"`;
    const existentes = perfiles().filter((f) => fs.existsSync(f));
    for (const f of existentes.length ? existentes : [path.join(casa, '.profile')]) {
      const t = fs.existsSync(f) ? quitarBloque(fs.readFileSync(f, 'utf8')) : '';
      fs.writeFileSync(f, `${t}${t && !t.endsWith('\n') ? '\n' : ''}${INICIO}\n${linea}\n${FIN}\n`);
    }
  }

  async function desactivar() {
    if (win) {
      const actual = await leerWindows();
      if (!actual.includes('.peru-de-agentes')) return;
      // Se quita solo lo nuestro: si tenías otras opciones en NODE_OPTIONS, se quedan.
      const resto = actual.split(/\s+/).filter((x) => x && !x.includes('.peru-de-agentes')).join(' ');
      await escribirWindows(resto || null);
      try { fs.unlinkSync(path.join(dirSonda(), 'global.json')); } catch { /* no estaba */ }
      return;
    }
    for (const f of perfiles()) {
      if (!tieneBloque(f)) continue;
      const resto = quitarBloque(fs.readFileSync(f, 'utf8'));
      if (resto.trim()) fs.writeFileSync(f, resto); else fs.unlinkSync(f); // si solo tenía lo nuestro, lo creó el mapa
    }
  }

  return { estado, activar, desactivar };
}

const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
