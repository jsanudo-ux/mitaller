/* Mi Taller — PWA personal de mantenimiento de vehículos.
   Datos locales (IndexedDB) y sincronización opcional privada (Firebase). */
'use strict';
const APP_VERSION = '1.2.5';
const APP_LABEL = 'V1.2';
const SCHEMA = 2;
const CATEGORIAS = ['Mantenimiento','Reparación','Neumáticos','Electricidad','Carrocería','ITV','Seguro','Impuestos','Accesorios','Otros'];

const WORK_CATEGORIES = [...CATEGORIAS, 'Suspensión', 'Frenos', 'Motor', 'Transmisión'];

/* ---------- Utilidades ---------- */
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random()*16|0; return (c==='x'?r:(r&3|8)).toString(16); }));
const group3 = s => s.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const eur = n => { const neg = n < 0; const [i, d] = Math.abs(n || 0).toFixed(2).split('.'); return (neg?'−':'') + group3(i) + ',' + d + ' €'; };
const eur0 = n => (n < 0 ? '−' : '') + group3(Math.round(Math.abs(n || 0)).toString()) + ' €';
const kmf = n => n == null ? '—' : group3(String(Math.round(n))) + ' km';
const MES = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
const fdate = iso => { if (!iso) return '—'; const [y, m, d] = iso.split('-').map(Number); return `${d} ${MES[m-1]} ${y}`; };
const fdateS = iso => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MES[m-1]}`; };
const todayISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset()*60000).toISOString().slice(0,10); };
const round2 = n => Math.round(n * 100) / 100;
const parseNum = s => { if (s == null) return null; s = String(s).trim().replace(/\s|€|km/gi, ''); if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s); return isFinite(n) ? n : NaN; };
async function sha256(buf) { const h = await crypto.subtle.digest('SHA-256', buf instanceof Blob ? await buf.arrayBuffer() : buf); return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join(''); }
function toast(msg, ms = 2600, action) {
  const t = $('#toast'); t.innerHTML = esc(msg) + (action ? ` <button style="color:#ff6b6b;font-weight:700;margin-left:8px">${esc(action.label)}</button>` : '');
  t.classList.remove('hidden'); clearTimeout(t._h);
  if (action) t.querySelector('button').onclick = () => { t.classList.add('hidden'); action.fn(); };
  t._h = setTimeout(() => t.classList.add('hidden'), ms);
}
function confirmBox(title, text, okLabel = 'Aceptar', danger = false, extra) {
  return new Promise(res => {
    const m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = `<div class="box"><b style="font-size:18px">${esc(title)}</b><p>${text}</p><div class="acts">
      <button class="btn ${danger ? 'primary' : 'primary'}" data-v="ok">${esc(okLabel)}</button>
      ${extra ? `<button class="btn ghost" data-v="extra">${esc(extra)}</button>` : ''}
      <button class="btn ghost" data-v="no">Cancelar</button></div></div>`;
    m.onclick = e => { const v = e.target.closest('button')?.dataset.v; if (!v && e.target !== m) return; m.remove(); res(v === 'ok' ? true : v === 'extra' ? 'extra' : false); };
    document.body.appendChild(m);
  });
}
let urls = [];
const objURL = b => { const u = URL.createObjectURL(b); urls.push(u); return u; };
const freeURLs = () => { urls.forEach(u => URL.revokeObjectURL(u)); urls = []; };

/* ---------- Base de datos (IndexedDB) ---------- */
let db;
function openDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('mitaller', 2);
    r.onupgradeneeded = e => { // Solo crea; nunca borra datos en actualizaciones.
      const d = r.result;
      if (!d.objectStoreNames.contains('vehiculos')) d.createObjectStore('vehiculos', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('intervenciones')) d.createObjectStore('intervenciones', { keyPath: 'id' }).createIndex('fecha', 'fecha');
      if (!d.objectStoreNames.contains('documentos')) { const s = d.createObjectStore('documentos', { keyPath: 'id' }); s.createIndex('intervencion_id', 'intervencion_id'); s.createIndex('huella', 'huella'); }
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'k' });
      for (const n of EXTRAS) if (!d.objectStoreNames.contains(n)) d.createObjectStore(n, {keyPath:'id'});
    };
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); res(r.result); }; r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error('Cierra otras ventanas de Mi Taller y vuelve a abrirla.'));
  });
}
const P = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
const txDone = tx => new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error || new Error('Transacción abortada')); });
const store = (n, m = 'readonly') => db.transaction(n, m).objectStore(n);
const all = n => P(store(n).getAll());
const get = (n, k) => P(store(n).get(k));
const byIndex = (n, i, v) => P(store(n).index(i).getAll(v));
async function getMeta(k, def = null) { const r = await get('meta', k); return r ? r.v : def; }
async function setMeta(k, v) { await P(store('meta', 'readwrite').put({ k, v })); }
async function markChanged() { await setMeta('cambios', (await getMeta('cambios', 0)) + 1); cloudChanged(); }

/* ---------- Estado ---------- */
const S = { tab: 'inicio', vehiculo: null, items: [], filtroAnio: null, filtroTaller: '', q: '' };
async function load() {
  const vs = await all('vehiculos'); S.vehiculo = vs[0] || null;
  S.items = (await all('intervenciones')).sort((a, b) => b.fecha.localeCompare(a.fecha) || (b.creado || '').localeCompare(a.creado || ''));
  const docs = await new Promise(res => { const out = {}; const r = store('documentos').index('intervencion_id').openKeyCursor(); r.onsuccess = () => { const c = r.result; if (!c) return res(out); out[c.key] = (out[c.key] || 0) + 1; c.continue(); }; });
  S.docCount = docs; S.extras = await all('extras');
  const ficha = techRecord(); if (ficha && S.vehiculo) { S.vehiculo.nombre = [ficha.marca, ficha.modelo, ficha.version].filter(Boolean).join(' ') || S.vehiculo.nombre; S.vehiculo.matricula = ficha.matricula || S.vehiculo.matricula; S.vehiculo.anio = ficha.anio || S.vehiculo.anio; }
}

/* ---------- Cálculos ---------- */
function kpis() {
  const it = S.items, year = String(new Date().getFullYear());
  const total = round2(it.reduce((s, x) => s + (x.importe || 0), 0));
  const anio = round2(it.filter(x => x.fecha.startsWith(year)).reduce((s, x) => s + (x.importe || 0), 0));
  const conKm = allKm();
  const ultimo = conKm[conKm.length - 1] || null;
  return { total, anio, year, ultimo, conKm };
}
function costePorKm() {
  const { conKm } = kpis();
  if (conKm.length < 2) return null;
  const a = conKm[0], b = conKm[conKm.length - 1], dkm = b.km - a.km;
  if (dkm <= 0) return null;
  const coste = round2(S.items.filter(x => x.fecha > a.fecha && x.fecha <= b.fecha).reduce((s, x) => s + (x.importe || 0), 0));
  return { desde: a, hasta: b, dkm, coste, valor: coste / dkm };
}
const tallerKey = t => (t || '').trim().toLowerCase();
const NO_TALLER = '__sin_taller__';
const workshopFilter = t => tallerKey(t) || NO_TALLER;

/* ---------- Trabajos dentro de una intervención ---------- */
// Campo opcional; las intervenciones antiguas se leen sin migración.
const workItems = x => Array.isArray(x.trabajos) ? x.trabajos : [];
const cents = n => Math.round(n * 100);
const searchKey = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function matchesHistory(x, query) {
  const q = searchKey(query).trim();
  return !q || [x.descripcion, x.taller, x.categoria, ...workItems(x).flatMap(w => [w.descripcion, w.categoria])].some(v => searchKey(v).includes(q));
}
function validateWorks(trabajos, total) {
  if (!Array.isArray(trabajos)) return 'Desglose de trabajos no válido';
  const ids = new Set();
  let sum = 0;
  for (const w of trabajos) {
    if (!w || typeof w.id !== 'string' || !w.id || ids.has(w.id) || typeof w.descripcion !== 'string' || !w.descripcion.trim()
      || (w.categoria != null && typeof w.categoria !== 'string')) return 'Trabajo sin descripción o no válido';
    ids.add(w.id);
    if (w.importe != null) {
      if (typeof w.importe !== 'number' || !Number.isFinite(w.importe) || w.importe < 0 || !Number.isSafeInteger(cents(w.importe))
        || round2(w.importe) !== w.importe) return 'Indica un importe válido en cada trabajo (IVA incluido)';
      sum += cents(w.importe);
    }
  }
  if (trabajos.length && (!Number.isFinite(total) || sum > cents(total))) return 'La suma de los trabajos supera el importe total de la intervención';
  return '';
}
// El total de una factura nunca se suma a sus trabajos. Solo se reparte el importe conocido.
function categorySpending(items) {
  const sums = new Map();
  const add = (label, amount) => sums.set(label, (sums.get(label) || 0) + amount);
  for (const x of items) {
    const total = cents(x.importe || 0), ws = workItems(x);
    if (!ws.length) { add(x.categoria || 'Sin categoría', total); continue; }
    let allocated = 0;
    for (const w of ws) if (w.importe != null) {
      const n = cents(w.importe);
      add(w.categoria || 'Sin categoría', n);
      allocated += n;
    }
    if (total !== allocated) add('Sin desglosar', total - allocated);
  }
  return [...sums].filter(([,n]) => n !== 0).sort((a,b) => b[1] - a[1]).map(([label,n]) => ({label, amount:n/100}));
}
function detailWorksHTML(x) {
  const ws = workItems(x);
  return `<h2>Trabajos realizados${ws.length ? ` <span class="sub">(${ws.length})</span>` : ''}</h2>
    <div class="card works-list">
    ${ws.map((w,i) => `<button type="button" class="work-row" data-work="${i}"><span class="work-symbol" aria-hidden="true">✓</span><span class="work-info"><b>${esc(w.descripcion)}</b>${w.categoria ? `<small>${esc(w.categoria)}</small>` : ''}</span>${w.importe != null ? `<span class="work-price num">${eur(w.importe)}</span>` : ''}<span class="sub" aria-hidden="true">›</span></button>`).join('')}
    <button type="button" class="work-add" id="d-add-work">＋ Añadir trabajo</button></div>`;
}
function workEditorHTML(w, expanded = false) {
  const cat = w.categoria || '';
  const cats = cat && !WORK_CATEGORIES.includes(cat) ? [...WORK_CATEGORIES,cat] : WORK_CATEGORIES;
  return `<details class="work-editor" data-work-id="${esc(w.id)}" ${expanded ? 'open' : ''}>
    <summary><span class="work-summary">${esc(w.descripcion || 'Nuevo trabajo')}</span><span class="sub" aria-hidden="true">⌄</span></summary>
    <div class="work-fields"><label>Descripción del trabajo</label><input data-work-desc placeholder="Ej. Cambio de aceite" value="${esc(w.descripcion || '')}">
    <label>Categoría</label><select data-work-cat><option value="">Sin categoría</option>${cats.map(c => `<option value="${esc(c)}" ${cat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
    <label>Importe (IVA incluido, opcional)</label><input data-work-amount inputmode="decimal" placeholder="Sin importe" value="${w.importe != null ? String(w.importe.toFixed(2)).replace('.', ',') : ''}">
    <button type="button" class="work-remove" aria-label="Quitar este trabajo">Eliminar trabajo</button></div></details>`;
}
function readWorkEditors(el) {
  return [...el.querySelectorAll('.work-editor')].map(e => ({
    id:e.dataset.workId, descripcion:e.querySelector('[data-work-desc]').value.trim(), categoria:e.querySelector('[data-work-cat]').value || null,
    importe:parseNum(e.querySelector('[data-work-amount]').value)
  })).filter(w => w.descripcion || w.categoria || w.importe != null).map(w => ({...w,importe:w.importe == null || !Number.isFinite(w.importe) || w.importe < 0 ? w.importe : round2(w.importe)}));
}

/* ---------- Navegación ---------- */
function go(tab) {
  S.tab = tab; freeURLs();
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  ({ inicio: vInicio, historial: vHistorial, anadir: vAnadir, estadisticas: vEstadisticas, ajustes: vCopia })[tab]();
  $('#view').scrollTop = 0;
}
document.getElementById('tabbar').addEventListener('click', e => { const b = e.target.closest('.tab'); if (b) go(b.dataset.tab); });

/* ---------- Inicio ---------- */
async function backupStatus() {
  const cambios = await getMeta('cambios', 0), ultima = await getMeta('ultima_copia', null);
  const dias = ultima ? Math.floor((Date.now() - new Date(ultima).getTime()) / 864e5) : null;
  return { cambios, ultima, dias, pendiente: !!S.vehiculo && (cambios > 0 || dias == null || dias > 30) };
}
async function vInicio() {
  const v = $('#view');
  if (!S.items.length && !S.vehiculo) {
    v.innerHTML = `<div class="brand"><div class="logo">Mi <i>Taller</i></div></div>
      <div class="card pad" style="text-align:center;padding:32px 20px">
        <img src="icons/icon-192.png" width="88" height="88" style="border-radius:20px" alt="">
        <h2 style="margin-top:16px">Bienvenido a Mi Taller</h2>
        <p class="sub">El historial de tu coche, siempre contigo.</p>
        <div class="mt">${cloudCard()}</div>
        <button class="btn primary mt" id="b-imp">Importar historial (ZIP)</button>
        <button class="btn ghost mt" id="b-new">Empezar sin historial</button>
      </div>`;
    bindCloudCard(); $('#b-imp').onclick = () => pickZip();
    $('#b-new').onclick = () => openForm();
    return;
  }
  const k = kpis(), bs = await backupStatus();
  const fb = vehFoto(S.vehiculo); const foto = fb ? objURL(fb) : null;
  const ult = S.items.slice(0, 4);
  v.innerHTML = `
    <div class="brand"><div class="logo">Mi <i>Taller</i></div></div>
    <div class="hero" id="ex-tech" role="button" tabindex="0" aria-label="Abrir ficha del vehículo">${foto ? `<img src="${foto}" alt="">` : ''}
      <div class="cap"><b>${esc(S.vehiculo?.nombre || 'Mi coche')}</b>
      <span style="opacity:.8;font-size:14px">${esc([S.vehiculo?.motor, S.vehiculo?.anio].filter(Boolean).join(' · '))}</span><br>
      ${S.vehiculo?.matricula ? `<span class="plate">${esc(S.vehiculo.matricula.replace(/^(\d{4})/, '$1 '))}</span>` : ''}</div><span class="hero-link">Ficha del vehículo ›</span></div>
    ${bs.pendiente ? `<div class="banner"><div class="t"><b>Copia pendiente</b>${bs.ultima ? (bs.cambios ? `${bs.cambios} cambio${bs.cambios>1?'s':''} sin copia` : `Última copia hace ${bs.dias} días`) : 'Aún no has hecho ninguna copia'}</div><button class="btn primary small" id="b-copia">Copiar</button></div>` : ''}
    <div class="card pad km"><div><div class="sub">Último kilometraje</div><div class="v num">${k.ultimo ? group3(String(k.ultimo.km)) : '—'} <span style="font-size:18px;font-weight:600">km</span></div></div>
      <div class="sub" style="text-align:right">${k.ultimo ? fdate(k.ultimo.fecha) : ''}<br><button class="extra-action" id="ex-km-home">Actualizar</button><br><button class="extra-action muted" id="ex-km-history">Ver lecturas</button></div></div>
    <div class="grid2">
      <div class="card pad stat"><div class="l">Gasto histórico</div><div class="v num">${eur(k.total)}</div></div>
      <div class="card pad stat"><div class="l">Gasto ${k.year}</div><div class="v num">${eur(k.anio)}</div></div>
    </div>
    ${homeExtrasHTML()}
    ${cloudCard()}
    <h2>Últimas intervenciones</h2>
    <div class="card"><ul class="list">${ult.map(rowHTML).join('') || '<li class="empty">Sin intervenciones</li>'}</ul></div>
    <button class="btn primary mt" id="b-add"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>Añadir mantenimiento</button>
    <p class="sub version" style="text-align:center;margin-top:18px;font-size:12px">Mi Taller ${APP_LABEL} · ${APP_VERSION}</p>`;
  bindRows(v); bindHomeExtras(); bindCloudCard();
  $('#b-add').onclick = () => go('anadir');
  if ($('#b-copia')) $('#b-copia').onclick = () => doBackup();
}
function rowHTML(x) {
  const n = S.docCount[x.id] || 0;
  return `<li class="row" data-id="${x.id}"><div class="main"><div class="t1">${esc(x.descripcion || '(sin descripción)')}</div>
    <div class="t2">${fdate(x.fecha)}${x.taller ? ' · ' + esc(x.taller) : ''}${x.km != null ? ' · ' + kmf(x.km) : ''}</div></div>
    <div><div class="amt num">${eur(x.importe)}</div>${n ? `<div class="clip">📎 ${n}</div>` : ''}</div></li>`;
}
function bindRows(el) { el.querySelectorAll('.row[data-id]').forEach(r => r.onclick = () => openDetail(r.dataset.id)); }

/* ---------- Historial ---------- */
function vHistorial() {
  const v = $('#view');
  const anios = [...new Set(S.items.map(x => x.fecha.slice(0, 4)))].sort().reverse();
  const talleres = Object.create(null); S.items.forEach(x => { talleres[workshopFilter(x.taller)] ??= (x.taller || '').trim() || 'Sin taller'; });
  const tl = Object.entries(talleres).sort((a, b) => a[1].localeCompare(b[1], 'es'));
  v.innerHTML = `<h1>Historial</h1>
    <div class="search"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" style="opacity:.5"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>
      <input id="q" type="search" placeholder="Buscar trabajo, descripción o taller" value="${esc(S.q)}" autocomplete="off"></div>
    <div class="chips"><button class="chip ${!S.filtroAnio ? 'on' : ''}" data-y="">Todos</button>
      ${anios.map(y => `<button class="chip ${S.filtroAnio === y ? 'on' : ''}" data-y="${y}">${y}</button>`).join('')}
      <select class="chip ${S.filtroTaller ? 'on' : ''}" id="ft"><option value="">Taller ▾</option>${tl.map(([k, n]) => `<option value="${esc(k)}" ${S.filtroTaller === k ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
    <div id="res"></div>`;
  const draw = () => {
    const q = S.q;
    const f = S.items.filter(x => (!S.filtroAnio || x.fecha.startsWith(S.filtroAnio)) && (!S.filtroTaller || workshopFilter(x.taller) === S.filtroTaller) &&
      matchesHistory(x, q));
    const by = {}; f.forEach(x => (by[x.fecha.slice(0, 4)] ??= []).push(x));
    $('#res').innerHTML = Object.keys(by).sort().reverse().map(y => `<div class="yearhead"><div>${y}</div><span class="num">${eur(by[y].reduce((s, x) => s + x.importe, 0))}</span></div>
      <div class="card"><ul class="list">${by[y].map(rowHTML).join('')}</ul></div>`).join('') || '<div class="empty">No hay resultados</div>';
    bindRows($('#res'));
  };
  $('#q').oninput = e => { S.q = e.target.value; draw(); };
  v.querySelectorAll('[data-y]').forEach(b => b.onclick = () => { S.filtroAnio = b.dataset.y || null; vHistorial(); });
  $('#ft').onchange = e => { S.filtroTaller = e.target.value; vHistorial(); };
  draw();
}

/* ---------- Documentos: acceso unificado (Blob V1.0 / ArrayBuffer R1) ----------
   V1.0 guardaba el contenido como Blob (campos blob / mini_blob / foto_blob).
   Desde R1 se guarda como ArrayBuffer (data / mini_data / foto_data) con su mime.
   Ambos formatos conviven: nunca se convierten ni se reescriben automáticamente. */
const mimeOf = d => d.mime || (d.tipo === 'pdf' ? 'application/pdf' : 'image/jpeg');
const formatoDoc = d => d.data ? 'ArrayBuffer (R1)' : (d.blob ? 'Blob (V1.0)' : 'sin contenido');
function docBlob(d) {
  if (d.data instanceof ArrayBuffer) return new Blob([d.data], { type: mimeOf(d) });
  if (d.blob instanceof Blob) return d.blob;
  return null;
}
function docMini(d) {
  if (d.mini_data instanceof ArrayBuffer) return new Blob([d.mini_data], { type: 'image/jpeg' });
  if (d.mini_blob instanceof Blob) return d.mini_blob;
  return null;
}
function vehFoto(v) {
  if (!v) return null;
  if (v.foto_data instanceof ArrayBuffer) return new Blob([v.foto_data], { type: 'image/jpeg' });
  if (v.foto_blob instanceof Blob) return v.foto_blob;
  return null;
}
/* Lee el contenido completo. Lanza un error con .tipo = 'inaccesible' si no se puede leer. */
async function readDocBytes(d) {
  if (d.data instanceof ArrayBuffer) return d.data;
  if (d.blob instanceof Blob) {
    try { return await d.blob.arrayBuffer(); }
    catch (e) { const err = new Error('El contenido no se puede leer (' + (e.name || 'error') + ')'); err.tipo = 'inaccesible'; throw err; }
  }
  const err = new Error('El registro no tiene contenido'); err.tipo = 'inaccesible'; throw err;
}
async function readMiniBytes(d) {
  if (d.mini_data instanceof ArrayBuffer) return d.mini_data;
  if (d.mini_blob instanceof Blob) return await d.mini_blob.arrayBuffer();
  return null;
}
const isPDFBytes = u8 => u8.length > 8 && u8[0] === 0x25 && u8[1] === 0x50 && u8[2] === 0x44 && u8[3] === 0x46;
const isJPEGBytes = u8 => u8.length > 3 && u8[0] === 0xFF && u8[1] === 0xD8;
const isPNGBytes = u8 => u8.length > 8 && u8[0] === 0x89 && u8[1] === 0x50;
function pdfHasEOF(u8) { const tail = new TextDecoder('latin1').decode(u8.subarray(Math.max(0, u8.length - 2048))); return tail.includes('%%EOF'); }

/* ---------- PDF.js (incluido en la app, sin dependencias externas) ---------- */
let _pdfjs = null;
async function pdfLib() {
  if (!_pdfjs) { _pdfjs = await import('./pdfjs/pdf.min.mjs'); _pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs/pdf.worker.min.mjs', location.href).href; }
  return _pdfjs;
}
async function openPDF(bytes) {
  const lib = await pdfLib();
  return lib.getDocument({ data: new Uint8Array(bytes.slice(0)), cMapUrl: new URL('pdfjs/cmaps/', location.href).href, cMapPacked: true,
    standardFontDataUrl: new URL('pdfjs/standard_fonts/', location.href).href, isEvalSupported: false, useSystemFonts: false }).promise;
}
async function pdfThumb(bytes, max = 360) {
  const pdf = await openPDF(bytes); try {
    const page = await pdf.getPage(1); const vp0 = page.getViewport({ scale: 1 }); const k = max / Math.max(vp0.width, vp0.height);
    const vp = page.getViewport({ scale: k }); const c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: g, viewport: vp }).promise;
    return await new Promise(r => c.toBlob(r, 'image/jpeg', 0.75));
  } finally { pdf.destroy(); }
}

/* ---------- Detalle ---------- */
async function openDetail(id) {
  const x = await get('intervenciones', id); if (!x) return;
  const docs = (await byIndex('documentos', 'intervencion_id', id)).sort((a, b) => (a.pagina || 0) - (b.pagina || 0));
  const sh = $('#sheet');
  const hist = [];
  if (x.importe_numbers != null) hist.push(`Importe registrado en Numbers: <b>${eur(x.importe_numbers)}</b> · importe de la factura: <b>${eur(x.importe_factura)}</b>`);
  if (x.origen_numbers) hist.push(`Origen: ${esc(x.origen_numbers)} (hoja Numbers archivada)`);
  const thumb = (d, i) => { const m = docMini(d); return `<button class="th" data-i="${i}">${m ? `<img src="${objURL(m)}" alt="">` : `<span class="pdfph" data-pdf="${i}">${d.tipo === 'pdf' ? 'PDF' : 'Doc'}</span>`}<span class="pg">${i + 1}</span></button>`; };
  sh.innerHTML = `<div class="bar"><button id="d-back">‹ Atrás</button><span class="ttl">Intervención</span><button id="d-edit">Editar</button></div>
    <div class="sub mt">${fdate(x.fecha)}</div>
    <div class="amount-big num">${eur(x.importe)}</div>
    <div style="font-size:19px;font-weight:600;margin:6px 0 16px">${esc(x.descripcion || '(sin descripción)')}</div>
    <div class="card pad"><dl class="kv"><dt>Kilometraje</dt><dd class="num">${kmf(x.km)}</dd><dt>Taller</dt><dd>${esc(x.taller || '—')}</dd><dt>Categoría</dt><dd>${esc(x.categoria || '—')}</dd></dl></div>
    ${detailWorksHTML(x)}
    <h2>Documentos ${docs.length ? `<span class="sub">(${docs.length})</span>` : ''}</h2>
    <div class="thumbs">${docs.map(thumb).join('')}<button type="button" class="addpage attach-tile" id="d-add" aria-label="Añadir documento"><span aria-hidden="true">+</span><small>Añadir</small></button></div>
    ${x.observaciones ? `<h2>Observaciones</h2><div class="card pad" style="white-space:pre-wrap">${esc(x.observaciones).replace(/ \| /g, '\n')}</div>` : ''}
    ${hist.length ? `<div class="hist">${hist.join('<br>')}</div>` : ''}
    <button class="btn danger" style="margin-top:28px" id="d-del">Eliminar intervención</button>`;
  sh.classList.remove('hidden'); sh.scrollTop = 0;
  $('#d-back').onclick = closeSheet;
  $('#d-edit').onclick = () => openForm(x, docs);
  $('#d-add-work').onclick = () => openForm(x, docs, [], 'new');
  sh.querySelectorAll('[data-work]').forEach(b => b.onclick = () => openForm(x, docs, [], +b.dataset.work));
  const add = $('#d-add');
  add.onclick = () => chooseAttachment(files => addDetailFiles(id, files, sh, add));
  sh.querySelectorAll('.th[data-i]').forEach(b => b.onclick = () => openViewer(docs, +b.dataset.i));
  // Miniatura de PDF generada al vuelo (solo visualización; no se guarda nada).
  sh.querySelectorAll('[data-pdf]').forEach(async ph => {
    const d = docs[+ph.dataset.pdf]; if (d.tipo !== 'pdf') return;
    try { const b = await pdfThumb(await readDocBytes(d)); ph.outerHTML = `<img src="${objURL(b)}" alt="">`; } catch { ph.textContent = 'PDF'; }
  });
  $('#d-del').onclick = async () => {
    if (!await confirmBox('¿Eliminar esta intervención?', `${esc(fdate(x.fecha))} · ${esc(x.descripcion || '')} · ${eur(x.importe)}<br>También se eliminarán ${docs.length} documento(s) y ${workItems(x).length} trabajo(s). Esta acción no se puede deshacer.`, 'Eliminar', true)) return;
    const tx = db.transaction(['intervenciones', 'documentos','meta'], 'readwrite'); syncedMeta(tx);
    tx.objectStore('intervenciones').delete(id); docs.forEach(d => tx.objectStore('documentos').delete(d.id));
    await txDone(tx); await markChanged(); await load(); closeSheet(); go(S.tab); toast('Intervención eliminada');
  };
}
function closeSheet() { const sh = $('#sheet'); sh.classList.add('hidden'); sh.innerHTML = ''; if(C.session&&['pending','offline','idle'].includes(C.status))cloudSchedule(); }

/* ---------- Visor (imágenes con zoom · PDF con todas sus páginas) ---------- */
function openViewer(docs, idx) {
  const vw = $('#viewer'); let i = idx, u = [], pdfDoc = null;
  const cleanup = () => { u.forEach(URL.revokeObjectURL); u = []; if (pdfDoc) { pdfDoc.destroy(); pdfDoc = null; } vw.onpointerdown = vw.onpointermove = vw.onpointerup = vw.onpointercancel = vw.onwheel = null; };
  const close = () => { cleanup(); vw.classList.add('hidden'); vw.innerHTML = ''; vw.classList.remove('pdfmode'); };
  const show = async () => {
    cleanup(); const d = docs[i]; const blob = docBlob(d); const isPdf = d.tipo === 'pdf';
    const url = blob ? URL.createObjectURL(blob) : null; if (url) u.push(url);
    vw.classList.toggle('pdfmode', isPdf);
    vw.innerHTML = `<div class="vbar"><button id="v-x">Cerrar</button><span id="v-t">${i + 1} / ${docs.length}</span>
        ${isPdf && blob ? `<span><button id="v-sh">Compartir</button></span>` : '<span style="width:60px"></span>'}</div>
      ${!blob ? `<div class="vmsg">No se puede mostrar este documento: el registro no tiene contenido.</div>` :
        isPdf ? `<div class="pdfwrap" id="v-pdf"><div class="vmsg">Abriendo PDF…</div></div>
                 <div class="zoombar"><button id="z-m" aria-label="Reducir">−</button><span id="z-v">100 %</span><button id="z-p" aria-label="Ampliar">+</button></div>`
              : `<img id="v-img" src="${url}" alt="">`}
      ${docs.length > 1 ? `<div class="nav"><button id="v-p">‹</button><button id="v-n">›</button></div>` : ''}`;
    $('#v-x').onclick = close;
    if ($('#v-p')) { $('#v-p').onclick = () => { i = (i - 1 + docs.length) % docs.length; show(); }; $('#v-n').onclick = () => { i = (i + 1) % docs.length; show(); }; }
    if (!blob) return;
    if (!isPdf) {
      const img = $('#v-img');
      img.onerror = () => { img.replaceWith(Object.assign(document.createElement('div'), { className: 'vmsg', textContent: 'No se puede mostrar esta imagen. Usa «Comprobar documentos» en la pestaña Copia.' })); };
      zoomable(img, vw); return;
    }
    $('#v-sh').onclick = () => shareOriginal(d, blob, url);
    try { pdfDoc = await openPDF(await readDocBytes(d)); }
    catch (e) { $('#v-pdf').innerHTML = `<div class="vmsg">No se puede abrir este PDF (${esc(e.message)}). Prueba «Compartir» para abrir el original en otra app.</div>`; return; }
    renderPDF(pdfDoc, $('#v-pdf'));
  };
  vw.classList.remove('hidden'); show();
}
async function shareOriginal(d, blob, url) {
  const file = new File([blob], d.nombre_original && /\.pdf$/i.test(d.nombre_original) ? d.nombre_original : 'documento.pdf', { type: 'application/pdf' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  window.open(url, '_blank');
}
async function renderPDF(pdf, wrap) {
  const n = pdf.numPages; $('#v-t').textContent = `PDF · ${n} página${n > 1 ? 's' : ''}`;
  let zoom = 1; const dpr = Math.min(window.devicePixelRatio || 1, 2);
  wrap.innerHTML = Array.from({ length: n }, (_, k) => `<div class="pg-box" data-p="${k + 1}"><canvas></canvas><span class="pg-n">${k + 1} / ${n}</span></div>`).join('');
  const boxes = [...wrap.querySelectorAll('.pg-box')]; const rendered = new Map();
  const first = await pdf.getPage(1); const vp1 = first.getViewport({ scale: 1 });
  const baseW = () => wrap.clientWidth - 16;
  const size = () => boxes.forEach(b => { const w = baseW() * zoom; b.style.width = w + 'px'; b.style.height = (w * vp1.height / vp1.width) + 'px'; });
  const draw = async b => {
    const p = +b.dataset.p, key = p + '@' + zoom; if (rendered.get(p) === key) return; rendered.set(p, key);
    const page = await pdf.getPage(p); const v0 = page.getViewport({ scale: 1 });
    let scale = (baseW() * zoom / v0.width) * dpr; const maxPx = 16e6; if (v0.width * v0.height * scale * scale > maxPx) scale = Math.sqrt(maxPx / (v0.width * v0.height));
    const vp = page.getViewport({ scale }); const c = b.querySelector('canvas');
    c.width = Math.floor(vp.width); c.height = Math.floor(vp.height); c.style.width = '100%'; c.style.height = (baseW() * zoom * v0.height / v0.width) + 'px';
    b.style.height = c.style.height;
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise.catch(() => {});
    b.dataset.ok = '1';
  };
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) draw(e.target); }), { root: wrap, rootMargin: '600px 0px' });
  size(); boxes.forEach(b => io.observe(b));
  const setZoom = z => { zoom = Math.max(1, Math.min(4, z)); $('#z-v').textContent = Math.round(zoom * 100) + ' %'; size(); boxes.forEach(b => { const r = b.getBoundingClientRect(); if (r.bottom > -600 && r.top < innerHeight + 600) draw(b); }); };
  $('#z-p').onclick = () => setZoom(zoom + 0.5); $('#z-m').onclick = () => setZoom(zoom - 0.5);
  let lastTap = 0; wrap.addEventListener('click', () => { const t = Date.now(); if (t - lastTap < 300) setZoom(zoom > 1 ? 1 : 2); lastTap = t; });
  wrap.__pdfTest = { pages: n, rendered: () => boxes.filter(b => b.dataset.ok).length };
}
function zoomable(img, box) {
  let s = 1, x = 0, y = 0, base = 1; const pts = new Map(); let start = null, lastTap = 0;
  const apply = () => { img.style.transform = `translate(${x}px,${y}px) scale(${s})`; };
  const fit = () => { const W = box.clientWidth, H = box.clientHeight; base = Math.min(W / img.naturalWidth, H / img.naturalHeight); s = base; x = (W - img.naturalWidth * s) / 2; y = (H - img.naturalHeight * s) / 2; apply(); };
  img.onload = fit; if (img.complete && img.naturalWidth) fit();
  const zoomAt = (ns, cx, cy) => { ns = Math.max(base, Math.min(base * 6, ns)); x = cx - (cx - x) * ns / s; y = cy - (cy - y) * ns / s; s = ns; apply(); };
  box.onpointerdown = e => { if (e.target.closest('button,a')) return; box.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const now = Date.now(); if (pts.size === 1 && now - lastTap < 280) { s > base * 1.05 ? fit() : zoomAt(base * 2.5, e.clientX, e.clientY); } lastTap = now; start = null; };
  box.onpointermove = e => { if (!pts.has(e.pointerId)) return; const prev = pts.get(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) { const [a, b] = [...pts.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      if (start) { zoomAt(s * d / start.d, cx, cy); x += cx - start.cx; y += cy - start.cy; apply(); } start = { d, cx, cy }; }
    else if (pts.size === 1 && s > base * 1.01) { x += e.clientX - prev.x; y += e.clientY - prev.y; apply(); } };
  const up = e => { pts.delete(e.pointerId); start = null; if (s <= base * 1.01) fit(); };
  box.onpointerup = up; box.onpointercancel = up;
  box.onwheel = e => { e.preventDefault(); zoomAt(s * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX, e.clientY); };
}

/* ---------- Procesado de documentos nuevos (se guardan como ArrayBuffer) ---------- */
async function decodeImage(file) {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { return await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('Formato de imagen no compatible')); im.src = URL.createObjectURL(file); }); }
}
function canvasJPEG(src, max, q) {
  const w0 = src.width || src.naturalWidth, h0 = src.height || src.naturalHeight; const k = Math.min(1, max / Math.max(w0, h0));
  const c = document.createElement('canvas'); c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, c.width, c.height);
  return new Promise(res => c.toBlob(b => res(b), 'image/jpeg', q));
}
async function processFile(file) {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    const data = await file.arrayBuffer(); // PDF original completo, byte a byte
    if (!isPDFBytes(new Uint8Array(data))) throw new Error('el archivo no es un PDF válido');
    let mini = null; try { const t = await pdfThumb(data); mini = t ? await t.arrayBuffer() : null; } catch {}
    return { tipo: 'pdf', mime: 'application/pdf', data, mini_data: mini, huella: await sha256(data), bytes: data.byteLength, nombre_original: file.name || 'documento.pdf' };
  }
  const img = await decodeImage(file);
  const data = await (await canvasJPEG(img, 2000, 0.82)).arrayBuffer(), mini = await (await canvasJPEG(img, 360, 0.75)).arrayBuffer();
  return { tipo: 'imagen', mime: 'image/jpeg', data, mini_data: mini, huella: await sha256(data), bytes: data.byteLength, nombre_original: file.name || 'foto.jpg' };
}

/* ---------- Añadir ---------- */
function vAnadir() {
  $('#view').innerHTML = `<h1>Añadir</h1>
    <button class="opt hot" id="o-cam"><span class="ic"><svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg></span><span><b>Fotografiar factura</b><small>Usa la cámara del iPhone</small></span></button>
    <button class="opt" id="o-file"><span class="ic"><svg viewBox="0 0 24 24"><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5M12 11v6M9 14l3 3 3-3"/></svg></span><span><b>Importar PDF o imagen</b><small>Desde Archivos o Fotos · varias páginas</small></span></button>
    <button class="opt" id="o-man"><span class="ic"><svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg></span><span><b>Introducir a mano</b><small>Sin documento, o lo añades después</small></span></button>`;
  $('#o-cam').onclick = () => pickFiles('camera', files => openForm(null, [], files));
  $('#o-file').onclick = () => pickFiles('files', files => openForm(null, [], files));
  $('#o-man').onclick = () => openForm();
}
function pickFiles(kind, cb) {
  const inp = kind === 'camera' ? $('#in-camera') : kind === 'photo' ? $('#in-photo') : $('#in-files');
  inp.value = ''; inp.onchange = () => { const f = [...inp.files]; if (f.length) cb(f); }; inp.click();
}

/* ---------- Adjuntar desde el detalle ---------- */
function chooseAttachment(onFiles) {
  if ($('.attach-modal')) return;
  const m = document.createElement('div'); m.className = 'modal attach-modal';
  m.innerHTML = `<div class="box" role="dialog" aria-modal="true" aria-label="Añadir documento">
    <b style="font-size:18px">Añadir documento</b>
    <div class="acts mt">
      <button class="btn primary" data-pick="camera">Fotografiar</button>
      <button class="btn ghost" data-pick="photo">Elegir foto</button>
      <button class="btn ghost" data-pick="files">PDF o archivo</button>
      <button class="btn ghost" data-pick="cancel">Cancelar</button>
    </div></div>`;
  m.onclick = e => {
    const kind = e.target.closest('[data-pick]')?.dataset.pick;
    if (!kind && e.target !== m) return;
    m.remove();
    // Llamar al selector directamente desde el toque del usuario (Safari/iOS).
    if (kind && kind !== 'cancel') pickFiles(kind, onFiles);
  };
  document.body.appendChild(m);
}

// Solo añade documentos nuevos: nunca edita ni reescribe los registros existentes.
async function appendInterventionDocs(id, processed) {
  if (!processed.length) return {added:0, duplicate:0};
  const tx = db.transaction(['intervenciones','documentos','meta'], 'readwrite');
  const done = txDone(tx);
  const ds = tx.objectStore('documentos'), meta = tx.objectStore('meta');
  let added = 0, duplicate = 0, failure;
  // En Safari, encolar todas las escrituras dentro del último callback IDB,
  // sin esperar promesas externas que puedan cerrar la transacción.
  const reads = [
    tx.objectStore('intervenciones').get(id),
    ds.index('intervencion_id').getAll(id),
    meta.get('cambios'),
    ...processed.map(d => ds.index('huella').getAll(d.huella))
  ];
  let remaining = reads.length;
  reads.forEach(r => r.onsuccess = () => {
    if (--remaining !== 0) return;
    try {
      const [rec, docs, changes, ...matches] = reads.map(r => r.result);
      if (!rec) throw new Error('La intervención ya no existe');
      let page = Math.max(0, ...docs.map(d => d.pagina || 0));
      const seen = new Set(), now = new Date().toISOString();
      processed.forEach((d,i) => {
        if (matches[i].length || seen.has(d.huella)) { duplicate++; return; }
        seen.add(d.huella);
        ds.add({...d, id:uuid(), intervencion_id:id, pagina:++page, creado:now});
        added++;
      });
      if (added) {
        syncedMeta(tx);
        meta.put({k:'cambios',v:(changes?.v || 0)+1});
      }
    } catch (e) { failure = e; tx.abort(); }
  }); // Un error de lectura o escritura aborta la transacción completa por defecto.
  try { await done; } catch (e) { throw failure || e; }
  if (added) cloudChanged();
  return {added, duplicate};
}
async function addDetailFiles(id, files, sh, add) {
  if (!add.isConnected || add.disabled || !files.length) return;
  const controls = [add, ...sh.querySelectorAll('#d-back,#d-edit,#d-del,.th[data-i]')];
  controls.forEach(b => b.disabled = true);
  add.setAttribute('aria-busy','true'); add.querySelector('small').textContent = 'Añadiendo…';
  let failed = 0; const processed = [];
  try {
    for (const f of files) {
      try { processed.push(await processFile(f)); }
      catch { failed++; }
    }
    const result = await appendInterventionDocs(id, processed);
    if (result.added) {
      await load(); go(S.tab);
      await openDetail(id);
    }
    const summary = [
      result.added ? (result.added === 1 ? 'Documento añadido' : result.added + ' documentos añadidos') : '',
      result.duplicate ? (result.duplicate === 1 ? 'Documento repetido (no añadido)' : result.duplicate + ' repetidos (no añadidos)') : '',
      failed ? (failed === 1 ? 'No se pudo leer un archivo' : 'No se pudieron leer ' + failed + ' archivos') : ''
    ].filter(Boolean).join(' · ');
    toast(summary || 'No se añadió ningún documento', 4500);
  } catch (e) { toast('No se pudo añadir: '+e.message, 5000); }
  finally {
    if (add.isConnected) {
      controls.forEach(b => b.disabled = false);
      add.removeAttribute('aria-busy'); add.querySelector('small').textContent = 'Añadir';
    }
  }
}

/* ---------- Formulario (alta / edición) ---------- */
async function openForm(x = null, existingDocs = [], newFiles = [], focusWork = null) {
  const edit = !!x; x = x || { fecha: todayISO() };
  const k = kpis();
  const talleres = [...new Set(S.items.map(i => (i.taller || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  let keep = existingDocs.slice(); const removed = []; const pending = []; let busy = false;
  const sh = $('#sheet');
  sh.innerHTML = `<div class="bar"><button id="f-cancel">Cancelar</button><span class="ttl">${edit ? 'Editar' : 'Nuevo mantenimiento'}</span><span style="width:70px"></span></div>
    <form class="form" id="frm" autocomplete="off" novalidate>
      <div class="form-scroll">
      <div class="two"><div><label>Fecha *</label><input type="date" name="fecha" required value="${esc(x.fecha)}"></div>
      <div><label>Kilometraje</label><input name="km" inputmode="numeric" placeholder="${k.ultimo ? group3(String(k.ultimo.km)) : 'Opcional'}" value="${x.km != null ? group3(String(x.km)) : ''}"></div></div>
      ${k.ultimo && !edit ? `<div class="hint">Último registrado: ${kmf(k.ultimo.km)} (${fdate(k.ultimo.fecha)})</div>` : ''}
      <label>Taller</label><input name="taller" list="dl-t" placeholder="Opcional" value="${esc(x.taller || '')}"><datalist id="dl-t">${talleres.map(t => `<option value="${esc(t)}">`).join('')}</datalist>
      <label>Descripción</label><textarea name="descripcion" placeholder="Trabajo realizado">${esc(x.descripcion || '')}</textarea>
      <label>Importe total (IVA incluido) *</label><input name="importe" inputmode="decimal" placeholder="0,00 €" value="${x.importe != null ? String(x.importe.toFixed(2)).replace('.', ',') : ''}">
      <section class="work-form-section" id="f-work-section">
        <h2>Trabajos realizados <span class="sub" id="f-work-count"></span></h2>
        <div id="f-works">${workItems(x).map((w,i) => workEditorHTML(w,focusWork === i)).join('')}</div>
        <button type="button" class="work-add card" id="f-add-work">＋ Añadir trabajo</button>
        <div class="hint" id="f-work-balance"></div>
      </section>
      <label>Documentos</label><div class="thumbs" id="f-docs"></div>
      <div class="two mt"><button type="button" class="btn ghost small" id="f-cam" style="width:100%">📷 Fotografiar</button><button type="button" class="btn ghost small" id="f-file" style="width:100%">📄 Archivo</button></div>
      <details class="more" ${x.categoria || x.observaciones ? 'open' : ''}><summary>Categoría y observaciones</summary>
        <label>Categoría</label><select name="categoria"><option value="">Sin categoría</option>${CATEGORIAS.map(c => `<option ${x.categoria === c ? 'selected' : ''}>${c}</option>`).join('')}</select>
        <label>Observaciones</label><textarea name="observaciones" placeholder="Opcional">${esc(x.observaciones || '')}</textarea></details>
      </div>
      <div class="savebar"><button class="btn primary" type="submit" id="f-save">Guardar</button></div>
    </form>`;
  sh.classList.remove('hidden'); sh.scrollTop = 0;
  const workBox = $('#f-works');
  const updateWorkInfo = () => {
    const n = workBox.querySelectorAll('.work-editor').length;
    $('#f-work-count').textContent = n ? '('+n+')' : '';
    const total = parseNum($('#frm [name="importe"]').value);
    const ws = readWorkEditors(workBox);
    const valid = ws.every(w => w.importe == null || Number.isFinite(w.importe) && w.importe >= 0);
    const assigned = ws.reduce((sum,w) => sum + (Number.isFinite(w.importe) ? cents(w.importe) : 0),0);
    const el = $('#f-work-balance');
    el.classList.toggle('work-warning', valid && Number.isFinite(total) && assigned > cents(total));
    el.textContent = !n ? '' : !valid ? 'Revisa los importes de los trabajos.' : Number.isFinite(total)
      ? assigned > cents(total) ? 'Los trabajos superan el importe total.' : 'Desglosado: '+eur(assigned/100)+' · Sin desglosar: '+eur((cents(total)-assigned)/100)
      : 'Los importes de trabajo son opcionales y forman parte del total.';
  };
  const bindWork = el => {
    const desc = el.querySelector('[data-work-desc]');
    desc.addEventListener('input', () => { el.querySelector('.work-summary').textContent = desc.value.trim() || 'Nuevo trabajo'; });
    el.addEventListener('input',updateWorkInfo);
    el.addEventListener('change',updateWorkInfo);
    el.querySelector('.work-remove').onclick = () => { if (!busy) { el.remove(); updateWorkInfo(); } };
  };
  const addWork = () => {
    if (busy) return;
    workBox.insertAdjacentHTML('beforeend', workEditorHTML({id:uuid()}, true));
    const el = workBox.lastElementChild;
    bindWork(el); updateWorkInfo();
    requestAnimationFrame(() => el.scrollIntoView({block:'nearest'}));
    return el;
  };
  workBox.querySelectorAll('.work-editor').forEach(bindWork);
  $('#f-add-work').onclick = addWork;
  $('#frm [name="importe"]').addEventListener('input',updateWorkInfo);
  updateWorkInfo();
  if (focusWork === 'new') addWork();
  else if (Number.isInteger(focusWork)) requestAnimationFrame(() => workBox.querySelectorAll('.work-editor')[focusWork]?.scrollIntoView({block:'start'}));
  const drawDocs = () => {
    const box = $('#f-docs'); const list = [...keep.map(d => ({ d, src: 'k' })), ...pending.map(d => ({ d, src: 'p' }))];
    box.innerHTML = list.map((o, i) => { const m = docMini(o.d); return `<div class="th">${m ? `<img src="${objURL(m)}" alt="">` : '<span>PDF</span>'}<span class="pg">${i + 1}</span><button type="button" class="x" data-i="${i}">×</button></div>`; }).join('') +
      (list.length ? '' : '<div class="sub">Sin documentos</div>');
    box.querySelectorAll('.x').forEach(b => b.onclick = () => { if(busy)return; const o = list[+b.dataset.i]; if (o.src === 'k') { keep = keep.filter(d => d !== o.d); removed.push(o.d); } else pending.splice(pending.indexOf(o.d), 1); drawDocs(); });
  };
  const addFiles = async files => {
    if (busy) return;
    busy = true;
    const controls = ['f-save','f-cancel','f-cam','f-file'].map(id=>$('#'+id));
    controls.forEach(b=>b.disabled=true);
    for (const f of files) {
      try {
        const d = await processFile(f);
        const dup = (await byIndex('documentos', 'huella', d.huella)).find(e => !removed.some(r => r.id === e.id));
        if (dup || pending.some(p => p.huella === d.huella)) {
          const owner = dup && S.items.find(i => i.id === dup.intervencion_id);
          toast(owner ? `Ese documento ya está guardado (${fdate(owner.fecha)}). No se ha duplicado.` : 'Documento repetido. No se ha duplicado.', 3500); continue;
        }
        pending.push(d);
      } catch (e) { toast('No se pudo leer ' + (f.name || 'el archivo') + ': ' + e.message, 4000); }
    }
    busy = false; controls.forEach(b=>b.disabled=false);
    drawDocs();
  };
  drawDocs();
  $('#f-cancel').onclick = () => { if (edit && focusWork !== null) openDetail(x.id); else closeSheet(); };
  $('#f-cam').onclick = () => pickFiles('camera', addFiles);
  $('#f-file').onclick = () => pickFiles('files', addFiles);
  $('#frm').onsubmit = async e => {
    e.preventDefault(); if(busy || $('#f-save').disabled)return; const fd = new FormData(e.target);
    const fecha = fd.get('fecha'); const km = parseNum(fd.get('km')); const importe = parseNum(fd.get('importe'));
    if (!fecha) return toast('La fecha es obligatoria');
    if (Number.isNaN(km) || (km != null && km < 0)) return toast('Kilometraje no válido');
    if (importe == null || Number.isNaN(importe) || importe < 0) return toast('Indica un importe válido');
    const trabajos = readWorkEditors(workBox);
    const workError = validateWorks(trabajos, round2(importe));
    if (workError) { $('#f-work-section').scrollIntoView({block:'start'}); return toast(workError, 4000); }
    $('#f-save').disabled = true;
    const newCar=!S.vehiculo; if(newCar)S.vehiculo={id:uuid(),nombre:'Mi coche'};
    const now = new Date().toISOString();
    const rec = Object.assign({}, x, { id: x.id || uuid(), vehiculo_id: x.vehiculo_id || S.vehiculo.id, fecha, km: km == null ? null : Math.round(km),
      taller: (fd.get('taller') || '').trim() || null, descripcion: (fd.get('descripcion') || '').trim(), importe: round2(importe),
      categoria: fd.get('categoria') || null, observaciones: (fd.get('observaciones') || '').trim() || null, creado: x.creado || now, modificado: now });
    if (trabajos.length || Object.prototype.hasOwnProperty.call(x,'trabajos')) rec.trabajos = trabajos;
    const tx = db.transaction(['vehiculos','intervenciones', 'documentos','meta'], 'readwrite'); syncedMeta(tx);
    if(newCar)tx.objectStore('vehiculos').add(S.vehiculo);
    tx.objectStore('intervenciones').put(rec);
    // R1 (incidencia 001): los documentos existentes NO se vuelven a escribir nunca al editar.
    // Reescribir un Blob leído de IndexedDB puede invalidar su contenido en Safari/iOS.
    removed.forEach(d => tx.objectStore('documentos').delete(d.id));
    const maxPag = keep.reduce((m, d) => Math.max(m, d.pagina || 0), 0);
    pending.forEach((d, i) => tx.objectStore('documentos').add(Object.assign(d, { id: uuid(), intervencion_id: rec.id, pagina: maxPag + i + 1, creado: now })));
    try { await txDone(tx); } catch (err) { if(newCar)S.vehiculo=null; $('#f-save').disabled = false; return toast('Error al guardar: ' + err.message, 4000); }
    await markChanged(); await load(); closeSheet();
    if (edit) { go(S.tab); openDetail(rec.id); } else go(S.tab === 'anadir' ? 'inicio' : S.tab);
    toast(edit ? 'Cambios guardados' : 'Mantenimiento guardado');
  };
  if (newFiles.length) await addFiles(newFiles);
}

/* ---------- Estadísticas ---------- */
function vEstadisticas() {
  const v = $('#view'); const k = kpis();
  if (!S.items.length) { v.innerHTML = '<h1>Estadísticas</h1><div class="empty">Aún no hay datos</div>'; return; }
  const ys = S.items.map(x => +x.fecha.slice(0, 4)); const y0 = Math.min(...ys), y1 = Math.max(...ys);
  const porAnio = []; for (let y = y0; y <= y1; y++) porAnio.push({ y, v: round2(S.items.filter(x => x.fecha.startsWith(String(y))).reduce((s, x) => s + x.importe, 0)) });
  const tall = Object.create(null); S.items.forEach(x => { const key = workshopFilter(x.taller); tall[key] ??= { key, n: (x.taller || '').trim() || 'Sin taller', v: 0, c: 0 }; tall[key].v += x.importe; tall[key].c++; });
  const tl = Object.values(tall).sort((a, b) => b.v - a.v); const tmax = tl[0]?.v || 1;
  const cpk = costePorKm();
  const cats = categorySpending(S.items), cmax = Math.max(1,...cats.map(c => Math.abs(c.amount)));
  v.innerHTML = `<h1>Estadísticas</h1>
    <div class="grid2"><div class="card pad stat"><div class="l">Gasto histórico</div><div class="v num">${eur(k.total)}</div><div class="sub">${S.items.length} intervenciones</div></div>
    <div class="card pad stat"><div class="l">Coste por km</div><div class="v num">${cpk ? cpk.valor.toFixed(3).replace('.', ',') + ' €' : '—'}</div><div class="sub">${cpk ? 'por kilómetro' : 'Datos insuficientes'}</div></div></div>
    ${cpk ? `<div class="legend" style="margin:8px 4px 0">Periodo ${fdate(cpk.desde.fecha)} – ${fdate(cpk.hasta.fecha)} · ${kmf(cpk.dkm)} recorridos · ${eur(cpk.coste)} en intervenciones posteriores a la primera lectura y hasta la última.</div>` : ''}
    <h2>Gasto por año</h2><div class="card pad">${barChartYears(porAnio)}<div id="year-selection"></div></div>
    <h2>Gasto por taller</h2><div class="card pad bars">${tl.map(t => `<button class="b stat-select" data-workshop="${esc(t.key)}"><div class="n">${esc(t.n)}</div><div class="track"><div class="fill" style="width:${(t.v / tmax * 100).toFixed(1)}%"></div></div><div class="num">${eur0(t.v)}</div></button>`).join('')}
      <div id="workshop-selection"></div><div class="legend">Los talleres se agrupan por su nombre tal como está escrito.</div></div>
    <h2>Gasto por categoría</h2><div class="card pad bars">${cats.map(c => `<div class="b"><div class="n" title="${esc(c.label)}">${esc(c.label)}</div><div class="track"><div class="fill" style="width:${(Math.abs(c.amount)/cmax*100).toFixed(1)}%"></div></div><div class="num">${eur(c.amount)}</div></div>`).join('') || '<div class="sub">Sin importes registrados</div>'}<div class="legend">Solo se asignan importes conocidos. En intervenciones con trabajos, el resto queda sin desglosar. El total de cada factura se cuenta una sola vez.</div></div>
    <h2>Evolución del kilometraje</h2><div class="card pad">${kmChart(k.conKm)}<div class="legend">Solo lecturas reales (${k.conKm.length} en total, ${manualKm().length} manuales).</div></div>`;
  bindStats(porAnio,tl);
}
function barChartYears(d) {
  const W = 340, H = 180, pl = 4, pb = 22, pt = 18, max = Math.max(...d.map(x => x.v), 1), bw = (W - pl * 2) / d.length;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Gasto por año">${d.map((x, i) => { const h = (H - pb - pt) * x.v / max, xx = pl + i * bw;
    return `<g data-year="${x.y}" role="button" tabindex="0" aria-label="${x.y}: ${eur(x.v)}"><rect class="year-hit" x="${xx.toFixed(1)}" y="0" width="${bw.toFixed(1)}" height="${H}" fill="transparent"/><rect class="year-bar" x="${(xx + bw * .18).toFixed(1)}" y="${(H - pb - h).toFixed(1)}" width="${(bw * .64).toFixed(1)}" height="${Math.max(h, x.v ? 1 : 0).toFixed(1)}" rx="3" fill="${x.y === new Date().getFullYear() ? 'var(--accent)' : 'currentColor'}" opacity="${x.y === new Date().getFullYear() ? 1 : .78}"><title>${x.y}: ${eur(x.v)}</title></rect>
      <text x="${(xx + bw / 2).toFixed(1)}" y="${H - 6}" font-size="9" text-anchor="middle" fill="var(--sub)">${String(x.y).slice(2)}</text>
      ${x.v === max ? `<text x="${(xx + bw / 2).toFixed(1)}" y="${(H - pb - h - 5).toFixed(1)}" font-size="9.5" text-anchor="middle" font-weight="700" fill="currentColor">${eur0(x.v)}</text>` : ''}</g>`; }).join('')}</svg>
    <div class="legend">Máximo: ${d.reduce((a, b) => b.v > a.v ? b : a).y}. Toca una barra para ver el importe (año actual en rojo).</div>`;
}
function kmChart(pts) {
  if (pts.length < 2) return '<div class="sub">Se necesitan al menos dos lecturas.</div>';
  const W = 340, H = 180, pl = 36, pr = 8, pt = 10, pb = 22;
  const t = p => new Date(p.fecha).getTime(); const t0 = t(pts[0]), t1 = t(pts[pts.length - 1]);
  const k0 = Math.floor(Math.min(...pts.map(p => p.km)) / 50000) * 50000, k1 = Math.ceil(Math.max(...pts.map(p => p.km)) / 50000) * 50000;
  const X = p => pl + (W - pl - pr) * (t(p) - t0) / (t1 - t0 || 1), Y = km => pt + (H - pt - pb) * (1 - (km - k0) / (k1 - k0 || 1));
  const ticks = []; const step=Math.max(50000,Math.ceil((k1-k0)/350000)*50000); for (let kk = k0; kk <= k1; kk += step) ticks.push(kk);
  const yrs = [...new Set(pts.map(p => p.fecha.slice(0, 4)))];
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Evolución del kilometraje">
    ${ticks.map(kk => `<line x1="${pl}" x2="${W - pr}" y1="${Y(kk)}" y2="${Y(kk)}" stroke="var(--line)"/><text x="${pl - 4}" y="${Y(kk) + 3}" font-size="9" text-anchor="end" fill="var(--sub)">${kk / 1000}k</text>`).join('')}
    <polyline fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linejoin="round" points="${pts.map(p => `${X(p).toFixed(1)},${Y(p.km).toFixed(1)}`).join(' ')}"/>
    ${pts.map(p => `<circle cx="${X(p).toFixed(1)}" cy="${Y(p.km).toFixed(1)}" r="3" fill="var(--card)" stroke="var(--accent)" stroke-width="1.8"><title>${fdate(p.fecha)}: ${kmf(p.km)}</title></circle>`).join('')}
    <text x="${pl}" y="${H - 6}" font-size="9" fill="var(--sub)">${yrs[0]}</text><text x="${W - pr}" y="${H - 6}" font-size="9" text-anchor="end" fill="var(--sub)">${yrs[yrs.length - 1]}</text></svg>`;
}

/* ---------- Copia de seguridad / restauración / diagnóstico ---------- */
async function vCopia() {
  const bs = await backupStatus(); const est = navigator.storage?.estimate ? await navigator.storage.estimate() : null;
  const persist = navigator.storage?.persisted ? await navigator.storage.persisted() : null;
  const nd = Object.values(S.docCount).reduce((a, b) => a + b, 0); const ne = (await all('extra_docs')).length;
  $('#view').innerHTML = `<h1>Copia</h1>
    ${cloudCard()}
    <div class="card pad"><dl class="kv"><dt>Intervenciones</dt><dd class="num">${S.items.length}</dd><dt>Facturas</dt><dd class="num">${nd}</dd><dt>Otros documentos</dt><dd class="num">${ne}</dd>
      <dt>Última copia</dt><dd>${bs.ultima ? fdate(bs.ultima.slice(0, 10)) : 'Nunca'}</dd><dt>Cambios sin copia</dt><dd class="num">${bs.cambios}</dd>
      ${est ? `<dt>Espacio usado</dt><dd class="num">${(est.usage / 1048576).toFixed(1).replace('.', ',')} MB</dd>` : ''}
      <dt>Almacenamiento persistente</dt><dd>${persist == null ? '—' : persist ? 'Sí' : 'No concedido'}</dd></dl></div>
    <button class="btn primary mt" id="c-bk"><svg viewBox="0 0 24 24"><path d="M12 3v12M7 10l5 5 5-5M5 21h14"/></svg>Hacer copia completa</button>
    <p class="sub" style="margin:8px 4px">Se genera un ZIP verificado con todos los datos y facturas. En el menú Compartir elige <b>Guardar en Archivos → iCloud Drive</b>.</p>
    <h2>Integridad</h2>
    <button class="btn ghost" id="c-dg">Comprobar documentos</button>
    <p class="sub" style="margin:8px 4px">Revisa cada documento guardado sin modificar nada.</p>
    <h2>Restaurar o importar</h2>
    <button class="btn ghost" id="c-rs">Elegir archivo ZIP…</button>
    <p class="sub" style="margin:8px 4px">Sirve para una copia de Mi Taller o para el historial migrado. Se verifica antes de tocar nada y no crea duplicados.</p>
    <button class="btn ghost mt hidden" id="c-recovery">Exportar copia de recuperación</button>
    <p class="sub version" id="ver" style="margin:28px 4px 0;text-align:center">Mi Taller ${APP_LABEL}<br>versión ${APP_VERSION} · Datos locales y sincronización opcional</p>`;
  bindCloudCard();
  $('#c-bk').onclick = () => doBackup();
  $('#c-rs').onclick = () => pickZip();
  $('#c-dg').onclick = () => openDiagnostico();
  if(await getMeta('cloud_recovery',null)){const b=$('#c-recovery');if(b){b.classList.remove('hidden');b.onclick=exportCloudRecovery;}}
}

/* --- Diagnóstico de documentos: ESTRICTAMENTE DE SOLO LECTURA (no escribe en IndexedDB) --- */
async function checkDoc(d) {
  const r = { id: d.id, estado: 'correcto', detalle: '', paginas: null, formato: formatoDoc(d), bytes: null, mini: 'sin miniatura' };
  let bytes;
  try { bytes = await readDocBytes(d); }
  catch (e) { r.estado = 'inaccesible'; r.detalle = e.message; return r; }
  const u8 = new Uint8Array(bytes); r.bytes = u8.length;
  if (!u8.length) { r.estado = 'danado'; r.detalle = 'Contenido vacío (0 bytes)'; return r; }
  if (d.huella) { const h = await sha256(bytes); if (h !== d.huella) { r.estado = 'danado'; r.detalle = 'El contenido no coincide con su huella original'; return r; } }
  if (d.tipo === 'pdf') {
    if (!isPDFBytes(u8)) { r.estado = 'danado'; r.detalle = 'No tiene cabecera PDF'; return r; }
    if (!pdfHasEOF(u8)) { r.estado = 'danado'; r.detalle = 'PDF incompleto (falta el final del archivo)'; return r; }
    try { const pdf = await openPDF(bytes); r.paginas = pdf.numPages; await pdf.getPage(1); pdf.destroy(); }
    catch (e) { r.estado = 'visualizacion'; r.detalle = 'Contenido íntegro, pero no se puede interpretar el PDF: ' + e.message; return r; }
    if (r.paginas > 1) r.detalle = `PDF completo de ${r.paginas} páginas (la V1.0 solo mostraba la primera; R1 muestra todas)`;
  } else {
    if (!isJPEGBytes(u8) && !isPNGBytes(u8)) { r.estado = 'danado'; r.detalle = 'Formato de imagen no reconocido'; return r; }
    try { const bmp = await createImageBitmap(new Blob([bytes], { type: mimeOf(d) })); bmp.close && bmp.close(); }
    catch (e) { r.estado = 'visualizacion'; r.detalle = 'Contenido íntegro, pero la imagen no se puede decodificar'; return r; }
  }
  try { const m = await readMiniBytes(d); r.mini = m ? (m.byteLength ? 'correcta' : 'vacía') : 'sin miniatura'; } catch { r.mini = 'inaccesible'; }
  return r;
}
const ESTADOS = { correcto: ['Correcto', '#30A46C'], visualizacion: ['Problema de visualización', '#F5A524'], danado: ['Dañado', 'var(--accent)'], inaccesible: ['Inaccesible', 'var(--accent)'] };
async function openDiagnostico() {
  const sh = $('#sheet');
  sh.innerHTML = `<div class="bar"><button id="g-x">‹ Atrás</button><span class="ttl">Comprobar documentos</span><span style="width:60px"></span></div>
    <p class="sub">Solo lectura: no se modifica ningún dato. ${APP_LABEL} · ${APP_VERSION}</p><div id="g-out" class="card pad">Comprobando…</div><div id="g-zip"></div>`;
  sh.classList.remove('hidden'); $('#g-x').onclick = closeSheet;
  const docs = [...await all('documentos'), ...await all('extra_docs')]; const its = Object.fromEntries((await all('intervenciones')).map(i => [i.id, i])); const ex=Object.fromEntries((await all('extras')).map(i=>[i.id,i]));
  const res = []; let k = 0;
  for (const d of docs) { res.push(Object.assign(await checkDoc(d), { doc: d, it: its[d.intervencion_id], owner: ex[d.owner_id] })); $('#g-out').textContent = `Comprobando ${++k} de ${docs.length}…`; }
  let foto = 'sin foto'; const v = S.vehiculo;
  if (v) { const fb = vehFoto(v); if (fb) { try { const b = await fb.arrayBuffer(); foto = b.byteLength ? 'correcta' : 'vacía'; } catch { foto = 'inaccesible'; } } }
  const cnt = st => res.filter(r => r.estado === st).length;
  const problemas = res.filter(r => r.estado !== 'correcto');
  const multi = res.filter(r => r.paginas > 1);
  const linea = r => `<li class="row" style="align-items:flex-start"><div class="main"><div class="t1" style="white-space:normal">${r.it ? fdate(r.it.fecha) + ' · ' + esc(r.it.descripcion || '') : r.owner ? esc(r.owner.kind === 'poliza' ? 'Seguro · '+r.owner.compania : 'Ficha del vehículo') : 'Documento sin vínculo'}</div>
      <div class="t2" style="white-space:normal">Pág. ${r.doc.pagina || '?'} · ${r.doc.tipo === 'pdf' ? 'PDF' : 'Imagen'} · ${esc(r.formato)}${r.bytes != null ? ' · ' + Math.round(r.bytes / 1024) + ' KB' : ''}<br>${esc(r.detalle)}</div></div>
      <div style="color:${ESTADOS[r.estado][1]};font-weight:600;font-size:13px;text-align:right">${ESTADOS[r.estado][0]}</div></li>`;
  $('#g-out').outerHTML = `<div class="card pad"><dl class="kv">
      <dt>Documentos revisados</dt><dd class="num">${res.length}</dd>
      <dt style="color:#30A46C">Correctos</dt><dd class="num">${cnt('correcto')}</dd>
      <dt>Problema de visualización</dt><dd class="num">${cnt('visualizacion')}</dd>
      <dt>Dañados</dt><dd class="num">${cnt('danado')}</dd>
      <dt>Inaccesibles</dt><dd class="num">${cnt('inaccesible')}</dd>
      <dt>PDF multipágina</dt><dd class="num">${multi.length}</dd>
      <dt>Formato V1.0 / R1</dt><dd class="num">${res.filter(r => r.formato.startsWith('Blob')).length} / ${res.filter(r => r.formato.startsWith('Array')).length}</dd>
      <dt>Foto del vehículo</dt><dd>${foto}</dd></dl>
      <div class="legend" style="margin-top:10px"><b>Dañado</b>: se lee, pero el contenido no es el original. <b>Inaccesible</b>: el registro existe pero su contenido no se puede leer. <b>Visualización</b>: contenido íntegro que no se puede mostrar.</div></div>
    ${problemas.length ? `<h2>Documentos con incidencias (${problemas.length})</h2><div class="card"><ul class="list">${problemas.map(linea).join('')}</ul></div>` : '<p class="sub mt" style="text-align:center">✔ Ningún documento con incidencias.</p>'}
    ${multi.length ? `<h2>PDF multipágina</h2><div class="card"><ul class="list">${multi.map(linea).join('')}</ul></div>` : ''}
    ${problemas.length ? `<h2>¿Se pueden recuperar?</h2><p class="sub">Compara, sin modificar nada, los documentos afectados con un ZIP (historial migrado o copia anterior).</p><button class="btn ghost" id="g-cmp">Comparar con un ZIP…</button>` : ''}`;
  window.__diag = res.map(r => ({ id: r.id, estado: r.estado, paginas: r.paginas, formato: r.formato, detalle: r.detalle }));
  if ($('#g-cmp')) $('#g-cmp').onclick = () => { const inp = $('#in-zip'); inp.value = ''; inp.onchange = () => inp.files[0] && compararZip(inp.files[0], problemas); inp.click(); };
}
async function compararZip(file, problemas) {
  const box = $('#g-zip'); box.innerHTML = '<p class="sub mt">Verificando ZIP…</p>';
  const r = await readZip(file);
  if (!r.data) { box.innerHTML = `<p class="sub mt">ZIP no válido: ${esc(r.errores[0])}</p>`; return; }
  const porId = Object.fromEntries([...(r.data.documentos || []), ...(r.data.documentos_extra || [])].map(d => [d.id, d]));
  const filas = [];
  for (const p of problemas) {
    const z = porId[p.id]; let estado;
    if (!z) estado = 'No está en este ZIP';
    else if (p.doc.huella && z.huella && z.huella !== p.doc.huella) estado = 'Mismo identificador, huella distinta: no recuperable desde este ZIP';
    else { const f = r.zip.file(z.archivo); if (!f) estado = 'Falta el archivo en el ZIP';
      else { const h = await sha256(await f.async('arraybuffer')); estado = h === (p.doc.huella || z.huella) ? '✔ Recuperable: identificador, huella y contenido verificados' : 'El archivo del ZIP no coincide con la huella: no recuperable'; } }
    filas.push({ p, estado });
  }
  const ok = filas.filter(f => f.estado.startsWith('✔')).length;
  box.innerHTML = `<h2>Resultado de la comparación</h2><div class="card"><ul class="list">${filas.map(f => `<li class="row"><div class="main"><div class="t1" style="white-space:normal">${f.p.it ? fdate(f.p.it.fecha) + ' · pág. ' + (f.p.doc.pagina || '?') : f.p.id}</div><div class="t2" style="white-space:normal">${esc(f.estado)}</div></div></li>`).join('')}</ul></div>
    <p class="sub mt">${ok} de ${filas.length} documentos recuperables desde este ZIP${r.errores.length ? ' · Aviso: el ZIP tiene incidencias (' + esc(r.errores[0]) + ')' : ''}. No se ha modificado nada. La reparación requiere autorización (paso A3).</p>`;
  window.__cmp = filas.map(f => ({ id: f.p.id, estado: f.estado }));
}

/* --- Copia: nunca se genera una copia incompleta de forma silenciosa --- */
async function buildBackup(permitirIncompleta = false) {
  const zip = new JSZip(); const hashes = {}; const fallos = [];
  const add = async (path, bytes) => { zip.file(path, bytes, { binary: true }); hashes[path] = await sha256(bytes); };
  const readTx = db.transaction(['vehiculos','intervenciones','documentos','extras','extra_docs','meta'],'readonly');
  const [vehiculos,its,docs,extras,extraDocs,lineas,syncStamp] = await Promise.all(['vehiculos','intervenciones','documentos','extras','extra_docs'].map(n=>P(readTx.objectStore(n).getAll())).concat(P(readTx.objectStore('meta').get('lineas_originales')),P(readTx.objectStore('meta').get('sync_stamp'))));
  const itsById = Object.fromEntries(its.map(i => [i.id, i]));
  const vOut = [];
  for (const v of vehiculos) { const o = { ...v }; delete o.foto_blob; delete o.foto_data; delete o.foto; const fb = vehFoto(v);
    if (fb) { try { const b = await fb.arrayBuffer(); if (!b.byteLength) throw new Error('vacía'); o.foto = `vehiculo/${v.id}.jpg`; await add(o.foto, b); }
      catch (e) { fallos.push({ id: v.id, que: 'Foto del vehículo', motivo: 'inaccesible' }); } }
    vOut.push(o); }
  const dOut = [];
  for (const d of [...docs,...extraDocs]) {
    let bytes;
    try { bytes = await readDocBytes(d); if (!bytes.byteLength) throw Object.assign(new Error('vacío'), { tipo: 'danado' });
      if (d.huella && await sha256(bytes) !== d.huella) throw Object.assign(new Error('no coincide con su huella'), { tipo: 'danado' }); }
    catch (e) { const it = itsById[d.intervencion_id]; fallos.push({ id: d.id, que: (it ? fdate(it.fecha) + ' · ' + (it.descripcion || '') : 'Documento') + ' (pág. ' + (d.pagina || '?') + ')', motivo: e.tipo === 'danado' ? 'dañado' : 'inaccesible', intervencion_id: d.intervencion_id }); continue; }
    const o = { ...d }; delete o.blob; delete o.mini_blob; delete o.data; delete o.mini_data;
    o.archivo = `${d.owner_id?'documentos_extra':'documentos'}/${d.id}.${d.tipo === 'pdf' ? 'pdf' : 'jpg'}`; await add(o.archivo, bytes);
    let mini = null; try { mini = await readMiniBytes(d); } catch {}
    if (mini && mini.byteLength) { o.miniatura = `${d.owner_id?'documentos_extra':'documentos'}/${d.id}_mini.jpg`; await add(o.miniatura, mini); } else o.miniatura = null;
    dOut.push(o);
  }
  if (fallos.length && !permitirIncompleta) { const e = new Error('Copia incompleta'); e.fallos = fallos; throw e; }
  const data = { app: 'Mi Taller', tipo: 'copia', schema_version: SCHEMA, app_version: APP_VERSION, generado: new Date().toISOString(),
    incompleta: fallos.length > 0, documentos_omitidos: fallos,
    vehiculos: vOut, intervenciones: its, documentos: dOut.filter(d=>!d.owner_id), extras, documentos_extra:dOut.filter(d=>d.owner_id), lineas_originales: lineas?.v || [] };
  await add('data.json', new TextEncoder().encode(JSON.stringify(data)).buffer);
  const manifest = { app: 'Mi Taller', schema_version: SCHEMA, app_version: APP_VERSION, incompleta: fallos.length > 0, documentos_omitidos: fallos.length,
    recuentos: { intervenciones: its.length, documentos: data.documentos.length, extras:extras.length, documentos_extra:data.documentos_extra.length }, total: round2(its.reduce((s, x) => s + (x.importe || 0), 0)), archivos: hashes };
  zip.file('manifest.json', JSON.stringify(manifest, null, 1));
  return { blob: await zip.generateAsync({ type: 'blob', compression: 'STORE' }), manifest, fallos, syncStamp:syncStamp?.v||null };
}
async function doBackup() {
  toast('Preparando copia…', 60000);
  const cambiosAlInicio=await getMeta('cambios',0);
  let res;
  try { res = await buildBackup(false); }
  catch (e) {
    $('#toast').classList.add('hidden');
    if (!e.fallos) { toast('No se pudo hacer la copia: ' + e.message, 5000); return; }
    const lista = e.fallos.slice(0, 6).map(f => `• ${esc(f.que)}: <b>${f.motivo}</b>`).join('<br>') + (e.fallos.length > 6 ? `<br>… y ${e.fallos.length - 6} más` : '');
    const ok = await confirmBox('La copia no puede ser completa', `${e.fallos.length} documento(s) no se pueden leer correctamente:<br>${lista}<br><br>Puedes cancelar (recomendado) y revisar con «Comprobar documentos», o generar una copia marcada como <b>INCOMPLETA</b> que no incluye esos documentos.`, 'Cancelar', false, `Generar copia INCOMPLETA (sin ${e.fallos.length})`);
    if (ok !== 'extra') { toast('No se ha generado ninguna copia'); return; }
    toast('Preparando copia incompleta…', 60000);
    try { res = await buildBackup(true); } catch (e2) { toast('No se pudo hacer la copia: ' + e2.message, 5000); return; }
  }
  try {
    const { blob, manifest, fallos } = res;
    const chk = await readZip(blob);
    if (chk.errores.length) throw new Error('La verificación ha fallado: ' + chk.errores[0]);
    const name = `MiTaller_${todayISO()}${fallos.length ? '_INCOMPLETA' : ''}.zip`; const file = new File([blob], name, { type: 'application/zip' });
    $('#toast').classList.add('hidden');
    let hecho = false;
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'Copia de Mi Taller' }); hecho = true; }
      catch (e) { if (e.name === 'AbortError') { toast('Copia cancelada'); return; } }
    }
    if (!hecho) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30000); }
    if (!fallos.length) { await setMeta('ultima_copia', new Date().toISOString()); if(await getMeta('cambios',0)===cambiosAlInicio)await setMeta('cambios', 0); }
    toast(fallos.length ? `Copia INCOMPLETA guardada: faltan ${fallos.length} documento(s). La copia sigue pendiente.` : `Copia verificada: ${manifest.recuentos.intervenciones} intervenciones · ${manifest.recuentos.documentos} documentos`, 5000);
    go(S.tab);
  } catch (e) { toast('No se pudo hacer la copia: ' + e.message, 5000); }
}
function pickZip() { const inp = $('#in-zip'); inp.value = ''; inp.onchange = () => inp.files[0] && importZip(inp.files[0]); inp.click(); }
async function readZip(fileOrBlob) {
  const errores = []; let zip, manifest, data;
  try { zip = await JSZip.loadAsync(fileOrBlob); } catch { return { errores: ['No es un archivo ZIP válido'] }; }
  try { manifest = JSON.parse(await zip.file('manifest.json').async('string')); data = JSON.parse(await zip.file('data.json').async('string')); }
  catch { return { errores: ['Faltan manifest.json o data.json: no es una copia de Mi Taller'] }; }
  if (data.app !== 'Mi Taller') errores.push('El archivo no pertenece a Mi Taller');
  if ((data.schema_version || 0) > SCHEMA) errores.push('La copia procede de una versión más nueva de la app');
  for (const [path, h] of Object.entries(manifest.archivos || {})) {
    if (path === 'manifest.json') continue;
    const f = zip.file(path); if (!f) { errores.push('Falta ' + path); continue; }
    if (await sha256(await f.async('arraybuffer')) !== h) errores.push('Archivo dañado: ' + path);
  }
  if (manifest.recuentos) {
    if (manifest.recuentos.intervenciones !== data.intervenciones?.length) errores.push('El número de intervenciones no coincide con el manifiesto');
    if (manifest.recuentos.documentos !== data.documentos?.length) errores.push('El número de documentos no coincide con el manifiesto');
  }
  if(!Array.isArray(data.intervenciones)||!Array.isArray(data.documentos)||!Array.isArray(data.vehiculos))return {zip,manifest,data,errores:[...errores,'Estructura de copia inválida']};
  const ids = new Set(data.intervenciones.map(i => i.id));
  for (const i of data.intervenciones) if (Object.prototype.hasOwnProperty.call(i,'trabajos')) { const error = validateWorks(i.trabajos, i.importe); if (error) errores.push('Desglose de intervención no válido: ' + error); }
  if ((data.schema_version||1)>=2) {
    const vehicleIds=new Set(data.vehiculos.map(v=>v.id));
    if(ids.size!==data.intervenciones.length||vehicleIds.size!==data.vehiculos.length||data.intervenciones.some(i=>!vehicleIds.has(i.vehiculo_id)))errores.push('Intervenciones o vehículos inconsistentes');
    const docIds=new Set();
    for(const d of data.documentos){
      if(docIds.has(d.id)||!manifest.archivos?.[d.archivo])errores.push('Documento duplicado o sin huella de manifiesto');
      docIds.add(d.id);
      if(d.huella&&zip.file(d.archivo)&&await sha256(await zip.file(d.archivo).async('arraybuffer'))!==d.huella)errores.push('Huella de factura incorrecta');
      if(d.miniatura&&(!zip.file(d.miniatura)||!manifest.archivos?.[d.miniatura]))errores.push('Falta miniatura de factura');
    }
    for(const v of data.vehiculos)if(v.foto&&(!zip.file(v.foto)||!manifest.archivos?.[v.foto]))errores.push('Falta foto del vehículo');
  }
  await verifyExtrasZip(data,manifest,zip,errores);
  (data.documentos || []).forEach(d => { if (!ids.has(d.intervencion_id)) errores.push('Documento sin intervención: ' + d.id); if (!zip.file(d.archivo)) errores.push('Falta ' + d.archivo); });
  return { zip, manifest, data, errores };
}
async function importZip(file) {
  toast('Verificando archivo…', 60000);
  const r = await readZip(file);
  $('#toast').classList.add('hidden');
  if (r.errores.length) { await confirmBox('Archivo no válido', esc(r.errores.slice(0, 4).join(' · ')) + '<br><br>No se ha modificado nada.', 'Entendido'); return; }
  const { data, zip } = r;
  const total = round2(data.intervenciones.reduce((s, x) => s + (x.importe || 0), 0));
  const existentes = new Set((await all('intervenciones')).map(i => i.id));
  
  const nuevasI = data.intervenciones.filter(i => !existentes.has(i.id)).length;
  const hayDatos = S.items.length > 0 || !!S.vehiculo || (S.extras||[]).length > 0;
  const legacy = hayDatos && S.extras?.length && (data.schema_version||1)<2 ? '<br><br>Esta copia anterior no contiene los nuevos datos de seguro, kilometraje, ficha y componentes. Sustituir los eliminará; Añadir los conserva.' : '';
  const aviso = data.incompleta ? `<br><br>⚠️ <b>Esta copia está marcada como INCOMPLETA</b>: le faltan ${data.documentos_omitidos?.length || '?'} documento(s).` : '';
  const txt = `Verificación correcta.<br><b>${data.intervenciones.length}</b> intervenciones · <b>${data.documentos.length}</b> documentos · ${eur(total)}` + aviso + legacy + `<br>Otros registros: ${data.extras?.length||0} · documentos: ${data.documentos_extra?.length||0}` +
    (hayDatos ? `<br><br>Ahora tienes ${S.items.length} intervenciones. <b>Sustituir</b> reemplaza todo por el contenido del archivo. <b>Añadir</b> solo incorpora lo que falta (${nuevasI} nuevas), sin duplicar.` : '');
  const ans = hayDatos ? await confirmBox('Restaurar copia', txt, 'Sustituir datos actuales', true, `Añadir sin duplicar (${nuevasI})`) : await confirmBox('Importar historial', txt, 'Importar');
  if (!ans) return;
  const replace = ans === true && hayDatos;
  toast('Importando…', 60000);
  try {
    const vehs = [];
    for (const v of data.vehiculos || []) { const o = { ...v }; if (v.foto && zip.file(v.foto)) o.foto_data = await zip.file(v.foto).async('arraybuffer'); delete o.foto; vehs.push(o); }
    const docs = []; let saltados = 0;
    for (const d of [...data.documentos,...(data.documentos_extra||[])]) {
      const o = { ...d }; const isPdf = d.tipo === 'pdf';
      o.data = await zip.file(d.archivo).async('arraybuffer'); o.mime = o.mime || (isPdf ? 'application/pdf' : 'image/jpeg');
      o.mini_data = d.miniatura && zip.file(d.miniatura) ? await zip.file(d.miniatura).async('arraybuffer') : null;
      o.huella = d.huella || await sha256(o.data);
      delete o.archivo; delete o.miniatura; delete o.blob; delete o.mini_blob; docs.push(o);
    }
    const curV = replace ? [] : await all('vehiculos');
    const curE=replace?[]:await all('extras'), curED=replace?[]:await all('extra_docs');
    const curD=replace?[]:await all('documentos');
    const cambiosPrev = await getMeta('cambios', 0);
    const stores = ['vehiculos', 'intervenciones', 'documentos', 'meta', ...EXTRAS];
    const tx = db.transaction(stores, 'readwrite'); const st = n => tx.objectStore(n); syncedMeta(tx);
    if (replace) { st('vehiculos').clear(); st('intervenciones').clear(); st('documentos').clear(); EXTRAS.forEach(n=>st(n).clear()); st('meta').delete('lineas_originales'); }
    vehs.forEach(v => { if (replace || !curV.some(c => c.id === v.id)) st('vehiculos').put(v); });
    let addI = 0, addD = 0;
    data.intervenciones.forEach(i => { if (replace || !existentes.has(i.id)) { st('intervenciones').put(i); addI++; } });
    const visto = new Set(curD.map(d=>d.id)), vistoExtra=new Set(curED.map(d=>d.id));
    const ownerHashes=new Set(curD.map(d=>d.intervencion_id+'|'+d.huella).concat(curED.map(d=>d.owner_id+'|'+d.huella)));
    const curEIds=new Set(curE.map(x=>x.id)); const activeVehicles=new Set(curE.filter(x=>x.kind==='poliza'&&x.activa).map(x=>x.vehiculo_id));
    let addE=0;
    for(const e of data.extras||[]) {if(curEIds.has(e.id))continue;const o={...e};if(o.kind==='poliza'&&o.activa){if(activeVehicles.has(o.vehiculo_id))o.activa=false;else activeVehicles.add(o.vehiculo_id);}st('extras').add(o);curEIds.add(o.id);addE++;}
    docs.forEach(d => { const extra=!!d.owner_id, ids=extra?vistoExtra:visto, h=(extra?d.owner_id:d.intervencion_id)+'|'+d.huella; if (ids.has(d.id)||ownerHashes.has(h)&&!replace) { saltados++; return; } ids.add(d.id);ownerHashes.add(h);st(extra?'extra_docs':'documentos').add(d);addD++; });
    if (replace && data.tipo==='copia' && !data.incompleta) st('meta').put({k:'ultima_copia',v:data.generado||new Date().toISOString()});
    if (data.lineas_originales?.length) st('meta').put({ k: 'lineas_originales', v: data.lineas_originales });
    st('meta').put({ k: 'cambios', v: replace && data.tipo === 'copia' && !data.incompleta ? 0 : (cambiosPrev + addI + addD + addE + (replace ? 1:0)) });
    await txDone(tx); cloudChanged();
    if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
    await load(); $('#toast').classList.add('hidden'); go('inicio');
    toast(replace ? `Restaurado: ${addI} intervenciones · ${addD} documentos` : `Importado: ${addI} intervenciones · ${addD} documentos${saltados ? ` · ${saltados} documento(s) ya existían` : ''}`, 4000);
  } catch (e) { $('#toast').classList.add('hidden'); toast('Error al importar. No se ha guardado nada: ' + e.message, 5000); }
}

/* ---------- Arranque y actualizaciones ---------- */
(async function init() {
  try { db = await openDB(); } catch (e) { $('#view').innerHTML = `<div class="empty">No se puede abrir el almacenamiento: ${esc(e.message)}</div>`; return; }
  await load(); await initCloud(); go('inicio');
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').then(reg => {
      const ask = w => toast('Nueva versión disponible', 15000, { label: 'Actualizar', fn: () => w.postMessage('skipWaiting') });
      if (reg.waiting && navigator.serviceWorker.controller) ask(reg.waiting);
      reg.addEventListener('updatefound', () => { const w = reg.installing; w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) ask(w); }); });
    }).catch(() => {});
    const habiaControl = !!navigator.serviceWorker.controller; let reloaded = false;
    // Solo recarga al aplicar una actualización (no en la primera instalación).
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (habiaControl && !reloaded) { reloaded = true; location.reload(); } });
  }
})();
window.__mt = { S, kpis, costePorKm, all, buildBackup, readZip, checkDoc, APP_VERSION, allKm, componentUsage, policyStatus, validKm, verifyExtrasZip }; // para pruebas
