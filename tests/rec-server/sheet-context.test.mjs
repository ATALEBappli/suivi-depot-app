import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHmac} from 'node:crypto';
import {bridge} from '../../rec-server/bridge.mjs';
import {mac,pins} from '../../rec-server/security.mjs';
import {runtime} from '../../scripts/v2-local-runtime.mjs';

const key='a'.repeat(64), now=Date.parse('2026-12-05T12:00:00Z');
const admin={id:'11111111-1111-4111-8111-111111111111',role:'admin',authMode:'local',version:1};
const reader={...admin,id:'22222222-2222-4222-8222-222222222222',role:'reader'};
const manager={...admin,id:'33333333-3333-4333-8333-333333333333',role:'manager'};
const financeJournal='rec_finance_commits', refJournal='v2_referentiel_commits';
const digestPins={SCRIPT_REC_FICTIF:pins.script,MOCK_REC:pins.sheet};
const baseline='e4a423ead63fa545c508714b6101c9b3cf116d0a';
const baselineSources=process.env.REC_COMPARE_SHEETS_BASELINE==='1' ?
 Object.fromEntries(['Code.gs','ReferentielV2Api.gs','ReferentielV2.gs'].map(file=>
  [file,execFileSync('git',['show',baseline+':apps-script/src/'+file],{encoding:'utf8'})])) : null;

function setup(sources){
 const r=runtime({signedTransport:true,
  properties:{REC_GATEWAY_KEY:key,REC_AUTH_MODE:'local',REC_LOCAL_AUTH_ENABLED:'1',REC_FINANCE_ENABLED:'1'},
  ...(sources?{readScript:file=>sources[file]}:{})});
 // Pin the fixture clock so response bodies and journal rows compare exactly.
 r.api.Date=class extends Date {
  constructor(...args){super(...(args.length?args:[now]));}
  static now(){return now;}
 };
 r.api.ScriptApp={getScriptId:()=> 'SCRIPT_REC_FICTIF'};
 const digest=r.api.Utilities.computeDigest;
 r.api.Utilities.computeDigest=(a,s)=>digestPins[s]?[...Buffer.from(digestPins[s],'hex')]:digest(a,s);
 r.api.Utilities.computeHmacSha256Signature=(s,k)=>[...createHmac('sha256',k).update(s).digest()];
 const nonces=new Map(), hooks={};
 r.api.CacheService={getScriptCache:()=>({get:k=>nonces.get(k),put(k,v){
  nonces.set(k,v);
  hooks.nonce?.();
 }})};

 const blank=()=>({opens:[],sheets:[],headers:[],full:[],locks:0,appends:[],creates:[],executions:0,http:0});
 let counts=blank(), held=false, result;
 const open=r.api.SpreadsheetApp.openById;
 function captureRange(range,kind,name){
  return {...range,getValues(){
   counts[kind].push(name);
   const values=range.getValues();
   hooks.values?.({kind,name,held});
   return values;
  }};
 }
 function captureSheet(sheet,name){
  if(!sheet)return sheet;
  return {...sheet,
   getRange(...args){return captureRange(sheet.getRange(...args),'headers',name);},
   getDataRange(){return captureRange(sheet.getDataRange(),'full',name);},
   appendRow(row){counts.appends.push(name);return sheet.appendRow(row);}
  };
 }
 r.api.SpreadsheetApp.openById=id=>{
  counts.opens.push(id);
  assert.equal(id,'MOCK_REC','aucun accès à un classeur étranger');
  const book=open(id);
  return {...book,getId:()=>id,getSheetByName(name){
   counts.sheets.push(name);
   return captureSheet(book.getSheetByName(name),name);
  },insertSheet(name){
   counts.creates.push(name);
   return captureSheet(book.insertSheet(name),name);
  }};
 };
 const getLock=r.api.LockService.getScriptLock;
 r.api.LockService.getScriptLock=()=>{
  const lock=getLock();
  return {waitLock(ms){
   lock.waitLock(ms);
   held=true;
   counts.locks++;
   hooks.lock?.(counts.locks);
  },releaseLock(){held=false;lock.releaseLock();}};
 };

 let seq=0;
 const nonce=()=>Buffer.from(String(++seq).padStart(32,'0')).toString('base64url');
 const call=bridge({endpoint:'https://script.google.com/fixture',key},{now:()=>now,nonce,
  fetcher:async(url,opts)=>{
   counts.http++;
   if(opts.method==='POST'){
    counts.executions++;
    result=r.post(JSON.parse(opts.body));
    return new Response(null,{status:302,headers:{Location:'https://script.googleusercontent.com/fixture'}});
   }
   return Response.json(result);
  }});
 function signed(body,user=admin){
  const token=nonce();
  const payload=JSON.stringify({version:2,timestamp:now,nonce:token,
   actor:{id:user.id,role:user.role,authVersion:user.version},request:body});
  const envelope=r.post({action:'rec.gateway',payload,mac:mac(payload,key)});
  if(!envelope.payload)return envelope;
  assert.equal(envelope.mac,mac(envelope.payload,key));
  const decoded=JSON.parse(envelope.payload);
  assert.equal(decoded.nonce,token);
  return decoded.response;
 }
 return {...r,call,signed,hooks,reset(){counts=blank();},get counts(){return counts;}};
}

