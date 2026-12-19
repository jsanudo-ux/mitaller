/* Mi Taller V1.0 — PWA personal de mantenimiento de vehículos.
   Datos solo en este dispositivo (IndexedDB). Sin servidores, sin cuentas. */
'use strict';
const APP_VERSION = '1.0.0';
const SCHEMA = 1;
const CATEGORIAS = ['Mantenimiento','Reparación','Neumáticos','Electricidad','Carrocería','ITV','Seguro','Impuestos','Accesorios','Otros'];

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
    const r = indexedDB.open('mitaller', 1);
    r.onupgradeneeded = e => { // Solo crea; nunca borra datos en actualizaciones.
      const d = r.result;
      if (!d.objectStoreNames.contains('vehiculos')) d.createObjectStore('vehiculos', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('intervenciones')) d.createObjectStore('intervenciones', { keyPath: 'id' }).createIndex('fecha', 'fecha');
      if (!d.objectStoreNames.contains('documentos')) { const s = d.createObjectStore('documentos', { keyPath: 'id' }); s.createIndex('intervencion_id', 'intervencion_id'); s.createIndex('huella', 'huella'); }
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'k' });
    };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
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
async function markChanged() { await setMeta('cambios', (await getMeta('cambios', 0)) + 1); }

/* ---------- Estado ---------- */
const S = { tab: 'inicio', vehiculo: null, items: [], filtroAnio: null, filtroTaller: '', q: '' };
async function load() {
  const vs = await all('vehiculos'); S.vehiculo = vs[0] || null;
  S.items = (await all('intervenciones')).sort((a, b) => b.fecha.localeCompare(a.fecha) || (b.creado || '').localeCompare(a.creado || ''));
  const docs = await new Promise(res => { const out = {}; const r = store('documentos').index('intervencion_id').openKeyCursor(); r.onsuccess = () => { const c = r.result; if (!c) return res(out); out[c.key] = (out[c.key] || 0) + 1; c.continue(); }; });
  S.docCount = docs;
}

