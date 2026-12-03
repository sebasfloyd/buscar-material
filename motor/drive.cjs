// Google Drive como biblioteca, sin bajar los originales. Solo lectura.
// - Conectar: OAuth de Google para apps de escritorio (PKCE + redirección a 127.0.0.1). El permiso es "ver los archivos de
//   Drive" (drive.readonly). El token de actualización se guarda en la carpeta de datos (drive.json), nunca en la skill.
// - Indexar: recorre la carpeta con la API (nombres, tamaños, fechas, huella md5) y baja solo la miniatura que arma Drive.
// - Ver: la vista grande es una miniatura grande de Drive; los videos se reproducen de a pedazos, sin guardarlos.
// Todo con fetch de Node: no hace falta Google Drive para escritorio ni ninguna dependencia nueva.
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const U = require('./util.cjs');

// Cliente OAuth "app de escritorio" del proyecto "Buscar material". En este tipo de cliente el id y el "secreto" no son
// secretos (Google lo documenta así): van en el código. Se pueden reemplazar con BUSCAR_DRIVE_CLIENTE="id|secreto" o con
// "driveCliente": { "id", "secreto" } en config.json.
const CLIENTE_ID = '361753425120-urqqlmeu5v0mee2ek3ss6990ll0vb051.apps.googleusercontent.com';
const CLIENTE_SECRETO = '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';

const ALCANCE = 'https://www.googleapis.com/auth/drive.readonly';
const API = process.env.BUSCAR_DRIVE_API || 'https://www.googleapis.com/drive/v3';
const URL_TOKEN = process.env.BUSCAR_DRIVE_URL_TOKEN || 'https://oauth2.googleapis.com/token';
const URL_AUTORIZAR = process.env.BUSCAR_DRIVE_URL_AUTORIZAR || 'https://accounts.google.com/o/oauth2/v2/auth';
const URL_REVOCAR = process.env.BUSCAR_DRIVE_URL_REVOCAR || 'https://oauth2.googleapis.com/revoke';
const ARCHIVO = path.join(U.HOME, 'drive.json');
const CARPETA = 'application/vnd.google-apps.folder';
const ATAJO = 'application/vnd.google-apps.shortcut';
const CAMPOS = 'id,name,mimeType,md5Checksum,size,modifiedTime,createdTime,hasThumbnail,thumbnailLink,thumbnailVersion,imageMediaMetadata(width,height,rotation,time),videoMediaMetadata(width,height,durationMillis)';

function cliente() {
  const e = process.env.BUSCAR_DRIVE_CLIENTE;
  if (e && e.includes('|')) { const [id, secreto] = e.split('|'); return { id, secreto }; }
  const c = U.leerJson(U.ARCHIVO_CONFIG, {}).driveCliente;
  if (c && c.id) return { id: c.id, secreto: c.secreto || '' };
  return { id: CLIENTE_ID, secreto: CLIENTE_SECRETO };
}

// ---------- credenciales ----------
let cache = null; // { firma, datos }
function leer() {
  let firma = '';
  try { const s = fs.statSync(ARCHIVO); firma = s.mtimeMs + ':' + s.size; } catch { cache = null; return null; }
  if (!cache || cache.firma !== firma) cache = { firma, datos: U.leerJson(ARCHIVO, null) };
  return cache.datos;
}
function guardar(datos) {
  fs.mkdirSync(U.HOME, { recursive: true });
  const tmp = ARCHIVO + '.tmp' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(datos, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, ARCHIVO);
  try { fs.chmodSync(ARCHIVO, 0o600); } catch {}
  cache = null;
}
function conectado() { const d = leer(); return !!(d && d.refresh); }

class ErrorDrive extends Error { constructor(m, codigo) { super(m); this.codigo = codigo; } }
const DESCONECTADO = 'Google Drive no está conectado en esta compu. Corré "buscar drive conectar".';