const legacyRows=[{num:'01',type:'F2',etage:'RDC',locataire:'Locataire Fictif',loyer:5000}];
const expense={performedBy:'Personne de recette',activity:'famille',category:'divers',direction:'out',operationDate:'2026-12-05',amount:100,payment:'cash'};
const finance=(action,fields={})=>({action,multisite:true,...fields});
const change=(expectedRevision,action,data)=>({action:'v2.write',expectedRevision,requestId:'commande-'+expectedRevision,command:{action,data}});
const readRef={action:'v2.read'};
const ok=result=>{assert.equal(result.ok,true,JSON.stringify(result));return result;};

async function scenarios(r,legacy){
 r.tables.config_logements.push(...legacyRows.map(row=>[row.num,row.type,row.locataire,row.loyer]));
 r.tables.config_logements.push(['03','F3','Autre fictif',3000]);
 const {preview}=ok(r.signed({action:'v2.simulate',rows:legacyRows}));
 ok(r.signed({action:'v2.import',rows:legacyRows,preview,expectedRevision:0,requestId:'import-0001'}));
 if(legacy){
  const row=r.tables[refJournal][1], patch=JSON.parse(row[3]);
  delete patch.logements[0].siteId;
  row[3]=JSON.stringify(patch);
 }
 ok(r.signed(change(1,'logement',{siteId:'depot',numero:'02',type:'F3',actif:true})));
 ok(r.signed(change(2,'logement',{siteId:'headm',numero:'L01',type:'Local',actif:true})));
 const {state}=ok(r.signed(readRef));
 const [unit,spare]=state.logements, [bail]=state.baux, [tenant]=state.locataires;
 assert.equal(unit.siteId,'depot');
 const seed=ok(r.signed(finance('finance.preview',{transaction:expense})));
 ok(r.signed(finance('finance.write',{transaction:expense,
  expectedRevision:seed.revision,previewHash:seed.previewHash,requestId:'finance-seed'})));
 const rental={...expense,activity:'depot',category:'loyer',siteId:'depot',bienId:unit.id,bailId:bail.id,
  direction:'in',period:'2026-12',amount:5000};
 const {period,...deposit}=rental;
 const quote=ok(r.signed(finance('finance.preview',{transaction:rental})));
 const write=finance('finance.write',{transaction:rental,expectedRevision:quote.revision,
  previewHash:quote.previewHash,requestId:'finance-loyer'});
 const category={id:'fictif',label:'Catégorie fictive',activity:'famille',order:0,active:true,sense:'both',subcategories:[]};
 const steps=[
  ['Statut',{action:'rec.status'},1,0],
  ['Référentiel',readRef,legacy?5:4,0],
  ['Reliquat',{action:'rec.reference'},3,0],
  ['Finance V1',finance('finance.read',{source:'v1'}),legacy?9:8,0],
  ['Finance V2',finance('finance.read'),legacy?8:7,0],
  ['Aperçu loyer',finance('finance.preview',{transaction:rental}),legacy?8:7,0],
  ['Aperçu caution',finance('finance.preview',{transaction:{...deposit,category:'caution'}}),legacy?8:7,0],
  ['Aperçu dépense',finance('finance.preview',{transaction:expense}),legacy?7:6,0],
  ['Enregistrement loyer',write,legacy?8:7,1],
  ['Rejeu loyer',write,legacy?7:6,0],
  ['Modification locataire',change(3,'locataire',{...tenant,nom:'Fictif Modifié'}),legacy?5:4,1],
  ['Modification loyer',change(4,'loyer',{bailId:bail.id,effet:'2026-12-06',montant:5200}),legacy?5:4,1],
  ['Modification bien',change(5,'logement',{...spare,type:'F2'}),legacy?5:4,1],
  ['Transfert bien',change(6,'logement',{...spare,type:'F2',siteId:'headm'}),legacy?9:8,1],
  ['Paramétrage catégorie',finance('finance.configure',{expectedRevision:2,requestId:'categorie-001',category}),legacy?7:6,1]
 ];
 const records=[];
 for(const [name,body,oldOpens,appends] of steps){
  r.reset();
  const response=ok(await r.call(body,admin));
  records.push({name,counts:r.counts,response,oldOpens,appends});
 }
 return records;
}

