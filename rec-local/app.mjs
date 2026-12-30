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
const noticeIcons={success:'✓ Succès',error:'✕ Erreur',warning:'⚠ Avertissement',info:'ⓘ Information'};
function notice(text='',tone='info'){
 const target=$('notice');
 target.dataset.tone=tone;
 target.textContent=text?noticeIcons[tone]+' — '+text:'';
}
const frenchDate=value=>value?new Intl.DateTimeFormat('fr-FR',{dateStyle:'short',...(value.length>10?{timeStyle:'short'}:{timeZone:'UTC'})}).format(new Date(value)):'—';
const normalizeUsername=value=>value.trim().toLowerCase();
const minimumPassword=role=>role==='admin'?15:8;
function checkPasswordLength(value,role){
 const minimum=minimumPassword(role);
 if([...value].length<minimum)throw Error('Le mot de passe doit contenir au moins '+minimum+' caractères.');
}
function node(tag,text,parent,attrs={}){const e=document.createElement(tag);if(text!==null)e.textContent=text;for(const[k,v]of Object.entries(attrs))e.setAttribute(k,v);parent?.append(e);return e;}
function field(form,name,label,type='text',options){const l=node('label',label,form);const e=node(options?'select':'input',null,l,{name});if(options)for(const[value,text]of options)node('option',text,e,{value});else e.type=type;e.required=true;return e;}
const freshness={'finance.read':15000,'v2.read':60000,'rec.reference':60000};
const reads=new Map(), readGenerations=new Map(), snapshots=new WeakMap();
let operationFilters=null;
let sessionEpoch=0, sessionDeadline=0, sessionTimer, warningTimer, sessionCheck, loggingOut=false, lastActivity=0, activityRequest, savedDraft, entryShortcut;
const obsolete=()=>Object.assign(Error('La vue a changé. Actualisez les données.'),{code:'OBSOLETE_READ'});
const financialGroup=body=>body.source==='v1'?'finance.v1':'finance.v2';
const readGroup=body=>body.action==='finance.read'?financialGroup(body):body.action;
const readGeneration=group=>readGenerations.get(group) ?? 0;
const financeV2={action:'finance.read',multisite:true};
const financeScope=scope=>({...financeV2,scope});
const currencyFormats=Object.fromEntries(['DZD','EUR'].map(currency=>[currency,new Intl.NumberFormat('fr-FR',{style:'currency',currency})]));
const currencyMoney=(value,currency='DZD')=>currencyFormats[currency].format(value);
const rateFormat=new Intl.NumberFormat('fr-FR',{maximumSignificantDigits:10});
const rateLabel=tx=>tx.rate?rateFormat.format(tx.rate)+' '+tx.destinationCurrency+'/'+tx.currency:'';
const treasuryTypes={
 withdrawal:['Retrait bancaire','in'],deposit:['Dépôt bancaire','out'],transfer:['Virement','out'],exchange:['Change de devises','out'],
 bankIn:['Entrée externe','in'],bankOut:['Sortie externe','out'],
 loanGranted:['Prêt accordé','out'],borrowing:['Emprunt reçu','in'],loanRepaid:['Remboursement d’un prêt accordé','in'],
 debtRepaid:['Remboursement d’un emprunt reçu','out']
};
const periodNames={once:'Ponctuelle',monthly:'Mensuelle',bimonthly:'Bimestrielle',quarterly:'Trimestrielle',semiannual:'Semestrielle',annual:'Annuelle'};
const periodCount={once:0,monthly:12,bimonthly:6,quarterly:4,semiannual:2,annual:1};
const accountOptions=(data,filter=()=>true)=>(data.records ?? []).filter(r=>r.kind==='account' && r.active && filter(r))
 .map(r=>[r.id,r.label+' · '+(data.records.find(o=>o.id===r.ownerId)?.label ?? '')+' · '+r.currency]);
