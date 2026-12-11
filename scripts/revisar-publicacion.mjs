#!/usr/bin/env node
// Revisión antes de publicar: busca llaves, tokens, webhooks y archivos privados
// en lo que vas a subir a GitHub. Sin dependencias. No manda nada a internet.
//
//   npm run revisar               revisa lo que se subiría (o la carpeta, si no hay git)
//   npm run revisar -- --historial  además revisa todos los commits anteriores
//
// Sale con código 1 si encuentra algo grave, para que no subas por error.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** Patrones de secretos reales. Exigen largo suficiente para no saltar con ejemplos como "gsk_x". */
export const PATRONES = [
  { nombre: 'Llave de Anthropic', re: /sk-ant-[A-Za-z0-9_-]{24,}/g },
  { nombre: 'Llave de OpenAI', re: /\bsk-(?!ant-|or-)(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}/g },
  { nombre: 'Llave de Groq', re: /gsk_[A-Za-z0-9]{24,}/g },
  { nombre: 'Llave de Google (Gemini)', re: /AIza[0-9A-Za-z_-]{35}/g },
  { nombre: 'Llave de xAI (Grok)', re: /xai-[A-Za-z0-9]{32,}/g },
  { nombre: 'Llave de OpenRouter', re: /sk-or-v1-[a-f0-9]{32,}/g },
  { nombre: 'Token de bot de Telegram', re: /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/g },
  { nombre: 'Webhook de Discord', re: /discord(?:app)?\.com\/api\/webhooks\/\d{6,}\/[A-Za-z0-9_-]{20,}/g },
  { nombre: 'Webhook de Slack', re: /hooks\.slack\.com\/services\/T[A-Z0-9]{6,}\/B[A-Z0-9]{6,}\/[A-Za-z0-9]{16,}/g },
  { nombre: 'Token de GitHub', re: /\b(?:ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{30,}/g },
  { nombre: 'Llave de AWS', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { nombre: 'Llave privada', re: /-----BEGIN (?:RSA |EC |OPENSSH |)PRIVATE KEY-----/g },
];

/** Archivos que nunca deben subirse, aunque no tengan una llave visible. */
const PROHIBIDOS = [
  { re: /(^|\/)\.env(\..+)?$/, salvo: /(^|\/)\.env\.example$/, motivo: 'archivo .env (tus llaves)' },
  { re: /^datos\//, motivo: 'carpeta datos/ (tus llamadas, costes y configuración)' },
  { re: /\.(pem|key|p12|pfx)$/i, motivo: 'archivo de llave o certificado' },
  { re: /(^|\/)id_(rsa|ed25519|ecdsa)$/, motivo: 'llave SSH' },
];

const SALTAR = new Set(['.git', 'node_modules', 'datos']);
const BINARIO = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|zip|gz|pdf|mp4|glb)$/i;
const MAX_BYTES = 2_000_000;

/** Busca secretos en un texto. Devuelve [{ nombre, linea, muestra }]. */
export function buscarSecretos(texto) {
  const hallados = [];
  for (const { nombre, re } of PATRONES) {
    re.lastIndex = 0;
    for (const m of texto.matchAll(re)) {
      const linea = texto.slice(0, m.index).split('\n').length;
      hallados.push({ nombre, linea, muestra: tapar(m[0]) });
    }
  }
  return hallados;
}

/** Muestra solo el principio: nunca se imprime una llave entera en la consola. */
export function tapar(s) { return s.length <= 10 ? '***' : s.slice(0, 8) + '…(' + s.length + ' caracteres)'; }

function git(carpeta, args) {
  try { return execFileSync('git', args, { cwd: carpeta, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024 }); }
  catch { return null; }
}

function recorrer(carpeta, base = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(carpeta, base), { withFileTypes: true })) {
    if (SALTAR.has(e.name) && !base) continue;
    if (e.name === 'node_modules' || e.name === '.git') continue;
    const rel = base ? base + '/' + e.name : e.name;
    if (e.isDirectory()) out.push(...recorrer(carpeta, rel));
    else if (e.isFile()) out.push(rel);
  }
  return out;
}

/**
 * Revisa una carpeta. Con git, lo que se subiría (archivos seguidos + nuevos no ignorados).
 * Devuelve { graves: [], avisos: [], archivos: n, conGit }.
 */