function measurable(counts,response){
 return {open:counts.opens.length,sheet:counts.sheets.length,header:counts.headers.length,
  values:counts.headers.length+counts.full.length,ref:counts.full.filter(n=>n===refJournal).length,
  finance:counts.full.filter(n=>n===financeJournal).length,
  legacy:counts.full.filter(n=>n==='config_logements').length,
  locks:counts.locks,appends:counts.appends.length,bytes:Buffer.byteLength(JSON.stringify(response)),
  executions:counts.executions,http:counts.http};
}

for(const legacy of [false,true])test('coût et contrat Gateway avec '+(legacy?'ancien import':'référentiel standard'),async()=>{
 const candidate=setup(), current=await scenarios(candidate,legacy);
 const reference=baselineSources?setup(baselineSources):null;
 const previous=reference?await scenarios(reference,legacy):null;
 for(const [index,entry] of current.entries()){
  const {name,counts,response,oldOpens,appends}=entry;
  const after=measurable(counts,response), calls=name==='Statut'?1:2;
  assert.equal(after.open,calls,name);
  assert.equal(after.executions,calls,name);
  assert.equal(after.http,calls*2,name);
  assert.equal(after.locks,calls+(appends || name==='Rejeu loyer'?1:0),name);
  assert.equal(after.appends,appends,name);
  assert.equal(counts.creates.length,0,name);
  assert.equal(counts.sheets.length,new Set(counts.sheets.slice(4)).size+4,name);
  assert.equal(counts.headers.filter(n=>n!==financeJournal).length,calls*4,name);
  assert.ok(after.legacy<=1,name);
  if(legacy && name==='Finance V2')assert.equal(after.legacy,1);
  if(previous){
   const old=previous[index];
   const before=measurable(old.counts,old.response);
   assert.deepEqual(response,old.response,name);
   assert.equal(before.open,oldOpens,name);
   for(const field of ['ref','finance','locks','appends','bytes','executions','http']){
    assert.equal(after[field],before[field],name+' '+field);
   }
   if(legacy && name==='Finance V2')assert.equal(before.legacy,2);
   if(process.env.REC_REPORT_SHEET_COUNTS==='1')console.log(JSON.stringify({legacy,name,before,after}));
  }
 }
 if(reference)assert.deepEqual(candidate.tables,reference.tables);
});

function drift(r){
 r.props.SPREADSHEET_ID='PROD_FICTIF';
 r.props.REC_SPREADSHEET_ID='PROD_FICTIF';
}

test('cible initiale invalide, schémas de base et journaux invalides',()=>{
 const r=setup();
 drift(r);
 assert.equal(r.signed(readRef).error,'FORBIDDEN');
 assert.deepEqual(r.counts.opens,[]);
 for(const [name,body,error] of [
  ['config_hedam',readRef,'FORBIDDEN'],
  [refJournal,readRef,'V2_REQUEST_FAILED'],
  [financeJournal,finance('finance.read'),'REC_REQUEST_FAILED']
 ]){
  const sample=setup();
  sample.tables[name]=[['invalide']];
  assert.equal(sample.signed(body).error,error);
  assert.deepEqual(sample.counts.opens,['MOCK_REC']);
  assert.deepEqual(sample.writes,[]);
 }
});

test('dérive de cible après création du contexte ou après le nonce',()=>{
 for(const boundary of ['nonce','lock']){
  const r=setup();
  r.hooks[boundary]=()=>drift(r);
  const response=r.signed(change(0,'logement',{siteId:'depot',numero:'09',type:'F2',actif:true}));
  assert.equal(response.error,'V2_REQUEST_FAILED');
  assert.deepEqual(r.counts.opens,['MOCK_REC']);
  assert.deepEqual(r.counts.full,[]);
  assert.deepEqual(r.writes,[]);
 }
});

test('dérive juste avant append V2 ou financier, aucun ajout avec le classeur en mémoire',()=>{
 for(const financial of [false,true]){
  const r=setup();
  const quote=ok(r.signed(finance('finance.preview',{transaction:expense})));
  r.tables[refJournal]=[['revision','request_id','request_json','delta_json']];
  r.tables[financeJournal]=[['request_id','payload_json','created_at','actor']];
  r.reset();
  r.hooks.values=({kind,name,held})=>{
   if(kind==='full' && name===refJournal){assert.ok(held);drift(r);}
  };
  const write=financial?finance('finance.write',{transaction:expense,expectedRevision:quote.revision,
   previewHash:quote.previewHash,requestId:'finance-drift'}):
   change(0,'logement',{siteId:'depot',numero:'09',type:'F2',actif:true});
  assert.equal(r.signed(write).error,financial?'REC_REQUEST_FAILED':'V2_REQUEST_FAILED');
  assert.deepEqual(r.counts.opens,['MOCK_REC']);
  assert.deepEqual(r.writes,[]);
 }
});

