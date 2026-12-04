// Servidor local del buscador. Escucha solo en 127.0.0.1 y queda prendido: tras un rato sin uso suelta el modelo de la memoria
// (la próxima búsqueda lo vuelve a cargar) pero no se cierra, así una pestaña abierta de ayer sigue andando.
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const U = require('./util.cjs');
const indice = require('./indice.cjs');
const medios = require('./medios.cjs');
const modelo = require('./modelo.cjs');
const bibliotecas = require('./bibliotecas.cjs');
const indexador = require('./indexador.cjs');
const busqueda = require('./busqueda.cjs');
const etiquetas = require('./etiquetas.cjs');
const drive = require('./drive.cjs');
const actualizacion = require('./actualizacion.cjs');

const WEB = path.join(__dirname, '..', 'web', 'index.html');
const MIN_INACTIVO = Number(process.env.BUSCAR_INACTIVIDAD_MIN || 30);
const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' };

let puerto = 0;
let ultimoUso = Date.now();
let enReposo = false;    // el modelo se soltó por falta de uso: al volver a usarlo se revisa si hay material nuevo
let ocupado = 0;         // tareas de fondo que usan el modelo (ejemplos de la pantalla de inicio)

function json(res, codigo, dato) {
  const cuerpo = JSON.stringify(dato);
  res.writeHead(codigo, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(cuerpo) });
  res.end(cuerpo);
}
function error(res, codigo, mensaje) { json(res, codigo, { error: mensaje }); }

function leerCuerpo(req, max = 2e6) {
  return new Promise((resolve, reject) => {
    const partes = []; let n = 0;
    req.on('data', d => { n += d.length; if (n > max) { reject(new Error('Demasiado grande')); req.destroy(); } else partes.push(d); });
    req.on('end', () => resolve(Buffer.concat(partes)));
    req.on('error', reject);
  });
}

// Un archivo solo se sirve si está en el índice y su ruta real cae dentro de una biblioteca registrada.
function ubicar(id) {
  const r = indice.archivos.get(Number(id));
  if (!r) return null;
  const b = bibliotecas.porId(r.lib);
  if (!b) return null;
  if (bibliotecas.esDrive(b)) return { r, b, drive: true, existe: !!r.gid && drive.conectado(), abs: drive.enlaceArchivo(r.gid) };
  let abs;
  try { abs = bibliotecas.rutaAbsoluta(b, r.rel); } catch { return null; }
  let existe = false;
  try {
    const real = fs.realpathSync(abs);
    existe = bibliotecas.dentro(real, fs.realpathSync(b.ruta)) && fs.statSync(real).isFile();
  } catch {}
  return { r, b, abs, existe };
}

function enviarArchivo(req, res, ruta, tipo, cache) {
  let st;
  try { st = fs.statSync(ruta); } catch { res.writeHead(404); return res.end(); }
  const cab = { 'content-type': tipo, 'accept-ranges': 'bytes', 'cache-control': cache || 'no-cache' };
  const rango = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (rango && (rango[1] || rango[2])) {
    let ini = rango[1] ? +rango[1] : Math.max(0, st.size - +rango[2]);
    let fin = rango[1] && rango[2] ? Math.min(+rango[2], st.size - 1) : st.size - 1;
    if (ini > fin || ini >= st.size) { res.writeHead(416, { 'content-range': `bytes */${st.size}` }); return res.end(); }
    res.writeHead(206, { ...cab, 'content-range': `bytes ${ini}-${fin}/${st.size}`, 'content-length': fin - ini + 1 });
    return fs.createReadStream(ruta, { start: ini, end: fin }).on('error', () => res.destroy()).pipe(res);
  }
  res.writeHead(200, { ...cab, 'content-length': st.size });
  fs.createReadStream(ruta).on('error', () => res.destroy()).pipe(res);
}

