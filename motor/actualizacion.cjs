// Actualización sola. El servidor (que arranca al iniciar sesión) mira una vez por día como mucho cuál es la última versión
// publicada en GitHub. Es un pedido liviano, sin token; si falla no pasa nada y se vuelve a probar al día siguiente.
// - Instalación clonada con git: se actualiza sola con "actualizar" (guarda los cambios hechos a mano), cuando nadie está
//   buscando ni se está indexando, y vuelve a abrir en el mismo puerto. La ventana avisa "Se actualizó a la …".
//   Se apaga con "buscar actualizar auto no".
// - Copia dentro de un repositorio que comparte el equipo (por ejemplo la Mente, en .claude/skills/buscar-material): no se
//   tocan archivos en cada compu, porque se pisarían al sincronizar. La ventana y los comandos avisan que hay una versión
//   nueva, y la Mente la trae una sola vez, en una rama con PR (ver SKILL.md).
// - Instalación desde un zip suelto: solo avisa.
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const U = require('./util.cjs');

const RAIZ = path.join(__dirname, '..');
const ARCHIVO = path.join(U.HOME, 'actualizacion.json');
const URL_ULTIMA = process.env.BUSCAR_URL_ULTIMA || 'https://api.github.com/repos/sebasfloyd/buscar-material/releases/latest';
const URL_ZIP = process.env.BUSCAR_URL_ZIP || 'https://github.com/sebasfloyd/buscar-material/releases/latest/download/buscar-material.zip';
const ms = (v, d) => (Number(v) >= 0 && v !== undefined && v !== '' ? Number(v) : d);
const CADA = ms(process.env.BUSCAR_ACTUALIZAR_CADA_MS, 24 * 3600e3);       // cada cuánto se pregunta a GitHub
const DEMORA = ms(process.env.BUSCAR_ACTUALIZAR_DEMORA_MS, 5 * 60e3);       // primera revisión después de arrancar
const INTERVALO = ms(process.env.BUSCAR_ACTUALIZAR_INTERVALO_MS, 30 * 60e3); // cada cuánto se fija si ya puede actualizar
const QUIETO = ms(process.env.BUSCAR_ACTUALIZAR_QUIETO_MS, 2 * 60e3);        // sin uso hace este rato: nadie está buscando
const NOTAS = 'NOTAS_DEL_EQUIPO.md'; // notas propias del equipo: ni el zip ni la release la traen, así que nunca se pisa

