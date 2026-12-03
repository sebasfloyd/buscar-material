// Prueba de las bibliotecas de Google Drive contra un Drive de mentira (servidor local que habla como la API de Drive).
// Recorre todo el flujo con el lanzador real: conectar, agregar la carpeta, indexar sin bajar originales, buscar,
// etiquetar, marcar "ya usada", cliente por carpeta, vista grande, video de a pedazos, cambios y borrados, desconectar.
// Usa el modelo y las herramientas de una instalación ya preparada (por defecto ~/.mente-ai/buscar-material), sin tocarla.
// Uso: node pruebas/drive.mjs [carpeta con material]   (sin carpeta, arma imágenes de colores)
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http'; import crypto from 'node:crypto'; import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
const BASE = process.env.BUSCAR_PRUEBA_BASE || path.join(os.homedir(), '.mente-ai', 'buscar-material');
const TRABAJO = path.join(os.tmpdir(), 'buscar drive prueba');
const HOME = path.join(TRABAJO, 'datos');
const PUERTO = 4700 + Math.floor(Math.random() * 200);
const fallas = [];
function comprobar(c, nombre, detalle = '') { if (c) console.log('  ok  ' + nombre); else { console.log('  FALLA  ' + nombre + ' ' + (typeof detalle === 'string' ? detalle : JSON.stringify(detalle))); fallas.push(nombre); } }

// ---------- material ----------
function png(r, g, b, w = 900, h = 600) { // PNG de un color, sin dependencias
  const fila = Buffer.alloc(1 + w * 3); for (let x = 0; x < w; x++) { fila[1 + x * 3] = r; fila[2 + x * 3] = g; fila[3 + x * 3] = b; }
  const crudo = Buffer.concat(Array.from({ length: h }, () => fila));
  const tabla = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = b => { let c = -1; for (const x of b) c = tabla[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const trozo = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), trozo('IHDR', ih), trozo('IDAT', zlib.deflateSync(crudo)), trozo('IEND', Buffer.alloc(0))]);
}
fs.rmSync(TRABAJO, { recursive: true, force: true }); fs.mkdirSync(HOME, { recursive: true });
let MATERIAL = process.argv[2];
if (!MATERIAL) {
  MATERIAL = path.join(TRABAJO, 'material');
  const colores = { rojo: [220, 30, 30], verde: [30, 180, 60], azul: [30, 60, 220], amarillo: [240, 220, 40] };
  let n = 0;
  for (const [cli, tonos] of [['Cliente Uno', ['rojo', 'verde']], ['Cliente Dos', ['azul', 'amarillo']]]) for (const t of tonos) {
    const d = path.join(MATERIAL, cli, 'Sesion ' + t); fs.mkdirSync(d, { recursive: true });
    for (let i = 0; i < 3; i++) fs.writeFileSync(path.join(d, `IMG_${++n}.png`), png(...colores[t].map(c => Math.max(0, c - i * 20))));
  }
  fs.writeFileSync(path.join(MATERIAL, 'Cliente Dos', 'Sesion azul', 'VID_azul.mp4'), crypto.randomBytes(3_000_000)); // bytes cualquiera: Drive "ya" tiene su miniatura
  fs.mkdirSync(path.join(MATERIAL, 'Cliente Uno', 'node_modules')); fs.writeFileSync(path.join(MATERIAL, 'Cliente Uno', 'node_modules', 'x.png'), png(1, 1, 1, 8, 8));
}

// ---------- Drive de mentira ----------
const archivos = new Map(); // id -> { id, name, mimeType, parents: [id], ruta?, md5, size, modifiedTime }
const nuevoId = () => crypto.randomBytes(12).toString('base64url').replace(/[^\w]/g, 'x');
const RAIZ_ID = nuevoId();
archivos.set(RAIZ_ID, { id: RAIZ_ID, name: 'Material Fabric', mimeType: 'application/vnd.google-apps.folder', parents: [] });
const md5De = f => crypto.createHash('md5').update(fs.readFileSync(f)).digest('hex');
function cargar(dir, padre) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const id = nuevoId(), r = path.join(dir, e.name);
    if (e.isDirectory()) { archivos.set(id, { id, name: e.name, mimeType: 'application/vnd.google-apps.folder', parents: [padre] }); cargar(r, id); continue; }
    const ext = path.extname(e.name).slice(1).toLowerCase();
    const mime = ext === 'mp4' ? 'video/mp4' : ext === 'png' ? 'image/png' : 'image/jpeg';
    archivos.set(id, { id, name: e.name, mimeType: mime, parents: [padre], ruta: r, md5: md5De(r), size: fs.statSync(r).size, modifiedTime: new Date(fs.statSync(r).mtimeMs).toISOString() });
  }
}
cargar(MATERIAL, RAIZ_ID);
// un documento de Google y un atajo: no tienen que entrar
archivos.set(nuevoId(), { id: 'doc1xxxxxxxx', name: 'Brief', mimeType: 'application/vnd.google-apps.document', parents: [RAIZ_ID] });
archivos.set('atajo1xxxxxx', { id: 'atajo1xxxxxx', name: 'Atajo', mimeType: 'application/vnd.google-apps.shortcut', parents: [RAIZ_ID] });