export function revisar(carpeta, { historial = false } = {}) {
  const graves = [], avisos = [];
  const lista = git(carpeta, ['ls-files', '--cached', '--others', '--exclude-standard']);
  const conGit = lista !== null && fs.existsSync(path.join(carpeta, '.git'));
  const archivos = conGit ? lista.split('\n').filter(Boolean) : recorrer(carpeta);

  for (const rel of archivos) {
    for (const p of PROHIBIDOS) {
      if (p.re.test(rel) && !(p.salvo && p.salvo.test(rel))) graves.push(`${rel}: ${p.motivo}. Sácalo con: git rm --cached "${rel}"`);
    }
    if (BINARIO.test(rel)) continue;
    const abs = path.join(carpeta, rel);
    let st; try { st = fs.statSync(abs); } catch { continue; }
    if (!st.isFile() || st.size > MAX_BYTES) continue;
    const texto = fs.readFileSync(abs, 'utf8');
    for (const h of buscarSecretos(texto)) graves.push(`${rel}:${h.linea}: ${h.nombre} (${h.muestra})`);
    if (/^(README(\.en)?\.md|docs\/publicar\.md|package\.json)$/.test(rel) && /TU-USUARIO|TU-PERFIL/.test(texto)) {
      avisos.push(`${rel}: todavía dice TU-USUARIO o TU-PERFIL. Cámbialo por tu usuario de GitHub / LinkedIn.`);
    }
  }

  if (conGit) {
    const email = (git(carpeta, ['config', 'user.email']) ?? '').trim();
    if (email && !/noreply/i.test(email)) {
      avisos.push(`Tus commits se firman con "${email}". Ese correo queda público. Usa el noreply de GitHub: git config user.email "ID+usuario@users.noreply.github.com"`);
    }
    const modos = git(carpeta, ['ls-files', '-s', '--', 'Iniciar.sh', 'Iniciar.command', 'ejemplos/curl.sh', 'vps/instalar.sh']) ?? '';
    for (const l of modos.split('\n').filter(Boolean)) {
      const [modo, , , archivo] = l.split(/\s+/);
      if (modo !== '100755') avisos.push(`${archivo} no es ejecutable en git (Mac/Linux no lo podrán abrir con doble clic). Arréglalo: git update-index --chmod=+x ${archivo}`);
    }
    if (historial) {
      const log = git(carpeta, ['log', '-p', '--all', '--no-color']) ?? '';
      const vistos = new Set();
      for (const h of buscarSecretos(log)) {
        const k = h.nombre + h.muestra; if (vistos.has(k)) continue; vistos.add(k);
        graves.push(`Historial de git: ${h.nombre} (${h.muestra}). Aunque ya lo borraste, sigue en un commit viejo: revoca esa llave YA y crea otra.`);
      }
      const viejos = git(carpeta, ['log', '--all', '--name-only', '--pretty=format:']) ?? '';
      for (const rel of new Set(viejos.split('\n').filter(Boolean))) {
        if ((/(^|\/)\.env(\..+)?$/.test(rel) && !/\.env\.example$/.test(rel)) || /^datos\//.test(rel)) graves.push(`Historial de git: alguna vez se subió ${rel}. Revoca las llaves que tenía.`);
      }
    }
  } else {
    avisos.push('No encontré git en esta carpeta: revisé todos los archivos (menos datos/ y node_modules/).');
  }
  if (archivos.some((a) => /^docs\/capturas\//.test(a))) {
    avisos.push('Las capturas de docs/capturas no se pueden leer por texto: míralas una por una y confirma que no se ve ninguna llave, token ni chat id.');
  }
  return { graves, avisos, archivos: archivos.length, conGit };
}

// --- Uso desde la consola ---
const esPrincipal = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (esPrincipal) {
  const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const historial = process.argv.includes('--historial');
  const r = revisar(raiz, { historial });
  console.log(`\nRevisión antes de publicar (${r.archivos} archivos${r.conGit ? ', según git' : ''}${historial ? ', con historial' : ''})\n`);
  if (r.graves.length) {
    console.log('✗ PROBLEMAS (no publiques hasta arreglarlos):');
    for (const g of r.graves) console.log('  - ' + g);
  } else {
    console.log('✓ No encontré llaves, tokens, webhooks, .env ni datos/.');
  }
  if (r.avisos.length) {
    console.log('\n! Revisa también:');
    for (const a of r.avisos) console.log('  - ' + a);
  }
  if (!historial && r.conGit) console.log('\nConsejo: corre también  npm run revisar -- --historial  para mirar los commits viejos.');
  console.log('');
  process.exit(r.graves.length ? 1 : 0);
}