let acceso = null; // { token, vence, refresh }
let pidiendo = null;
async function token() {
  const d = leer();
  if (!d || !d.refresh) throw new ErrorDrive(DESCONECTADO, 'desconectado');
  if (acceso && acceso.refresh === d.refresh && Date.now() < acceso.vence - 60000) return acceso.token;
  if (pidiendo) return pidiendo;
  pidiendo = (async () => {
    const c = cliente();
    const r = await pedirConReintentos(URL_TOKEN, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: c.id, client_secret: c.secreto, refresh_token: d.refresh, grant_type: 'refresh_token' }).toString() });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (j.error === 'invalid_grant') throw new ErrorDrive('Google Drive se desconectó (se quitó el permiso o venció). Corré "buscar drive conectar" de nuevo.', 'desconectado');
      throw new ErrorDrive('Google no respondió al renovar el acceso: ' + (j.error_description || j.error || r.status), 'red');
    }
    acceso = { token: j.access_token, vence: Date.now() + (j.expires_in || 3600) * 1000, refresh: d.refresh };
    return acceso.token;
  })();
  try { return await pidiendo; } finally { pidiendo = null; }
}

const dormir = ms => new Promise(r => setTimeout(r, ms));
// 429 y 5xx: se reintenta con espera creciente (Drive pide eso cuando se le piden muchas cosas juntas)
async function pedirConReintentos(url, op = {}, intentos = 6) {
  let ultimo;
  for (let i = 0; i < intentos; i++) {
    try {
      const r = await fetch(url, { ...op, signal: AbortSignal.timeout(op.espera || 60000) });
      if (r.status !== 429 && r.status < 500) return r;
      ultimo = new ErrorDrive('Drive respondió ' + r.status, 'red');
      try { await r.body?.cancel(); } catch {}
    } catch (e) { ultimo = e; }
    await dormir(Math.min(30000, 800 * 2 ** i + Math.random() * 500));
  }
  throw ultimo instanceof ErrorDrive ? ultimo : new ErrorDrive('No hay conexión con Google Drive.', 'red');
}

// Pedido autenticado. 403 por cuota también se reintenta.
async function pedir(url, op = {}) {
  for (let i = 0; i < 6; i++) {
    const r = await pedirConReintentos(url, { ...op, headers: { ...(op.headers || {}), authorization: 'Bearer ' + await token() } });
    if (r.status === 401 && i === 0) { acceso = null; continue; }
    if (r.status === 403) {
      const t = await r.clone().text().catch(() => '');
      if (/rateLimitExceeded|userRateLimitExceeded/.test(t)) { await dormir(2000 * 2 ** i); continue; }
    }
    return r;
  }
  throw new ErrorDrive('Drive está limitando los pedidos. Probá en unos minutos.', 'red');
}

async function api(ruta, params = {}) {
  const r = await pedir(API + ruta + '?' + new URLSearchParams(params));
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const m = (j.error && j.error.message) || ('Drive respondió ' + r.status);
    throw new ErrorDrive(r.status === 404 ? 'No encuentro esa carpeta en Drive, o esta cuenta no tiene acceso.' : m, r.status === 404 ? 'no-esta' : 'api');
  }
  return j;
}

// ---------- conectar ----------
function abrirNavegador(url) {
  const { spawn } = require('child_process');
  const [cmd, a, o] = U.ES_MAC ? ['open', [url], {}] : U.ES_WIN ? ['rundll32', ['url.dll,FileProtocolHandler', url], {}] : ['xdg-open', [url], {}];
  try { const h = spawn(cmd, a, { detached: true, stdio: 'ignore', windowsHide: true, ...o }); h.on('error', () => {}); h.unref(); } catch {}
}
const b64url = b => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const PAGINA = (titulo, texto) => `<!doctype html><meta charset="utf-8"><title>Buscar material</title><body style="font:16px -apple-system,Segoe UI,sans-serif;display:grid;place-items:center;height:90vh;color:#1d1d1f"><div style="max-width:420px;text-align:center"><h2>${titulo}</h2><p>${texto}</p></div>`;