function version() { return JSON.parse(fs.readFileSync(path.join(RAIZ, 'entorno.json'), 'utf8')).version; }
function esMayor(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}
let tipoGuardado = null;
// git: clon propio · repo: copia dentro de otro repositorio (la Mente del equipo) · zip: copia suelta
function tipo() {
  if (tipoGuardado) return tipoGuardado;
  if (fs.existsSync(path.join(RAIZ, '.git'))) return (tipoGuardado = 'git');
  const r = spawnSync('git', ['-C', RAIZ, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', windowsHide: true });
  return (tipoGuardado = r.status === 0 && r.stdout.trim() ? 'repo' : 'zip');
}
function raizDelRepo() { const r = spawnSync('git', ['-C', RAIZ, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', windowsHide: true }); return r.status === 0 ? r.stdout.trim() : null; }
function leer() { return U.leerJson(ARCHIVO, {}) || {}; }
function guardar(a) { try { U.asegurarCarpetas(); U.escribirJson(ARCHIVO, a); } catch {} }
function autoPrendido() { return (U.leerJson(U.ARCHIVO_CONFIG, {}) || {}).actualizarSolo !== false; }
function fijarAuto(si) { const c = U.leerJson(U.ARCHIVO_CONFIG, {}) || {}; c.actualizarSolo = !!si; U.asegurarCarpetas(); U.escribirJson(U.ARCHIVO_CONFIG, c); }
function primeraLinea(texto) {
  const l = String(texto || '').split(/\r?\n/).map(x => x.trim()).find(x => /^[-*]\s+/.test(x)) || '';
  const t = l.replace(/^[-*]\s+/, '').replace(/`/g, '');
  return t.length > 140 ? t.slice(0, 137).replace(/\s+\S*$/, '') + '…' : t;
}

// Pregunta a GitHub (como mucho una vez cada CADA). Devuelve lo que se sabe de la última versión publicada.
async function consultar(forzar) {
  const a = leer();
  if (!forzar && a.revisada && Date.now() - a.revisada < CADA) return a.ultima || null;
  a.revisada = Date.now(); guardar(a);
  try {
    const r = await fetch(URL_ULTIMA, { headers: { 'user-agent': 'buscar-material', accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) return a.ultima || null;
    const j = await r.json();
    const v = String(j.tag_name || '').replace(/^v/, '');
    if (!/^\d+\.\d+\.\d+$/.test(v)) return a.ultima || null;
    const b = leer(); b.ultima = { version: v, linea: primeraLinea(j.body), url: j.html_url || '' }; guardar(b);
    return b.ultima;
  } catch { return a.ultima || null; }
}

function hayNueva() { const a = leer(); return a.ultima && esMayor(a.ultima.version, version()) ? a.ultima : null; }

// Lo que muestra la ventana y los comandos.
function estado() {
  const a = leer(), v = version(), t = tipo();
  const r = { version: v, tipo: t, sola: t === 'git' && autoPrendido() };
  if (a.hecha && !a.hecha.visto && a.hecha.a === v) r.hecha = { de: a.hecha.de, a: a.hecha.a, linea: a.hecha.linea };
  const n = hayNueva();
  if (n) {
    r.nueva = { version: n.version, linea: n.linea };
    r.como = t === 'repo' ? 'Esta skill está dentro del repositorio del equipo: la trae una sola Mente, en una rama con PR (SKILL.md, "Versión nueva").'
      : t === 'zip' ? 'Instalá el zip nuevo encima: "buscar actualizar --desde-zip".'
      : autoPrendido() ? 'Se actualiza sola apenas nadie esté buscando.' : 'La actualización sola está apagada: "buscar actualizar".';
  }
  return r;
}
function marcarVisto() { const a = leer(); if (a.hecha) { a.hecha.visto = true; guardar(a); } }
function anotarHecha(de, a, linea) { const x = leer(); x.hecha = { de, a, linea: linea || '', fecha: new Date().toISOString(), visto: false }; delete x.intento; guardar(x); }

// La llama el servidor cada INTERVALO. ocupado(ms) dice si alguien la usó en ese rato o se está indexando.
let lanzada = false;
const VERSION_AL_ARRANCAR = (() => { try { return version(); } catch { return ''; } })();
function lanzar(argumentos, puerto) {
  lanzada = true;
  const registro = fs.openSync(path.join(U.HOME, 'actualizacion.log'), 'a');
  const hijo = spawn(process.execPath, [path.join(RAIZ, 'buscar.cjs'), ...argumentos], {
    detached: true, stdio: ['ignore', registro, registro], windowsHide: true, cwd: RAIZ,
    env: { ...process.env, BUSCAR_PUERTO: String(puerto), BUSCAR_SIN_NAVEGADOR: '1' },
  });
  hijo.on('exit', () => { lanzada = false; });
  hijo.unref();
}
async function revisar({ ocupado, puerto }) {
  if (process.env.BUSCAR_SIN_ACTUALIZAR_SOLO || lanzada) return;
  // Los archivos de la skill ya son de otra versión (llegó con git pull o la trajo otra Mente): se reabre con el código nuevo.
  const enDisco = (() => { try { return version(); } catch { return VERSION_AL_ARRANCAR; } })();
  if (enDisco !== VERSION_AL_ARRANCAR) {
    if (!ocupado(QUIETO)) { console.log(new Date().toISOString(), `La skill pasó a la ${enDisco}: se reabre con la versión nueva.`); lanzar(['reabrir', '--de', VERSION_AL_ARRANCAR], puerto); }
    return;
  }
  await consultar(false);
  const n = hayNueva();
  if (!n || tipo() !== 'git' || !autoPrendido()) return;
  const a = leer();
  if (a.intento && a.intento.version === n.version && Date.now() - a.intento.fecha < CADA) return; // ya se probó y no salió: mañana
  if (ocupado(QUIETO)) return;
  a.intento = { version: n.version, fecha: Date.now() }; guardar(a);
  console.log(new Date().toISOString(), `Hay una versión nueva (${n.version}): actualizando sola.`);
  lanzar(['actualizar', '--sola'], puerto);
}
function programar(opciones) {
  if (process.env.BUSCAR_SIN_ACTUALIZAR_SOLO) return;
  const vuelta = () => revisar(opciones).catch(() => {});
  setTimeout(() => { vuelta(); setInterval(vuelta, INTERVALO).unref(); }, DEMORA).unref();
}

// Baja el zip de la última versión y lo pone encima de la skill. No toca NOTAS_DEL_EQUIPO.md ni nada fuera de la carpeta.
async function instalarZip() {
  const tmp = path.join(U.HOME, 'tmp', 'version-nueva');
  fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(path.join(tmp, 'x'), { recursive: true });
  const zip = path.join(tmp, 'buscar-material.zip');
  const r = await fetch(URL_ZIP, { headers: { 'user-agent': 'buscar-material' }, redirect: 'follow', signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error(`No pude bajar la versión nueva (${r.status}). No se cambió nada.`);
  fs.writeFileSync(zip, Buffer.from(await r.arrayBuffer()));
  const t = spawnSync('tar', ['-xf', zip, '-C', path.join(tmp, 'x')], { encoding: 'utf8', windowsHide: true });
  if (t.status !== 0) throw new Error('No pude abrir el zip de la versión nueva: ' + (t.stderr || '').trim() + '. No se cambió nada.');
  let origen = path.join(tmp, 'x');
  if (!fs.existsSync(path.join(origen, 'entorno.json'))) { const d = fs.readdirSync(origen).find(n => fs.existsSync(path.join(origen, n, 'entorno.json'))); if (d) origen = path.join(origen, d); }
  if (!fs.existsSync(path.join(origen, 'entorno.json'))) throw new Error('El zip no parece ser del buscador. No se cambió nada.');
  const nueva = JSON.parse(fs.readFileSync(path.join(origen, 'entorno.json'), 'utf8')).version;
  const copiados = [];
  const copiar = (de, a, rel) => {
    for (const n of fs.readdirSync(de)) {
      if (n === NOTAS || n === '.git') continue;
      const d = path.join(de, n), h = path.join(a, n), r2 = rel ? rel + '/' + n : n;
      if (fs.statSync(d).isDirectory()) { fs.mkdirSync(h, { recursive: true }); copiar(d, h, r2); }
      else { fs.copyFileSync(d, h); copiados.push(r2); }
    }
  };
  copiar(origen, RAIZ, '');
  fs.rmSync(tmp, { recursive: true, force: true });
  return { version: nueva, archivos: copiados.length };
}

module.exports = { NOTAS, URL_ZIP, version, esMayor, tipo, raizDelRepo, estado, consultar, hayNueva, marcarVisto, anotarHecha, autoPrendido, fijarAuto, programar, revisar, instalarZip, primeraLinea };
