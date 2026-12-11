// Conectar varios proyectos de una vez.
//
// Busca, dentro de una carpeta, los archivos .env que tienen llaves de IA (ANTHROPIC_API_KEY,
// OPENAI_API_KEY…). Ahí es donde cada proyecto lee su configuración, así que ahí se agrega la
// línea del intermediario. Todo lo que se agrega queda dentro de un bloque marcado, y lo que se
// reemplaza queda comentado con una marca: «Desconectar» deja el archivo exactamente como estaba.
//
// Nunca devuelve el valor de una llave: solo los nombres de las variables.

import fs from 'node:fs';
import { escribirSeguro } from './archivos.js';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const INICIO = '# >>> Perú de Agentes: líneas agregadas solas. Para quitarlas usa «Desconectar» en el mapa.';
const FIN = '# <<< Perú de Agentes';
const COMENTADA = '# [Perú de Agentes] ';
const NOMBRES = { openai: 'OpenAI', deepseek: 'DeepSeek', groq: 'Groq', mistral: 'Mistral', openrouter: 'OpenRouter', xai: 'xAI', ollama: 'Ollama' };
const SALTAR = new Set(['node_modules', '.git', '.next', 'dist', 'build', '.venv', 'venv', '__pycache__', '.vercel', '.cache', 'coverage', 'AppData', 'Library']);
const PROFUNDIDAD = 4;
// La carpeta del propio mapa nunca se ofrece como proyecto: su .env es el del mapa (para «Darle una tarea»), no el de un proyecto tuyo.
const CARPETA_DEL_MAPA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Archivos que un proyecto lee en tu compu. Los de producción NO: esos van a internet, donde 127.0.0.1 no existe.
const ARCHIVOS_ENV = new Set(['.env', '.env.local', '.env.development', '.env.development.local', '.dev.vars']);
const MARCAS_DE_PROYECTO = ['package.json', 'pyproject.toml', 'requirements.txt', '.git', 'deno.json', 'go.mod'];
const MAX_ENVS = 200;

// Dirección oficial → ruta del intermediario, para los que usan el SDK de OpenAI con otra API.
const COMPATIBLES = [
  [/api\.deepseek\.com/i, 'deepseek'], [/api\.groq\.com/i, 'groq'], [/api\.mistral\.ai/i, 'mistral'],
  [/openrouter\.ai/i, 'openrouter'], [/api\.x\.ai/i, 'xai'], [/localhost:11434|127\.0\.0\.1:11434/i, 'ollama'],
  [/api\.openai\.com/i, 'openai'],
];