// Abre el navegador para que la persona elija su cuenta y da permiso de solo lectura. Devuelve { email }.
// alAbrir(url) se llama con el enlace, por si el navegador no se abre solo.
async function conectar({ alAbrir, espera = 300000, sinNavegador = false } = {}) {
  const c = cliente();
  if (!c.id) throw new ErrorDrive('Falta el cliente de Google de esta versión del buscador.', 'sin-cliente');
  const verificador = b64url(crypto.randomBytes(48));
  const desafio = b64url(crypto.createHash('sha256').update(verificador).digest());
  const estado = b64url(crypto.randomBytes(16));
  let resolver, rechazar;
  const listo = new Promise((a, b) => { resolver = a; rechazar = b; });
  const servidor = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname !== '/') { res.writeHead(404); return res.end(); }
    const p = u.searchParams;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    if (p.get('state') !== estado) { res.end(PAGINA('Algo no coincide', 'Volvé a pedir la conexión desde la Mente.')); return; }
    if (p.get('error')) { res.end(PAGINA('No se conectó', 'No se dio el permiso. Podés cerrar esta pestaña.')); rechazar(new ErrorDrive(p.get('error') === 'access_denied' ? 'No se dio el permiso para ver Drive.' : 'Google devolvió: ' + p.get('error'), 'cancelado')); return; }
    res.end(PAGINA('Listo, Drive conectado', 'Ya podés cerrar esta pestaña y volver a la Mente.'));
    resolver(p.get('code'));
  });
  await new Promise((a, b) => { servidor.once('error', b); servidor.listen(0, '127.0.0.1', a); });
  const redir = `http://127.0.0.1:${servidor.address().port}`;
  const url = URL_AUTORIZAR + '?' + new URLSearchParams({
    client_id: c.id, redirect_uri: redir, response_type: 'code', scope: ALCANCE, access_type: 'offline', prompt: 'consent select_account',
    code_challenge: desafio, code_challenge_method: 'S256', state: estado, include_granted_scopes: 'true',
  });
  if (alAbrir) alAbrir(url);
  if (!sinNavegador) abrirNavegador(url);
  const reloj = setTimeout(() => rechazar(new ErrorDrive('Pasaron 5 minutos sin respuesta del navegador. Volvé a correr "buscar drive conectar".', 'tiempo')), espera);
  let codigo;
  try { codigo = await listo; } finally { clearTimeout(reloj); servidor.close(); }
  const r = await pedirConReintentos(URL_TOKEN, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: c.id, client_secret: c.secreto, code: codigo, code_verifier: verificador, redirect_uri: redir, grant_type: 'authorization_code' }).toString() });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.refresh_token) throw new ErrorDrive('Google no entregó el acceso: ' + (j.error_description || j.error || r.status), 'token');
  if (j.scope && !j.scope.split(' ').includes(ALCANCE)) throw new ErrorDrive('Falta tildar el permiso para ver los archivos de Drive. Volvé a conectar y marcá esa casilla.', 'alcance');
  acceso = { token: j.access_token, vence: Date.now() + (j.expires_in || 3600) * 1000, refresh: j.refresh_token };
  guardar({ refresh: j.refresh_token, alcance: j.scope || ALCANCE, fecha: new Date().toISOString() });
  let email = '';
  try { const a = await api('/about', { fields: 'user(emailAddress,displayName)' }); email = a.user.emailAddress || ''; guardar({ ...leer(), email, nombre: a.user.displayName || '' }); } catch {}
  return { email };
}

async function estado() {
  const d = leer();
  if (!d || !d.refresh) return { conectado: false };
  try { const a = await api('/about', { fields: 'user(emailAddress)' }); return { conectado: true, email: a.user.emailAddress, desde: d.fecha }; }
  catch (e) { return { conectado: e.codigo !== 'desconectado', email: d.email, desde: d.fecha, problema: e.message }; }
}

async function desconectar() {
  const d = leer();
  if (d && d.refresh) { try { await fetch(URL_REVOCAR + '?' + new URLSearchParams({ token: d.refresh }), { method: 'POST', signal: AbortSignal.timeout(15000) }); } catch {} }
  fs.rmSync(ARCHIVO, { force: true }); acceso = null; cache = null;
  return { desconectado: true, email: d && d.email };
}

