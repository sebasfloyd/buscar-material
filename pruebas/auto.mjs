// Prueba de la actualización sola (4.1.0). Arma un repositorio "de arriba" local, una "última versión publicada" de mentira
// (como la API de releases de GitHub, más el zip) y cuatro instalaciones con el buscador abierto:
//   A. clon de git con un cambio hecho a mano y NOTAS_DEL_EQUIPO.md: se actualiza sola, conserva todo, reabre en el mismo puerto y avisa
//   B. clon de git con la actualización sola apagada: no cambia nada, solo avisa
//   C. copia dentro del repositorio de un equipo: no cambia archivos sola; "actualizar --desde-zip" la trae sin tocar las notas
//   D. copia dentro de un repositorio que recibe la versión nueva de afuera (git pull): el buscador se reabre solo con el código nuevo
// Usa las herramientas de una instalación ya preparada (por defecto ~/.mente-ai/buscar-material), sin tocarla.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
const BASE = process.env.BUSCAR_PRUEBA_BASE || path.join(os.homedir(), '.mente-ai', 'buscar-material');
const T = path.join(os.tmpdir(), 'buscar auto prueba');
const NUEVA = '99.0.0', LINEA = 'Línea de la versión de prueba';
const fallas = [];
function comprobar(c, nombre, detalle = '') { if (c) console.log('  ok  ' + nombre); else { console.log('  FALLA  ' + nombre + ' ' + JSON.stringify(detalle)); fallas.push(nombre); } }
const git = (dir, ...a) => { const r = spawnSync('git', ['-C', dir, '-c', 'user.name=Prueba', '-c', 'user.email=prueba@localhost', '-c', 'core.autocrlf=false', ...a], { encoding: 'utf8' }); if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
const dormir = ms => new Promise(r => setTimeout(r, ms));
const version = dir => JSON.parse(fs.readFileSync(path.join(dir, 'entorno.json'), 'utf8')).version;
const sinCopiar = s => !/[\\/](\.git|node_modules|salida)([\\/]|$)/.test(s);

fs.rmSync(T, { recursive: true, force: true }); fs.mkdirSync(T, { recursive: true });
function datos(n) {
  const h = path.join(T, 'datos ' + n); fs.mkdirSync(h);
  for (const d of ['node_modules', 'modelos']) fs.symlinkSync(path.join(BASE, d), path.join(h, d), WIN ? 'junction' : 'dir');
  for (const f of ['preparado.json', 'package.json']) fs.copyFileSync(path.join(BASE, f), path.join(h, f));
  return h;
}

// arriba: esta versión tal como está en disco
const ARRIBA = path.join(T, 'arriba.git'), DEV = path.join(T, 'dev');
fs.cpSync(RAIZ, DEV, { recursive: true, filter: sinCopiar });
spawnSync('git', ['init', '-q', '-b', 'main', DEV]); git(DEV, 'add', '-A'); git(DEV, 'commit', '-qm', 'versión actual');
spawnSync('git', ['clone', '-q', '--bare', DEV, ARRIBA]); git(DEV, 'remote', 'add', 'origin', ARRIBA); git(DEV, 'fetch', '-q');
const VIEJA = version(DEV);
const A = path.join(T, 'A'), B = path.join(T, 'B');
for (const d of [A, B]) spawnSync('git', ['clone', '-q', ARRIBA, d]);
// C y D: la skill copiada dentro del repositorio de un equipo, con sus notas
const repoCon = n => {
  const r = path.join(T, 'mente ' + n), s = path.join(r, '.claude', 'skills', 'buscar-material');
  fs.mkdirSync(s, { recursive: true }); fs.cpSync(DEV, s, { recursive: true, filter: sinCopiar });
  fs.writeFileSync(path.join(s, 'NOTAS_DEL_EQUIPO.md'), 'Le decimos "el buscador de Fabric".\n');
  fs.writeFileSync(path.join(r, 'LEEME.md'), 'Mente del equipo\n');
  spawnSync('git', ['init', '-q', '-b', 'main', r]); git(r, 'add', '-A'); git(r, 'commit', '-qm', 'Mente');
  return { r, s };
};
const C = repoCon('C'), D = repoCon('D');

// cambios hechos a mano en A
fs.appendFileSync(path.join(A, 'web', 'index.html'), '<!-- cambio de Maggie -->\n');
fs.writeFileSync(path.join(A, 'NOTAS_DEL_EQUIPO.md'), 'notas del equipo\n');

// versión nueva arriba, con su zip
const ent = JSON.parse(fs.readFileSync(path.join(DEV, 'entorno.json'), 'utf8')); ent.version = NUEVA;
fs.writeFileSync(path.join(DEV, 'entorno.json'), JSON.stringify(ent, null, 2) + '\n');
fs.writeFileSync(path.join(DEV, 'CHANGELOG.md'), fs.readFileSync(path.join(DEV, 'CHANGELOG.md'), 'utf8').replace(/# Cambios\r?\n/, `# Cambios\n\n## ${NUEVA} · prueba\n- ${LINEA}\n`));
git(DEV, 'commit', '-qam', 'versión nueva'); git(DEV, 'push', '-q', 'origin', 'HEAD:main');
const ZIP = path.join(T, 'nueva.zip'); git(DEV, 'archive', '--format=zip', '-o', ZIP, 'HEAD');

// la "API de GitHub" de mentira
let pedidos = 0;
const api = http.createServer((req, res) => {
  if (req.url === '/ultima') { pedidos++; res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ tag_name: 'v' + NUEVA, body: `- ${LINEA}\n- otra cosa`, html_url: 'http://127.0.0.1/release' })); }
  if (req.url === '/zip') { res.writeHead(200, { 'content-type': 'application/zip' }); return res.end(fs.readFileSync(ZIP)); }
  res.writeHead(404); res.end();
});
await new Promise(r => api.listen(0, '127.0.0.1', r));
const URL_API = `http://127.0.0.1:${api.address().port}`;