// ---- Qué IA usa de verdad un proyecto: se mira el código, no las llaves ----
// Un proyecto puede tener llave de OpenAI en el .env y no usarla nunca. Por eso se buscan los
// imports de cada SDK y los nombres de modelos en el código. Nunca se lee el valor de una llave.
const EXT_CODIGO = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.json', '.toml', '.txt', '.vue', '.svelte', '.astro']);
const SEÑALES = {
  anthropic: /@anthropic-ai\/sdk|@ai-sdk\/anthropic|langchain[_-]anthropic|\bfrom\s+anthropic\b|\bimport\s+anthropic\b|^anthropic\b|api\.anthropic\.com|["']claude-(?:\d|haiku|sonnet|opus)/m,
  openai: /["']openai["']|@ai-sdk\/openai|langchain[_-]openai|\bfrom\s+openai\b|\bimport\s+openai\b|^openai\b|api\.openai\.com|["'](?:gpt-\d|o[134](?:-mini)?["'-])/m,
  google: /@google\/genai|@google\/generative-ai|@ai-sdk\/google|google\.generativeai|google\.genai|google-genai|["']gemini-\d/m,
};
const RE_MODELO = /["'`]((?:claude-(?:\d[\w.-]*|haiku|sonnet|opus)[\w.-]*)|(?:gpt-\d[\w.-]*)|(?:o[134](?:-mini|-pro)?)|(?:gemini-\d[\w.-]*))["'`]/g;
const MAX_ARCHIVOS = 1500, MAX_BYTES = 400_000;

/** Lee el código de un proyecto y dice qué IA usa y con qué modelos. { usa: Set|null, modelos: [] } */
export function usoEnCodigo(raiz) {
  const usa = new Set(), modelos = new Set();
  let archivos = 0;
  const recorrer = (dir, nivel) => {
    if (nivel > 6 || archivos >= MAX_ARCHIVOS) return;
    let entradas;
    try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entradas) {
      if (archivos >= MAX_ARCHIVOS) return;
      const ruta = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SALTAR.has(e.name) && !e.name.startsWith('.') && !e.isSymbolicLink()) recorrer(ruta, nivel + 1); continue; }
      if (!e.isFile() || e.name.startsWith('.env') || e.name === 'package-lock.json' || !EXT_CODIGO.has(path.extname(e.name))) continue;
      let texto;
      try { if (fs.statSync(ruta).size > MAX_BYTES) continue; texto = fs.readFileSync(ruta, 'utf8'); } catch { continue; }
      archivos++;
      for (const [prov, re] of Object.entries(SEÑALES)) if (re.test(texto)) usa.add(prov);
      for (const m of texto.matchAll(RE_MODELO)) if (modelos.size < 8) modelos.add(m[1]);
    }
  };
  recorrer(raiz, 0);
  return { usa: archivos ? usa : null, modelos: [...modelos] };
}

/** La carpeta del proyecto al que pertenece un .env: sube hasta encontrar package.json, .git… */
function raizDeProyecto(env) {
  let dir = path.dirname(env);
  for (let i = 0; i < 4; i++) {
    if (MARCAS_DE_PROYECTO.some((m) => fs.existsSync(path.join(dir, m)))) return dir;
    const arriba = path.dirname(dir);
    if (arriba === dir) break;
    dir = arriba;
  }
  return path.dirname(env);
}

/** Lee un .env y devuelve { nombre: valor } (los valores quedan en el servidor; nunca se devuelven). */
function leerVars(texto) {
  const vars = {};
  for (const l of texto.split(/\r?\n/)) {
    const m = l.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (m) vars[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return vars;
}

/**
 * Modelos que pide el entorno del proyecto (GEMINI_MODEL=…, OPENAI_MODEL=…). Manda sobre el valor por defecto del código.
 * Se leen todos los .env de esa carpeta en el orden en que los cargan los frameworks (.env.local gana) y solo se devuelven
 * variables cuyo nombre trae «MODEL» y cuyo valor parece un modelo: nunca llaves ni otros valores.
 */
const ORDEN_ENV = ['.env', '.env.development', '.env.local', '.env.development.local'];
const RE_VALOR_MODELO = /^(claude-|gpt-|o[134](?:-|$)|gemini-|grok-|deepseek|mistral|ministral|llama|ollama\/)/i;
export function modelosDeEnv(archivoEnv) {
  const dir = path.dirname(archivoEnv), por = new Map();
  for (const nombre of ORDEN_ENV) {
    const f = path.join(dir, nombre);
    let texto;
    try { texto = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const [k, v] of Object.entries(leerVars(texto))) if (/MODEL/i.test(k) && RE_VALOR_MODELO.test(v) && v.length <= 80) por.set(k, { variable: k, valor: v, archivo: nombre });
  }
  return [...por.values()].slice(0, 6);
}

/**
 * Qué líneas necesita un .env. Devuelve { lineas: [{ variable, valor, reemplaza }], avisos: [] }.
 * `base` es la dirección del mapa, por ejemplo http://127.0.0.1:4321.
 */
export function planDeEnv(texto, proyecto, base, codigo = { usa: null, modelos: [] }) {
  const vars = leerVars(texto.replace(new RegExp(`${escRe(INICIO)}[\\s\\S]*?${escRe(FIN)}`), ''));
  const p = encodeURIComponent(proyecto);
  const lineas = [], avisos = [], ias = [], sinUso = [];
  const propio = (v) => typeof v === 'string' && v.startsWith(base);
  // Si el código dice qué IA usa, solo se conecta esa. Si no se pudo saber, se va por las llaves.
  const sabe = codigo.usa && codigo.usa.size > 0;
  const usa = (prov, nombre) => { if (!sabe || codigo.usa.has(prov)) return true; sinUso.push(nombre); return false; };
  if (codigo.usa && !sabe) avisos.push('No encontré en el código qué IA usa, así que me guío por las llaves del .env.');

  if (vars.ANTHROPIC_API_KEY !== undefined && usa('anthropic', 'Claude')) {
    ias.push('Claude');
    if (vars.ANTHROPIC_BASE_URL && !propio(vars.ANTHROPIC_BASE_URL)) {
      avisos.push('Ya tiene ANTHROPIC_BASE_URL con otra dirección: se reemplaza y se guarda la anterior para poder volver.');
    }
    lineas.push({ variable: 'ANTHROPIC_BASE_URL', valor: `${base}/anthropic/${p}`, reemplaza: vars.ANTHROPIC_BASE_URL !== undefined });
  }
  if (vars.OPENAI_API_KEY !== undefined && (vars.OPENAI_BASE_URL && !propio(vars.OPENAI_BASE_URL) && !/api\.openai\.com/i.test(vars.OPENAI_BASE_URL) || usa('openai', 'OpenAI'))) {
    const actual = vars.OPENAI_BASE_URL;
    let ruta = 'openai';
    if (actual && !propio(actual)) {
      const c = COMPATIBLES.find(([re]) => re.test(actual));
      if (c) ruta = c[1];
      else { avisos.push(`OPENAI_BASE_URL apunta a ${new URL(actual, 'http://x').host}, que el mapa no conoce: no se toca.`); ruta = null; }
    }
    if (ruta) {
      ias.push(NOMBRES[ruta]);
      lineas.push({ variable: 'OPENAI_BASE_URL', valor: `${base}/${ruta}/${p}/v1`, reemplaza: actual !== undefined });
    }
  }
  if ((vars.GEMINI_API_KEY !== undefined || vars.GOOGLE_API_KEY !== undefined || vars.GOOGLE_GENERATIVE_AI_API_KEY !== undefined) && usa('google', 'Gemini')) {
    ias.push('Gemini');
    avisos.push('Gemini no se puede conectar desde el .env: su SDK necesita la dirección en el código (httpOptions.baseUrl).');
  }
  for (const [k, nombre] of [['DEEPSEEK_API_KEY', 'DeepSeek'], ['GROQ_API_KEY', 'Groq'], ['MISTRAL_API_KEY', 'Mistral'], ['OPENROUTER_API_KEY', 'OpenRouter'], ['XAI_API_KEY', 'xAI']]) {
    if (vars[k] !== undefined && !ias.includes(nombre)) { ias.push(nombre); avisos.push(`${nombre}: cambia la dirección base en el código por ${base}/${nombre.toLowerCase()}/${p}/v1.`); }
  }
  if (sinUso.length) avisos.push(`Tiene llave de ${sinUso.join(' y ')}, pero el código no la usa: esa no se toca.`);
  return { lineas, avisos, ias, sinUso, modelos: codigo.modelos ?? [] };
}

/** Busca proyectos con IA dentro de `raiz`. Devuelve [{ proyecto, env, relativo, ias, lineas, avisos, conectado }]. */
export function escanear(raiz, base) {
  const absoluta = path.resolve(raiz);
  if (!fs.existsSync(absoluta) || !fs.statSync(absoluta).isDirectory()) throw new Error('Esa carpeta no existe.');
  if (absoluta === CARPETA_DEL_MAPA) throw new Error('Esa es la carpeta del propio mapa. Elige la carpeta de tu proyecto, o la que tiene varios.');
  const encontrados = [];
  const recorrer = (dir, nivel) => {
    if (nivel > PROFUNDIDAD || encontrados.length >= MAX_ENVS) return;
    let entradas;
    try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entradas) {
      if (e.isFile() && ARCHIVOS_ENV.has(e.name)) encontrados.push(path.join(dir, e.name));
      else if (e.isDirectory() && !SALTAR.has(e.name) && !e.isSymbolicLink() && path.resolve(dir, e.name) !== CARPETA_DEL_MAPA) recorrer(path.join(dir, e.name), nivel + 1);
    }
  };
  recorrer(absoluta, 0);

  // Si la carpeta elegida ES un proyecto (tiene package.json, .git…), todo se llama como ella.
  const esProyecto = MARCAS_DE_PROYECTO.some((m) => fs.existsSync(path.join(absoluta, m)));
  const resultado = [];
  const cache = new Map();
  // En un monorepo la IA suele estar en un paquete compartido (packages/core): se lee todo el monorepo.
  const codigoDe = (env) => { const npm = carpetasNpm(raizDeProyecto(env)); const r = npm.at(-1) ?? raizDeProyecto(env); if (!cache.has(r)) cache.set(r, usoEnCodigo(r)); return cache.get(r); };
  for (const env of encontrados) {
    let texto;
    try { texto = fs.readFileSync(env, 'utf8'); } catch { continue; }
    const relativo = path.relative(absoluta, env) || '.env';
    // El proyecto es la primera carpeta dentro de la raíz (NveritAI/apps/bot/.env → NveritAI).
    const primera = relativo.split(path.sep)[0];
    const proyecto = limpiarNombre(esProyecto || relativo === path.basename(env) ? path.basename(absoluta) : primera);
    const plan = planDeEnv(texto, proyecto, base, codigoDe(env));
    if (!plan.ias.length && !plan.sinUso.length) continue;
    const { metodo } = metodoPara(env);
    // Con la sonda no hace falta cambiar variables: se conecta aunque la IA venga de una llamada hecha a mano.
    if (metodo !== 'env') { plan.lineas = [{ variable: metodo === 'node' ? 'node-options' : PTH }]; plan.avisos = plan.avisos.filter((a) => !a.startsWith('Ya tiene')); }
    resultado.push({ proyecto, env, relativo, ...plan, modelosEnv: modelosDeEnv(env), metodo, como: TEXTO_METODO[metodo], conectado: estaConectado(env) });
  }
  return resultado;
}

// ---- Cómo se conecta cada proyecto ----
// 1. Node (tiene package.json): la «sonda» se carga con una línea en .npmrc. No se toca el código ni
//    el .env, ve cualquier forma de llamar a la IA y, si el mapa está cerrado, el proyecto sigue igual.
// 2. Python con entorno virtual (.venv, venv, env): la sonda entra con un archivo .pth. Igual de fácil.
// 3. Lo demás (Go, PHP, Python sin entorno virtual…): las líneas *_BASE_URL en el .env, que leen las
//    librerías oficiales. Aquí sí hace falta el mapa abierto.
const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SONDA_ORIGEN = path.join(AQUI, '..', 'sonda');
/** La sonda se copia a una carpeta fija de tu usuario: si mueves o borras el mapa, tus proyectos siguen arrancando. */
export const carpetaSonda = () => process.env.PDA_SONDA_DIR || path.join(os.homedir(), '.peru-de-agentes');
const PTH = 'peru_de_agentes.pth';

export function instalarSonda() {
  const dir = carpetaSonda();
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ['sonda.mjs', 'sonda.py']) fs.copyFileSync(path.join(SONDA_ORIGEN, f), path.join(dir, f));
  return dir;
}

function leerPaquete(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch { return null; }
}

/** Dónde poner el .npmrc: la carpeta del proyecto y, si es parte de un monorepo, también su raíz. */
function carpetasNpm(raiz) {
  if (!leerPaquete(raiz)) return [];
  const lista = [raiz];
  let dir = path.dirname(raiz);
  for (let i = 0; i < 4 && dir !== path.dirname(dir); i++, dir = path.dirname(dir)) {
    if (leerPaquete(dir)?.workspaces) { lista.push(dir); break; }
  }
  return lista;
}

/** El site-packages del entorno virtual del proyecto, si tiene uno. */
function sitePackages(raiz) {
  for (const v of ['.venv', 'venv', 'env']) {
    const base = path.join(raiz, v);
    if (!fs.existsSync(path.join(base, 'pyvenv.cfg'))) continue;
    const win = path.join(base, 'Lib', 'site-packages');
    if (fs.existsSync(win)) return win;
    try {
      const py = fs.readdirSync(path.join(base, 'lib')).find((d) => /^python\d/.test(d));
      if (py && fs.existsSync(path.join(base, 'lib', py, 'site-packages'))) return path.join(base, 'lib', py, 'site-packages');
    } catch { /* sin lib/ */ }
  }
  return null;
}

/** Qué método toca para el proyecto de este .env. */
export function metodoPara(env) {
  const raiz = raizDeProyecto(env);
  const npm = carpetasNpm(raiz);
  if (npm.length) return { metodo: 'node', raiz, npm };
  const site = sitePackages(raiz);
  if (site) return { metodo: 'python', raiz, site };
  return { metodo: 'env', raiz };
}

/** La carpeta que la sonda reconoce como «este proyecto» (la raíz del monorepo si hay). */
export function raizParaSonda(env) {
  const r = raizDeProyecto(env);
  return carpetasNpm(r).at(-1) ?? r;
}

/** La lista que consulta la sonda en modo «toda la computadora» y en Bun: carpeta → proyecto. */
export function escribirListaSonda(proyectos) {
  const lista = [];
  for (const p of proyectos) {
    if (!p.metodo || p.metodo === 'env') continue;
    for (const env of p.envs ?? []) lista.push({ raiz: raizParaSonda(env), proyecto: p.nombre, puerto: p.puerto ?? 4321 });
  }
  const dir = carpetaSonda();
  if (!lista.length && !fs.existsSync(dir)) return;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'proyectos.json'), JSON.stringify(lista, null, 2));
}

