let user=null,csrf=null,enabled=false;
let referenceFrameObserver=null;
function disconnectReferenceFrame(){referenceFrameObserver?.disconnect();referenceFrameObserver=null;}
function expandReferenceFrame(frame){
 const doc=frame.contentDocument;
 if(!doc?.body)return;
 disconnectReferenceFrame();
 const update=()=>{
  if(!frame.isConnected)return;
  const height=Math.ceil(Math.max(doc.body.scrollHeight,doc.documentElement.scrollHeight));
  if(height>0 && frame.style.height!==height+'px')frame.style.height=height+'px';
 };
 const observer=new ResizeObserver(update);
 referenceFrameObserver=observer;
 observer.observe(doc.body);observer.observe(doc.documentElement);
 update();
}
const $=id=>document.getElementById(id),view=$('view');
const labels={admin:'Administrateur',manager:'Gestionnaire',reader:'Lecteur'};
const messages={AUTH_FAILED:'Identifiant ou mot de passe incorrect.',LOGIN_RATE_LIMIT:'Trop de tentatives. Réessayez après 15 minutes.',SESSION_REQUIRED:'Session expirée ou révoquée. Reconnectez-vous.',REC_BACKEND_DISABLED:'Le stockage REC est désactivé. Aucune donnée Google n’est accessible.',PRIVATE_INITIALIZATION_REQUIRED:'Initialisation privée requise.',FORBIDDEN:'Action non autorisée.',BOOTSTRAP_RATE_UNAVAILABLE:'Initialisation REC indisponible (limitation des tentatives). Aucun compte créé.',BOOTSTRAP_TOKEN_CHECK_FAILED:'Initialisation REC indisponible (contrôle privé). Aucun compte créé.',BOOTSTRAP_CRYPTO_UNAVAILABLE:'Initialisation REC indisponible (calcul du mot de passe). Aucun compte créé.',BOOTSTRAP_STORAGE_UNAVAILABLE:'Initialisation REC indisponible (stockage du compte). Vérifiez l’état avant toute nouvelle tentative.',REC_BACKEND_CONFIGURATION_INVALID:'Configuration de connexion REC incomplète. Code REC_BACKEND_CONFIGURATION_INVALID.',REC_GATEWAY_CONNECTION_FAILED:'Connexion Apps Script refusée. Code REC_GATEWAY_CONNECTION_FAILED.',REC_GATEWAY_REDIRECT_REFUSED:'Redirection Apps Script inattendue. Code REC_GATEWAY_REDIRECT_REFUSED.',REC_GATEWAY_SIGNATURE_INVALID:'Réponse Apps Script non authentifiée. Code REC_GATEWAY_SIGNATURE_INVALID.',REC_GATEWAY_NONCE_INVALID:'Réponse Apps Script non correspondante. Code REC_GATEWAY_NONCE_INVALID.',REC_GATEWAY_TARGET_INVALID:'Réponse Apps Script ou environnement REC non conforme. Code REC_GATEWAY_TARGET_INVALID.',REC_GATEWAY_UNAVAILABLE:'Connexion au stockage REC indisponible. Code REC_GATEWAY_UNAVAILABLE.',REC_REQUEST_FAILED:'La requête REC a échoué. Aucun résultat n’est présumé enregistré.'};
for(const code of ['REC_GATEWAY_REDIRECT_INVALID','REC_GATEWAY_FETCH_FAILED','REC_GATEWAY_SIGNING_FAILED','REC_GATEWAY_INVALID_JSON','REC_GATEWAY_INVALID_ENVELOPE'])messages[code]='Liaison Apps Script non disponible ('+code+'). Aucune écriture présumée.';
messages.REC_GATEWAY_POST_FAILED='Appel initial à Google Apps Script indisponible (REC_GATEWAY_POST_FAILED). Aucun nouvel essai automatique.';
messages.REC_GATEWAY_REDIRECT_FETCH_FAILED='Réponse redirigée par Google indisponible (REC_GATEWAY_REDIRECT_FETCH_FAILED). Aucun nouvel essai automatique.';
function notice(text=''){ $('notice').textContent=text; }
function node(tag,text,parent,attrs={}){const e=document.createElement(tag);if(text!==null)e.textContent=text;for(const[k,v]of Object.entries(attrs))e.setAttribute(k,v);parent?.append(e);return e;}
function field(form,name,label,type='text',options){const l=node('label',label,form);const e=node(options?'select':'input',null,l,{name});if(options)for(const[value,text]of options)node('option',text,e,{value});else e.type=type;e.required=true;return e;}
const freshness={'finance.read':15000,'v2.read':60000,'rec.reference':60000};
const reads=new Map(), readGenerations=new Map(), snapshots=new WeakMap();
let sessionEpoch=0, sessionDeadline=0, sessionTimer, sessionCheck, loggingOut=false;
const obsolete=()=>Object.assign(Error('La vue a changé. Actualisez les données.'),{code:'OBSOLETE_READ'});
const financialGroup=body=>body.source==='v1'?'finance.v1':'finance.v2';
const readGroup=body=>body.action==='finance.read'?financialGroup(body):body.action;
const readGeneration=group=>readGenerations.get(group) ?? 0;
const financeV2={action:'finance.read',multisite:true};
const referenceV2={action:'v2.read'};
const legacyReference={action:'rec.reference'};
function invalidateReads(...groups){
 for(const group of groups)readGenerations.set(group,readGeneration(group)+1);
 for(const [key,entry] of reads)if(groups.includes(entry.group))reads.delete(key);
}
function clearReads(){invalidateReads('finance.v1','finance.v2','v2.read','rec.reference');}
function setSession(next,deadline=0){
 sessionEpoch++;
 clearReads();sessionCheck=null;clearTimeout(sessionTimer);
 user=next?.user ?? null;csrf=next?.csrf ?? null;enabled=next?.backendEnabled ?? false;
 sessionDeadline=deadline;
 if(user && deadline){
  const epoch=sessionEpoch;
  sessionTimer=setTimeout(()=>{if(epoch===sessionEpoch){setSession(null);render();}},Math.max(0,deadline-Date.now()));
 }
}
async function request(path,body){
 const epoch=sessionEpoch;
 if(loggingOut && path!=='logout')throw obsolete();
 const r=await fetch('/local/'+path,{method:body?'POST':'GET',credentials:'same-origin',headers:body?{'Content-Type':'application/json','X-REC-CSRF':csrf || ''}:{},...(body?{body:JSON.stringify(body)}:{})});
 if(epoch!==sessionEpoch)throw obsolete();
 if(r.status===401 || r.status===403)clearReads();
 const data=await r.json();
 if(epoch!==sessionEpoch)throw obsolete();
 if(!r.ok || !data.ok){
  if(data.error==='SESSION_REQUIRED'){setSession(null);render();}
  else if(['FORBIDDEN','AUTH_FAILED'].includes(data.error))clearReads();
  throw Object.assign(Error(messages[data.error] || 'Contrôle REC refusé ('+(data.error || 'CONNECTION_FAILED')+').'),{code:data.error});
 }
 return data;
}
function verifyCachedSession(){
 // A cookie can be replaced in another tab. The local check never calls Apps Script.
 if(sessionCheck)return sessionCheck;
 const check=request('session').then(result=>{
  if(result.user?.id!==user?.id || result.user?.role!==user?.role || result.csrf!==csrf || result.backendEnabled!==enabled){
   setSession(result);render();throw obsolete();
  }
 }).catch(error=>{if(error.code!=='OBSOLETE_READ')clearReads();throw error;});
 sessionCheck=check;
 const cleanup=()=>{if(sessionCheck===check)sessionCheck=null;};
 check.then(cleanup,cleanup);
 return check;
}
async function read(body,{force=false}={}){
 if(!Object.hasOwn(freshness,body.action))throw Error('Lecture non réutilisable.');
 const group=readGroup(body);
 const epoch=sessionEpoch;
 if(force)invalidateReads(group);
 if(!user || loggingOut || sessionDeadline && Date.now()>=sessionDeadline)throw obsolete();
 const key=JSON.stringify([location.origin,'REC',epoch,user.id,user.role,Object.entries(body).sort(([a],[b])=>a.localeCompare(b))]);
 let entry=reads.get(key);
 if(entry?.value && entry.expires>Date.now()){
  await verifyCachedSession();
  if(epoch!==sessionEpoch || reads.get(key)!==entry || loggingOut || (sessionDeadline && Date.now()>=sessionDeadline))throw obsolete();
  if(entry.expires>Date.now())return entry.value;
 }
 if(entry?.pending)return entry.pending;
 entry={group,generation:readGeneration(group)};
 reads.set(key,entry);
 entry.pending=request('api',body).then(value=>{
  if(epoch!==sessionEpoch || reads.get(key)!==entry)throw obsolete();
  snapshots.set(value,{group,generation:entry.generation,epoch});
  entry.value=value;entry.expires=Date.now()+freshness[body.action];entry.pending=null;
  return value;
 }).catch(error=>{
  if(reads.get(key)===entry)reads.delete(key);
  throw error;
 });
 return entry.pending;
}
function requireCurrent(snapshot){
 const proof=snapshots.get(snapshot);
 if(!proof || proof.epoch!==sessionEpoch || proof.generation!==readGeneration(proof.group))throw Object.assign(Error('Les données ont changé. Actualisez la vue avant de continuer.'),{code:'STALE_VIEW'});
}
const affectedReads={
 'v2.write':['v2.read','finance.v1','finance.v2'],
 'v2.import':['v2.read','finance.v1','finance.v2'],
 'finance.configure':['finance.v1','finance.v2'],
 'finance.write':['finance.v2']
};
async function api(body){
 const result=await request('api',body);
 const affected=Object.hasOwn(affectedReads,body.action) && affectedReads[body.action];
 if(affected){
  invalidateReads(...affected);
  if(!Number.isSafeInteger(result.revision) || result.revision<0)throw Error('Confirmation incomplète. Vérifiez le résultat avant de réessayer.');
 }
 return result;
}
async function run(fn,parent){
 notice();
 try{await fn();}catch(e){if(e.code!=='OBSOLETE_READ' && (!parent || parent.isConnected))notice(e.message || 'Connexion indisponible.');}
}
function refreshControl(parent,load){
 const status=node('p','',parent,{role:'status'});
 status.hidden=true;
 const button=action(parent,'Actualiser',()=>refresh(true));
 let generation=0;
 async function refresh(force=false,saved=false){
  if(!parent.isConnected)return;
  const current=++generation;
  status.hidden=false;status.textContent='Actualisation…';
  button.disabled=true;
  try{
   await load(force);
   if(current===generation)status.hidden=true;
  }catch(error){
   if(current===generation && parent.isConnected)status.textContent=saved?
    'Modification enregistrée. L’actualisation des données a échoué. Veuillez actualiser la vue.':
    (error.message || 'Actualisation indisponible.');
  }finally{if(current===generation)button.disabled=false;}
 }
 return refresh;
}
function formSubmit(form,fn){form.addEventListener('submit',e=>{e.preventDefault();const button=form.querySelector('button[type="submit"]') || form.querySelector('button');if(button?.disabled)return;if(button)button.disabled=true;run(async()=>{try{await fn();}finally{if(button)button.disabled=false;}});});}
function render(){ $('login').hidden=!!user;$('workspace').hidden=!user;if(!user){disconnectReferenceFrame();view.replaceChildren();csrf=null;$('identity').textContent='';return;} $('bootstrap').hidden=true;$('identity').textContent=user.username+' — '+labels[user.role];for(const b of $('nav').querySelectorAll('[data-view]'))b.hidden=b.dataset.view==='entry'?user.role==='reader':b.dataset.view==='settings'?user.role!=='admin':false;show('summary');}
function table(parent,head,rows){const wrap=node('div',null,parent,{class:'scroll'}),t=node('table',null,wrap),h=node('tr',null,node('thead',null,t));head.forEach(x=>node('th',x,h));const b=node('tbody',null,t);rows.forEach(row=>{const tr=node('tr',null,b);row.forEach(x=>{const cell=node('td',x instanceof Node?null:String(x ?? ''),tr);if(x instanceof Node)cell.append(x);});});}
const payments=[['cash','Espèces'],['bank','Virement'],['card','Carte'],['cheque','Chèque']];
const directions=[['in','Entrée'],['out','Sortie']];
const money=new Intl.NumberFormat('fr-FR',{maximumFractionDigits:2});
const financeMessages={
 INVALID_FINANCE:'Vérifiez la date, le montant et les champs de l’opération.',
 INVALID_REFERENCE:'Le logement ou le bail ne correspond plus. Vérifiez le référentiel.',
 INVALID_CATALOG:'Vérifiez les libellés et les sous-catégories du catalogue.',
 DUPLICATE_RENT:'Un loyer identique est déjà enregistré pour ce logement, ce locataire et cette période.',
 STALE_REVISION:'Les données ont changé. Actualisez avant de recommencer.',
 PREVIEW_CHANGED:'Le référentiel a changé. Refaites la prévisualisation.',
 IDEMPOTENCY_CONFLICT:'Cette demande correspond à un enregistrement différent. Vérifiez la synthèse.',
 COMMIT_TOO_LARGE:'La saisie dépasse la taille maximale autorisée.'
};
Object.assign(messages,financeMessages,{
 INVALID_SITE:'Choisissez un site actif et vérifiez que son nom est unique.',
 SITE_IN_USE:'Ce bien possède une référence locative ou financière. Son site est verrouillé.',
 INVALID_LOGEMENT:'Vérifiez le numéro du bien et son unicité sur ce site.',
 INACTIVE_ENTITY:'Ce bien ou cette personne ne permet pas une nouvelle location.',
 ACTIVE_LEASE_CONFLICT:'La disponibilité est incompatible avec une location existante.',
 OVERLAPPING_BAILS:'Ce bien est déjà loué sur une partie de la période.',
 INVALID_INTERVAL:'La date de départ doit suivre la date d’arrivée.',
 INVALID_FINANCIAL_START:'Le début du suivi financier doit se situer dans la période de location.',
 INVALID_RENT_EFFECT:'Choisissez une date d’effet à partir d’aujourd’hui et après la dernière révision.',
 RENT_OUTSIDE_BAIL:'Vérifiez que les dates de loyer restent dans la période du bail.',
 DUPLICATE_TENANT:'Cette personne existe déjà dans le référentiel.'
});
function setOptions(select,options,{blank}={}){
 const previous=select.value;
 select.replaceChildren();
 if(blank)node('option',blank,select,{value:''});
 for(const [value,label] of options)node('option',label,select,{value});
 if([...select.options].some(o=>o.value===previous))select.value=previous;
}
function toggle(control,visible){
 control.parentElement.hidden=!visible;
 control.disabled=!visible;
}
const localDate=()=>new Date().toLocaleDateString('sv-SE');
function summary(parent){
 node('h2','Synthèse REC',parent);

 if(!enabled){node('p',messages.REC_BACKEND_DISABLED,parent);return;}
 run(async()=>{
  const source=field(parent,'source','Source','text',[['v2','Transactions TEST REC'],['v1','Transactions historiques réelles']]);
  const content=node('div',null,parent);
  let generation=0;
  const reload=refreshControl(parent,load);
  async function load(force=false){
  const current=++generation, requested=source.value;
  const data=await read({...financeV2,...(requested==='v1'?{source:'v1'}:{})},{force}).catch(error=>{
   if(current===generation)throw error;
  });
  if(current!==generation || !parent.isConnected)return;
  const previous=content.querySelector('form');
  content.replaceChildren();
  const filters=node('form',null,content,{class:'finance-filters'});
  filters.onsubmit=e=>e.preventDefault();
  const activity=field(filters,'filterActivity','Activité','text',[['','Toutes'],...data.activities.map(a=>[a.id,a.label])]);
  const site=field(filters,'filterSite','Site','text',siteOptions(data.sites,true));
  const direction=field(filters,'filterDirection','Sens','text',[['','Tous'],...directions]);
  const period=field(filters,'filterPeriod','Mois de l’opération','month');
  period.required=false;
  const results=node('article',null,content);
  function refresh(){
   const transactions=data.transactions.filter(t=>(!activity.value || t.activity===activity.value) &&
    (!site.value || site.value===(t.siteId ?? t.siteStatus ?? 'unknown')) && (!direction.value || t.direction===direction.value) && (!period.value || t.operationDate.startsWith(period.value+'-')));
   const total=direction=>transactions.reduce((s,t)=>s+(t.direction===direction && Number.isFinite(t.amount)?Math.round(t.amount*100):0),0);
   results.replaceChildren();
   node('p',`Entrées : ${money.format(total('in')/100)} DA · Sorties : ${money.format(total('out')/100)} DA · Solde : ${money.format((total('in')-total('out'))/100)} DA`,results);
   if(!transactions.length){node('p','Aucune opération pour ces filtres.',results);return;}
   table(results,['Site','Date','Sens','Activité','Catégorie','Description','Montant (DA)'],transactions.slice().reverse().map(t=>[
    t.siteId?siteName(data.sites,t.siteId):t.siteStatus==='none'?'Sans site':'Site non déterminé',t.operationDate,directions.find(([id])=>id===t.direction)?.[1],data.activities.find(a=>a.id===t.activity)?.label,
    [t.categoryLabel || data.categories?.find(c=>c.id===t.category)?.label || t.category,t.subcategory].filter(Boolean).join(' / '),
    [t.unit,t.tenant,t.period,t.description].filter(Boolean).join(' · '),Number.isFinite(t.amount)?money.format(t.amount):'—'
   ]));
  }
  for(const control of filters.elements){
   const value=previous?.elements.namedItem(control.name)?.value;
   if(value && (control.tagName!=='SELECT' || [...control.options].some(o=>o.value===value)))control.value=value;
  }
  filters.addEventListener('input',refresh);
  refresh();
  }
  source.onchange=()=>{content.replaceChildren();return reload();};
  await reload();
 });
}
function entry(parent){
 node('h2','Saisie — TEST REC',parent);
 if(!enabled){node('p',messages.REC_BACKEND_DISABLED,parent);return;}
 run(async()=>{
  let data=await read(financeV2);
  if(!parent.isConnected)return;
  let rentals=data.rentals ?? (await read(legacyReference)).units;
  if(!parent.isConnected)return;
  const f=node('form',null,parent),fields=node('fieldset',null,f,{class:'finance-fields'});
  const direction=field(fields,'direction','Sens de l’opération','text',directions);
  const activity=field(fields,'activity','Activité','text',data.activities.map(a=>[a.id,a.label]));
  const site=field(fields,'siteId','Site','text',[]);
  const category=field(fields,'category','Catégorie','text',[]);
  const sub=field(fields,'subcategory','Sous-catégorie','text',[]);
  const unit=field(fields,data.sites?'bienId':'unit','Bien','text',[]);
  const tenant=field(fields,'bailId','Locataire','text',[]);
  const period=field(fields,'period','Période du loyer','month');
  const date=field(fields,'operationDate','Date de l’opération','date');date.value=localDate();
  const payment=field(fields,'payment','Mode de paiement','text',payments);
  const description=field(fields,'description','Description');description.required=false;description.maxLength=300;
  const amount=field(fields,'amount','Montant (DA)','number');amount.min='.01';amount.max='100000000';amount.step='.01';
  const submit=node('button','Prévisualiser',fields,{type:'submit'});
  const preview=node('article',null,parent);preview.hidden=true;
  let candidates=[],pending=null,version=0,writing=false;
  const currentCategory=()=>data.categories.find(c=>c.id===category.value);
  const behavior=()=>currentCategory()?.behavior || ({loyer:'rent',caution:'deposit'})[category.value];
  const selectionKey=u=>data.sites?u.bienId:u.num;
  function showTenant(){
   const matches=candidates.filter(u=>selectionKey(u)===unit.value);
   setOptions(tenant,matches.map(u=>[u.bailId || 'legacy',u.locataire+(matches.length>1 && u.depart?' — sortie '+u.depart:'')]),
    matches.length===1?{}:{blank:'Choisir un locataire'});
   const u=matches.find(u=>(u.bailId || 'legacy')===tenant.value);
   const suggested=behavior()==='rent'?(u?.loyers?.find(l=>!l.effet || l.effet<=date.value)?.montant ?? u?.loyer):u?.caution;
   amount.value=suggested>0?String(suggested):'';
  }
  function showRentals(){
   const rent=behavior()==='rent',caution=behavior()==='deposit',refund=caution && direction.value==='out';
   for(const control of [unit,tenant])toggle(control,rent || caution);
   toggle(period,rent);
   if(!rent && !caution)return;
   candidates=rentals.filter(u=>u.locataire && (!data.sites || u.siteId===site.value) && (u.actif!==false && !['travaux','construction','indisponible'].includes(u.disponibilite) || refund) &&
    (!u.arrivee || u.arrivee<=date.value) && (!u.depart || date.value<u.depart || refund));
   setOptions(unit,[...new Map(candidates.map(u=>[selectionKey(u),u.num+' — '+u.type]))].sort(([a],[b])=>a.localeCompare(b)),
    {blank:'Choisir un bien'});
   showTenant();
  }
  let eligibleSubs=[];
  const permits=(sense)=>!sense || sense==='both' || sense===direction.value;
  function showCategory(){
   const c=data.categories.find(c=>c.id===category.value);
   eligibleSubs=(c?.subcategories ?? []).filter(s=>typeof s==='string' || s.active && permits(s.sense)).sort((a,b)=>(a.order ?? 0)-(b.order ?? 0));
   setOptions(sub,eligibleSubs.map(s=>typeof s==='string'?[s,s]:[s.id,s.label]),{blank:'Choisir une sous-catégorie'});
   toggle(sub,Boolean(c?.subcategories.length));
   amount.value='';
   submit.disabled=!c || Boolean(c.subcategories.length && !eligibleSubs.length);
   showRentals();
  }
  function showActivity(){
   const a=data.activities.find(a=>a.id===activity.value);
   const options=(data.sites ?? []).filter(s=>s.actif).map(s=>[s.id,s.nom]);
   toggle(site,Boolean(data.sites));
   if(a?.siteId){setOptions(site,[[a.siteId,siteName(data.sites,a.siteId)]]);site.value=a.siteId;site.disabled=true;}
   else{setOptions(site,options,{blank:a?.siteRequired?'Choisir un site':'Sans site'});site.required=Boolean(a?.siteRequired);}
   setOptions(category,data.categories.filter(c=>c.activity===activity.value && c.active!==false && permits(c.sense) &&
    ((c.behavior || c.id)!=='rent' && c.id!=='loyer' || direction.value==='in')).sort((a,b)=>(a.order ?? 0)-(b.order ?? 0))
    .map(c=>[c.id,c.label]),{blank:'Choisir une catégorie'});
   showCategory();
  }
  direction.onchange=activity.onchange=showActivity;
  category.onchange=showCategory;
  site.onchange=showRentals;
  unit.onchange=tenant.onchange=showTenant;
  date.onchange=showRentals;
  showActivity();
  function invalidate(){version++;pending=null;preview.replaceChildren();preview.hidden=true;}
  refreshControl(parent,async force=>{
   if(writing)return;
   invalidate();
   const next=await read(financeV2,{force});
   const nextRentals=next.rentals ?? (await read(legacyReference,{force})).units;
   if(!parent.isConnected)return;
   data=next;rentals=nextRentals;
   setOptions(activity,data.activities.map(a=>[a.id,a.label]));
   showActivity();
  });
  f.addEventListener('input',invalidate);
  f.addEventListener('change',invalidate);
  formSubmit(f,async()=>{
   if(writing || pending || !category.value)return;
   requireCurrent(data);
   const current=version,transaction=Object.fromEntries(new FormData(f));
   transaction.amount=Number(transaction.amount);
   if(data.sites)transaction.siteId=site.value;
   if(eligibleSubs.some(s=>typeof s!=='string' && s.id===transaction.subcategory)){
    transaction.subcategoryId=transaction.subcategory;delete transaction.subcategory;
   }
   if(transaction.bailId==='legacy')delete transaction.bailId;
   const result=await api({action:'finance.preview',multisite:true,transaction});
   if(current!==version || !parent.isConnected)return;
   requireCurrent(data);
   pending={action:'finance.write',multisite:true,transaction,expectedRevision:result.revision,previewHash:result.previewHash,requestId:crypto.randomUUID()};
   preview.replaceChildren();preview.hidden=false;
   node('h3','Prévisualisation — TEST REC',preview);
   const t=result.transaction;
   table(preview,['Champ','Valeur'],[
    ['Sens',directions.find(([id])=>id===t.direction)?.[1]],['Activité',data.activities.find(a=>a.id===t.activity)?.label],
    ['Site',t.siteId && siteName(data.sites,t.siteId)],['Catégorie',category.selectedOptions[0].textContent],['Sous-catégorie',t.subcategory],['Bien',t.unit],['Locataire',t.tenant],
    ['Période',t.period],['Date',t.operationDate],['Mode de paiement',payments.find(([id])=>id===t.payment)?.[1]],
    ['Description',t.description],['Montant',money.format(t.amount)+' DA']
   ].filter(([,value])=>value));
   const confirm=node('button','Confirmer l’enregistrement de TEST',preview,{type:'button'});
   confirm.onclick=()=>{
    if(!pending || writing)return;
    writing=true;fields.disabled=true;confirm.disabled=true;
    run(async()=>{
     try{
      requireCurrent(data);
      await api(pending);
      pending=null;
      if(parent.isConnected){show('summary');notice('Opération de test enregistrée.');}
     }catch(e){
      if(['STALE_REVISION','PREVIEW_CHANGED','DUPLICATE_RENT','OBSOLETE_READ','STALE_VIEW'].includes(e.code))invalidate();
      else confirm.disabled=false;
      throw e;
     }finally{writing=false;fields.disabled=false;}
    },parent);
   };
  });
 },parent);
}
function action(parent,label,fn,attrs={}){
 const b=node('button',label,parent,{type:'button',...attrs});b.onclick=fn;return b;
}
const siteName=(sites,id)=>(sites ?? []).find(s=>s.id===id)?.nom ?? id ?? 'Site non déterminé';
const siteOptions=(sites,financial=false)=>[['','Tous'],...(sites ?? []).map(s=>[s.id,s.nom]),
 ...(financial?[['none','Sans site'],['unknown','Site non déterminé']]:[])];
