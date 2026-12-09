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
function signed(r,body,role='admin',change={}){const payload=JSON.stringify({version:2,timestamp:Date.now(),nonce:Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url'),actor:{id,role,authVersion:1},request:body,...change});const env={action:'rec.gateway',payload,mac:mac(payload,key)},out=r.post(env);if(!out.payload)return out;assert.equal(out.mac,mac(out.payload,key));return JSON.parse(out.payload).response;}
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
 f.save({...detailed,activity:'headm',siteId:'headm',category:'construction',subcategoryId:'construction-6',contractorId:'contractor-1'});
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
 assert.equal(f.configure({record:{...account,opening:{amount:1000,date:'2025-01-01'}}}).ok,true);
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
 assert.equal(f.configure({record:{...account,opening:{amount:1000,date:'2026-01-01'}}}).error,'INVALID_FINANCE');
 assert.equal(f.configure({record:{...account,currency:'EUR'}}).error,'INVALID_FINANCE');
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