// Un video de Drive se reproduce pidiéndole a Drive solo los pedazos que el reproductor va necesitando. No se guarda nada.
async function pasarDeDrive(req, res, u) {
  const ext = medios.extDe(u.r._nombre);
  if (!MIME[ext]) { res.writeHead(415); return res.end(); }
  try {
    const rango = /^bytes=\d*-\d*$/.test(req.headers.range || '') ? req.headers.range : null;
    const r = await drive.original(u.r.gid, rango);
    if (!r.ok) { res.writeHead(r.status === 416 ? 416 : 404); try { await r.body?.cancel(); } catch {} return res.end(); }
    const cab = { 'content-type': MIME[ext], 'accept-ranges': 'bytes', 'cache-control': 'no-store' };
    for (const k of ['content-length', 'content-range']) { const v = r.headers.get(k); if (v) cab[k] = v; }
    res.writeHead(r.status, cab);
    const { Readable } = require('stream');
    const flujo = Readable.fromWeb(r.body);
    req.on('close', () => flujo.destroy());
    flujo.on('error', () => res.destroy()).pipe(res);
  } catch { if (!res.headersSent) res.writeHead(502); res.end(); }
}

function lanzar(cmd, args, opciones) {
  try { const h = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: false, ...opciones }); h.on('error', () => {}); h.unref(); return true; }
  catch { return false; }
}
function mostrarEnCarpeta(abs) {
  if (U.ES_MAC) return lanzar('open', ['-R', abs]);
  if (U.ES_WIN) return lanzar('explorer.exe', [`/select,"${abs}"`], { windowsVerbatimArguments: true });
  return lanzar('xdg-open', [path.dirname(abs)]);
}
function abrirConPrograma(abs) {
  if (U.ES_MAC) return lanzar('open', [abs]);
  if (U.ES_WIN) return lanzar('explorer.exe', [`"${abs}"`], { windowsVerbatimArguments: true });
  return lanzar('xdg-open', [abs]);
}

// Diálogo del sistema para elegir carpeta. Si no se puede, la interfaz deja escribir la ruta a mano.
function comandoElegirCarpeta(titulo, sistema) {
  if (sistema === 'mac') return { cmd: '/usr/bin/osascript', args: ['-e', 'tell me to activate', '-e', `POSIX path of (choose folder with prompt ${JSON.stringify(titulo)})`] };
  if (sistema === 'win') {
    const ps = `Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = '${titulo.replace(/'/g, "''")}'; $d.ShowNewFolderButton = $true; if ($d.ShowDialog() -eq 'OK') { [Console]::OutputEncoding = [Text.Encoding]::UTF8; Write-Output $d.SelectedPath }`;
    return { cmd: 'powershell.exe', args: ['-NoProfile', '-STA', '-Command', ps] };
  }
  return null;
}
async function elegirCarpeta(titulo) {
  const c = process.env.BUSCAR_SIN_DIALOGO ? null : comandoElegirCarpeta(titulo, U.ES_MAC ? 'mac' : U.ES_WIN ? 'win' : '');
  if (!c) return { ruta: null, sinDialogo: true };
  const r = await medios.correr(c.cmd, c.args, { espera: 300000 });
  if (r.codigo === 0) return { ruta: r.out.trim().replace(/[\\/]$/, '') || null };
  return { ruta: null, sinDialogo: U.ES_MAC ? !/-128/.test(r.err) : true }; // -128: la persona canceló
}

async function exportar(ids, destino) {
  if (!destino || !path.isAbsolute(destino)) throw new Error('Hace falta la ruta completa de la carpeta de destino.');
  for (const b of bibliotecas.locales()) if (bibliotecas.dentro(path.resolve(destino), b.ruta)) throw new Error('Elegí una carpeta fuera de las bibliotecas, así las copias no se mezclan con los originales.');
  await fs.promises.mkdir(destino, { recursive: true });
  const copiadas = [], omitidas = [];
  for (const id of ids) {
    const u = ubicar(id);
    if (!u) continue;
    if (!u.existe) { omitidas.push({ nombre: u.r._nombre, motivo: bibliotecas.conectada(u.b) ? 'el archivo ya no está' : 'disco desconectado' }); continue; }
    const ext = path.extname(u.r._nombre), base = path.basename(u.r._nombre, ext);
    let n = 1, hecho = false;
    while (!hecho && n < 500) { // nunca pisa un archivo que ya esté en el destino
      const dest = path.join(destino, n === 1 ? base + ext : `${base} (${n})${ext}`);
      try {
        if (u.drive) await bajarDeDrive(u.r.gid, dest); // lo eligió la persona: acá sí se baja el original, solo a la carpeta de destino
        else await fs.promises.copyFile(u.abs, dest, fs.constants.COPYFILE_EXCL);
        copiadas.push(dest); hecho = true;
      }
      catch (e) { if (e.code === 'EEXIST') n++; else { omitidas.push({ nombre: u.r._nombre, motivo: e.code === 'ENOSPC' ? 'no hay espacio' : u.drive ? 'no se pudo bajar de Drive' : 'no se pudo copiar' }); break; } }
    }
  }
  return { destino, copiadas: copiadas.length, omitidas };
}

