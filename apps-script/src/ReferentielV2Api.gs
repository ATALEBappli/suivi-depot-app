/* REC uniquement. Un commit = une ligne append-only contenant le delta des six entités. */
const V2_JOURNAL = 'v2_referentiel_commits';
const V2_HEADER = ['revision','request_id','request_json','delta_json'];
function _v2Today_() { return Utilities.formatDate(new Date(), 'Europe/Paris', 'yyyy-MM-dd'); }
function _v2Enabled_() { return PropertiesService.getScriptProperties().getProperty('REFERENTIEL_V2') === '1'; }
function _v2Load_(context = _sheetContext_()) {
  const sh=context.sheet(V2_JOURNAL);
  if(!sh)return {state:ReferentielV2.empty(),revision:0,requests:[],sheet:null};
  const rows=sh.getDataRange().getValues();
  if(sh.getLastColumn()!==4 || JSON.stringify(rows.shift())!==JSON.stringify(V2_HEADER))throw new Error('INVALID_V2_SCHEMA');
  let state=ReferentielV2.empty(), revision=0;const requests=[], confirmedDepot=new Set();
  let reference;
  const comparable=u=>{
    try{return JSON.stringify([ReferentielV2.normalizers.numero(u.num),ReferentielV2.normalizers.type(u.type),
      ReferentielV2.normalizers.nom(u.locataire),Number(u.loyer)]);}
    catch{return null;}
  };
  for(const row of rows) {
    if(row[0]!==revision+1 || typeof row[1]!=='string' || requests.some(r=>r.id===row[1]))throw new Error('INVALID_V2_JOURNAL');
    const patch=JSON.parse(row[3]), request=JSON.parse(row[2]);
    // A generic historical import is not proof of site. Match its original rows
    // and newly created entities against the immutable legacy Dépôt reference.
    if(request.action==='v2.import' && patch.logements.some(u=>!u.siteId)){
      reference=reference ?? _readLegacyConfigLogements_(context).filter(u=>u.num && u.type && u.locataire);
      for(const unit of patch.logements.filter(u=>!u.siteId && !state.logements.some(previous=>previous.id===u.id))){
        const bail=patch.baux.find(b=>b.logementId===unit.id);
        const tenant=bail && (patch.locataires.find(t=>t.id===bail.locataireId) || state.locataires.find(t=>t.id===bail.locataireId));
        const rent=bail && patch.loyers.find(l=>l.bailId===bail.id && !l.effet);
        const source=request.rows.find(r=>ReferentielV2.normalizers.numero(r.num)===unit.numero);
        if(!tenant || !rent || !source)continue;
        const identity=comparable({num:unit.numero,type:unit.type,locataire:tenant.nom,loyer:rent.montant});
        const candidates=reference.filter(r=>{const key=comparable(r);return key && JSON.parse(key)[0]===unit.numero;});
        if(identity && candidates.length===1 && comparable(candidates[0])===identity && comparable(source)===identity)confirmedDepot.add(unit.id);
      }
    }
    state=ReferentielV2.replay(state,patch);revision++;
    requests.push({id:row[1],request:row[2],revision});
  }
  const projected=state.logements.map(u=>!u.siteId && confirmedDepot.has(u.id) &&
    !state.logements.some(other=>other.id!==u.id && other.siteId==='depot' &&
      ReferentielV2.normalizers.numero(other.numero)===ReferentielV2.normalizers.numero(u.numero))?{...u,siteId:'depot'}:u);
  return {state:ReferentielV2.validate({...state,logements:projected}),revision,requests,sheet:sh};
}
var _recVerifiedActor_=null;
function _v2Actor_() {
  if(_recVerifiedActor_)return _recVerifiedActor_.email;
  if(REC_SIGNED_TRANSPORT)throw new Error('FORBIDDEN');
  const actor=Session.getActiveUser().getEmail();
  const owner=PropertiesService.getScriptProperties().getProperty('V2_ADMIN_EMAIL');
  if(!owner || !actor || actor!==owner)throw new Error('FORBIDDEN');return actor;
}
function _v2Read_(context) {
  _v2Actor_();const loaded=_v2Load_(context);return {ok:true,active:_v2Enabled_(),canWrite:_v2Enabled_() && (!_recVerifiedActor_ || _recVerifiedActor_.role==='admin'),revision:loaded.revision,references:ReferentielV2.references(loaded.state),state:loaded.state};
}
function _v2Preview_(revision, rows) {
  const source=JSON.stringify({revision,source:ReferentielV2.fingerprint(rows)});
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, source, Utilities.Charset.UTF_8));
}
function _v2Simulate_(rows,context) {
  _v2Actor_();const l=_v2Load_(context);
  return {ok:true,revision:l.revision,preview:_v2Preview_(l.revision,rows),report:ReferentielV2.simulate(l.state,rows,_v2Today_())};
}
function _v2Write_(body,context) {
  _object_(body,['action','requestId','expectedRevision','command','rows','preview']);
  const actor=_v2Actor_();
  if(!_v2Enabled_())throw new Error('V2_DISABLED');
  if(typeof body.requestId!=='string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{7,99}$/.test(body.requestId) || !Number.isInteger(body.expectedRevision) || body.expectedRevision<0)throw new Error('INVALID_REQUEST');
  const lock=LockService.getScriptLock();lock.waitLock(10000);
  try {
    context=context ?? _sheetContext_();
    const l=_v2Load_(context), serialized=JSON.stringify(body), prior=l.requests.find(r=>r.id===body.requestId);
    if(prior){if(prior.request!==serialized)throw new Error('IDEMPOTENCY_CONFLICT');return {ok:true,revision:prior.revision,replayed:true};}
    if(l.revision!==body.expectedRevision)throw new Error('STALE_REVISION');
    const ctx={actor,now:new Date().toISOString(),today:_v2Today_(),requireSite:actor.startsWith('local:'),id:()=>Utilities.getUuid()};
    let next;
    if(body.action==='v2.import') {
      if(body.command!==undefined)throw new Error('INVALID_REQUEST');
      if(body.preview!==_v2Preview_(l.revision,body.rows))throw new Error('IMPORT_PREVIEW_CHANGED');
      next=ReferentielV2.importRows(l.state,body.rows,ctx);
    } else if(body.action==='v2.write') {
      if(body.rows!==undefined || body.preview!==undefined)throw new Error('INVALID_REQUEST');
      const edit=body.command?.action==='logement' && body.command.data;
      if(edit?.id && edit.siteId!==undefined){
        const before=l.state.logements.find(u=>u.id===edit.id);
        if(before && before.siteId!==edit.siteId && _recSiteChangeBlocked_(l.state,before,context))throw Error('SITE_IN_USE');
      }
      next=ReferentielV2.apply(l.state,body.command,ctx);
    } else throw new Error('INVALID_ACTION');
    const patch=JSON.stringify(ReferentielV2.delta(l.state,next));
    // Limite par cellule Sheets : refuser avant toute création ou écriture.
    if(serialized.length>45000 || patch.length>45000)throw new Error('COMMIT_TOO_LARGE');
    let sh=l.sheet;
    if(!sh){
      sh=context.insertSheet(V2_JOURNAL);
      context.checkTarget();
      sh.appendRow(V2_HEADER);
    }
    context.checkTarget();
    sh.appendRow([l.revision+1,body.requestId,serialized,patch]);
    return {ok:true,revision:l.revision+1};
  } finally {lock.releaseLock();}
}
function _v2Error_(err) {
  const allowed=['INVALID_IMPORT','AMBIGUOUS_TENANT','DUPLICATE_TENANT','DUPLICATE_REFERENCE','INACTIVE_OR_UNKNOWN_REFERENCE','REFERENCE_IN_USE','INVALID_REFERENCE','INVALID_LOGEMENT','INVALID_TENANT','INACTIVE_ENTITY','ACTIVE_LEASE_CONFLICT','DUPLICATE_NUMBER','INVALID_TEXT','INVALID_AMOUNT','INVALID_DATE','INVALID_FIELDS','FORBIDDEN','V2_DISABLED','STALE_REVISION','IDEMPOTENCY_CONFLICT','COMMIT_TOO_LARGE','OVERLAPPING_BAILS','INVALID_RENT_EFFECT','IMPORT_CONFLICT','IMPORT_PREVIEW_CHANGED','INVALID_FINANCIAL_START','IMMUTABLE_BAIL_PARTIES','RENT_OUTSIDE_BAIL','INVALID_SITE','SITE_IN_USE','NOT_FOUND','INVALID_INTERVAL'];
  return {ok:false,error:allowed.includes(err.message)?err.message:'V2_REQUEST_FAILED'};
}
// Journal distinct des transactions opérationnelles, exclusivement fictif en REC.
const REC_TEST_SHEET='rec_test_transactions';
const REC_TEST_HEADER=['request_id','payload_json','created_at','actor'];
function _recTestSheet_(create,context) {
  if(!_recVerifiedActor_ || PropertiesService.getScriptProperties().getProperty('REC_TEST_TRANSACTIONS')!=='1')throw Error('FORBIDDEN');
  let sheet=context.sheet(REC_TEST_SHEET);
  if(!sheet && create){
    sheet=context.insertSheet(REC_TEST_SHEET);
    context.checkTarget();
    sheet.appendRow(REC_TEST_HEADER);
  }
  if(sheet){const h=sheet.getRange(1,1,1,4).getValues()[0];if(sheet.getLastColumn()!==4 || JSON.stringify(h)!==JSON.stringify(REC_TEST_HEADER))throw Error('INVALID_TEST_SCHEMA');}
  return sheet;
}
function _recTestList_(context) {
  const sh=_recTestSheet_(false,context);
  if(!sh)return {ok:true,environment:'REC',testOnly:true,transactions:[]};
  const data=sh.getDataRange().getValues().slice(1);
  return {ok:true,environment:'REC',testOnly:true,transactions:data.map(r=>({...JSON.parse(r[1]),requestId:r[0],createdAt:r[2]}))};
}
function _recTestCreate_(body,context) {
  if(_recVerifiedActor_?.role!=='admin' || !_v2Enabled_())throw Error('FORBIDDEN');
  _object_(body,['action','requestId','transaction']);
  if(typeof body.requestId!=='string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{7,99}$/.test(body.requestId))throw Error('INVALID_REQUEST');
  const tx=body.transaction;
  _object_(tx,['environment','testOnly','activity','direction','nature','operationDate','period','amount','payment','logementId','bailId','locataireId','description']);
  if(tx.environment!=='REC' || tx.testOnly!==true || tx.activity!=='rental' || tx.direction!=='in' || tx.nature!=='income' ||
    !['cash','bank'].includes(tx.payment) || typeof tx.period!=='string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(tx.period) ||
    !['logementId','bailId','locataireId'].every(k=>typeof tx[k]==='string' && tx[k].length>0 && tx[k].length<=100) ||
    tx.description!==`Loyer ${tx.period} — TEST REC`)throw Error('INVALID_TEST_TRANSACTION');
  _date_(tx.operationDate);
  const amount=_amount_(tx.amount);if(amount<=0)throw Error('INVALID_TEST_TRANSACTION');
  const lock=LockService.getScriptLock();lock.waitLock(10000);
  try {
    const sh=_recTestSheet_(false,context),rows=sh?sh.getDataRange().getValues().slice(1):[];
    const serialized=JSON.stringify(tx);
    const existing=rows.find(r=>r[0]===body.requestId);
    if(existing){if(existing[1]!==serialized)throw Error('IDEMPOTENCY_CONFLICT');return {ok:true,environment:'REC',testOnly:true,requestId:body.requestId,replayed:true};}
    const state=_v2Load_(context).state;
    const logement=state.logements.find(l=>l.id===tx.logementId && l.actif===true);
    const bail=state.baux.find(b=>b.id===tx.bailId && b.logementId===tx.logementId && b.locataireId===tx.locataireId && b.statut==='actif' &&
      (!b.arrivee || b.arrivee<=tx.operationDate) && (!b.depart || b.depart>tx.operationDate));
    if(!logement || !bail || !state.locataires.some(t=>t.id===tx.locataireId) ||
      state.baux.filter(b=>b.logementId===tx.logementId && b.statut==='actif' && (!b.arrivee || b.arrivee<=tx.operationDate) && (!b.depart || b.depart>tx.operationDate)).length!==1 ||
      !state.loyers.some(l=>l.bailId===tx.bailId && (!l.effet || l.effet<=tx.operationDate)))throw Error('INVALID_TEST_REFERENCE');
    if(serialized.length>10000)throw Error('INVALID_TEST_TRANSACTION');
    const target=sh || _recTestSheet_(true,context);
    context.checkTarget();
    target.appendRow([body.requestId,serialized,new Date().toISOString(),_recVerifiedActor_.email]);
    return {ok:true,environment:'REC',testOnly:true,requestId:body.requestId,replayed:false};
  } finally {lock.releaseLock();}
}
// Pont HtmlService privé : les mêmes contrôles serveur s'appliquent aux appels directs.
function v2Client(body) {
  return _v2Dispatch_(body);
}
function _v2Dispatch_(body,context) {
  try {
    if(!body || typeof body!=='object' || Array.isArray(body))throw new Error('INVALID_REQUEST');
    if(body.action==='v2.read')return _v2Read_(context);
    if(body.action==='v2.simulate')return _v2Simulate_(body.rows,context);
    return _v2Write_(body,context);
  } catch(err) {return _v2Error_(err);}
}

// Transport serveur signé : aucune clé n'est fournie au navigateur.
function _recHex_(value) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,value,Utilities.Charset.UTF_8).map(b=>('0'+((b+256)%256).toString(16)).slice(-2)).join('');
}
function _recMac_(payload,key) {return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(payload,key,Utilities.Charset.UTF_8)).replace(/=+$/,'');}
function _recEqual_(a,b) {if(typeof a!=='string' || typeof b!=='string' || a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;}
const REC_LOCAL_SINGLE_VERSION=3;
const REC_REQUEST_LIMIT=600000;
const REC_TARGET_ENVELOPE_ALLOWANCE=256;
function _recGateway_(body) {
  let verified=false,request,key,targetProof;
  const signedResponse=response=>{
    const payload=JSON.stringify({nonce:request.nonce,response,
      ...(targetProof?{version:REC_LOCAL_SINGLE_VERSION,target:targetProof}:{})});
    return _json_({payload,mac:_recMac_(payload,key)});
  };
  try {
    const p=PropertiesService.getScriptProperties();
    key=p.getProperty('REC_GATEWAY_KEY');
    if(!key || !/^[a-f0-9]{64}$/.test(key) || typeof body.payload!=='string' || body.payload.length>REC_REQUEST_LIMIT+REC_TARGET_ENVELOPE_ALLOWANCE || !_recEqual_(body.mac,_recMac_(body.payload,key)))throw Error('FORBIDDEN');
    request=JSON.parse(body.payload);
    if(![1,2,REC_LOCAL_SINGLE_VERSION].includes(request?.version) || !Number.isFinite(request.timestamp) || Math.abs(Date.now()-request.timestamp)>120000 || typeof request.nonce!=='string' || !/^[A-Za-z0-9_-]{43}$/.test(request.nonce))throw Error('FORBIDDEN');
    const single=request.version===REC_LOCAL_SINGLE_VERSION;
    if(single){
      _object_(request,['version','timestamp','nonce','actor','request','target']);
      _object_(request.target,['environment','scriptHash','sheetHash']);
      _object_(request.actor,['id','role','authVersion']);
      if(body.payload.length>REC_REQUEST_LIMIT && JSON.stringify({...request,target:undefined}).length>REC_REQUEST_LIMIT)throw Error('FORBIDDEN');
      if(!REC_SIGNED_TRANSPORT || request.request?.action==='rec.status')throw Error('FORBIDDEN');
    }else if(body.payload.length>REC_REQUEST_LIMIT)throw Error('FORBIDDEN');
    const environment=p.getProperty('APP_ENV'),targetId=p.getProperty('REC_SPREADSHEET_ID') || '';
    const scriptHash=_recHex_(ScriptApp.getScriptId()),sheetHash=_recHex_(targetId);
    if(environment!=='REC' || scriptHash!=='78e98c211f7c0a055fd26ef132598d27e4e91d6fac2adacf9e3c71f7015d0d71' || sheetHash!=='defa8602371f49e0c1f118047af17a5c72c06f858d436884c3f1d902a98cce95')throw Error('FORBIDDEN');
    if(single && (request.target.environment!==environment || request.target.scriptHash!==scriptHash ||
      request.target.sheetHash!==sheetHash))throw Error('FORBIDDEN');
    const actor=request.actor;let user;
    if(request.version===2 || single){
      if(p.getProperty('REC_AUTH_MODE')!=='local' || p.getProperty('REC_LOCAL_AUTH_ENABLED')!=='1' ||
        !actor || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(actor.id) ||
        !['admin','manager','reader'].includes(actor.role) || !Number.isSafeInteger(actor.authVersion) || actor.authVersion<1)throw Error('FORBIDDEN');
      user={email:'local:'+actor.id,sub:actor.id,role:actor.role};
    }else{
      if(p.getProperty('REC_AUTH_MODE')==='local')throw Error('FORBIDDEN');
      const users=JSON.parse(p.getProperty('REC_USER_ALLOWLIST') || '[]');
      user=Array.isArray(users) && users.find(u=>u.email===actor?.email && u.sub===actor?.sub && ['reader','admin'].includes(u.role));
    }
    if(!user)throw Error('FORBIDDEN');
    const action=request.request?.action;
    if(!['rec.status','v2.read','v2.simulate','v2.write','v2.import','rec.testTransaction.create','rec.testTransaction.list','rec.reference','finance.read','finance.preview','finance.write','finance.configure'].includes(action))throw Error('FORBIDDEN');
    if(['v2.simulate','v2.write','v2.import','rec.testTransaction.create','finance.configure'].includes(action) && user.role!=='admin')throw Error('FORBIDDEN');
    if(['finance.preview','finance.write'].includes(action) && !['admin','manager'].includes(user.role))throw Error('FORBIDDEN');
    _recVerifiedActor_={email:user.email,sub:user.sub,role:user.role,targetId};
    // Conserver l'ordre historique pour les enveloppes v1/v2.
    let context=single?null:_sheetContext_();
    // En v3 le nonce est réservé avant l'ouverture Sheets. Dans tous les
    // modes, son verrou est relâché avant toute acquisition métier.
    const lock=LockService.getScriptLock();lock.waitLock(10000);
    try {
      const cache=CacheService.getScriptCache(),nonceKey='rec:'+request.nonce;
      if(cache.get(nonceKey))throw Error('FORBIDDEN');cache.put(nonceKey,'1',300);
    } finally {lock.releaseLock();}
    if(single){
      // Même contrôle que rec.status : identité du classeur ouvert et en-têtes.
      // Le handler réutilise ce contexte au cours de cette exécution.
      context=_sheetContext_();
      context.checkTarget();
      targetProof={environment,scriptHash,sheetHash};
    }
    verified=true;
    if(action==='rec.status')context.checkTarget();
    const response=action==='rec.status'
      ? {ok:true,environment:'REC',scriptHash,sheetHash,active:_v2Enabled_(),canWrite:_v2Enabled_() && user.role==='admin',testTransactionsEnabled:p.getProperty('REC_TEST_TRANSACTIONS')==='1'}
      : action==='rec.reference' ? _recReference_(context)
      : action.indexOf('finance.')===0 ? _recFinanceChecked_(request.request,context)
      : action==='rec.testTransaction.list' ? _recTestList_(context)
      : action==='rec.testTransaction.create' ? _recTestCreate_(request.request,context)
      : _v2Dispatch_(request.request,context);
    return signedResponse(response);
  }catch {
    if(verified)return signedResponse({ok:false,error:'REC_REQUEST_FAILED'});
    return _json_({ok:false,error:'FORBIDDEN'});
  }finally{_recVerifiedActor_=null;}
}

// Journal distinct, additif, exclusivement REC ; aucune réutilisation des transactions historiques.
const REC_FINANCE_HEADER=['request_id','payload_json','created_at','actor'];
function _recCompleteCatalog_(categories,activities,strict,maxCategories){
 return RecFinance.catalog([...categories,...RecFinance.headmCategories.filter(c=>!categories.some(row=>row.id===c.id))],activities,strict,maxCategories);
}
function _recFinanceState_(create,context){
 if(!_recVerifiedActor_)throw Error('FORBIDDEN');
 context=context ?? _sheetContext_();
 let sheet=context.sheet('rec_finance_commits');
 if(!sheet && create){
  sheet=context.insertSheet('rec_finance_commits');
  context.checkTarget();
  sheet.appendRow(REC_FINANCE_HEADER);
 }
 if(sheet && (sheet.getLastColumn()!==4 || JSON.stringify(sheet.getRange(1,1,1,4).getValues()[0])!==JSON.stringify(REC_FINANCE_HEADER)))throw Error('INVALID_FINANCE_SCHEMA');
 const rows=sheet?sheet.getDataRange().getValues().slice(1):[];
 let categories=RecFinance.defaults;const transactions=[], customActivities=[];
 rows.forEach(r=>{const event=JSON.parse(r[1]);if(event.kind==='catalog')categories=RecFinance.catalog(event.categories,[...RecFinance.activities,...customActivities],false);
  else if(event.kind==='category'){
   categories=[...categories.filter(c=>c.id!==event.category.id),event.category];
  }else if(event.kind==='activity'){
   const i=customActivities.findIndex(a=>a.id===event.activity.id);
   if(i<0)customActivities.push(event.activity);else customActivities[i]=event.activity;
  }else if(event.kind==='transaction')transactions.push({...event.transaction,requestId:r[0],createdAt:r[2],
   categoryLabel:event.transaction.categoryLabel || categories.find(c=>c.id===event.transaction.category)?.label});else throw Error('INVALID_FINANCE_SCHEMA');});
 const activityList=[...RecFinance.activities,...customActivities];
 categories=_recCompleteCatalog_(categories,activityList,false,Infinity);
 return {sheet,rows,categories,activityList,transactions,revision:rows.length};
}
// Source de migration immuable : jamais la projection V2, même après activation.
function _recReference_(context){return {ok:true,environment:'REC',units:_readLegacyConfigLogements_(context).map(u=>({num:String(u.num),type:u.type,locataire:u.locataire,loyer:u.loyer}))};}
function _recFinanceRentals_(state,context){
 const legacy=()=>_recReference_(context).units.map(u=>({...u,num:String(u.num).padStart(2,'0'),siteId:'depot',bienId:'legacy-depot-'+String(u.num).padStart(2,'0')}));
 if(!state?.logements.length)return legacy();
 const projected=state.baux.flatMap(b=>{
  const l=state.logements.find(l=>l.id===b.logementId);
  const t=state.locataires.find(t=>t.id===b.locataireId);
  if(!l || !t)return [];
  return [{siteId:ReferentielV2.siteOf(l),bienId:l.id,disponibilite:l.disponibilite,suiviFinancierDepuis:b.suiviFinancierDepuis,num:l.numero,type:l.type,etage:l.etage,locataire:[t.prenom,t.nom].filter(Boolean).join(' '),
   bailId:b.id,actif:l.actif,arrivee:b.arrivee,depart:b.depart,caution:b.cautionPrevue,
   loyers:state.loyers.filter(r=>r.bailId===b.id).sort((a,b)=>(b.effet || '').localeCompare(a.effet || ''))}];
 });
 const configured=new Set(state.logements.filter(l=>ReferentielV2.siteOf(l)==='depot').map(l=>ReferentielV2.normalizers.numero(l.numero)));
 return [...projected,...legacy().filter(u=>!configured.has(ReferentielV2.normalizers.numero(u.num)))];
}
function _recFinanceInput_(input){
 return JSON.stringify(Object.fromEntries(Object.keys(input).sort().map(key=>[key,input[key]])));
}
function _recFinanceChecked_(body,context){
 try{return _recFinance_(body,context);}
 catch(e){
  const codes=['FORBIDDEN','INVALID_CATALOG','INVALID_FINANCE','INVALID_REFERENCE','INVALID_REQUEST','PREVIEW_CHANGED','STALE_REVISION','IDEMPOTENCY_CONFLICT','DUPLICATE_RENT','COMMIT_TOO_LARGE'];
  return {ok:false,error:codes.includes(e.message)?e.message:'REC_REQUEST_FAILED'};
 }
}
function _recV1Transactions_(context = _sheetContext_()){
 const occurrences=new Map();
 const localCodes=_readConfigLocaux_(context).map(row=>row.code.toUpperCase()).filter(Boolean);
 return _getSheet_(context).getDataRange().getValues().slice(1).flatMap(row=>{
  if(row.every(value=>value==='' || value===null))return [];
  const digest=_recHex_(JSON.stringify(row));
  const occurrence=(occurrences.get(digest) || 0)+1;
  occurrences.set(digest,occurrence);
  const [type,date,amount,category,description,unit,tenant,,,,person]=row;
  const direction=type==='Entrée'?'in':type==='Sortie'?'out':null;
  const operationDate=date instanceof Date?Utilities.formatDate(date,'Europe/Paris','yyyy-MM-dd'):String(date);
  const label=String(unit).trim().replace(/ +/g,' ').toUpperCase();
  const marker=String(person).trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase();
  let siteId=null, activity=null, unitKey=null;
  const apartment=label.match(/^APP (\d+)(?: |$)/);
  if(direction==='in' && category==='APP' && apartment && (!marker || marker==='DEPOT' || marker==='APPARTEMENT')){
   siteId='depot';activity='depot';unitKey=ReferentielV2.normalizers.numero(apartment[1]);
  }else if(direction==='out' && category==='Hedam' && /^H[ÉE]DAM(?: |$)/.test(label)){
   siteId='headm';activity='headm';
  }else if(direction==='in' && category==='Locaux'){
   const codes=localCodes.filter(code=>label===code || label==='LOC '+code || label.startsWith('LOC '+code+' '));
   if(codes.length===1){
    unitKey=codes[0];
    if(marker==='DEPOT'){siteId='depot';activity='depot';}
    if(['HEADM','HEDAM'].includes(marker)){siteId='headm';activity='headm-locatif';}
   }
  }
  return [{id:'v1:'+digest+':'+occurrence,source:'v1',testOnly:false,siteId,siteStatus:siteId?'known':'unknown',
   direction,operationDate,amount:amount===''?null:Number(amount),category,activity:activity || 'legacy',unit,unitKey,tenant,description:description || person}];
 });
}
function _recSiteChangeBlocked_(state,unit,context){
 const history=state.historique.filter(event=>event.entity==='logements' && event.entityId===unit.id)
  .flatMap(event=>[event.avant,event.apres]).filter(Boolean);
 const identities=[unit,...history].map(row=>({
  key:ReferentielV2.normalizers.numero(row.numero),siteId:ReferentielV2.siteOf(row)
 }));
 const matches=(key,siteId)=>identities.some(i=>i.key===key && (!i.siteId || !siteId || i.siteId===siteId));
 const finance=_recFinanceState_(false,context);
 const historicalRef=finance.transactions.some(t=>{
  if(t.bienId===unit.id)return true;
  const site=t.siteId ?? finance.activityList.find(a=>a.id===t.activity)?.siteId;
  if(t.bienId?.startsWith('legacy-depot-'))return matches(t.bienId.slice('legacy-depot-'.length),'depot');
  return t.unit && !t.bienId && matches(ReferentielV2.normalizers.numero(t.unit),site);
 });
 return historicalRef || _recV1Transactions_(context).some(t=>t.unitKey && matches(t.unitKey,t.siteId));
}
// Used only for reconciliation fixtures until a separate activation is authorized.
function _recConsolidateReal_(v1,v2,approvedPairs){
 const unique=rows=>{
  const byId=new Map();
  for(const row of rows){
   if(typeof row.id!=='string' || byId.has(row.id))throw Error('INVALID_RECONCILIATION');
   byId.set(row.id,row);
  }
  return byId;
 };
 const left=unique(v1.filter(t=>t.source==='v1' && t.testOnly===false));
 const right=unique(v2.filter(t=>t.source==='v2' && t.testOnly===false));
 const matchedV1=new Set(),matchedV2=new Set();
 for(const pair of approvedPairs){
  const first=left.get(pair.v1Id), second=right.get(pair.v2Id);
  if(!first || !second || matchedV1.has(first.id) || matchedV2.has(second.id) ||
    !['in','out'].includes(first.direction) || !Number.isFinite(first.amount) ||
    first.direction!==second.direction || first.amount!==second.amount || first.operationDate!==second.operationDate){
   throw Error('INVALID_RECONCILIATION');
  }
  matchedV1.add(first.id);matchedV2.add(second.id);
 }
 return [...left.values(),...[...right.values()].filter(row=>!matchedV2.has(row.id))];
}
function _recFinance_(body,context){
 const write=['finance.write','finance.configure'].includes(body.action);
 if(write && (PropertiesService.getScriptProperties().getProperty('REC_FINANCE_ENABLED')!=='1' || !['admin','manager'].includes(_recVerifiedActor_.role)))throw Error('FORBIDDEN');
 if(body.action==='finance.configure' && _recVerifiedActor_.role!=='admin')throw Error('FORBIDDEN');
 const lock=write?LockService.getScriptLock():null;if(lock)lock.waitLock(10000);
 try{
  context=context ?? _sheetContext_();
  const state=_recFinanceState_(false,context);
  const ref=_v2Enabled_()?_v2Load_(context):{state:ReferentielV2.empty(),revision:0};
  const sites=ref.state.sites;
  if(body.action==='finance.read' && body.source==='v1'){
   return {ok:true,environment:'REC',source:'v1',sites,activities:[...state.activityList,{id:'legacy',label:'Activité historique non rapprochée'}],transactions:_recV1Transactions_(context)};
  }
  if(body.action==='finance.read'){
   const modern=body.multisite===true;
   const activities=modern?state.activityList:state.activityList.filter(a=>['depot','headm','charges','famille'].includes(a.id));
   const categories=modern?state.categories:state.categories.filter(c=>c.active!==false && activities.some(a=>a.id===c.activity))
    .map(c=>({...c,subcategories:c.subcategories.filter(s=>typeof s==='string' || s.active).map(s=>s.label ?? s)}));
   return {ok:true,environment:'REC',testOnly:true,revision:state.revision,activities,sites,categories,defaultCategories:RecFinance.defaults,transactions:state.transactions.map(t=>{
   const fixedSite=state.activityList.find(a=>a.id===t.activity)?.siteId;
   return {...t,id:'v2:'+t.requestId,source:'v2',siteId:t.siteId ?? fixedSite ?? null,
    siteStatus:t.siteId || fixedSite?'known':Object.hasOwn(t,'siteId')?'none':'unknown'};
  }),rentals:_recFinanceRentals_(ref.state,context).filter(u=>modern || u.siteId==='depot')};
  }
  if(body.action==='finance.configure'){
   const prior=state.rows.find(r=>r[0]===body.requestId);
   if(prior && (body.category || body.activity)){
    const event=JSON.parse(prior[1]);
    if(event.kind!==(body.category?'category':'activity') || event.input!==JSON.stringify(body.category || body.activity))throw Error('IDEMPOTENCY_CONFLICT');
    return _recFinanceAppend_(body,state,event,context);
   }
   if(body.category && !body.activity && !body.categories){
    const c=body.category, old=state.categories.find(row=>row.id===c.id);
    if(old && (old.activity!==c.activity || !Array.isArray(c.subcategories) || old.subcategories.some(s=>
      typeof s==='string'?!c.subcategories.some(next=>next===s || next.legacyLabel===s || next.label===s):!c.subcategories.some(next=>next.id===s.id))))throw Error('INVALID_CATALOG');
    const next=RecFinance.catalog([c],state.activityList)[0];
    const labelKey=value=>value.trim().replace(/ +/g,' ').toLocaleLowerCase('fr');
    if(state.categories.some(row=>row.id!==c.id && row.activity===c.activity && labelKey(row.label)===labelKey(next.label)))throw Error('INVALID_CATALOG');
    _recCompleteCatalog_([...state.categories.filter(row=>row.id!==c.id),next],state.activityList,true);
    return _recFinanceAppend_(body,state,{kind:'category',category:next,input:JSON.stringify(c)},context);
   }
   if(body.activity && !body.category && !body.categories){
    const a=RecFinance.activity(body.activity,sites,state.activityList.find(a=>a.id===body.activity.id));
    if(state.activityList.some(other=>other.id!==a.id && other.label.toLowerCase()===a.label.toLowerCase()))throw Error('INVALID_CATALOG');
    _recCompleteCatalog_(state.categories,[...state.activityList.filter(other=>other.id!==a.id),a],true);
    return _recFinanceAppend_(body,state,{kind:'activity',activity:a,input:JSON.stringify(body.activity)},context);
   }
   // The legacy editor can still read and retry, but it cannot replace an upgraded catalogue.
   if(state.rows.some(r=>['category','activity'].includes(JSON.parse(r[1]).kind)) && !prior)throw Error('INVALID_CATALOG');
   const input=JSON.stringify(RecFinance.catalog(body.categories,state.activityList,false));
   if(prior){
    const event=JSON.parse(prior[1]);
    if(event.kind!=='catalog' || (event.input ?? JSON.stringify(event.categories))!==input)throw Error('IDEMPOTENCY_CONFLICT');
    return _recFinanceAppend_(body,state,event,context);
   }
   const categories=RecFinance.catalog(body.categories,state.activityList)
    .map(c=>({...c,subcategories:[...c.subcategories]}));
   for(const t of state.transactions){
    const previous=state.categories.find(c=>c.id===t.category);
    if(!previous)continue;
    const configured=categories.find(c=>c.id===previous.id);
    if(!configured){categories.push({...previous,active:false});continue;}
    if(configured.activity!==previous.activity)throw Error('INVALID_CATALOG');
    if(t.subcategory && !configured.subcategories.some(s=>(s.label ?? s)===t.subcategory)){
     configured.subcategories.push({
      id:'sub-'+_recHex_(JSON.stringify([configured.id,t.subcategory])).slice(0,40),
      label:t.subcategory,active:false,sense:'both',order:0
     });
    }
   }
   return _recFinanceAppend_(body,state,{kind:'catalog',categories:_recCompleteCatalog_(categories,state.activityList,true),input},context);
  }
  const writing=body.action==='finance.write';
  const existing=writing && state.rows.find(r=>r[0]===body.requestId);
  const input=body.transaction && _recFinanceInput_(body.transaction);
  // Un reçu existant reste utilisable même après évolution du catalogue ou du référentiel.
  if(existing){
   const prior=JSON.parse(existing[1]);
   if(prior.kind==='transaction' && typeof prior.input==='string'){
    if(prior.input!==input)throw Error('IDEMPOTENCY_CONFLICT');
    return _recFinanceAppend_(body,state,prior,context);
   }
   if(prior.kind!=='transaction')throw Error('IDEMPOTENCY_CONFLICT');
   // Compatibilité avec les écritures antérieures à la projection V2 des baux.
   const transaction=RecFinance.transaction(body.transaction,state.categories,_recReference_(context).units.map(u=>({...u,siteId:'depot'})),state.activityList,sites,true);
   return _recFinanceAppend_(body,state,{kind:'transaction',transaction},context);
  }
  const draft=body.transaction;
  const category=state.categories.find(c=>c.id===draft?.category);
  const activity=state.activityList.find(a=>a.id===draft?.activity);
  const behavior=category && RecFinance.behavior(category);
  const units=activity?.rental && behavior?_recFinanceRentals_(ref.state,context):[];
  const refund=behavior==='deposit' && draft.direction==='out';
  const eligible=units.filter(u=>!ReferentielV2.unavailable({...u,actif:u.actif!==false}) || refund);
  const allowLegacySiteless=body.multisite===undefined &&
    PropertiesService.getScriptProperties().getProperty('REC_LEGACY_SITELESS_CHARGES')==='1';
  const transaction=RecFinance.transaction(draft,state.categories,eligible,state.activityList,sites,allowLegacySiteless);
  const siteOf=t=>t.siteId ?? state.activityList.find(a=>a.id===t.activity)?.siteId;
  const stableBienId=id=>id && !id.startsWith('legacy-depot-');
  if(behavior==='rent' && state.transactions.some(t=>t.period &&
   siteOf(t)===siteOf(transaction) && (stableBienId(t.bienId) && stableBienId(transaction.bienId)?t.bienId===transaction.bienId:t.unit===transaction.unit) &&
   t.period===transaction.period && t.operationDate===transaction.operationDate &&
   t.amount===transaction.amount && t.payment===transaction.payment && t.description===transaction.description && t.subcategory===transaction.subcategory &&
   (t.bailId && transaction.bailId?t.bailId===transaction.bailId:t.tenant===transaction.tenant)))throw Error('DUPLICATE_RENT');
  const previewHash=_recHex_(JSON.stringify({revision:state.revision,referenceRevision:ref.revision,transaction}));
  if(body.action==='finance.preview')return {ok:true,environment:'REC',testOnly:true,revision:state.revision,transaction,previewHash};
  if(!writing)throw Error('FORBIDDEN');
  if(body.expectedRevision!==state.revision)throw Error('STALE_REVISION');
  if(previewHash!==body.previewHash)throw Error('PREVIEW_CHANGED');
  return _recFinanceAppend_(body,state,{kind:'transaction',transaction,input},context);
 }finally{if(lock)lock.releaseLock();}
}
function _recFinanceAppend_(body,state,event,context){
 if(typeof body.requestId!=='string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{7,99}$/.test(body.requestId))throw Error('INVALID_REQUEST');
 const serialized=JSON.stringify(event);if(serialized.length>40000)throw Error('COMMIT_TOO_LARGE');
 const existing=state.rows.find(r=>r[0]===body.requestId);
 if(existing){if(existing[1]!==serialized)throw Error('IDEMPOTENCY_CONFLICT');return {ok:true,revision:state.revision,replayed:true,testOnly:true};}
 if(body.expectedRevision!==state.revision)throw Error('STALE_REVISION');
 const sheet=state.sheet || _recFinanceState_(true,context).sheet;
 context.checkTarget();
 sheet.appendRow([body.requestId,serialized,new Date().toISOString(),_recVerifiedActor_.email]);
 return {ok:true,revision:state.revision+1,replayed:false,testOnly:true};
}
