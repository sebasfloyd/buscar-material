#!/usr/bin/env node
// Buscador local de fotos y videos. Uso: node buscar.cjs <comando>
//   preparar | abrir | biblioteca agregar|listar|quitar | indexar | estado | buscar "<texto>" | duplicados | cerrar
//   etiquetar | marcar-usada | etiquetas listar|compartir|estado|autor|lista | cliente asignar|renombrar | actualizar | version
//   actualizar [--desde-zip] | actualizar auto si|no | inicio [estado|poner|quitar] | desinstalar | drive conectar|estado|desconectar | biblioteca agregar drive --carpeta "<enlace>"
// No necesita dependencias propias: las instala "preparar" en ~/.mente-ai/buscar-material.
const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const U = require('./motor/util.cjs');

const ENTORNO = path.join(__dirname, 'entorno.json');
const MARCA = path.join(U.HOME, 'preparado.json');
const args = process.argv.slice(2);
const comando = args.shift() || 'ayuda';

function opcion(nombre, defecto) {
  const i = args.indexOf('--' + nombre);
  if (i < 0) return defecto;
  const v = args[i + 1];
  args.splice(i, v === undefined || v.startsWith('--') ? 1 : 2);
  return v === undefined || v.startsWith('--') ? true : v;
}
function salir(mensaje, codigo = 1) { console.error(mensaje); process.exit(codigo); }
function mega(b) { return (b / 1048576).toFixed(b > 104857600 ? 0 : 1).replace('.', ',') + ' MB'; }
const dormir = ms => new Promise(r => setTimeout(r, ms));

function pesoDe(dir) {
  let t = 0;
  try { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); t += e.isDirectory() ? pesoDe(p) : e.isFile() ? fs.statSync(p).size : 0; } } catch {}
  return t;
}

// ---------- preparación ----------
function entorno() { return JSON.parse(fs.readFileSync(ENTORNO, 'utf8')); }
// Solo cuenta lo que hay que instalar: un cambio de versión sin dependencias nuevas no obliga a preparar de nuevo.
function firmaEntorno() { const e = entorno(); return crypto.createHash('sha1').update(JSON.stringify([e.dependencies, e.overrides])).digest('hex').slice(0, 12); }
function estaPreparado() {
  const m = U.leerJson(MARCA, null);
  return !!m && m.entorno === firmaEntorno() && fs.existsSync(path.join(U.HOME, 'node_modules', 'sharp'));
}

function npm() {
  const dir = path.dirname(fs.realpathSync(process.execPath));
  for (const c of [path.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'), path.join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')])
    if (fs.existsSync(c)) return { cmd: process.execPath, base: [c], shell: false };
  return { cmd: U.ES_WIN ? 'npm.cmd' : 'npm', base: [], shell: U.ES_WIN };
}

// onnxruntime trae binarios para todos los sistemas (unos 180 MB de más): se dejan solo los de esta compu.
function podar() {
  const base = path.join(U.HOME, 'node_modules', 'onnxruntime-node', 'bin', 'napi-v3');
  try {
    for (const so of fs.readdirSync(base)) for (const arq of fs.readdirSync(path.join(base, so)))
      if (so !== process.platform || arq !== process.arch) fs.rmSync(path.join(base, so, arq), { recursive: true, force: true });
  } catch {}
}

async function preparar() {
  const mayor = Number(process.versions.node.split('.')[0]);
  if (mayor < 18) salir(`Hace falta Node 18 o más nuevo (esta compu tiene ${process.versions.node}).`);
  U.asegurarCarpetas();
  if (!estaPreparado()) {
    console.log('Instalando las herramientas (una sola vez)…');
    const e = entorno();
    fs.writeFileSync(path.join(U.HOME, 'package.json'), JSON.stringify({ name: e.name, private: true, version: '1.0.0', dependencies: e.dependencies, overrides: e.overrides }, null, 1));
    const n = npm();
    // en Windows la variable se llama "Path": se respeta el nombre que ya tenga para no dejar dos
    const env = { ...process.env }, kPath = Object.keys(env).find(k => k.toUpperCase() === 'PATH') || 'PATH';
    env[kPath] = path.dirname(process.execPath) + path.delimiter + (env[kPath] || '');
    const r = spawnSync(n.cmd, [...n.base, 'install', '--no-audit', '--no-fund', '--omit=dev', '--loglevel=error'], { cwd: U.HOME, stdio: 'inherit', shell: n.shell, env });
    if (r.status !== 0) salir('No se pudieron instalar las herramientas. Revisá la conexión a internet y volvé a correr "preparar".');
    podar();
  }
  console.log('Comprobando el modelo (la primera vez baja unos 530 MB)…');
  process.env.BUSCAR_SIN_HILO = '1'; // acá el modelo se prueba en este mismo proceso, que después termina solo
  const modelo = require('./motor/modelo.cjs');
  try {
    await modelo.texto(); await modelo.vision();
    const v = await modelo.vectorDeTexto('prueba');
    if (v.length !== modelo.DIM) throw new Error('el modelo devolvió un vector inesperado');
    const medios = require('./motor/medios.cjs');
    await medios.sharp()({ create: { width: 8, height: 8, channels: 3, background: '#888' } }).webp().toBuffer();
  } catch (e) { salir('No pude dejar listo el modelo: ' + (e.message || e) + '\nSi fue por la conexión, volvé a correr "preparar": retoma donde quedó.'); }
  await modelo.liberar();
  U.escribirJson(MARCA, { entorno: firmaEntorno(), fecha: new Date().toISOString(), node: process.versions.node, sistema: process.platform + '-' + process.arch });
  const acceso = crearAcceso();
  const inicio = ponerInicio();
  console.log(JSON.stringify({ listo: true, version: entorno().version, accesoDirecto: acceso || undefined, arrancaAlIniciarSesion: !!inicio, herramientas: mega(pesoDe(path.join(U.HOME, 'node_modules'))), modelo: mega(pesoDe(U.MODELOS)), carpeta: U.HOME }));
}