// ---------- carpetas ----------
// Acepta el enlace de una carpeta (o de una unidad compartida) o su id
function idDeCarpeta(texto) {
  const t = String(texto || '').trim();
  let m = /\/folders\/([\w-]{10,})/.exec(t) || /[?&]id=([\w-]{10,})/.exec(t) || /\/drive\/(?:u\/\d+\/)?(?:shared-drives|folders)\/([\w-]{10,})/.exec(t);
  if (m) return m[1];
  if (/^[\w-]{10,}$/.test(t)) return t;
  return null;
}

async function carpeta(id) {
  const f = await api('/files/' + encodeURIComponent(id), { fields: 'id,name,mimeType,driveId,trashed', supportsAllDrives: 'true' });
  if (f.mimeType !== CARPETA) throw new ErrorDrive('Ese enlace no es de una carpeta. Pegá el enlace de la carpeta donde está el material.', 'no-carpeta');
  let nombre = f.name;
  if (f.driveId && f.driveId === f.id) { try { nombre = (await api('/drives/' + f.id, { fields: 'name' })).name || nombre; } catch {} }
  return { id: f.id, nombre, unidad: f.driveId || '' };
}

// Nombres de las subcarpetas de primer nivel: con ellos se reconoce la misma biblioteca en otra compu (y las reglas de cliente)
async function subcarpetasDe(info) {
  const nombres = []; let pagina;
  do {
    const j = await api('/files', { supportsAllDrives: 'true', includeItemsFromAllDrives: 'true', pageSize: '1000', fields: 'nextPageToken,files(name)', q: `'${info.id}' in parents and trashed = false and mimeType = '${CARPETA}'`, ...(info.unidad ? { corpora: 'drive', driveId: info.unidad } : {}), ...(pagina ? { pageToken: pagina } : {}) });
    for (const f of j.files || []) { const n = String(f.name).replace(/[/\\]/g, '_').normalize('NFC'); if (!n.startsWith('.')) nombres.push(n); }
    pagina = j.nextPageToken;
  } while (pagina);
  return nombres.sort().slice(0, 200);
}

const enlaceArchivo = id => `https://drive.google.com/file/d/${id}/view`;
const enlaceCarpeta = id => `https://drive.google.com/drive/folders/${id}`;

// Recorre una carpeta de Drive. Devuelve { hallados: [{ rel, tam, mod, tipo, gid, gp, md5, w, h, dur, fecha, mini, miniV }], subcarpetas }
// tipoDe(nombre, mime) decide si un archivo entra; saltear(nombre) si una carpeta se saltea. No sigue atajos.
async function recorrer(b, { tipoDe, saltear, cancelado = () => false }) {
  const hallados = [], subcarpetas = [];
  const base = { supportsAllDrives: 'true', includeItemsFromAllDrives: 'true', pageSize: '1000', fields: `nextPageToken,files(${CAMPOS})`, orderBy: 'name' };
  if (b.unidad) Object.assign(base, { corpora: 'drive', driveId: b.unidad });
  const pila = [{ id: b.carpeta, rel: '' }];
  const vistos = new Set([b.carpeta]);
  async function una({ id, rel }) {
    let pagina;
    do {
      const j = await api('/files', { ...base, q: `'${id}' in parents and trashed = false`, ...(pagina ? { pageToken: pagina } : {}) });
      for (const f of j.files || []) {
        const nombre = String(f.name).replace(/[/\\]/g, '_').normalize('NFC');
        const hijo = rel ? rel + '/' + nombre : nombre;
        if (f.mimeType === CARPETA) {
          if (rel === '' && !nombre.startsWith('.')) subcarpetas.push(nombre);
          if (!saltear(nombre) && !vistos.has(f.id)) { vistos.add(f.id); pila.push({ id: f.id, rel: hijo }); }
          continue;
        }
        if (f.mimeType === ATAJO || nombre.startsWith('.') || nombre.startsWith('~')) continue;
        const tipo = tipoDe(nombre, f.mimeType);
        if (!tipo || !(+f.size > 0)) continue;
        const im = f.imageMediaMetadata || {}, vm = f.videoMediaMetadata || {};
        let w = im.width || vm.width || 0, h = im.height || vm.height || 0;
        if (im.rotation === 1 || im.rotation === 3) [w, h] = [h, w];
        hallados.push({
          rel: hijo, tam: +f.size, mod: Date.parse(f.modifiedTime) || 0, tipo, gid: f.id, gp: id, md5: f.md5Checksum || '',
          w, h, dur: vm.durationMillis ? Math.round(+vm.durationMillis / 100) / 10 : 0,
          fecha: fechaExif(im.time) || Date.parse(f.createdTime) || Date.parse(f.modifiedTime) || 0,
          mini: f.hasThumbnail === false ? '' : (f.thumbnailLink || ''), miniV: f.thumbnailVersion || '',
        });
      }
      pagina = j.nextPageToken;
    } while (pagina && !cancelado());
  }
  // de a 4 carpetas a la vez: rápido sin que Drive empiece a frenar
  const activos = new Set();
  let falla = null;
  while ((pila.length || activos.size) && !cancelado() && !falla) {
    while (pila.length && activos.size < 4) {
      const p = una(pila.shift()).catch(e => { falla = falla || e; }).finally(() => activos.delete(p));
      activos.add(p);
    }
    await Promise.race(activos);
  }
  await Promise.all(activos);
  if (falla) throw falla;
  return { hallados, subcarpetas: subcarpetas.sort().slice(0, 200) };
}