async function bajarDeDrive(gid, dest) {
  const fd = await fs.promises.open(dest, 'wx'); // falla con EEXIST si ya hay un archivo con ese nombre
  try {
    const r = await drive.original(gid);
    if (!r.ok) throw new Error('Drive respondió ' + r.status);
    for await (const parte of r.body) await fd.write(parte);
    await fd.close();
  } catch (e) { await fd.close().catch(() => {}); await fs.promises.rm(dest, { force: true }); throw e; }
}

function estadoDrive() { const d = drive.leer(); return d && d.refresh ? { conectado: true, email: d.email || '' } : { conectado: false }; }

function estadoGeneral() {
  const s = busqueda.resumen();
  const e = indexador.estado;
  return {
    version: indice.version, fotos: s.fotos, videos: s.videos, conError: s.conError, sinCuadros: s.sinCuadros,
    drive: estadoDrive(),
    bibliotecas: bibliotecas.todas().map(b => ({ id: b.id, uid: b.uid || '', nombre: b.nombre, ruta: b.ruta, ...(b.tipo === 'drive' ? { tipo: 'drive' } : {}), conectada: bibliotecas.conectada(b), ...(s.libs.get(b.id) || { fotos: 0, videos: 0 }) })),
    clientes: s.clientes, anios: s.anios,
    ffmpeg: !!medios.buscarFfmpeg(),
    indexado: { activo: e.activo, fase: e.fase, biblioteca: e.biblioteca, total: e.total, hechas: e.hechas, porSeg: e.porSeg, falta: e.falta, aviso: e.aviso, ultimo: e.ultimo },
    ejemplos: busqueda.ejemplosActuales(),
    sistema: U.ES_MAC ? 'mac' : U.ES_WIN ? 'win' : 'otro', sep: path.sep,
    carpetaSugerida: path.join(os.homedir(), 'Desktop', 'Selección ' + new Date().toISOString().slice(0, 10)),
    indiceBytes: indice.tamanoEnDisco(),
    etq: etiquetas.resumen(),
    actualizacion: actualizacion.estado(),
  };
}

