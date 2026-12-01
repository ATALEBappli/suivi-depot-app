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
 const r=setup(),history=JSON.stringify(r.tables.transactions);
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
 const r=setup({REFERENTIEL_V2:'1'}),logement={numero:'05',type:'F3',etage:'RDC',actif:true};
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