const puertoBase = 5100 + Math.floor(Math.random() * 300);
const entorno = (n, i) => {
  const e = { ...process.env, BUSCAR_MATERIAL_HOME: datos(n), BUSCAR_PUERTO: String(puertoBase + i * 7), BUSCAR_SIN_NAVEGADOR: '1', BUSCAR_AL_INICIO: '1',
    BUSCAR_ESCRITORIO: path.join(T, 'escritorio ' + n), BUSCAR_DIR_INICIO: path.join(T, 'inicio ' + n), BUSCAR_SIN_REVISAR: '1',
    BUSCAR_URL_ULTIMA: URL_API + '/ultima', BUSCAR_URL_ZIP: URL_API + '/zip',
    BUSCAR_ACTUALIZAR_DEMORA_MS: '300', BUSCAR_ACTUALIZAR_INTERVALO_MS: '700', BUSCAR_ACTUALIZAR_QUIETO_MS: '0', BUSCAR_ACTUALIZAR_CADA_MS: '0' };
  delete e.BUSCAR_SIN_ACTUALIZAR_SOLO;
  fs.mkdirSync(e.BUSCAR_ESCRITORIO, { recursive: true });
  return e;
};
const E = { A: entorno('A', 0), B: entorno('B', 1), C: entorno('C', 2), D: entorno('D', 3) };

function correr(dir, env, ...a) {
  return new Promise(resolve => {
    const h = spawn(process.execPath, [path.join(dir, 'buscar.cjs'), ...a], { env, windowsHide: true });
    let out = '', err = ''; h.stdout.on('data', d => out += d); h.stderr.on('data', d => err += d);
    h.on('close', () => { try { resolve(JSON.parse(out.trim().split(/\r?\n/).pop())); } catch { resolve({ error: out + err }); } });
  });
}
function abrirServidor(dir, env) {
  const h = spawn(process.execPath, [path.join(dir, 'motor', 'servidor.cjs')], { env, detached: true, stdio: 'ignore', windowsHide: true });
  h.unref();
}
async function estado(env) {
  try { const r = await fetch(`http://127.0.0.1:${env.BUSCAR_PUERTO}/api/estado`, { signal: AbortSignal.timeout(5000) }); return r.ok ? await r.json() : null; } catch { return null; }
}
const pid = env => { try { return JSON.parse(fs.readFileSync(path.join(env.BUSCAR_MATERIAL_HOME, 'servidor.json'), 'utf8')).pid; } catch { return 0; } };
async function esperar(cond, seg = 90) { for (let i = 0; i < seg * 2; i++) { const v = await cond(); if (v) return v; await dormir(500); } return null; }

