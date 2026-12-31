import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomUUID} from 'node:crypto';
import {runtime} from '../../scripts/v2-local-runtime.mjs';
import {mac,pins} from '../../rec-server/security.mjs';
import {bridge} from '../../rec-server/bridge.mjs';
const key='a'.repeat(64),id=randomUUID();
function setup(properties={},extra={}){
 const r=runtime({signedTransport:true,properties:{REFERENTIEL_V2:'0',REC_GATEWAY_KEY:key,REC_AUTH_MODE:'local',REC_LOCAL_AUTH_ENABLED:'1',REC_FINANCE_ENABLED:'1',...properties},...extra});const cache=new Map();
 r.api.ScriptApp={getScriptId:()=> 'SCRIPT_REC_FICTIF'};r.api.CacheService={getScriptCache:()=>({get:k=>cache.get(k),put:(k,v)=>cache.set(k,v)})};
 const digest=r.api.Utilities.computeDigest;r.api.Utilities.computeDigest=(a,s)=>s==='SCRIPT_REC_FICTIF'?[...Buffer.from(pins.script,'hex')]:s==='MOCK_REC'?[...Buffer.from(pins.sheet,'hex')]:digest(a,s);
 r.api.Utilities.computeHmacSha256Signature=(s,k)=>[...createHmac('sha256',k).update(s).digest()];r.setActor('');
 r.tables.config_logements=[['num','type','locataire','loyer'],...Array.from({length:12},(_,i)=>[String(i+1).padStart(2,'0'),i%2?'F2':'F3','LOCATAIRE FICTIF '+(i+1),i===11?22000:18000])];return r;
}
const performer='Personne de recette';
function signed(r,body,role='admin',change={}){
 if(['finance.preview','finance.write'].includes(body.action) && body.transaction){
  body={...body,transaction:{performedBy:performer,...body.transaction}};
 }
 if(body.action==='finance.write' && body.command && body.command.action!=='start-test-campaign'){
  body={...body,command:{performedBy:performer,...body.command}};
 }
 if(body.action==='finance.configure' && body.record?.kind==='account' && Object.hasOwn(body.record,'opening')){
  body={...body,record:{performedBy:performer,...body.record}};
 }
 const payload=JSON.stringify({version:2,timestamp:Date.now(),nonce:Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url'),actor:{id,role,authVersion:1},request:body,...change});const env={action:'rec.gateway',payload,mac:mac(payload,key)},out=r.post(env);if(!out.payload)return out;assert.equal(out.mac,mac(out.payload,key));return JSON.parse(out.payload).response;}
const tx={direction:'in',activity:'depot',category:'loyer',operationDate:'2026-11-20',period:'2026-11',amount:18000,payment:'bank',unit:'01',description:'TEST FICTIF'};
test('12 logements fictifs / 220000 DA : lectures et prévisualisations sans écriture ni activation V2',()=>{const r=setup(),before=JSON.stringify(r.tables);const ref=signed(r,{action:'rec.reference'},'reader');assert.equal(ref.ok,true);assert.equal(ref.units.length,12);assert.equal(ref.units.reduce((s,u)=>s+u.loyer,0),220000);const simulation=signed(r,{action:'v2.simulate',rows:ref.units.map(u=>({...u,etage:'RDC'}))});assert.equal(simulation.report.creations,12);for(const unit of ref.units){const p=signed(r,{action:'finance.preview',transaction:{...tx,unit:unit.num,amount:unit.loyer}},'manager');assert.equal(p.ok,true);assert.equal(p.transaction.tenant,unit.locataire);assert.equal(p.transaction.testOnly,true);assert.equal(p.transaction.period,'2026-11');assert.equal(p.transaction.arrivee,undefined);}assert.equal(JSON.stringify(r.tables),before);assert.deepEqual(r.writes,[]);assert.equal(r.props.REFERENTIEL_V2,'0');});
test('activation V2 sans migration conserve les 12 fiches historiques comme source de prévisualisation',()=>{
 const r=setup({REFERENTIEL_V2:'1'}),before=JSON.stringify(r.tables);
 assert.equal(r.api._readConfigLogements_().length,12);
 const reference=signed(r,{action:'rec.reference'},'reader');
 assert.equal(reference.units.length,12);
 assert.equal(reference.units.reduce((sum,u)=>sum+u.loyer,0),220000);
 const preview=signed(r,{action:'v2.simulate',rows:reference.units.map(u=>({...u,etage:'RDC'}))});
 assert.equal(preview.report.creations,12);
 assert.equal(preview.report.transactionsCreees,0);
 assert.equal(JSON.stringify(r.tables),before);assert.deepEqual(r.writes,[]);
});
test('Worker → Apps Script : HMAC version2, rôle indépendant et rec.status confirme la cible',async()=>{const r=setup(),seen=[];const call=bridge({endpoint:'https://rec.invalid',key},{fetcher:async(url,opts)=>{const b=JSON.parse(opts.body);seen.push(JSON.parse(b.payload));return Response.json(r.post(b));}});const result=await call({action:'rec.reference'},{id,version:1,role:'reader',authMode:'local'});assert.equal(result.units.length,12);assert.deepEqual(seen.map(x=>x.version),[2,2]);assert.equal(seen[0].actor.email,undefined);assert.equal(seen[0].actor.id,id);assert.equal(signed(r,{action:'finance.write',transaction:tx},'reader').ok,false);assert.equal(signed(r,{action:'v2.simulate',rows:[]},'manager').ok,false);});
test('journal REC : aperçu, idempotence, interruptions après append et transactions historiques intactes',()=>{let interrupted=false;const r=setup({}, {afterAppend:(name,row)=>{if(name==='rec_finance_commits' && row[0]==='finance-fictif-1' && !interrupted){interrupted=true;throw Error('INTERRUPTED');}}}),history=JSON.stringify(r.tables.transactions),preview=signed(r,{action:'finance.preview',transaction:tx},'manager');const body={action:'finance.write',transaction:tx,requestId:'finance-fictif-1',expectedRevision:preview.revision,previewHash:preview.previewHash};assert.equal(signed(r,body,'manager').ok,false);assert.equal(signed(r,body,'manager').replayed,true);assert.equal(signed(r,{action:'finance.read'},'reader').transactions.length,1);assert.equal(r.tables.rec_finance_commits.length,2);assert.equal(JSON.stringify(r.tables.transactions),history);assert.equal(r.tables.v2_referentiel_commits,undefined);assert.equal(signed(r,{...body,transaction:{...tx,amount:19000}},'manager').ok,false);});
test('catalogue administrateur, catégories spécifiques, révisions et aperçu altéré refusés',()=>{const r=setup(),categories=[{id:'loyer',label:'Loyer',activity:'depot',subcategories:[]},{id:'travaux',label:'Travaux',activity:'headm',subcategories:['Béton','Peinture']}],config={action:'finance.configure',categories,expectedRevision:0,requestId:'catalogue-fictif-1'};assert.equal(signed(r,config,'manager').ok,false);assert.equal(signed(r,config).ok,true);const transaction={direction:'out',activity:'headm',category:'travaux',subcategory:'Béton',operationDate:'2026-11-20',amount:100,payment:'cash'};const p=signed(r,{action:'finance.preview',transaction},'manager');assert.equal(p.ok,true);const write={action:'finance.write',transaction,requestId:'finance-fictif-2',expectedRevision:p.revision,previewHash:p.previewHash};assert.equal(signed(r,{...write,previewHash:'wrong'},'manager').ok,false);assert.equal(signed(r,{...write,expectedRevision:0},'manager').ok,false);assert.equal(signed(r,write,'manager').ok,true);for(const patch of [{amount:-1},{amount:1.234},{operationDate:'2026-02-30'},{activity:'other'},{subcategory:'Other'},{tenant:'FAKE'},{environment:'PROD'}])assert.equal(signed(r,{action:'finance.preview',transaction:{...transaction,...patch}},'manager').ok,false);});
test('garde-fous local non activé, ancien OAuth, rôle falsifié, cible étrangère et nonce rejoué',()=>{for(const properties of [{REC_LOCAL_AUTH_ENABLED:'0'},{REC_AUTH_MODE:'oauth'},{APP_ENV:'PROD'},{SPREADSHEET_ID:'PROD_FICTIF'}]){const r=setup(properties),before=JSON.stringify(r.tables);assert.equal(signed(r,{action:'finance.write',transaction:tx}).ok,false);assert.equal(JSON.stringify(r.tables),before);}const r=setup();for(const change of [{version:1,actor:{email:'fictif@example.invalid',sub:'fictif'}},{actor:{id,role:'superadmin',authVersion:1}},{timestamp:1},{actor:{id,role:'admin',authVersion:0}}])assert.equal(signed(r,{action:'rec.reference'},'admin',change).ok,false);const fixed={nonce:'a'.repeat(43)};assert.equal(signed(r,{action:'rec.reference'},'reader',fixed).ok,true);assert.equal(signed(r,{action:'rec.reference'},'reader',fixed).ok,false);});
test('écritures financières désactivées : aucune création de journal ni mutation historique',()=>{const r=setup({REC_FINANCE_ENABLED:'0'}),before=JSON.stringify(r.tables);const p=signed(r,{action:'finance.preview',transaction:tx},'manager');assert.equal(p.ok,true);assert.equal(signed(r,{action:'finance.write',transaction:tx,expectedRevision:0,previewHash:p.previewHash,requestId:'blocked-fictif'},'manager').ok,false);assert.equal(JSON.stringify(r.tables),before);assert.deepEqual(r.writes,[]);});
test('formulaire unique : caution dans les deux sens et dépenses HEADM, charges, famille',()=>{
 const r=setup({REC_LEGACY_SITELESS_CHARGES:'1'}),history=JSON.stringify(r.tables.transactions);
 const {unit,period,...generic}=tx;
 const cases=[
  {...generic,category:'caution',unit:'05'},
  {...generic,category:'caution',unit:'05',direction:'out'},
  {...generic,activity:'headm',category:'travaux',direction:'out'},
  {...generic,activity:'charges',category:'entretien',direction:'out'},
  {...generic,activity:'famille',category:'divers',direction:'out'}
 ];
 for(const [index,transaction] of cases.entries()){
  const p=signed(r,{action:'finance.preview',transaction},'manager');
  assert.equal(p.ok,true);
  if(index<2){assert.equal(p.transaction.unit,'05');assert.equal(p.transaction.tenant,'LOCATAIRE FICTIF 5');assert.equal(p.transaction.period,undefined);}
  const requestId='operation-fictive-'+index;
  const body={action:'finance.write',transaction,expectedRevision:p.revision,previewHash:p.previewHash,requestId};
  assert.equal(signed(r,body,'manager').ok,true);
  assert.equal(signed(r,body,'manager').replayed,true);
 }
 assert.equal(signed(r,{action:'finance.read'},'reader').transactions.length,5);
 assert.equal(JSON.stringify(r.tables.transactions),history);
 assert.equal(signed(r,{action:'finance.preview',transaction:{...cases[0],period}},'manager').error,'INVALID_FINANCE');
 assert.equal(signed(r,{action:'finance.preview',transaction:{...cases[1],unit:'50'}},'manager').error,'INVALID_REFERENCE');
});
test('la référence V2 fournit nom, prénom et bail ; une caution peut être restituée après le départ',()=>{
 const r=setup({REFERENTIEL_V2:'1'}),logement={siteId:'depot',numero:'05',type:'F3',etage:'RDC',actif:true};
 function command(action,data){
  const expectedRevision=signed(r,{action:'v2.read'}).revision;
  const result=signed(r,{action:'v2.write',expectedRevision,requestId:'commande-'+expectedRevision,command:{action,data}});
  assert.equal(result.ok,true,JSON.stringify(result));
  return signed(r,{action:'v2.read'}).state;
 }
 const l=command('logement',logement).logements[0];
 const t=command('locataire',{nom:'Nom fictif',prenom:'Prénom fictif'}).locataires[0];
 const bail=command('bail',{logementId:l.id,locataireId:t.id,statut:'termine',arrivee:'2025-01-01',depart:'2026-06-01',cautionPrevue:9000,loyer:10000}).baux[0];
 const data=signed(r,{action:'finance.read'},'reader');
 assert.equal(data.rentals[0].locataire,'Prénom Fictif Nom Fictif');
 assert.equal(data.rentals[0].loyers[0].montant,10000);
 assert.equal(data.rentals[0].caution,9000);
 assert.equal(data.rentals[0].etage,'RDC');
 assert.equal(data.rentals.length,12);
 assert.equal(data.rentals.find(u=>u.num==='06').locataire,'LOCATAIRE FICTIF 6');
 assert.equal(signed(r,{action:'rec.reference'},'reader').units.length,12);
 const {period,...generic}=tx;
 const transaction={...generic,category:'caution',direction:'out',unit:'05',bailId:bail.id};
 assert.equal(signed(r,{action:'finance.preview',transaction},'manager').transaction.bailId,bail.id);
 assert.equal(signed(r,{action:'finance.preview',transaction:{...transaction,bailId:'autre'}},'manager').error,'INVALID_REFERENCE');
 assert.equal(signed(r,{action:'finance.preview',transaction:{...transaction,direction:'in'}},'manager').error,'INVALID_REFERENCE');
});
test('une nouvelle demande ne peut pas réenregistrer le même loyer, et la reprise conserve le reçu',()=>{
 const r=setup();
 const p=signed(r,{action:'finance.preview',transaction:tx},'manager');
 const body={action:'finance.write',transaction:tx,expectedRevision:p.revision,previewHash:p.previewHash,requestId:'loyer-fictif-1'};
 assert.equal(signed(r,body,'manager').ok,true);
 assert.equal(signed(r,{action:'finance.preview',transaction:tx},'manager').error,'DUPLICATE_RENT');
 assert.equal(signed(r,{...body,requestId:'loyer-fictif-2'},'manager').error,'DUPLICATE_RENT');
 assert.equal(signed(r,{action:'finance.preview',transaction:{...tx,amount:5000}},'manager').ok,true);
 const data=signed(r,{action:'finance.read'});
 assert.equal(signed(r,{action:'finance.configure',expectedRevision:data.revision,requestId:'catalogue-fictif-3',categories:data.categories.filter(c=>c.id!=='loyer')}).ok,true);
 assert.equal(signed(r,body,'manager').replayed,true);
});

test('multisite : mêmes numéros, locaux, site obligatoire et transition du vieux frontend',()=>{
 const r=setup({REFERENTIEL_V2:'1'});
 const read=()=>signed(r,{action:'v2.read'});
 const write=(action,data)=>{
  const response=signed(r,{action:'v2.write',expectedRevision:read().revision,requestId:randomUUID(),command:{action,data}});
  return response;
 };
 const unit=(siteId,numero,type='F2',disponibilite='libre')=>write('logement',{siteId,numero,type,actif:true,disponibilite});
 assert.equal(unit('depot','01').ok,true);
 assert.equal(unit('headm','01').ok,true);
 assert.equal(unit('depot','1').error,'INVALID_LOGEMENT');
 assert.equal(unit('depot','L01','Local').ok,true);
 assert.equal(unit('headm','L01','Local','construction').ok,true);
 assert.equal(write('locataire',{nom:'Fictif Locataire'}).ok,true);
 const {logements,locataires}=read().state;
 const bail=logementId=>write('bail',{logementId,locataireId:locataires[0].id,statut:'actif',arrivee:'2025-01-01',loyer:18000});
 assert.equal(bail(logements[3].id).error,'INACTIVE_ENTITY');
 for(const u of logements.slice(0,3))assert.equal(bail(u.id).ok,true);
 assert.equal(bail(logements[1].id).error,'OVERLAPPING_BAILS');
 assert.equal(write('logement',{...logements[0],siteId:'headm'}).error,'SITE_IN_USE');
 const modern=signed(r,{action:'finance.read',multisite:true},'reader');
 const old=signed(r,{action:'finance.read'},'reader');
 assert.equal(old.rentals.some(u=>u.siteId==='headm'),false);
 assert.equal(old.activities.some(a=>a.id==='headm-locatif'),false);
 assert.equal(modern.rentals.find(u=>u.num==='02').siteId,'depot');
 for(const u of modern.rentals.filter(u=>u.bailId)){
  const {unit,...base}=tx;
  const transaction={...base,siteId:u.siteId,bienId:u.bienId,bailId:u.bailId,
   ...(u.siteId==='headm'?{activity:'headm-locatif',category:'headm-loyer'}:{})};
  const preview=signed(r,{action:'finance.preview',transaction},'manager');
  assert.equal(preview.ok,true);
  assert.equal(preview.transaction.bienId,u.bienId);
  assert.equal(signed(r,{action:'finance.preview',transaction:{...transaction,siteId:'other'}},'manager').error,'INVALID_REFERENCE');
  assert.equal(signed(r,{action:'finance.preview',transaction:{...transaction,bailId:'unrelated'}},'manager').error,'INVALID_REFERENCE');
  assert.equal(signed(r,{action:'finance.write',transaction,expectedRevision:preview.revision,previewHash:preview.previewHash,requestId:randomUUID()},'manager').ok,true);
 }
 assert.equal(signed(r,{action:'finance.read',multisite:true}).transactions.length,3);
});

test('création manuelle d’activité et édition individuelle du catalogue avec liens historiques',()=>{
 const r=setup({REFERENTIEL_V2:'1'});
 assert.equal(signed(r,{action:'v2.write',expectedRevision:0,requestId:randomUUID(),command:{action:'site',data:{nom:'Site fictif',actif:true}}}).ok,true);
 const read=()=>signed(r,{action:'finance.read',multisite:true});
 const initial=read();
 const newSite=initial.sites.find(s=>s.nom==='Site fictif');
 assert.equal(initial.activities.some(a=>a.siteId===newSite.id),false);
 const configure=(change,expectedRevision=read().revision,requestId=randomUUID())=>signed(r,{action:'finance.configure',expectedRevision,requestId,...change});
 assert.equal(configure({activity:{id:'custom-site',siteId:newSite.id,label:'Locatif fictif'}}).ok,true);
 assert.equal(read().categories.some(c=>c.activity==='custom-site'),false);
 const category={id:'custom-rent',activity:'custom-site',label:' Mensualité   fictive ',behavior:'rent',active:true,sense:'in',order:2,subcategories:[]};
 const requestId=randomUUID(),revision=read().revision;
 assert.equal(configure({category},revision,requestId).ok,true);
 assert.equal(configure({category},revision,requestId).replayed,true);
 assert.equal(configure({category:{...category,label:'Mensualité fictive'}},revision,requestId).error,'IDEMPOTENCY_CONFLICT');
 assert.equal(configure({category:{...category,id:'another-rent',label:'mensualité fictive'}}).error,'INVALID_CATALOG');
 assert.equal(configure({category:{...category,active:false}},revision).error,'STALE_REVISION');
 assert.equal(configure({category:{...category,active:false}}).ok,true);
 assert.equal(read().categories.find(c=>c.id===category.id).active,false);
 assert.equal(configure({category}).ok,true);
 const old=signed(r,{action:'finance.read'},'reader');
 assert.equal(old.categories.some(c=>c.id===category.id),false);
});

test('historique V1 isolé et rapprochement explicite sur fixtures sans TEST REC',()=>{
 const r=setup();
 const row=['Entrée','2026-11-20',18000,'APP','FICTIF','APP 01','FICTIF','','2026-11','cash',''];
 const other=['Sortie','2026-11-20',1200,'Divers','FICTIF','','','','','cash',''];
 r.tables.transactions.push(row,row,other);
 const history=JSON.stringify(r.tables.transactions);
 const source=()=>signed(r,{action:'finance.read',source:'v1',multisite:true},'reader');
 const a=source(), b=source();
 assert.deepEqual(a.transactions,b.transactions);
 assert.equal(a.transactions.every(t=>t.source==='v1' && t.testOnly===false),true);
 assert.equal(new Set(a.transactions.map(t=>t.id)).size,a.transactions.length);
 assert.equal(a.transactions.at(-1).siteStatus,'unknown');
 assert.equal(a.transactions.at(-2).siteId,'depot');
 assert.equal(signed(r,{action:'finance.read',multisite:true},'reader').transactions.length,0);
 const v1=a.transactions.at(-2), real={...v1,source:'v2',id:'v2:fixture-real'}, fixtureTest={...real,id:'v2:fixture-test',testOnly:true};
 const pair={v1Id:v1.id,v2Id:real.id};
 const result=r.api._recConsolidateReal_(a.transactions,[real,fixtureTest],[pair]);
 assert.equal(result.length,a.transactions.length);
 assert.equal(result.some(t=>t.testOnly || t.id===real.id),false);
 assert.throws(()=>r.api._recConsolidateReal_([v1],[real],[pair,pair]),/INVALID_RECONCILIATION/);
 assert.equal(JSON.stringify(r.tables.transactions),history);
 assert.deepEqual(r.writes,[]);
});

test('rejeu ancien sans sites, fermeture et restitution après départ sur un local indisponible',()=>{
 const r=setup({REFERENTIEL_V2:'1'});
 const read=()=>signed(r,{action:'v2.read'});
 const write=(action,data)=>signed(r,{action:'v2.write',expectedRevision:read().revision,requestId:randomUUID(),command:{action,data}});
 assert.equal(write('logement',{numero:'01',siteId:'depot',type:'F2',actif:true}).ok,true);
 const old=r.tables.v2_referentiel_commits[1];
 const previousDelta=JSON.parse(old[3]);delete previousDelta.sites;delete previousDelta.logements[0].siteId;old[3]=JSON.stringify(previousDelta);
 assert.equal(read().state.logements[0].numero,'01');
 assert.equal(write('logement',{siteId:'headm',numero:'L01',type:'Local',actif:true}).ok,true);
 const logementId=read().state.logements[1].id;
 assert.equal(write('nouvelleLocation',{
  locataire:{nom:'Fictif Atomique',prenom:'Camille'},
  bail:{logementId,statut:'actif',arrivee:'2025-01-01',loyer:15000,cautionPrevue:12000}
 }).ok,true);
 const b=read().state.baux[0],{devise,...fields}=b;
 const preview=transaction=>signed(r,{action:'finance.preview',transaction},'manager');
 const caution={direction:'out',activity:'headm-locatif',category:'headm-caution',siteId:'headm',bienId:logementId,bailId:b.id,
  operationDate:'2026-11-20',amount:12000,payment:'bank'};
 const p=preview(caution);
 assert.equal(p.ok,true);
 assert.equal(write('bail',{...fields,statut:'termine',depart:'2026-06-01'}).ok,true);
 const local=read().state.logements[1];
 assert.equal(write('logement',{...local,disponibilite:'indisponible'}).ok,true);
 assert.equal(signed(r,{action:'finance.write',transaction:caution,expectedRevision:p.revision,previewHash:p.previewHash,requestId:randomUUID()},'manager').error,'PREVIEW_CHANGED');
 assert.equal(preview(caution).ok,true);
 assert.equal(preview({...caution,direction:'in'}).error,'INVALID_REFERENCE');
 assert.equal(read().state.baux[0].cautionPrevue,12000);
 assert.equal(read().state.loyers[0].montant,15000);
});

test('charges avec exactement un site et Famille sans site explicite',()=>{
 const r=setup({REFERENTIEL_V2:'1'});
 const preview=transaction=>signed(r,{action:'finance.preview',transaction},'manager');
 const base={direction:'out',activity:'charges',category:'entretien',operationDate:'2026-11-20',amount:500,payment:'cash'};
 assert.equal(preview({...base,siteId:['depot','headm']}).error,'INVALID_REFERENCE');
 assert.equal(preview({...base,siteId:''}).error,'INVALID_REFERENCE');
 assert.equal(preview({...base,siteId:'depot'}).transaction.siteId,'depot');
 assert.equal(preview({...base,siteId:'headm'}).transaction.siteId,'headm');
 const transaction={...base,activity:'famille',category:'divers',siteId:''};
 const p=preview(transaction);
 assert.equal(p.ok,true);
 assert.equal(signed(r,{action:'finance.write',transaction,expectedRevision:p.revision,previewHash:p.previewHash,requestId:randomUUID()},'manager').ok,true);
 assert.equal(signed(r,{action:'finance.read',multisite:true}).transactions[0].siteStatus,'none');
});

test('AN01 : seul un ancien import corroboré reçoit Dépôt, sans écriture au rejeu',()=>{
 const r=setup({REFERENTIEL_V2:'1'});
 const read=()=>signed(r,{action:'v2.read'});
 const write=(action,data)=>signed(r,{action:'v2.write',expectedRevision:read().revision,requestId:randomUUID(),command:{action,data}});
 const rows=[{num:'01',type:'F3',etage:'RDC',locataire:'LOCATAIRE FICTIF 1',loyer:18000},
  {num:'02',type:'F2',etage:'RDC',locataire:'Origine inconnue',loyer:18000}];
 const simulated=signed(r,{action:'v2.simulate',rows});
 assert.equal(signed(r,{action:'v2.import',rows,expectedRevision:0,preview:simulated.preview,requestId:randomUUID()}).ok,true);
 const previous=r.tables.v2_referentiel_commits[1], delta=JSON.parse(previous[3]);delete delta.sites;
 for(const u of delta.logements)delete u.siteId;
 previous[3]=JSON.stringify(delta);
 assert.equal(write('logement',{numero:'03',type:'F3',actif:true}).error,'INVALID_SITE');
 assert.equal(write('logement',{numero:'03',type:'F3',siteId:'depot',actif:true}).ok,true);
 const manual=r.tables.v2_referentiel_commits[2], manualDelta=JSON.parse(manual[3]);
 delete manualDelta.logements[0].siteId;manual[3]=JSON.stringify(manualDelta);
 const before=JSON.stringify(r.tables);
 const units=read().state.logements;
 assert.equal(units.find(u=>u.numero==='01').siteId,'depot');
 assert.equal(units.find(u=>u.numero==='02').siteId,undefined);
 assert.equal(units.find(u=>u.numero==='03').siteId,undefined);
 const finance=signed(r,{action:'finance.read',multisite:true});
 assert.equal(finance.rentals.find(u=>u.num==='02' && u.bailId).siteId,null);
 assert.equal(signed(r,{action:'v2.simulate',rows:[rows[1]]}).report.conflits,1);
 assert.equal(JSON.stringify(r.tables),before);
});

test('AN02 : capacité du catalogue avant append, défauts HEADM inclus et lecture des anciens catalogues',()=>{
 const r=setup();
 const read=()=>signed(r,{action:'finance.read',multisite:true});
 const legacy=Array.from({length:98},(_,i)=>({id:'cat-'+i,activity:'famille',label:'Catégorie '+i,subcategories:[]}));
 const config=(change)=>signed(r,{action:'finance.configure',expectedRevision:read().revision,requestId:randomUUID(),...change});
 assert.equal(config({categories:legacy}).ok,true);
 const before=JSON.stringify(r.tables.rec_finance_commits);
 assert.equal(config({category:{id:'too-many',activity:'famille',label:'En trop',subcategories:[]}}).error,'INVALID_CATALOG');
 assert.equal(config({categories:[...legacy,{id:'too-many',activity:'famille',label:'En trop',subcategories:[]}]}).error,'INVALID_CATALOG');
 assert.equal(read().categories.length,100);
 assert.equal(read().categories.filter(c=>c.activity==='headm-locatif').length,2);
 assert.equal(JSON.stringify(r.tables.rec_finance_commits),before);
 assert.equal(config({category:{...legacy[0],label:'Modifiée'}}).ok,true);
 const old=setup();
 old.tables.rec_finance_commits=[['request_id','payload_json','created_at','actor'],
  ['old-catalog',JSON.stringify({kind:'catalog',categories:[...legacy,{id:'extra-1',activity:'famille',label:'Extra 1',subcategories:[]},{id:'extra-2',activity:'famille',label:'Extra 2',subcategories:[]}]}),'','']];
 assert.equal(signed(old,{action:'finance.read',multisite:true}).categories.length,102);
});

test('AN03 : la fenêtre temporaire accepte seulement le format ancien, puis la fermeture interdit un nouvel append',()=>{
 const r=setup();
 const transaction={direction:'out',activity:'charges',category:'entretien',operationDate:'2026-11-20',amount:500,payment:'cash'};
 const preview=change=>signed(r,{action:'finance.preview',transaction,...change},'manager');
 assert.equal(preview().error,'INVALID_REFERENCE');
 r.props.REC_LEGACY_SITELESS_CHARGES='1';
 assert.equal(preview({multisite:true}).error,'INVALID_REFERENCE');
 assert.equal(preview({transaction:{...transaction,siteId:''}}).error,'INVALID_REFERENCE');
 const p=preview();
 assert.equal(p.ok,true);
 r.props.REC_LEGACY_SITELESS_CHARGES='0';
 const write={action:'finance.write',transaction,expectedRevision:p.revision,previewHash:p.previewHash,requestId:randomUUID()};
 assert.equal(signed(r,write,'manager').error,'INVALID_REFERENCE');
 assert.deepEqual(r.writes,[]);
 r.props.REC_LEGACY_SITELESS_CHARGES='1';
 assert.equal(signed(r,write,'manager').ok,true);
 r.props.REC_LEGACY_SITELESS_CHARGES='0';
 assert.equal(signed(r,write,'manager').replayed,true);
});

test('AN04 : transfert refusé pour finance V1 ou V2 seule et autorisé sans référence',()=>{
 const r=setup({REFERENTIEL_V2:'1'});
 const read=()=>signed(r,{action:'v2.read'});
 const write=data=>signed(r,{action:'v2.write',expectedRevision:read().revision,requestId:randomUUID(),command:{action:'logement',data}});
 // A movement using only the number predates creation of a V2 property or lease.
 const p=signed(r,{action:'finance.preview',transaction:tx},'manager');
 assert.equal(p.ok,true);
 assert.equal(signed(r,{action:'finance.write',transaction:tx,expectedRevision:p.revision,previewHash:p.previewHash,requestId:randomUUID()},'manager').ok,true);
 r.tables.transactions.push(['Entrée','2026-11-20',1000,'APP','','APP 02 F2','','','','','']);
 for(const numero of ['01','02','03'])assert.equal(write({numero,siteId:'depot',type:'F2',actif:true}).ok,true);
 const by=(n)=>read().state.logements.find(u=>u.numero===n);
 for(const n of ['01','02'])assert.equal(write({...by(n),siteId:'headm'}).error,'SITE_IN_USE');
 assert.equal(write({...by('01'),numero:'04'}).ok,true);
 assert.equal(write({...by('04'),siteId:'headm'}).error,'SITE_IN_USE');
 assert.equal(write({...by('03'),siteId:'headm'}).ok,true);
 assert.equal(signed(r,{action:'finance.read',multisite:true}).transactions[0].siteId,'depot');
});

test('AN05 : code local unique et marqueur explicite, cas ambigus inchangés',()=>{
 const r=setup();
 r.tables.config_locaux.push(['L01','Commerce fictif','',0]);
 const row=(local,person)=>['Entrée','2026-11-20',1000,'Locaux','',local,'','','','',person];
 r.tables.transactions.splice(1,Infinity,row('LOC L01 Commerce fictif','Dépôt'),row('L01','HEADM'),
  row('LOC L01 Commerce fictif',''),row('LOC L99 Commerce fictif','Dépôt'),row('L01','Cité Peret'));
 const before=JSON.stringify(r.tables);
 const records=signed(r,{action:'finance.read',source:'v1',multisite:true}).transactions;
 assert.deepEqual(records.map(t=>t.siteId),['depot','headm',null,null,null]);
 assert.deepEqual(records.map(t=>t.siteStatus),['known','known','unknown','unknown','unknown']);
 assert.equal(JSON.stringify(r.tables),before);
 assert.deepEqual(r.writes,[]);
});

function functionalV1(extra={}){
 const r=setup({REFERENTIEL_V2:'1'},extra);
 const read=(scope,filters={})=>signed(r,{action:'finance.read',multisite:true,scope,...filters},'admin');
 const configure=(change,expectedRevision=read('settings').revision,requestId=randomUUID())=>
  signed(r,{action:'finance.configure',scope:'settings',expectedRevision,requestId,...change});
 const preview=transaction=>signed(r,{action:'finance.preview',scope:'entry',multisite:true,transaction},'manager');
 const writeBody=(transaction,p=preview(transaction),requestId=randomUUID())=>{
  assert.equal(p.ok,true,JSON.stringify(p));
  return {action:'finance.write',scope:'entry',multisite:true,transaction,expectedRevision:p.revision,previewHash:p.previewHash,requestId};
 };
 const write=body=>signed(r,body,'manager');
 const save=transaction=>{
  const body=writeBody(transaction);const result=write(body);
  assert.equal(result.ok,true,JSON.stringify(result));return body;
 };
 return {r,read,configure,preview,writeBody,write,save};
}
const v1Day='2025-11-20';
const treasury=(type,direction,amount,accountId,fields={})=>({type,direction,operationDate:v1Day,amount,accountId,...fields});
test('V1 : simulation en lecture seule, neuf comptes, Maison, rejeu additif et réglages préservés',()=>{
 const f=functionalV1(), before=JSON.stringify(f.r.tables);
 const plan=f.read('settings').seedPlan;
 assert.equal(plan.records.filter(r=>r.kind==='account' && r.type==='bank').length,7);
 assert.deepEqual(plan.records.filter(r=>r.type==='cash').map(r=>[r.ownerId,r.currency]),[['shared','DZD'],['shared','EUR']]);
 assert.equal(plan.records.some(r=>r.opening),false);
 assert.equal(JSON.stringify(f.r.tables),before);
 assert.deepEqual(f.r.writes,[]);
 assert.equal(plan.sites[0].nom,'Maison');
 const seedId=randomUUID();
 const ref=signed(f.r,{action:'v2.read'});
 assert.equal(signed(f.r,{action:'v2.write',expectedRevision:ref.revision,requestId:seedId,
  command:{action:'site',data:plan.sites[0]}}).ok,true);
 const initial=f.read('settings');
 assert.ok(initial.seedPlan.activities.some(a=>a.id==='maison-locatif'));
 assert.equal(signed(f.r,{action:'finance.configure',seed:true,requestId:seedId,expectedRevision:initial.revision},'manager').ok,false);
 assert.equal(f.configure({seed:true},initial.revision,seedId).ok,true);
 assert.equal(f.configure({seed:true},initial.revision,seedId).replayed,true);
 const settings=f.read('settings'),owner=settings.records.find(r=>r.id==='personal');
 assert.equal(settings.categories.find(c=>c.id==='property-taxes').frequency,'annual');
 assert.equal(settings.categories.find(c=>c.id==='construction').subcategories[7].label,'Bouchareb');
 assert.deepEqual(settings.seedPlan.categories,[]);
 assert.equal(f.configure({record:{...owner,label:'Titulaire personnalisé'}}).ok,true);
 const revisions=f.read('settings').revision;
 assert.equal(f.configure({seed:true}).revision,revisions);
 assert.equal(f.read('settings').records.find(r=>r.id==='personal').label,'Titulaire personnalisé');
 assert.equal(f.read('settings').sites.some(s=>s.id==='headm' && s.nom==='HEADM'),true);
 assert.equal(signed(f.r,{action:'v2.read'}).state.logements.length,0);
});
test('V1 : donation, aide, divers, travaux, références et plusieurs paiements du même trimestre',()=>{
 const f=functionalV1();assert.equal(f.configure({seed:true}).ok,true);
 const detailed={activity:'famille',direction:'out',category:'donation',operationDate:v1Day,amount:300,accountId:'cash-dzd',siteId:''};
 assert.equal(f.preview(detailed).error,'INVALID_FINANCE');
 for(const category of ['donation','family-aid'])f.save({...detailed,category,beneficiary:'Bénéficiaire fictif',reason:'Raison fictive'});
 const miscellaneous={...detailed,category:'misc-in',direction:'in',description:'Vente fictive',accountId:'cash-eur'};
 f.save(miscellaneous);
 assert.equal(f.preview({...miscellaneous,description:''}).error,'INVALID_FINANCE');
 f.save({...detailed,category:'misc-out',description:'Taxi fictif',siteId:'depot'});
 assert.equal(f.configure({record:{id:'compteur-un',kind:'meter',siteId:'headm',categoryId:'sonelgaz',label:'Compteur fictif 01',active:true}}).ok,true);
 const bill={...detailed,category:'sonelgaz',activity:'charges',siteId:'headm',chargeYear:2025,chargePeriod:4,meterId:'compteur-un'};
 f.save(bill);f.save({...bill,description:'Régularisation fictive'});
 assert.equal(f.preview({...bill,siteId:'depot'}).error,'INVALID_FINANCE');
 assert.equal(f.preview({...bill,chargePeriod:5}).error,'INVALID_FINANCE');
 f.save({...bill,category:'opeor',meterLabel:'Référence ponctuelle fictive',meterId:''});
 f.save({...bill,category:'property-taxes',subcategoryId:'property-taxes-1',chargePeriod:1,meterId:'',meterLabel:'Référence fiscale fictive'});
 const settings=f.read('settings');
 const taxes=settings.categories.find(c=>c.id==='property-taxes');
 assert.equal(f.configure({category:{...taxes,frequency:'quarterly'}}).ok,true);
 f.save({...bill,category:taxes.id,subcategoryId:'property-taxes-2',meterId:'',meterLabel:'Foncier fictif'});
 assert.equal(f.configure({record:{id:'contractor-1',kind:'contractor',label:'Intervenant fictif',active:true}}).ok,true);
 f.save({...detailed,activity:'headm',siteId:'headm',category:'construction',subcategoryId:'construction-6',contractorId:'contractor-1',description:'Maçonnerie fictive'});
 const history=f.read('summary').transactions;
 assert.equal(history.filter(t=>t.category==='sonelgaz' && t.chargePeriod===4).length,2);
 assert.deepEqual(history.filter(t=>t.category===taxes.id).map(t=>t.frequency),['annual','quarterly']);
 assert.equal(history.find(t=>t.category==='misc-in').currency,'EUR');
 assert.equal(history.find(t=>t.category==='construction').contractorLabel,'Intervenant fictif');
 assert.equal(f.read('entry').transactions.length,0);
});
test('V1 : ouverture datée, retraits, dépôts, virements, change bidirectionnel et frais séparés',()=>{
 const f=functionalV1();f.configure({seed:true});
 let account=f.read('settings').records.find(a=>a.id==='personal-checking');
 assert.equal(f.configure({record:{...account,opening:{amount:1000,date:'2025-01-01'},confirmOpening:true}}).ok,true);
 assert.equal(f.read('bank').balances.find(b=>b.accountId==='cash-dzd').hasOpening,false);
 f.save(treasury('withdrawal','in',100,'personal-checking',{destinationId:'cash-dzd'}));
 f.save(treasury('deposit','out',20,'cash-dzd',{destinationId:'mother-checking'}));
 f.save(treasury('transfer','out',30,'personal-checking',{destinationId:'personal-savings'}));
 const first=f.save(treasury('exchange','out',50,'cash-dzd',{destinationId:'cash-eur',destinationAmount:2,fee:5}));
 f.save(treasury('exchange','out',1,'cash-eur',{destinationId:'cash-dzd',destinationAmount:25}));
 const closure=f.read('bank'), balance=id=>closure.balances.find(b=>b.accountId===id).cents;
 assert.equal(balance('personal-checking'),87000);
 assert.equal(balance('cash-dzd'),5000);
 assert.equal(balance('cash-eur'),100);
 assert.equal(balance('mother-checking'),2000);
 assert.equal(f.read('bank',{ownerId:'mother',currency:'DZD'}).history.length,1);
 const tx=f.read('summary').transactions.find(t=>t.requestId===first.requestId);
 assert.equal(tx.rate,0.04);assert.equal(tx.feeCents,500);assert.equal(tx.movements.length,2);
 assert.equal(f.preview(treasury('transfer','out',12,'cash-eur',{destinationId:'cash-dzd'})).error,'INVALID_FINANCE');
 assert.equal(f.preview(treasury('withdrawal','in',12,'personal-checking',{destinationId:'cash-dzd',operationDate:'2024-01-01'})).error,'INVALID_ACCOUNT');
 assert.equal(f.configure({record:{...account,opening:{amount:1000,date:'2026-01-01'},confirmOpening:true}}).error,'OPENING_BEFORE_MOVEMENTS');
 assert.equal(f.configure({record:{...account,currency:'EUR'}}).error,'ACCOUNT_LOCKED');
 const legacy=f.read(undefined);
 assert.equal(legacy.transactions.length,0);
});
test('V1 : prêts multiples, remboursement partiel et intégral et révision concurrente',()=>{
 const f=functionalV1();f.configure({seed:true});
 const loan=f.save(treasury('loanGranted','out',100,'cash-eur',{person:'Personne fictive'}));
 f.save(treasury('loanGranted','out',200,'cash-dzd',{person:'Personne fictive'}));
 const debt=f.save(treasury('borrowing','in',300,'mother-checking',{person:'Personne fictive'}));
 const installment=treasury('loanRepaid','in',60,'personal-euro',{loanId:loan.requestId});
 const first=f.writeBody(installment),parallel=f.writeBody(installment);
 assert.equal(f.write(first).ok,true);
 assert.equal(f.write(parallel).error,'STALE_REVISION');
 assert.equal(f.preview({...installment,accountId:'cash-dzd'}).error,'INVALID_LOAN');
 assert.equal(f.preview({...installment,operationDate:'2025-10-10'}).error,'INVALID_LOAN');
 f.save({...installment,amount:40});
 f.save(treasury('debtRepaid','out',220,'cash-dzd',{loanId:debt.requestId}));
 const loans=f.read('loans').loans;
 assert.equal(loans.length,3);
 assert.equal(loans.find(l=>l.id===loan.requestId).remainingCents,0);
 assert.equal(loans.find(l=>l.id===loan.requestId).repayments.length,2);
 assert.equal(loans.find(l=>l.id===debt.requestId).remainingCents,8000);
 assert.equal(f.read('entry').loans.some(l=>l.id===loan.requestId),false);
});
test('V1 : interruption avant/après append, reprise du même reçu et absence de demi-transfert',()=>{
 let interruptBefore=false,interruptAfter=false;
 const f=functionalV1({
  failAppend:(name,row)=>name==='rec_finance_commits' && row[0]==='before-fixture' && !interruptBefore && (interruptBefore=true),
  afterAppend:(name,row)=>{if(name==='rec_finance_commits' && row[0]==='after-fixture' && !interruptAfter){interruptAfter=true;throw Error('INTERRUPTED');}}
 });
 f.configure({seed:true});
 const tx=treasury('exchange','out',100,'cash-eur',{destinationId:'cash-dzd',destinationAmount:25000});
 const before=f.writeBody(tx,undefined,'before-fixture');
 assert.equal(f.write(before).ok,false);
 assert.equal(f.read('bank').history.length,0);
 assert.equal(f.write(before).ok,true);
 const after=f.writeBody(tx,undefined,'after-fixture');
 assert.equal(f.write(after).ok,false);
 assert.equal(f.write(after).replayed,true);
 assert.equal(f.write({...after,transaction:{...tx,amount:90}}).error,'IDEMPOTENCY_CONFLICT');
 assert.equal(signed(f.r,after,'manager',{actor:{id:randomUUID(),role:'manager',authVersion:1}}).error,'IDEMPOTENCY_CONFLICT');
 assert.equal(f.read('bank').history.length,4);
 assert.equal(f.r.tables.rec_finance_commits.length,4);
});
test('V1 : reprend l’initialisation interrompue entre la création de la feuille et son en-tête',()=>{
 let interrupted=false;
 const f=functionalV1({failAppend:(name,row)=>name==='rec_finance_commits' && row[0]==='request_id' && !interrupted && (interrupted=true)});
 const requestId=randomUUID();
 assert.equal(f.configure({seed:true},0,requestId).ok,false);
 assert.equal(f.r.tables.rec_finance_commits.length,0);
 assert.equal(f.configure({seed:true},0,requestId).ok,true);
 assert.equal(f.r.tables.rec_finance_commits.length,2);
});

test('V1 : le registre de trésorerie est obligatoire après configuration, même sans scope',()=>{
 const f=functionalV1();
 const preview=()=>signed(f.r,{action:'finance.preview',transaction:tx},'manager');
 assert.equal(preview().ok,true);
 assert.equal(f.configure({seed:true}).ok,true);
 assert.equal(preview().error,'INVALID_ACCOUNT');
 assert.equal(signed(f.r,{action:'finance.preview',transaction:{...tx,accountId:'cash-dzd'}},'manager').ok,true);
});

test('V1 : le reclassement du catalogue ne change pas la nature historique des cautions',()=>{
 const f=functionalV1();
 const cat={id:'depot-custom-deposit',activity:'depot',label:'Caution fictive',behavior:'deposit',subcategories:[]};
 assert.equal(f.configure({category:cat}).ok,true);
 const draft={...tx,category:cat.id,period:undefined};
 const p=signed(f.r,{action:'finance.preview',transaction:draft},'manager');
 assert.equal(p.ok,true);
 assert.equal(f.write({action:'finance.write',transaction:draft,expectedRevision:p.revision,previewHash:p.previewHash,requestId:randomUUID()}).ok,true);
 assert.equal(f.configure({category:{...cat,behavior:''}}).ok,true);
 assert.equal(f.read('summary').transactions[0].financialClass,'deposit');
});

function financeLot(extra={}){
 const f=functionalV1(extra);
 assert.equal(f.configure({seed:true}).ok,true);
 const settings=f.read('settings');
 for(const [id,amount] of [['cash-dzd',100000],['cash-eur',500],['personal-checking',100000]]){
  const account=settings.records.find(row=>row.id===id);
  assert.equal(f.configure({record:{...account,opening:{amount,date:'2025-01-01'},confirmOpening:true}}).ok,true);
 }
 const command=(command,role='admin',revision=f.read('overview').revision,requestId=randomUUID())=>
  signed(f.r,{action:'finance.write',requestId,expectedRevision:revision,command},role);
 const cash=(id='cash-dzd')=>f.read('overview').cash.find(c=>c.accountId===id);
 const count=(amount,decision,comment,accountId='cash-dzd')=>{
  const before=cash(accountId);
  const recorded=command({action:'draft',accountId,amount,confirmed:true});
  if(!recorded.ok || Math.round(amount*100)===before.theoretical)return recorded;
  return command({action:'validate',accountId,countId:cash(accountId).draft.eventId,theoretical:before.theoretical,decision,comment});
 };
 const misc=(direction,amount,fields={})=>({...fields,direction,amount,operationDate:fields.operationDate ?? v1Day,
  category:direction==='in'?'misc-in':'misc-out',activity:'famille',description:'Opération fictive',siteId:'',accountId:'cash-dzd'});
 const lookup=body=>f.read('summary').transactions.find(t=>t.requestId===body.requestId);
 return {...f,command,cash,count,misc,lookup};
}

test('EVO-001/004 : activités historiques, doublons normalisés, droits et changement de titulaire',()=>{
 const f=financeLot();
 const base=f.read('settings');
 const account=base.records.find(a=>a.id==='personal-checking');
 const action=f.save(f.misc('in',30));
 assert.equal(f.configure({activity:{id:'famille',label:'Famille fictive',active:false,order:4,sense:'in'}}).ok,true);
 assert.equal(f.preview(f.misc('in',5)).error,'INVALID_REFERENCE');
 assert.equal(f.lookup(action).activityLabel,'Famille / Divers');
 assert.equal(f.configure({activity:{id:'famille',label:'Charges   communes'}}).error,'INVALID_CATALOG');
 assert.equal(f.configure({activity:{id:'famille',label:'Famille fictive',active:true,order:4,sense:'in'}}).ok,true);
 assert.equal(f.preview(f.misc('out',5)).error,'INVALID_REFERENCE');
 assert.equal(f.preview(f.misc('in',5)).ok,true);
 assert.equal(f.configure({record:{...account,ownerId:'mother',label:'Compte transféré',opening:{amount:100000,date:'2025-01-01'}}}).ok,true);
 assert.equal(f.read('bank').records.find(a=>a.id===account.id).ownerId,'mother');
 assert.equal(f.read('bank').balances.find(a=>a.accountId===account.id).cents,10000000);
 assert.equal(f.configure({record:{...account,opening:{amount:1,date:'2025-01-01'}}}).error,'INVALID_REQUEST');
 const empty=base.records.find(a=>a.id==='personal-savings');
 assert.equal(f.configure({record:{...empty,type:'cash',currency:'EUR'}}).ok,true);
});

test('EVO-008 : périodes inclusives, loyer partiel, caution et loyer du bien indépendants du bail',()=>{
 const f=financeLot();
 const ref=(action,data)=>{
  const prior=signed(f.r,{action:'v2.read'});
  const result=signed(f.r,{action:'v2.write',expectedRevision:prior.revision,requestId:randomUUID(),command:{action,data}});
  assert.equal(result.ok,true,JSON.stringify(result));return signed(f.r,{action:'v2.read'}).state;
 };
 const unit=ref('logement',{siteId:'depot',numero:'01',type:'F2',actif:true,loyerReference:45000,cautionReference:90000}).logements[0];
 const tenant=ref('locataire',{nom:'Fictif'}).locataires[0];
 const bail=ref('bail',{logementId:unit.id,locataireId:tenant.id,statut:'actif',arrivee:'2024-01-01',loyer:42000,cautionPrevue:84000}).baux[0];
 const changed=ref('logement',{...unit,loyerReference:47000,cautionReference:94000});
 assert.equal(changed.logements[0].cautionReference,94000);
 assert.equal(changed.baux[0].cautionPrevue,84000);
 assert.equal(changed.loyers[0].montant,42000);
 const draft={direction:'in',activity:'depot',category:'loyer',operationDate:'2025-11-20',
  periodStart:'2025-11-15',periodEnd:'2025-12-14',amount:25000,bienId:unit.id,accountId:'cash-dzd'};
 const preview=f.preview(draft);
 assert.equal(preview.ok,true,JSON.stringify(preview));
 assert.equal(preview.transaction.bailId,bail.id);
 assert.equal(preview.transaction.periodEnd,'2025-12-14');
 assert.equal(f.preview({...draft,periodEnd:'2025-11-14'}).error,'INVALID_FINANCE');
 assert.equal(f.preview({...draft,amount:0}).error,'INVALID_FINANCE');
 assert.equal(f.preview({...draft,periodStart:undefined,periodEnd:undefined,period:'2024-02'}).transaction.periodEnd,'2024-02-29');
 assert.equal(f.preview({...draft,category:'caution'}).error,'INVALID_FINANCE');
 assert.equal(f.preview({...f.misc('out',100),description:'   '}).error,'INVALID_FINANCE');
 assert.equal(f.preview({...f.misc('out',100),activity:'headm',category:'construction',subcategoryId:'construction-1',description:''}).error,'INVALID_FINANCE');
});

test('ANO-004 : Commun est collectif, les anciens identifiants et écritures restent valides',()=>{
 const f=functionalV1();
 // Journal antérieur avec un Commun renommé et deux caisses associées à des personnes.
 const record=(id,kind,label,extra={})=>({id,kind,label,active:true,...extra});
 const opening={date:'2025-01-01',cents:10000};
 const legacyRecords=[
  record('shared','owner','Titulaire historique'),record('owner-commun','owner','COMMUN'),
  record('cash-dzd','account','Espèces DZD',{ownerId:'shared',type:'cash',currency:'DZD',opening}),
  record('euro-configure','account','Caisse espèces EUR',{ownerId:'shared',type:'cash',currency:'EUR'}),
  record('banque-ancienne','account','Banque fictive',{ownerId:'shared',type:'bank',currency:'DZD',opening})
 ];
 f.r.tables.rec_finance_commits=[['request_id','payload_json','created_at','actor'],
  ['reglages-historiques',JSON.stringify({kind:'treasury-settings',records:legacyRecords,categories:[]}),v1Day,'admin']];
 const original=JSON.stringify(f.r.tables);
 const bank=f.read('bank'), settings=f.read('settings'), collective=bank.records.find(r=>r.ownerType==='collective');
 assert.equal(collective.id,'owner-commun');
 assert.equal(collective.label,'Commun');
 assert.equal(bank.records.find(r=>r.id==='shared').ownerType,undefined);
 assert.deepEqual(bank.records.filter(r=>r.ownerId===collective.id).map(r=>r.id),['cash-dzd','euro-configure']);
 assert.equal(settings.seedPlan.records.some(r=>r.type==='cash'),false);
 assert.equal(JSON.stringify(f.r.tables),original);
 assert.equal(f.configure({seed:true}).ok,true);
 const newOwner=record('owner-nouveau','owner','Nouveau titulaire');
 assert.equal(f.configure({record:newOwner}).ok,true);
 assert.equal(f.configure({record:record('owner-double','owner',' commun ')}).ok,false);
 assert.equal(f.configure({record:{...collective,active:false}}).ok,false);
 const account=f.read('settings').records.find(r=>r.id==='banque-ancienne');
 const income={direction:'in',activity:'famille',category:'misc-in',operationDate:v1Day,amount:50,
  description:'Recette fictive',siteId:'',accountId:account.id};
 f.save(income);
 const originalBank=f.read('bank',{accountId:account.id});
 const move={record:{...account,ownerId:collective.id,opening:{date:opening.date,amount:100}}};
 assert.equal(signed(f.r,{action:'finance.configure',expectedRevision:f.read('bank').revision,
  requestId:randomUUID(),...move},'manager').error,'FORBIDDEN');
 const revision=f.read('bank').revision, requestId=randomUUID();
 assert.equal(f.configure(move,revision,requestId).ok,true);
 assert.equal(f.configure(move,revision,requestId).replayed,true);
 assert.equal(f.configure({record:newOwner},revision).error,'STALE_REVISION');
 const commonBank=f.read('bank',{ownerId:collective.id});
 assert.equal(commonBank.records.find(r=>r.id===account.id).ownerId,collective.id);
 assert.deepEqual(commonBank.balances.find(b=>b.accountId===account.id),originalBank.balances.find(b=>b.accountId===account.id));
 assert.deepEqual(commonBank.history,originalBank.history);
 const cash=f.read('settings').records.find(r=>r.id==='cash-dzd');
 assert.equal(f.configure({record:{...cash,opening:{date:opening.date,amount:100},ownerId:newOwner.id}}).error,'ACCOUNT_LOCKED');
 assert.equal(f.configure({record:record('cash-eur-double','account','Caisse espèces EUR',{
  ownerId:collective.id,currency:'EUR',type:'cash'})}).ok,false);
});

test('ANO-005 : le bail suit le mois ou la période, le paiement conserve sa propre date comptable',()=>{
 const f=financeLot();
 const ref=(action,data)=>{
  const prior=signed(f.r,{action:'v2.read'});
  const result=signed(f.r,{action:'v2.write',expectedRevision:prior.revision,
   requestId:randomUUID(),command:{action,data}});
  assert.equal(result.ok,true,JSON.stringify(result));return signed(f.r,{action:'v2.read'}).state;
 };
 const unit=ref('logement',{siteId:'depot',numero:'01',type:'F2',actif:true}).logements[0];
 const former=ref('locataire',{nom:'Ancien fictif'}).locataires[0];
 const current=ref('locataire',{nom:'Nouveau fictif'}).locataires[1];
 const lease=(t,arrivee,depart)=>ref('bail',{logementId:unit.id,locataireId:t.id,
  statut:depart?'termine':'actif',arrivee,depart,loyer:15000}).baux.at(-1);
 const old=lease(former,'2025-04-15','2025-07-14'), active=lease(current,'2025-07-14',null);
 const draft={direction:'in',activity:'depot',category:'loyer',operationDate:'2025-10-10',period:'2025-06',
  amount:11000,description:'Paiement partiel fictif',bienId:unit.id,bailId:old.id,accountId:'cash-dzd'};
 for(const operationDate of ['2025-10-10','2025-06-05','2025-03-31']){
  const result=f.preview({...draft,operationDate});
  assert.equal(result.ok,true,JSON.stringify(result));
  assert.equal(result.transaction.bailId,old.id);
  assert.equal(result.transaction.periodStart,'2025-06-01');
  assert.equal(result.transaction.operationDate,operationDate);
  assert.equal(result.transaction.amount,11000);
 }
 assert.equal(f.preview({...draft,operationDate:'2024-12-31'}).error,'INVALID_ACCOUNT');
 assert.equal(f.preview({...draft,bailId:active.id}).error,'INVALID_REFERENCE');
 assert.equal(f.preview({...draft,period:'2025-08'}).error,'INVALID_REFERENCE');
 assert.equal(f.preview({...draft,period:undefined,periodStart:'2025-07-14',periodEnd:'2025-08-13'}).error,'INVALID_REFERENCE');
 assert.equal(f.preview({...draft,period:'2025-07',bailId:undefined}).error,'INVALID_REFERENCE');
 assert.equal(f.preview({...draft,period:'2025-07',bailId:active.id}).ok,true);
 const body=f.save(draft);
 assert.equal(f.write(body).replayed,true);
 const posted=f.lookup(body);
 assert.equal(posted.bailId,old.id);
 assert.equal(posted.movements[0].accountId,'cash-dzd');
 assert.equal(f.command({action:'correct',operationId:posted.operationId,operationDate:'2025-11-03',reason:'Date réelle fictive'}).ok,true);
 assert.equal(f.lookup(body).period,'2025-06');
 assert.equal(f.lookup(body).bailId,old.id);
});

test('EVO-012 : ouverture réservée, correction motivée et refus avant le premier mouvement',()=>{
 const f=functionalV1();
 assert.equal(f.configure({seed:true}).ok,true);
 const make=(command,requestId=randomUUID(),expectedRevision=f.read('overview').revision)=>({action:'finance.write',requestId,expectedRevision,command});
 const opening={action:'initialize',accountId:'cash-dzd',amount:100000,date:'2025-01-01',confirmed:true};
 assert.equal(signed(f.r,make(opening),'manager').error,'FORBIDDEN');
 assert.equal(signed(f.r,make(opening),'reader').error,'FORBIDDEN');
 assert.equal(signed(f.r,make({...opening,confirmed:false})).error,'INVALID_REQUEST');
 f.save({direction:'in',activity:'famille',category:'misc-in',operationDate:v1Day,amount:50,
  description:'Recette fictive',siteId:'',accountId:'cash-dzd'});
 assert.equal(signed(f.r,make({...opening,date:'2025-11-21'})).error,'OPENING_BEFORE_MOVEMENTS');
 const body=make(opening);
 assert.equal(signed(f.r,body).ok,true);
 assert.equal(signed(f.r,body).replayed,true);
 assert.equal(signed(f.r,make(opening)).error,'ACCOUNT_LOCKED');
 const cash=f.read('overview').cash.find(c=>c.accountId==='cash-dzd');
 assert.equal(cash.canInitialize,false);
 assert.equal(cash.start,10000000);
 assert.equal(cash.theoretical,10005000);
 const account=f.read('settings').records.find(a=>a.id==='cash-dzd');
 const change={...account,opening:{amount:100500,date:'2025-01-01'},confirmOpening:true};
 assert.equal(f.configure({record:change}).error,'OPENING_REASON_REQUIRED');
 assert.equal(f.configure({record:{...change,openingReason:'Correction fictive motivée'}}).ok,true);
 const last=JSON.parse(f.r.tables.rec_finance_commits.at(-1)[1]);
 assert.equal(last.openingReason,'Correction fictive motivée');
 assert.equal(last.previousRecords[0].opening.cents,10000000);
 assert.equal(f.read('summary').transactions.length,1);
});

test('EVO-012 : confirmation, modifications historisées, écart et blocage après mouvement concurrent',()=>{
 const f=financeLot(), accountId='cash-dzd';
 const count={action:'draft',accountId,amount:100000};
 assert.equal(f.command(count,'manager').error,'COUNT_CONFIRMATION_REQUIRED');
 assert.equal(f.command({...count,confirmed:true},'reader').error,'FORBIDDEN');
 assert.equal(f.command({...count,confirmed:true},'manager').ok,true);
 assert.equal(f.cash().count.decision,'balanced');
 assert.equal(f.cash().draft,undefined);
 const revision=f.read('overview').revision, requestId=randomUUID();
 const revised={...count,amount:101000,confirmed:true};
 assert.equal(f.command(revised,'manager',revision,requestId).ok,true);
 assert.equal(f.command(revised,'manager',revision,requestId).replayed,true);
 assert.equal(f.command({...revised,amount:102000},'manager',revision,requestId).error,'IDEMPOTENCY_CONFLICT');
 assert.equal(f.command({...revised,amount:102000},'manager',revision).error,'STALE_REVISION');
 assert.equal(f.cash().draft.previousReal,10000000);
 assert.equal(f.cash().draft.difference,100000);
 assert.equal(f.cash().theoretical,10000000);
 assert.equal(f.command({action:'close',accountId,countId:f.cash().count.eventId,confirmed:true}).error,'COUNT_STALE');
 const review={action:'validate',accountId,countId:f.cash().draft.eventId,theoretical:f.cash().theoretical,decision:'adjust',comment:'Motif fictif'};
 assert.equal(f.command(review,'manager').error,'FORBIDDEN');
 f.save(f.misc('in',30));
 assert.equal(f.command(review).error,'COUNT_STALE');
 assert.equal(f.command({...revised,amount:99000},'manager').ok,true);
 assert.equal(f.cash().draft.previousReal,10100000);
 const next={...review,countId:f.cash().draft.eventId,theoretical:f.cash().theoretical,decision:'count-only'};
 assert.equal(f.command(next).ok,true);
 assert.equal(f.cash().count.decision,'count-only');
 assert.equal(f.cash().theoretical,10003000);
 assert.equal(f.cash().count.countId,next.countId);
 const close={action:'close',accountId,countId:f.cash().count.eventId};
 assert.equal(f.command({...close,confirmed:true},'manager').error,'FORBIDDEN');
 assert.equal(f.command(close).error,'COUNT_CONFIRMATION_REQUIRED');
 assert.equal(f.command({...close,confirmed:true}).ok,true);
 assert.equal(f.cash().start,10003000);
 assert.equal(f.cash().in,0);
 assert.equal(f.cash('cash-eur').closure,undefined);
 assert.equal(f.read('cash-history',{accountId}).events.length,5);
});

test('ANO-006 : soldes actifs, inactifs connus et inactifs sans ouverture',()=>{
 const f=functionalV1();
 assert.equal(f.configure({seed:true}).ok,true);
 const date='2025-01-01';
 for(const [id,active,amount,currency] of [
  ['active-known',true,321,'DZD'],['active-unknown',true,null,'DZD'],
  ['inactive-zero',false,0,'DZD'],['inactive-real',false,45,'DZD'],
  ['inactive-unknown',false,null,'DZD'],['inactive-euros',false,70,'EUR']
 ]){
  const record={id,kind:'account',label:id,type:'bank',ownerId:'personal',currency,active,
   opening:amount===null?null:{date,amount}};
  assert.equal(f.configure({record}).ok,true);
 }
 for(const scope of ['overview','bank','settings']){
  const balances=new Map(f.read(scope).balances.map(b=>[b.accountId,b]));
  assert.equal(balances.get('active-known').cents,32100);
  assert.equal(balances.get('active-known').hasOpening,true);
  assert.equal(balances.get('active-unknown').hasOpening,false);
  assert.equal(balances.get('inactive-zero').excludedFromTotals,true);
  assert.equal(balances.get('inactive-real').cents,4500);
  assert.equal(balances.get('inactive-real').excludedFromTotals,undefined);
  assert.equal(balances.get('inactive-euros').cents,7000);
  assert.equal(balances.get('inactive-unknown').hasOpening,false);
  assert.equal(balances.get('inactive-unknown').excludedFromTotals,undefined);
 }
});

test('ANO-006 : démarrage atomique avec neuf ouvertures et deux comptes TEST exclus',()=>{
 const f=financeLot();
 const extra=[['extra-fictif-bank','bank',45220],['extra-fictif-cash','cash',1000000]];
 for(const [id,type,amount] of extra){
  assert.equal(f.configure({record:{id,kind:'account',label:id,type,ownerId:'shared',currency:'DZD',active:true,
   opening:{date:'2025-01-01',amount}}}).ok,true);
 }
 f.save(f.misc('in',42));
 const initial=JSON.stringify(f.r.tables);
 const requested=new Map([['cash-dzd',1000000],['cash-eur',5000],['personal-checking',200000],['personal-savings',100000],
  ['mother-checking',150000],['mother-savings',50000],['personal-euro',2000],['mother-euro',1000],['mother-ccp',30000]]);
 const plan={date:'2025-01-01',backupHash:'a'.repeat(64),openings:[
  ...[...requested].map(([accountId,amount])=>({accountId,amount,previousIsTest:true})),
  ...extra.map(([accountId])=>({accountId,amount:null,previousIsTest:true,deactivate:true}))]};
 const denied={...plan,openings:plan.openings.map(row=>row.deactivate?{...row,amount:0}:row)};
 assert.equal(f.read('test-campaign',{campaign:denied}).error,'INVALID_REQUEST');
 const before=f.read('test-campaign',{campaign:plan});
 assert.equal(before.counts.mouvements,1);
 assert.equal(before.accounts.filter(a=>a.deactivate).length,2);
 assert.equal(JSON.stringify(f.r.tables),initial);
 const command={action:'start-test-campaign',plan,fingerprint:before.fingerprint,confirmed:true};
 const requestId=randomUUID();
 assert.equal(f.command(command,'admin',before.revision,requestId).ok,true);
 assert.equal(f.command(command,'admin',before.revision,requestId).replayed,true);
 const after=f.read('overview'), totals={DZD:0,EUR:0};
 const accounts=after.records.filter(a=>a.kind==='account');
 assert.equal(accounts.filter(a=>a.active).length,9);
 for(const a of accounts){
  const balance=after.balances.find(b=>b.accountId===a.id);
  if(a.active){assert.equal(balance.cents,requested.get(a.id)*100);totals[a.currency]+=balance.cents;}
  else{assert.equal(balance.excludedFromTotals,true);assert.equal(balance.hasOpening,false);}
 }
 assert.deepEqual(totals,{DZD:153000000,EUR:800000});
 assert.equal(after.revision,before.revision+1);
 assert.equal(f.read('bank').history.length,0);
 assert.equal(f.read('summary').transactions.length,0);
 assert.ok(after.cash.every(c=>!c.in && !c.out && !c.closure && !c.count));
 const saved=JSON.parse(initial);
 assert.deepEqual(f.r.tables.rec_finance_commits.slice(0,-1),saved.rec_finance_commits);
 assert.deepEqual(f.r.tables.transactions,saved.transactions);
 assert.deepEqual(f.r.tables.v2_referentiel_commits,saved.v2_referentiel_commits);
});

test('Campagne TEST : une frontière additive, avec révisions, archive intacte et preuves TEST',()=>{
 const f=financeLot(),accountId='cash-dzd';
 const old=f.save(f.misc('in',42));
 assert.equal(f.count(100042).ok,true);
 assert.equal(f.command({action:'close',accountId,countId:f.cash().count.eventId,confirmed:true}).ok,true);
 const original=JSON.stringify(f.r.tables);
 const plan={date:'2025-01-01',backupHash:'a'.repeat(64),openings:[{accountId,amount:1000000,previousIsTest:true}]};
 const simulate=plan=>f.read('test-campaign',{campaign:plan});
 assert.equal(simulate({...plan,openings:[{accountId,amount:1000000}]}).error,'AMBIGUOUS_TEST_DATA');
 const simulation=simulate(plan);
 assert.equal(simulation.counts.transactions,1);
 assert.equal(simulation.counts.clotures,1);
 assert.equal(simulation.accounts.find(a=>a.id==='cash-eur').openingPreserved,true);
 assert.equal(JSON.stringify(f.r.tables),original);
 const start={action:'start-test-campaign',plan,fingerprint:simulation.fingerprint,confirmed:true};
 assert.equal(f.command(start,'manager').error,'FORBIDDEN');
 assert.equal(f.command({...start,fingerprint:'incorrect'}).error,'PREVIEW_CHANGED');
 const journal=JSON.stringify(f.r.tables.rec_finance_commits);
 const requestId=randomUUID();
 assert.equal(f.command(start,'admin',simulation.revision,requestId).ok,true);
 assert.equal(f.command(start,'admin',simulation.revision,requestId).replayed,true);
 assert.equal(f.command(start,'admin',simulation.revision).error,'STALE_REVISION');
 assert.equal(JSON.stringify(f.r.tables.rec_finance_commits.slice(0,-1)),journal);
 assert.equal(f.write(old).error,'IDEMPOTENCY_CONFLICT');
 assert.equal(f.read('summary').transactions.length,0);
 assert.equal(f.read('bank').history.length,0);
 assert.equal(f.read('loans').loans.length,0);
 assert.equal(f.read('cash-history',{accountId}).events.length,0);
 assert.equal(f.cash().start,100000000);
 assert.equal(f.cash().theoretical,100000000);
 assert.equal(f.cash('cash-eur').start,50000);
 assert.equal(f.read('settings').accountRules[accountId].structureLocked,true);
 assert.equal(f.read('settings').accountRules[accountId].openingLocked,false);
 assert.equal(f.read('overview').revision,simulation.nextRevision);
 assert.equal(JSON.stringify(f.r.tables.transactions),JSON.stringify(JSON.parse(original).transactions));
 const isolated=functionalV1();
 Object.assign(isolated.r.tables,JSON.parse(original));
 const restored=isolated.read('overview');
 assert.equal(restored.revision,simulation.revision);
 assert.equal(restored.cash.find(c=>c.accountId===accountId).theoretical,10004200);
 assert.equal(restored.cash.find(c=>c.accountId===accountId).closure.real,10004200);
 const raw=f.r.tables.rec_finance_commits[5], historical=JSON.parse(raw[1]);
 assert.equal(historical.kind,'transaction');
 const foreign={...historical,transaction:{...historical.transaction,testOnly:false}};
 f.r.tables.rec_finance_commits.push(['ambiguous-fictif',JSON.stringify(foreign),v1Day,'admin']);
 assert.equal(simulate(plan).error,'AMBIGUOUS_TEST_DATA');
});

test('EVO-010 : rapprochement et clôture immuable, continuité et indépendance des devises',()=>{
 const f=financeLot();
 f.save(f.misc('in',88000));
 f.save(f.misc('out',62000));
 assert.equal(f.cash().theoretical,12600000);
 assert.equal(f.count(124500).error,'INVALID_COUNT');
 assert.equal(f.count(124500,'adjust','').error,'INVALID_COUNT');
 const reader={action:'validate',accountId:'cash-dzd',theoretical:12600000,countId:f.cash().draft.eventId,decision:'adjust',comment:'Motif fictif'};
 assert.equal(f.command(reader,'reader').error,'FORBIDDEN');
 assert.equal(f.command(reader,'manager').error,'FORBIDDEN');
 assert.equal(f.command({action:'draft',accountId:'cash-dzd',amount:124500,confirmed:true},'manager').ok,true);
 reader.countId=f.cash().draft.eventId;
 assert.equal(f.cash().draft.real,12450000);
 const requestId=randomUUID(), revision=f.read('overview').revision;
 assert.equal(f.command(reader,'admin',revision,requestId).ok,true);
 assert.equal(f.command(reader,'admin',revision,requestId).replayed,true);
 assert.equal(f.command(reader).error,'COUNT_STALE');
 const count=f.cash().count;
 assert.notEqual(count.eventId,count.regulationId);
 assert.equal(f.read('export',{mode:'history'}).rows.filter(e=>e.kind==='regularization').length,1);
 assert.equal(count.difference,-150000);
 assert.equal(f.cash().theoretical,12450000);
 assert.equal(f.cash().closure,undefined);
 assert.equal(f.command({action:'close',confirmed:true,accountId:'cash-dzd',countId:count.eventId}).ok,true);
 const closed=f.cash().closure;
 assert.equal(closed.start,10000000);
 assert.equal(closed.regularizations,-150000);
 assert.equal(f.cash().regularizations,0);
 assert.equal(f.cash().theoretical,12450000);
 assert.equal(f.command({action:'close',confirmed:true,accountId:'cash-dzd',countId:count.eventId}).error,'COUNT_STALE');
 f.save(f.misc('in',10000,{operationDate:f.r.api._v2Today_()}));
 assert.equal(f.cash().theoretical,13450000);
 assert.equal(f.cash().count.real,12450000);
 assert.equal(f.cash().stale,true);
 assert.equal(f.read('details',{accountId:'cash-dzd'}).totals.DZD.in,1000000);
 assert.equal(f.count(135000,'count-only','Écart fictif').ok,true);
 assert.equal(f.cash().count.difference,50000);
 assert.equal(f.command({action:'close',confirmed:true,accountId:'cash-dzd',countId:f.cash().count.eventId}).ok,true);
 assert.equal(f.cash().start,13450000);
 assert.equal(f.cash().closure.previousClosureId,closed.eventId);
 assert.equal(f.cash('cash-eur').closure,undefined);
 assert.equal(f.count(500,undefined,undefined,'cash-eur').ok,true);
 assert.equal(f.command({action:'close',confirmed:true,accountId:'cash-eur',countId:f.cash('cash-eur').count.eventId}).ok,true);
 assert.equal(f.cash('cash-eur').theoretical,50000);
 const history=f.read('cash-history',{accountId:'cash-dzd'}).events;
 assert.deepEqual(history.filter(e=>e.action==='close').map(e=>e.eventId),[f.cash().closure.eventId,closed.eventId]);
 const account=f.read('settings').records.find(a=>a.id==='cash-dzd');
 assert.equal(f.configure({record:{...account,opening:{amount:2,date:'2025-01-01'},confirmOpening:true}}).error,'ACCOUNT_LOCKED');
});

test('EVO-011 : ajout, correction ouverte et clôturée, reclassement, annulation et projection',()=>{
 const f=financeLot();
 const write=f.save(f.misc('in',45000));
 const t=f.lookup(write);
 assert.notEqual(t.operationId,write.requestId);
 const operationId=t.operationId;
 const original=f.read('operation',{operationId});
 assert.notEqual(original.history[0].eventId,operationId);
 assert.equal(f.command({action:'information',operationId,reason:'Complément fictif'},'manager').ok,true);
 assert.equal(f.command({action:'correct',operationId,amount:41000,reason:'Non autorisé'},'manager').error,'FORBIDDEN');
 assert.equal(f.command({action:'correct',operationId,amount:42000,reason:'Correction fictive'}).ok,true);
 assert.equal(f.count(142000).ok,true);
 assert.equal(f.command({action:'close',confirmed:true,accountId:'cash-dzd',countId:f.cash().count.eventId}).ok,true);
 const closed=f.cash().closure;
 assert.equal(f.command({action:'correct',operationId,amount:40000,operationDate:'2025-11-22',reason:'Deuxième correction'}).ok,true);
 assert.equal(f.cash().theoretical,14000000);
 assert.equal(f.cash().closure.theoretical,14200000);
 assert.equal(f.cash().closure.eventId,closed.eventId);
 assert.equal(f.read('details',{accountId:'cash-dzd'}).totals.DZD.in,-200000);
 const category={id:'recette-test',activity:'famille',label:'Recette reclassée',sense:'in',subcategories:[]};
 assert.equal(f.configure({category}).ok,true);
 assert.equal(f.command({action:'reclassify',operationId,categoryId:category.id,reason:'Motif fictif'}).ok,true);
 const effective=f.read('export',{mode:'effective'}).rows;
 assert.equal(effective[0].amount,40000);
 assert.equal(effective[0].category,category.id);
 assert.equal(f.command({action:'cancel',operationId,reason:'Annulation fictive'}).ok,true);
 assert.equal(f.command({action:'cancel',operationId,reason:'Seconde annulation'}).error,'OPERATION_CANCELLED');
 assert.equal(f.cash().theoretical,10000000);
 assert.equal(f.read('export',{mode:'effective'}).rows.length,0);
 const history=f.read('export',{mode:'history'}).rows.filter(row=>row.operationId===operationId);
 assert.deepEqual(history.map(e=>e.kind),['transaction','information','correct','correct','reclassify','cancel']);
 assert.equal(history[0].amount,45000);
 assert.equal(f.read('operation',{operationId}).original.amount,45000);
 assert.equal(f.write(write).replayed,true);
});

test('EVO-010/011 : pagination, intérêts, transfert compensé et surremboursement refusé',()=>{
 const f=financeLot();
 for(let i=0;i<24;i++)f.save(f.misc('in',i+1));
 const q={period:'custom',start:'2025-01-01',end:'2025-12-31',direction:'in',currency:'DZD'};
 const page=f.read('details',q);
 assert.equal(page.rows.length,20);
 assert.equal(page.nextOffset,20);
 assert.deepEqual(page.totals.DZD,{in:30000,out:0,count:24});
 assert.equal(f.read('details',{...q,offset:20}).rows.length,4);
 const interest={...f.misc('in',200),category:'bank-interest',activity:'bank-costs',accountId:'personal-checking'};
 f.save(interest);
 assert.equal(f.preview({...interest,accountId:'cash-dzd'}).error,'INVALID_ACCOUNT');
 const move=f.save(treasury('transfer','out',500,'personal-checking',{destinationId:'mother-checking'}));
 assert.equal(f.command({action:'correct',operationId:f.lookup(move).operationId,amount:300,reason:'Virement fictif corrigé'}).ok,true);
 const moveId=f.lookup(move).operationId;
 assert.equal(f.command({action:'correct',operationId:moveId,destinationId:'cash-eur',reason:'Devise incompatible'}).error,'INVALID_ACCOUNT');
 assert.equal(f.command({action:'correct',operationId:moveId,destinationId:'mother-savings',reason:'Compte destinataire corrigé'}).ok,true);
 const balances=f.read('bank').balances;
 assert.equal(balances.find(b=>b.accountId==='personal-checking').cents,9990000);
 assert.equal(balances.find(b=>b.accountId==='mother-checking').cents,0);
 assert.equal(balances.find(b=>b.accountId==='mother-savings').cents,30000);
 const loan=f.save(treasury('loanGranted','out',1000,'cash-eur',{person:'Personne fictive'}));
 const paid=f.save(treasury('loanRepaid','in',800,'cash-eur',{loanId:loan.requestId}));
 assert.equal(f.command({action:'correct',operationId:f.lookup(loan).operationId,amount:700,reason:'Capital incohérent'}).error,'INVALID_LOAN');
 assert.equal(f.command({action:'cancel',operationId:f.lookup(loan).operationId,reason:'Prêt partiellement remboursé'}).error,'INVALID_LOAN');
 assert.equal(f.command({action:'correct',operationId:f.lookup(paid).operationId,amount:900,reason:'Remboursement corrigé'}).ok,true);
 assert.equal(f.read('loans').loans[0].remainingCents,10000);
});

test('EVO-011 : une correction est atomique après interruption et rejouable uniquement par son auteur',()=>{
 let interrupt=true;
 const f=financeLot({afterAppend:(name,row)=>{
  if(interrupt && name==='rec_finance_commits' && row[0]==='correct-fixture'){interrupt=false;throw Error('INTERRUPTED');}
 }});
 const move=f.save(treasury('exchange','out',100,'cash-eur',{destinationId:'cash-dzd',destinationAmount:25000}));
 const command={action:'correct',operationId:f.lookup(move).operationId,amount:90,destinationAmount:20000,reason:'Change fictif corrigé'};
 const rev=f.read('overview').revision;
 assert.equal(f.command(command,'admin',rev,'correct-fixture').ok,false);
 assert.equal(f.command(command,'admin',rev,'correct-fixture').replayed,true);
 assert.equal(f.command({...command,amount:80},'admin',rev,'correct-fixture').error,'IDEMPOTENCY_CONFLICT');
 assert.equal(f.command(command,'admin',rev,'other-fixture').error,'STALE_REVISION');
 assert.equal(f.cash('cash-eur').theoretical,41000);
 assert.equal(f.cash().theoretical,12000000);
 assert.equal(f.read('operation',{operationId:command.operationId}).history.length,2);
});

test('Stabilisation V1 : dépenses rattachées au site, logement pertinent et périodes réutilisables',()=>{
 const f=functionalV1();
 const reference=(action,data)=>{
  const prior=signed(f.r,{action:'v2.read'});
  const result=signed(f.r,{action:'v2.write',expectedRevision:prior.revision,requestId:randomUUID(),command:{action,data}});
  assert.equal(result.ok,true,JSON.stringify(result));
 };
 reference('site',{nom:'Maison',actif:true});
 reference('logement',{siteId:'depot',numero:'01',type:'F2',actif:true});
 reference('logement',{siteId:'depot',numero:'L01',type:'Local',actif:true});
 reference('logement',{siteId:'headm',numero:'02',type:'F2',actif:true});
 assert.equal(f.configure({seed:true}).ok,true);
 const previous=f.read('settings'), construction=previous.categories.find(c=>c.id==='construction');
 const historique={...construction,subcategories:[...construction.subcategories,
  {id:'artisan-historique',label:'Libellé historique fictif',sense:'out',active:true,order:10}]};
 assert.equal(f.configure({category:historique}).ok,true);
 const plan=f.read('settings').seedPlan;
 assert.equal(plan.categories.length,0);
 assert.equal(plan.activities.length,0);
 assert.deepEqual(f.read('settings').categories.find(c=>c.id==='construction'),historique);
 const {state}=signed(f.r,{action:'v2.read'});
 const [appartement,local,autreSite]=state.logements;
 const base={direction:'out',activity:'azzouni-depenses',category:'azzouni-maintenance',subcategoryId:'azzouni-maintenance-appartements',
  operationDate:v1Day,amount:42,siteId:'depot',accountId:'cash-dzd'};
 assert.equal(f.preview(base).error,'INVALID_REFERENCE');
 assert.equal(f.preview({...base,propertyId:local.id}).error,'INVALID_REFERENCE');
 assert.equal(f.preview({...base,propertyId:autreSite.id}).error,'INVALID_REFERENCE');
 assert.equal(f.preview({...base,propertyId:appartement.id}).transaction.bienId,appartement.id);
 assert.equal(f.preview({...base,subcategoryId:'azzouni-maintenance-communs',propertyId:appartement.id}).error,'INVALID_REFERENCE');
 assert.equal(f.preview({...base,subcategoryId:'azzouni-maintenance-locaux',propertyId:local.id}).ok,true);
 assert.equal(f.preview({...base,subcategoryId:'azzouni-maintenance-divers'}).ok,false);
 assert.equal(f.preview({...base,subcategoryId:'azzouni-maintenance-divers',description:'Dépense fictive'}).ok,true);
 const charge={...base,category:'azzouni-charges',subcategoryId:'azzouni-charges-sonelgaz',propertyId:appartement.id,
  chargeYear:2025,chargePeriod:2,chargeFrequency:'monthly',description:'Régularisation fictive – logement vacant'};
 for(const frequency of ['monthly','quarterly','annual']){
  const transaction={...charge,chargeFrequency:frequency,chargePeriod:frequency==='annual'?1:2};
  assert.equal(f.preview(transaction).transaction.frequency,frequency);
  f.save(transaction);
 }
 assert.equal(f.configure({record:{id:'compteur-fictif',kind:'meter',active:true,label:'Compteur fictif',
  siteId:'depot',categoryId:'sonelgaz'}}).ok,true);
 assert.equal(f.preview({...charge,meterId:'compteur-fictif'}).transaction.meterLabel,'Compteur fictif');
 assert.equal(f.preview({...charge,subcategoryId:'azzouni-charges-opeor',meterId:'compteur-fictif'}).ok,false);
 assert.equal(f.preview({...charge,chargeFrequency:'weekly'}).ok,false);
 assert.equal(f.preview({...charge,chargeFrequency:'annual',chargePeriod:2}).ok,false);
 f.save(charge);
 assert.equal(f.read('summary').transactions.length,4);
 assert.equal(f.read('settings').sites.length,state.sites.length);
});

test('Stabilisation V1 : auteur authentifié, transferts internes, banque externe et échéance facultative',()=>{
 const f=functionalV1();
 assert.equal(f.configure({seed:true}).ok,true);
 const receipt=treasury('bankIn','in',120,'personal-checking',{counterparty:'Provenance fictive'});
 assert.equal(f.preview({...receipt,performedBy:undefined}).error,'INVALID_PERFORMER');
 assert.equal(f.preview({...receipt,performedBy:'   '}).error,'INVALID_PERFORMER');
 assert.equal(f.preview({...receipt,recordedBy:'Auteur falsifié'}).ok,false);
 assert.equal(f.preview({...receipt,createdAt:'2026-12-30'}).ok,false);
 assert.equal(f.preview({...receipt,accountId:'cash-dzd'}).error,'INVALID_ACCOUNT');
 const input=f.save({...receipt,performedBy:'Personne A'});
 const out=f.save(treasury('bankOut','out',45,'personal-checking',{counterparty:'Destination fictive'}));
 const transfer=f.save(treasury('transfer','out',10,'personal-checking',{destinationId:'mother-checking'}));
 assert.equal(f.write(input).replayed,true);
 for(const [request,financialClass] of [[input,'revenue'],[out,'expense'],[transfer,'transfer']]){
  const t=f.read('summary').transactions.find(t=>t.requestId===request.requestId);
  assert.equal(t.financialClass,financialClass);
  assert.equal(t.recordedBy,'local:'+id);
  assert.match(t.createdAt,/T/);
  assert.equal(t.performedBy,request===input?'Personne A':performer);
 }
 const totals=f.read('details',{source:'v2',period:'custom',start:'2025-01-01',end:'2025-12-31'}).totals.DZD;
 assert.deepEqual(totals,{in:12000,out:4500,count:3});
 const draft=treasury('loanGranted','out',100,'cash-eur',{person:'Bénéficiaire fictif',dueDate:'2025-12-01'});
 assert.equal(f.preview({...draft,dueDate:'2025-11-19'}).error,'INVALID_LOAN');
 f.save(draft);
 assert.equal(f.read('loans').loans[0].dueDate,'2025-12-01');
});

test('Stabilisation V1 : date admissible de la caisse et absence d’écriture sur refus',()=>{
 const f=functionalV1();
 assert.equal(f.configure({seed:true}).ok,true);
 for(const [operationDate,amount] of [['2025-11-20',200000],['2024-03-03',200000]]){
  f.save({direction:'in',activity:'famille',category:'misc-in',operationDate,amount,description:'Recette fictive',siteId:'',accountId:'cash-dzd'});
 }
 const prior=f.read('overview'), snapshot=JSON.stringify(f.r.tables);
 assert.equal(prior.cash.find(c=>c.accountId==='cash-dzd').latestOpeningDate,'2024-03-03');
 const cmd=(date,expectedRevision=prior.revision)=>signed(f.r,{action:'finance.write',requestId:randomUUID(),expectedRevision,
  command:{action:'initialize',accountId:'cash-dzd',date,amount:1000000,confirmed:true}});
 assert.equal(cmd('2026-12-30',prior.revision-1).error,'STALE_REVISION');
 assert.deepEqual(cmd('2025-11-20'),{ok:false,error:'OPENING_BEFORE_MOVEMENTS',latestOpeningDate:'2024-03-03'});
 assert.equal(JSON.stringify(f.r.tables),snapshot);
 assert.equal(cmd('2024-03-03').ok,true);
 assert.equal(f.read('overview').cash.find(c=>c.accountId==='cash-dzd').theoretical,140000000);
});