function fechaExif(t) {
  const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(t || '');
  if (!m || m[1] === '0000') return 0;
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
  return d > 0 ? d : 0;
}

// La identidad de un archivo de Drive para etiquetas y "ya usada": su md5 (Drive lo calcula sobre el archivo entero),
// con una "m" adelante para no confundirse con la huella de los archivos locales. Es la misma en todas las compus y no
// cambia si el archivo se mueve o se renombra dentro de Drive.
function huella(f) { return f.md5 ? 'm' + f.md5.slice(0, 19) : 'g' + crypto.createHash('sha1').update(f.gid).digest('hex').slice(0, 19); }

// ---------- miniaturas ----------
const enlaces = new Map(); // id -> { url, t }: los enlaces de miniatura duran unas horas
async function enlaceMini(gid, conocido) {
  if (conocido) { enlaces.set(gid, { url: conocido, t: Date.now() }); return conocido; }
  const e = enlaces.get(gid);
  if (e && Date.now() - e.t < 45 * 60000) return e.url;
  const f = await api('/files/' + encodeURIComponent(gid), { fields: 'thumbnailLink,hasThumbnail', supportsAllDrives: 'true' });
  if (!f.thumbnailLink) throw new ErrorDrive('Drive no tiene vista previa de este archivo', 'sin-mini');
  enlaces.set(gid, { url: f.thumbnailLink, t: Date.now() });
  return f.thumbnailLink;
}
function conTamano(url, lado) { return /=s\d+(-[\w-]+)?$/.test(url) ? url.replace(/=s\d+(-[\w-]+)?$/, '=s' + lado) : url + '=s' + lado; }

// Baja la miniatura de Drive al lado pedido. Devuelve un Buffer (no se guarda en disco).
async function bajarMini(gid, lado, conocido) {
  for (let i = 0; i < 2; i++) {
    const url = conTamano(await enlaceMini(gid, i === 0 ? conocido : null), lado);
    const r = await pedir(url, { espera: 30000 });
    if (r.ok) return Buffer.from(await r.arrayBuffer());
    try { await r.body?.cancel(); } catch {}
    enlaces.delete(gid); // el enlace venció: se pide uno nuevo
    if (r.status !== 403 && r.status !== 404 && r.status !== 401) throw new ErrorDrive('Drive no entregó la miniatura (' + r.status + ')', 'mini');
  }
  throw new ErrorDrive('Drive no entregó la miniatura', 'mini');
}

// El archivo original de a pedazos (para reproducir un video o exportar una copia elegida). Devuelve la respuesta de fetch.
function original(gid, rango) {
  return pedir(API + '/files/' + encodeURIComponent(gid) + '?alt=media&supportsAllDrives=true', { headers: rango ? { range: rango } : {}, espera: 600000 });
}

module.exports = { ALCANCE, ARCHIVO, ErrorDrive, cliente, conectado, conectar, estado, desconectar, idDeCarpeta, carpeta, subcarpetasDe, recorrer, huella, bajarMini, original, enlaceArchivo, enlaceCarpeta, api, leer };