const cuenta = { media: 0, bytesMedia: 0, minis: 0, listados: 0, sinAuth: 0 };
let tokenActual = 'acceso-1', refrescos = 0, revocado = false, codigoPedido = null;
const drive = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  const json = (c, d) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(JSON.stringify(d)); };
  if (u.pathname === '/auth') { codigoPedido = u.searchParams; res.writeHead(302, { location: u.searchParams.get('redirect_uri') + '/?' + new URLSearchParams({ code: 'codigo-1', state: u.searchParams.get('state') }) }); return res.end(); }
  if (u.pathname === '/token') {
    const p = new URLSearchParams(await new Promise(r => { let b = ''; req.on('data', d => b += d); req.on('end', () => r(b)); }));
    if (p.get('grant_type') === 'authorization_code') {
      const v = p.get('code_verifier'), desafio = crypto.createHash('sha256').update(v || '').digest('base64url');
      if (p.get('code') !== 'codigo-1' || desafio !== codigoPedido.get('code_challenge')) return json(400, { error: 'invalid_grant' });
      return json(200, { access_token: tokenActual, refresh_token: 'refresco-1', expires_in: 3599, scope: 'https://www.googleapis.com/auth/drive.readonly' });
    }
    if (revocado || p.get('refresh_token') !== 'refresco-1') return json(400, { error: 'invalid_grant' });
    refrescos++; tokenActual = 'acceso-' + (refrescos + 1); return json(200, { access_token: tokenActual, expires_in: 3599 });
  }
  if (u.pathname === '/revoke') { revocado = true; return json(200, {}); }
  if (req.headers.authorization !== 'Bearer ' + tokenActual) { cuenta.sinAuth++; return json(401, { error: { message: 'Invalid Credentials' } }); }
  let m;
  if ((m = /^\/mini\/([\w-]+)=s(\d+)$/.exec(u.pathname))) { // miniatura: una imagen chica hecha a partir del original
    const f = archivos.get(m[1]); if (!f) { res.writeHead(404); return res.end(); }
    cuenta.minis++;
    const buf = f.mimeType.startsWith('image/') && f.name.endsWith('.jpg') ? fs.readFileSync(f.ruta) : png(30, 60, 200, 320, 180);
    res.writeHead(200, { 'content-type': 'image/png' }); return res.end(buf);
  }
  if (u.pathname === '/drive/v3/about') return json(200, { user: { emailAddress: 'prueba@ejemplo.com', displayName: 'Prueba' } });
  if ((m = /^\/drive\/v3\/files\/([\w-]+)$/.exec(u.pathname))) {
    const f = archivos.get(m[1]); if (!f) return json(404, { error: { message: 'File not found' } });
    if (u.searchParams.get('alt') === 'media') {
      cuenta.media++;
      const buf = fs.readFileSync(f.ruta); const rg = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
      if (rg) { const a = +rg[1], b = Math.min(rg[2] ? +rg[2] : buf.length - 1, buf.length - 1); cuenta.bytesMedia += b - a + 1; res.writeHead(206, { 'content-type': f.mimeType, 'content-length': b - a + 1, 'content-range': `bytes ${a}-${b}/${buf.length}` }); return res.end(buf.subarray(a, b + 1)); }
      cuenta.bytesMedia += buf.length; res.writeHead(200, { 'content-type': f.mimeType, 'content-length': buf.length }); return res.end(buf);
    }
    return json(200, { ...f, ruta: undefined, thumbnailLink: f.ruta ? `http://127.0.0.1:${drive.address().port}/mini/${f.id}=s220` : undefined, hasThumbnail: !!f.ruta });
  }
  if (u.pathname === '/drive/v3/files') {
    cuenta.listados++;
    const padre = /'([\w-]+)' in parents/.exec(u.searchParams.get('q'))[1];
    const soloCarpetas = /mimeType = 'application\/vnd.google-apps.folder'/.test(u.searchParams.get('q'));
    const todos = [...archivos.values()].filter(f => f.parents.includes(padre) && (!soloCarpetas || f.mimeType.endsWith('folder'))).sort((a, b) => a.name.localeCompare(b.name));
    const desde = +(u.searchParams.get('pageToken') || 0), n = Math.min(+u.searchParams.get('pageSize') || 100, 5); // páginas chicas a propósito
    const pag = todos.slice(desde, desde + n).map(f => ({ ...f, ruta: undefined, parents: undefined, md5: undefined, md5Checksum: f.md5, size: f.size == null ? undefined : String(f.size), ...(f.ruta ? { hasThumbnail: true, thumbnailLink: `http://127.0.0.1:${drive.address().port}/mini/${f.id}=s220`, imageMediaMetadata: f.mimeType.startsWith('image') ? { width: 900, height: 600, time: '2024:05:01 12:00:00' } : undefined, videoMediaMetadata: f.mimeType.startsWith('video') ? { width: 1280, height: 720, durationMillis: '5000' } : undefined } : {}) }));
    return json(200, { files: pag, ...(desde + n < todos.length ? { nextPageToken: String(desde + n) } : {}) });
  }
  res.writeHead(404); res.end();
});
await new Promise(r => drive.listen(0, '127.0.0.1', r));
const DP = drive.address().port;

