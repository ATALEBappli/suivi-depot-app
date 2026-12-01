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
async function request(path,body){const r=await fetch('/local/'+path,{method:body?'POST':'GET',credentials:'same-origin',headers:body?{'Content-Type':'application/json','X-REC-CSRF':csrf || ''}:{},...(body?{body:JSON.stringify(body)}:{})});const data=await r.json();if(!r.ok || !data.ok){if(data.error==='SESSION_REQUIRED'){user=null;render();}throw Object.assign(Error(messages[data.error] || 'Contrôle REC refusé ('+(data.error || 'CONNECTION_FAILED')+').'),{code:data.error});}return data;}
const api=body=>request('api',body);
async function run(fn){try{notice();await fn();}catch(e){notice(e.message || 'Connexion indisponible.');}}
function formSubmit(form,fn){form.addEventListener('submit',e=>{e.preventDefault();const button=form.querySelector('button[type="submit"]') || form.querySelector('button');if(button?.disabled)return;if(button)button.disabled=true;run(async()=>{try{await fn();}finally{if(button)button.disabled=false;}});});}
function render(){ $('login').hidden=!!user;$('workspace').hidden=!user;if(!user){disconnectReferenceFrame();view.replaceChildren();csrf=null;$('identity').textContent='';return;} $('bootstrap').hidden=true;$('identity').textContent=user.username+' — '+labels[user.role];for(const b of $('nav').querySelectorAll('[data-view]'))b.hidden=b.dataset.view==='entry'?user.role==='reader':b.dataset.view==='settings'?user.role!=='admin':false;show('summary');}
function table(parent,head,rows){const wrap=node('div',null,parent,{class:'scroll'}),t=node('table',null,wrap),h=node('tr',null,node('thead',null,t));head.forEach(x=>node('th',x,h));const b=node('tbody',null,t);rows.forEach(row=>{const tr=node('tr',null,b);row.forEach(x=>node('td',String(x ?? ''),tr));});}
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
Object.assign(messages,financeMessages);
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
 node('p','Historique des opérations de test REC',parent);
 if(!enabled){node('p',messages.REC_BACKEND_DISABLED,parent);return;}
 run(async()=>{
  const data=await api({action:'finance.read'});
  const filters=node('form',null,parent,{class:'finance-filters'});
  filters.onsubmit=e=>e.preventDefault();
  const activity=field(filters,'filterActivity','Activité','text',[['','Toutes'],...data.activities.map(a=>[a.id,a.label])]);
  const direction=field(filters,'filterDirection','Sens','text',[['','Tous'],...directions]);
  const period=field(filters,'filterPeriod','Mois de l’opération','month');
  period.required=false;
  const results=node('article',null,parent);
  function refresh(){
   const transactions=data.transactions.filter(t=>(!activity.value || t.activity===activity.value) &&
    (!direction.value || t.direction===direction.value) && (!period.value || t.operationDate.startsWith(period.value+'-')));
   const total=direction=>transactions.reduce((s,t)=>s+(t.direction===direction?Math.round(t.amount*100):0),0);
   results.replaceChildren();
   node('p',`Entrées : ${money.format(total('in')/100)} DA · Sorties : ${money.format(total('out')/100)} DA · Solde : ${money.format((total('in')-total('out'))/100)} DA`,results);
   if(!transactions.length){node('p','Aucune opération pour ces filtres.',results);return;}
   table(results,['Date','Sens','Activité','Catégorie','Description','Montant (DA)'],transactions.slice().reverse().map(t=>[
    t.operationDate,directions.find(([id])=>id===t.direction)?.[1],data.activities.find(a=>a.id===t.activity)?.label,
    [data.categories.find(c=>c.id===t.category)?.label || t.category,t.subcategory].filter(Boolean).join(' / '),
    [t.unit,t.tenant,t.period,t.description].filter(Boolean).join(' · '),money.format(t.amount)
   ]));
  }
  filters.addEventListener('input',refresh);
  refresh();
 });
}
function entry(parent){
 node('h2','Saisie — TEST REC',parent);
 if(!enabled){node('p',messages.REC_BACKEND_DISABLED,parent);return;}
 run(async()=>{
  const data=await api({action:'finance.read'});
  const rentals=data.rentals ?? (await api({action:'rec.reference'})).units;
  const f=node('form',null,parent),fields=node('fieldset',null,f,{class:'finance-fields'});
  const direction=field(fields,'direction','Sens de l’opération','text',directions);
  const activity=field(fields,'activity','Activité','text',data.activities.map(a=>[a.id,a.label]));
  const category=field(fields,'category','Catégorie','text',[]);
  const sub=field(fields,'subcategory','Sous-catégorie','text',[]);
  const unit=field(fields,'unit','Logement','text',[]);
  const tenant=field(fields,'bailId','Locataire','text',[]);
  const period=field(fields,'period','Période du loyer','month');
  const date=field(fields,'operationDate','Date de l’opération','date');date.value=localDate();
  const payment=field(fields,'payment','Mode de paiement','text',payments);
  const description=field(fields,'description','Description');description.required=false;description.maxLength=300;
  const amount=field(fields,'amount','Montant (DA)','number');amount.min='.01';amount.max='100000000';amount.step='.01';
  const submit=node('button','Prévisualiser',fields,{type:'submit'});
  const preview=node('article',null,parent);preview.hidden=true;
  let candidates=[],pending=null,version=0,writing=false;
  function showTenant(){
   const matches=candidates.filter(u=>u.num===unit.value);
   setOptions(tenant,matches.map(u=>[u.bailId || 'legacy',u.locataire+(matches.length>1 && u.depart?' — sortie '+u.depart:'')]),
    matches.length===1?{}:{blank:'Choisir un locataire'});
   const u=matches.find(u=>(u.bailId || 'legacy')===tenant.value);
   const suggested=category.value==='loyer'?(u?.loyers?.find(l=>!l.effet || l.effet<=date.value)?.montant ?? u?.loyer):u?.caution;
   amount.value=suggested>0?String(suggested):'';
  }
  function showRentals(){
   const rent=category.value==='loyer',caution=activity.value==='depot' && category.value==='caution',refund=caution && direction.value==='out';
   for(const control of [unit,tenant])toggle(control,rent || caution);
   toggle(period,rent);
   if(!rent && !caution)return;
   candidates=rentals.filter(u=>u.locataire && (u.actif!==false || refund) &&
    (!u.arrivee || u.arrivee<=date.value) && (!u.depart || date.value<u.depart || refund));
   setOptions(unit,[...new Map(candidates.map(u=>[u.num,u.num+' — '+u.type]))].sort(([a],[b])=>a.localeCompare(b)),
    {blank:'Choisir un logement'});
   showTenant();
  }
  function showCategory(){
   const c=data.categories.find(c=>c.id===category.value);
   setOptions(sub,(c?.subcategories ?? []).map(s=>[s,s]),{blank:'Choisir une sous-catégorie'});
   toggle(sub,Boolean(c?.subcategories.length));
   amount.value='';
   submit.disabled=!c;
   showRentals();
  }
  function showActivity(){
   setOptions(category,data.categories.filter(c=>c.activity===activity.value && (c.id!=='loyer' || direction.value==='in'))
    .map(c=>[c.id,c.label]),{blank:'Choisir une catégorie'});
   showCategory();
  }
  direction.onchange=activity.onchange=showActivity;
  category.onchange=showCategory;
  unit.onchange=tenant.onchange=showTenant;
  date.onchange=showRentals;
  showActivity();
  function invalidate(){version++;pending=null;preview.replaceChildren();preview.hidden=true;}
  f.addEventListener('input',invalidate);
  f.addEventListener('change',invalidate);
  formSubmit(f,async()=>{
   if(writing || pending || !category.value)return;
   const current=version,transaction=Object.fromEntries(new FormData(f));
   transaction.amount=Number(transaction.amount);
   if(transaction.bailId==='legacy')delete transaction.bailId;
   const result=await api({action:'finance.preview',transaction});
   if(current!==version || !parent.isConnected)return;
   pending={action:'finance.write',transaction,expectedRevision:result.revision,previewHash:result.previewHash,requestId:crypto.randomUUID()};
   preview.replaceChildren();preview.hidden=false;
   node('h3','Prévisualisation — TEST REC',preview);
   const t=result.transaction;
   table(preview,['Champ','Valeur'],[
    ['Sens',directions.find(([id])=>id===t.direction)?.[1]],['Activité',data.activities.find(a=>a.id===t.activity)?.label],
    ['Catégorie',category.selectedOptions[0].textContent],['Sous-catégorie',t.subcategory],['Logement',t.unit],['Locataire',t.tenant],
    ['Période',t.period],['Date',t.operationDate],['Mode de paiement',payments.find(([id])=>id===t.payment)?.[1]],
    ['Description',t.description],['Montant',money.format(t.amount)+' DA']
   ].filter(([,value])=>value));
   const confirm=node('button','Confirmer l’enregistrement de TEST',preview,{type:'button'});
   confirm.onclick=()=>{
    if(!pending || writing)return;
    writing=true;fields.disabled=true;confirm.disabled=true;
    run(async()=>{
     try{
      await api(pending);
      pending=null;
      if(parent.isConnected)show('summary');
      notice('Opération de test enregistrée.');
     }catch(e){
      if(['STALE_REVISION','PREVIEW_CHANGED','DUPLICATE_RENT'].includes(e.code))invalidate();
      else confirm.disabled=false;
      throw e;
     }finally{writing=false;fields.disabled=false;}
    });
   };
  });
 });
}
function configureCategories(parent){
 run(async()=>{
  const data=await api({action:'finance.read'});
  const f=node('form',null,parent);
  node('h3','Catégories et sous-catégories',f);
  const chosen=field(f,'catalogActivity','Activité','text',data.activities.map(a=>[a.id,a.label]));
  const list=node('div',null,f);
  const rows=structuredClone(data.categories);
  function add(row){rows.push(row);renderRows();}
  function renderRows(){
   list.replaceChildren();
   for(const c of rows.filter(c=>c.activity===chosen.value)){
    const card=node('fieldset',null,list,{class:'category-row'});
    const name=field(card,'catalogLabel','Libellé');name.value=c.label;name.maxLength=80;
    const sub=node('textarea',c.subcategories.join('\n'),node('label','Sous-catégories (une par ligne)',card),{rows:'3'});
    name.oninput=()=>{c.label=name.value;};
    sub.oninput=()=>{c.subcategories=sub.value.split('\n').map(s=>s.trim()).filter(Boolean);};
    node('button','Retirer la catégorie',card,{type:'button'}).onclick=()=>{rows.splice(rows.indexOf(c),1);renderRows();};
   }
   for(const standard of data.defaultCategories ?? []){
    if(standard.activity===chosen.value && !rows.some(c=>c.id===standard.id)){
     node('button','Ajouter '+standard.label,list,{type:'button'}).onclick=()=>add(structuredClone(standard));
    }
   }
  }
  chosen.onchange=renderRows;
  node('button','Ajouter une catégorie',f,{type:'button'}).onclick=()=>add({
   id:'cat-'+crypto.randomUUID(),activity:chosen.value,label:'',subcategories:[]
  });
  node('button','Enregistrer les catégories',f,{type:'submit'});
  renderRows();
  let save=null;
  formSubmit(f,async()=>{
   const categories=rows.map(c=>({...c,label:c.label.trim()}));
   if(categories.some(c=>!c.label))throw Error('Renseignez le libellé de chaque catégorie.');
   const payload=JSON.stringify(categories);
   if(save?.payload!==payload)save={payload,requestId:crypto.randomUUID()};
   const result=await api({action:'finance.configure',categories,expectedRevision:data.revision,requestId:save.requestId});
   data.revision=result.revision;save=null;
   notice('Catégories enregistrées.');
  });
 });
}
function users(parent=view){const panel=node('article',null,parent);node('h3','Utilisateurs',panel);run(async()=>{const result=await request('users',{action:'list'});table(panel,['Identifiant','Rôle','Actif'],result.users.map(u=>[u.username,labels[u.role],u.active?'Oui':'Non']));});const f=node('form',null,panel);node('p','Pour modifier un compte, renseignez son identifiant existant. Toute modification révoque ses sessions.',f);field(f,'username','Identifiant');field(f,'role','Rôle','text',Object.entries(labels));const active=field(f,'active','État','text',[['true','Actif'],['false','Désactivé']]);const password=field(f,'password','Nouveau mot de passe (15 caractères minimum)','password');password.required=false;password.autocomplete='new-password';const current=field(f,'currentPassword','Votre mot de passe administrateur','password');current.autocomplete='current-password';node('button','Enregistrer le compte',f,{type:'submit'});formSubmit(f,async()=>{await request('users',{action:'save',...Object.fromEntries(new FormData(f)),active:active.value==='true'});f.reset();notice('Compte enregistré. Ses anciennes sessions sont révoquées.');});}
function settings(view){
 node('h2','Paramétrage',view);
 node('p','Choisissez une rubrique pour gérer les logements, les catégories ou les utilisateurs.',view);
 const tabs=node('nav',null,view,{class:'settings-tabs','aria-label':'Rubriques du paramétrage'});
 const panels={};let opened=false;
 for(const [key,label] of [['housing','Logements et locataires'],['categories','Catégories'],['users','Utilisateurs']]){
  const button=node('button',label,tabs,{type:'button','data-panel':key,'aria-pressed':key==='housing'?'true':'false'});
  const panel=node('section',null,view,{class:'settings-panel','data-panel':key});panel.hidden=key!=='housing';panels[key]=panel;
  button.onclick=()=>{for(const b of tabs.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b===button));for(const [name,section] of Object.entries(panels))section.hidden=name!==key;};
 }
 const housing=panels.housing;
 node('h3','Logements, locataires, locations et cautions',housing);
 if(!enabled)node('p',messages.REC_BACKEND_DISABLED,housing);
 else{
  // L'ancienne liste reste consultable mais ne masque plus les tableaux V2 sur mobile.
  const current=node('details',null,housing,{class:'housing-current'});
  node('summary','Ancienne liste REC — lecture seule (ouvrir si nécessaire)',current);
  node('h3','Liste actuelle des locataires',current);
  node('p','Logements importés depuis la configuration REC. Liste en lecture seule ; le référentiel V2 ci-dessous est distinct.',current);
  run(async()=>{
   const result=await api({action:'rec.reference'});
   const units=Array.isArray(result.units)?result.units:[];
   node('p',`${units.length} logement(s) et locataire(s)`,current);
   const counts={F2:0,F3:0,F4:0};
   for(const u of units)if(Object.hasOwn(counts,u.type))counts[u.type]++;
   const legend=node('div',null,current,{class:'tenant-legend','aria-label':'Nombre de logements par type'});
   for(const type of ['F2','F3','F4'])node('span',`${type} : ${counts[type]}`,legend,{class:'tenant-count type-'+type.toLowerCase()});
   node('p','Caution indicative par défaut : loyer mensuel − 2 000 DA. Elle n’est pas encore enregistrée. Dates non renseignées.',current,{class:'tenant-hint'});
   const headings=['App','Type','Locataire','Loyer (DA)','Entrée','Sortie','Caution (DA)'];
   const wrap=node('div',null,current,{class:'tenant-table-wrap'});
   const listing=node('table',null,wrap,{class:'tenant-table'});
   const head=node('tr',null,node('thead',null,listing));
   for(const label of headings)node('th',label,head,{scope:'col'});
   const body=node('tbody',null,listing);
   for(const u of units){
    const type=String(u.type || '').toUpperCase();
    const tr=node('tr',null,body,{class:['F2','F3','F4'].includes(type)?'type-'+type.toLowerCase():''});
    const rent=Number(u.loyer);
    const money=n=>new Intl.NumberFormat('fr-FR',{maximumFractionDigits:2}).format(n);
    const values=[u.num,type,u.locataire,Number.isFinite(rent)?money(rent):'—','—','—',Number.isFinite(rent)&&rent>=2000?money(rent-2000):'—'];
    for(let i=0;i<headings.length;i++)node('td',String(values[i] ?? ''),tr,{'data-label':headings[i]});
   }
  });
  // Le tableau historique n'est conservé qu'avant la migration explicite vers V2.
  api({action:'v2.read'}).then(r=>{if(r.state?.logements?.length)current.hidden=true;}).catch(()=>{});
  const frame=node('iframe',null,housing,{src:'/referentiel/index.html',title:'Référentiel V2'});
  frame.addEventListener('load',()=>{frame.contentWindow.recReferenceRequest=async body=>api(body);expandReferenceFrame(frame);});
  opened=true;
 }
 if(opened)configureCategories(panels.categories);
 users(panels.users);
}
function account(view){node('h2','Changer mon mot de passe',view);const f=node('form',null,view);field(f,'currentPassword','Mot de passe actuel','password');const p=field(f,'password','Nouveau mot de passe (15 caractères minimum)','password');p.minLength=15;p.autocomplete='new-password';node('button','Changer et fermer les sessions',f,{type:'submit'});formSubmit(f,async()=>{await request('password',Object.fromEntries(new FormData(f)));user=null;f.reset();render();notice('Mot de passe changé. Reconnectez-vous.');});}
function show(name){disconnectReferenceFrame();view.replaceChildren();if(name==='entry' && user.role==='reader' || name==='settings' && user.role!=='admin')return;({summary,entry,settings,account}[name] || summary)(node('section',null,view));}
$('nav').addEventListener('click',e=>{if(e.target.dataset.view)show(e.target.dataset.view);});
formSubmit($('login-form'),async()=>{const data=await request('login',Object.fromEntries(new FormData($('login-form'))));user=data.user;csrf=data.csrf;$('login-form').reset();const s=await request('session');enabled=s.backendEnabled;render();});
formSubmit($('bootstrap-form'),async()=>{await request('bootstrap',Object.fromEntries(new FormData($('bootstrap-form'))));$('bootstrap-form').reset();$('bootstrap').hidden=true;$('login').hidden=false;notice('Administrateur REC créé. Connectez-vous avec votre identifiant et votre mot de passe.');});
$('logout').onclick=()=>run(async()=>{await request('logout',{});user=null;csrf=null;view.replaceChildren();render();});
window.recReferenceRequest=async body=>api(body);
run(async()=>{const s=await request('session');user=s.user;csrf=s.csrf;enabled=s.backendEnabled;render();$('bootstrap').hidden=!s.bootstrapOnPhone;if(s.bootstrapOnPhone){$('login').hidden=true;notice('Initialisation REC autorisée avec le jeton privé à usage unique.');}else if(s.bootstrapRequired)notice('L’administrateur doit être initialisé par la procédure privée. Aucune inscription publique.');});