function editDialog(title,build,save,confirmLabel='Enregistrer'){
 const dialog=node('dialog',null,view);
 dialog.addEventListener('close',()=>dialog.remove(),{once:true});
 node('h3',title,dialog);
 const form=node('form',null,dialog);
 const read=build(form);
 const status=node('p','',form,{role:'alert'});
 const submit=save?node('button',confirmLabel,form,{type:'submit'}):null;
 const cancel=action(form,save?'Annuler':'Fermer',()=>dialog.close());
 let attempt=null;
 if(save)form.addEventListener('submit',async e=>{
  e.preventDefault();
  if(submit.disabled)return;
  status.textContent='';
  submit.disabled=cancel.disabled=true;
  const guard=e=>e.preventDefault();
  dialog.addEventListener('cancel',guard);
  try{
   const data=read(), key=JSON.stringify(data);
   if(attempt?.key!==key)attempt={key,requestId:crypto.randomUUID()};
   const afterSave=await save(data,attempt.requestId);
   if(!dialog.isConnected)return;
   dialog.close();
   if(afterSave){
    notice('Modification enregistrée.');
    void afterSave();
   }
  }catch(e){status.textContent=e.message;}
  finally{submit.disabled=cancel.disabled=false;dialog.removeEventListener('cancel',guard);}
 });
 dialog.showModal();
}
const yesNo=[['true','Actif'],['false','Inactif']];
const senses=[['both','Entrée et sortie'],...directions];
function input(form,name,label,value='',type='text',options,optional=false){
 const control=field(form,name,label,type,options);control.value=value ?? '';control.required=!optional;return control;
}
function numeric(form,name,label,value,optional=false){
 const control=input(form,name,label,value,'number',null,optional);control.min='0';control.step='.01';return control;
}
function configureCategories(parent){
 const content=node('div',null,parent);
 const reload=refreshControl(parent,load);
 async function load(force=false){
   const data=await read(financeV2,{force});
   if(!parent.isConnected)return;
   const previous=[...content.querySelectorAll('details[open]')].map(e=>e.dataset.branch);
   content.replaceChildren();
   const persist=async (change,requestId)=>{
    requireCurrent(data);
    await api({action:'finance.configure',...change,requestId,expectedRevision:data.revision});
    return ()=>reload(false,true);
   };
   const categoryEdit=(activity,c)=>editDialog(c?'Modifier la catégorie':'Ajouter une catégorie',form=>{
    const label=input(form,'label','Libellé',c?.label);label.maxLength=80;
    const sense=input(form,'sense','Sens autorisé',c?.sense ?? 'both','text',senses);
    const order=input(form,'order','Ordre',c?.order ?? 0,'number');
    const behavior=activity.rental?input(form,'behavior','Comportement locatif',c?.behavior || ({loyer:'rent',caution:'deposit'})[c?.id] || '',
     'text',[['','Aucun'],['rent','Loyer'],['deposit','Caution']],true):null;
    if(behavior && ['loyer','caution'].includes(c?.id))behavior.disabled=true;
    const id=c?.id || 'cat-'+crypto.randomUUID();
    return ()=>({category:{...c,id,activity:activity.id,label:label.value,active:c?.active!==false,sense:sense.value,order:Number(order.value),
     behavior:behavior?.value || '',subcategories:c?.subcategories ?? []}});
   },persist);
   const subEdit=(c,sub)=>editDialog(sub?'Modifier la sous-catégorie':'Ajouter une sous-catégorie',form=>{
    const existing=typeof sub==='string'?{label:sub}:sub;
    const label=input(form,'label','Libellé',existing?.label);label.maxLength=80;
    const sense=input(form,'sense','Sens autorisé',existing?.sense ?? 'both','text',senses);
    const order=input(form,'order','Ordre',existing?.order ?? 0,'number');
    const id=existing?.id || 'sub-'+crypto.randomUUID();
    return ()=>({category:{...c,subcategories:[...c.subcategories.filter(s=>s!==sub),{id,label:label.value,
     legacyLabel:typeof sub==='string'?sub:existing?.legacyLabel,active:existing?.active!==false,sense:sense.value,order:Number(order.value)}]}});
   },persist);
   const toggleItem=(c,sub)=>editDialog((sub?.active===false || !sub && c.active===false?'Réactiver':'Désactiver')+' '+(sub?.label ?? sub ?? c.label),
    form=>{node('p','Confirmer le changement de disponibilité pour la saisie.',form);
     const id='sub-'+crypto.randomUUID();
     return ()=>({category:sub?{...c,subcategories:c.subcategories.map(s=>s!==sub?s:typeof s==='string'?
       {id,label:s,legacyLabel:s,active:false,sense:'both',order:0}:{...s,active:!s.active})}:{...c,active:c.active===false}});
    },persist);
   function activityEdit(a){
    editDialog(a?'Modifier l’activité locative':'Ajouter une activité locative',form=>{
     const label=input(form,'label','Libellé',a?.label);label.maxLength=80;
     const sites=(data.sites ?? []).filter(s=>s.actif || s.id===a?.siteId);
     const site=input(form,'site','Site',a?.siteId ?? sites[0]?.id,'text',sites.map(s=>[s.id,s.nom]));site.disabled=Boolean(a);
     const id=a?.id || 'act-'+crypto.randomUUID();
     return ()=>({activity:{id,label:label.value,siteId:site.value}});
    },persist);
   }
   action(content,'Ajouter une activité locative',()=>activityEdit());
   for(const a of data.activities){
    const branch=node('details',null,content,{'data-branch':a.id});branch.open=previous.includes(a.id);
    node('summary',a.label,branch);
    if(!['depot','headm-locatif','headm','charges','famille'].includes(a.id))action(branch,'Modifier l’activité',()=>activityEdit(a));
    action(branch,'Ajouter une catégorie',()=>categoryEdit(a));
    for(const c of data.categories.filter(c=>c.activity===a.id).sort((a,b)=>(a.order ?? 0)-(b.order ?? 0))){
     const children=node('details',null,branch,{'data-branch':c.id});children.open=previous.includes(c.id);
     node('summary',c.label+(c.active===false?' · Inactive':''),children);
     action(children,'✎',()=>categoryEdit(a,c),{'aria-label':'Modifier '+c.label});
     action(children,c.active===false?'Réactiver':'Désactiver',()=>toggleItem(c));
     action(children,'Ajouter une sous-catégorie',()=>subEdit(c));
     for(const sub of [...c.subcategories].sort((a,b)=>(a.order ?? 0)-(b.order ?? 0))){
      const label=sub.label ?? sub;
      const line=node('p',label+(sub.active===false?' · Inactive':''),children);
      action(line,'✎',()=>subEdit(c,sub),{'aria-label':'Modifier '+label});
      action(line,sub.active===false?'Réactiver':'Désactiver',()=>toggleItem(c,sub));
     }
    }
   }
  }
  void reload();
}
function configureSites(parent){
 const content=node('div',null,parent);
 const reload=refreshControl(parent,load);
 async function load(force=false){
  const data=await read(referenceV2,{force});
  if(!parent.isConnected)return;
  content.replaceChildren();
  const open=site=>editDialog(site?'Modifier le site':'Ajouter un site',form=>{
   const name=input(form,'nom','Nom du site',site?.nom);
   const active=input(form,'actif','État',String(site?.actif ?? true),'text',yesNo);
   return ()=>{
    if(site?.actif && active.value==='false' && !window.confirm('Désactiver ce site ? Son historique restera consultable.')){
     throw Error('Désactivation annulée.');
    }
    return {id:site?.id,nom:name.value,actif:active.value==='true'};
   };
  },async (values,requestId)=>{
   requireCurrent(data);
   await api({action:'v2.write',command:{action:'site',data:values},requestId,expectedRevision:data.revision});
   return ()=>reload(false,true);
  });
  action(content,'Ajouter un site',()=>open());
  table(content,['Site','État','Action'],data.state.sites.map(s=>[s.nom,s.actif?'Actif':'Inactif',
   action(null,'✎',()=>open(s),{'aria-label':'Modifier '+s.nom})]));
 }
 void reload();
}
function tabs(parent,items){
 const navigation=node('nav',null,parent,{class:'settings-tabs','aria-label':'Rubriques'});
 const body=node('section',null,parent);
 const buttons=items.map(([label,render],index)=>action(navigation,label,()=>open(index),{'aria-pressed':'false'}));
 function open(index){
  disconnectReferenceFrame();
  buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===index)));
  body.replaceChildren();items[index][1](node('section',null,body));
 }
 open(0);
}
function users(parent=view){const panel=node('article',null,parent);node('h3','Utilisateurs',panel);run(async()=>{const result=await request('users',{action:'list'});table(panel,['Identifiant','Rôle','Actif'],result.users.map(u=>[u.username,labels[u.role],u.active?'Oui':'Non']));});const f=node('form',null,panel);node('p','Pour modifier un compte, renseignez son identifiant existant. Toute modification révoque ses sessions.',f);field(f,'username','Identifiant');field(f,'role','Rôle','text',Object.entries(labels));const active=field(f,'active','État','text',[['true','Actif'],['false','Désactivé']]);const password=field(f,'password','Nouveau mot de passe (15 caractères minimum)','password');password.required=false;password.autocomplete='new-password';const current=field(f,'currentPassword','Votre mot de passe administrateur','password');current.autocomplete='current-password';node('button','Enregistrer le compte',f,{type:'submit'});formSubmit(f,async()=>{await request('users',{action:'save',...Object.fromEntries(new FormData(f)),active:active.value==='true'});f.reset();notice('Compte enregistré. Ses anciennes sessions sont révoquées.');});}
function settings(parent){
 node('h2','Paramétrage',parent);
 tabs(parent,[
  ['Catégories',body=>enabled?configureCategories(body):node('p',messages.REC_BACKEND_DISABLED,body)],
  ['Sites',body=>enabled?configureSites(body):node('p',messages.REC_BACKEND_DISABLED,body)],
  ['Utilisateurs',users]
 ]);
}
function properties(parent){
 node('h2','Biens et locataires',parent);
 tabs(parent,[['Gestion locative',body=>rentalView(body,false)],['Historique locataires',body=>rentalView(body,true)]]);
}
const todayAtParis=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Paris'});
const currentLease=(b,date)=> (!b.arrivee || b.arrivee<=date) && (!b.depart || date<b.depart);
const formatMoney=value=>value===undefined || value===null?'—':money.format(value)+' DA';
const availability={libre:'Disponible',construction:'En construction',travaux:'En travaux',indisponible:'Indisponible'};
function rentalView(parent,history){
 if(!enabled){node('p',messages.REC_BACKEND_DISABLED,parent);return;}
 const filters=node('form',null,parent,{class:'finance-filters'});
 const results=node('div',null,parent);
 run(async()=>{
  const statusLine=node('p','Chargement du référentiel…',results,{role:'status'});
  let ref;
  try{ref=await read(referenceV2);}
  finally{statusLine.remove();}
  if(!parent.isConnected)return;
  let state=ref.state;
  let legacy=null;
  const site=field(filters,'site','Site','text',siteOptions(state.sites));
  const query=history?field(filters,'query','Nom, prénom ou numéro du bien'):null;
  const status=history?field(filters,'status','Statut','text',[['','Tous'],['current','En cours'],['ended','Terminée'],['future','À venir']]):null;
  const type=history?field(filters,'type','Type','text',[['','Tous'],...[...new Set(state.logements.map(b=>b.type))].map(t=>[t,t])]):null;
  const unitFilter=history?field(filters,'unit','Bien','text',[]):null;
  const start=history?field(filters,'from','Période du','date'):null;
  const end=history?field(filters,'to','Période au','date'):null;
  filters.onsubmit=e=>e.preventDefault();
  const canWrite=()=>user?.role==='admin' && ref.canWrite;
  const unitSite=u=>u.siteId ?? null;
  const unitLabel=u=>siteName(state.sites,unitSite(u))+' / '+u.numero;
  const tenantLabel=t=>[t.prenom,t.nom].filter(Boolean).join(' ');
  const reload=refreshControl(parent,async force=>{
   const next=await read(referenceV2,{force});
   if(!parent.isConnected)return;
   ref=next;state=ref.state;
   setOptions(site,siteOptions(state.sites).slice(1),{blank:'Tous'});
   if(type)setOptions(type,[...new Set(state.logements.map(b=>b.type))].map(t=>[t,t]),{blank:'Tous'});
   refresh();
   parent.dispatchEvent(new Event('reference-updated'));
  });
  const saveFrom=base=>async (command,requestId)=>{
   requireCurrent(base);
   await api({action:'v2.write',command,requestId,expectedRevision:base.revision});
   return ()=>reload(false,true);
  };
  function editUnit(u,commercial=false,base=ref){
   editDialog(u?'Détail du bien':commercial?'Ajouter un local commercial':'Ajouter un appartement',form=>{
    const sites=state.sites.filter(s=>s.actif || u && s.id===unitSite(u));
    const s=input(form,'siteId','Site',u?unitSite(u):site.value || sites[0]?.id,'text',[['','Choisir un site'],...sites.map(s=>[s.id,s.nom])]);
    s.disabled=Boolean(u && state.baux.some(b=>b.logementId===u.id));
    const number=input(form,'numero','Numéro du bien',u?.numero);
    const configured=(ref.references?.types.filter(t=>t.actif).map(t=>t.label) ?? ['F1','F2','F3','F4','Local',...state.logements.map(l=>l.type)]);
    const types=[...new Set([...configured,u?.type].filter(t=>t && ((u?.type==='Local' || commercial)?t==='Local':t!=='Local')))];
    const local=u?.type==='Local' || commercial;
    const kind=local?input(form,'type','Type','Local','text',[['Local','Local']]):input(form,'type','Type',u?.type ?? 'F2');
    if(!local){
     kind.pattern='[Ff][1-9][0-9]*';kind.setAttribute('list','property-types');
     const choices=node('datalist',null,form,{id:'property-types'});
     for(const t of types)node('option',null,choices,{value:t});
    }
    const floors=[...new Set([...(ref.references?.etages.filter(t=>t.actif).map(t=>t.label) ?? []),u?.etage].filter(Boolean))];
    const floor=input(form,'etage','Étage',u?.etage,'text',[['','—'],...floors.map(f=>[f,f])],true);
    const available=input(form,'disponibilite','Disponibilité',u?.disponibilite ?? 'libre','text',Object.entries(availability));
    const active=input(form,'actif','État de la fiche',String(u?.actif ?? true),'text',yesNo);
    const rent=numeric(form,'loyerReference','Loyer de référence (DA)',u?.loyerReference,true);
    if(u){
     const lease=state.baux.find(b=>b.logementId===u.id && currentLease(b,todayAtParis()));
     const occupant=lease && state.locataires.find(t=>t.id===lease.locataireId);
     node('p',occupant?'Occupation actuelle · '+tenantLabel(occupant):'Aucune location en cours',form);
    }
    if(!canWrite())for(const e of form.elements)e.disabled=true;
    return ()=>({action:'logement',data:{id:u?.id,siteId:s.value || undefined,numero:number.value,type:kind.value,etage:floor.value,
     actif:active.value==='true',disponibilite:available.value,loyerReference:rent.value || null}});
   },canWrite()?saveFrom(base):null);
  }
  function editLease(b,mode='Informations',base=ref){
   const t=b && state.locataires.find(t=>t.id===b.locataireId);
   editDialog(b?'Location · '+tenantLabel(t):'Ajouter une location',form=>{
    if(b){
     form.oninput=()=>{form.dataset.dirty='true';};
     const navigation=node('nav',null,form,{class:'settings-tabs','aria-label':'Modification de la location'});
     for(const label of ['Informations','Loyer','Départ']){
      action(navigation,label,()=>{if(mode===label)return;if(form.dataset.dirty && !window.confirm('Abandonner les modifications de cet onglet ?'))return;form.closest('dialog').close();editLease(b,label,base);},{'aria-pressed':String(mode===label)});
     }
    }
    if(mode==='Loyer'){
     for(const l of state.loyers.filter(l=>l.bailId===b.id))node('p',formatMoney(l.montant)+' · '+(l.effet || 'Initial'),form);
     const price=numeric(form,'montant','Nouveau loyer (DA)');
     const effect=input(form,'effet','Date d’effet',todayAtParis(),'date');
     return ()=>({action:'loyer',data:{bailId:b.id,montant:price.value,effet:effect.value}});
    }
    if(mode==='Départ'){
     node('p','Enregistrer le départ clôture la location et conserve son historique.',form);
     const depart=input(form,'depart','Date de départ',b.depart ?? todayAtParis(),'date');
     return ()=>({action:'bail',data:{...b,depart:depart.value,statut:'termine',devise:undefined}});
    }
    const units=state.logements.filter(u=>b?u.id===b.logementId:u.actif && !['travaux','construction','indisponible'].includes(u.disponibilite) &&
     state.sites.some(s=>s.id===unitSite(u) && s.actif) && (!site.value || site.value===unitSite(u)));
    const unit=input(form,'logementId','Bien',b?.logementId ?? '','text',b?units.map(u=>[u.id,unitLabel(u)]):
     [['','Choisir un bien'],...units.map(u=>[u.id,unitLabel(u)])]);unit.disabled=Boolean(b);
    const tenant=b?null:input(form,'locataireId','Locataire','new','text',[['new','Nouvelle personne'],...state.locataires.filter(t=>!t.archive).map(t=>[t.id,tenantLabel(t)])]);
    const surname=input(form,'nom','Nom',t?.nom);
    const given=input(form,'prenom','Prénom',t?.prenom,'text',null,true);
    if(tenant)tenant.onchange=()=>{toggle(surname,tenant.value==='new');toggle(given,tenant.value==='new');};
    const arrival=input(form,'arrivee','Date réelle d’arrivée',b?.arrivee ?? todayAtParis(),'date',null,Boolean(b));
    const departure=input(form,'depart','Date de départ',b?.depart,'date',null,true);
    const follow=input(form,'suivi','Début du suivi financier fiable',b?.suiviFinancierDepuis,'date',null,true);
    const deposit=numeric(form,'caution','Caution contractuelle (DA)',b?.cautionPrevue,true);
    const rent=b?null:numeric(form,'loyer','Loyer applicable (DA)');
    return ()=>{
     const bail={id:b?.id,logementId:unit.value,locataireId:b?.locataireId ?? tenant.value,arrivee:arrival.value || null,depart:departure.value || null,
      suiviFinancierDepuis:follow.value || null,statut:b?.statut ?? 'actif',cautionPrevue:deposit.value || null,loyer:rent?.value};
     if(b)return {action:'informationsLocation',data:{locataire:{...t,nom:surname.value,prenom:given.value},bail}};
     return tenant.value==='new'?{action:'nouvelleLocation',data:{locataire:{nom:surname.value,prenom:given.value},bail}}:{action:'bail',data:bail};
    };
   },saveFrom(base),mode==='Départ'?'Confirmer le départ':'Enregistrer');
  }
  function detail(b,u,t,leases){
   editDialog('Location · '+tenantLabel(t),form=>{
    node('p',unitLabel(u)+' · '+u.type,form);
    node('p','Arrivée · '+(b.arrivee || 'Inconnue')+' | Départ · '+(b.depart || '—'),form);
    node('p','Caution contractuelle · '+formatMoney(b.cautionPrevue),form);
    node('p','Suivi financier fiable depuis · '+(b.suiviFinancierDepuis || 'Non déterminé'),form);
    table(form,['Date d’effet','Loyer'],leases.map(l=>[l.effet || 'Initial',formatMoney(l.montant)]));
    run(async()=>{
     const finance=await read(financeV2);
     if(!form.isConnected)return;
     const linked=finance.transactions.filter(tx=>tx.bailId===b.id);
     node('h4','Opérations associées · TEST REC',form);
     if(linked.length)table(form,['Date','Sens','Catégorie','Montant'],linked.map(tx=>[
      tx.operationDate,directions.find(([id])=>id===tx.direction)?.[1],finance.categories.find(c=>c.id===tx.category)?.label ?? tx.category,formatMoney(tx.amount)]));
     else node('p','Aucune opération reliée à cette location.',form);
    },form);
   });
  }
  function refresh(){
   const at=todayAtParis(), base=ref;
   const units=state.logements.filter(u=>!site.value || unitSite(u)===site.value);
   const unitsById=new Map(units.map(u=>[u.id,u]));
   const tenants=new Map(state.locataires.map(t=>[t.id,t]));
   const active=b=>currentLease(b,at);
   const rentals=state.baux.filter(b=>unitsById.has(b.logementId) && (history || active(b)));
   results.replaceChildren();
   if(history){
    setOptions(unitFilter,units.map(u=>[u.id,unitLabel(u)]),{blank:'Tous'});
    const phase=b=>active(b)?'current':b.arrivee && b.arrivee>at?'future':'ended';
    const term=query.value.trim().toLocaleLowerCase('fr');
    const rows=rentals.filter(b=>{
     const u=unitsById.get(b.logementId), t=tenants.get(b.locataireId);
     return (!status.value || phase(b)===status.value) && (!type.value || u.type===type.value) &&
      (!unitFilter.value || u.id===unitFilter.value) &&
      (!term || [t.nom,t.prenom,tenantLabel(t),[t.nom,t.prenom].filter(Boolean).join(' '),u.numero].some(v=>v?.toLocaleLowerCase('fr').includes(term))) &&
      (!start.value || !b.depart || b.depart>start.value) && (!end.value || !b.arrivee || b.arrivee<=end.value);
    }).map(b=>{
     const u=unitsById.get(b.logementId),t=tenants.get(b.locataireId), rents=state.loyers.filter(l=>l.bailId===b.id)
      .sort((a,b)=>(b.effet ?? '').localeCompare(a.effet ?? ''));
     const rent=phase(b)==='current'?rents.find(l=>!l.effet || l.effet<=at):rents[0];
     return [siteName(state.sites,unitSite(u)),tenantLabel(t),u.numero,u.type,b.arrivee,b.depart,formatMoney(rent?.montant),
      {current:'En cours',future:'À venir',ended:'Terminée'}[phase(b)],action(null,'Consulter',()=>detail(b,u,t,rents))];
    });
    table(results,['Site','Nom et prénom','Bien','Type','Arrivée','Départ','Loyer','Statut','Action'],rows);
    if(!rows.length)node('p','Aucune location pour ces filtres.',results);
    return;
   }
   const apartments=units.filter(u=>u.actif && u.type!=='Local'), shops=units.filter(u=>u.actif && u.type==='Local');
   const counts=node('p','',results,{class:'tenant-legend'});
   for(const [label,count] of [['Locataires',new Set(rentals.map(b=>b.locataireId)).size],['Appartements',apartments.length],['Locaux commerciaux',shops.length]])
    node('span',label+' · '+count,counts,{class:'tenant-count'});
   const tenantsPanel=node('article',null,results);
   node('h3','Locataires',tenantsPanel);
   if(canWrite())action(tenantsPanel,'Ajouter',()=>editLease(null,'Informations',base),{'aria-label':'Ajouter une location'});
   table(tenantsPanel,['Site','Nom','Prénom','Bien','Type','Loyer mensuel actuel','Caution contractuelle','Arrivée','Départ','Action'],rentals.map(b=>{
    const u=unitsById.get(b.logementId),t=tenants.get(b.locataireId);
    const rent=state.loyers.filter(l=>l.bailId===b.id && (!l.effet || l.effet<=at)).sort((a,b)=>(b.effet ?? '').localeCompare(a.effet ?? ''))[0];
    return [siteName(state.sites,unitSite(u)),t.nom,t.prenom,u.numero,u.type,formatMoney(rent?.montant),formatMoney(b.cautionPrevue),b.arrivee,b.depart,
     canWrite()?action(null,'✎',()=>editLease(b,'Informations',base),{'aria-label':'Modifier la location de '+tenantLabel(t)}):null];
   }));
   for(const [title,list,commercial] of [['Appartements',apartments,false],['Locaux commerciaux',shops,true]]){
    const panel=node('article',null,results);
    node('h3',title,panel);
    if(canWrite())action(panel,'Ajouter',()=>editUnit(null,commercial,base),{'aria-label':'Ajouter '+(commercial?'un local commercial':'un appartement')});
    table(panel,['Site','Bien','Type','Action'],list.map(u=>[siteName(state.sites,unitSite(u)),u.numero,u.type,
     action(null,canWrite()?'✎':'Consulter',()=>editUnit(u,false,base),{'aria-label':(canWrite()?'Modifier ':'Consulter ')+unitLabel(u)})]));
   }
  }
  filters.oninput=refresh;
  refresh();
  if(!history){
   const previous=node('details',null,parent,{class:'housing-current'});
   node('summary','Fiches Dépôt avant reprise',previous);
   node('p','Les compteurs couvrent le référentiel V2.',previous);
   const preview=node('div',null,previous);
   const renderLegacy=()=>{
    previous.hidden=Boolean(site.value && site.value!=='depot');
    if(!legacy)return;
    const covered=new Set(state.logements.filter(u=>u.siteId==='depot').map(u=>u.numero));
    const remaining=legacy.filter(u=>!covered.has(String(u.num).padStart(2,'0')));
    preview.replaceChildren();
    if(remaining.length)table(preview,['Site','Bien','Type','Locataire','Loyer'],remaining.map(u=>[siteName(state.sites,'depot'),u.num,u.type,u.locataire,formatMoney(u.loyer)]));
    else node('p','Aucune fiche Dépôt à reprendre.',preview);
   };
   const legacyReload=refreshControl(previous,async force=>{
    const {units}=await read(legacyReference,{force});
    if(!previous.isConnected)return;
    legacy=units;renderLegacy();
   });
   previous.addEventListener('toggle',()=>{if(previous.open)void legacyReload();});
   site.addEventListener('change',renderLegacy);
   parent.addEventListener('reference-updated',renderLegacy);
   renderLegacy();
  }
  if(!history && user.role==='admin'){
   const reprise=node('details',null,parent,{class:'housing-current'});
   node('summary','Reprise du référentiel existant',reprise);
   reprise.addEventListener('toggle',()=>{
    if(!reprise.open || reprise.querySelector('iframe'))return;
    const frame=node('iframe',null,reprise,{src:'/referentiel/index.html?rec-reprise=1',title:'Reprise du référentiel'});
    frame.addEventListener('load',()=>{
     frame.contentWindow.recReferenceRequest=async body=>{
      const response=await api(body);
      if(body.action==='v2.import')void reload(false,true);
      return response;
     };
     expandReferenceFrame(frame);
    });
   });
  }
 },parent);
}
function account(view){node('h2','Changer mon mot de passe',view);const f=node('form',null,view);field(f,'currentPassword','Mot de passe actuel','password');const p=field(f,'password','Nouveau mot de passe (15 caractères minimum)','password');p.minLength=15;p.autocomplete='new-password';node('button','Changer et fermer les sessions',f,{type:'submit'});formSubmit(f,async()=>{await request('password',Object.fromEntries(new FormData(f)));setSession(null);f.reset();render();notice('Mot de passe changé. Reconnectez-vous.');});}
function show(name){disconnectReferenceFrame();view.replaceChildren();if(!user || loggingOut)return;if(name==='entry' && user.role==='reader' || name==='settings' && user.role!=='admin')return;for(const b of $('nav').querySelectorAll('[data-view]')){if(b.dataset.view===name)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');}({summary,entry,properties,settings,account}[name] || summary)(node('section',null,view));}
$('nav').addEventListener('click',e=>{if(e.target.dataset.view)show(e.target.dataset.view);});
formSubmit($('login-form'),async()=>{
 const started=Date.now();
 await request('login',Object.fromEntries(new FormData($('login-form'))));
 $('login-form').reset();
 setSession(await request('session'),started+900000);render();
});
formSubmit($('bootstrap-form'),async()=>{await request('bootstrap',Object.fromEntries(new FormData($('bootstrap-form'))));$('bootstrap-form').reset();$('bootstrap').hidden=true;$('login').hidden=false;notice('Administrateur REC créé. Connectez-vous avec votre identifiant et votre mot de passe.');});
$('logout').onclick=()=>run(async()=>{
 if(loggingOut)return;
 loggingOut=true;sessionEpoch++;clearReads();
 try{await request('logout',{});}
 finally{loggingOut=false;setSession(null);render();}
});
window.recReferenceRequest=async body=>api(body);
run(async()=>{const s=await request('session');setSession(s);render();$('bootstrap').hidden=!s.bootstrapOnPhone;if(s.bootstrapOnPhone){$('login').hidden=true;notice('Initialisation REC autorisée avec le jeton privé à usage unique.');}else if(s.bootstrapRequired)notice('L’administrateur doit être initialisé par la procédure privée. Aucune inscription publique.');});