/** Los comandos con que se arranca un proyecto Node (de su package.json), para decírselo claro. */
export function comandosDe(env) {
  const npm = carpetasNpm(raizDeProyecto(env));
  const PREFERIDOS = ['dev', 'start', 'bot', 'web', 'serve', 'server', 'api'];
  const NO = /^(test|lint|build|format|prepare|postinstall|preinstall|install|typecheck|clean)/;
  const vistos = [];
  for (const dir of [...npm].reverse()) {
    const scripts = Object.keys(leerPaquete(dir)?.scripts ?? {}).filter((n) => !NO.test(n));
    const orden = [...PREFERIDOS.filter((n) => scripts.includes(n)), ...scripts.filter((n) => !PREFERIDOS.includes(n))];
    for (const n of orden) if (vistos.length < 2 && !vistos.includes(n)) vistos.push(n);
    if (vistos.length) break; // los de la raíz del monorepo mandan
  }
  return vistos.map((n) => (n === 'start' ? 'npm start' : `npm run ${n}`));
}

export const TEXTO_METODO = {
  node: 'Sin tocar código: el mapa ve cualquier llamada. Si cierras el mapa, tu proyecto sigue funcionando.',
  python: 'Sin tocar código, por su entorno virtual. Si cierras el mapa, tu proyecto sigue funcionando.',
  env: 'Con una línea en el .env: funciona con las librerías oficiales y necesita el mapa abierto.',
};