test('lecture sous verrou après mutation concurrente, puis nouveau contexte à chaque compte',()=>{
 const r=setup(), other=setup();
 const unit=numero=>({siteId:'depot',numero,type:'F2',actif:true});
 assert.equal(ok(r.signed(readRef)).revision,0);
 ok(other.signed(change(0,'logement',unit('07'))));
 r.reset();
 r.hooks.lock=number=>{if(number===2)r.tables[refJournal]=structuredClone(other.tables[refJournal]);};
 r.hooks.values=({kind,name,held})=>{if(kind==='full' && name===refJournal)assert.ok(held);};
 const pending={...change(0,'logement',unit('08')),requestId:'commande-stale'};
 assert.equal(r.signed(pending).error,'STALE_REVISION');
 assert.deepEqual(r.writes,[]);
 assert.deepEqual(r.counts.opens,['MOCK_REC']);
 r.hooks.values=null;
 assert.equal(ok(r.signed(readRef,reader)).canWrite,false);
 assert.equal(ok(r.signed(readRef,manager)).canWrite,false);
 assert.equal(ok(r.signed(readRef,admin)).revision,1);
 assert.equal(r.counts.opens.length,4);
 assert.equal(r.signed(pending,reader).error,'FORBIDDEN');
 assert.equal(r.signed(pending,manager).error,'FORBIDDEN');
 assert.equal(r.counts.opens.length,4);
 assert.equal(ok(r.signed({action:'rec.reference'},reader)).units.some(u=>u.num==='11'),false);
 r.tables.config_logements.push(['11','F2','Fictif Actualisé',5000]);
 assert.equal(ok(r.signed({action:'rec.reference'},manager)).units.some(u=>u.num==='11'),true);
 assert.equal(r.counts.opens.length,6);
});

test('révision financière relue sous verrou après un enregistrement concurrent',()=>{
 const r=setup(), other=setup();
 const preview=ok(r.signed(finance('finance.preview',{transaction:expense}),manager));
 const write=finance('finance.write',{transaction:expense,expectedRevision:preview.revision,
  previewHash:preview.previewHash,requestId:'finance-initial'});
 ok(other.signed(write,manager));
 r.reset();
 r.hooks.lock=number=>{if(number===2)r.tables[financeJournal]=structuredClone(other.tables[financeJournal]);};
 r.hooks.values=({kind,name,held})=>{if(kind==='full' && name===financeJournal)assert.ok(held);};
 assert.equal(r.signed({...write,requestId:'finance-retardee'},manager).error,'STALE_REVISION');
 assert.deepEqual(r.counts.opens,['MOCK_REC']);
 assert.deepEqual(r.counts.appends,[]);
 assert.deepEqual(r.tables[financeJournal],other.tables[financeJournal]);
});

test('journaux absents ou vides, initialisation unique et rejeu sans ajout',()=>{
 const r=setup();
 assert.equal(ok(r.signed(readRef)).revision,0);
 assert.equal(ok(r.signed(finance('finance.read'))).revision,0);
 assert.deepEqual(r.writes,[]);
 const property=change(0,'logement',{siteId:'headm',numero:'L02',type:'Local',actif:true});
 const quote=ok(r.signed(finance('finance.preview',{transaction:expense})));
 const operation=finance('finance.write',{transaction:expense,expectedRevision:quote.revision,
  previewHash:quote.previewHash,requestId:'finance-vide'});
 for(const [name,action] of [[financeJournal,operation],[refJournal,property]]){
  assert.equal(r.tables[name],undefined);
  r.reset();
  ok(r.signed(action));
  assert.deepEqual(r.counts.creates,[name]);
  assert.deepEqual(r.counts.appends,[name,name]);
  assert.deepEqual(r.counts.opens,['MOCK_REC']);
  assert.equal(r.counts.sheets.filter(sheet=>sheet===name).length,1);
  r.reset();
  assert.equal(ok(r.signed(action)).replayed,true);
  assert.deepEqual(r.counts.appends,[]);
 }
 r.tables[financeJournal].splice(1);
 r.tables[refJournal].splice(1);
 assert.equal(ok(r.signed(readRef)).revision,0);
 assert.equal(ok(r.signed(finance('finance.read'))).revision,0);
});
