// Prueba de "actualizar" con cambios hechos a mano en la copia de la skill: no se pierden ni rompen la actualización.
// Arma un repositorio "de arriba" local con esta versión, tres copias con cambios distintos, sube una versión nueva y actualiza.
// Usa las herramientas de una instalación ya preparada (por defecto ~/.mente-ai/buscar-material), sin tocarla.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
const BASE = process.env.BUSCAR_PRUEBA_BASE || path.join(os.homedir(), '.mente-ai', 'buscar-material');
const T = path.join(os.tmpdir(), 'buscar actualizar prueba');
const fallas = [];
function comprobar(c, nombre, detalle = '') { if (c) console.log('  ok  ' + nombre); else { console.log('  FALLA  ' + nombre + ' ' + JSON.stringify(detalle)); fallas.push(nombre); } }
const git = (dir, ...a) => { const r = spawnSync('git', ['-C', dir, '-c', 'user.name=Prueba', '-c', 'user.email=prueba@localhost', '-c', 'core.autocrlf=false', ...a], { encoding: 'utf8' }); if (r.status !== 0 && !a.includes('--count')) throw new Error(`git ${a.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
const editar = (f, de, a) => fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(de, a));

fs.rmSync(T, { recursive: true, force: true }); fs.mkdirSync(T, { recursive: true });
const HOME = path.join(T, 'datos'); fs.mkdirSync(HOME);
for (const d of ['node_modules', 'modelos']) fs.symlinkSync(path.join(BASE, d), path.join(HOME, d), WIN ? 'junction' : 'dir');
for (const f of ['preparado.json', 'package.json']) fs.copyFileSync(path.join(BASE, f), path.join(HOME, f));

// arriba: esta versión tal como está en disco (sin depender del estado de git de quien corre la prueba)
const ARRIBA = path.join(T, 'arriba.git'), DEV = path.join(T, 'dev');
fs.cpSync(RAIZ, DEV, { recursive: true, filter: s => !/[\\/](\.git|node_modules|salida)([\\/]|$)/.test(s) });
spawnSync('git', ['init', '-q', '-b', 'main', DEV]); git(DEV, 'add', '-A'); git(DEV, 'commit', '-qm', 'versión actual');
spawnSync('git', ['clone', '-q', '--bare', DEV, ARRIBA]); git(DEV, 'remote', 'add', 'origin', ARRIBA); git(DEV, 'fetch', '-q');
const copias = [1, 2, 3].map(n => { const d = path.join(T, 'copia' + n); spawnSync('git', ['clone', '-q', ARRIBA, d]); return d; });

// versión nueva arriba: cambia CHANGELOG.md, SKILL.md y la versión
editar(path.join(DEV, 'CHANGELOG.md'), '# Cambios', '# Cambios (versión nueva)');
editar(path.join(DEV, 'SKILL.md'), /^argument-hint: .*$/m, 'argument-hint: "[de arriba]"');
const ent = JSON.parse(fs.readFileSync(path.join(DEV, 'entorno.json'), 'utf8')); const vieja = ent.version; ent.version = '99.0.0';
fs.writeFileSync(path.join(DEV, 'entorno.json'), JSON.stringify(ent, null, 2) + '\n');
git(DEV, 'commit', '-qam', 'versión nueva'); git(DEV, 'push', '-q', 'origin', 'HEAD:main');

// 1: cambio sin guardar que no choca y un archivo nuevo
fs.appendFileSync(path.join(copias[0], 'web', 'index.html'), '<!-- cambio de Maggie -->\n'); fs.writeFileSync(path.join(copias[0], 'MIS_NOTAS.txt'), 'notas');
// 2: commit propio que choca
editar(path.join(copias[1], 'SKILL.md'), /^argument-hint: .*$/m, 'argument-hint: "[de Maggie]"'); git(copias[1], 'commit', '-qam', 'cambio de Maggie');
// 3: commit propio que no choca + cambio sin guardar que choca
fs.appendFileSync(path.join(copias[2], 'motor', 'util.cjs'), '// extra de Maggie\n'); git(copias[2], 'commit', '-qam', 'util de Maggie');
editar(path.join(copias[2], 'CHANGELOG.md'), '# Cambios', '# Cambios (Maggie)');

const ENV = { ...process.env, BUSCAR_MATERIAL_HOME: HOME, BUSCAR_PUERTO: String(4900 + Math.floor(Math.random() * 90)), BUSCAR_SIN_NAVEGADOR: '1', BUSCAR_ESCRITORIO: path.join(T, 'escritorio'), BUSCAR_DIR_INICIO: path.join(T, 'inicio') };
fs.mkdirSync(ENV.BUSCAR_ESCRITORIO);
function actualizar(dir) {
  const r = WIN ? spawnSync(`"${path.join(dir, 'buscar.cmd')}" actualizar`, { shell: true, encoding: 'utf8', env: ENV }) : spawnSync('sh', [path.join(dir, 'buscar.sh'), 'actualizar'], { encoding: 'utf8', env: ENV });
  try { return JSON.parse(r.stdout.trim().split(/\r?\n/).pop()); } catch { return { error: r.stdout + r.stderr }; }
}
const lee = (d, f) => fs.readFileSync(path.join(d, f), 'utf8');
try {
  let r = actualizar(copias[0]);
  comprobar(r.de === vieja && r.a === '99.0.0', 'copia 1 actualiza', r);
  comprobar(r.cambiosLocales && r.cambiosLocales.sinGuardarReaplicados && lee(copias[0], 'web/index.html').includes('cambio de Maggie') && fs.existsSync(path.join(copias[0], 'MIS_NOTAS.txt')), 'copia 1: los cambios sin guardar siguen ahí', r.cambiosLocales);

  r = actualizar(copias[1]);
  const c = r.cambiosLocales || {};
  comprobar(r.a === '99.0.0' && lee(copias[1], 'SKILL.md').includes('[de arriba]'), 'copia 2: queda andando la versión nueva', r);
  comprobar(c.respaldo && c.commitsReaplicados === false && git(copias[1], 'log', '--format=%s', c.respaldo, '-1') === 'cambio de Maggie' && /rama/.test(c.nota), 'copia 2: el commit que chocaba queda en la rama de respaldo y lo avisa', c);

  r = actualizar(copias[2]);
  const d = r.cambiosLocales || {};
  comprobar(r.a === '99.0.0' && lee(copias[2], 'motor/util.cjs').includes('extra de Maggie'), 'copia 3: el commit que no chocaba quedó encima de la versión nueva', d);
  comprobar(d.sinGuardarReaplicados === false && git(copias[2], 'stash', 'list').includes(d.stash) && git(copias[2], 'status', '--porcelain') === '' && /stash/.test(d.nota), 'copia 3: el cambio sin guardar que chocaba queda en el stash y lo avisa', { d, stash: git(copias[2], 'stash', 'list'), status: git(copias[2], 'status', '--porcelain') });

  r = actualizar(copias[0]);
  comprobar(r.actualizado === false && !r.cambiosLocales && lee(copias[0], 'web/index.html').includes('cambio de Maggie'), 'al día: no toca nada', r);
} catch (e) { comprobar(false, 'la prueba terminó por un error', String(e.stack || e)); }
console.log(fallas.length ? `actualizar: ${fallas.length} fallas` : 'actualizar: todo bien');
process.exit(fallas.length ? 1 : 0);