const treasuryPools=[['bank','Banque et caisses'],['loan','Prêts et emprunts']];
const categoryTitle=(data,t)=>t.categoryLabel || data.categories?.find(c=>c.id===t.category)?.label || treasuryTypes[t.type]?.[0] || t.category;
const referenceV2={action:'v2.read'};
const legacyReference={action:'rec.reference'};
function invalidateReads(...groups){
 for(const group of groups)readGenerations.set(group,readGeneration(group)+1);
 for(const [key,entry] of reads)if(groups.includes(entry.group))reads.delete(key);
}
function clearReads(){invalidateReads('finance.v1','finance.v2','v2.read','rec.reference');}
function setSession(next){
 sessionEpoch++;
 clearReads();sessionCheck=null;activityRequest=null;lastActivity=Date.now();
 if(next?.user?.id!==user?.id)operationFilters=null;
 user=next?.user ?? null;csrf=next?.csrf ?? null;enabled=next?.backendEnabled ?? false;
 scheduleDeadline(next?.expiresAt ?? 0);
 if(user && savedDraft?.userId!==user.id)savedDraft=null;
}
function scheduleDeadline(deadline){
 clearTimeout(sessionTimer);clearTimeout(warningTimer);
 sessionDeadline=deadline;
 if(!user || !deadline)return;
 const epoch=sessionEpoch;
 warningTimer=setTimeout(()=>{if(epoch===sessionEpoch)notice('Votre session expire dans cinq minutes au plus.','warning');},Math.max(0,deadline-Date.now()-300000));
 sessionTimer=setTimeout(()=>{
  if(epoch!==sessionEpoch)return;
  setSession(null);render();notice(messages.SESSION_REQUIRED,'warning');
 },Math.max(0,deadline-Date.now()));
}
function renewActivity(event){
 if(!event.isTrusted || !user || loggingOut || document.visibilityState!=='visible' || activityRequest ||
  Date.now()-lastActivity<300000)return;
 lastActivity=Date.now();
 activityRequest=request('session',{activity:true}).then(data=>scheduleDeadline(data.expiresAt)).catch(error=>{
  if(error.code!=='OBSOLETE_READ')notice(error.message,'warning');
 }).finally(()=>{activityRequest=null;});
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
  if(data.error==='SESSION_REQUIRED'){setSession(null);render();notice(messages.SESSION_REQUIRED,'warning');}
  else if(['FORBIDDEN','AUTH_FAILED'].includes(data.error))clearReads();
  const message=data.error==='OPENING_BEFORE_MOVEMENTS' && /^\d{4}-\d{2}-\d{2}$/.test(data.latestOpeningDate ?? '')?
   'Cette caisse possède déjà un mouvement le '+frenchDate(data.latestOpeningDate)+'. Choisissez cette date ou une date antérieure.':messages[data.error];
  throw Object.assign(Error(message || 'Contrôle REC refusé ('+(data.error || 'CONNECTION_FAILED')+').'),{code:data.error});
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
 for(const [old,cached] of reads)if(cached.value && cached.expires<=Date.now())reads.delete(old);
 if(reads.size>=80)for(const [old,cached] of reads)if(cached.value){reads.delete(old);break;}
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
 try{await fn();}catch(e){if(e.code!=='OBSOLETE_READ' && (!parent || parent.isConnected))notice(e.message || 'Connexion indisponible.','error');}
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
function render(){ $('login').hidden=!!user;$('workspace').hidden=!user;if(!user){disconnectReferenceFrame();view.replaceChildren();csrf=null;$('identity').textContent='';return;} $('bootstrap').hidden=true;$('identity').textContent=user.username+' — '+labels[user.role];for(const b of $('nav').querySelectorAll('[data-view]'))b.hidden=b.dataset.view==='entry'?user.role==='reader':b.dataset.view==='settings'?user.role!=='admin':false;show(savedDraft?.userId===user.id && user.role!=='reader'?'entry':'summary');}
function table(parent,head,rows){const wrap=node('div',null,parent,{class:'scroll'}),t=node('table',null,wrap),h=node('tr',null,node('thead',null,t));head.forEach(x=>node('th',x,h));const b=node('tbody',null,t);rows.forEach(row=>{const tr=node('tr',null,b);row.forEach(x=>{const cell=node('td',x instanceof Node?null:String(x ?? ''),tr);if(x instanceof Node)cell.append(x);});});}
const payments=[['cash','Espèces'],['bank','Virement'],['card','Carte'],['cheque','Chèque']];
const directions=[['in','Entrée'],['out','Sortie']];
const money=new Intl.NumberFormat('fr-FR',{maximumFractionDigits:2});
const financeMessages={
 INVALID_PERFORMER:'Indiquez qui a réellement effectué l’opération.',
 OPENING_BEFORE_MOVEMENTS:'Le solde initial doit être daté au plus tard au premier mouvement de ce compte.',
 INVALID_FINANCE:'Vérifiez la date, le montant et les champs de l’opération.',
 INVALID_REFERENCE:'Le logement ou le bail ne correspond plus. Vérifiez le référentiel.',
 INVALID_ACCOUNT:'Vérifiez les comptes, leur devise et la date du solde initial.',
 INVALID_LOAN:'Vérifiez la référence, la devise, la date et le capital restant.',
 INVALID_FIELDS:'Vérifiez les champs de l’opération.',
 INVALID_INPUT:'Vérifiez les champs de l’opération.',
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
 DUPLICATE_TENANT:'Cette personne existe déjà dans le référentiel.',
 DUPLICATE_USERNAME:'Cet identifiant est déjà utilisé.',
 INVALID_USERNAME:'L’identifiant doit contenir 3 à 64 caractères autorisés.',
 INVALID_PASSWORD:'Vérifiez la longueur du mot de passe pour ce rôle.',
 LAST_ADMIN:'Le dernier administrateur actif doit conserver ses droits.',
 STALE_USER:'Le compte a changé. Actualisez la liste avant de le modifier.',
 INVALID_COUNT:'Vérifiez le montant compté, le commentaire et le traitement de l’écart.',
 COUNT_STALE:'Le comptage ne correspond plus au cycle ouvert. Actualisez la synthèse.',
 COUNT_CONFIRMATION_REQUIRED:'Confirmez le montant ou la clôture pour continuer.',
 OPENING_REASON_REQUIRED:'Indiquez le motif de correction de la caisse de départ.',
 AMBIGUOUS_TEST_DATA:'Une donnée sans preuve TEST bloque ce plan. Vérifiez le rapport de remise à zéro.',
 ACCOUNT_LOCKED:'Ce paramètre est protégé par une ouverture, des mouvements, un comptage ou une clôture.',
 INVALID_CHANGE:'La modification est identique ou incompatible avec les données de l’opération.',
 OPERATION_CANCELLED:'L’opération est déjà annulée.'
});
function setOptions(select,options,{blank}={}){
 const previous=select.value;
 select.replaceChildren();
 if(blank)node('option',blank,select,{value:''});
 const groups=new Map();
 for(const [value,label,group] of options){
  if(group && !groups.has(group))groups.set(group,node('optgroup',null,select,{label:group}));
  node('option',label,groups.get(group) ?? select,{value});
 }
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
 tabs(parent,[['Vue d’ensemble',overview],['Détail des opérations',operationList]]);
}
function metric(parent,label,text,tone='',size=''){
 const section=node('div',null,parent,{class:'metric '+size,'data-value-tone':tone});
 node('span',label,section);
 node('strong',text,section,/[\d]\s*(?:DZD|€|DA)$/.test(text)?{class:'metric-amount'}:{});
}
function accountBalances(parent,data,accounts){
 const balances=new Map((data.balances ?? []).map(b=>[b.accountId,b]));
 for(const currency of ['DZD','EUR']){
  const rows=accounts.filter(a=>a.currency===currency && !balances.get(a.id)?.excludedFromTotals);
  if(!rows.length)continue;
  const sum=rows.reduce((total,a)=>total+(balances.get(a.id)?.cents ?? 0),0);
  const complete=rows.every(a=>balances.get(a.id)?.hasOpening);
  node('p',currency+' · '+(complete?'Total '+currencyMoney(sum/100,currency):'Solde incomplet · variation et ouvertures connues '+currencyMoney(sum/100,currency)),parent);
 }
}
function bankGroups(parent,data,accounts){
 const balances=new Map((data.balances ?? []).map(b=>[b.accountId,b]));
 for(const group of ownerGroups(data.records ?? [],accounts)){
  const detail=node('details',null,parent,{class:'owner-group','data-owner':group.owner});
  node('summary',group.label,detail);
  accountBalances(detail,data,group.list);
  const list=node('ul',null,detail);
  for(const a of group.list){
   const balance=balances.get(a.id);
   node('li',a.label+' · '+(balance?.excludedFromTotals?'Hors des totaux':balance?.hasOpening?currencyMoney(balance.cents/100,a.currency):
    'Solde incomplet · '+currencyMoney((balance?.cents ?? 0)/100,a.currency)+' enregistré')+(a.active?'':' · Inactif'),list);
  }
 }
}
function overview(parent){
 const content=node('div',null,parent);
 const reload=refreshControl(parent,async force=>{
  const data=await read(financeScope('overview'),{force});
  if(!parent.isConnected)return;
  const open=new Set([...content.querySelectorAll('details[open]')].map(e=>e.dataset.owner).filter(Boolean));
  content.replaceChildren();
  const accounts=(data.records ?? []).filter(a=>a.kind==='account');
  const accountMap=new Map(accounts.map(a=>[a.id,a]));
  const balances=new Map((data.balances ?? []).map(b=>[b.accountId,b]));
  const persist=async (command,requestId)=>{
   requireCurrent(data);
   await api({action:'finance.write',requestId,expectedRevision:data.revision,command});
   return ()=>reload(false,true);
  };
  if(!accounts.length)node('p','Aucun compte ni caisse configuré.',content);
  for(const currency of ['DZD','EUR']){
   const fm=cents=>currencyMoney(cents/100,currency);
   const area=node('article',null,content);
   node('h3',currency,area);
   const cash=(data.cash ?? []).filter(c=>c.currency===currency);
   for(const c of cash){
    const card=node('section',null,area,{class:'cash-cycle'});
    const account=accountMap.get(c.accountId);
    node('h4',account.label,card);
    if(balances.get(account.id)?.excludedFromTotals){
     node('p','Inactive · Hors des totaux',card);
     action(card,'Historique des comptages et clôtures',()=>cashHistory(c.accountId,account.label));
     continue;
    }
    const values=node('div',null,card,{class:'metrics'});
    metric(values,'Caisse de départ',c.openingComplete?fm(c.start):'Solde initial à renseigner');
    metric(values,'Entrées de caisse',fm(c.in),'success','large');
    metric(values,'Sorties de caisse',fm(c.out),'error','large');
    if(c.regularizations)metric(values,'Régularisations',fm(c.regularizations));
    metric(values,'Caisse théorique',c.openingComplete?fm(c.theoretical):'Solde incomplet');
    const latest=c.draft ?? c.count;
    metric(values,'Caisse à date',latest?fm(latest.real):'Aucun comptage','','large');
    if(latest){
     metric(values,'Écart au comptage',cashDifference(latest.difference,c.currency),
      latest.difference===0?'success':latest.difference<0?'error':'warning','xl');
     node('p','Dernier comptage · '+frenchDate(latest.countedAt ?? latest.createdAt),card);
     if(c.draft?c.draftStale:c.stale)node('p','Un nouveau comptage est nécessaire avant validation.',card,{'data-tone':'warning'});
    }
    node('p','Dernière clôture · '+(c.closure?frenchDate(c.closure.createdAt):'Aucune'),card);
    if(c.canInitialize && user.role==='admin' && account.active)
     action(card,'Renseigner la caisse de départ',()=>initializeCash(c,account,persist,data.records));
    if(c.draft){
     node('p','Comptage en attente de validation.',card);
     if(user.role==='admin' && account.active && !c.draftStale)
      action(card,'Valider l’écart',()=>reviewCash(c,account,persist,data.records));
    }
    const countAction=action(card,latest?'Modifier la caisse à date':'Renseigner la caisse à date',()=>countCash(c,account,persist,data.records));
    countAction.disabled=!['admin','manager'].includes(user.role) || !account.active || !c.openingComplete;
    const closeAction=action(card,'Clôturer la caisse',()=>closeCash(c,account,persist,data.records));
    closeAction.disabled=user.role!=='admin' || !account.active || !c.count || !!c.draft || c.stale || c.count.revision<=c.frontier;
    if(user.role!=='admin')node('p','La régularisation et la clôture sont réservées à un administrateur.',card);
    else if(closeAction.disabled && c.openingComplete)node('p','Pour clôturer, faites valider un comptage du cycle en cours, sans mouvement ultérieur.',card);
    action(card,'Historique des comptages et clôtures',()=>cashHistory(c.accountId,account.label));
   }
   const banks=accounts.filter(a=>a.currency===currency && a.type==='bank');
   node('h4','Comptes bancaires',area);
   if(banks.length)bankGroups(area,data,banks);else node('p','Aucun compte bancaire dans cette devise.',area);
   const sum=accounts=>{
    const rows=accounts.map(a=>balances.get(a.id)).filter(balance=>!balance?.excludedFromTotals);
    return rows.every(balance=>balance?.hasOpening)?rows.reduce((total,balance)=>total+balance.cents,0):null;
   };
   const bankTotal=sum(banks);
   const theoretical=sum(accounts.filter(a=>a.currency===currency));
   const countedCash=cash.filter(c=>!balances.get(c.accountId)?.excludedFromTotals);
   const canTotal=bankTotal!==null && countedCash.length && countedCash.every(c=>c.draft || c.count);
   const capital=type=>data.loanTotals?.[currency]?.[type] ?? 0;
   const credits=capital('loanGranted'), debts=capital('borrowing');
   const totals=node('div',null,area,{class:'metrics'});
   metric(totals,'Total bancaire',bankTotal===null?'Solde incomplet':fm(bankTotal));
   metric(totals,'Trésorerie totale théorique',theoretical===null?'Solde incomplet':fm(theoretical),'','large');
   metric(totals,'Trésorerie au dernier comptage réel',canTotal?fm(bankTotal+countedCash.reduce((total,c)=>total+(c.draft ?? c.count).real,0)):'Comptage ou solde manquant','',
    'medium');
   metric(totals,'On me doit',fm(credits),'success','large');
   metric(totals,'Je dois',fm(debts),'error','large');
   metric(totals,'Solde net des prêts et dettes',fm(credits-debts));
  }
  for(const detail of content.querySelectorAll('details[data-owner]'))detail.open=open.has(detail.dataset.owner);
 });
 void reload();
}
const cashDecision=decision=>({adjust:'Écart régularisé','count-only':'Comptage seul',balanced:'Caisse équilibrée'})[decision] ?? '—';
function cashDifference(cents,currency){
 const amount=currencyMoney(Math.abs(cents)/100,currency);
 return cents===0?'Caisse équilibrée':cents<0?'Il manque '+amount:'Vous avez '+amount+' en plus';
}
function cashAmount(form,currency,label){
 const amount=numeric(form,'amount',label+' ('+currency+')');
 amount.inputMode='decimal';
 const formatted=node('p','',form);
 amount.addEventListener('input',()=>{
  formatted.textContent=amount.value===''?'':currencyMoney(Number(amount.value),currency);
 });
 return amount;
}
const personKey=value=>value.trim().normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr');
const recorderLabel=id=>id===('local:'+user?.id)?user.username:id?.replace(/^local:/,'Compte REC ');
function performerField(form,records=[]){
 const control=field(form,'performedBy','Réalisé par');
 control.maxLength=80;
 const names=[...new Set(records.filter(r=>r.kind==='owner' && r.active && r.ownerType!=='collective').map(r=>r.label))];
 const id='performers-'+crypto.randomUUID();
 const suggestions=node('datalist',null,control.parentElement,{id});
 for(const value of names)node('option',null,suggestions,{value});
 control.setAttribute('list',id);
 const identities=[user?.displayName,user?.username].filter(Boolean).map(personKey);
 const connected=names.filter(name=>identities.includes(personKey(name)));
 if(connected.length===1)control.value=connected[0];
 return control;
}
function initializeCash(c,account,persist,records){
 editDialog('Caisse de départ · '+account.label,form=>{
  const amount=cashAmount(form,c.currency,'Montant initial');
  const today=todayAtParis(), max=c.latestOpeningDate && c.latestOpeningDate<today?c.latestOpeningDate:today;
  const date=input(form,'date','Date de référence',max,'date');
  date.max=max;
  if(max!==today)node('p','Un premier mouvement existe le '+frenchDate(max)+'. Choisissez cette date ou une date antérieure.',form);
  const performer=performerField(form,records);
  return ()=>({action:'initialize',accountId:c.accountId,amount:Number(amount.value),date:date.value,performedBy:performer.value.trim()});
 },persist,'Confirmer la caisse de départ','Je confirme le montant et la date de départ.');
}
function countCash(c,account,persist,records){
 editDialog('Caisse à date · '+account.label,form=>{
  const last=c.draft ?? c.count;
  if(last)node('p','Dernier montant · '+currencyMoney(last.real/100,c.currency),form);
  const amount=cashAmount(form,c.currency,'Montant réellement disponible');
  node('p','Date et heure · '+frenchDate(new Date().toISOString()),form);
  node('p','Souhaitez-vous confirmer ce montant ?',form);
  const performer=performerField(form,records);
  return ()=>({action:'draft',accountId:c.accountId,amount:Number(amount.value),performedBy:performer.value.trim()});
 },persist,'Confirmer le comptage','Je confirme avoir vérifié et compté la totalité de l’argent disponible dans la caisse.');
}
function reviewCash(c,account,persist,records){
 editDialog('Valider l’écart · '+account.label,form=>{
  node('p',cashDifference(c.draft.difference,c.currency),form,{'data-tone':c.draft.difference<0?'error':'warning'});
  const comment=input(form,'comment','Commentaire');
  comment.maxLength=300;
  const choices=node('fieldset',null,form);
  node('legend','Traitement de l’écart',choices);
  for(const [value,label] of [['adjust','Corriger le solde de la caisse'],['count-only','Conserver uniquement le comptage']]){
   const row=node('label',null,choices,{class:'cash-choice'});
   node('input',null,row,{type:'radio',name:'decision',value,required:true});
   row.append(label);
  }
  const performer=performerField(form,records);
  return ()=>({action:'validate',accountId:c.accountId,countId:c.draft.eventId,theoretical:c.theoretical,
   decision:form.elements.decision.value,comment:comment.value.trim(),performedBy:performer.value.trim()});
 },persist,'Valider le traitement');
}
function closeCash(c,account,persist,records){
 editDialog('Clôturer · '+account.label,form=>{
  const fm=cents=>currencyMoney(cents/100,c.currency);
  table(form,['Récapitulatif','Montant'],[
   ['Caisse de départ',fm(c.start)],['Entrées',fm(c.in)],['Sorties',fm(c.out)],['Caisse théorique',fm(c.theoretical)],
   ['Dernier comptage réel',fm(c.count.real)],['Écart lors du comptage',fm(c.count.difference)],
   ['Décision',cashDecision(c.count.decision)]
  ]);
  const performer=performerField(form,records);
  return ()=>({action:'close',accountId:c.accountId,countId:c.count.eventId,performedBy:performer.value.trim()});
 },persist,'Confirmer la clôture','Je confirme la clôture de cette caisse.');
}
function cashHistory(accountId,label){
 editDialog('Historique · '+label,form=>{
  const list=node('div',null,form);
  let offset=0, more;
  async function load(){
   const data=await read({...financeScope('cash-history'),accountId,offset});
   if(!form.isConnected)return;
   if(!offset && !data.events.length)node('p','Aucun comptage.',list);
   for(const row of data.events){
    const block=node('details',null,list);
    node('summary',({close:'Clôture',validate:'Comptage validé',draft:'Comptage à valider'})[row.action]+' · '+frenchDate(row.createdAt),block);
    for(const [name,value] of [['Montant précédemment compté',row.previousReal ?? undefined],['Caisse de départ',row.start],['Entrées',row.in],['Sorties',row.out],['Régularisations',row.regularizations],
     ['Théorique',row.theoretical],['Réelle',row.real],['Écart',row.difference]]){
     if(value!==undefined)node('p',name+' · '+currencyMoney(value/100,row.currency),block);
    }
    if(row.comment)node('p',row.comment,block);
    if(row.decision)node('p',cashDecision(row.decision),block);
    if(row.performedBy)node('p','Réalisé par · '+row.performedBy,block);
    if(row.countedPerformedBy)node('p','Comptage réalisé par · '+row.countedPerformedBy,block);
    if(row.actor)node('p','Enregistré par · '+recorderLabel(row.actor),block);
    node('p','Identifiant · '+(row.countId ?? row.eventId),block);
   }
   more.hidden=data.nextOffset===null;offset=data.nextOffset;
  }
  more=action(form,'Afficher plus',()=>run(load,form));more.hidden=true;
  void run(load,form);
 });
}
function operationList(parent){
 const source=field(parent,'source','Source','text',[['v2','Transactions TEST REC'],['v1','Transactions historiques réelles']]);
 const disclosure=node('details',null,parent);node('summary','Filtres',disclosure);
 const form=node('form',null,disclosure,{class:'finance-filters'});
 const period=field(form,'period','Période','text',[['open','Depuis la dernière clôture'],['month','Mois en cours'],
  ['year','Année en cours'],['custom','Dates personnalisées']]);
 const from=field(form,'start','Du','date'), to=field(form,'end','Au','date');
 from.value=localDate().slice(0,7)+'-01';to.value=localDate();
 const currency=field(form,'currency','Devise','text',[['','Toutes'],['DZD','DZD'],['EUR','EUR']]);
 const site=field(form,'siteId','Site','text',[['','Tous']]);
 const activity=field(form,'activity','Activité','text',[['','Toutes']]);
 const category=field(form,'category','Catégorie','text',[['','Toutes']]);
 const sub=field(form,'subcategory','Sous-catégorie','text',[['','Toutes']]);
 field(form,'direction','Sens','text',[['','Tous'],...directions]);
 const payment=field(form,'payment','Moyen de paiement','text',[['','Tous'],['cash','Caisse'],['bank','Banque'],...payments.slice(2)]);
 const account=field(form,'accountId','Compte ou caisse','text',[['','Tous']]);
 for(const select of form.querySelectorAll('select'))select.required=false;
 node('button','Appliquer',form,{type:'submit'});
 const active=node('p','',parent,{class:'active-filters'});
 const totals=node('article',null,parent), rows=node('div',null,parent);
 let offset=0, visibleRevision=0, generation=0, data;
 const more=action(parent,'Afficher plus',()=>run(()=>load(false,true),parent));more.hidden=true;
 const reload=refreshControl(parent,load);
 action(form,'Réinitialiser',()=>{
  for(const element of form.querySelectorAll('select'))element.selectedIndex=0;
  syncFilters();
  void reload();
 });
 action(parent,'Consulter le journal des événements',()=>inspectEventJournal(data));
 action(parent,'Exporter les opérations effectives',()=>run(()=>exportFinance('effective'),parent));
 action(parent,'Exporter l’historique des événements',()=>run(()=>exportFinance('history'),parent));
 function syncFilters(){
  toggle(from,period.value==='custom');toggle(to,period.value==='custom');to.min=from.value;
  const records=data?.records ?? [];
  setAccountOptions(account,data ?? {},records.filter(r=>r.kind==='account' && (!currency.value || r.currency===currency.value)),'Tous');
  const categories=(data?.categories ?? []).filter(c=>!activity.value || c.activity===activity.value);
  setOptions(category,categories.map(c=>[c.id,c.label]),{blank:'Toutes'});
  setOptions(sub,(categories.find(c=>c.id===category.value)?.subcategories ?? []).map(s=>[s.id ?? s,s.label ?? s]),{blank:'Toutes'});
 }
 function query(){
  return {...financeScope('details'),source:source.value,...Object.fromEntries(new FormData(form))};
 }
 async function load(force=false,append=false){
  const current=++generation;
  more.disabled=true;
  let result;
  const filters=append?operationFilters:(operationFilters?.restore?operationFilters:query());
  const {restore,...selected}=filters;
  operationFilters=selected;
  try{result=await read({...selected,offset:append?offset:0},{force});}
  finally{if(current===generation)more.disabled=false;}
  if(current!==generation || !parent.isConnected)return;
  if(append && result.revision!==visibleRevision){await load(true);return;}
  if(!append){
   data=result;visibleRevision=result.revision;rows.replaceChildren();totals.replaceChildren();
   setOptions(site,siteOptions(result.sites));
   setOptions(activity,result.activities.map(a=>[a.id,a.label]),{blank:'Toutes'});
   if(operationFilters?.source===source.value){
    for(const name of ['siteId','activity','currency','direction','payment','category','subcategory','accountId']){
     syncFilters();
     const select=form.elements.namedItem(name), value=operationFilters[name];
     if([...select.options].some(o=>o.value===value))select.value=value;
    }
   }
   syncFilters();
   active.textContent=[...form.querySelectorAll('select')].filter(e=>e.value).map(e=>e.selectedOptions[0]?.textContent).join(' · ');
   if(result.start)node('p',frenchDate(result.start)+' au '+frenchDate(result.end),totals);
   else if(source.value==='v1')node('p','Historique réel · première opération disponible jusqu’au '+frenchDate(result.end),totals);
   else{
    node('p','Cycle ouvert de chaque compte · jusqu’au '+frenchDate(result.end),totals);
    const boundaries=result.boundaries;
    if(boundaries.length){
     const detail=node('details',null,totals);node('summary','Dates par compte',detail);
     for(const b of boundaries)node('p',(result.records.find(a=>a.id===b.accountId)?.label ?? 'Compte')+' · '+(b.date?(b.closed?'Clôture du ':'Ouverture du ')+frenchDate(b.date):'Première opération disponible'),detail);
    }
   }
   for(const [code,t] of Object.entries(result.totals)){
    if(currency.value && code!==currency.value)continue;
    const fm=cents=>currencyMoney(cents/100,code);
    node('p',code+' · Entrées '+fm(t.in)+' · Sorties '+fm(t.out)+' · Différence '+fm(t.in-t.out)+' · '+t.count+' opération(s)',totals);
   }
   if(!result.rows.length)node('p','Aucune opération pour ces filtres.',rows);
  }
  for(const t of result.rows){
   const row=node('article',null,rows,{class:'operation-row'});
   const title=(t.adjustment?'Correction · ':'')+categoryTitle(data,t);
   node('strong',title,row);
   node('p',[frenchDate(t.operationDate),t.siteId?siteName(data.sites,t.siteId):'',t.description || t.person || t.tenant,
    Number.isFinite(t.amount)?currencyMoney(t.amount,t.currency ?? 'DZD'):''].filter(Boolean).join(' · '),row);
   action(row,'Consulter',()=>t.operationId?run(()=>inspectOperation(t.operationId,data,reload),parent):
    editDialog('Détail de l’opération historique',f=>operationValues(f,t,data)));
  }
  offset=result.nextOffset;more.hidden=offset===null;
 }
 source.onchange=()=>{operationFilters=null;for(const element of form.querySelectorAll('select'))element.selectedIndex=0;void reload();};
 form.onchange=syncFilters;
 formSubmit(form,reload);
 if(operationFilters){
  operationFilters={...operationFilters,restore:true};source.value=operationFilters.source;
  for(const name of ['period','start','end'])if(operationFilters[name])form.elements.namedItem(name).value=operationFilters[name];
 }
 syncFilters();void reload();
}
function operationValues(parent,t,data){
 if(!t){node('p','Opération annulée.',parent);return;}
 table(parent,['Champ','Valeur'],[
  ['Date de réalisation',frenchDate(t.operationDate)],['Date d’enregistrement',frenchDate(t.createdAt)],
  ['Réalisé par',t.performedBy],['Enregistré par',recorderLabel(t.recordedBy)],['Provenance ou destination',t.counterparty],
  ['Remboursement prévu',t.dueDate && frenchDate(t.dueDate)],
  ['Sens',directions.find(([id])=>id===t.direction)?.[1]],['Site',t.siteId && siteName(data.sites,t.siteId)],
  ['Activité',t.activityLabel ?? data.activities?.find(a=>a.id===t.activity)?.label],['Catégorie',categoryTitle(data,t)],
  ['Sous-catégorie',t.subcategory],['Bien',t.unit],['Locataire',t.tenant],['Personne',t.person || t.beneficiary],
  ['Référence',t.meterLabel],['Période',t.periodStart?frenchDate(t.periodStart)+' au '+frenchDate(t.periodEnd):t.period],
  ['Montant',Number.isFinite(t.amount)?currencyMoney(t.amount,t.currency ?? 'DZD'):''],
  ['Commentaire',t.description || t.reason],
  ...(t.movements ?? []).map(m=>['Mouvement',[
   data.records?.find(r=>r.id===m.accountId)?.label,currencyMoney(m.cents/100,data.records?.find(r=>r.id===m.accountId)?.currency ?? t.currency)
  ].filter(Boolean).join(' · ')])
 ].filter(([,v])=>v));
}
async function inspectOperation(operationId,data,reload){
 const result=await read({...financeScope('operation'),operationId});
 if(!view.isConnected)return;
 const t=result.effective;
 editDialog('Détail de l’opération',form=>{
  operationValues(form,t,data);
  const history=node('details',null,form);node('summary','Historique',history);
  const kinds={transaction:'Saisie originale',information:'Information',correct:'Correction',reclassify:'Reclassement',cancel:'Annulation'};
  for(const event of result.history){
   const branch=node('details',null,history);
   node('summary',kinds[event.kind]+' · '+frenchDate(event.createdAt),branch);
   if(event.performedBy)node('p','Réalisé par · '+event.performedBy,branch);
   if(event.actor)node('p','Enregistré par · '+recorderLabel(event.actor),branch);
   if(event.reason)node('p',event.reason,branch);
   if(event.closures?.length)node('p','Correction rattachée à une clôture · effet financier dans le cycle ouvert.',branch);
   if(event.movements?.length)node('p','Effet financier · '+event.movements.map(x=>frenchDate(x.date)).join(' / '),branch);
   if(event.before){node('h4','Avant',branch);operationValues(branch,event.before,data);}
   if(event.after){node('h4','Après',branch);operationValues(branch,event.after,data);}
   if(event.kind==='transaction')operationValues(branch,result.original,data);
  }
  const go=(command,title)=>{
   form.closest('dialog').close();
   editDialog(title,editor=>{
    let values=()=>({});
    const performer=performerField(editor,data.records);
    if(command==='correct'){
     const amount=numeric(editor,'amount','Montant',t.amount);
     amount.min='.01';
     const date=input(editor,'date','Date de réalisation',t.operationDate,'date');
     const destination=t.type==='exchange'?numeric(editor,'destination','Montant destination',t.destinationAmount):null;
     const records=data.records ?? [];
     const changeAccount=(movement,index)=>{
      const prior=records.find(r=>r.id===movement.accountId);
      const account=field(editor,index===0?'accountId':'destinationId',index===0?'Compte ou caisse':'Destination','text',[]);
      const bank=t.type==='withdrawal' && index===0 || t.type==='deposit' && index===1 || t.activity==='bank-costs';
      const cash=t.type==='withdrawal' && index===1 || t.type==='deposit' && index===0;
      const allowed=records.filter(r=>r.id===prior?.id || r.kind==='account' && r.active && r.currency===prior?.currency &&
       (!bank || r.type==='bank') && (!cash || r.type==='cash'));
      setAccountOptions(account,data,allowed,null);
      account.value=movement.accountId;
      return account;
     };
     const accounts=(t.movements ?? []).map(changeAccount);
     const description=input(editor,'description','Description',t.description,'text',null,true);
     description.maxLength=300;
     values=()=>({amount:Number(amount.value),operationDate:date.value,destinationAmount:destination?Number(destination.value):undefined,
      accountId:accounts[0]?.value,destinationId:accounts[1]?.value,description:description.value.trim()});
    }
    if(command==='reclassify'){
     const categories=data.categories.filter(c=>c.active!==false);
     const category=input(editor,'category','Catégorie',t.category,'text',categories.map(c=>[c.id,
      (data.activities.find(a=>a.id===c.activity)?.label ?? '')+' · '+c.label]));
     const subcategory=field(editor,'subcategory','Sous-catégorie','text',[]);
     function options(){
      const subs=categories.find(c=>c.id===category.value)?.subcategories.filter(s=>typeof s==='string' || s.active && [t.direction,'both'].includes(s.sense)) ?? [];
      setOptions(subcategory,subs.map(s=>[s.id ?? s,s.label ?? s]),{blank:'Choisir'});toggle(subcategory,subs.length>0);
     }
     category.onchange=options;options();subcategory.value=t.subcategoryId ?? t.subcategory;
     values=()=>({categoryId:category.value,subcategoryId:subcategory.disabled?undefined:subcategory.value});
    }
    if(command==='cancel')node('p','L’annulation neutralise les effets financiers et conserve la saisie originale.',editor);
    const reason=field(editor,'reason',command==='information'?'Information à ajouter':'Motif');reason.maxLength=300;
    return ()=>({action:command,operationId,reason:reason.value.trim(),...values(),performedBy:performer.value.trim()});
   },async (change,requestId)=>{
    await api({action:'finance.write',command:change,requestId,expectedRevision:result.revision});
    return ()=>reload(false,true);
   });
  };
  if(user.role!=='reader')action(form,'Ajouter une information',()=>go('information','Ajouter une information'));
  if(user.role==='admin' && t){
   action(form,'Corriger l’opération',()=>go('correct','Corriger l’opération'));
   if(!t.type)action(form,'Reclasser l’opération',()=>go('reclassify','Reclasser l’opération'));
   action(form,'Annuler l’opération',()=>go('cancel','Annuler l’opération'));
  }
 });
}
function inspectEventJournal(data){
 editDialog('Journal des événements',form=>{
  const list=node('div',null,form);
  let offset=0, revision, more;
  async function load(){
   const page=await read({...financeScope('export'),mode:'history',offset});
   if(!form.isConnected)return;
   if(revision!==undefined && page.revision!==revision)throw Error('Le journal a changé. Rouvrez la consultation.');
   revision=page.revision;
   const labels={transaction:'Saisie',information:'Information',correct:'Correction',reclassify:'Reclassement',
    cancel:'Annulation',draft:'Comptage à valider',validate:'Comptage validé',regularization:'Régularisation',close:'Clôture',opening:'Solde initial'};
   if(page.rows.length)table(list,['Date','Événement','Catégorie ou caisse','Montant','Motif','Réalisé par','Enregistré par'],page.rows.map(row=>[
    frenchDate(row.createdAt),labels[row.kind],row.categoryLabel ?? data?.records?.find(a=>a.id===row.accountId)?.label,
    Number.isFinite(row.amount)?currencyMoney(row.amount,row.currency ?? 'DZD'):'',row.reason ?? row.comment,row.performedBy,recorderLabel(row.actor)
   ]));
   else node('p','Aucun événement enregistré.',list);
   offset=page.nextOffset;more.hidden=offset===null;
  }
  more=action(form,'Afficher plus',()=>run(load,form));more.hidden=true;
  void run(load,form);
 });
}
async function exportFinance(mode){
 const rows=[];
 let revision,offset=0;
 do{
  const result=await request('api',{...financeScope('export'),mode,offset});
  if(revision!==undefined && revision!==result.revision)throw Error('Le journal a changé. Relancez l’export.');
  revision=result.revision;rows.push(...result.rows);offset=result.nextOffset;
 }while(offset!==null);
 downloadWorkbook(rows,mode);
 notice('Export Excel préparé.','success');
}
function choiceButtons(parent,name,label,choices,initial){
 const container=node('div',null,parent,{class:'choice-buttons',role:'group','aria-label':label});
 const control=node('input',null,container,{type:'hidden',name,value:initial});
 const buttons=choices.map(([value,text])=>action(container,text,()=>{
  if(control.value===value)return;
  control.value=value;refresh();control.dispatchEvent(new Event('change',{bubbles:true}));
 },{'data-choice':value}));
 function refresh(){buttons.forEach((b,index)=>b.setAttribute('aria-pressed',String(choices[index][0]===control.value)));}
 refresh();
 return {container,control,refresh,get value(){return control.value;}};
}
function showFieldError(control,text){
 if(!control || control.disabled)return;
 const label=control.parentElement;
 let error=label.querySelector('.field-error');
 if(!error)error=node('span','',label,{class:'field-error'});
 error.id='error-'+control.name;error.textContent=text;
 control.setAttribute('aria-invalid','true');control.setAttribute('aria-describedby',error.id);
 const options=control.closest('details');if(options)options.open=true;
}
function bindFieldErrors(form){
 form.addEventListener('invalid',e=>showFieldError(e.target,e.target.validationMessage),true);
 form.addEventListener('input',e=>{
  e.target.parentElement?.querySelector('.field-error')?.remove();
  e.target.removeAttribute('aria-invalid');e.target.removeAttribute('aria-describedby');
 });
}
function updateRequiredMarks(form){
 for(const control of form.elements){
  if(control.parentElement?.tagName!=='LABEL')continue;
  const label=control.parentElement;
  label.querySelector('.required-mark')?.remove();
  if(!control.disabled && control.required)control.before(node('span','*',null,{class:'required-mark','aria-hidden':'true'}));
 }
}
function ownerGroups(records,accounts){
 const grouped=new Map();
 for(const account of accounts){
  if(!grouped.has(account.ownerId))grouped.set(account.ownerId,[]);
  grouped.get(account.ownerId).push(account);
 }
 return [...grouped].map(([owner,list])=>({
  owner,label:records.find(o=>o.id===owner)?.label ?? 'Titulaire',list:list.sort((a,b)=>a.currency.localeCompare(b.currency) || a.label.localeCompare(b.label,'fr'))
 })).sort((a,b)=>a.label.localeCompare(b.label,'fr'));
}
function setAccountOptions(select,data,accounts,blank){
 const previous=select.value;
 select.replaceChildren();
 if(blank)node('option',blank,select,{value:''});
 for(const group of ownerGroups(data.records ?? [],accounts)){
  const section=node('optgroup',null,select,{label:group.label});
  for(const a of group.list)node('option',a.label+' · '+group.label+' · '+a.currency,section,{value:a.id});
 }
 if([...select.options].some(o=>o.value===previous))select.value=previous;
}
function entry(parent){
 node('h2','Saisie — TEST REC',parent);
 if(!enabled){node('p',messages.REC_BACKEND_DISABLED,parent);return;}
 run(async()=>{
  let data=await read(financeScope('entry'));
  if(!parent.isConnected)return;
  let rentals=data.rentals ?? (await read(legacyReference)).units;
  if(!parent.isConnected)return;
  const f=node('form',null,parent),fields=node('fieldset',null,f,{class:'finance-fields'});
  const direction=choiceButtons(fields,'direction','Sens de l’opération',directions,'in');
  const activity=field(fields,'activity','Bien ou activité','text',[...data.activities.map(a=>[a.id,a.label]),...treasuryPools]);
  const category=field(fields,'category','Catégorie','text',[]);
  const sub=field(fields,'subcategory','Sous-catégorie','text',[]);
  const site=field(fields,'siteId','Site','text',[]);
  const unit=field(fields,data.sites?'bienId':'unit','Bien','text',[]);
  const tenant=field(fields,'bailId','Locataire','text',[]);
  const rentalStatus=node('span','',tenant.parentElement,{class:'rental-status','aria-live':'polite'});
  const periodMode=field(fields,'periodMode','Période du loyer','text',[['month','Mois complet'],['custom','Période personnalisée']]);
  const period=field(fields,'period','Mois et année','month');period.value=localDate().slice(0,7);
  period.pattern='[0-9]{4}-(0[1-9]|1[0-2])';
  period.placeholder='AAAA-MM';
  const periodStart=field(fields,'periodStart','Du','date');
  const periodEnd=field(fields,'periodEnd','Au','date');
  const sourceAccount=field(fields,'accountId','Compte ou caisse','text',[]);
  const targetAccount=field(fields,'destinationId','Compte ou caisse de destination','text',[]);
  const counterparty=field(fields,'counterparty','Provenance ou destination');counterparty.maxLength=120;
  const targetAmount=numeric(fields,'destinationAmount','Montant destination');
  const fee=numeric(fields,'fee','Frais en devise source','',true);
  const person=field(fields,'person','Personne concernée');
  const loan=field(fields,'loanId','Prêt ou emprunt à rembourser','text',[]);
  const dueDate=field(fields,'dueDate','Remboursement prévu','date');dueDate.required=false;
  const beneficiary=field(fields,'beneficiary','Bénéficiaire');
  const chargeYear=field(fields,'chargeYear','Année','number');chargeYear.min='1900';chargeYear.max='9999';
  chargeYear.value=localDate().slice(0,4);
  const chargeFrequency=field(fields,'chargeFrequency','Fréquence','text',
   [['monthly','Mensuelle'],['quarterly','Trimestrielle'],['annual','Annuelle']]);
  const chargePeriod=field(fields,'chargePeriod','Période concernée','text',[]);
  const meter=field(fields,'meterId','Référence ou compteur','text',[]);meter.required=false;
  const meterLabel=field(fields,'meterLabel','Référence ponctuelle');
  const property=field(fields,'propertyId','Appartement ou local','text',[]);property.required=false;
  const contractor=field(fields,'contractorId','Intervenant','text',[]);contractor.required=false;
  const amount=field(fields,'amount','Montant (DA)','number');amount.min='.01';amount.max='100000000';amount.step='.01';
  amount.inputMode='decimal';
  fields.insertBefore(amount.parentElement,sourceAccount.parentElement);
  const performer=performerField(fields,data.records);
  const description=field(fields,'description','Commentaire');description.required=false;description.maxLength=300;
  const options=node('details',null,fields,{class:'entry-options'});
  node('summary','Options complémentaires',options);
  const date=field(options,'operationDate','Date de réalisation','date');date.value=localDate();
  const currency=choiceButtons(options,'currency','Devise',[['DZD','DZD'],['EUR','EUR']],'DZD');
  const payment=choiceButtons(options,'payment','Moyen de paiement',[['cash','Caisse'],['bank','Banque']],'cash');
  const submit=node('button','Prévisualiser',fields,{type:'submit'});
  const preview=node('article',null,parent,{class:'entry-preview'});preview.hidden=true;
  let candidates=[],pending=null,version=0,writing=false;
  const special=()=>treasuryPools.some(([id])=>id===activity.value);
  const currentType=()=>special()?category.value:'';
  const incomingBank=()=>activity.value==='bank' && direction.value==='in';
  const optionsForType=()=>activity.value==='bank'?
   (incomingBank()?['deposit','transfer','exchange','bankIn']:['withdrawal','transfer','exchange','bankOut'])
    .map(id=>[id,treasuryTypes[id][0]]):
   ['loanGranted','borrowing','loanRepaid','debtRepaid'].filter(id=>treasuryTypes[id][1]===direction.value)
    .map(id=>[id,treasuryTypes[id][0]]);
  const permits=sense=>!sense || sense==='both' || sense===direction.value;
  function refreshActivities(){
   setOptions(activity,[...data.activities.filter(a=>a.id!=='bank-costs' && a.active!==false && permits(a.sense) &&
    data.categories.some(c=>c.activity===a.id && c.active!==false && permits(c.sense) &&
     (c.id!=='loyer' && c.behavior!=='rent' || direction.value==='in')))
    .sort((a,b)=>(a.order ?? 0)-(b.order ?? 0)).map(a=>[a.id,a.siteId?(a.rental?'Location':a.id==='headm'?'Construction':
     a.id.endsWith('-depenses')?'Maintenance, charges et impôts':a.label):a.label,a.siteId?siteName(data.sites,a.siteId):undefined]),
    ...treasuryPools],{blank:'Choisir un bien ou une activité'});
  }
  const currentCategory=()=>data.categories.find(c=>c.id===category.value);
  const behavior=()=>currentCategory()?.behavior || ({loyer:'rent',caution:'deposit'})[category.value];
  const selectionKey=u=>data.sites?u.bienId:u.num;
  const rentalKey=u=>u.bailId || 'legacy';
  let lastSuggestedAmount='',lastRentalMonth;
  function suggestCycle(){
   if(periodMode.value!=='custom' || periodStart.value || periodEnd.value)return;
   const day=data.cycles?.[tenant.value];
   if(!day)return;
   const [year,month,current]=date.value.split('-').map(Number);
   if(!year || !month || !current)return;
   const start=new Date(Date.UTC(year,month-(current<day?2:1),day));
   const end=new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+1,day-1));
   periodStart.value=start.toISOString().slice(0,10);
   periodEnd.value=end.toISOString().slice(0,10);
   periodEnd.min=periodStart.value;
   return true;
  }
  function showTenant(keepSelection=false){
   const previous=tenant.value;
   const matches=candidates.filter(u=>selectionKey(u)===unit.value);
   const incompatible=keepSelection && previous && !matches.some(u=>rentalKey(u)===previous);
   setOptions(tenant,matches.map(u=>[rentalKey(u),u.locataire+(matches.length>1 && u.depart?' — sortie '+u.depart:'')]),
    matches.length===1 && !incompatible?{}:{blank:'Choisir un locataire'});
   const u=matches.find(u=>rentalKey(u)===tenant.value);
   const from=periodMode.value==='custom'?periodStart.value:period.value && period.value+'-01';
   const rentDate=from && u?.arrivee && from<u.arrivee?u.arrivee:from;
   const suggested=behavior()==='rent'?(u?.loyers?.find(l=>!l.effet || l.effet<=(rentDate || date.value))?.montant ?? u?.loyer):u?.caution;
   const nextAmount=suggested>0?String(suggested):'';
   if(!amount.value || amount.value===lastSuggestedAmount)amount.value=nextAmount;
   lastSuggestedAmount=nextAmount;
   return Boolean(incompatible);
  }
  function showRentals(keepSelection=false){
   const rent=behavior()==='rent',caution=behavior()==='deposit',refund=caution && direction.value==='out';
   for(const control of [unit,tenant])toggle(control,rent || caution);
   toggle(periodMode,rent);
   toggle(period,rent && periodMode.value==='month');
   toggle(periodStart,rent && periodMode.value==='custom');
   toggle(periodEnd,rent && periodMode.value==='custom');
   periodEnd.min=periodStart.value;
   rentalStatus.textContent='';
   if(!rent && !caution)return;
   const previousUnit=unit.value;
   const monthly=periodMode.value==='month';
   if(rent && monthly)lastRentalMonth=period.value;
   const from=monthly?period.value && period.value+'-01':periodStart.value;
   const arrivesBeforePeriodEnd=u=>monthly?(!period.value || u.arrivee.slice(0,7)<=period.value):
    (!periodEnd.value || u.arrivee<=periodEnd.value);
   candidates=rentals.filter(u=>u.locataire && (!data.sites || u.siteId===site.value) && (u.actif!==false && !['travaux','construction','indisponible'].includes(u.disponibilite) || refund) &&
    (rent?(!u.arrivee || arrivesBeforePeriodEnd(u)) && (!u.depart || !from || from<u.depart):
     (!u.arrivee || u.arrivee<=date.value) && (!u.depart || date.value<u.depart || refund)));
   const rentalGroup=u=>data.sites?.find(s=>s.id===u.siteId)?.nom==='Maison'?'Location':
    u.type==='Local'?'Locaux commerciaux':/^F[0-9]+$/.test(u.type)?'Appartements':undefined;
   const units=new Map(candidates.map(u=>[selectionKey(u),[selectionKey(u),u.num+' — '+u.type,rentalGroup(u)]]));
   const incompatibleUnit=keepSelection && previousUnit && !units.has(previousUnit);
   setOptions(unit,[...units.values()].sort(([,a],[,b])=>a.localeCompare(b)),
    units.size===1 && !incompatibleUnit?{}:{blank:'Choisir un bien'});
   const incompatibleTenant=showTenant(keepSelection);
   if(rent && suggestCycle())return showRentals(true);
   if(!rent){
    if(incompatibleUnit || incompatibleTenant)rentalStatus.textContent='Ce bail ne correspond plus à la date de la caution. Choisissez un bail compatible.';
    return;
   }
   if(incompatibleUnit || incompatibleTenant)rentalStatus.textContent=
    'Le bien ou le bail sélectionné ne correspond pas à cette période locative. Vérifiez la période ou choisissez un autre bail.';
   else if(!units.size)rentalStatus.textContent='Aucun bail ne correspond à cette période locative pour ce site.';
  }
  let eligibleSubs=[];
  function showCategory(){
   const c=currentCategory();
   eligibleSubs=(c?.subcategories ?? []).filter(s=>typeof s==='string' || s.active && permits(s.sense)).sort((a,b)=>(a.order ?? 0)-(b.order ?? 0));
   setOptions(sub,eligibleSubs.map(s=>typeof s==='string'?[s,s]:[s.id,c?.id==='loyer'?
    ({Apparemment:'Appartements',Locaux:'Locaux commerciaux'})[s.label] ?? s.label:s.label]),{blank:'Choisir une sous-catégorie'});
   toggle(sub,Boolean(c?.subcategories.length));
   amount.value='';lastSuggestedAmount='';
   submit.disabled=!(c || currentType()) || Boolean(c?.subcategories.length && !eligibleSubs.length);
   showRentals();showSpecific();
  }
  function showActivity(){
   const a=data.activities.find(a=>a.id===activity.value);
   const options=(data.sites ?? []).filter(s=>s.actif).map(s=>[s.id,siteName(data.sites,s.id)]);
   toggle(site,Boolean(data.sites) && !special() && !a?.siteId);
   if(special()){
    setOptions(category,optionsForType(),{blank:'Choisir une opération'});
    showCategory();return;
   }
   if(a?.siteId){setOptions(site,[[a.siteId,siteName(data.sites,a.siteId)]]);site.value=a.siteId;site.disabled=true;}
   else{setOptions(site,options,{blank:a?.siteRequired?'Choisir un site':'Sans site'});site.required=Boolean(a?.siteRequired);}
   setOptions(category,data.categories.filter(c=>c.activity===activity.value && c.active!==false && permits(c.sense) &&
    ((c.behavior || c.id)!=='rent' && c.id!=='loyer' || direction.value==='in')).sort((a,b)=>(a.order ?? 0)-(b.order ?? 0))
    .map(c=>[c.id,({ 'misc-out':'Dépenses diverses','misc-in':'Recettes diverses' })[c.id] ?? c.label,
     ['family-aid','donation'].includes(c.id)?'Aides et donations':undefined]),{blank:'Choisir une catégorie'});
   showCategory();
  }
  function showSpecific(){
   const type=currentType(),rule=currentCategory()?.rule;
   const linked=['withdrawal','deposit','transfer','exchange'].includes(type);
   const refund=['loanRepaid','debtRepaid'].includes(type);
   const kind=currentCategory()?.activity==='bank-costs'?'bank':payment.value;
   const bank=activity.value==='bank', external=['bankIn','bankOut'].includes(type);
   const bankOnly=bank && (external || ['deposit','withdrawal'].includes(type));
   const sourceFilter=a=>special()?(!bankOnly || a.type==='bank'):a.currency===(behavior()?'DZD':currency.value) && a.type===kind;
   const accounts=(data.records ?? []).filter(a=>a.kind==='account' && a.active && sourceFilter(a));
   const needsAccount=Boolean(data.records?.some(r=>r.kind==='account') || type || ['gift','periodic','misc','work'].includes(rule));
   const noChoice=!special() && kind==='cash' && accounts.length===1;
   setAccountOptions(sourceAccount,data,accounts,noChoice?null:'Choisir un compte ou une caisse');
   if(noChoice)sourceAccount.value=accounts[0].id;
   else if(!special() && kind==='cash' && !sourceAccount.value){
    const collective=data.records?.find(r=>r.ownerType==='collective') ?? data.records?.find(r=>r.id==='shared');
    const shared=accounts.filter(a=>a.ownerId===collective?.id);
    if(shared.length===1)sourceAccount.value=shared[0].id;
   }
   toggle(sourceAccount,needsAccount);
   sourceAccount.parentElement.hidden=!needsAccount || noChoice;
   const selected=data.records?.find(r=>r.id===sourceAccount.value);
   options.hidden=special();
   currency.container.hidden=special() || Boolean(behavior());
   payment.container.hidden=special() || currentCategory()?.activity==='bank-costs';
   amount.parentElement.firstChild.textContent='Montant ('+(selected?.currency || (behavior()?'DZD':currency.value))+')';
   sourceAccount.parentElement.firstChild.textContent=bankOnly?'Compte bancaire':'Compte ou caisse';
   targetAccount.parentElement.firstChild.textContent=incomingBank()?'Compte ou caisse de provenance':'Compte ou caisse de destination';
   toggle(counterparty,external);
   counterparty.parentElement.firstChild.textContent=type==='bankIn'?'Provenance':'Destination';
   date.parentElement.firstChild.textContent=behavior()?'Date de paiement':'Date de réalisation';
   if(special()){
    const firstSpecific=fields.children[3];
    fields.insertBefore(sourceAccount.parentElement,firstSpecific);
    fields.insertBefore(targetAccount.parentElement,sourceAccount.parentElement.nextSibling);
    fields.insertBefore(counterparty.parentElement,targetAccount.parentElement.nextSibling);
    fields.insertBefore(date.parentElement,counterparty.parentElement.nextSibling);
   }else{
    fields.insertBefore(sourceAccount.parentElement,performer.parentElement);
    fields.insertBefore(targetAccount.parentElement,sourceAccount.parentElement);
    fields.insertBefore(counterparty.parentElement,sourceAccount.parentElement);
    options.insertBefore(date.parentElement,currency.container);
   }
   toggle(targetAccount,linked);
   setOptions(targetAccount,accountOptions(data,a=>a.id!==selected?.id &&
    (!selected || (type==='exchange'?a.currency!==selected.currency:a.currency===selected.currency)) &&
    (type!=='withdrawal' || a.type==='cash') && (type!=='deposit' || a.type==='cash')),{blank:'Choisir la destination'});
   targetAmount.parentElement.firstChild.textContent=incomingBank()?'Montant prélevé à la provenance':'Montant reçu à destination';
   toggle(targetAmount,type==='exchange');toggle(fee,type==='exchange');
   toggle(person,['loanGranted','borrowing'].includes(type));toggle(loan,refund);
   toggle(dueDate,['loanGranted','borrowing'].includes(type));dueDate.min=date.value;
   setOptions(loan,(data.loans ?? []).filter(l=>l.type===(type==='loanRepaid'?'loanGranted':'borrowing') &&
    (!selected || l.currency===selected.currency)).map(l=>[l.id,l.person+' · '+frenchDate(l.date)+' · '+currencyMoney(l.remainingCents/100,l.currency)+' restant']),{blank:'Choisir une référence'});
   toggle(beneficiary,rule==='gift');
   const periodic=rule==='periodic';
   const estatePeriodic=/^(maison|azzouni|haddam)-(charges|impots)$/.test(category.value);
   const estateMaintenance=/^(maison|azzouni|haddam)-maintenance$/.test(category.value);
   const maintenanceKind=estateMaintenance?sub.value.slice(category.value.length+1):'';
   const frequency=estatePeriodic?chargeFrequency.value:eligibleSubs.find(s=>s.id===sub.value)?.frequency ?? currentCategory()?.frequency;
   const referenceNeeded=periodic && category.value!=='property-taxes';
   const dwelling=maintenanceKind==='appartements', commercial=maintenanceKind==='locaux';
   for(const c of [chargeYear,chargePeriod])toggle(c,periodic);
   toggle(chargeFrequency,estatePeriodic);
   toggle(property,periodic || dwelling || commercial);
   property.required=dwelling || commercial;
   property.parentElement.firstChild.textContent=dwelling?'Appartement':commercial?'Local commercial':'Appartement ou local';
   toggle(meter,referenceNeeded);
   const described=['travaux','entretien','maintenance'].includes(category.value) || ['maintenance','work'].includes(rule);
   site.required=periodic || described || Boolean(data.activities.find(a=>a.id===activity.value)?.siteRequired);
   const count=periodCount[frequency] ?? 0;
   setOptions(chargePeriod,count?Array.from({length:count},(_,i)=>[String(i+1),(periodNames[frequency] || '')+' · '+(i+1)]):[['0','Ponctuelle']]);
   const historicalMeterCategory=estatePeriodic && (category.value.endsWith('-impots')?'property-taxes':
    ['sonelgaz','opeor'].find(kind=>sub.value===category.value+'-'+kind));
   setOptions(meter,(data.records ?? []).filter(r=>r.kind==='meter' && r.active && r.siteId===site.value &&
    (r.categoryId===category.value || r.categoryId===historicalMeterCategory)).map(r=>[r.id,r.label]),{blank:'Référence ponctuelle'});
   toggle(meterLabel,referenceNeeded && !meter.value);
   meterLabel.required=!estatePeriodic;
   setOptions(property,(data.properties ?? []).filter(u=>u.siteId===site.value &&
    (!dwelling && !commercial || u.active!==false && (dwelling?/^F[0-9]+$/.test(u.type):u.type==='Local')))
    .map(u=>[u.id,u.label]),{blank:property.required?'Choisir le logement concerné':'Le bien dans son ensemble'});
   toggle(contractor,rule==='work');
   setOptions(contractor,(data.records ?? []).filter(r=>r.kind==='contractor' && r.active).map(r=>[r.id,r.label]),{blank:'Non renseigné'});
   description.required=['misc','gift'].includes(rule) || (estateMaintenance?!['appartements','locaux','communs'].includes(maintenanceKind):described) || category.value==='divers';
   description.setCustomValidity(description.required && description.value && !description.value.trim()?'Saisissez une description.':'');
   person.parentElement.firstChild.textContent=type==='borrowing'?'Prêteur':'Bénéficiaire';
   updateRequiredMarks(f);
  }
  direction.control.onchange=()=>{refreshActivities();showActivity();};
  activity.onchange=showActivity;
  category.onchange=showCategory;
  site.onchange=()=>{showRentals();showSpecific();};
  sourceAccount.onchange=meter.onchange=sub.onchange=chargeFrequency.onchange=currency.control.onchange=payment.control.onchange=showSpecific;
  unit.onchange=tenant.onchange=()=>{
   rentalStatus.textContent='';
   showTenant();
   if(behavior()==='rent' && suggestCycle())showRentals(true);
   updateRequiredMarks(f);
  };
  date.onchange=()=>{dueDate.min=date.value;if(behavior()==='deposit')showRentals(true);};
  const refreshRentalPeriod=()=>{showRentals(true);updateRequiredMarks(f);};
  periodMode.onchange=periodStart.onchange=periodEnd.onchange=refreshRentalPeriod;
  period.oninput=period.onchange=()=>{
   if(period.value!==lastRentalMonth && period.validity.valid)refreshRentalPeriod();
  };
  description.oninput=()=>description.setCustomValidity(description.required && !description.value.trim()?'Saisissez une description.':'');
  let restoredRequest=savedDraft?.userId===user?.id?savedDraft.pending:null;
  const restoration=entryShortcut ?? (savedDraft?.userId===user?.id?savedDraft.values:null);
  entryShortcut=null;
  refreshActivities();showActivity();
  if(restoration){
   for(const name of ['direction','currency','payment','operationDate','activity','category','siteId','subcategory','periodMode','period',
    'periodStart','periodEnd','bienId','unit','bailId','accountId','destinationId','loanId']){
    const control=f.elements.namedItem(name), value=restoration[name];
    if(control && value!==undefined){
     control.value=value;
     control.onchange?.();
    }
   }
   for(const [name,value] of Object.entries(restoration)){
    const control=f.elements.namedItem(name);if(control && !control.disabled)control.value=value;
   }
   for(const item of [direction,currency,payment])item.refresh();
   if(restoration.operationDate && restoration.operationDate!==localDate())options.open=true;
  }
  function remember(){
   savedDraft={userId:user?.id,values:Object.fromEntries(new FormData(f)),pending};
  }
  if(restoration)remember();
  bindFieldErrors(f);
  function invalidate(){version++;pending=null;restoredRequest=null;preview.replaceChildren();preview.hidden=true;}
  refreshControl(parent,async force=>{
   if(writing)return;
   invalidate();
   const next=await read(financeScope('entry'),{force});
   const nextRentals=next.rentals ?? (await read(legacyReference,{force})).units;
   if(!parent.isConnected)return;
   data=next;rentals=nextRentals;
   refreshActivities();
   showActivity();
  });
  f.addEventListener('input',()=>{invalidate();remember();});
  f.addEventListener('change',()=>{invalidate();remember();});
  formSubmit(f,async()=>{
   if(writing || pending || !category.value)return;
   requireCurrent(data);
   const current=version,transaction=Object.fromEntries(new FormData(f));
   delete transaction.currency;delete transaction.periodMode;
   transaction.amount=Number(transaction.amount);
   transaction.performedBy=performer.value.trim();
   if(!transaction.dueDate)delete transaction.dueDate;
   if(transaction.description!==undefined)transaction.description=transaction.description.trim();
   for(const name of ['chargeYear','chargePeriod','destinationAmount','fee']){
    if(transaction[name]==='')delete transaction[name];
    else if(Object.hasOwn(transaction,name))transaction[name]=Number(transaction[name]);
   }
   if(special()){
    transaction.type=transaction.category;
    transaction.direction=treasuryTypes[transaction.type][1];
    if(incomingBank() && transaction.destinationId){
     [transaction.accountId,transaction.destinationId]=[transaction.destinationId,transaction.accountId];
     if(transaction.type==='exchange') [transaction.amount,transaction.destinationAmount]=[transaction.destinationAmount,transaction.amount];
    }
    delete transaction.activity;delete transaction.category;delete transaction.payment;
   }
   else if(data.sites)transaction.siteId=site.value;
   if(eligibleSubs.some(s=>typeof s!=='string' && s.id===transaction.subcategory)){
    transaction.subcategoryId=transaction.subcategory;delete transaction.subcategory;
   }
   if(!special())transaction.payment=sourceAccount.disabled?payment.value:
    data.records?.find(a=>a.id===transaction.accountId)?.type ?? payment.value;
   if(transaction.bailId==='legacy')delete transaction.bailId;
   const retry=restoredRequest && JSON.stringify(restoredRequest.transaction)===JSON.stringify(transaction)?restoredRequest:null;
   let result;
   try{result=retry?{transaction:retry.preview,revision:retry.expectedRevision,previewHash:retry.previewHash}:await api({action:'finance.preview',multisite:true,scope:'entry',transaction});}
   catch(error){
    const target={INVALID_ACCOUNT:'accountId',INVALID_LOAN:'loanId',DUPLICATE_RENT:'amount',
     INVALID_REFERENCE:behavior()?tenant.name:property.disabled?'siteId':property.name,INVALID_PERFORMER:'performedBy',INVALID_FINANCE:'amount'}[error.code];
    if(target)showFieldError(f.elements.namedItem(target),error.code==='INVALID_REFERENCE' && behavior()==='rent'?
     'Le bail doit correspondre au bien et à la période locative sélectionnés.' : error.message);
    throw error;
   }
   if(current!==version || !parent.isConnected)return;
   requireCurrent(data);
   pending={action:'finance.write',multisite:true,scope:'entry',transaction,expectedRevision:result.revision,previewHash:result.previewHash,requestId:retry?.requestId ?? crypto.randomUUID()};
   const submitBody=pending;
   preview.replaceChildren();preview.hidden=false;
   node('h3','Prévisualisation — TEST REC',preview);
   const t=result.transaction;
   table(preview,['Champ','Valeur'],[
    ['Sens',directions.find(([id])=>id===direction.value)?.[1]],['Activité',data.activities.find(a=>a.id===t.activity)?.label],
    ['Site',t.siteId && siteName(data.sites,t.siteId)],['Catégorie',category.selectedOptions[0].textContent],['Sous-catégorie',t.subcategory],['Bien',t.unit],['Locataire',t.tenant],
    ['Période',t.periodStart?frenchDate(t.periodStart)+' au '+frenchDate(t.periodEnd):t.period],['Date',frenchDate(t.operationDate)],['Mode de paiement',payments.find(([id])=>id===t.payment)?.[1]],
    ['Commentaire',t.description],
    ['Bénéficiaire',t.beneficiary],['Raison',t.reason],['Référence',t.meterLabel],
    ['Période de charge',t.chargeYear && [t.chargeYear,periodNames[t.frequency],t.chargePeriod || ''].filter(Boolean).join(' / ')],
    ['Personne',t.person],['Intervenant',t.contractorLabel],['Réalisé par',t.performedBy],
    ['Provenance ou destination',t.counterparty],['Remboursement prévu',t.dueDate && frenchDate(t.dueDate)],
    ['Montant',currencyMoney(t.amount,t.currency)],
    ['Mouvements',t.movements?.map(m=>{const a=data.records.find(r=>r.id===m.accountId);return a.label+' · '+currencyMoney(m.cents/100,a.currency);}).join(' / ')],
    ['Taux destination / source',rateLabel(t)],['Frais',t.feeCents?currencyMoney(t.feeCents/100,t.currency):'']
   ].filter(([,value])=>value));
   const confirm=node('button','Confirmer l’enregistrement de TEST',preview,{type:'button'});
   confirm.onclick=()=>{
    if(!pending || writing)return;
    writing=true;fields.disabled=true;confirm.disabled=true;
    run(async()=>{
     try{
      requireCurrent(data);
      remember();
      savedDraft.pending={...submitBody,preview:result.transaction};
      await api(submitBody);
      pending=null;
      savedDraft=null;
      if(parent.isConnected){show('entry');notice('Opération de test enregistrée.','success');}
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
const siteName=(sites,id)=>{
 const persisted=(sites ?? []).find(s=>s.id===id)?.nom;
 if(id==='depot' && (!persisted || ['Dépôt','Dépôt locatif','Azouni'].includes(persisted)))return 'Azzouni';
 if(id==='headm' && (!persisted || /^(HEADM|HEDAM)(?: — Construction| locatif)?$/i.test(persisted)))return 'Haddam';
 return persisted ?? id ?? 'Site non déterminé';
};
const siteOptions=(sites,financial=false)=>[['','Tous'],...(sites ?? []).map(s=>[s.id,siteName(sites,s.id)]),
 ...(financial?[['none','Sans site'],['unknown','Site non déterminé']]:[])];
function editDialog(title,build,save,confirmLabel='Enregistrer',confirmation){
 const dialog=node('dialog',null,view);
 dialog.addEventListener('close',()=>dialog.remove(),{once:true});
 node('h3',title,dialog);
 const form=node('form',null,dialog);
 const read=build(form);
 const check=confirmation?node('input',null,node('label',null,form,{class:'cash-choice'}),{type:'checkbox',required:true}):null;
 if(check)check.parentElement.append(confirmation);
 const status=node('p','',form,{role:'alert'});
 const submit=save?node('button',confirmLabel,form,{type:'submit'}):null;
 if(check){
  submit.disabled=true;
  form.addEventListener('input',event=>{
   if(event.target!==check)check.checked=false;
   submit.disabled=!check.checked;
  });
 }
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
   const data=read();
   if(check)data.confirmed=check.checked;
   const key=JSON.stringify(data);
   if(attempt?.key!==key)attempt={key,requestId:crypto.randomUUID()};
   const afterSave=await save(data,attempt.requestId);
   if(!dialog.isConnected)return;
   dialog.close();
   if(afterSave){
    notice('Modification enregistrée.','success');
    void afterSave();
   }
  }catch(e){status.dataset.tone='error';status.textContent='✕ Erreur — '+e.message;}
  finally{submit.disabled=Boolean(check && !check.checked);cancel.disabled=false;dialog.removeEventListener('cancel',guard);}
 });
 dialog.showModal();
}
const yesNo=[['true','Actif'],['false','Inactif']];
const senses=[['both','Entrée et sortie'],...directions];
function input(form,name,label,value='',type='text',options,optional=false){
 const control=field(form,name,label,type,options);control.value=value ?? '';control.required=!optional;return control;
}
function numeric(form,name,label,value,optional=false){
 const control=input(form,name,label,value,'number',null,optional);control.min='0';control.step='.01';control.inputMode='decimal';return control;
}
function configureCategories(parent){
 const filters=node('form',null,parent,{class:'finance-filters'});
 filters.onsubmit=e=>e.preventDefault();
 const status=field(filters,'status','Afficher les éléments','text',[['','Tous'],...yesNo]);
 const content=node('div',null,parent);
 const matches=item=>!status.value || String(item.active!==false)===status.value;
 const reload=refreshControl(parent,load);
 async function load(force=false){
   const data=await read(financeScope('settings'),{force});
   if(!parent.isConnected)return;
   const previous=[...content.querySelectorAll('details[open]')].map(e=>e.dataset.branch);
   content.replaceChildren();
   const persist=async (change,requestId)=>{
    requireCurrent(data);
    await api({action:'finance.configure',scope:'settings',...change,requestId,expectedRevision:data.revision});
    return ()=>reload(false,true);
   };
   const categoryEdit=(activity,c)=>editDialog(c?'Modifier la catégorie':'Ajouter une catégorie',form=>{
    const label=input(form,'label','Libellé',c?.label);label.maxLength=80;
    const sense=input(form,'sense','Sens autorisé',c?.sense ?? 'both','text',senses);
    const order=input(form,'order','Ordre',c?.order ?? 0,'number');
    const behavior=activity.rental?input(form,'behavior','Comportement locatif',c?.behavior || ({loyer:'rent',caution:'deposit'})[c?.id] || '',
     'text',[['','Aucun'],['rent','Loyer'],['deposit','Caution']],true):null;
    if(behavior && ['loyer','caution'].includes(c?.id))behavior.disabled=true;
    const rule=input(form,'rule','Type',c?.rule ?? 'ordinary','text',[['ordinary','Ordinaire'],['periodic','Charge ou impôt périodique']]);
    if(c?.rule && c.rule!=='ordinary'){if(c.rule!=='periodic')node('option',c.rule,rule,{value:c.rule});rule.value=c.rule;rule.disabled=true;}
    const freq=input(form,'frequency','Fréquence',c?.frequency ?? 'quarterly','text',Object.entries(periodNames));
    const showFrequency=()=>toggle(freq,rule.value==='periodic');rule.onchange=showFrequency;showFrequency();
    const id=c?.id || 'cat-'+crypto.randomUUID();
    return ()=>({category:{...c,id,activity:activity.id,label:label.value,active:c?.active!==false,sense:sense.value,order:Number(order.value),
     rule:rule.value,frequency:freq.disabled?undefined:freq.value,behavior:behavior?.value || '',subcategories:c?.subcategories ?? []}});
   },persist);
   const subEdit=(c,sub)=>editDialog(sub?'Modifier la sous-catégorie':'Ajouter une sous-catégorie',form=>{
    const existing=typeof sub==='string'?{label:sub}:sub;
    const label=input(form,'label','Libellé',existing?.label);label.maxLength=80;
    const sense=input(form,'sense','Sens autorisé',existing?.sense ?? 'both','text',senses);
    const order=input(form,'order','Ordre',existing?.order ?? 0,'number');
    const freq=c.rule==='periodic'?input(form,'frequency','Fréquence',existing?.frequency ?? '','text',[
     ['','Fréquence de la catégorie'],...Object.entries(periodNames)],true):null;
    const id=existing?.id || 'sub-'+crypto.randomUUID();
    return ()=>({category:{...c,subcategories:[...c.subcategories.filter(s=>s!==sub),{id,label:label.value,
     frequency:freq?.value || undefined,legacyLabel:typeof sub==='string'?sub:existing?.legacyLabel,active:existing?.active!==false,sense:sense.value,order:Number(order.value)}]}});
   },persist);
   const toggleItem=(c,sub)=>editDialog((sub?.active===false || !sub && c.active===false?'Réactiver':'Désactiver')+' '+(sub?.label ?? sub ?? c.label),
    form=>{node('p','Confirmer le changement de disponibilité pour la saisie.',form);
     const id='sub-'+crypto.randomUUID();
     return ()=>({category:sub?{...c,subcategories:c.subcategories.map(s=>s!==sub?s:typeof s==='string'?
       {id,label:s,legacyLabel:s,active:false,sense:'both',order:0}:{...s,active:!s.active})}:{...c,active:c.active===false}});
    },persist);
   function activityEdit(a){
    editDialog(a?'Modifier l’activité':'Ajouter une activité',form=>{
     const label=input(form,'label','Libellé',a?.label);label.maxLength=80;
     const sites=(data.sites ?? []).filter(s=>s.actif || s.id===a?.siteId);
     const rental=input(form,'rental','Type',String(a?.rental ?? true),'text',[['true','Location'],['false','Autre activité']]);
     const site=input(form,'site','Site fixe',a?.siteId ?? sites[0]?.id,'text',[['','Aucun'],...sites.map(s=>[s.id,siteName(sites,s.id)])],true);
     const siteRequired=input(form,'siteRequired','Site à la saisie',String(a?.siteRequired ?? false),'text',[['true','Obligatoire'],['false','Facultatif']]);
     const active=input(form,'active','État',String(a?.active!==false),'text',yesNo);
    const sense=input(form,'sense','Sens autorisé',a?.sense ?? 'both','text',senses);
    const order=input(form,'order','Ordre',a?.order ?? 0,'number');
    rental.disabled=site.disabled=Boolean(a);
    if(a)rental.value=String(Boolean(a.rental));
     const id=a?.id || 'act-'+crypto.randomUUID();
     return ()=>({activity:{id,label:label.value,siteId:site.value,rental:rental.value==='true',siteRequired:siteRequired.value==='true',active:active.value==='true',sense:sense.value,order:Number(order.value)}});
    },persist);
   }
   action(content,'Ajouter une activité',()=>activityEdit());
   for(const a of [...data.activities].sort((a,b)=>(a.order ?? 0)-(b.order ?? 0) || a.label.localeCompare(b.label,'fr'))){
    const categories=data.categories.filter(c=>c.activity===a.id &&
     (matches(c) || c.subcategories.some(matches)));
    if(!matches(a) && !categories.length)continue;
    const branch=node('details',null,content,{'data-branch':a.id});branch.open=previous.includes(a.id);
    node('summary',a.label+(a.active===false?' · Inactive':''),branch);
    action(branch,'✎',()=>activityEdit(a),{'aria-label':'Modifier '+a.label});
    action(branch,'Ajouter une catégorie',()=>categoryEdit(a));
    for(const c of categories.sort((a,b)=>(a.order ?? 0)-(b.order ?? 0))){
     const children=node('details',null,branch,{'data-branch':c.id});children.open=previous.includes(c.id);
     node('summary',c.label+(c.active===false?' · Inactive':''),children);
     action(children,'✎',()=>categoryEdit(a,c),{'aria-label':'Modifier '+c.label});
     action(children,c.active===false?'Réactiver':'Désactiver',()=>toggleItem(c));
     action(children,'Ajouter une sous-catégorie',()=>subEdit(c));
     for(const sub of c.subcategories.filter(matches).sort((a,b)=>(a.order ?? 0)-(b.order ?? 0))){
      const label=sub.label ?? sub;
      const line=node('p',label+(sub.active===false?' · Inactive':''),children);
      action(line,'✎',()=>subEdit(c,sub),{'aria-label':'Modifier '+label});
      action(line,sub.active===false?'Réactiver':'Désactiver',()=>toggleItem(c,sub));
     }
    }
   }
  }
  status.onchange=()=>void reload();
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
function users(parent){
 const filters=node('form',null,parent,{class:'finance-filters'});
 filters.onsubmit=e=>e.preventDefault();
 const role=field(filters,'role','Rôle','text',[['','Tous'],...Object.entries(labels)]);
 const status=field(filters,'status','État','text',[['','Tous'],...yesNo]);
 const list=node('article',null,parent);
 let accounts=[];
 const reload=refreshControl(parent,async()=>{
  accounts=(await request('users',{action:'list'})).users;
  if(parent.isConnected)display();
 });
 action(filters,'Ajouter un utilisateur',()=>edit());
 filters.onchange=display;
 function display(){
  list.replaceChildren();
  table(list,['Identifiant','Nom','Rôle','Statut','Action'],accounts.filter(a=>
   (!role.value || a.role===role.value) && (!status.value || String(a.active)===status.value)).map(a=>[
   a.username,a.displayName,labels[a.role],a.active?'Actif':'Inactif',
   action(null,'✎',()=>edit(a),{'aria-label':'Modifier '+a.username})
  ]));
 }
 function edit(account){
  editDialog(account?'Modifier '+account.username:'Ajouter un utilisateur',form=>{
   const name=input(form,'username','Identifiant',account?.username);name.minLength=3;name.maxLength=64;
   name.autocomplete='off';name.autocapitalize='none';
   name.onchange=()=>{name.value=normalizeUsername(name.value);};
   const displayName=input(form,'displayName','Nom affiché',account?.displayName,'text',null,true);
   displayName.maxLength=100;
   const access=input(form,'role','Rôle',account?.role ?? 'reader','text',Object.entries(labels));
   const active=input(form,'active','État',String(account?.active ?? true),'text',yesNo);
   const password=input(form,'password',account?'Nouveau mot de passe':'Mot de passe',null,'password',null,!!account);
   password.autocomplete='new-password';password.maxLength=128;
   const limit=()=>{
    password.minLength=minimumPassword(access.value);
    password.required=!account || access.value==='admin' && account.role!=='admin';
    password.parentElement.firstChild.textContent=(account?'Nouveau mot de passe':'Mot de passe')+' ('+password.minLength+' caractères minimum)';
   };
   access.onchange=limit;limit();
   const current=field(form,'currentPassword','Votre mot de passe administrateur','password');
   current.autocomplete='current-password';
   return ()=>{
    if(password.value || password.required)checkPasswordLength(password.value,access.value);
    return {action:account?'update':'create',id:account?.id,version:account?.version,username:normalizeUsername(name.value),
     role:access.value,active:active.value==='true',displayName:displayName.value,password:password.value,currentPassword:current.value};
   };
  },async data=>{
   await request('users',data);
   return async()=>{
    const result=await request('session');
    if(!result.user){setSession(null);render();notice('Compte modifié. Reconnectez-vous.','success');}
    else await reload(false,true);
   };
  });
 }
 void reload();
}
function bank(parent){
 node('h2','Banque',parent);
 if(!enabled){node('p',messages.REC_BACKEND_DISABLED,parent);return;}
 if(user.role!=='reader'){
  for(const [direction,label] of directions)action(parent,label+' bancaire',()=>{
   entryShortcut={activity:'bank',direction,accountId:account.value};
   show('entry');
  });
 }
 const filters=node('form',null,parent,{class:'finance-filters'});
 filters.onsubmit=e=>e.preventDefault();
 const owners=field(filters,'owner','Titulaire','text',[['','Tous']]);
 const account=field(filters,'account','Compte ou caisse','text',[['','Tous']]);
 const currency=field(filters,'currency','Devise','text',[['','Toutes'],['DZD','DZD'],['EUR','EUR']]);
 const content=node('div',null,parent);
 let data,offset=0,generation=0;
 const reload=refreshControl(parent,load);
 function accounts(){
  return (data?.records ?? []).filter(a=>a.kind==='account' && (!owners.value || a.ownerId===owners.value) &&
   (!currency.value || a.currency===currency.value));
 }
 async function load(force=false){
  const current=++generation;
  const result=await read({...financeScope('bank'),offset,ownerId:owners.value,accountId:account.value,currency:currency.value},{force});
  if(!parent.isConnected || current!==generation)return;
  data=result;
  const records=data.records ?? [];
  setOptions(owners,[['','Tous'],...records.filter(r=>r.kind==='owner').map(r=>[r.id,r.label])]);
  setOptions(account,[['','Tous'],...accounts().map(a=>[a.id,a.label+' · '+(data.records.find(o=>o.id===a.ownerId)?.label ?? '')])]);
  const selected=accounts().filter(a=>!account.value || a.id===account.value);
  const byId=new Map(records.map(r=>[r.id,r]));
  const open=new Set([...content.querySelectorAll('details[data-owner][open]')].map(e=>e.dataset.owner));
  content.replaceChildren();
  node('h3','Soldes calculés à ce jour',content);
  if(!selected.length)node('p','Aucun compte pour ces filtres.',content);
  else bankGroups(content,data,selected);
  for(const detail of content.querySelectorAll('details[data-owner]'))detail.open=open.has(detail.dataset.owner);
  node('h3','Historique des mouvements',content);
  if(!data.history?.length)node('p','Aucun mouvement pour ces filtres.',content);
  else table(content,['Date','Compte','Opération','Description','Variation','Taux destination / source','Frais','Réalisé par','Enregistré par','Date d’enregistrement'],data.history.map(m=>{
   const a=byId.get(m.accountId);
   return [frenchDate(m.date),a?.label,treasuryTypes[m.type]?.[0] || m.type,[m.counterparty,m.description].filter(Boolean).join(' · '),
    currencyMoney(m.cents/100,a?.currency),rateLabel(m),m.feeCents?currencyMoney(m.feeCents/100,m.currency):'',
    m.performedBy,recorderLabel(m.recordedBy),m.createdAt && frenchDate(m.createdAt)];
  }));
  if(offset)action(content,'Précédent',()=>{offset=Math.max(0,offset-100);void reload();});
  if(data.nextOffset!==null && data.nextOffset!==undefined)action(content,'Suivant',()=>{offset=data.nextOffset;void reload();});
 }
 filters.onchange=()=>{
  offset=0;
  setOptions(account,[['','Tous'],...accounts().map(a=>[a.id,a.label+' · '+(data.records.find(o=>o.id===a.ownerId)?.label ?? '')])]);
  void reload();
 };
 void reload();
}
function loans(parent){
 node('h2','Prêts et emprunts',parent);
 if(!enabled){node('p',messages.REC_BACKEND_DISABLED,parent);return;}
 const controls=node('div',null,parent);
 const query=field(controls,'person','Rechercher une personne','search');
 const nav=node('nav',null,controls,{class:'settings-tabs','aria-label':'Prêts et emprunts'});
 const content=node('div',null,parent);
 const buttons=[];
 let selected='loanGranted',items=[];
 function go(type,loan){
  entryShortcut={activity:'loan',category:type,direction:treasuryTypes[type][1],loanId:loan?.id,currency:loan?.currency ?? 'DZD'};
  show('entry');
 }
 for(const [id,title] of [['loanGranted','Mes prêts'],['borrowing','Mes emprunts'],['finished','Terminés']]){
  buttons.push([id,action(nav,title,()=>{selected=id;renderLoans();})]);
 }
 if(user.role!=='reader'){
  action(controls,'Prêter',()=>go('loanGranted'));
  action(controls,'Emprunter',()=>go('borrowing'));
 }
 query.oninput=renderLoans;
 function renderLoans(){
  content.replaceChildren();
  for(const [id,button] of buttons)button.setAttribute('aria-pressed',String(selected===id));
  const term=query.value.trim().toLocaleLowerCase('fr');
  const matches=items.filter(l=>(selected==='finished'?l.remainingCents===0:l.type===selected && l.remainingCents>0) &&
   l.person.toLocaleLowerCase('fr').includes(term));
  if(!matches.length){node('p','Aucun résultat.',content);return;}
  for(const currency of ['DZD','EUR']){
   const list=matches.filter(l=>l.currency===currency).sort((a,b)=>b.date.localeCompare(a.date));
   if(!list.length)continue;
   const fm=cents=>currencyMoney(cents/100,currency);
   const area=node('article',null,content);
   node('h3',currency,area);
   if(selected!=='finished')node('p',(selected==='loanGranted'?'On me doit':'Je dois')+' · '+fm(list.reduce((sum,l)=>sum+l.remainingCents,0)),area);
   for(const l of list){
    const detail=node('details',null,area);
    node('summary',l.person+' · '+(l.type==='loanGranted'?'On me doit':'Je dois')+' · '+fm(l.remainingCents),detail);
    node('p',frenchDate(l.date)+' · '+(l.remainingCents?'En cours':'Soldé'),detail);
    node('p','Capital initial '+fm(l.initialCents)+' · Remboursé '+fm(l.initialCents-l.remainingCents)+' · Restant '+fm(l.remainingCents),detail);
    if(l.dueDate)node('p','Remboursement prévu · '+frenchDate(l.dueDate),detail);
    if(l.performedBy)node('p','Réalisé par · '+l.performedBy,detail);
    if(l.recordedBy)node('p','Enregistré par · '+recorderLabel(l.recordedBy),detail);
    node('progress',null,detail,{value:l.initialCents-l.remainingCents,max:l.initialCents,'aria-label':'Capital remboursé'});
    if(user.role!=='reader' && l.remainingCents)action(detail,l.type==='loanGranted'?'Recevoir un remboursement':'Rembourser une dette',()=>go(l.type==='loanGranted'?'loanRepaid':'debtRepaid',l));
    if(l.repayments.length)table(detail,['Date','Montant','Description','Réalisé par','Enregistré par','Date d’enregistrement'],
     l.repayments.map(r=>[frenchDate(r.date),fm(r.cents),r.description,r.performedBy,recorderLabel(r.recordedBy),r.createdAt && frenchDate(r.createdAt)]));
   }
  }
 }
 const reload=refreshControl(parent,async force=>{
  const data=await read(financeScope('loans'),{force});
  if(!parent.isConnected)return;
  items=data.loans ?? [];renderLoans();
 });
 void reload();
}
function configureTreasury(parent){
 const content=node('div',null,parent);
 const reload=refreshControl(parent,load);
 async function load(force=false){
  const data=await read(financeScope('settings'),{force});
  if(!parent.isConnected)return;
  const simulationOpen=content.querySelector('details')?.open ?? false;
  const openGroups=new Set([...content.querySelectorAll('details[data-owner][open]')].map(e=>e.dataset.owner));
  content.replaceChildren();
  const records=data.records ?? [], labels={owner:'Titulaires',account:'Comptes et caisses',meter:'Compteurs et références',contractor:'Intervenants'};
  const names=new Map(records.map(r=>[r.id,r.label]));
  const persist=async(record,requestId)=>{
   requireCurrent(data);
   await api({action:'finance.configure',scope:'settings',record,requestId,expectedRevision:data.revision});
   return ()=>reload(false,true);
  };
  if(data.seedPlan){
   const plan=data.seedPlan, preview=node('details',null,content);
   node('summary','Simuler la préconfiguration V1',preview);
   preview.open=simulationOpen;
   const ownerLabel=id=>plan.records.find(r=>r.id===id)?.label || names.get(id) || id;
   const creations=[...plan.sites.map(s=>['Site',s.nom]),...plan.activities.map(a=>['Activité',a.label]),
    ...plan.categories.map(c=>['Catégorie',[c.label,...c.subcategories.map(s=>s.label ?? s)].join(' · ')]),
    ...plan.records.map(r=>[r.kind==='account'?'Compte ou caisse':labels[r.kind],
     r.kind==='account'?[r.label,ownerLabel(r.ownerId),r.currency].join(' · '):r.label])];
   if(creations.length)table(preview,['Création proposée','Libellé'],creations);
   else node('p','Aucune création proposée.',preview);
   node('p','Correspondances ou références à valider · '+plan.review.join(' · '),preview);
   if(creations.length)action(preview,'Préparer l’application en REC',()=>editDialog('Appliquer la préconfiguration en REC',form=>{
    node('p','Créer les éléments proposés dans le référentiel de test REC.',form);
    return ()=>({});
   },async(_,requestId)=>{
    requireCurrent(data);
    let next=data;
    if(plan.sites.length){
     const ref=await read(referenceV2,{force:true}), maison=plan.sites[0];
     if(!ref.state.sites.some(s=>s.nom.toLowerCase()===maison.nom.toLowerCase())){
      await api({action:'v2.write',requestId,expectedRevision:ref.revision,command:{action:'site',data:maison}});
     }
     next=await read(financeScope('settings'),{force:true});
    }
    await api({action:'finance.configure',scope:'settings',seed:true,requestId,expectedRevision:next.revision});
    return ()=>reload(false,true);
   }));
  }
  function edit(kind,record){
   editDialog(record?'Modifier '+record.label:'Ajouter un élément',form=>{
    const label=input(form,'label','Libellé',record?.label);label.maxLength=80;
    const active=input(form,'active','État',String(record?.active ?? true),'text',yesNo);
    const id=record?.id ?? kind+'-'+crypto.randomUUID();
    let extra=()=>({});
    if(kind==='account'){
     const type=input(form,'type','Type',record?.type ?? 'bank','text',[['bank','Compte bancaire'],['cash','Caisse']]);
     const currency=input(form,'currency','Devise',record?.currency ?? 'DZD','text',[['DZD','DZD'],['EUR','EUR']]);
     const owner=input(form,'ownerId','Titulaire',record?.ownerId ?? '','text',[
      ['','Choisir'],...records.filter(r=>r.kind==='owner' && (r.active || r.id===record?.ownerId)).map(r=>[r.id,r.label])]);
     const restrictions=data.accountRules?.[record?.id];
     owner.disabled=Boolean(restrictions?.collectiveOwnerLocked);
     type.disabled=currency.disabled=Boolean(restrictions?.structureLocked);
     if(owner.disabled)node('p','Cette caisse est rattachée au titulaire collectif Commun.',form);
     else if(type.disabled)node('p','Le type et la devise sont verrouillés dès qu’un solde initial, un mouvement ou un comptage existe.',form);
     const amount=numeric(form,'openingAmount','Solde initial (facultatif)',record?.opening?.cents/100 || (record?.opening?'0':''),true);
     amount.removeAttribute('min');
     const date=input(form,'openingDate','Date du solde initial',record?.opening?.date,'date',null,true);
     amount.disabled=date.disabled=Boolean(restrictions?.openingLocked);
     if(amount.disabled)node('p','Le solde initial est protégé par une clôture validée.',form);
     const confirmation=node('label','Confirmer la modification du solde initial et son impact financier',form);
     const confirm=node('input',null,confirmation,{type:'checkbox'});
     const changesOpening=()=>date.value!==(record?.opening?.date ?? '') ||
      (amount.value===''?null:Number(amount.value))!==(record?.opening?record.opening.cents/100:null);
     const performer=performerField(form,records);
     const reason=record?.type==='cash' && record.opening && !amount.disabled?
      input(form,'openingReason','Motif de la correction','','text',null,true):null;
     if(reason)reason.maxLength=300;
     function updateConfirmation(){
      confirmation.hidden=!changesOpening();confirm.required=!confirmation.hidden;
      toggle(performer,!confirmation.hidden);
      if(reason){toggle(reason,!confirmation.hidden);reason.required=!confirmation.hidden;}
     }
     amount.oninput=date.oninput=updateConfirmation;updateConfirmation();
     extra=()=>{
      if(Boolean(amount.value)!==Boolean(date.value))throw Error('Indiquez le solde initial et sa date.');
      return {type:type.value,currency:currency.value,ownerId:owner.value,
       opening:date.value?{date:date.value,amount:Number(amount.value)}:null,confirmOpening:confirm.checked,
       ...(reason?.required?{openingReason:reason.value.trim()}:{}),
       ...(changesOpening()?{performedBy:performer.value.trim()}:{})};
     };
    }
    if(kind==='meter'){
     const site=input(form,'siteId','Site',record?.siteId ?? '','text',[
      ['','Choisir'],...(data.sites ?? []).filter(s=>s.actif || s.id===record?.siteId).map(s=>[s.id,siteName(data.sites,s.id)])]);
     const category=input(form,'categoryId','Charge ou impôt',record?.categoryId ?? '','text',[
      ['','Choisir'],...data.categories.filter(c=>c.rule==='periodic' && (c.active!==false || c.id===record?.categoryId)).map(c=>[c.id,c.label])]);
     site.disabled=category.disabled=Boolean(record);
     extra=()=>({siteId:site.value,categoryId:category.value});
    }
    return ()=>({id,kind,label:label.value,active:active.value==='true',...extra()});
   },persist);
  }
  for(const [kind,label] of Object.entries(labels)){
   const section=node('article',null,content);
   node('h3',label,section);
   action(section,'Ajouter',()=>edit(kind),{'aria-label':'Ajouter · '+label});
   const list=records.filter(r=>r.kind===kind);
   const row=r=>[
    r.label,kind==='account'?[r.currency,r.opening?currencyMoney(r.opening.cents/100,r.currency)+' au '+frenchDate(r.opening.date):'Solde initial à renseigner'].join(' · ')
     :kind==='meter'?[siteName(data.sites,r.siteId),data.categories.find(c=>c.id===r.categoryId)?.label].join(' · ')
     :r.ownerType==='collective'?'Titulaire collectif':'',
    r.active?'Actif':'Inactif',r.ownerType==='collective'?'':action(null,'✎',()=>edit(kind,r),{'aria-label':'Modifier '+r.label})
   ];
   if(kind==='account'){
    for(const group of ownerGroups(records,list)){
     const branch=node('details',null,section,{'data-owner':group.owner});
     branch.open=openGroups.has(group.owner);
     node('summary',group.label,branch);
     accountBalances(branch,data,group.list);
     table(branch,['Compte ou caisse','Ouverture','État','Action'],group.list.map(row));
    }
   }else if(list.length)table(section,['Libellé','Détails','État','Action'],list.map(row));
  }
 }
 void reload();
}

function settings(parent){
 node('h2','Paramétrage',parent);
 tabs(parent,[
  ['Catégories',body=>enabled?configureCategories(body):node('p',messages.REC_BACKEND_DISABLED,body)],
  ['Trésorerie et références',body=>enabled?configureTreasury(body):node('p',messages.REC_BACKEND_DISABLED,body)],
  ['Sites',body=>enabled?configureSites(body):node('p',messages.REC_BACKEND_DISABLED,body)],
  ['Utilisateurs',users],
  ...(enabled && user.role==='admin'?[['Campagne TEST',testCampaign]]:[])
 ]);
}
function testCampaign(parent){
 node('p','Vérifiez la sauvegarde privée et faites approuver le plan avant de démarrer la campagne TEST.',parent);
 const form=node('form',null,parent);
 const plan=node('textarea',null,node('label','Plan de réinitialisation approuvé',form),{required:true,rows:8,spellcheck:false});
 const simulation=node('div',null,parent,{class:'campaign-simulation'});
 node('button','Simuler',form,{type:'submit'});
 plan.oninput=()=>simulation.replaceChildren();
 formSubmit(form,async()=>{
  const raw=plan.value;
  let campaign;
  try{campaign=JSON.parse(raw);}catch{throw Error('Le plan doit être au format JSON.');}
  simulation.replaceChildren();
  const next=await read({...financeScope('test-campaign'),campaign},{force:true});
  if(!parent.isConnected || raw!==plan.value)return;
  node('h3','Simulation sans écriture',simulation);
  node('p','Finance '+next.revision+' → '+next.nextRevision+' · Référentiel '+next.referenceRevision,simulation);
  node('p',next.counts.transactions+' opérations et '+next.counts.mouvements+' mouvements quitteront la campagne active.',simulation);
  node('p','Empreinte de la simulation · '+next.fingerprint,simulation);
  action(simulation,'Démarrer la nouvelle campagne TEST',()=>editDialog('Démarrer la campagne TEST',dialog=>{
   node('p','Le journal précédent reste archivé. Les calculs de la nouvelle campagne partent des ouvertures approuvées.',dialog);
   return ()=>({action:'start-test-campaign',plan:campaign,fingerprint:next.fingerprint});
  },async(command,requestId)=>{
   requireCurrent(next);
   await api({action:'finance.write',requestId,expectedRevision:next.revision,command});
   return ()=>{simulation.replaceChildren();plan.value='';};
  },'Confirmer le démarrage','Je confirme la sauvegarde privée, la simulation et les soldes approuvés.'));
  table(simulation,['Compte','Solde actuel','Départ de campagne'],next.accounts.map(a=>[
   a.label,currencyMoney(a.before.cents/100,a.currency)+(a.before.hasOpening?'':' · solde incomplet'),
   a.deactivate?'Inactif · Hors des totaux':a.after?currencyMoney(a.after.cents/100,a.currency)+(a.openingPreserved?' · ouverture conservée':''):'À renseigner'
  ]));
 });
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
  const propertyStatuses=[['occupied','Occupé'],['free','Libre'],['construction','En construction'],['unavailable','Indisponible']];
  const status=field(filters,'status','Statut','text',[['','Tous'],...(history?[['current','En cours'],['ended','Terminée'],['future','À venir']]:propertyStatuses)]);
  const occupancy=history?null:field(filters,'occupancy','Occupation','text',[['','Toutes'],['occupied','Occupé'],['free','Sans bail en cours']]);
  const type=field(filters,'type','Type','text',[['','Tous'],...[...new Set(state.logements.map(b=>b.type))].map(t=>[t,t])]);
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
    const s=input(form,'siteId','Site',u?unitSite(u):site.value || sites[0]?.id,'text',[['','Choisir un site'],...sites.map(s=>[s.id,siteName(sites,s.id)])]);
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
    const deposit=numeric(form,'cautionReference','Caution de référence (DA)',u?.cautionReference,true);
    if(u){
     const lease=state.baux.find(b=>b.logementId===u.id && currentLease(b,todayAtParis()));
     const occupant=lease && state.locataires.find(t=>t.id===lease.locataireId);
     node('p',occupant?'Occupation actuelle · '+tenantLabel(occupant):'Aucune location en cours',form);
    }
    if(!canWrite())for(const e of form.elements)e.disabled=true;
    return ()=>({action:'logement',data:{id:u?.id,siteId:s.value || undefined,numero:number.value,type:kind.value,etage:floor.value,
     actif:active.value==='true',disponibilite:available.value,loyerReference:rent.value || null,cautionReference:deposit.value || null}});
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
   const occupied=new Set(rentals.map(b=>b.logementId));
   const phase=u=>!u.actif || u.disponibilite==='indisponible'?'unavailable':
    occupied.has(u.id)?'occupied':['construction','travaux'].includes(u.disponibilite)?'construction':'free';
   const filtered=units.filter(u=>(!type.value || type.value===u.type) && (!status.value || status.value===phase(u)) &&
    (!occupancy.value || (occupancy.value==='occupied')===occupied.has(u.id)));
   const apartments=filtered.filter(u=>u.type!=='Local'), shops=filtered.filter(u=>u.type==='Local');
   const counts=node('p','',results,{class:'tenant-legend'});
   for(const [label,count] of [['Locataires',new Set(rentals.map(b=>b.locataireId)).size],['Appartements',apartments.length],['Locaux commerciaux',shops.length],...propertyStatuses.map(([id,text])=>[text,filtered.filter(u=>phase(u)===id).length])])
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
    table(panel,['Site','Bien','Type','Loyer de référence','Caution de référence','Statut','Action'],list.map(u=>[
     siteName(state.sites,unitSite(u)),u.numero,u.type,formatMoney(u.loyerReference),formatMoney(u.cautionReference),
     propertyStatuses.find(([id])=>id===phase(u))[1],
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
function account(view){node('h2','Changer mon mot de passe',view);const f=node('form',null,view);field(f,'currentPassword','Mot de passe actuel','password');const minimum=minimumPassword(user.role);const p=field(f,'password','Nouveau mot de passe ('+minimum+' caractères minimum)','password');p.minLength=minimum;p.autocomplete='new-password';node('button','Changer et fermer les sessions',f,{type:'submit'});formSubmit(f,async()=>{checkPasswordLength(p.value,user.role);await request('password',Object.fromEntries(new FormData(f)));setSession(null);f.reset();render();notice('Mot de passe changé. Reconnectez-vous.','success');});}
function show(name){disconnectReferenceFrame();view.replaceChildren();if(!user || loggingOut)return;if(name==='entry' && user.role==='reader' || name==='settings' && user.role!=='admin')return;for(const b of $('nav').querySelectorAll('[data-view]')){if(b.dataset.view===name)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');}({summary,entry,properties,bank,loans,settings,account}[name] || summary)(node('section',null,view));}
for(const type of ['pointerdown','keydown','input'])document.addEventListener(type,renewActivity,{passive:true});
$('nav').addEventListener('click',e=>{if(e.target.dataset.view)show(e.target.dataset.view);});
formSubmit($('login-form'),async()=>{
 const data=Object.fromEntries(new FormData($('login-form')));
 await request('login',{...data,username:normalizeUsername(data.username)});
 $('login-form').reset();
 setSession(await request('session'));render();
});
formSubmit($('bootstrap-form'),async()=>{const data=Object.fromEntries(new FormData($('bootstrap-form')));checkPasswordLength(data.password,'admin');await request('bootstrap',{...data,username:normalizeUsername(data.username)});$('bootstrap-form').reset();$('bootstrap').hidden=true;$('login').hidden=false;notice('Administrateur REC créé. Connectez-vous avec votre identifiant et votre mot de passe.','success');});
$('account').onclick=()=>show('account');
$('logout').onclick=()=>run(async()=>{
 if(loggingOut)return;
 savedDraft=null;loggingOut=true;sessionEpoch++;clearReads();
 try{await request('logout',{});}
 finally{loggingOut=false;setSession(null);render();}
});
window.recReferenceRequest=async body=>api(body);
run(async()=>{const s=await request('session');setSession(s);render();$('bootstrap').hidden=!s.bootstrapOnPhone;if(s.bootstrapOnPhone){$('login').hidden=true;notice('Initialisation REC autorisée avec le jeton privé à usage unique.');}else if(s.bootstrapRequired)notice('L’administrateur doit être initialisé par la procédure privée. Aucune inscription publique.');});

function downloadWorkbook(rows,mode){
 const columns=[
  ['operationId','Opération'],['eventId','Événement'],['requestId','Demande'],['kind','Type d’événement'],['revision','Révision'],
  [mode==='history'?'actor':'recordedBy','Enregistré par'],['performedBy','Réalisé par'],['operationDate','Date de réalisation'],['createdAt','Date d’enregistrement'],
  ['direction','Sens'],['siteId','Site'],['activityLabel','Activité'],['activity','Identifiant activité'],
  ['categoryLabel','Catégorie'],['category','Identifiant catégorie'],['subcategory','Sous-catégorie'],
  ['bienId','Bien'],['unit','Numéro du bien'],['bailId','Bail'],['tenant','Locataire'],['beneficiary','Bénéficiaire'],
  ['person','Personne'],['counterparty','Provenance ou destination'],['dueDate','Remboursement prévu'],['period','Mois'],['periodStart','Début'],['periodEnd','Fin'],
  ['amount','Montant'],['currency','Devise'],['payment','Moyen de paiement'],['accountId','Compte ou caisse'],
  ['description','Commentaire initial'],['comment','Commentaire de caisse'],['meterLabel','Référence'],
  ['loanId','Référence du prêt'],['chargeYear','Année de charge'],['chargePeriod','Période de charge'],
  ['movements','Mouvements'],['reason','Motif ou complément'],['before','Anciennes valeurs'],['after','Nouvelles valeurs'],
  ['theoretical','Théorique en centimes'],['real','Compté en centimes'],['difference','Écart en centimes'],
  ['decision','Décision'],['countId','Comptage'],['regulationId','Régularisation'],['frontier','Frontière de clôture'],['closures','Clôtures concernées']
 ];
 const cell=value=>typeof value==='number' && Number.isFinite(value)?'<c><v>'+value+'</v></c>':
  '<c t="inlineStr"><is><t xml:space="preserve">'+xmlText(typeof value==='object' && value!==null?JSON.stringify(value):value ?? '')+'</t></is></c>';
 const sheetRows=[columns.map(([,label])=>label),...rows.map(row=>columns.map(([key])=>row[key]))];
 const xml='<?xml version="1.0" encoding="UTF-8"?>';
 const packageNs='http://schemas.openxmlformats.org/package/2006/relationships';
 const officeNs='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
 const sheetNs='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
 const files={
  '[Content_Types].xml':xml+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
  '_rels/.rels':xml+'<Relationships xmlns="'+packageNs+'"><Relationship Id="rId1" Type="'+officeNs+'/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  'xl/workbook.xml':xml+'<workbook xmlns="'+sheetNs+'" xmlns:r="'+officeNs+'"><sheets><sheet name="'+(mode==='history'?'Événements':'Opérations effectives')+'" sheetId="1" r:id="rId1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels':xml+'<Relationships xmlns="'+packageNs+'"><Relationship Id="rId1" Type="'+officeNs+'/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
  'xl/worksheets/sheet1.xml':xml+'<worksheet xmlns="'+sheetNs+'"><sheetData>'+
   sheetRows.map(row=>'<row>'+row.map(cell).join('')+'</row>').join('')+'</sheetData></worksheet>'
 };
 const blob=zipWorkbook(files);
 const url=URL.createObjectURL(blob), link=node('a',null,document.body,{href:url,download:'suivi-depot-rec-'+mode+'.xlsx'});
 link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function xmlText(value){
 const escaped={'&':'&amp;','<':'&lt;','>':'&gt;'};
 return String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').slice(0,32767).replace(/[&<>]/g,c=>escaped[c]);
}
// ZIP sans compression, pour produire un XLSX sans dépendance de navigateur.
function zipWorkbook(files){
 const encoder=new TextEncoder(), entries=[], directory=[];
 const crcTable=Uint32Array.from({length:256},(_,byte)=>{
  for(let bit=0;bit<8;bit++)byte=byte&1?0xedb88320^(byte>>>1):byte>>>1;
  return byte>>>0;
 });
 let offset=0, size=0;
 const header=(length,fields)=>{
  const view=new DataView(new ArrayBuffer(length));
  for(const [position,width,value] of fields){
   if(width===2)view.setUint16(position,value,true);
   else view.setUint32(position,value,true);
  }
  return view.buffer;
 };
 for(const [name,value] of Object.entries(files)){
  const path=encoder.encode(name), bytes=encoder.encode(value);
  let crc=-1;
  for(const byte of bytes)crc=(crc>>>8)^crcTable[(crc^byte)&255];
  crc=(crc^-1)>>>0;
  entries.push(header(30,[[0,4,0x04034b50],[4,2,20],[14,4,crc],[18,4,bytes.length],[22,4,bytes.length],[26,2,path.length]]),path,bytes);
  directory.push(header(46,[[0,4,0x02014b50],[4,2,20],[6,2,20],[16,4,crc],[20,4,bytes.length],
   [24,4,bytes.length],[28,2,path.length],[42,4,offset]]),path);
  offset+=30+path.length+bytes.length;size+=46+path.length;
 }
 const count=Object.keys(files).length;
 const end=header(22,[[0,4,0x06054b50],[8,2,count],[10,2,count],[12,4,size],[16,4,offset]]);
 return new Blob([...entries,...directory,end],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