// ---------- instalación de prueba que usa el modelo de la instalación base ----------
for (const d of ['node_modules', 'modelos']) fs.symlinkSync(path.join(BASE, d), path.join(HOME, d), WIN ? 'junction' : 'dir');
for (const f of ['preparado.json', 'package.json']) fs.copyFileSync(path.join(BASE, f), path.join(HOME, f));
const ENV = {
  ...process.env, BUSCAR_MATERIAL_HOME: HOME, BUSCAR_PUERTO: String(PUERTO), BUSCAR_SIN_NAVEGADOR: '1', BUSCAR_DIR_INICIO: path.join(TRABAJO, 'inicio'), BUSCAR_ESCRITORIO: path.join(TRABAJO, 'escritorio'),
  BUSCAR_DRIVE_CLIENTE: 'cliente-de-prueba|secreto', BUSCAR_DRIVE_API: `http://127.0.0.1:${DP}/drive/v3`, BUSCAR_DRIVE_URL_TOKEN: `http://127.0.0.1:${DP}/token`,
  BUSCAR_DRIVE_URL_AUTORIZAR: `http://127.0.0.1:${DP}/auth`, BUSCAR_DRIVE_URL_REVOCAR: `http://127.0.0.1:${DP}/revoke`, BUSCAR_INACTIVIDAD_MIN: '600',
};
fs.mkdirSync(ENV.BUSCAR_ESCRITORIO, { recursive: true });
const comillas = a => WIN ? `"${String(a).replace(/"/g, '""')}"` : `'${String(a).replace(/'/g, `'\\''`)}'`;
const linea = (...a) => (WIN ? comillas(path.join(RAIZ, 'buscar.cmd')) : 'sh ' + comillas(path.join(RAIZ, 'buscar.sh'))) + ' ' + a.map(comillas).join(' ');
// asíncrono a propósito: el Drive de mentira corre en este mismo proceso y tiene que poder contestar mientras tanto
function buscar(...a) {
  return new Promise(ok => {
    const h = spawn(linea(...a), { shell: true, env: ENV, windowsHide: true });
    let out = '', err = '';
    h.stdout.on('data', d => out += d); h.stderr.on('data', d => err += d);
    h.on('close', codigo => {
      const l = out.trim().split(/\r?\n/).filter(x => x.startsWith('{') || x.startsWith('[')).pop();
      let j = null; try { j = JSON.parse(l); } catch {}
      ok({ j, codigo, err, out });
    });
  });
}
const servidor = () => JSON.parse(fs.readFileSync(path.join(HOME, 'servidor.json'), 'utf8')).puerto;
const pedir = (ruta, op = {}) => fetch(`http://127.0.0.1:${servidor()}${ruta}`, op);