const rutas = {
  'GET /api/estado': async (req, res) => { etiquetas.refrescar(); json(res, 200, estadoGeneral()); },

  // antes de buscar se mira (como mucho cada 2 s) si llegaron etiquetas de otra compu: es solo comparar tamaño y fecha de unos pocos archivos
  'POST /api/buscar': async (req, res, cuerpo) => { etiquetas.refrescar(2000); json(res, 200, await busqueda.buscar(cuerpo)); },

  'POST /api/imagen': async (req, res, _c, crudo) => {
    try {
      const t = await medios.tensorDeImagen(crudo);
      const [v] = await modelo.vectoresDeImagenes([t]);
      json(res, 200, { ref: busqueda.guardarImagen(v) });
    } catch { error(res, 400, 'No pude leer esa imagen. Probá con un JPG o PNG.'); }
  },

  'GET /api/duplicados': async (req, res) => {
    const g = busqueda.duplicados();
    json(res, 200, { grupos: g.slice(0, 400), total: g.length });
  },

  'GET /api/fallidos': async (req, res) => {
    const l = [];
    for (const r of indice.archivos.values()) if (r.err && l.length < 500) l.push({ ...busqueda.ficha(r, 0, null, 0) });
    json(res, 200, { items: l });
  },

  'POST /api/accion': async (req, res, c) => {
    const u = ubicar(c.id);
    if (!u) return error(res, 404, 'Ese archivo ya no está en el índice.');
    if (u.drive) { // en Drive: se abre en el navegador (el archivo o la carpeta donde está)
      const url = c.tipo === 'mostrar' ? drive.enlaceCarpeta(u.r.gp || u.b.carpeta) : u.abs;
      return process.env.BUSCAR_SIN_NAVEGADOR || abrirConPrograma(url) ? json(res, 200, { ok: true, url }) : error(res, 500, 'No pude abrir el navegador.');
    }
    if (!u.existe) return error(res, 200, bibliotecas.conectada(u.b) ? 'El archivo ya no está en esa carpeta. Actualizá la biblioteca.' : `El disco de "${u.b.nombre}" está desconectado.`);
    const ok = c.tipo === 'mostrar' ? mostrarEnCarpeta(u.abs) : c.tipo === 'abrir' ? abrirConPrograma(u.abs) : false;
    ok ? json(res, 200, { ok: true }) : error(res, 500, 'No pude abrirlo.');
  },

  'POST /api/elegir-carpeta': async (req, res, c) => json(res, 200, await elegirCarpeta(String(c.titulo || 'Elegí una carpeta').slice(0, 80))),

  'POST /api/exportar': async (req, res, c) => {
    try { json(res, 200, await exportar((c.ids || []).slice(0, 5000), c.destino)); }
    catch (e) { error(res, 400, e.message); }
  },

  'POST /api/bibliotecas': async (req, res, c) => {
    try {
      if (c.accion === 'agregar' && c.drive) {
        const id = drive.idDeCarpeta(c.drive);
        if (!id) throw new Error('No reconozco ese enlace. Pegá el enlace de la carpeta de Drive (el que empieza con https://drive.google.com/drive/folders/).');
        const info = await drive.carpeta(id);
        const b = bibliotecas.agregarDrive(info, c.nombre);
        try { b.subcarpetas = await drive.subcarpetasDe(info); bibliotecas.guardar(); } catch {}
        etiquetas.emparejar(); indexador.indexar({}).then(alTerminarIndexado);
        return json(res, 200, { ok: true, biblioteca: b });
      }
      if (c.accion === 'agregar') { const b = bibliotecas.agregar(c.ruta, c.nombre); etiquetas.emparejar(); indexador.indexar({}).then(alTerminarIndexado); return json(res, 200, { ok: true, biblioteca: b }); }
      if (c.accion === 'mover') { const b = bibliotecas.mover(c.id, c.ruta); etiquetas.emparejar(); indice.tocar(); indexador.indexar({}).then(alTerminarIndexado); return json(res, 200, { ok: true, biblioteca: b }); }
      if (c.accion === 'quitar') {
        if (indexador.estado.activo) return error(res, 409, 'Esperá a que termine el indexado para quitar una biblioteca.');
        indexador.quitarBiblioteca(c.id); bibliotecas.quitar(c.id); return json(res, 200, { ok: true });
      }
      error(res, 400, 'Acción desconocida');
    } catch (e) { error(res, 200, e.message); }
  },

  'POST /api/indexar': async (req, res, c) => {
    if (c.cancelar) { indexador.cancelar(); return json(res, 200, { ok: true }); }
    indexador.indexar({ reintentar: !!c.reintentar }).then(alTerminarIndexado);
    json(res, 200, { ok: true });
  },

  'POST /api/etiquetar': async (req, res, c) => {
    try { json(res, 200, { ok: true, n: etiquetas.etiquetar(c.ids || [], c.agregar || [], c.quitar || []) }); } catch (e) { error(res, 200, e.message); }
  },

  'POST /api/pasar-etiquetas': async (req, res, c) => {
    try { if (!bibliotecas.porId(c.de) || !bibliotecas.porId(c.a)) throw new Error('No encuentro esa biblioteca.'); json(res, 200, { ok: true, ...etiquetas.pasarEtiquetas(c.de, c.a) }); } catch (e) { error(res, 200, e.message); }
  },

  'POST /api/usar': async (req, res, c) => {
    try { json(res, 200, { ok: true, n: etiquetas.marcarUso(c.ids || [], !!c.usada, c.nota, /^\d{4}-\d\d-\d\d$/.test(c.fecha || '') ? c.fecha : undefined) }); } catch (e) { error(res, 200, e.message); }
  },

  'POST /api/cliente': async (req, res, c) => {
    try {
      if (c.accion === 'regla') {
        const b = bibliotecas.porId(c.lib); if (!b) throw new Error('No encuentro esa biblioteca.');
        etiquetas.fijarCliente(b.id, c.carpeta || '', c.quitar ? null : String(c.cliente || ''));
      } else if (c.accion === 'renombrar') {
        if (!String(c.a || '').trim()) throw new Error('Falta el nombre nuevo.');
        etiquetas.renombrarCliente(String(c.de), String(c.a));
      } else throw new Error('Acción desconocida');
      json(res, 200, { ok: true });
    } catch (e) { error(res, 200, e.message); }
  },

  // carpeta: dónde se guardan las etiquetas (la que el equipo sincroniza por git); dejar: de vuelta solo en esta compu
  'POST /api/etiquetas-ubicacion': async (req, res, c) => {
    try {
      if (c.autor != null && String(c.autor).trim()) etiquetas.fijarAutor(c.autor);
      if (c.dejar) etiquetas.mudar(null);
      else if (c.carpeta) etiquetas.mudar(String(c.carpeta));
      json(res, 200, { ok: true, carpeta: etiquetas.ubicacion(), etq: etiquetas.resumen() });
    } catch (e) { error(res, 200, e.message); }
  },

  // lista acordada de etiquetas del equipo
  'POST /api/lista': async (req, res, c) => {
    try { json(res, 200, { ok: true, ...etiquetas.cambiarLista(c.agregar || [], c.quitar || []) }); } catch (e) { error(res, 200, e.message); }
  },

  // De rutas completas a ids del índice, para etiquetar o marcar desde la línea de comandos
  'POST /api/por-rutas': async (req, res, c) => {
    const ids = [], faltan = [];
    let porGid = null;
    for (let ruta of (c.rutas || []).slice(0, 5000)) {
      let id = 0;
      const g = /drive\.google\.com\/(?:file\/d\/|open\?id=)([\w-]{10,})/.exec(String(ruta));
      if (g) { // archivos de Drive: por su enlace
        if (!porGid) { porGid = new Map(); for (const r of indice.archivos.values()) if (r.gid) porGid.set(r.gid, r.id); }
        id = porGid.get(g[1]) || 0;
        if (id) ids.push(id); else faltan.push(ruta);
        continue;
      }
      try { ruta = fs.realpathSync(ruta); } catch {}
      for (const b of bibliotecas.locales()) {
        if (!bibliotecas.dentro(ruta, b.ruta)) continue;
        id = indice.porClave.get(indice.clave(b.id, path.relative(b.ruta, ruta).split(path.sep).join('/'))) || 0;
        if (id) break;
      }
      if (id) ids.push(id); else faltan.push(ruta);
    }
    json(res, 200, { ids, faltan });
  },

  'POST /api/actualizacion': async (req, res) => { actualizacion.marcarVisto(); json(res, 200, { ok: true }); },
  'POST /api/cerrar': async (req, res) => { json(res, 200, { ok: true }); setTimeout(cerrar, 100); },
};