function lineaNodeOptions(proyecto, puerto) {
  const url = pathToFileURL(path.join(carpetaSonda(), 'sonda.mjs'));
  url.search = new URLSearchParams({ proyecto, puerto: String(puerto) }).toString();
  return `--import=${url.href}`;
}

function escribirNpmrc(dir, proyecto, puerto) {
  const archivo = path.join(dir, '.npmrc');
  const original = fs.existsSync(archivo) ? quitarBloque(fs.readFileSync(archivo, 'utf8')) : '';
  const nl = original.includes('\r\n') ? '\r\n' : '\n';
  let previo = '';
  let cuerpo = original.split(/\r?\n/).map((l) => {
    const m = l.match(/^\s*node-options\s*=\s*(.*)$/);
    if (!m) return l;
    previo = m[1].trim().replace(/^"(.*)"$/, '$1');
    return COMENTADA + l;
  }).join(nl);
  if (cuerpo.length && !cuerpo.endsWith(nl)) cuerpo += nl;
  cuerpo += [INICIO, `node-options=${[previo, lineaNodeOptions(proyecto, puerto)].filter(Boolean).join(' ')}`, FIN].join(nl) + nl;
  escribirSeguro(archivo, cuerpo);
  return archivo;
}

const usaBun = (dir) => fs.existsSync(path.join(dir, 'bun.lock')) || fs.existsSync(path.join(dir, 'bun.lockb'));