try {
  console.log('Drive de mentira en el puerto ' + DP);
  let r = await buscar('drive', 'estado');
  comprobar(r.j && r.j.conectado === false, 'sin conectar al empezar', r.out + r.err);
  r = await buscar('biblioteca', 'agregar', 'drive', '--carpeta', 'https://drive.google.com/drive/folders/' + RAIZ_ID);
  comprobar(r.codigo !== 0 && /drive conectar/.test(r.err), 'pide conectar antes de agregar', r.err);

  // conectar: el CLI imprime el enlace; acá se "abre" siguiendo la redirección hasta el puerto local
  const hijo = spawn(linea('drive', 'conectar'), { shell: true, env: ENV, windowsHide: true });
  let err = '', out = '';
  hijo.stdout.on('data', d => out += d);
  const enlace = await new Promise((ok, mal) => { const t = setTimeout(() => mal(new Error('el CLI no mostró el enlace: ' + err)), 30000); hijo.stderr.on('data', d => { err += d; const m = /(http:\/\/127\.0\.0\.1:\d+\/auth\?\S+)/.exec(err); if (m) { clearTimeout(t); ok(m[1]); } }); });
  const p = new URL(enlace).searchParams;
  comprobar(p.get('scope') === 'https://www.googleapis.com/auth/drive.readonly' && p.get('code_challenge_method') === 'S256' && p.get('access_type') === 'offline' && /^http:\/\/127\.0\.0\.1:\d+$/.test(p.get('redirect_uri')), 'pide solo lectura, con PKCE y vuelta a 127.0.0.1');
  const vuelta = await fetch(enlace); // sigue la redirección al servidor local del CLI
  comprobar(/Drive conectado/.test(await vuelta.text()), 'la pestaña dice que quedó conectado');
  await new Promise(ok => hijo.on('close', ok));
  const con = JSON.parse(out.trim().split(/\r?\n/).pop());
  comprobar(con.conectado && con.email === 'prueba@ejemplo.com', 'drive conectar', out + err);
  const cred = fs.readFileSync(path.join(HOME, 'drive.json'), 'utf8');
  comprobar(/refresco-1/.test(cred) && !fs.readdirSync(RAIZ).some(f => f === 'drive.json'), 'el token queda en la carpeta de datos, no en la skill');
  if (!WIN) comprobar((fs.statSync(path.join(HOME, 'drive.json')).mode & 0o077) === 0, 'drive.json solo lo lee esta persona');

  r = await buscar('biblioteca', 'agregar', 'drive', '--carpeta', 'https://drive.google.com/drive/u/0/folders/' + RAIZ_ID + '?usp=sharing', '--nombre', 'Fabric');
  comprobar(r.j && r.j.agregada && r.j.agregada.nombre === 'Fabric' && r.j.agregada.subcarpetas.length >= 2, 'agrega la carpeta de Drive por su enlace', r.out + r.err);
  r = await buscar('indexar');
  const total = [...archivos.values()].filter(f => f.ruta && !f.ruta.includes('node_modules')).length;
  comprobar(r.j && r.j.fotos + r.j.videos === total, `indexa los ${total} archivos de Drive`, r.j);
  comprobar(cuenta.media === 0, 'indexar no bajó ningún original', cuenta);
  comprobar(cuenta.minis >= total, 'bajó las miniaturas', cuenta);
  comprobar(r.j && r.j.sinMiniatura === 0, 'todas con miniatura', r.j);

  r = await buscar('buscar', '', '--n', '50');
  const res = (r.j && r.j.resultados) || [];
  comprobar(res.length === total && res.every(x => /^https:\/\/drive\.google\.com\/file\/d\/[\w-]+\/view$/.test(x.ruta) && x.lugar && x.lugar.startsWith('Fabric / ')), 'los resultados traen enlace de Drive y lugar', { n: res.length, primero: res[0], err: r.err });
  comprobar(res.every(x => /^Cliente /.test(x.cliente || '')), 'cliente por subcarpeta de primer nivel', res.map(x => x.cliente));
  const video = res.find(x => x.lugar.endsWith('.mp4'));
  const unaFoto = res.find(x => !x.lugar.endsWith('.mp4'));

  r = await buscar('etiquetar', unaFoto.ruta, '--agregar', 'portada,aprobada');
  comprobar(r.j && r.j.etiquetadas === 1, 'etiquetar por enlace', r.out + r.err);
  r = await buscar('etiquetar', unaFoto.ruta, '--agregar', 'Edición Umami');
  r = await buscar('buscar', '  EDICION   umami ', '--n', '50');
  comprobar(r.j && r.j.resultados.length === 1 && r.j.resultados[0].ruta === unaFoto.ruta, 'escribir el nombre exacto de una etiqueta muestra solo lo etiquetado así (sin tildes ni mayúsculas)', r.j && r.j.resultados.map(x => x.lugar));
  r = await buscar('marcar-usada', unaFoto.ruta, '--nota', 'Instagram');
  comprobar(r.j && r.j.marcadas === 1, 'marcar "ya usada" por enlace', r.out + r.err);
  r = await buscar('buscar', '', '--etiqueta', 'portada');
  comprobar(r.j && r.j.resultados.length === 1 && r.j.resultados[0].usada && r.j.resultados[0].etiquetas.includes('aprobada'), 'filtra por etiqueta y muestra "usada"', r.j);
  const ev = fs.readdirSync(path.join(HOME, 'etiquetas', 'eventos')).map(f => fs.readFileSync(path.join(HOME, 'etiquetas', 'eventos', f), 'utf8')).join('');
  const md5 = [...archivos.values()].find(f => unaFoto.ruta.includes(f.id)).md5;
  comprobar(ev.includes('"h":"m' + md5.slice(0, 19) + '"'), 'la etiqueta queda atada al md5 de Drive (vale en todas las compus)', { md5, ev: ev.slice(0, 600) });

  const sub = fs.readdirSync(MATERIAL).sort().pop();
  r = await buscar('cliente', 'asignar', 'Fabric/' + sub, 'Marca Azul');
  comprobar(r.j && r.j.cliente === 'Marca Azul' && r.j.carpeta === sub, 'cliente asignar en Drive', r.out + r.err);
  r = await buscar('buscar', '', '--cliente', 'Marca Azul', '--n', '50');
  comprobar(r.j && r.j.resultados.length > 0 && r.j.resultados.every(x => x.lugar.includes(sub)), 'la regla de cliente aplica', { n: r.j && r.j.resultados.length, cliente: (await buscar('cliente')).j, bibs: (await buscar('biblioteca', 'listar')).j });

  // una biblioteca local sigue andando igual, y sus etiquetas pasan a la de Drive (la copia de Drive para escritorio)
  r = await buscar('biblioteca', 'agregar', MATERIAL, '--nombre', 'Copia local');
  comprobar(r.j && r.j.agregada, 'agrega una biblioteca local al lado', r.out + r.err);
  r = await buscar('indexar');
  comprobar(r.j && r.j.fotos + r.j.videos >= total * 2 - 1, 'indexa la local también', r.j);
  r = await buscar('buscar', '', '--biblioteca', 'Copia local', '--n', '50');
  const locales = (r.j && r.j.resultados) || [];
  comprobar(locales.length >= total - 1 && locales.every(x => fs.existsSync(x.ruta) && !x.lugar), 'la local devuelve rutas de archivos', locales[0]);
  const loc = locales.find(x => x.ruta.endsWith('.png') || x.ruta.endsWith('.jpg'));
  r = await buscar('etiquetar', loc.ruta, '--agregar', 'de antes');
  comprobar(r.j && r.j.etiquetadas === 1, 'etiquetar un archivo local', r.out + r.err);
  r = await buscar('etiquetas', 'pasar', 'Copia local', 'Fabric');
  comprobar(r.j && r.j.archivosConEtiquetasPasadas === 1, 'etiquetas pasar de la local a Drive', r.out + r.err);
  r = await buscar('buscar', '', '--etiqueta', 'de antes', '--n', '10');
  comprobar(r.j && r.j.resultados.length === 2 && r.j.resultados.some(x => x.lugar) && r.j.resultados.some(x => !x.lugar), 'la etiqueta está en la local y en Drive', r.j);
  r = await buscar('biblioteca', 'quitar', 'Copia local');
  comprobar(r.j && r.j.quitada === 'Copia local' && fs.existsSync(loc.ruta), 'quitar la local no toca los archivos');

  // web: vista grande, video de a pedazos, abrir
  const est = await (await pedir('/api/estado')).json();
  comprobar(est.drive && est.drive.conectado && est.bibliotecas.some(b => b.tipo === 'drive' && b.conectada), 'el estado muestra Drive conectado');
  const items = (await (await pedir('/api/buscar', { method: 'POST', headers: { 'x-buscador': '1', 'content-type': 'application/json' }, body: JSON.stringify({ q: '', limite: 100 }) })).json()).items;
  const iv = items.find(x => x.n.endsWith('.mp4')), ifo = items.find(x => !x.n.endsWith('.mp4'));
  comprobar(iv.g && ifo.g, 'las fichas traen el id de Drive');
  const antes = cuenta.media;
  let x = await pedir('/vista/' + ifo.id);
  comprobar(x.status === 200 && /image\//.test(x.headers.get('content-type')) && (await x.arrayBuffer()).byteLength > 100, 'vista grande desde la miniatura de Drive');
  comprobar(cuenta.media === antes, 'la vista grande no baja el original');
  x = await pedir('/original/' + iv.id, { headers: { range: 'bytes=0-1023' } });
  comprobar(x.status === 206 && (await x.arrayBuffer()).byteLength === 1024, 'el video se pide de a pedazos', x.status);
  x = await pedir('/mini/' + ifo.id);
  comprobar(x.status === 200, 'miniatura de la grilla');

  // cambios en Drive: uno modificado, uno borrado, uno nuevo
  const [cambia, borra] = [...archivos.values()].filter(f => f.ruta && f.name.endsWith('.png') || f.ruta && f.name.endsWith('.jpg'));
  cambia.md5 = 'f'.repeat(32); cambia.modifiedTime = new Date().toISOString(); cambia.size += 1;
  archivos.delete(borra.id);
  const nid = nuevoId(); archivos.set(nid, { ...cambia, id: nid, name: 'NUEVA.png', md5: 'e'.repeat(32) });
  const minisAntes = cuenta.minis;
  r = await buscar('indexar');
  const u = r.j && r.j.ultimo;
  comprobar(u && u.nuevas === 1 && u.modificadas === 1 && u.borradas === 1, 'cambios en Drive: 1 nueva, 1 modificada, 1 borrada', u);
  comprobar(cuenta.minis - minisAntes === 2, 'solo bajó las miniaturas de lo que cambió', cuenta.minis - minisAntes);
  r = await buscar('indexar');
  comprobar(r.j && r.j.ultimo && r.j.ultimo.procesadas === 2, 'otra pasada sin cambios no reprocesa nada (deja el resumen anterior)', r.j && r.j.ultimo);

  // token vencido: se renueva solo
  tokenActual = 'acceso-forzado-vencido';
  r = await buscar('drive', 'estado');
  comprobar(r.j && r.j.conectado && r.j.email === 'prueba@ejemplo.com', 'renueva el acceso solo cuando vence', r.out + r.err);

  // nada de originales en la carpeta de datos
  const peso = d => { let t = 0; for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (['node_modules', 'modelos'].includes(e.name)) continue; const q = path.join(d, e.name); t += e.isDirectory() ? peso(q) : fs.statSync(q).size; } return t; };
  const original = [...archivos.values()].reduce((t, f) => t + (f.size || 0), 0);
  const ocupa = peso(HOME);
  console.log(`  datos del buscador: ${(ocupa / 1024).toFixed(0)} KB · material en Drive: ${(original / 1024).toFixed(0)} KB`);
  comprobar(ocupa < original / 2, 'la carpeta de datos ocupa mucho menos que el material');

  if (process.env.BUSCAR_PRUEBA_PAUSA) { // para mirar la ventana a mano: sigue cuando se borra ese archivo
    fs.writeFileSync(process.env.BUSCAR_PRUEBA_PAUSA, JSON.stringify({ url: `http://127.0.0.1:${servidor()}/` }));
    while (fs.existsSync(process.env.BUSCAR_PRUEBA_PAUSA)) await new Promise(x => setTimeout(x, 500));
  }
  r = await buscar('drive', 'desconectar');
  comprobar(r.j && r.j.desconectado && revocado && !fs.existsSync(path.join(HOME, 'drive.json')), 'desconectar revoca y borra el token');
  r = await buscar('buscar', '', '--n', '3');
  comprobar(r.j && r.j.resultados.length === 3 && r.j.resultados.every(x => x.driveSinConectar), 'sin conexión sigue buscando y avisa', r.j);
} catch (e) { comprobar(false, 'la prueba terminó por un error', String(e.stack || e)); }
finally {
  await buscar('cerrar');
  drive.close();
}
console.log(fallas.length ? `drive: ${fallas.length} fallas` : 'drive: todo bien');
process.exit(fallas.length ? 1 : 0);
