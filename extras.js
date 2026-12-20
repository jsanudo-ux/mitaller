/* Mi Taller 1.1 — datos personales locales, independientes de las facturas. */
const EXTRAS = ['extras','extra_docs'];
const extrasOf = (kind, vehicle = S.vehiculo?.id) => (S.extras || []).filter(r => r.kind === kind && r.vehiculo_id === vehicle);
const readingTime = r => r.hora || (r.creado?.slice(0,10)===r.fecha ? r.creado.slice(11,16) : '00:00');
const newest = (a,b) => (b.fecha || '').localeCompare(a.fecha || '') || readingTime(b).localeCompare(readingTime(a)) || (b.creado || '').localeCompare(a.creado || '');
const manualKm = () => extrasOf('km');
function allKm() {
  return [...S.items.filter(x => Number.isInteger(x.km) && x.km >= 0), ...manualKm()]
    .sort((a,b) => -newest(a,b));
}
function validKm(s) {
  const clean = String(s ?? '').trim().replace(/[.\s]/g,'');
  return clean === '' ? null : /^\d+$/.test(clean) && Number.isSafeInteger(+clean) && +clean <= 99999999 ? +clean : NaN;
}
const currentTime = () => new Date(Date.now() - new Date().getTimezoneOffset()*60000).toISOString().slice(11,16);
const dateOK = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && !isNaN(Date.parse(d)) && d <= todayISO();
const dateSpan = (a,b) => Math.round((Date.parse(b)-Date.parse(a))/864e5);
function componentUsage(inst, current) {
  return inst && current && Number.isInteger(inst.km) && current.fecha >= inst.fecha && current.km >= inst.km ? current.km-inst.km : null;
}
function activePolicy() {
  return extrasOf('poliza').find(p => p.activa) || null;
}
function policyStatus(p) {
  if (!p) return 'Sin póliza';
  if (!p.fin) return 'Sin vencimiento';
  const d = dateSpan(todayISO(),p.fin);
  return d < 0 ? 'Vencida' : d <= 60 ? 'Renovación en '+d+' días' : 'Vence '+fdate(p.fin);
}
function extraSheet(title, body, back = closeSheet) {
  const sh = $('#sheet');
  sh.innerHTML = '<div class="bar"><button id="ex-back">‹ Atrás</button><span class="ttl">'+esc(title)+'</span><span style="width:60px"></span></div>'+body;
  sh.classList.remove('hidden'); sh.scrollTop = 0; $('#ex-back').onclick = back;
  return sh;
}
const field = (label,name,value='',type='text',opts='') => '<label for="ex-'+name+'">'+esc(label)+'</label><input id="ex-'+name+'" name="'+name+'" type="'+type+'" value="'+esc(value ?? '')+'" '+opts+'>';
const area = (label,name,value='') => '<label for="ex-'+name+'">'+esc(label)+'</label><textarea id="ex-'+name+'" name="'+name+'">'+esc(value ?? '')+'</textarea>';
const saveButton = '<div class="extra-save"><button class="btn primary" type="submit">Guardar</button></div>';
const formHTML = body => '<form class="form extra-form" id="ex-form">'+body+saveButton+'</form>';
const extraRow = (id,title,sub,side='') => '<button class="extra-row" data-extra="'+esc(id)+'"><span><b>'+esc(title)+'</b><small>'+esc(sub)+'</small></span><span>'+esc(side)+' ›</span></button>';
function bindExtra(fn) { $('#sheet').querySelectorAll('[data-extra]').forEach(b=>b.onclick=()=>fn(b.dataset.extra)); }
async function saveExtra(record, done, docs=null, additional=[], vehicleUpdate=null) {
  const submit = $('#ex-form button[type=submit]');
  if (submit?.disabled) return;
  if (submit) submit.disabled=true;
  const now=new Date().toISOString();
  const r={...record, id:record.id||uuid(), vehiculo_id:S.vehiculo.id, creado:record.creado||now, modificado:now};
  try {
    const tx=db.transaction(vehicleUpdate?[...EXTRAS,'vehiculos','meta']:[...EXTRAS,'meta'],'readwrite'), fin=txDone(tx); syncedMeta(tx);
    if(vehicleUpdate) tx.objectStore('vehiculos').put(vehicleUpdate);
    tx.objectStore('extras').put(r);
    additional.forEach(a=>tx.objectStore('extras').put(a));
    if (docs) {
      docs.removed.forEach(d=>tx.objectStore('extra_docs').delete(d.id));
      docs.pending.forEach((d,i)=>tx.objectStore('extra_docs').add({...d,id:uuid(),owner_id:r.id,pagina:docs.max+i+1,creado:now}));
    }
    await fin; await markChanged(); await load(); go(S.tab); done(r); toast('Guardado');
  } catch(e) { if(submit) submit.disabled=false; toast('No se pudo guardar: '+e.message,5000); }
}
async function deleteExtra(r, done) {
  if (!await confirmBox('¿Eliminar registro?', 'Se eliminará este registro y sus documentos adjuntos, si los tiene.', 'Eliminar', true)) return;
  const docs=(await all('extra_docs')).filter(d=>d.owner_id===r.id);
  const tx=db.transaction([...EXTRAS,'meta'],'readwrite'), fin=txDone(tx); syncedMeta(tx);
  tx.objectStore('extras').delete(r.id); docs.forEach(d=>tx.objectStore('extra_docs').delete(d.id));
  await fin; await markChanged(); await load(); go(S.tab); done();
}
function handleForm(fn) {
  $('#ex-form').onsubmit=async e=>{e.preventDefault();try{await fn(Object.fromEntries(new FormData(e.target)));}catch(err){toast('Error: '+err.message,5000);}};
}
function openKmHistory() {
  const readings=allKm().slice().reverse();
  extraSheet('Kilometraje','<button class="btn primary mt" id="ex-new">Actualizar kilometraje</button><h2>Lecturas</h2><div class="card">'+(readings.map(r=>extraRow(r.kind==='km'?'m:'+r.id:'i:'+r.id,kmf(r.km),fdate(r.fecha)+(r.hora?' · '+r.hora:'')+' · '+(r.kind==='km'?'Manual':'Intervención'))).join('')||'<p class="empty">Sin lecturas</p>')+'</div>');
  $('#ex-new').onclick=()=>openKmEdit();
  bindExtra(id=>id.startsWith('m:')?openKmEdit(extrasOf('km').find(x=>x.id===id.slice(2))):openDetail(id.slice(2)));
}
function openKmEdit(r={}) {
  extraSheet(r.id?'Editar lectura':'Actualizar km',formHTML(field('Kilometraje *','km',r.km??'','text','inputmode="numeric" required')+field('Fecha *','fecha',r.fecha||todayISO(),'date','required max="'+todayISO()+'"')+field('Hora','hora',r.hora||currentTime(),'time'))+(r.id?'<button class="btn danger mt" id="ex-del">Eliminar lectura</button>':''),openKmHistory);
  if(r.id) $('#ex-del').onclick=()=>deleteExtra(r,openKmHistory);
  handleForm(async f=>{
    const km=validKm(f.km); if(km==null||isNaN(km)||!dateOK(f.fecha)) return toast('Indica fecha y kilometraje válidos');
    const candidate={fecha:f.fecha,hora:f.hora||'',creado:r.creado||new Date().toISOString()};
    const prev=allKm().filter(x=>x.id!==r.id&&newest(x,candidate)>=0).at(-1);
    if(prev&&km<prev.km&&!await confirmBox('Kilometraje inferior','La lectura anterior es '+kmf(prev.km)+'. ¿Quieres guardar igualmente?','Guardar'))return;
    await saveExtra({...r,...f,km,kind:'km'},()=>closeSheet());
  });
}
const docFields = '<h2>Documentos</h2><div class="extra-docs" id="ex-docs"></div><div class="two mt"><button type="button" class="btn ghost small" id="ex-camera">Fotografiar</button><button type="button" class="btn ghost small" id="ex-file">Adjuntar archivo</button></div>';
async function editExtraDocs(ownerId) {
  let keep=(await all('extra_docs')).filter(d=>d.owner_id===ownerId), pending=[], removed=[], busy=false;
  const initialMax=Math.max(0,...keep.map(d=>d.pagina||0)), box=$('#ex-docs'), form=$('#ex-form');
  const draw=()=>{
    const docs=[...keep,...pending];
    box.innerHTML=docs.map((d,i)=>'<div class="extra-file"><button type="button" data-open="'+i+'">'+esc(d.nombre_original||'Documento')+'</button><button type="button" data-remove="'+i+'" aria-label="Quitar documento">×</button></div>').join('')||'<p class="sub">Sin documentos</p>';
    box.querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>openViewer(docs,+b.dataset.open));
    box.querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>{const d=docs[+b.dataset.remove];if(keep.includes(d)){keep=keep.filter(x=>x!==d);removed.push(d);}else pending=pending.filter(x=>x!==d);draw();});
  };
  const add=async files=>{
    if(busy)return; busy=true;form.querySelector('button[type=submit]').disabled=true;
    for(const f of files){try{const d=await processFile(f);if([...keep,...pending].some(x=>x.huella===d.huella))toast('Documento ya adjuntado');else pending.push(d);}catch(e){toast('No se pudo añadir: '+e.message,4000);}}
    busy=false;form.querySelector('button[type=submit]').disabled=false;if(box.isConnected)draw();
  };
  $('#ex-camera').onclick=()=>pickFiles('camera',add);$('#ex-file').onclick=()=>pickFiles('files',add);draw();
  return ()=>({pending,removed,max:initialMax,busy});
}
const TECH_FIELDS=[['Marca','marca'],['Modelo exacto','modelo'],['Versión','version'],['Matrícula','matricula'],['Número de bastidor (VIN)','vin'],['Año','anio','number'],['Fecha de matriculación','matriculacion','date'],['Código motor','motor_codigo'],['Combustible','combustible'],['Cilindrada (cc)','cilindrada','number'],['Potencia (CV)','potencia','number'],['Cambio','cambio'],['Próxima ITV','itv','date']];
function techRecord() {return extrasOf('ficha')[0]||null;}
async function openTech() {
  const v=S.vehiculo, r=techRecord()||{id:'ficha:'+v.id,modelo:v.nombre||'',matricula:v.matricula||'',anio:v.anio||''};
  const form=formHTML(TECH_FIELDS.map(([l,n,t])=>field(l,n,r[n],t||'text')).join('')+area('Observaciones','notas',r.notas)+docFields);
  extraSheet('Ficha del vehículo','<div class="card pad"><button class="btn ghost" id="ex-photo">Cambiar foto del vehículo</button></div>'+form);
  let photo=null, photoBusy=false;
  const docs=await editExtraDocs(r.id);
  $('#ex-photo').onclick=()=>pickFiles('files',async files=>{
    photoBusy=true;$('#ex-form button[type=submit]').disabled=true;
    try{const img=await decodeImage(files[0]);photo=await(await canvasJPEG(img,2000,.85)).arrayBuffer();$('#ex-photo').textContent='Foto seleccionada · Guardar para aplicar';}catch(e){toast('Imagen no compatible');}
    finally{photoBusy=false;$('#ex-form button[type=submit]').disabled=false;}
  });
  handleForm(async f=>{
    if(photoBusy||docs().busy)return toast('Espera a que termine de cargar el archivo');
    // Foto nueva: escritura de bytes propios, nunca reutilizar el Blob leído de la BD.
    let vehicleUpdate=null;
    if(photo){const original=await get('vehiculos',v.id);vehicleUpdate={...original,foto_data:photo};delete vehicleUpdate.foto_blob;}
    await saveExtra({...r,...f,kind:'ficha'},()=>closeSheet(),docs(),[],vehicleUpdate);
  });
}
const POLICY_FIELDS=[['Compañía aseguradora *','compania'],['Número de póliza','numero'],['Tomador','tomador'],['Conductores','conductores'],['Tipo de seguro','tipo'],['Franquicia (€)','franquicia'],['Prima anual (€)','prima'],['Forma de pago','pago'],['Inicio','inicio','date'],['Vencimiento','fin','date'],['Teléfono asistencia','asistencia','tel'],['Teléfono siniestros','siniestros','tel']];
function openInsurance() {
  const allP=extrasOf('poliza').sort((a,b)=>(b.inicio||'').localeCompare(a.inicio||'')||newest(a,b)), p=activePolicy();
  extraSheet('Seguro','<h2>Póliza actual</h2><div class="card">'+(p?extraRow(p.id,p.compania,policyStatus(p)+(p.prima!=null?' · '+eur(p.prima)+'/año':'')):'<p class="empty">Sin póliza activa</p>')+'</div><button class="btn primary mt" id="ex-new">Añadir póliza</button><h2>Pólizas anteriores</h2><div class="card">'+(allP.filter(x=>!x.activa).map(x=>extraRow(x.id,x.compania,(x.inicio?fdate(x.inicio):'Sin fecha')+' – '+fdate(x.fin))).join('')||'<p class="empty">Sin pólizas anteriores</p>')+'</div>');
  $('#ex-new').onclick=()=>openPolicy({activa:true});bindExtra(id=>openPolicy(allP.find(p=>p.id===id)));
}
async function openPolicy(r={activa:true}) {
  const phone=(n,t)=>n?'<a class="btn ghost small call" href="tel:'+esc(String(n).replace(/[^+\d]/g,''))+'">'+t+'</a>':'';
  extraSheet(r.id?'Póliza de seguro':'Nueva póliza',(r.id?'<div class="card pad">'+esc(policyStatus(r))+'<div class="call-row">'+phone(r.asistencia,'Llamar asistencia')+phone(r.siniestros,'Llamar siniestros')+'</div></div>':'')+formHTML(POLICY_FIELDS.map(([l,n,t])=>field(l,n,r[n],t||'text',n==='compania'?'required':(['prima','franquicia'].includes(n)?'inputmode="decimal"':''))).join('')+area('Coberturas','coberturas',r.coberturas)+area('Observaciones','notas',r.notas)+'<label class="extra-check"><input name="activa" type="checkbox" '+(r.activa?'checked':'')+'> Póliza actual</label>'+docFields)+(r.id?'<button class="btn danger mt" id="ex-del">Eliminar póliza</button>':''),openInsurance);
  const docs=await editExtraDocs(r.id);
  if(r.id)$('#ex-del').onclick=()=>deleteExtra(r,openInsurance);
  handleForm(async f=>{
    const prima=parseNum(f.prima), franquicia=parseNum(f.franquicia);
    if(!f.compania.trim()||[prima,franquicia].some(n=>n!=null&&(!Number.isFinite(n)||n<0)))return toast('Revisa compañía e importes');
    if(f.inicio&&f.fin&&f.fin<f.inicio)return toast('El vencimiento no puede preceder al inicio');
    if(docs().busy)return;
    const activa=!!f.activa, additional=activa?extrasOf('poliza').filter(p=>p.id!==r.id&&p.activa).map(p=>({...p,activa:false,modificado:new Date().toISOString()})):[];
    await saveExtra({...r,...f,compania:f.compania.trim(),prima,franquicia,activa,kind:'poliza'},openInsurance,docs(),additional);
  });
}
function openComponents() {
  const comps=extrasOf('componente'), current=kpis().ultimo;
  extraSheet('Componentes','<button class="btn primary mt" id="ex-new">Añadir componente</button><h2>Seguimiento</h2><div class="card">'+(comps.map(c=>{const inst=extrasOf('instalacion').filter(i=>i.componente_id===c.id).sort(newest)[0];const km=componentUsage(inst,current);return extraRow(c.id,c.nombre,inst?'Desde '+fdate(inst.fecha):'Sin instalación',km==null?'—':kmf(km));}).join('')||'<p class="empty">Añade neumáticos u otros componentes que quieras seguir.</p>')+'</div>');
  $('#ex-new').onclick=()=>openComponentNew();bindExtra(id=>openComponent(comps.find(c=>c.id===id)));
}
function openComponentNew(){
  extraSheet('Nuevo componente',formHTML(field('Nombre *','nombre','','text','required list="ex-names"')+'<datalist id="ex-names"><option>Neumáticos delanteros</option><option>Neumáticos traseros</option><option>Batería</option><option>Distribución</option><option>Frenos delanteros</option><option>Frenos traseros</option></datalist>'),openComponents);
  handleForm(async f=>{if(!f.nombre.trim())return toast('Introduce un nombre');await saveExtra({kind:'componente',nombre:f.nombre.trim()},c=>openInstall(c));});
}
function openComponent(c){
  const insts=extrasOf('instalacion').filter(i=>i.componente_id===c.id).sort(newest), latest=insts[0], km=componentUsage(latest,kpis().ultimo);
  extraSheet(c.nombre,'<div class="card pad"><div class="sub">Kilómetros desde la instalación</div><div class="amount-big num">'+(km==null?'—':kmf(km))+'</div>'+(latest?'<p class="sub">Instalado el '+fdate(latest.fecha)+' · '+dateSpan(latest.fecha,todayISO())+' días</p>':'<p class="sub">Sin instalación</p>')+'</div><button class="btn primary mt" id="ex-new">'+(latest?'Registrar sustitución':'Registrar instalación')+'</button><h2>Historial de instalaciones</h2><div class="card">'+(insts.map(i=>extraRow(i.id,fdate(i.fecha),kmf(i.km)+(S.items.some(x=>x.id===i.intervencion_id)?' · Intervención vinculada':''))).join('')||'<p class="empty">Sin instalaciones</p>')+'</div>',openComponents);
  $('#ex-new').onclick=()=>openInstall(c);bindExtra(id=>openInstall(c,insts.find(i=>i.id===id)));
}
function openInstall(c,r={}){
  const options='<label for="ex-link">Intervención vinculada (opcional)</label><select name="intervencion_id" id="ex-link"><option value="">Sin intervención</option>'+S.items.map(x=>'<option value="'+esc(x.id)+'" '+(r.intervencion_id===x.id?'selected':'')+'>'+esc(fdate(x.fecha)+' · '+x.descripcion)+'</option>').join('')+'</select>';
  extraSheet(r.id?'Editar instalación':'Nueva instalación',formHTML(options+field('Fecha *','fecha',r.fecha||todayISO(),'date','required max="'+todayISO()+'"')+field('Km de instalación','km',r.km??'','text','inputmode="numeric"')+area('Observaciones','notas',r.notas))+(r.id?'<button class="btn danger mt" id="ex-del">Eliminar instalación</button>':''),()=>openComponent(c));
  $('#ex-link').onchange=e=>{const x=S.items.find(i=>i.id===e.target.value);if(x){$('#ex-fecha').value=x.fecha;$('#ex-km').value=x.km??'';}};
  if(r.id)$('#ex-del').onclick=()=>deleteExtra(r,()=>openComponent(c));
  handleForm(async f=>{const km=validKm(f.km);if(isNaN(km)||!dateOK(f.fecha))return toast('Fecha o kilometraje no válido');await saveExtra({...r,...f,km,kind:'instalacion',componente_id:c.id},()=>openComponent(c));});
}
function bindHomeExtras(){
  $('#ex-tech').onclick=openTech;$('#ex-km-home').onclick=()=>openKmEdit();$('#ex-km-history').onclick=openKmHistory;$('[data-extra=insurance]').onclick=openInsurance;$('[data-extra=components]').onclick=openComponents;$('#ex-tech').onkeydown=e=>{if(e.target===e.currentTarget&&(e.key==='Enter'||e.key===' ')){e.preventDefault();openTech();}};
}
function homeExtrasHTML(){
  const p=activePolicy();return '<div class="card extra-home">'+extraRow('insurance','Seguro',p?p.compania+' · '+policyStatus(p):'Añadir póliza')+extraRow('components','Componentes',extrasOf('componente').length?extrasOf('componente').length+' en seguimiento':'Neumáticos y otros')+'</div>';
}
function bindStats(years, workshops) {
  const view=$('#view');
  const setup=(selector,container,getKey,find,count,filter)=>{
    let selected=null;
    const elements=[...view.querySelectorAll(selector)], box=$(container);
    const select=el=>{
      const key=getKey(el);selected=selected===key?null:key;
      elements.forEach(e=>{e.classList.toggle('selected',getKey(e)===selected);e.classList.toggle('dimmed',selected!==null&&getKey(e)!==selected);e.setAttribute('aria-pressed',String(getKey(e)===selected));});
      if(selected===null){box.innerHTML='';return;}
      const t=find(selected);
      box.innerHTML='<div class="selection-card"><b>'+esc(t.n||String(t.y))+'</b><strong class="num">'+eur(t.v)+'</strong><span class="sub">'+count(t)+' intervenciones</span><button class="btn ghost small">Ver en Historial</button></div>';
      box.querySelector('button').onclick=()=>{S.q='';filter(selected);go('historial');};
    };
    elements.forEach(el=>{el.setAttribute('aria-pressed','false');el.onclick=()=>select(el);if(el.tagName.toLowerCase()!=='button') el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();select(el);}};});
  };
  setup('[data-year]','#year-selection',e=>e.dataset.year,k=>years.find(t=>String(t.y)===k),t=>S.items.filter(x=>x.fecha.startsWith(String(t.y))).length,k=>{S.filtroAnio=k;S.filtroTaller='';});
  setup('[data-workshop]','#workshop-selection',e=>e.dataset.workshop,k=>workshops.find(t=>t.key===k),t=>t.c,k=>{S.filtroAnio=null;S.filtroTaller=k;});
}
async function verifyExtrasZip(data,manifest,zip,errors) {
  if((data.schema_version||1)<2)return;
  if(!manifest.archivos?.['data.json'])errors.push('Falta huella de los datos');
  if(!Array.isArray(data.extras)||!Array.isArray(data.documentos_extra)){errors.push('Faltan los datos de la versión 1.1');return;}
  if(data.extras.length!==manifest.recuentos?.extras||data.documentos_extra.length!==manifest.recuentos?.documentos_extra)errors.push('Recuento de datos adicionales incorrecto');
  const vehicles=new Set((data.vehiculos||[]).map(v=>v.id));
  const rec=new Map(), currentPolicies=new Set();
  for(const x of data.extras){
    if(!x||typeof x.id!=='string'||rec.has(x.id)||!vehicles.has(x.vehiculo_id)||!['ficha','km','poliza','componente','instalacion'].includes(x.kind)){errors.push('Registro adicional inválido');continue;}
    rec.set(x.id,x);
    if(x.kind==='poliza'&&x.activa){if(currentPolicies.has(x.vehiculo_id))errors.push('Más de una póliza actual');currentPolicies.add(x.vehiculo_id);}
    if(x.kind==='km'&&(!Number.isInteger(x.km)||x.km<0||!/^\d{4}-\d{2}-\d{2}$/.test(x.fecha||'')||isNaN(Date.parse(x.fecha))))errors.push('Lectura de kilometraje inválida');
  }
  for(const x of rec.values())if(x.kind==='instalacion'&&(rec.get(x.componente_id)?.kind!=='componente'||rec.get(x.componente_id)?.vehiculo_id!==x.vehiculo_id))errors.push('Instalación sin componente');
  const ids=new Set();
  for(const d of data.documentos_extra){
    if(!d||typeof d.id!=='string'||ids.has(d.id)||!['ficha','poliza'].includes(rec.get(d.owner_id)?.kind)){errors.push('Documento adicional inválido');continue;}
    ids.add(d.id);const f=zip.file(d.archivo);
    if(!f||!manifest.archivos?.[d.archivo]||!d.huella){errors.push('Falta el documento adicional o su huella');continue;}
    if(await sha256(await f.async('arraybuffer'))!==d.huella)errors.push('Huella del documento adicional no coincide');
    if(d.miniatura&&(!zip.file(d.miniatura)||!manifest.archivos[d.miniatura]))errors.push('Falta miniatura adicional');
  }
}