/** Bun no lee .npmrc: la sonda entra con «preload» en su bunfig.toml (al principio, antes de cualquier [sección]). */
function escribirBunfig(dir) {
  const archivo = path.join(dir, 'bunfig.toml');
  const original = fs.existsSync(archivo) ? quitarBloque(fs.readFileSync(archivo, 'utf8')) : '';
  if (/^\s*preload\s*=/m.test(original.split(/^\s*\[/m)[0])) return null; // ya tiene su propio preload: no se pisa
  const nl = original.includes('\r\n') ? '\r\n' : '\n';
  const ruta = path.join(carpetaSonda(), 'sonda.mjs').split(path.sep).join('/');
  const bloque = [INICIO, `preload = [${JSON.stringify(ruta)}]`, FIN].join(nl) + nl;
  escribirSeguro(archivo, bloque + original);
  return archivo;
}

function lineaPth(proyecto, puerto) {
  const f = path.join(carpetaSonda(), 'sonda.py');
  const lit = (t) => JSON.stringify(t); // un literal de texto válido también en Python
  return `import os; exec(compile(open(${lit(f)}, encoding='utf-8').read(), ${lit(f)}, 'exec'), {'PUERTO': ${Number(puerto)}, 'PROYECTO': ${lit(proyecto)}, '__name__': 'peru_de_agentes'}) if os.path.exists(${lit(f)}) else None`;
}

/** Conecta el proyecto de este .env con el mejor método posible. */
export function conectarEnv(env, proyecto, base) {
  desconectarEnv(env); // empieza limpio: nunca quedan dos métodos a la vez
  const m = metodoPara(env);
  const puerto = Number(new URL(base).port) || 80;
  if (m.metodo === 'node') {
    instalarSonda();
    const archivos = m.npm.map((d) => escribirNpmrc(d, proyecto, puerto));
    for (const d of m.npm) if (usaBun(d)) { const b = escribirBunfig(d); if (b) archivos.push(b); }
    return { cambiado: true, metodo: 'node', archivos, lineas: ['node-options'] };
  }
  if (m.metodo === 'python') {
    instalarSonda();
    const archivo = path.join(m.site, PTH);
    fs.writeFileSync(archivo, lineaPth(proyecto, puerto) + '\n');
    return { cambiado: true, metodo: 'python', archivos: [archivo], lineas: [PTH] };
  }
  const original = fs.readFileSync(env, 'utf8');
  const limpio = quitarBloque(original);
  const { lineas } = planDeEnv(limpio, proyecto, base, usoEnCodigo(m.raiz));
  if (!lineas.length) return { cambiado: false, metodo: 'env', lineas: [] };
  const nl = limpio.includes('\r\n') ? '\r\n' : '\n';
  const variables = new Set(lineas.map((l) => l.variable));
  let cuerpo = limpio.split(/\r?\n/).map((l) => {
    const x = l.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    return x && variables.has(x[1]) ? COMENTADA + l : l;
  }).join(nl);
  if (cuerpo.length && !cuerpo.endsWith(nl)) cuerpo += nl;
  cuerpo += [INICIO, ...lineas.map((l) => `${l.variable}=${l.valor}`), FIN].join(nl) + nl;
  escribirSeguro(env, cuerpo);
  return { cambiado: true, metodo: 'env', archivos: [env], lineas: lineas.map((l) => l.variable) };
}

/** Deja todo como estaba: el .env, los .npmrc y el .pth. */
export function desconectarEnv(env) {
  let cambiado = false;
  const limpiar = (archivo) => {
    if (!fs.existsSync(archivo)) return;
    const original = fs.readFileSync(archivo, 'utf8');
    const limpio = quitarBloque(original);
    if (limpio === original) return;
    // Un .npmrc que solo tenía lo del mapa se borra entero.
    if (['.npmrc', 'bunfig.toml'].includes(path.basename(archivo)) && !limpio.trim()) fs.unlinkSync(archivo); else escribirSeguro(archivo, limpio);
    cambiado = true;
  };
  if (fs.existsSync(env)) limpiar(env);
  const m = metodoPara(env);
  for (const d of carpetasNpm(m.raiz)) { limpiar(path.join(d, '.npmrc')); limpiar(path.join(d, 'bunfig.toml')); }
  const site = sitePackages(m.raiz);
  if (site && fs.existsSync(path.join(site, PTH))) { fs.unlinkSync(path.join(site, PTH)); cambiado = true; }
  return { cambiado };
}

/** ¿Tiene puesta la conexión del mapa (por cualquiera de los tres métodos)? */
export function estaConectado(env) {
  const tiene = (f) => { try { return fs.readFileSync(f, 'utf8').includes(INICIO); } catch { return false; } };
  if (tiene(env)) return true;
  const m = metodoPara(env);
  if (carpetasNpm(m.raiz).some((d) => tiene(path.join(d, '.npmrc')))) return true;
  const site = sitePackages(m.raiz);
  return !!site && fs.existsSync(path.join(site, PTH));
}

function quitarBloque(texto) {
  const sinBloque = texto.replace(new RegExp(`(\\r?\\n)?${escRe(INICIO)}[\\s\\S]*?${escRe(FIN)}(\\r?\\n)?`), (m, a, b) => (a && b ? a : ''));
  if (sinBloque === texto) return texto;
  return sinBloque.split(/(\r?\n)/).map((l) => (l.startsWith(COMENTADA) ? l.slice(COMENTADA.length) : l)).join('');
}

const limpiarNombre = (n) => n.replace(/[^\p{L}\p{N} _.\-]/gu, '').slice(0, 60) || 'proyecto';
const escRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