function calcularEjemplos() { ocupado++; return busqueda.calcularEjemplos().catch(() => {}).finally(() => { ocupado--; }); }
function alTerminarIndexado() {
  if (bibliotecas.todas().some(bibliotecas.esDrive)) etiquetas.emparejar(); // las subcarpetas de Drive se conocen al recorrer
  calcularEjemplos();
}
function revisarNovedades() {
  if (bibliotecas.todas().length && !process.env.BUSCAR_SIN_REVISAR) indexador.indexar({}).then(alTerminarIndexado);
  else calcularEjemplos();
}
// Deja el modelo de texto caliente para que la primera búsqueda no espere, y revisa si hay material nuevo.
function despertar() {
  enReposo = false;
  busqueda.ordenar({ q: 'foto' }).catch(e => console.error('No pude cargar el modelo de texto:', e.message));
  revisarNovedades();
}
// Sin uso un rato (y sin indexar): se suelta el modelo y lo que lo acompaña. El servidor sigue escuchando y pesa poco.
async function reposar() {
  if (enReposo || ocupado || indexador.estado.activo) return;
  enReposo = true;
  await modelo.liberar();
  await medios.cerrar();
  try { medios.sharp().cache(false); medios.sharp().cache(true); } catch {}
  if (global.gc) global.gc();
  console.log(new Date().toISOString(), 'Sin uso: modelo liberado de la memoria. Sigue abierto.');
}