/* ---------- Cálculos ---------- */
function kpis() {
  const it = S.items, year = String(new Date().getFullYear());
  const total = round2(it.reduce((s, x) => s + (x.importe || 0), 0));
  const anio = round2(it.filter(x => x.fecha.startsWith(year)).reduce((s, x) => s + (x.importe || 0), 0));
  const conKm = it.filter(x => x.km != null).sort((a, b) => a.fecha.localeCompare(b.fecha));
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

/* ---------- Navegación ---------- */
function go(tab) {
  S.tab = tab; freeURLs();
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  ({ inicio: vInicio, historial: vHistorial, anadir: vAnadir, estadisticas: vEstadisticas, ajustes: vCopia })[tab]();
  window.scrollTo(0, 0);
}
document.getElementById('tabbar').addEventListener('click', e => { const b = e.target.closest('.tab'); if (b) go(b.dataset.tab); });

/* ---------- Inicio ---------- */
async function backupStatus() {
  const cambios = await getMeta('cambios', 0), ultima = await getMeta('ultima_copia', null);
  const dias = ultima ? Math.floor((Date.now() - new Date(ultima).getTime()) / 864e5) : null;
  return { cambios, ultima, dias, pendiente: S.items.length > 0 && (cambios > 0 || dias == null || dias > 30) };
}
async function vInicio() {
  const v = $('#view');
  if (!S.items.length && !S.vehiculo) {
    v.innerHTML = `<div class="brand"><div class="logo">Mi <i>Taller</i></div></div>
      <div class="card pad" style="text-align:center;padding:32px 20px">
        <img src="icons/icon-192.png" width="88" height="88" style="border-radius:20px" alt="">
        <h2 style="margin-top:16px">Bienvenido a Mi Taller</h2>
        <p class="sub">El historial de tu coche, siempre contigo.</p>
        <button class="btn primary mt" id="b-imp">Importar historial (ZIP)</button>
        <button class="btn ghost mt" id="b-new">Empezar sin historial</button>
      </div>`;
    $('#b-imp').onclick = () => pickZip();
    $('#b-new').onclick = () => openForm();
    return;
  }
  const k = kpis(), bs = await backupStatus();
  const foto = S.vehiculo?.foto_blob ? objURL(S.vehiculo.foto_blob) : null;
  const ult = S.items.slice(0, 4);
  v.innerHTML = `
    <div class="brand"><div class="logo">Mi <i>Taller</i></div></div>
    <div class="hero">${foto ? `<img src="${foto}" alt="">` : ''}
      <div class="cap"><b>${esc(S.vehiculo?.nombre || 'Mi coche')}</b>
      <span style="opacity:.8;font-size:14px">${esc([S.vehiculo?.motor, S.vehiculo?.anio].filter(Boolean).join(' · '))}</span><br>
      ${S.vehiculo?.matricula ? `<span class="plate">${esc(S.vehiculo.matricula.replace(/^(\d{4})/, '$1 '))}</span>` : ''}</div></div>
    ${bs.pendiente ? `<div class="banner"><div class="t"><b>Copia pendiente</b>${bs.ultima ? (bs.cambios ? `${bs.cambios} cambio${bs.cambios>1?'s':''} sin copia` : `Última copia hace ${bs.dias} días`) : 'Aún no has hecho ninguna copia'}</div><button class="btn primary small" id="b-copia">Copiar</button></div>` : ''}
    <div class="card pad km"><div><div class="sub">Último kilometraje</div><div class="v num">${k.ultimo ? group3(String(k.ultimo.km)) : '—'} <span style="font-size:18px;font-weight:600">km</span></div></div>
      <div class="sub" style="text-align:right">${k.ultimo ? fdate(k.ultimo.fecha) : ''}</div></div>
    <div class="grid2">
      <div class="card pad stat"><div class="l">Gasto histórico</div><div class="v num">${eur(k.total)}</div></div>
      <div class="card pad stat"><div class="l">Gasto ${k.year}</div><div class="v num">${eur(k.anio)}</div></div>
    </div>
    <h2>Últimas intervenciones</h2>
    <div class="card"><ul class="list">${ult.map(rowHTML).join('') || '<li class="empty">Sin intervenciones</li>'}</ul></div>
    <button class="btn primary mt" id="b-add"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>Añadir mantenimiento</button>`;
  bindRows(v);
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
  const talleres = {}; S.items.forEach(x => { if (x.taller) talleres[tallerKey(x.taller)] ??= x.taller.trim(); });
  const tl = Object.entries(talleres).sort((a, b) => a[1].localeCompare(b[1], 'es'));
  v.innerHTML = `<h1>Historial</h1>
    <div class="search"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" style="opacity:.5"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>
      <input id="q" type="search" placeholder="Buscar descripción o taller" value="${esc(S.q)}" autocomplete="off"></div>
    <div class="chips"><button class="chip ${!S.filtroAnio ? 'on' : ''}" data-y="">Todos</button>
      ${anios.map(y => `<button class="chip ${S.filtroAnio === y ? 'on' : ''}" data-y="${y}">${y}</button>`).join('')}
      <select class="chip ${S.filtroTaller ? 'on' : ''}" id="ft"><option value="">Taller ▾</option>${tl.map(([k, n]) => `<option value="${esc(k)}" ${S.filtroTaller === k ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
    <div id="res"></div>`;
  const draw = () => {
    const q = S.q.trim().toLowerCase();
    const f = S.items.filter(x => (!S.filtroAnio || x.fecha.startsWith(S.filtroAnio)) && (!S.filtroTaller || tallerKey(x.taller) === S.filtroTaller) &&
      (!q || (x.descripcion || '').toLowerCase().includes(q) || (x.taller || '').toLowerCase().includes(q)));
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

/* ---------- Detalle ---------- */
async function openDetail(id) {
  const x = await get('intervenciones', id); if (!x) return;
  const docs = (await byIndex('documentos', 'intervencion_id', id)).sort((a, b) => (a.pagina || 0) - (b.pagina || 0));
  const sh = $('#sheet');
  const hist = [];
  if (x.importe_numbers != null) hist.push(`Importe registrado en Numbers: <b>${eur(x.importe_numbers)}</b> · importe de la factura: <b>${eur(x.importe_factura)}</b>`);
  if (x.origen_numbers) hist.push(`Origen: ${esc(x.origen_numbers)} (hoja Numbers archivada)`);
  sh.innerHTML = `<div class="bar"><button id="d-back">‹ Atrás</button><span class="ttl">Intervención</span><button id="d-edit">Editar</button></div>
    <div class="sub mt">${fdate(x.fecha)}</div>
    <div class="amount-big num">${eur(x.importe)}</div>
    <div style="font-size:19px;font-weight:600;margin:6px 0 16px">${esc(x.descripcion || '(sin descripción)')}</div>
    <div class="card pad"><dl class="kv"><dt>Kilometraje</dt><dd class="num">${kmf(x.km)}</dd><dt>Taller</dt><dd>${esc(x.taller || '—')}</dd><dt>Categoría</dt><dd>${esc(x.categoria || '—')}</dd></dl></div>
    <h2>Facturas ${docs.length ? `<span class="sub">(${docs.length})</span>` : ''}</h2>
    <div class="thumbs">${docs.map((d, i) => `<button class="th" data-i="${i}">${d.mini_blob ? `<img src="${objURL(d.mini_blob)}" alt="">` : '<span>PDF</span>'}<span class="pg">${i + 1}</span></button>`).join('') || '<div class="sub">Sin documentos</div>'}</div>
    ${x.observaciones ? `<h2>Observaciones</h2><div class="card pad" style="white-space:pre-wrap">${esc(x.observaciones).replace(/ \| /g, '\n')}</div>` : ''}
    ${hist.length ? `<div class="hist">${hist.join('<br>')}</div>` : ''}
    <button class="btn danger" style="margin-top:28px" id="d-del">Eliminar intervención</button>`;
  sh.classList.remove('hidden'); sh.scrollTop = 0;
  $('#d-back').onclick = closeSheet;
  $('#d-edit').onclick = () => openForm(x, docs);
  sh.querySelectorAll('.th[data-i]').forEach(b => b.onclick = () => openViewer(docs, +b.dataset.i));
  $('#d-del').onclick = async () => {
    if (!await confirmBox('¿Eliminar esta intervención?', `${esc(fdate(x.fecha))} · ${esc(x.descripcion || '')} · ${eur(x.importe)}<br>También se eliminarán ${docs.length} documento(s). Esta acción no se puede deshacer.`, 'Eliminar', true)) return;
    const tx = db.transaction(['intervenciones', 'documentos'], 'readwrite');
    tx.objectStore('intervenciones').delete(id); docs.forEach(d => tx.objectStore('documentos').delete(d.id));
    await txDone(tx); await markChanged(); await load(); closeSheet(); go(S.tab); toast('Intervención eliminada');
  };
}
function closeSheet() { const sh = $('#sheet'); sh.classList.add('hidden'); sh.innerHTML = ''; }

/* ---------- Visor con zoom ---------- */
function openViewer(docs, idx) {
  const vw = $('#viewer'); let i = idx, u = [];
  const show = () => {
    u.forEach(URL.revokeObjectURL); u = [];
    const d = docs[i]; const url = URL.createObjectURL(d.blob); u.push(url);
    vw.innerHTML = `<div class="vbar"><button id="v-x">Cerrar</button><span>${i + 1} / ${docs.length}</span>${d.tipo === 'pdf' ? `<a href="${url}" target="_blank" style="color:#fff">Abrir</a>` : '<span style="width:60px"></span>'}</div>
      ${d.tipo === 'pdf' ? `<iframe src="${url}"></iframe>` : `<img id="v-img" src="${url}" alt="">`}
      ${docs.length > 1 ? `<div class="nav"><button id="v-p">‹</button><button id="v-n">›</button></div>` : ''}`;
    $('#v-x').onclick = () => { vw.classList.add('hidden'); vw.innerHTML = ''; u.forEach(URL.revokeObjectURL); };
    if ($('#v-p')) { $('#v-p').onclick = () => { i = (i - 1 + docs.length) % docs.length; show(); }; $('#v-n').onclick = () => { i = (i + 1) % docs.length; show(); }; }
    if (d.tipo !== 'pdf') zoomable($('#v-img'), vw);
  };
  vw.classList.remove('hidden'); show();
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

/* ---------- Procesado de documentos ---------- */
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
    const blob = new Blob([await file.arrayBuffer()], { type: 'application/pdf' });
    return { tipo: 'pdf', blob, mini_blob: null, huella: await sha256(blob), nombre_original: file.name };
  }
  const img = await decodeImage(file);
  const blob = await canvasJPEG(img, 2000, 0.82), mini = await canvasJPEG(img, 360, 0.75);
  return { tipo: 'imagen', blob, mini_blob: mini, huella: await sha256(blob), nombre_original: file.name || 'foto.jpg' };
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
  const inp = kind === 'camera' ? $('#in-camera') : $('#in-files');
  inp.value = ''; inp.onchange = () => { const f = [...inp.files]; if (f.length) cb(f); }; inp.click();
}

/* ---------- Formulario (alta / edición) ---------- */
async function openForm(x = null, existingDocs = [], newFiles = []) {
  const edit = !!x; x = x || { fecha: todayISO() };
  const k = kpis();
  const talleres = [...new Set(S.items.map(i => (i.taller || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  let keep = existingDocs.slice(); const removed = []; const pending = [];
  const sh = $('#sheet');
  sh.innerHTML = `<div class="bar"><button id="f-cancel">Cancelar</button><span class="ttl">${edit ? 'Editar' : 'Nuevo mantenimiento'}</span><span style="width:70px"></span></div>
    <form class="form" id="frm" autocomplete="off" novalidate>
      <div class="two"><div><label>Fecha *</label><input type="date" name="fecha" required value="${esc(x.fecha)}"></div>
      <div><label>Kilometraje</label><input name="km" inputmode="numeric" placeholder="${k.ultimo ? group3(String(k.ultimo.km)) : 'Opcional'}" value="${x.km != null ? group3(String(x.km)) : ''}"></div></div>
      ${k.ultimo && !edit ? `<div class="hint">Último registrado: ${kmf(k.ultimo.km)} (${fdate(k.ultimo.fecha)})</div>` : ''}
      <label>Taller</label><input name="taller" list="dl-t" placeholder="Opcional" value="${esc(x.taller || '')}"><datalist id="dl-t">${talleres.map(t => `<option value="${esc(t)}">`).join('')}</datalist>
      <label>Descripción</label><textarea name="descripcion" placeholder="Trabajo realizado">${esc(x.descripcion || '')}</textarea>
      <label>Importe total (IVA incluido) *</label><input name="importe" inputmode="decimal" placeholder="0,00 €" value="${x.importe != null ? String(x.importe.toFixed(2)).replace('.', ',') : ''}">
      <label>Facturas</label><div class="thumbs" id="f-docs"></div>
      <div class="two mt"><button type="button" class="btn ghost small" id="f-cam" style="width:100%">📷 Fotografiar</button><button type="button" class="btn ghost small" id="f-file" style="width:100%">📄 Archivo</button></div>
      <details class="more" ${x.categoria || x.observaciones ? 'open' : ''}><summary>Categoría y observaciones</summary>
        <label>Categoría</label><select name="categoria"><option value="">Sin categoría</option>${CATEGORIAS.map(c => `<option ${x.categoria === c ? 'selected' : ''}>${c}</option>`).join('')}</select>
        <label>Observaciones</label><textarea name="observaciones" placeholder="Opcional">${esc(x.observaciones || '')}</textarea></details>
      <div class="savebar"><button class="btn primary" type="submit" id="f-save">Guardar</button></div>
    </form>`;
  sh.classList.remove('hidden'); sh.scrollTop = 0;
  const drawDocs = () => {
    const box = $('#f-docs'); const list = [...keep.map(d => ({ d, src: 'k' })), ...pending.map(d => ({ d, src: 'p' }))];
    box.innerHTML = list.map((o, i) => `<div class="th">${o.d.mini_blob ? `<img src="${objURL(o.d.mini_blob)}" alt="">` : '<span>PDF</span>'}<span class="pg">${i + 1}</span><button type="button" class="x" data-i="${i}">×</button></div>`).join('') +
      (list.length ? '' : '<div class="sub">Sin documentos</div>');
    box.querySelectorAll('.x').forEach(b => b.onclick = () => { const o = list[+b.dataset.i]; if (o.src === 'k') { keep = keep.filter(d => d !== o.d); removed.push(o.d); } else pending.splice(pending.indexOf(o.d), 1); drawDocs(); });
  };
  const addFiles = async files => {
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
    drawDocs();
  };
  drawDocs(); if (newFiles.length) await addFiles(newFiles);
  $('#f-cancel').onclick = closeSheet;
  $('#f-cam').onclick = () => pickFiles('camera', addFiles);
  $('#f-file').onclick = () => pickFiles('files', addFiles);
  $('#frm').onsubmit = async e => {
    e.preventDefault(); const fd = new FormData(e.target);
    const fecha = fd.get('fecha'); const km = parseNum(fd.get('km')); const importe = parseNum(fd.get('importe'));
    if (!fecha) return toast('La fecha es obligatoria');
    if (Number.isNaN(km) || (km != null && km < 0)) return toast('Kilometraje no válido');
    if (importe == null || Number.isNaN(importe) || importe < 0) return toast('Indica un importe válido');
    $('#f-save').disabled = true;
    if (!S.vehiculo) { S.vehiculo = { id: uuid(), nombre: 'Mi coche' }; await P(store('vehiculos', 'readwrite').put(S.vehiculo)); }
    const now = new Date().toISOString();
    const rec = Object.assign({}, x, { id: x.id || uuid(), vehiculo_id: x.vehiculo_id || S.vehiculo.id, fecha, km: km == null ? null : Math.round(km),
      taller: (fd.get('taller') || '').trim() || null, descripcion: (fd.get('descripcion') || '').trim(), importe: round2(importe),
      categoria: fd.get('categoria') || null, observaciones: (fd.get('observaciones') || '').trim() || null, creado: x.creado || now, modificado: now });
    const tx = db.transaction(['intervenciones', 'documentos'], 'readwrite');
    tx.objectStore('intervenciones').put(rec);
    removed.forEach(d => tx.objectStore('documentos').delete(d.id));
    keep.forEach((d, i) => { d.pagina = i + 1; tx.objectStore('documentos').put(d); });
    pending.forEach((d, i) => tx.objectStore('documentos').put(Object.assign(d, { id: uuid(), intervencion_id: rec.id, pagina: keep.length + i + 1, creado: now })));
    try { await txDone(tx); } catch (err) { $('#f-save').disabled = false; return toast('Error al guardar: ' + err.message, 4000); }
    await markChanged(); await load(); closeSheet();
    if (edit) { go(S.tab); openDetail(rec.id); } else go(S.tab === 'anadir' ? 'inicio' : S.tab);
    toast(edit ? 'Cambios guardados' : 'Mantenimiento guardado');
  };
}

/* ---------- Estadísticas ---------- */
function vEstadisticas() {
  const v = $('#view'); const k = kpis();
  if (!S.items.length) { v.innerHTML = '<h1>Estadísticas</h1><div class="empty">Aún no hay datos</div>'; return; }
  const ys = S.items.map(x => +x.fecha.slice(0, 4)); const y0 = Math.min(...ys), y1 = Math.max(...ys);
  const porAnio = []; for (let y = y0; y <= y1; y++) porAnio.push({ y, v: round2(S.items.filter(x => x.fecha.startsWith(String(y))).reduce((s, x) => s + x.importe, 0)) });
  const tall = {}; S.items.forEach(x => { const key = tallerKey(x.taller) || '—'; tall[key] ??= { n: (x.taller || 'Sin taller').trim(), v: 0, c: 0 }; tall[key].v += x.importe; tall[key].c++; });
  const tl = Object.values(tall).sort((a, b) => b.v - a.v); const tmax = tl[0]?.v || 1;
  const cpk = costePorKm();
  v.innerHTML = `<h1>Estadísticas</h1>
    <div class="grid2"><div class="card pad stat"><div class="l">Gasto histórico</div><div class="v num">${eur(k.total)}</div><div class="sub">${S.items.length} intervenciones</div></div>
    <div class="card pad stat"><div class="l">Coste por km</div><div class="v num">${cpk ? cpk.valor.toFixed(3).replace('.', ',') + ' €' : '—'}</div><div class="sub">${cpk ? 'por kilómetro' : 'Datos insuficientes'}</div></div></div>
    ${cpk ? `<div class="legend" style="margin:8px 4px 0">Periodo ${fdate(cpk.desde.fecha)} – ${fdate(cpk.hasta.fecha)} · ${kmf(cpk.dkm)} recorridos · ${eur(cpk.coste)} en intervenciones posteriores a la primera lectura y hasta la última.</div>` : ''}
    <h2>Gasto por año</h2><div class="card pad">${barChartYears(porAnio)}</div>
    <h2>Gasto por taller</h2><div class="card pad bars">${tl.map(t => `<div class="b"><div class="n">${esc(t.n)}</div><div class="track"><div class="fill" style="width:${(t.v / tmax * 100).toFixed(1)}%"></div></div><div class="num">${eur0(t.v)}</div></div>`).join('')}
      <div class="legend">Los talleres se agrupan por su nombre tal como está escrito.</div></div>
    <h2>Evolución del kilometraje</h2><div class="card pad">${kmChart(k.conKm)}<div class="legend">Solo lecturas reales (${k.conKm.length} de ${S.items.length} intervenciones tienen kilometraje).</div></div>`;
}
function barChartYears(d) {
  const W = 340, H = 180, pl = 4, pb = 22, pt = 18, max = Math.max(...d.map(x => x.v), 1), bw = (W - pl * 2) / d.length;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Gasto por año">${d.map((x, i) => { const h = (H - pb - pt) * x.v / max, xx = pl + i * bw;
    return `<rect x="${(xx + bw * .18).toFixed(1)}" y="${(H - pb - h).toFixed(1)}" width="${(bw * .64).toFixed(1)}" height="${Math.max(h, x.v ? 1 : 0).toFixed(1)}" rx="3" fill="${x.y === new Date().getFullYear() ? 'var(--accent)' : 'currentColor'}" opacity="${x.y === new Date().getFullYear() ? 1 : .78}"><title>${x.y}: ${eur(x.v)}</title></rect>
      <text x="${(xx + bw / 2).toFixed(1)}" y="${H - 6}" font-size="9" text-anchor="middle" fill="var(--sub)">${String(x.y).slice(2)}</text>
      ${x.v === max ? `<text x="${(xx + bw / 2).toFixed(1)}" y="${(H - pb - h - 5).toFixed(1)}" font-size="9.5" text-anchor="middle" font-weight="700" fill="currentColor">${eur0(x.v)}</text>` : ''}`; }).join('')}</svg>
    <div class="legend">Máximo: ${d.reduce((a, b) => b.v > a.v ? b : a).y}. Toca una barra para ver el importe (año actual en rojo).</div>`;
}
function kmChart(pts) {
  if (pts.length < 2) return '<div class="sub">Se necesitan al menos dos lecturas.</div>';
  const W = 340, H = 180, pl = 36, pr = 8, pt = 10, pb = 22;
  const t = p => new Date(p.fecha).getTime(); const t0 = t(pts[0]), t1 = t(pts[pts.length - 1]);
  const k0 = Math.floor(Math.min(...pts.map(p => p.km)) / 50000) * 50000, k1 = Math.ceil(Math.max(...pts.map(p => p.km)) / 50000) * 50000;
  const X = p => pl + (W - pl - pr) * (t(p) - t0) / (t1 - t0 || 1), Y = km => pt + (H - pt - pb) * (1 - (km - k0) / (k1 - k0 || 1));
  const ticks = []; for (let kk = k0; kk <= k1; kk += 50000) ticks.push(kk);
  const yrs = [...new Set(pts.map(p => p.fecha.slice(0, 4)))];
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Evolución del kilometraje">
    ${ticks.map(kk => `<line x1="${pl}" x2="${W - pr}" y1="${Y(kk)}" y2="${Y(kk)}" stroke="var(--line)"/><text x="${pl - 4}" y="${Y(kk) + 3}" font-size="9" text-anchor="end" fill="var(--sub)">${kk / 1000}k</text>`).join('')}
    <polyline fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linejoin="round" points="${pts.map(p => `${X(p).toFixed(1)},${Y(p.km).toFixed(1)}`).join(' ')}"/>
    ${pts.map(p => `<circle cx="${X(p).toFixed(1)}" cy="${Y(p.km).toFixed(1)}" r="3" fill="var(--card)" stroke="var(--accent)" stroke-width="1.8"><title>${fdate(p.fecha)}: ${kmf(p.km)}</title></circle>`).join('')}
    <text x="${pl}" y="${H - 6}" font-size="9" fill="var(--sub)">${yrs[0]}</text><text x="${W - pr}" y="${H - 6}" font-size="9" text-anchor="end" fill="var(--sub)">${yrs[yrs.length - 1]}</text></svg>`;
}

/* ---------- Copia de seguridad / restauración ---------- */
async function vCopia() {
  const bs = await backupStatus(); const est = navigator.storage?.estimate ? await navigator.storage.estimate() : null;
  const persist = navigator.storage?.persisted ? await navigator.storage.persisted() : null;
  const nd = Object.values(S.docCount).reduce((a, b) => a + b, 0);
  $('#view').innerHTML = `<h1>Copia</h1>
    <div class="card pad"><dl class="kv"><dt>Intervenciones</dt><dd class="num">${S.items.length}</dd><dt>Documentos</dt><dd class="num">${nd}</dd>
      <dt>Última copia</dt><dd>${bs.ultima ? fdate(bs.ultima.slice(0, 10)) : 'Nunca'}</dd><dt>Cambios sin copia</dt><dd class="num">${bs.cambios}</dd>
      ${est ? `<dt>Espacio usado</dt><dd class="num">${(est.usage / 1048576).toFixed(1).replace('.', ',')} MB</dd>` : ''}
      <dt>Almacenamiento persistente</dt><dd>${persist == null ? '—' : persist ? 'Sí' : 'No concedido'}</dd></dl></div>
    <button class="btn primary mt" id="c-bk"><svg viewBox="0 0 24 24"><path d="M12 3v12M7 10l5 5 5-5M5 21h14"/></svg>Hacer copia completa</button>
    <p class="sub" style="margin:8px 4px">Se genera un ZIP verificado con todos los datos y facturas. En el menú Compartir elige <b>Guardar en Archivos → iCloud Drive</b>.</p>
    <h2>Restaurar o importar</h2>
    <button class="btn ghost" id="c-rs">Elegir archivo ZIP…</button>
    <p class="sub" style="margin:8px 4px">Sirve para una copia de Mi Taller o para el historial migrado. Se verifica antes de tocar nada y no crea duplicados.</p>
    <p class="sub" style="margin:28px 4px 0;text-align:center">Mi Taller ${APP_VERSION} · Datos guardados solo en este dispositivo</p>`;
  $('#c-bk').onclick = () => doBackup();
  $('#c-rs').onclick = () => pickZip();
}
async function buildBackup() {
  const zip = new JSZip(); const hashes = {};
  const add = async (path, blob) => { zip.file(path, blob, { binary: true }); hashes[path] = await sha256(blob); };
  const vehiculos = await all('vehiculos'), its = await all('intervenciones'), docs = await all('documentos');
  const vOut = [];
  for (const v of vehiculos) { const o = { ...v }; delete o.foto_blob; if (v.foto_blob) { o.foto = `vehiculo/${v.id}.jpg`; await add(o.foto, v.foto_blob); } vOut.push(o); }
  const dOut = [];
  for (const d of docs) { const o = { ...d }; delete o.blob; delete o.mini_blob; const ext = d.tipo === 'pdf' ? 'pdf' : 'jpg';
    o.archivo = `documentos/${d.id}.${ext}`; await add(o.archivo, d.blob);
    if (d.mini_blob) { o.miniatura = `documentos/${d.id}_mini.jpg`; await add(o.miniatura, d.mini_blob); } else o.miniatura = null; dOut.push(o); }
  const data = { app: 'Mi Taller', tipo: 'copia', schema_version: SCHEMA, app_version: APP_VERSION, generado: new Date().toISOString(),
    vehiculos: vOut, intervenciones: its, documentos: dOut, lineas_originales: await getMeta('lineas_originales', []) };
  const dataBlob = new Blob([JSON.stringify(data)], { type: 'application/json' }); await add('data.json', dataBlob);
  const manifest = { app: 'Mi Taller', schema_version: SCHEMA, recuentos: { intervenciones: its.length, documentos: dOut.length },
    total: round2(its.reduce((s, x) => s + (x.importe || 0), 0)), archivos: hashes };
  zip.file('manifest.json', JSON.stringify(manifest, null, 1));
  return { blob: await zip.generateAsync({ type: 'blob', compression: 'STORE' }), manifest };
}
async function doBackup() {
  toast('Preparando copia…', 60000);
  try {
    const { blob, manifest } = await buildBackup();
    const chk = await readZip(blob); // verificación del ZIP recién generado
    if (chk.errores.length) throw new Error('La verificación ha fallado: ' + chk.errores[0]);
    const name = `MiTaller_${todayISO()}.zip`; const file = new File([blob], name, { type: 'application/zip' });
    $('#toast').classList.add('hidden');
    let hecho = false;
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'Copia de Mi Taller' }); hecho = true; }
      catch (e) { if (e.name === 'AbortError') { toast('Copia cancelada'); return; } }
    }
    if (!hecho) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30000); hecho = true; }
    await setMeta('ultima_copia', new Date().toISOString()); await setMeta('cambios', 0);
    toast(`Copia verificada: ${manifest.recuentos.intervenciones} intervenciones · ${manifest.recuentos.documentos} documentos`, 3500);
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
  const ids = new Set(data.intervenciones?.map(i => i.id));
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
  const huellas = new Set((await all('documentos')).map(d => d.huella));
  const nuevasI = data.intervenciones.filter(i => !existentes.has(i.id)).length;
  const hayDatos = S.items.length > 0;
  const txt = `Verificación correcta.<br><b>${data.intervenciones.length}</b> intervenciones · <b>${data.documentos.length}</b> documentos · ${eur(total)}` +
    (hayDatos ? `<br><br>Ahora tienes ${S.items.length} intervenciones. <b>Sustituir</b> reemplaza todo por el contenido del archivo. <b>Añadir</b> solo incorpora lo que falta (${nuevasI} nuevas), sin duplicar.` : '');
  const ans = hayDatos ? await confirmBox('Restaurar copia', txt, 'Sustituir datos actuales', true, `Añadir sin duplicar (${nuevasI})`) : await confirmBox('Importar historial', txt, 'Importar');
  if (!ans) return;
  const replace = ans === true && hayDatos;
  toast('Importando…', 60000);
  try {
    const vehs = [];
    for (const v of data.vehiculos || []) { const o = { ...v }; if (v.foto && zip.file(v.foto)) o.foto_blob = new Blob([await zip.file(v.foto).async('arraybuffer')], { type: 'image/jpeg' }); delete o.foto; vehs.push(o); }
    const docs = []; let saltados = 0;
    for (const d of data.documentos) {
      const o = { ...d }; const isPdf = d.tipo === 'pdf';
      o.blob = new Blob([await zip.file(d.archivo).async('arraybuffer')], { type: isPdf ? 'application/pdf' : 'image/jpeg' });
      o.mini_blob = d.miniatura && zip.file(d.miniatura) ? new Blob([await zip.file(d.miniatura).async('arraybuffer')], { type: 'image/jpeg' }) : null;
      o.huella = d.huella || await sha256(o.blob);
      delete o.archivo; delete o.miniatura; docs.push(o);
    }
    const curV = replace ? [] : await all('vehiculos'); const cambiosPrev = await getMeta('cambios', 0);
    const stores = ['vehiculos', 'intervenciones', 'documentos', 'meta'];
    const tx = db.transaction(stores, 'readwrite'); const st = n => tx.objectStore(n);
    if (replace) { st('vehiculos').clear(); st('intervenciones').clear(); st('documentos').clear(); }
    vehs.forEach(v => { if (replace || !curV.some(c => c.id === v.id)) st('vehiculos').put(v); });
    let addI = 0, addD = 0;
    data.intervenciones.forEach(i => { if (replace || !existentes.has(i.id)) { st('intervenciones').put(i); addI++; } });
    const vistos = replace ? new Set() : new Set(huellas);
    docs.forEach(d => { if (vistos.has(d.huella)) { saltados++; return; } vistos.add(d.huella); st('documentos').put(d); addD++; });
    if (data.lineas_originales?.length) st('meta').put({ k: 'lineas_originales', v: data.lineas_originales });
    st('meta').put({ k: 'cambios', v: replace && data.tipo === 'copia' ? 0 : (cambiosPrev + addI + addD) });
    await txDone(tx);
    if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
    await load(); $('#toast').classList.add('hidden'); go('inicio');
    toast(replace ? `Restaurado: ${addI} intervenciones · ${addD} documentos` : `Importado: ${addI} intervenciones · ${addD} documentos${saltados ? ` · ${saltados} documento(s) ya existían` : ''}`, 4000);
  } catch (e) { $('#toast').classList.add('hidden'); toast('Error al importar. No se ha guardado nada: ' + e.message, 5000); }
}

/* ---------- Arranque y actualizaciones ---------- */
(async function init() {
  try { db = await openDB(); } catch (e) { $('#view').innerHTML = `<div class="empty">No se puede abrir el almacenamiento: ${esc(e.message)}</div>`; return; }
  await load(); go('inicio');
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').then(reg => {
      const ask = w => toast('Nueva versión disponible', 15000, { label: 'Actualizar', fn: () => w.postMessage('skipWaiting') });
      if (reg.waiting && navigator.serviceWorker.controller) ask(reg.waiting);
      reg.addEventListener('updatefound', () => { const w = reg.installing; w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) ask(w); }); });
    }).catch(() => {});
    let reloaded = false; navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
  }
})();
window.__mt = { S, kpis, costePorKm, all, buildBackup, readZip }; // para pruebas