try {
  let r = await correr(B, E.B, 'actualizar', 'auto', 'no');
  comprobar(r.actualizarSola === false, 'B: se apaga con "actualizar auto no"', r);

  for (const [dir, env] of [[A, E.A], [B, E.B], [C.s, E.C], [D.s, E.D]]) abrirServidor(dir, env);
  const pids = {}; for (const k of ['A', 'B', 'C', 'D']) { await esperar(() => estado(E[k]), 30); pids[k] = pid(E[k]); }

  // A: se actualiza sola, conserva el cambio y las notas, y reabre en el mismo puerto avisando
  const eA = await esperar(async () => { const e = await estado(E.A); return e && e.actualizacion && e.actualizacion.hecha && pid(E.A) !== pids.A ? e : null; });
  comprobar(eA && eA.actualizacion.hecha.a === NUEVA && eA.actualizacion.hecha.linea === LINEA && version(A) === NUEVA, 'A: se actualizó sola y la ventana tiene el aviso', eA && eA.actualizacion);
  comprobar(pid(E.A) && pid(E.A) !== pids.A, 'A: reabrió en el mismo puerto con la versión nueva', { antes: pids.A, ahora: pid(E.A) });
  comprobar(fs.readFileSync(path.join(A, 'web', 'index.html'), 'utf8').includes('cambio de Maggie') && fs.existsSync(path.join(A, 'NOTAS_DEL_EQUIPO.md')), 'A: el cambio hecho a mano y las notas del equipo siguen ahí');
  await fetch(`http://127.0.0.1:${E.A.BUSCAR_PUERTO}/api/actualizacion`, { method: 'POST', headers: { 'x-buscador': '1', 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
  const eA2 = await estado(E.A);
  comprobar(eA2 && !eA2.actualizacion.hecha && !eA2.actualizacion.nueva, 'A: el aviso se muestra una sola vez y queda al día', eA2 && eA2.actualizacion);

  // B: apagada, no toca nada pero avisa
  const eB = await esperar(async () => { const e = await estado(E.B); return e && e.actualizacion && e.actualizacion.nueva ? e : null; }, 20);
  await dormir(3000);
  comprobar(eB && eB.actualizacion.nueva.version === NUEVA && eB.actualizacion.sola === false && version(B) === VIEJA && pid(E.B) === pids.B, 'B: con la actualización sola apagada no cambia nada y avisa que hay una nueva', eB && eB.actualizacion);

  // C: copia dentro del repositorio del equipo: no cambia archivos sola; avisa; "actualizar --desde-zip" la trae
  const eC = await esperar(async () => { const e = await estado(E.C); return e && e.actualizacion && e.actualizacion.nueva ? e : null; }, 20);
  await dormir(3000);
  comprobar(eC && eC.actualizacion.tipo === 'repo' && version(C.s) === VIEJA && git(C.r, 'status', '--porcelain') === '', 'C: dentro del repo del equipo no toca archivos y avisa', eC && eC.actualizacion);
  r = await correr(C.s, E.C, 'version');
  comprobar(r.instaladaCon === 'repo' && r.versionNueva && r.versionNueva.version === NUEVA && /PR/.test(r.como) && /NOTAS_DEL_EQUIPO/.test(r.notasDelEquipo || ''), 'C: "version" le dice a la Mente que hay una nueva y cómo traerla', r);
  r = await correr(C.s, E.C, 'actualizar');
  comprobar(r.actualizado === false && r.versionNueva === NUEVA && /rama/.test(r.motivo), 'C: "actualizar" sin --desde-zip no toca nada y explica el camino', r);
  r = await correr(C.s, E.C, 'actualizar', '--desde-zip');
  const cambiados = git(C.r, 'status', '--porcelain').split(/\r?\n/).filter(Boolean);
  comprobar(r.a === NUEVA && version(C.s) === NUEVA && /PR/.test(r.nota), 'C: "actualizar --desde-zip" trae la versión nueva', r);
  comprobar(cambiados.length > 0 && cambiados.every(l => l.includes('.claude/skills/buscar-material/')) && !cambiados.some(l => l.includes('NOTAS_DEL_EQUIPO')) && fs.readFileSync(path.join(C.s, 'NOTAS_DEL_EQUIPO.md'), 'utf8').includes('Fabric'), 'C: solo cambia la carpeta de la skill y las notas del equipo no se tocan', cambiados);
  const eC2 = await esperar(async () => { const e = await estado(E.C); return e && e.actualizacion && e.actualizacion.hecha && pid(E.C) !== pids.C ? e : null; }, 30);
  comprobar(eC2 && eC2.actualizacion.hecha && pid(E.C) !== pids.C, 'C: el buscador reabrió con la versión nueva y avisa', eC2 && eC2.actualizacion);

  // D: la versión nueva llega de afuera (git pull del PR de otra Mente): el buscador abierto se reabre solo
  spawnSync('tar', ['-xf', ZIP, '-C', D.s]);
  const eD = await esperar(async () => { const e = await estado(E.D); return e && e.actualizacion && e.actualizacion.hecha && pid(E.D) !== pids.D ? e : null; }, 60);
  comprobar(eD && eD.actualizacion.hecha && eD.actualizacion.hecha.linea === LINEA && pid(E.D) !== pids.D, 'D: llegó la versión nueva por git y el buscador se reabrió solo, con aviso', eD && eD.actualizacion);

  comprobar(pedidos > 0, 'se consultó la última versión publicada', pedidos);
} catch (e) { comprobar(false, 'la prueba terminó por un error', String(e.stack || e)); }
finally {
  for (const [dir, env] of [[A, E.A], [B, E.B], [C.s, E.C], [D.s, E.D]]) await correr(dir, env, 'cerrar');
  api.close();
}
console.log(fallas.length ? `auto: ${fallas.length} fallas` : 'auto: todo bien');
process.exit(fallas.length ? 1 : 0);