async function atender(req, res) {
  const anfitrion = String(req.headers.host || '');
  if (anfitrion !== `127.0.0.1:${puerto}` && anfitrion !== `localhost:${puerto}`) { res.writeHead(403); return res.end(); }
  const url = new URL(req.url, 'http://127.0.0.1');
  const ruta = url.pathname;
  if (ruta === '/api/vivo') return json(res, 200, { vivo: true, pid: process.pid, modeloCargado: modelo.cargado() }); // respuesta inmediata: sirve para saber si ya hay un buscador abierto
  if (ruta !== '/api/estado') {
    ultimoUso = Date.now();
    if (enReposo && ruta !== '/api/cerrar' && ruta !== '/api/indexar') despertar();
  }

  if (req.method === 'GET' && (ruta === '/' || ruta === '/index.html')) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
    return res.end(fs.readFileSync(WEB));
  }

  let m;
  if (req.method === 'GET' && (m = /^\/mini\/(\d+)$/.exec(ruta))) {
    const t = url.searchParams.get('t');
    const f = medios.rutaMini(+m[1], t != null && /^\d+$/.test(t) ? +t : null);
    return enviarArchivo(req, res, f, 'image/webp', 'private, max-age=86400');
  }
  if (req.method === 'GET' && (m = /^\/original\/(\d+)$/.exec(ruta))) {
    const u = ubicar(m[1]);
    if (!u || !u.existe) { res.writeHead(404); return res.end(); }
    if (u.drive) return pasarDeDrive(req, res, u);
    const ext = medios.extDe(u.abs);
    if (!MIME[ext]) { res.writeHead(415); return res.end(); }
    return enviarArchivo(req, res, u.abs, MIME[ext]);
  }
  if (req.method === 'GET' && (m = /^\/vista\/(\d+)$/.exec(ruta))) { // HEIC, RAW, PSD y TIFF: se convierten al vuelo para la vista rápida
    const u = ubicar(m[1]);
    if (u && u.drive && u.existe) { // en Drive la vista grande es una miniatura grande que arma Drive: no se guarda
      try { const buf = await drive.bajarMini(u.r.gid, 1600); res.writeHead(200, { 'content-type': /^\x89PNG/.test(buf.subarray(0, 4).toString('latin1')) ? 'image/png' : 'image/jpeg', 'cache-control': 'private, max-age=600', 'content-length': buf.length }); return res.end(buf); }
      catch { res.writeHead(404); return res.end(); }
    }
    if (!u || !u.existe || u.r.tipo !== 'f') { res.writeHead(404); return res.end(); }
    try {
      const { img, limpiar } = await medios.abrirFoto(u.abs);
      try {
        const buf = await img.resize(2200, 2200, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 86 }).toBuffer();
        res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=600', 'content-length': buf.length });
        return res.end(buf);
      } finally { limpiar(); }
    } catch { res.writeHead(404); return res.end(); }
  }

  const manejador = rutas[req.method + ' ' + ruta];
  if (!manejador) { res.writeHead(404); return res.end(); }
  let cuerpo = {}, crudo = null;
  if (req.method === 'POST') {
    // Encabezado propio: una página de otro sitio no puede mandarlo sin permiso, así nadie más dispara acciones.
    if (req.headers['x-buscador'] !== '1') { res.writeHead(403); return res.end(); }
    try {
      crudo = await leerCuerpo(req, ruta === '/api/imagen' ? 40e6 : 2e6);
      if (ruta !== '/api/imagen') cuerpo = crudo.length ? JSON.parse(crudo.toString('utf8')) : {};
    } catch { return error(res, 400, 'Pedido inválido'); }
  }
  try { await manejador(req, res, cuerpo, crudo); }
  catch (e) { if (!res.headersSent) error(res, 500, String(e.message || e).slice(0, 300)); }
}

