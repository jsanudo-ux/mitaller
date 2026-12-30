/* Mi Taller 1.2 — sincronización privada de copias verificadas.
   Firestore Spark: el ZIP completo se divide en documentos binarios de tamaño limitado.
   No utiliza Cloud Storage, ni cuenta de facturación, ni claves de administrador. */
'use strict';
const CLOUD_PROJECT='mi-taller-75eb4';
const CLOUD_KEY='AIzaSyCEAzlBXoMa3ukTxDV9KAgqyQH-5KSIy4c'; // clave web Firebase pública; las reglas protegen los datos
const cloudRoot=()=> 'users/'+C.session.uid;
const CLOUD_DB='projects/'+CLOUD_PROJECT+'/databases/(default)/documents';
const CLOUD_URL='https://firestore.googleapis.com/v1/'+CLOUD_DB;
const rootPath=()=>cloudRoot()+'/sync/current';
const CHUNK=384*1024, MAX_CLOUD=40*1024*1024;
const CLOUD_WRITER=crypto.randomUUID?.()||String(Math.random());
const C={session:null,busy:false,timer:null,status:'disconnected',detail:'',ready:false,last:null,conflict:null,stopping:false};
const str=v=>({stringValue:String(v)}), int=v=>({integerValue:String(v)});
const syncFail=(message,code='')=>Object.assign(new Error(message),{code});
const dataStores=['vehiculos','intervenciones','documentos','extras','extra_docs'];
const cloudName=path=>CLOUD_DB+'/'+path;
const chunkPath=(id,n)=>cloudRoot()+'/snapshots/'+id+'/chunks/'+String(n).padStart(4,'0');
const oldCloudId=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(s);
function buffer64(data){const b=new Uint8Array(data);let str='';for(let i=0;i<b.length;i+=0x4000)str+=String.fromCharCode(...b.subarray(i,i+0x4000));return btoa(str);}
function from64(s){const a=atob(s),b=new Uint8Array(a.length);for(let i=0;i<a.length;i++)b[i]=a.charCodeAt(i);return b;}
function syncedMeta(tx,stamp=uuid()){tx.objectStore('meta').put({k:'sync_stamp',v:stamp});return stamp;}
async function cloudRequest(url,opts={}){
  const ac=new AbortController(),t=setTimeout(()=>ac.abort(),30000);
  try{
    const r=await fetch(url,{...opts,signal:ac.signal,cache:'no-store'});
    let body={};try{body=await r.json();}catch{}
    if(!r.ok)throw syncFail(body.error?.message||('HTTP '+r.status),String(r.status));
    return body;
  }finally{clearTimeout(t);}
}
function cloudLoginMessage(e){
  const stage=e.stage||'login', code=String(e.code||''), msg=String(e.message||'');
  if(e.code==='account')return 'Esta cuenta no está autorizada para consultar el historial de Mi Taller.';
  if(stage==='storage')return 'La cuenta es correcta, pero este navegador no ha podido guardar la sesión local. Comprueba los permisos de almacenamiento del navegador.';
  if(!navigator.onLine)return 'El ordenador está sin conexión a Internet.';
  if(e.name==='AbortError'||e.name==='TypeError'||e instanceof TypeError){
    const service=stage==='firestore'?'la base de datos de Firebase':'el servicio de acceso de Firebase';
    return 'No se ha podido contactar con '+service+'. Comprueba la red o si bloquea el acceso a los servicios de Google.';
  }
  if(stage==='firestore'){
    if(code==='invalid')return 'La cuenta es correcta, pero la referencia de la copia en la nube no es válida. No se ha modificado nada.';
    if(code==='401'||code==='403')return 'La cuenta es correcta, pero Firebase ha denegado el acceso al historial.';
    return 'La cuenta es correcta, pero no se ha podido consultar el historial'+(/^\d{3}$/.test(code)?' (HTTP '+code+')':'')+'.';
  }
  if(/INVALID_LOGIN_CREDENTIALS|INVALID_PASSWORD|INVALID_CREDENTIAL|EMAIL_NOT_FOUND|INVALID_EMAIL/.test(msg))return 'Firebase ha rechazado el correo o la contraseña de Mi Taller. Usa la cuenta creada para la app, no la contraseña de Gmail salvo que coincidan.';
  if(/TOO_MANY_ATTEMPTS_TRY_LATER|TOO_MANY_REQUESTS|QUOTA_EXCEEDED/.test(msg)||code==='429')return 'Firebase ha limitado temporalmente los intentos de acceso. Espera antes de volver a intentarlo.';
  if(/USER_DISABLED/.test(msg))return 'La cuenta de Mi Taller está deshabilitada en Firebase.';
  if(/OPERATION_NOT_ALLOWED|PASSWORD_LOGIN_DISABLED/.test(msg))return 'El acceso con correo y contraseña no está habilitado en Firebase.';
  if(/API_KEY_INVALID|API_KEY_SERVICE_BLOCKED|API_KEY_HTTP_REFERRER_BLOCKED|PERMISSION_DENIED/.test(msg)||code==='403')return 'Firebase ha denegado la solicitud de acceso. Hay que revisar la configuración de la aplicación o las restricciones de la clave web.';
  return 'Firebase no ha completado el acceso'+(/^\d{3}$/.test(code)?' (HTTP '+code+')':'')+'. No se ha modificado tu historial.';
}
async function cloudSignIn(email,password){
  let r;
  try{
    r=await cloudRequest('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key='+encodeURIComponent(CLOUD_KEY),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})});
    if(!r.localId||!r.idToken||!r.refreshToken)throw syncFail('No se pudo iniciar sesión.','auth');
  }catch(e){e.stage='login';throw e;}
  C.session={uid:r.localId,email:r.email||email,token:r.idToken,refresh:r.refreshToken,expires:Date.now()+Number(r.expiresIn||3600)*1000};
  try { await cloudHead(); } catch(e) { C.session=null; if(e.code==='403')throw syncFail('Este usuario no está autorizado.','account'); e.stage='firestore';throw e; }
  try{await setMeta('cloud_session',C.session);}catch(e){C.session=null;e.stage='storage';throw e;}
}
// Secure Token puede devolver el número de proyecto (por ejemplo, "1234567890")
// en project_id, mientras que Firestore y los claims del JWT usan su ID textual.
// Comprobamos la identidad y el proyecto en los claims antes de conservar el token.
// La firma y la autorización del token las valida Firebase al acceder a Firestore.
function refreshMatchesSession(r,session){
  if(!session?.uid||r?.user_id!==session.uid||typeof r.id_token!=='string'||typeof r.refresh_token!=='string'||!r.refresh_token)return false;
  const project=String(r.project_id||'');
  if(project!==CLOUD_PROJECT&&!/^\d+$/.test(project))return false;
  try{
    const segments=r.id_token.split('.');
    if(segments.length!==3||segments.some(x=>!x))return false;
    const payload=segments[1].replace(/-/g,'+').replace(/_/g,'/');
    const bytes=Uint8Array.from(atob(payload.padEnd(Math.ceil(payload.length/4)*4,'=')),c=>c.charCodeAt(0));
    const claims=JSON.parse(new TextDecoder().decode(bytes));
    return claims.aud===CLOUD_PROJECT&&claims.iss==='https://securetoken.google.com/'+CLOUD_PROJECT&&claims.sub===session.uid&&(!claims.user_id||claims.user_id===session.uid);
  }catch{return false;}
}
async function cloudToken(){
  if(!C.session||!C.session.uid)throw syncFail('Inicia sesión.','auth');
  if(C.session.token&&C.session.expires>Date.now()+120000)return C.session.token;
  const session=C.session;
  if(!session.refresh)throw syncFail('Sesión no válida.','auth');
  const r=await cloudRequest('https://securetoken.googleapis.com/v1/token?key='+encodeURIComponent(CLOUD_KEY),{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'refresh_token',refresh_token:session.refresh})});
  if(C.session!==session||!refreshMatchesSession(r,session))throw syncFail('Sesión no válida.','auth');
  const expires=Number(r.expires_in||3600);
  if(!Number.isFinite(expires)||expires<=0)throw syncFail('Firebase no ha devuelto una duración de sesión válida.');
  const renewed={...session,token:r.id_token,refresh:r.refresh_token,expires:Date.now()+expires*1000};
  await setMeta('cloud_session',renewed);
  C.session=renewed;
  return renewed.token;
}
async function firestore(path='',options={}){
  const token=await cloudToken();
  return cloudRequest(CLOUD_URL+path,{...options,headers:{'Authorization':'Bearer '+token,'Content-Type':'application/json',...(options.headers||{})}});
}
async function cloudGet(path){
  try{return await firestore('/'+path);}catch(e){if(e.code==='404')return null;throw e;}
}
async function cloudCommit(writes){
  return firestore(':commit',{method:'POST',body:JSON.stringify({writes})});
}
function pointer(doc){
  if(!doc)return null;
  const f=doc.fields||{}, p={id:f.id?.stringValue,hash:f.hash?.stringValue,count:Number(f.count?.integerValue),size:Number(f.size?.integerValue),previous:f.previous?.stringValue||'',previousCount:Number(f.previousCount?.integerValue||0),date:f.date?.stringValue,updateTime:doc.updateTime};
  if(!oldCloudId(p.id)||!/^[a-f0-9]{64}$/.test(p.hash||'')||!Number.isInteger(p.size)||p.size<=0||p.size>MAX_CLOUD||p.count!==Math.ceil(p.size/CHUNK)||!p.updateTime)throw syncFail('La copia de la nube no es válida; no se ha modificado nada.','invalid');
  if(p.previous&&(!oldCloudId(p.previous)||!Number.isInteger(p.previousCount)||p.previousCount<1||p.previousCount>Math.ceil(MAX_CLOUD/CHUNK)||p.previous===p.id))throw syncFail('Referencia anterior no válida.','invalid');
  return p;
}
async function cloudHead(){return pointer(await cloudGet(rootPath()));}
function stateDecision({base,stamp,head,hasData}){
  if(!head){
    if(base?.id)return hasData?'conflict':'cloudMissing';
    return hasData?'upload':'empty';
  }
  if(!base?.id)return hasData?'conflict':'download';
  const dirty=base.stamp!==stamp;
  if(head.id===base.id)return dirty?'upload':'current';
  return dirty?'conflict':'download';
}
async function cloudLocalState(){
  const tx=db.transaction([...dataStores,'meta'],'readonly'),m=tx.objectStore('meta');
  const [stamp,base,...counts]=await Promise.all([P(m.get('sync_stamp')),P(m.get('sync_base')),...dataStores.map(n=>P(tx.objectStore(n).count()))]);
  return {stamp:stamp?.v||null,base:base?.v||null,hasData:counts.some(n=>n>0)};
}
async function removeSnapshot(id,count){
  if(!oldCloudId(id)||!Number.isInteger(count)||count<=0||count>Math.ceil(MAX_CLOUD/CHUNK))return;
  for(let i=0;i<count;i+=30){const writes=[];for(let j=i;j<Math.min(count,i+30);j++)writes.push({delete:cloudName(chunkPath(id,j))});await cloudCommit(writes);}
}
async function cleanPending(head){
  const pending=await getMeta('cloud_pending',null);
  if(!pending)return;
  // Si el puntero se publicó pero se perdió la respuesta, sus archivos no se eliminan.
  if(pending.id!==head?.id&&pending.id!==head?.previous){
    if(pending.writer!==CLOUD_WRITER&&!navigator.locks&&Date.now()-(pending.time||0)<7200000)return;
    await removeSnapshot(pending.id,pending.count);
  }
  // No borrar el registro de otra subida que haya empezado en otra ventana.
  if((await getMeta('cloud_pending',null))?.id===pending.id)await setMeta('cloud_pending',null);
}
async function uploadCloud(known){
  cloudSet('syncing','Guardando datos y documentos…');
  const b=await buildBackup(false);
  if(b.manifest.incompleta||b.fallos.length)throw syncFail('Hay documentos ilegibles. No se ha subido una copia incompleta.','integrity');
  const bytes=await b.blob.arrayBuffer();
  if(bytes.byteLength>MAX_CLOUD)throw syncFail('La copia supera el límite de 40 MB de esta versión. Los datos siguen en el dispositivo.','size');
  const check=await readZip(bytes);
  if(check.errores.length)throw syncFail('No se ha podido verificar la copia local.','integrity');
  const id=uuid(),hash=await sha256(bytes),count=Math.ceil(bytes.byteLength/CHUNK);
  await setMeta('cloud_pending',{id,count,stamp:b.syncStamp,writer:CLOUD_WRITER,time:Date.now()});
  for(let i=0;i<count;i+=6){
    const writes=[];
    for(let j=i;j<Math.min(i+6,count);j++){
      const part=bytes.slice(j*CHUNK,Math.min((j+1)*CHUNK,bytes.byteLength));
      writes.push({update:{name:cloudName(chunkPath(id,j)),fields:{data:{bytesValue:buffer64(part)}}},currentDocument:{exists:false}});
    }
    await cloudCommit(writes);
  }
  const fields={id:str(id),hash:str(hash),count:int(count),size:int(bytes.byteLength),date:str(new Date().toISOString()),previous:str(known?.id||''),previousCount:int(known?.count||0)};
  // Comparación atómica: el puntero solo cambia si ningún otro dispositivo lo ha actualizado.
  try{await cloudCommit([{update:{name:cloudName(rootPath()),fields},currentDocument:known?{updateTime:known.updateTime}:{exists:false}}]);}
  catch(e){
    // Una respuesta perdida puede ocultar un commit correcto. Se consulta el servidor antes de decidir.
    const h=await cloudHead();if(h?.id!==id){await cleanPending(h);if(h?.id!==known?.id)throw syncFail('Otro dispositivo cambió la nube. Tus cambios siguen guardados aquí.','conflict');throw e;}
  }
  await setMeta('sync_base',{id,stamp:b.syncStamp||null,fecha:new Date().toISOString()});
  await setMeta('cloud_pending',null);
  // Se conservan las dos últimas versiones completas. El borrado es posterior al commit.
  if(known?.previous){try{await removeSnapshot(known.previous,known.previousCount);}catch{}}
  C.last=new Date().toISOString();
}
async function readCloudSnapshot(head){
  if(!head)throw syncFail('No hay copia en la nube.','invalid');
  const out=new Uint8Array(head.size);
  for(let i=0;i<head.count;i+=4){
    const ids=Array.from({length:Math.min(4,head.count-i)},(_,k)=>i+k);
    const docs=await Promise.all(ids.map(n=>cloudGet(chunkPath(head.id,n))));
    for(let k=0;k<ids.length;k++){
      const n=ids[k],encoded=docs[k]?.fields?.data?.bytesValue;
      if(typeof encoded!=='string')throw syncFail('La copia está incompleta. No se ha sustituido ningún dato.','integrity');
      const p=from64(encoded),len=Math.min(CHUNK,head.size-n*CHUNK);
      if(p.length!==len)throw syncFail('Tamaño de bloque incorrecto.','integrity');
      out.set(p,n*CHUNK);
    }
  }
  if(await sha256(out.buffer)!==head.hash)throw syncFail('La copia de la nube no supera la comprobación de integridad.','integrity');
  const r=await readZip(out.buffer);
  if(r.errores.length||r.data?.incompleta||r.manifest?.incompleta)throw syncFail('La copia de la nube no se puede restaurar con seguridad.','integrity');
  return {bytes:out.buffer,...r};
}
async function prepareCloudRestore(r){
  const {data,zip}=r,records={vehiculos:[],intervenciones:data.intervenciones,extras:data.extras||[],documentos:[],extra_docs:[]};
  for(const v of data.vehiculos){const o={...v};if(v.foto)o.foto_data=await zip.file(v.foto).async('arraybuffer');delete o.foto;delete o.foto_blob;records.vehiculos.push(o);}
  for(const d of [...data.documentos,...(data.documentos_extra||[])]){
    const o={...d,data:await zip.file(d.archivo).async('arraybuffer'),mini_data:d.miniatura?await zip.file(d.miniatura).async('arraybuffer'):null};
    o.mime=o.mime||(d.tipo==='pdf'?'application/pdf':'image/jpeg');o.huella=o.huella||await sha256(o.data);
    delete o.archivo;delete o.miniatura;delete o.blob;delete o.mini_blob;records[d.owner_id?'extra_docs':'documentos'].push(o);
  }
  return records;
}
function sheetBlocksSync(){return !$('#sheet').classList.contains('hidden')||!$('#viewer').classList.contains('hidden')||!!$('.modal');}
async function applyCloudSnapshot(head,expected,allowOpen=false){
  cloudSet('syncing','Recuperando y verificando documentos…');
  const r=await readCloudSnapshot(head),records=await prepareCloudRestore(r);
  const latest=await cloudHead();if(latest?.id!==head.id)throw syncFail('Ha llegado una versión más reciente. Se volverá a intentar.','retry');
  if(!allowOpen&&sheetBlocksSync())throw syncFail('Termina la edición para sincronizar.','defer');
  // La comprobación de cambios locales y la restauración comparten la misma transacción.
  const tx=db.transaction([...dataStores,'meta'],'readwrite'),finished=txDone(tx),m=tx.objectStore('meta');
  const req=m.get('sync_stamp');let clash=false;
  req.onsuccess=()=>{
    if((req.result?.v||null)!==expected){clash=true;tx.abort();return;}
    const stamp=uuid();
    for(const n of dataStores){const st=tx.objectStore(n);st.clear();records[n].forEach(x=>st.add(x));}
    m.put({k:'lineas_originales',v:r.data.lineas_originales||[]});
    m.put({k:'sync_stamp',v:stamp});m.put({k:'sync_base',v:{id:head.id,stamp,fecha:new Date().toISOString()}});
    // La nube NO sustituye a la copia independiente de iCloud.
    const ch=m.get('cambios');ch.onsuccess=()=>m.put({k:'cambios',v:(ch.result?.v||0)+1});
  };
  try{await finished;}catch(e){if(clash)throw syncFail('Hay cambios locales nuevos. No se ha sustituido nada.','conflict');throw e;}
  C.last=new Date().toISOString();await load();if(allowOpen)closeSheet();go(S.tab==='anadir'?'inicio':S.tab);
}
function cloudSet(status,detail=''){C.status=status;C.detail=detail;renderCloudStatus();}
const cloudLabels={disconnected:'Sin conectar',idle:'Conectado',syncing:'Sincronizando…',current:'Al día',pending:'Cambios pendientes',offline:'Sin conexión',conflict:'Cambios en ambos dispositivos',error:'Revisar sincronización',empty:'Sin datos',expired:'Iniciar sesión'};
function cloudCard(){
  return '<button class="cloud-card card" id="cloud-open"><span class="cloud-symbol" aria-hidden="true">☁</span><span class="cloud-text"><b>Sincronización</b><small data-cloud-label>'+esc(cloudLabels[C.status]||'')+'</small></span><span class="cloud-chevron">›</span></button>';
}
function renderCloudStatus(){
  document.querySelectorAll('[data-cloud-label]').forEach(x=>{x.textContent=cloudLabels[C.status]||'';x.dataset.status=C.status;});
  const state=$('#cloud-state');if(state){state.textContent=C.detail||cloudLabels[C.status]||'';state.dataset.status=C.status;}
  const ac=$('#cloud-sync');if(ac)ac.disabled=C.busy||!C.session;
  const logout=$('#cloud-logout');if(logout)logout.disabled=C.busy;
  const resolve=$('#cloud-resolve');if(resolve)resolve.classList.toggle('hidden',C.status!=='conflict');
  const last=$('#cloud-last');if(last)last.textContent=C.last?'Última sincronización: '+new Date(C.last).toLocaleString('es-ES'):'Aún no sincronizado';
}
function bindCloudCard(){const el=$('#cloud-open');if(el)el.onclick=openCloud;}
async function cloudRun(manual=false){
  if(!C.ready||!C.session||C.busy||C.stopping)return;
  if(navigator.locks?.request)return navigator.locks.request('mitaller-cloud-sync',{ifAvailable:true},lock=>lock?cloudRunLocked(manual):manual?toast('Hay una sincronización en curso en otra ventana.'):undefined);
  return cloudRunLocked(manual);
}
async function cloudRunLocked(manual=false){
  if(!C.ready||!C.session||C.busy||C.stopping)return;
  if(!navigator.onLine){cloudSet('offline','Los cambios quedan en este dispositivo.');return;}
  if(!manual&&sheetBlocksSync())return;
  C.busy=true;renderCloudStatus();
  try{
    const local=await cloudLocalState(),head=await cloudHead();
    // Recuperación de subida anterior cuyo commit se confirmó pero la app se cerró antes de actualizar la base local.
    const pending=await getMeta('cloud_pending',null);
    if(pending&&head?.id===pending.id){
      await setMeta('sync_base',{id:head.id,stamp:pending.stamp||null,fecha:new Date().toISOString()});await setMeta('cloud_pending',null);
      local.base={id:head.id,stamp:pending.stamp||null}; 
    }else if(pending){await cleanPending(head);}
    const decision=stateDecision({...local,head});
    C.conflict=null;
    if(decision==='upload')await uploadCloud(head);
    else if(decision==='download')await applyCloudSnapshot(head,local.stamp,manual);
    else if(decision==='conflict'||decision==='cloudMissing'){
      C.conflict={head,local};cloudSet('conflict','No se sobrescribe nada automáticamente. Revisa las dos copias.');return;
    }else if(decision==='empty'){cloudSet('empty','Abre primero Mi Taller en el iPhone para subir tu historial.');return;}
    const after=await cloudLocalState();
    if(after.base?.id&&after.base.stamp!==after.stamp){cloudSet('pending','Quedan cambios locales.');cloudSchedule();}
    else {C.last=new Date().toISOString();cloudSet('current','Tus datos están sincronizados.');}
  }catch(e){
    if(e.code==='defer'||e.code==='retry'){cloudSet('pending',e.message);cloudSchedule();}
    else if(e.code==='conflict'){cloudSet('conflict',e.message);}
    else if(!navigator.onLine||e.name==='AbortError'||e instanceof TypeError){cloudSet('offline','No se ha podido conectar. Los datos locales siguen guardados.');}
    else if(e.code==='401'||e.code==='auth'||/TOKEN_EXPIRED|INVALID_REFRESH_TOKEN|USER_DISABLED|USER_NOT_FOUND/.test(e.message||'')){cloudSet('expired','Sesión caducada. Desconecta y vuelve a entrar.');}
    else if(e.code==='403'){cloudSet('error','Acceso denegado. Comprueba las reglas de Firebase y el usuario.');}
    else {cloudSet('error',e.code==='400'?'Firebase no ha aceptado la solicitud. Comprueba la configuración.':e.message||'No se pudo sincronizar.');}
  }finally{C.busy=false;renderCloudStatus();}
}
function cloudSchedule(ms=2500){clearTimeout(C.timer);if(C.ready&&C.session)C.timer=setTimeout(()=>cloudRun(false),ms);}
function cloudChanged(){if(C.session){cloudSet('pending','Cambios guardados en el dispositivo.');cloudSchedule();}}
async function initCloud(){
  C.session=await getMeta('cloud_session',null);if(!C.session?.uid)C.session=null;
  C.ready=true;const base=await getMeta('sync_base',null);C.last=base?.fecha||null;
  cloudSet(C.session?'idle':'disconnected');
  window.addEventListener('online',()=>cloudSchedule(200));window.addEventListener('offline',()=>{if(C.session)cloudSet('offline','Los cambios quedan en este dispositivo.');});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)cloudSchedule(200);});
  setInterval(()=>{if(!document.hidden)cloudRun(false);},90000);
  cloudSchedule(300);
}
async function openCloud(){
  const body=C.session?
    '<div class="card pad"><b>'+esc(C.session.email||'Usuario autorizado')+'</b><p class="sub" id="cloud-state"></p><p class="sub" id="cloud-last"></p><button class="btn primary mt" id="cloud-sync">Sincronizar ahora</button></div><div class="card pad mt hidden" id="cloud-resolve"><h2>Resolver copia</h2><p class="sub">Las dos versiones podrían contener cambios distintos. Guarda una copia de ambas antes de elegir.</p><button class="btn ghost mt" id="cloud-download">Descargar copia de la nube</button><button class="btn ghost mt" id="cloud-local-backup">Guardar copia de este dispositivo</button><button class="btn ghost mt" id="cloud-use-remote">Usar versión de la nube</button><button class="btn danger mt" id="cloud-use-local">Usar versión de este dispositivo</button></div><button class="btn ghost mt" id="cloud-logout">Desconectar</button><p class="sub">Desconectar no elimina el historial descargado de este dispositivo.</p>':
    '<div class="card pad"><p>Conecta con tu cuenta de Mi Taller. Tus datos se conservan también sin conexión.</p><form class="form" id="cloud-login" autocomplete="on"><label for="cloud-email">Correo electrónico</label><input id="cloud-email" type="email" name="email" autocomplete="username" required><label for="cloud-pass">Contraseña de Mi Taller</label><div class="cloud-password"><input id="cloud-pass" type="password" name="password" autocomplete="current-password" required><button class="cloud-show-pass" id="cloud-show-pass" type="button" aria-pressed="false">Mostrar</button></div><p class="hint">La contraseña es la que creaste para Mi Taller.</p><button class="btn primary mt" type="submit">Conectar</button><p id="cloud-login-error" class="sub" role="status"></p></form></div>';
  extraSheet('Sincronización',body+'<p class="sub mt">Firebase Spark · sin facturación. Las copias independientes en iCloud siguen siendo importantes.</p><p class="sub">Versión '+APP_VERSION+'</p>');
  if(C.session){
    $('#cloud-sync').onclick=()=>cloudRun(true);
    $('#cloud-logout').onclick=async()=>{if(C.busy)return;C.stopping=true;clearTimeout(C.timer);C.session=null;await setMeta('cloud_session',null);C.stopping=false;cloudSet('disconnected');openCloud();};
    $('#cloud-download').onclick=async()=>{try{const h=await cloudHead();if(!h)return toast('No hay copia en la nube');const r=await readCloudSnapshot(h);await shareCloudZip(r.bytes,'Nube');}catch(e){toast(e.message,5000);}};
    $('#cloud-local-backup').onclick=()=>doBackup();
    $('#cloud-use-remote').onclick=()=>resolveCloud('remote');
    $('#cloud-use-local').onclick=()=>resolveCloud('local');
  }else{
    $('#cloud-show-pass').onclick=()=>{
      const field=$('#cloud-pass'),button=$('#cloud-show-pass'),show=field.type==='password';
      field.type=show?'text':'password';button.textContent=show?'Ocultar':'Mostrar';button.setAttribute('aria-pressed',String(show));
    };
    $('#cloud-login').onsubmit=async e=>{
      e.preventDefault();const f=e.target,b=f.querySelector('button[type=submit]'),v=new FormData(f);
      b.disabled=true;$('#cloud-login-error').textContent='Conectando…';
      try{await cloudSignIn(String(v.get('email')).trim(),String(v.get('password')));f.reset();closeSheet();cloudSet('idle');await cloudRun(false);}
      catch(err){const field=f.querySelector('[name=password]');field.type='password';const toggle=$('#cloud-show-pass');if(toggle){toggle.textContent='Mostrar';toggle.setAttribute('aria-pressed','false');}const status=$('#cloud-login-error');if(status)status.textContent=cloudLoginMessage(err);b.disabled=false;}
    };
  }
  renderCloudStatus();
}
async function shareCloudZip(bytes,where){
  const file=new File([bytes],'MiTaller_'+where+'_'+todayISO()+'.zip',{type:'application/zip'});
  if(navigator.canShare?.({files:[file]})){try{await navigator.share({files:[file],title:'Copia de Mi Taller'});return;}catch(e){if(e.name==='AbortError')return;}}
  const a=document.createElement('a'),url=URL.createObjectURL(file);a.href=url;a.download=file.name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
async function resolveCloud(choice){
  if(C.busy||!C.session)return;
  if(navigator.locks?.request)return navigator.locks.request('mitaller-cloud-sync',{ifAvailable:true},lock=>lock?resolveCloudLocked(choice):toast('Hay una sincronización en curso.'));
  return resolveCloudLocked(choice);
}
async function resolveCloudLocked(choice){
  if(C.busy||!C.session)return;
  const choiceName=choice==='remote'?'la nube':'este dispositivo';
  if(!await confirmBox('¿Usar '+choiceName+'?','No se fusionan los cambios contradictorios. Conservaremos una copia de recuperación local de los datos actuales. Guarda también una copia independiente antes de continuar.','Continuar',true))return;
  C.busy=true;renderCloudStatus();
  try{
    const local=await cloudLocalState(),head=await cloudHead();
    if(choice==='remote'&&!head)throw syncFail('No hay copia de la nube.');
    const backup=await buildBackup(false);
    if((await cloudLocalState()).stamp!==local.stamp)throw syncFail('Los datos locales cambiaron. Vuelve a intentarlo.');
    await setMeta('cloud_recovery',{bytes:await backup.blob.arrayBuffer(),date:new Date().toISOString()});
    if(choice==='remote')await applyCloudSnapshot(head,local.stamp,true);
    else{await uploadCloud(head);closeSheet();go(S.tab);}
    const after=await cloudLocalState();if(after.base?.stamp!==after.stamp){cloudSet('pending','Quedan cambios locales.');cloudSchedule();}else cloudSet('current','Versión seleccionada sincronizada.');
  }catch(e){cloudSet('conflict',e.message||'No se pudo resolver.');}
  finally{C.busy=false;renderCloudStatus();}
}
async function exportCloudRecovery(){const r=await getMeta('cloud_recovery',null);if(!r?.bytes)return toast('No hay una copia de recuperación');await shareCloudZip(r.bytes,'Recuperacion');}