// ---------- acceso directo para abrir el buscador sin pasar por Claude ----------
function escritorio() {
  if (process.env.BUSCAR_ESCRITORIO) return process.env.BUSCAR_ESCRITORIO;
  if (U.ES_WIN) { // el Escritorio puede estar redirigido (OneDrive): se le pregunta a Windows dónde está
    try { const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', "[Environment]::GetFolderPath('Desktop')"], { encoding: 'utf8', windowsHide: true, timeout: 15000 }); const d = (r.stdout || '').trim(); if (d && fs.existsSync(d)) return d; } catch {}
  }
  for (const d of [path.join(require('os').homedir(), 'Desktop'), path.join(require('os').homedir(), 'Escritorio')]) if (fs.existsSync(d)) return d;
  return null;
}
// Si la carpeta de datos o el puerto no son los de siempre (instalaciones de prueba), los accesos los llevan escritos.
const HOME_DEFECTO = path.join(require('os').homedir(), '.mente-ai', 'buscar-material');
const HOME_PROPIO = path.resolve(U.HOME) !== path.resolve(HOME_DEFECTO);
const FIJAS = Object.assign({}, HOME_PROPIO ? { BUSCAR_MATERIAL_HOME: U.HOME } : {}, process.env.BUSCAR_PUERTO ? { BUSCAR_PUERTO: String(U.PUERTO) } : {});
const shq = s => "'" + String(s).replace(/'/g, "'\\''") + "'";
const fijasSh = () => Object.entries(FIJAS).map(([k, v]) => `export ${k}=${shq(v)}\n`).join('');
const fijasCmd = () => Object.entries(FIJAS).map(([k, v]) => `set "${k}=${v}"\r\n`).join('');
function crearAcceso() {
  try {
    const dir = escritorio();
    if (!dir) return null;
    if (U.ES_WIN) {
      const f = path.join(dir, 'Buscar material.cmd');
      fs.writeFileSync(f, `@echo off\r\nrem Abre el buscador de fotos y videos. Si ya esta abierto, solo muestra la ventana.\r\nchcp 65001 >nul\r\n${fijasCmd()}call "${path.join(__dirname, 'buscar.cmd')}" abrir >nul\r\nif errorlevel 1 (\r\n  echo No se pudo abrir el buscador. Pedile a la Mente: "abri el buscador de material".\r\n  pause\r\n)\r\n`);
      return f;
    }
    if (U.ES_MAC) {
      const app = path.join(dir, 'Buscar material.app'), bin = path.join(app, 'Contents', 'MacOS');
      fs.mkdirSync(bin, { recursive: true });
      fs.writeFileSync(path.join(app, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n<key>CFBundleName</key><string>Buscar material</string>\n<key>CFBundleIdentifier</key><string>local.buscar-material</string>\n<key>CFBundleExecutable</key><string>abrir</string>\n<key>CFBundlePackageType</key><string>APPL</string>\n<key>CFBundleVersion</key><string>1</string>\n<key>LSUIElement</key><true/>\n</dict></plist>\n`);
      const guion = path.join(bin, 'abrir');
      // con --inicio (al iniciar sesión) arranca sin abrir el navegador y, si falla, no muestra ningún cartel
      fs.writeFileSync(guion, `#!/bin/sh\n# Abre el buscador de fotos y videos. Si ya está abierto, solo muestra la ventana.\n${fijasSh()}sh "${path.join(__dirname, 'buscar.sh').replace(/(["$\`\\])/g, '\\$1')}" abrir "$@" >/dev/null 2>&1 || [ "$1" = "--inicio" ] || /usr/bin/osascript -e 'display dialog "No se pudo abrir el buscador. Pedile a la Mente: abrí el buscador de material." buttons {"Entendido"} default button 1 with title "Buscar material"' >/dev/null 2>&1\n`);
      fs.chmodSync(guion, 0o755);
      return app;
    }
    const f = path.join(dir, 'buscar-material.sh');
    fs.writeFileSync(f, `#!/bin/sh\nsh "${path.join(__dirname, 'buscar.sh')}" abrir\n`); fs.chmodSync(f, 0o755);
    return f;
  } catch { return null; }
}

// ---------- arranque al iniciar sesión ----------
// El buscador queda prendido (sin uso pesa poco) y arranca solo al entrar a la compu: una pestaña abierta de ayer sigue andando.
// Mac: un LaunchAgent del usuario. Windows: un archivo en la carpeta Inicio. Ninguno pide permisos de administrador.
// Arranca con --inicio: sin abrir el navegador y sin cargar el modelo hasta que alguien lo usa.
// { puesto } cuando ya se dejó; { quitado } si la persona lo sacó: preparar y actualizar no lo vuelven a poner.
// Sin este archivo (quien venía de la 3.1.0 y actualizó con el código viejo), la primera vez que se abre el buscador lo deja.
const MARCA_INICIO = path.join(U.HOME, 'inicio.json');
const SUFIJO = HOME_PROPIO ? crypto.createHash('sha1').update(path.resolve(U.HOME)).digest('hex').slice(0, 8) : '';
function lugarInicio() {
  if (U.ES_MAC) {
    const etiqueta = 'local.buscar-material' + (SUFIJO ? '.' + SUFIJO : '');
    const dir = process.env.BUSCAR_DIR_INICIO || path.join(require('os').homedir(), 'Library', 'LaunchAgents');
    return { dir, archivo: path.join(dir, etiqueta + '.plist'), etiqueta };
  }
  if (U.ES_WIN) {
    let dir = process.env.BUSCAR_DIR_INICIO;
    if (!dir) { // la carpeta Inicio puede estar redirigida: se le pregunta a Windows dónde está
      try { const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', "[Environment]::GetFolderPath('Startup')"], { encoding: 'utf8', windowsHide: true, timeout: 15000 }); const d = (r.stdout || '').trim(); if (d && fs.existsSync(d)) dir = d; } catch {}
    }
    if (!dir) dir = path.join(process.env.APPDATA || path.join(require('os').homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
    return { dir, archivo: path.join(dir, `Buscar material${SUFIJO ? ' ' + SUFIJO : ''}.cmd`) };
  }
  return null;
}
const xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function contenidoInicio() {
  if (U.ES_WIN) {
    // se vuelve a lanzar a sí mismo minimizado para que no aparezca una ventana negra al entrar
    return '@echo off\r\nrem Arranca el buscador de fotos y videos al iniciar sesion, sin abrir el navegador. Para sacarlo: buscar inicio quitar\r\n'
      + 'if not "%~1"=="min" (\r\n  start "" /min cmd /c ""%~f0" min"\r\n  exit /b\r\n)\r\nchcp 65001 >nul\r\n'
      + fijasCmd()
      + `call "${path.join(__dirname, 'buscar.cmd')}" abrir --inicio >nul 2>&1\r\nexit /b 0\r\n`;
  }
  // Si está el acceso directo del Escritorio, se arranca a través de él: macOS pide (y recuerda) los permisos de carpetas a nombre
  // de "Buscar material", igual que cuando se abre a mano. Si no está, se arranca directo.
  const dir = escritorio(), app = dir ? path.join(dir, 'Buscar material.app') : '';
  const guion = (app ? `if [ -x ${shq(path.join(app, 'Contents', 'MacOS', 'abrir'))} ]; then exec /usr/bin/open -g -j -a ${shq(app)} --args --inicio; fi; ` : '')
    + `exec /bin/sh ${shq(path.join(__dirname, 'buscar.sh'))} abrir --inicio`;
  const registro = path.join(U.HOME, 'inicio.log');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n`
    + `<key>Label</key><string>${xml(lugarInicio().etiqueta)}</string>\n`
    + `<key>ProgramArguments</key><array><string>/bin/sh</string><string>-c</string><string>${xml(guion)}</string></array>\n`
    + `<key>RunAtLoad</key><true/>\n<key>ProcessType</key><string>Background</string>\n`
    + `<key>StandardOutPath</key><string>${xml(registro)}</string>\n<key>StandardErrorPath</key><string>${xml(registro)}</string>\n`
    + (Object.keys(FIJAS).length ? `<key>EnvironmentVariables</key><dict>${Object.entries(FIJAS).map(([k, v]) => `<key>${k}</key><string>${xml(v)}</string>`).join('')}</dict>\n` : '')
    + `</dict></plist>\n`;
}
// forzar: lo pidió la persona ("inicio poner"); si no, se respeta que lo haya sacado antes
function ponerInicio(forzar) {
  const l = lugarInicio();
  if (!l) return null;
  if (!forzar && (process.env.BUSCAR_SIN_INICIO || U.leerJson(MARCA_INICIO, {}).quitado)) return null;
  try {
    fs.mkdirSync(l.dir, { recursive: true });
    fs.writeFileSync(l.archivo, contenidoInicio());
    U.escribirJson(MARCA_INICIO, { puesto: new Date().toISOString() });
    return l.archivo;
  } catch { return null; }
}
// recordar: lo sacó la persona, no se vuelve a poner solo
function quitarInicio(recordar) {
  const l = lugarInicio();
  if (!l) return false;
  if (U.ES_MAC) spawnSync('launchctl', ['bootout', `gui/${process.getuid()}/${l.etiqueta}`], { stdio: 'ignore' }); // si no estaba cargado, no pasa nada
  const habia = fs.existsSync(l.archivo);
  try { fs.rmSync(l.archivo, { force: true }); } catch {}
  if (recordar) { U.asegurarCarpetas(); U.escribirJson(MARCA_INICIO, { quitado: true, fecha: new Date().toISOString() }); }
  return habia;
}

// ---------- actualización (instalación por git) ----------
function novedades(desde) { // entradas del CHANGELOG más nuevas que la versión que había
  let texto = ''; try { texto = fs.readFileSync(path.join(__dirname, 'CHANGELOG.md'), 'utf8'); } catch { return []; }
  const partes = texto.split(/^## /m).slice(1), res = [];
  for (const p of partes) { const v = p.split(/[\s·]/)[0]; if (v === desde) break; res.push({ version: v, cambios: p.split('\n').slice(1).map(l => l.replace(/^[-*]\s*/, '').trim()).filter(Boolean) }); }
  return res;
}
// Trae la versión nueva sin perder cambios hechos a mano en esta copia de la skill.
// - Cambios sin guardar: se guardan en un "stash" de git con fecha, se actualiza y se vuelven a aplicar.
// - Commits propios: quedan en una rama de respaldo con fecha y se intentan poner encima de la versión nueva.
// Si algo choca, queda andando la versión nueva y los cambios siguen guardados (en el stash o en la rama): no se pierde nada.
function traerVersionNueva(git) {
  const corto = r => (r.stderr || r.stdout || '').trim().split('\n').slice(-2).join(' ');
  const f = git('fetch', '--quiet');
  if (f.status !== 0) salir('No pude traer la versión nueva: ' + corto(f) + '\nNo se cambió nada.');
  const arriba = (git('rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}').stdout || '').trim() || 'origin/main';
  const rama = (git('rev-parse', '--abbrev-ref', 'HEAD').stdout || '').trim();
  const d = new Date(), p2 = n => String(n).padStart(2, '0');
  const fecha = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}`;
  const sucio = (git('status', '--porcelain', '--untracked-files=normal').stdout || '').trim() !== '';
  const commitsPropios = Number((git('rev-list', '--count', arriba + '..HEAD').stdout || '0').trim()) || 0;
  const hayNuevo = Number((git('rev-list', '--count', 'HEAD..' + arriba).stdout || '0').trim()) || 0;
  if (!hayNuevo) return null; // ya estaba al día: no se toca nada
  const res = { sinGuardar: sucio, commits: commitsPropios };
  if (rama === 'HEAD') salir('La copia de la skill no está en ninguna rama (git en "HEAD desacoplado"). No se cambió nada: revisala antes de actualizar.');
  let stash = null;
  if (sucio) {
    const nombre = `buscar actualizar ${fecha}: cambios sin guardar`;
    const r = git('stash', 'push', '--include-untracked', '-m', nombre);
    if (r.status !== 0) salir('No pude guardar los cambios hechos a mano antes de actualizar: ' + corto(r) + '\nNo se cambió nada.');
    stash = nombre;
  }
  if (commitsPropios) {
    res.respaldo = `respaldo-${fecha}`;
    git('branch', '-f', res.respaldo, 'HEAD');
    const rb = git('rebase', arriba);
    if (rb.status !== 0) { git('rebase', '--abort'); git('reset', '--hard', arriba); res.commitsReaplicados = false; }
    else res.commitsReaplicados = true;
  } else {
    const m = git('merge', '--ff-only', arriba);
    if (m.status !== 0) { if (stash) git('stash', 'pop'); salir('No pude traer la versión nueva: ' + corto(m) + '\nNo se cambió nada.'); }
  }
  if (stash) {
    const ap = git('stash', 'apply', '--index');
    const ap2 = ap.status === 0 ? ap : (git('reset', '--hard', 'HEAD'), git('clean', '-fd', '--quiet'), git('stash', 'apply'));
    if (ap2.status === 0) { git('stash', 'drop'); res.sinGuardarReaplicados = true; }
    else { git('reset', '--hard', 'HEAD'); git('clean', '-fd', '--quiet'); res.sinGuardarReaplicados = false; res.stash = stash; }
  }
  const ok = (!res.commits || res.commitsReaplicados) && (!res.sinGuardar || res.sinGuardarReaplicados);
  res.nota = !res.commits && !res.sinGuardar ? undefined : ok
    ? 'Esta copia tenía cambios hechos a mano: se guardaron, se actualizó y se volvieron a aplicar encima de la versión nueva.' + (res.respaldo ? ` Por las dudas, cómo estaba antes quedó en la rama "${res.respaldo}".` : '')
    : 'Esta copia tenía cambios hechos a mano que chocan con la versión nueva. Quedó andando la versión nueva y los cambios no se perdieron: ' +
      [res.respaldo && !res.commitsReaplicados ? `los commits están en la rama "${res.respaldo}" (git log ${res.respaldo})` : '', res.stash ? `los cambios sin guardar están en el stash "${res.stash}" (git stash list)` : ''].filter(Boolean).join(' y ') +
      '. Hay que revisarlos y pasarlos a mano a la versión nueva.';
  return res;
}

async function actualizar() {
  const A = require('./motor/actualizacion.cjs');
  if (args[0] === 'auto') { // buscar actualizar auto si|no
    const v = String(args[1] || '').toLowerCase();
    if (!['si', 'sí', 'no'].includes(v)) return console.log(JSON.stringify({ actualizarSola: A.autoPrendido(), tipo: A.tipo(), nota: 'Uso: actualizar auto no (para apagarla) · actualizar auto si (para prenderla)' }));
    A.fijarAuto(v !== 'no');
    return console.log(JSON.stringify({ actualizarSola: v !== 'no', tipo: A.tipo(), nota: v === 'no' ? 'Ya no se actualiza sola. La ventana avisa cuando hay una versión nueva; para traerla: "actualizar".' : A.tipo() === 'git' ? 'Se actualiza sola una vez por día como mucho, cuando nadie la está usando.' : 'Quedó prendida, pero esta copia no es un clon de git: solo avisa cuando hay una versión nueva.' }));
  }
  const sola = !!opcion('sola', false), desdeZip = !!opcion('desde-zip', false);
  const antes = entorno().version, firma = firmaEntorno();
  const tipo = A.tipo();
  let propios = null, instaladas = null;
  if (tipo === 'git' && !desdeZip) {
    const git = (...a) => spawnSync('git', ['-C', __dirname, '-c', 'user.name=Buscar material', '-c', 'user.email=buscar-material@localhost', ...a], { encoding: 'utf8', windowsHide: true });
    if (git('--version').status !== 0) salir('No encuentro git en esta compu, así que no puedo traer la versión nueva.');
    propios = traerVersionNueva(git);
  } else if (desdeZip) {
    const ultima = await A.consultar(true);
    if (ultima && !A.esMayor(ultima.version, antes)) return console.log(JSON.stringify({ actualizado: false, version: antes, nota: 'Ya estaba al día.' }));
    instaladas = await A.instalarZip();
  } else {
    const ultima = await A.consultar(true);
    const nueva = ultima && A.esMayor(ultima.version, antes) ? ultima.version : null;
    return console.log(JSON.stringify({ actualizado: false, version: antes, tipo, versionNueva: nueva || undefined,
      motivo: !nueva ? 'Ya estaba al día.' : tipo === 'repo'
        ? `Esta skill está copiada dentro del repositorio del equipo (${A.raizDelRepo()}): se actualiza una sola vez para todos. En una rama nueva: "actualizar --desde-zip", revisar con git status que solo cambió esta carpeta, commit y PR (SKILL.md, "Versión nueva").`
        : 'Esta copia se instaló desde un zip: "actualizar --desde-zip" pone la versión nueva encima. El índice, las etiquetas y NOTAS_DEL_EQUIPO.md no se tocan.' }));
  }
  const ahora = entorno().version;
  const cambios = ahora === antes ? [] : novedades(antes);
  if (ahora !== antes) A.anotarHecha(antes, ahora, (cambios[0] && cambios[0].cambios[0] || '').replace(/`/g, ''));
  let preparado = false;
  if (firmaEntorno() !== firma || !estaPreparado()) { await preparar(); preparado = true; } else { crearAcceso(); ponerInicio(); }
  const puerto = await servidorVivo(); // el buscador abierto sigue con el código viejo hasta que se reinicia
  let reiniciado = false;
  if (puerto && ahora !== antes) {
    await cerrarServidor(puerto);
    process.env.BUSCAR_AL_INICIO = '1'; // vuelve liviano: carga el modelo cuando alguien lo usa
    process.env.BUSCAR_PUERTO = String(puerto); // en el mismo puerto: la pestaña abierta sigue andando
    try { await asegurarServidor(); reiniciado = true; } catch {}
  }
  const enRepo = tipo === 'repo' && ahora !== antes;
  console.log(JSON.stringify({ actualizado: ahora !== antes, de: antes, a: ahora, sola: sola || undefined, cambios, cambiosLocales: propios && (propios.commits || propios.sinGuardar) ? propios : undefined, archivosNuevos: instaladas ? instaladas.archivos : undefined, herramientasReinstaladas: preparado || undefined,
    nota: ahora === antes ? 'Ya estaba al día.' : 'El índice, las miniaturas, las etiquetas y NOTAS_DEL_EQUIPO.md no se tocaron.' + (reiniciado ? ' El buscador se reinició con la versión nueva: alcanza con recargar la pestaña.' : '') + (enRepo ? ' Falta subirlo al repositorio del equipo: commit en una rama y PR, así les llega a todos al sincronizar.' : '') }));
}

// ---------- servidor ----------
function pedir(puerto, metodo, ruta, cuerpo, espera = 600000) {
  return new Promise((resolve, reject) => {
    const datos = cuerpo === undefined ? null : Buffer.from(JSON.stringify(cuerpo));
    const req = http.request({ host: '127.0.0.1', port: puerto, path: ruta, method: metodo, timeout: espera, headers: { 'x-buscador': '1', ...(datos ? { 'content-type': 'application/json', 'content-length': datos.length } : {}) } }, res => {
      const p = [];
      res.on('data', d => p.push(d));
      res.on('end', () => { let j = null; try { j = JSON.parse(Buffer.concat(p).toString('utf8')); } catch {} resolve({ codigo: res.statusCode, json: j }); });
    });
    req.on('timeout', () => req.destroy(new Error('sin respuesta')));
    req.on('error', reject);
    if (datos) req.write(datos);
    req.end();
  });
}

async function servidorVivo() {
  const s = U.leerJson(U.ARCHIVO_SERVIDOR, null);
  if (!s || !s.puerto) return 0;
  let procesoVivo = false; try { process.kill(s.pid, 0); procesoVivo = true; } catch (e) { procesoVivo = e.code === 'EPERM'; }
  if (!procesoVivo) return 0;
  // El proceso existe. Si tarda en contestar es porque está ocupado (indexando): se insiste en vez de abrir otro.
  for (let i = 0; i < 8; i++) {
    try { const r = await pedir(s.puerto, 'GET', '/api/vivo', undefined, 4000); if (r.codigo === 200 && r.json && r.json.vivo) return s.puerto; if (r.codigo === 404) { const e = await pedir(s.puerto, 'GET', '/api/estado', undefined, 8000); return e.codigo === 200 ? s.puerto : 0; } }
    catch (e) { if (e.code === 'ECONNREFUSED') return 0; }
  }
  return 0;
}

// Le pide que se cierre y espera a que el proceso termine del todo: así un "abrir" justo después no lo encuentra a medio
// cerrar ni encuentra el puerto todavía tomado (y termina usando otro).
async function cerrarServidor(puerto) {
  const s = U.leerJson(U.ARCHIVO_SERVIDOR, null);
  await pedir(puerto, 'POST', '/api/cerrar', {}).catch(() => {});
  const vive = () => { if (!s || !s.pid) return fs.existsSync(U.ARCHIVO_SERVIDOR); try { process.kill(s.pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  for (let i = 0; i < 40 && vive(); i++) await dormir(250);
}

async function asegurarServidor() {
  if (!U.leerJson(MARCA_INICIO, null) && estaPreparado()) ponerInicio();
  let puerto = await servidorVivo();
  if (puerto) return puerto;
  if (!estaPreparado()) salir('Falta la preparación de la primera vez. Corré: node buscar.cjs preparar');
  // Dos aperturas casi al mismo tiempo (doble clic en el acceso directo): solo una arranca el servidor; la otra espera.
  U.asegurarCarpetas();
  const candado = path.join(U.HOME, 'arranque.lock');
  let mio = false;
  for (let i = 0; i < 160 && !mio; i++) {
    try { fs.closeSync(fs.openSync(candado, 'wx')); mio = true; }
    catch { try { if (Date.now() - fs.statSync(candado).mtimeMs > 45000) fs.rmSync(candado, { force: true }); } catch {} await dormir(250); if ((puerto = await servidorVivo())) return puerto; }
  }
  const soltar = () => { try { fs.rmSync(candado, { force: true }); } catch {} };
  if ((puerto = await servidorVivo())) { soltar(); return puerto; }
  const registro = fs.openSync(path.join(U.HOME, 'servidor.log'), 'a');
  fs.rmSync(U.ARCHIVO_SERVIDOR, { force: true });
  const hijo = spawn(process.execPath, [path.join(__dirname, 'motor', 'servidor.cjs')], { detached: true, stdio: ['ignore', registro, registro], windowsHide: true, env: process.env });
  hijo.unref();
  for (let i = 0; i < 120; i++) { await dormir(250); if ((puerto = await servidorVivo())) { soltar(); return puerto; } }
  soltar();
  salir('El buscador no arrancó. El detalle está en ' + path.join(U.HOME, 'servidor.log'));
}

async function api(metodo, ruta, cuerpo) {
  const puerto = await asegurarServidor();
  const r = await pedir(puerto, metodo, ruta, cuerpo);
  if (r.codigo !== 200 || (r.json && r.json.error)) salir((r.json && r.json.error) || `El buscador respondió ${r.codigo}`);
  return r.json;
}

function abrirNavegador(url) {
  const [cmd, a, o] = U.ES_MAC ? ['open', [url], {}] : U.ES_WIN ? ['cmd.exe', ['/c', 'start', '""', url], { windowsVerbatimArguments: true }] : ['xdg-open', [url], {}];
  try { const h = spawn(cmd, a, { detached: true, stdio: 'ignore', ...o }); h.on('error', () => {}); h.unref(); } catch {}
}

function rutaDe(estado, it) {
  if (it.g) return 'https://drive.google.com/file/d/' + it.g + '/view'; // en Google Drive: su enlace
  const b = estado.bibliotecas.find(x => x.id === it.l);
  return b ? path.join(b.ruta, ...(it.d ? it.d.split('/') : []), it.n) : it.n;
}

async function esperarIndexado(silencio) {
  let ultimo = 0;
  for (;;) {
    const e = await api('GET', '/api/estado');
    const x = e.indexado;
    if (!x.activo) return e;
    if (!silencio && Date.now() - ultimo > 10000) {
      ultimo = Date.now();
      console.error(x.fase === 'revisando' ? `Revisando ${x.biblioteca}…` : `Indexando ${x.hechas} de ${x.total}` + (x.falta ? ` · faltan unos ${x.falta < 90 ? x.falta + ' s' : Math.round(x.falta / 60) + ' min'}` : ''));
    }
    await dormir(1500);
  }
}

async function idsDeRutas() {
  const lista = opcion('lista', '');
  let rutas = args.splice(0);
  if (typeof lista === 'string' && lista) rutas = rutas.concat(fs.readFileSync(lista, 'utf8').split(/\r?\n/).map(x => x.trim()).filter(Boolean));
  if (!rutas.length) salir('Faltan las rutas de los archivos (o --lista archivo.txt).');
  return api('POST', '/api/por-rutas', { rutas: rutas.map(r => /^https?:\/\//.test(r) ? r : path.resolve(r)) });
}

const comandos = {
  async preparar() { await preparar(); },

  async abrir() {
    if (opcion('inicio', false)) { // al iniciar sesión: sin navegador, liviano y sin carteles si todavía no se preparó
      if (!estaPreparado()) return;
      process.env.BUSCAR_AL_INICIO = '1'; process.env.BUSCAR_SIN_NAVEGADOR = '1';
    }
    const puerto = await asegurarServidor();
    const url = `http://127.0.0.1:${puerto}/`;
    if (!opcion('sin-navegador', false) && !process.env.BUSCAR_SIN_NAVEGADOR) abrirNavegador(url);
    const n = require('./motor/actualizacion.cjs').estado();
    console.log(JSON.stringify({ url, versionNueva: n.nueva ? { ...n.nueva, como: n.como } : undefined }));
  },

  async biblioteca() {
    const sub = args.shift();
    if (sub === 'agregar') {
      const nombre = opcion('nombre', undefined), carpeta = opcion('carpeta', undefined);
      if (args[0] === 'drive' || /^https:\/\/drive\.google\.com\//.test(args[0] || '')) { // una carpeta de Google Drive, sin bajar nada
        if (args[0] === 'drive') args.shift();
        const enlace = typeof carpeta === 'string' ? carpeta : args.shift();
        if (!enlace) salir('Falta la carpeta de Drive. Ejemplo: biblioteca agregar drive --carpeta "https://drive.google.com/drive/folders/…" --nombre "Fabric"');
        if (!require('./motor/drive.cjs').conectado()) salir('Primero hay que conectar Google Drive: corré "drive conectar".');
        const r = await api('POST', '/api/bibliotecas', { accion: 'agregar', drive: enlace, nombre: typeof nombre === 'string' ? nombre : undefined });
        return console.log(JSON.stringify({ agregada: { nombre: r.biblioteca.nombre, drive: r.biblioteca.ruta, subcarpetas: r.biblioteca.subcarpetas }, nota: 'El indexado arrancó solo. Baja solo las miniaturas de Drive: los originales no se descargan ni ocupan lugar en la compu. Seguilo con "estado" o "indexar".' }));
      }
      const ruta = args.shift();
      if (!ruta) salir('Falta la carpeta. Ejemplo: node buscar.cjs biblioteca agregar "/Volumes/Disco/Clientes"');
      const r = await api('POST', '/api/bibliotecas', { accion: 'agregar', ruta: path.resolve(ruta), nombre: typeof nombre === 'string' ? nombre : undefined });
      console.log(JSON.stringify({ agregada: r.biblioteca, nota: 'El indexado arrancó solo. Seguilo con "estado" o "indexar".' }));
    } else if (sub === 'mover') { // biblioteca mover "<nombre>" "<carpeta nueva>": mismo material en otra ruta o letra de disco, sin reindexar
      const cual = args.shift(), ruta = args.shift();
      const e = await api('GET', '/api/estado');
      const b = e.bibliotecas.find(x => x.id === cual || x.nombre === cual);
      if (!b || !ruta) salir('Uso: biblioteca mover "<nombre>" "<carpeta nueva>"');
      await esperarIndexado(true);
      const r = await api('POST', '/api/bibliotecas', { accion: 'mover', id: b.id, ruta: path.resolve(ruta) });
      console.log(JSON.stringify({ movida: r.biblioteca.nombre, ruta: r.biblioteca.ruta, nota: 'El índice y las etiquetas se conservan.' }));
    } else if (sub === 'quitar') {
      const cual = args.shift();
      const e = await api('GET', '/api/estado');
      const b = e.bibliotecas.find(x => x.id === cual || x.nombre === cual || x.ruta === cual);
      if (!b) salir('No hay una biblioteca con ese nombre. Mirá "biblioteca listar".');
      await esperarIndexado(true); // al abrir revisa solo si hay novedades: se espera a que termine
      await api('POST', '/api/bibliotecas', { accion: 'quitar', id: b.id });
      console.log(JSON.stringify({ quitada: b.nombre, nota: 'Solo se quitó del buscador. Los archivos originales no se tocaron.' }));
    } else {
      const e = await api('GET', '/api/estado');
      console.log(JSON.stringify(e.bibliotecas));
    }
  },

  async indexar() {
    const reintentar = !!opcion('reintentar', false), sinEsperar = !!opcion('sin-esperar', false);
    await api('POST', '/api/indexar', { reintentar });
    await dormir(300);
    if (sinEsperar) return console.log(JSON.stringify({ indexando: true }));
    const e = await esperarIndexado(false);
    console.log(JSON.stringify({ fotos: e.fotos, videos: e.videos, sinMiniatura: e.conError, videosSoloPorNombre: e.sinCuadros, ffmpeg: e.ffmpeg, ultimo: e.indexado.ultimo, aviso: e.indexado.aviso || undefined, indice: mega(e.indiceBytes) }));
  },

  async estado() {
    const e = await api('GET', '/api/estado');
    console.log(JSON.stringify({ fotos: e.fotos, videos: e.videos, sinMiniatura: e.conError, videosSoloPorNombre: e.sinCuadros, ffmpeg: e.ffmpeg, bibliotecas: e.bibliotecas, clientes: e.clientes.map(c => c.nombre), indexado: e.indexado, indice: mega(e.indiceBytes), versionNueva: e.actualizacion && e.actualizacion.nueva ? { ...e.actualizacion.nueva, como: e.actualizacion.como } : undefined }));
  },

  async buscar() {
    const n = Number(opcion('n', 20));
    const tipo = opcion('tipo', ''), orient = opcion('orientacion', ''), bib = opcion('biblioteca', '');
    const filtros = {
      cliente: opcion('cliente', '') || undefined, desde: opcion('desde', '') || undefined, hasta: opcion('hasta', '') || undefined,
      tipo: tipo ? ({ foto: 'f', fotos: 'f', video: 'v', videos: 'v' })[tipo] : undefined,
      orient: orient ? ({ vertical: 'v', horizontal: 'h', cuadrada: 'c' })[orient] : undefined,
    };
    const etq = opcion('etiqueta', ''); if (typeof etq === 'string' && etq) filtros.etiquetas = etq.split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
    if (opcion('sin-usar', false)) filtros.uso = 'sin'; else if (opcion('usadas', false)) filtros.uso = 'usada';
    const orden = opcion('orden', '') === 'fecha' ? 'fecha' : '';
    const e = await api('GET', '/api/estado');
    if (bib) { const b = e.bibliotecas.find(x => x.id === bib || x.nombre === bib); if (b) filtros.lib = b.id; }
    const r = await api('POST', '/api/buscar', { q: args.join(' '), filtros, orden, limite: n });
    console.log(JSON.stringify({
      total: r.total, coinciden: r.coinciden, ms: r.ms,
      resultados: r.items.map((it, i) => {
        const o = { ruta: rutaDe(e, it), puntaje: it.p };
        if (it.g) o.lugar = [e.bibliotecas.find(b => b.id === it.l)?.nombre, ...(it.d ? it.d.split('/') : []), it.n].filter(Boolean).join(' / ');
        if (i >= r.coinciden) o.relacionada = true;
        if (it.c) o.cliente = it.c;
        if (it.et && it.et.length) o.etiquetas = it.et;
        if (it.us) { o.usada = it.us.n ? it.us.f + ' · ' + it.us.n : it.us.f; if (it.us.por) o.usadaPor = it.us.por; }
        if (it.t != null) o.segundo = it.t;
        if (it.nm) o.porNombre = true;
        if (!e.bibliotecas.find(b => b.id === it.l)?.conectada) o[it.g ? 'driveSinConectar' : 'desconectado'] = true;
        return o;
      }),
    }));
  },

  async duplicados() {
    const e = await api('GET', '/api/estado');
    const d = await api('GET', '/api/duplicados');
    console.log(JSON.stringify({ grupos: d.total, lista: d.grupos.slice(0, Number(opcion('n', 50))).map(g => ({ tipo: g.exacto ? 'idénticas' : 'casi iguales', rutas: g.items.map(it => rutaDe(e, it)) })) }));
  },

  // etiquetar <rutas…> --agregar "a,b" [--quitar "c"]   (o --lista archivo.txt con una ruta por línea)
  async etiquetar() {
    const mas = String(opcion('agregar', '') || '').split(',').map(x => x.trim()).filter(Boolean);
    const menos = String(opcion('quitar', '') || '').split(',').map(x => x.trim()).filter(Boolean);
    if (!mas.length && !menos.length) salir('Decí qué etiquetas: --agregar "plato,verano" o --quitar "borrador".');
    const { ids, faltan } = await idsDeRutas();
    const r = await api('POST', '/api/etiquetar', { ids, agregar: mas, quitar: menos });
    console.log(JSON.stringify({ etiquetadas: r.n, noEncontradas: faltan.length ? faltan : undefined }));
  },

  // marcar-usada <rutas…> [--nota "Instagram 12/11"] [--fecha AAAA-MM-DD] [--deshacer]
  async 'marcar-usada'() {
    const nota = opcion('nota', undefined), fecha = opcion('fecha', undefined), deshacer = !!opcion('deshacer', false);
    const { ids, faltan } = await idsDeRutas();
    const r = await api('POST', '/api/usar', { ids, usada: !deshacer, nota: typeof nota === 'string' ? nota : undefined, fecha: typeof fecha === 'string' ? fecha : undefined });
    console.log(JSON.stringify({ [deshacer ? 'desmarcadas' : 'marcadas']: r.n, noEncontradas: faltan.length ? faltan : undefined }));
  },

  // etiquetas listar · etiquetas compartir "<carpeta>" [--autor "Nombre"] | --dejar · etiquetas estado · etiquetas autor ["Nombre"]
  // etiquetas lista ver | agregar "a,b" | quitar "a,b"
  async etiquetas() {
    const sub = args.shift();
    const estadoCompartido = e => {
      const c = e.etq.compartida;
      return {
        compartida: c.activa, carpeta: c.carpeta, noEncuentroLaCarpeta: c.falta || undefined, autor: c.autor, archivoPropio: c.archivo,
        ultimaLectura: c.leido ? new Date(c.leido).toISOString() : null, ultimaNovedadDeOtraCompu: c.novedad ? new Date(c.novedad).toISOString() : null,
        eventos: c.eventos, lineasIlegibles: c.lineasRotas || undefined,
        personas: c.personas.map(p => ({ nombre: p.nombre, cambios: p.eventos, ultimo: new Date(p.ultimo).toISOString() })),
        lista: e.etq.lista, etiquetasSueltas: e.etq.etiquetas.filter(t => !t.lista).map(t => t.nombre),
        deFotosQueEstaCompuNoTiene: e.etq.sinIndexar || undefined,
      };
    };
    if (sub === 'compartir' || sub === 'ubicacion') { // "ubicacion" es el nombre anterior del mismo comando
      const dejar = !!opcion('dejar', false), quien = opcion('autor', undefined);
      const dir = args.shift();
      if (!dir && !dejar && typeof quien !== 'string') return console.log(JSON.stringify(estadoCompartido(await api('GET', '/api/estado'))));
      const r = await api('POST', '/api/etiquetas-ubicacion', { carpeta: dir ? path.resolve(dir) : undefined, dejar, autor: typeof quien === 'string' ? quien : undefined });
      const c = r.etq.compartida;
      return console.log(JSON.stringify({
        compartida: c.activa, carpeta: c.carpeta, autor: c.autor, archivoPropio: c.archivo, eventos: c.eventos, personas: c.personas.map(p => p.nombre),
        nota: !dir && !dejar ? 'Nombre de autor guardado.' : c.activa ? 'Lo que ya había etiquetado esta compu se sumó a lo compartido, sin pisar nada. Los cambios viajan cuando la carpeta se sincroniza (subir y bajar); el buscador los toma solo.' : 'Las etiquetas quedaron solo en esta compu, con todo lo que había hasta ahora. La carpeta compartida no se tocó.',
      }));
    }
    if (sub === 'estado') return console.log(JSON.stringify(estadoCompartido(await api('GET', '/api/estado'))));
    if (sub === 'pasar') { // etiquetas pasar "<biblioteca de antes>" "<biblioteca nueva>": por ejemplo, de la copia de Drive para escritorio a la de Drive
      const e = await api('GET', '/api/estado');
      const hallar = n => e.bibliotecas.find(x => x.id === n || x.nombre === n);
      const de = hallar(args.shift()), a = hallar(args.shift());
      if (!de || !a || de.id === a.id) salir('Uso: etiquetas pasar "<biblioteca de antes>" "<biblioteca nueva>" (los nombres de "biblioteca listar")');
      await esperarIndexado(true);
      const r = await api('POST', '/api/pasar-etiquetas', { de: de.id, a: a.id });
      return console.log(JSON.stringify({ de: de.nombre, a: a.nombre, archivosConEtiquetasPasadas: r.pasadas, sinPareja: r.sinPareja || undefined, nota: 'Solo se sumaron etiquetas y marcas de usada; no se quitó nada. Ya se puede quitar la biblioteca de antes.' }));
    }
    if (sub === 'autor') {
      const quien = args.shift();
      if (quien) await api('POST', '/api/etiquetas-ubicacion', { autor: quien });
      const e = await api('GET', '/api/estado');
      return console.log(JSON.stringify({ autor: e.etq.compartida.autor, nota: quien ? 'Vale para lo que se etiquete o marque desde ahora.' : undefined }));
    }
    if (sub === 'lista') {
      const que = args.shift() || 'ver';
      const cuales = args.join(',').split(',').map(x => x.trim()).filter(Boolean);
      if (que === 'agregar' || que === 'quitar') {
        if (!cuales.length) salir(`Decí cuáles: etiquetas lista ${que} "carta verano,aprobada"`);
        const r = await api('POST', '/api/lista', que === 'agregar' ? { agregar: cuales } : { quitar: cuales });
        return console.log(JSON.stringify({ lista: r.lista, [que === 'agregar' ? 'agregadas' : 'quitadas']: que === 'agregar' ? r.agregadas : r.quitadas, nota: que === 'quitar' ? 'Solo salen de la lista: las fotos que ya las tenían las conservan.' : undefined }));
      }
      if (que !== 'ver') salir('Uso: etiquetas lista ver | agregar "a,b" | quitar "a,b"');
      const e = await api('GET', '/api/estado');
      const enUso = new Map(e.etq.etiquetas.map(t => [t.nombre, t.n]));
      return console.log(JSON.stringify({ lista: e.etq.lista.map(nombre => ({ nombre, fotos: enUso.get(nombre) || 0 })), sueltas: e.etq.etiquetas.filter(t => !t.lista).map(t => ({ nombre: t.nombre, fotos: t.n })) }));
    }
    const e = await api('GET', '/api/estado');
    console.log(JSON.stringify({ etiquetas: e.etq.etiquetas, usadas: e.etq.usadas, clientesPorCarpeta: e.etq.reglas, lista: e.etq.lista, carpeta: e.etq.carpeta, compartida: e.etq.compartida.activa }));
  },

  // cliente asignar "<carpeta>" "<Cliente>"  ·  cliente renombrar "<actual>" "<nuevo>"  (si el nuevo ya existe, los une)
  async cliente() {
    const sub = args.shift();
    if (sub === 'asignar') {
      const dir = args.shift(), nombre = args.shift();
      if (!dir || nombre === undefined) salir('Uso: cliente asignar "<carpeta>" "<Cliente>"');
      const e = await api('GET', '/api/estado');
      let real = path.resolve(dir); try { real = fs.realpathSync(real); } catch {}
      let b = e.bibliotecas.filter(x => x.tipo !== 'drive' && (() => { const rel = path.relative(x.ruta, real); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); })())[0];
      let carpeta = b ? path.relative(b.ruta, real).split(path.sep).join('/') : '';
      if (!b) { // bibliotecas de Drive: "<nombre de la biblioteca>/<subcarpeta>"
        const partes = dir.split(/[\\/]/).filter(Boolean);
        b = e.bibliotecas.find(x => x.tipo === 'drive' && x.nombre === partes[0]);
        carpeta = partes.slice(1).join('/');
      }
      if (!b) salir('Esa carpeta no está dentro de ninguna biblioteca. Mirá "biblioteca listar". En Drive se escribe "<biblioteca>/<subcarpeta>".');
      await api('POST', '/api/cliente', { accion: 'regla', lib: b.id, carpeta, cliente: nombre });
      return console.log(JSON.stringify({ biblioteca: b.nombre, carpeta: carpeta || '(toda)', cliente: nombre }));
    }
    if (sub === 'renombrar') {
      const de = args.shift(), a = args.shift();
      if (!de || !a) salir('Uso: cliente renombrar "<actual>" "<nuevo>"');
      await api('POST', '/api/cliente', { accion: 'renombrar', de, a });
      return console.log(JSON.stringify({ de, a }));
    }
    const e = await api('GET', '/api/estado');
    console.log(JSON.stringify({ clientes: e.clientes.map(c => ({ nombre: c.nombre, archivos: c.n })), reglas: e.etq.reglas }));
  },

  // drive conectar · drive estado · drive desconectar: la cuenta de Google con la que se ve el material de Drive
  async drive() {
    const sub = args.shift() || 'estado';
    const drive = require('./motor/drive.cjs');
    U.asegurarCarpetas();
    if (sub === 'conectar') {
      if (!drive.cliente().id) salir('Esta versión del buscador no trae el cliente de Google. Actualizá con "buscar actualizar".');
      console.error('Se abrió el navegador: elegí la cuenta de Google que tiene el material y aceptá el permiso para ver los archivos de Drive.');
      let r;
      try { r = await drive.conectar({ alAbrir: url => console.error('Si no se abrió solo, entrá a este enlace:\n' + url), sinNavegador: !!process.env.BUSCAR_SIN_NAVEGADOR }); }
      catch (e) { salir(e.message); }
      const puerto = await servidorVivo();
      if (puerto) await pedir(puerto, 'POST', '/api/indexar', {}).catch(() => {}); // si ya había bibliotecas de Drive, se ponen al día
      return console.log(JSON.stringify({ conectado: true, email: r.email, nota: 'Listo. Solo puede ver (no cambia ni borra nada en Drive). Los originales no se descargan.' }));
    }
    if (sub === 'estado') return console.log(JSON.stringify(await drive.estado()));
    if (sub === 'desconectar') {
      const r = await drive.desconectar();
      return console.log(JSON.stringify({ ...r, nota: 'Se quitó el permiso de esta compu. El índice y las etiquetas quedan; para volver: "drive conectar".' }));
    }
    salir('Uso: drive conectar | drive estado | drive desconectar');
  },

  async actualizar() { await actualizar(); },
  // La usa el buscador abierto cuando los archivos de la skill cambiaron de versión (git pull, PR del equipo): se reabre con el
  // código nuevo en el mismo puerto y la ventana avisa "Se actualizó a la …".
  async reabrir() {
    const A = require('./motor/actualizacion.cjs');
    const de = String(opcion('de', '') || ''), ahora = entorno().version;
    if (de && de !== ahora) { const c = novedades(de); A.anotarHecha(de, ahora, (c[0] && c[0].cambios[0] || '').replace(/`/g, '')); }
    if (!estaPreparado()) await preparar();
    const puerto = await servidorVivo();
    if (puerto) { await cerrarServidor(puerto); process.env.BUSCAR_AL_INICIO = '1'; process.env.BUSCAR_PUERTO = String(puerto); await asegurarServidor(); }
    console.log(JSON.stringify({ reabierto: !!puerto, de: de || undefined, a: ahora }));
  },

  async version() { const A = require('./motor/actualizacion.cjs'), e = A.estado(); console.log(JSON.stringify({ version: e.version, instaladaCon: e.tipo, actualizarSola: e.sola, versionNueva: e.nueva || undefined, como: e.como, carpeta: __dirname, datos: U.HOME, notasDelEquipo: fs.existsSync(path.join(__dirname, A.NOTAS)) ? path.join(__dirname, A.NOTAS) : undefined })); },

  // inicio [estado] · inicio quitar · inicio poner: que arranque solo (o no) al entrar a la compu
  async inicio() {
    const sub = args.shift() || 'estado';
    const l = lugarInicio();
    if (!l) return console.log(JSON.stringify({ alIniciarSesion: false, nota: 'En este sistema no se configura solo. Se abre con "buscar abrir".' }));
    if (sub === 'quitar') {
      quitarInicio(true);
      return console.log(JSON.stringify({ alIniciarSesion: false, nota: 'Ya no arranca solo al entrar a la compu. Sigue abierto hasta que se apague la compu o se cierre con "buscar cerrar"; después se abre con doble clic en Buscar material. Para volver a ponerlo: "buscar inicio poner".' }));
    }
    if (sub === 'poner') {
      const f = ponerInicio(true);
      if (!f) salir('No pude dejarlo para que arranque solo. Revisá los permisos de ' + l.dir);
      return console.log(JSON.stringify({ alIniciarSesion: true, archivo: f, nota: 'Desde el próximo inicio de sesión arranca solo, sin abrir el navegador.' }));
    }
    if (sub !== 'estado') salir('Uso: inicio [estado] | inicio quitar | inicio poner');
    console.log(JSON.stringify({ alIniciarSesion: fs.existsSync(l.archivo), archivo: l.archivo, quitadoPorLaPersona: !!U.leerJson(MARCA_INICIO, {}).quitado || undefined }));
  },

  // Saca lo que el buscador dejó fuera de sus carpetas (arranque al iniciar sesión y acceso directo) y lo cierra.
  // No borra el índice ni la skill: dice dónde están para que la persona decida.
  async desinstalar() {
    const puerto = await servidorVivo();
    if (puerto) await cerrarServidor(puerto);
    const inicio = quitarInicio(false);
    let acceso = null;
    const dir = escritorio();
    if (dir) for (const n of ['Buscar material.app', 'Buscar material.cmd', 'buscar-material.sh']) {
      const f = path.join(dir, n);
      if (fs.existsSync(f)) { try { fs.rmSync(f, { recursive: true, force: true }); acceso = f; } catch {} }
    }
    console.log(JSON.stringify({ cerrado: true, inicioQuitado: inicio, accesoDirectoQuitado: acceso, quedan: { datos: U.HOME, skill: __dirname }, nota: 'Ya no arranca solo ni queda abierto. Para terminar de desinstalar, borrá esas dos carpetas: "datos" tiene el índice, las miniaturas y el modelo; las fotos originales y la carpeta de etiquetas compartida no se tocan.' }));
  },

  async cerrar() {
    const puerto = await servidorVivo();
    if (!puerto) return console.log(JSON.stringify({ cerrado: true, nota: 'No estaba abierto.' }));
    await cerrarServidor(puerto);
    console.log(JSON.stringify({ cerrado: true }));
  },

  async ayuda() {
    console.log('Comandos: preparar · abrir · biblioteca agregar "<carpeta>" [--nombre X] · drive conectar|estado|desconectar · biblioteca agregar drive --carpeta "<enlace de Drive>" [--nombre X] · biblioteca listar · biblioteca quitar <nombre> · indexar [--reintentar] · estado · buscar "<texto>" [--n 20 --cliente X --tipo foto|video --orientacion vertical|horizontal|cuadrada --desde AAAA-MM-DD --hasta AAAA-MM-DD --orden fecha] · duplicados · etiquetar <rutas> --agregar "a,b" [--quitar "c"] · marcar-usada <rutas> [--nota X] [--deshacer] · etiquetas listar · etiquetas compartir "<carpeta>" [--autor "Nombre"] | --dejar · etiquetas estado · etiquetas autor "<Nombre>" · etiquetas lista ver|agregar "a,b"|quitar "a,b" · etiquetas pasar "<de>" "<a>" · cliente asignar "<carpeta>" "<Cliente>" · cliente renombrar "<A>" "<B>" · actualizar [--desde-zip] · actualizar auto si|no · version · cerrar · inicio [estado|quitar|poner] · desinstalar');
  },
};

// "preparar" carga el modelo en este proceso: se lo deja terminar solo, porque un exit forzado hace abortar a onnxruntime
(comandos[comando] || comandos.ayuda)().then(() => { if (comando !== 'preparar') process.exit(0); }).catch(e => salir(String(e && e.message || e)));