async function cerrar() {
  try { fs.rmSync(U.ARCHIVO_SERVIDOR, { force: true }); } catch {}
  indexador.cancelar();
  await medios.cerrar();
  // onnxruntime aborta con un error ruidoso si el proceso sale de forma normal con el modelo cargado; acá ya está todo guardado
  modelo.soltarObrero();
  try { process.kill(process.pid, 'SIGKILL'); } catch {} // en Windows equivale a terminar el proceso en seco
  process.exit(0);
}

function escuchar(servidor, p, intentos) {
  return new Promise((resolve, reject) => {
    const alFallar = e => {
      if (e.code === 'EADDRINUSE' && intentos > 1) resolve(escuchar(servidor, p + 1, intentos - 1));
      else reject(e);
    };
    servidor.once('error', alFallar);
    servidor.listen(p, '127.0.0.1', () => { servidor.removeListener('error', alFallar); resolve(p); });
  });
}

// Si ya hay un buscador abierto para esta carpeta de datos, este no arranca: nunca dos servidores sobre el mismo índice.
function yaHayOtro() {
  const s = U.leerJson(U.ARCHIVO_SERVIDOR, null);
  if (!s || !s.puerto || s.pid === process.pid) return Promise.resolve(false);
  let procesoVivo = false; try { process.kill(s.pid, 0); procesoVivo = true; } catch {}
  if (!procesoVivo) return Promise.resolve(false);
  return new Promise(resolve => { // el proceso existe: se le da tiempo de sobra para contestar, por si está ocupado indexando
    const req = http.get({ host: '127.0.0.1', port: s.puerto, path: '/api/vivo', timeout: 20000 }, res => { res.resume(); resolve(res.statusCode === 200); });
    req.on('timeout', () => { req.destroy(); resolve(false); }); req.on('error', () => resolve(false));
  });
}

async function iniciar() {
  U.asegurarCarpetas();
  if (await yaHayOtro()) { console.log('Ya hay un buscador abierto: este no arranca.'); process.exit(0); }
  try { fs.rmSync(U.TMP, { recursive: true, force: true }); fs.mkdirSync(U.TMP, { recursive: true }); } catch {}
  etiquetas.iniciar();
  indice.cargar();
  const servidor = http.createServer((req, res) => { atender(req, res).catch(() => { try { res.writeHead(500); res.end(); } catch {} }); });
  puerto = await escuchar(servidor, U.PUERTO, 20); // si 4517 está ocupado usa el siguiente libre; servidor.json dice cuál
  U.escribirJson(U.ARCHIVO_SERVIDOR, { pid: process.pid, puerto, inicio: Date.now() });
  console.log(`Buscador en http://127.0.0.1:${puerto}`);
  process.on('SIGINT', cerrar); process.on('SIGTERM', cerrar);
  // No se cierra por inactividad: solo suelta el modelo. "buscar cerrar" (o POST /api/cerrar) lo cierra de verdad.
  setInterval(() => {
    if (!enReposo && modelo.cargado() && Date.now() - ultimoUso > MIN_INACTIVO * 60000) reposar().catch(() => {});
  }, Math.min(20000, MIN_INACTIVO * 30000));
  // Al iniciar sesión arranca liviano: sin modelo y sin revisar. Lo hace la primera vez que alguien lo usa.
  // Mira una vez por día si hay versión nueva; si es un clon de git se actualiza sola cuando nadie la está usando.
  actualizacion.programar({ puerto, ocupado: quieto => ocupado > 0 || indexador.estado.activo || Date.now() - ultimoUso < quieto });
  if (process.env.BUSCAR_AL_INICIO) { enReposo = true; console.log(new Date().toISOString(), 'Arrancó al iniciar sesión, en reposo.'); }
  else despertar();
}

if (require.main === module) iniciar().catch(e => { console.error('No pude iniciar el buscador:', e.message); process.exit(1); });
module.exports = { comandoElegirCarpeta };
