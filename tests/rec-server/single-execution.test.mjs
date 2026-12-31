import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {bridge as legacyBridge} from '../../fixtures/rec/lot3/bridge-v7.mjs';
import {bridge} from '../../rec-server/bridge.mjs';
import {mac,pins,random} from '../../rec-server/security.mjs';
import {runtime} from '../../scripts/v2-local-runtime.mjs';

const key='a'.repeat(64), endpoint='https://script.google.com/macros/s/TEST_FICTIF/exec';
const redirect='https://script.googleusercontent.com/macros/echo?fixture=';
const now=()=>Date.parse('2026-11-21T12:00:00Z');
const user={id:'99999999-9999-4999-8999-999999999999',role:'admin',version:1,authMode:'local'};
const target={environment:'REC',scriptHash:pins.script,sheetHash:pins.sheet};
const rent={performedBy:'Personne de recette',direction:'in',activity:'depot',category:'loyer',operationDate:'2026-11-20',
  period:'2026-11',amount:18000,payment:'bank',unit:'01',description:'Lot 3 fictif'};
const baselineGateway=readFileSync(new URL('../../fixtures/rec/lot3/gateway-v7.gs',import.meta.url),'utf8');

function fake({old=false,properties={},signedTransport=true,sources}={}) {
  const r=runtime({signedTransport,properties:{REC_GATEWAY_KEY:key,REC_AUTH_MODE:'local',
    REC_LOCAL_AUTH_ENABLED:'1',REC_FINANCE_ENABLED:'1',REC_TEST_TRANSACTIONS:'1',...properties},
    readScript:file=>(sources?.[file] ?? readFileSync('apps-script/src/'+file,'utf8'))+
      (old && file==='ReferentielV2Api.gs'?'\n'+baselineGateway:'')});
  r.api.Date=class extends Date {
    constructor(...args){super(...(args.length?args:[now()]));}
    static now(){return now();}
  };
  r.tables.config_logements.push(['01','F3','LOCATAIRE FICTIF',18000]);
  r.api.ScriptApp={getScriptId:()=> 'SCRIPT_REC_FICTIF'};
  const cached=new Map();
  r.api.CacheService={getScriptCache:()=>({get:k=>cached.get(k),put:(k,v)=>cached.set(k,v)})};
  const digest=r.api.Utilities.computeDigest;
  r.api.Utilities.computeDigest=(a,s)=>s==='SCRIPT_REC_FICTIF'?[...Buffer.from(pins.script,'hex')]:
    s==='MOCK_REC'?[...Buffer.from(pins.sheet,'hex')]:digest(a,s);
  r.api.Utilities.computeHmacSha256Signature=(s,k)=>[...createHmac('sha256',k).update(s).digest()];

  const metrics={executions:0,post:0,get:0,opens:0,sheets:0,reads:0,headers:0,locks:0,postBytes:0,responseBytes:0};
  const open=r.api.SpreadsheetApp.openById;
  let holding=false;
  r.api.SpreadsheetApp.openById=id=>{
    metrics.opens++;
    assert.equal(holding,false,'aucune ouverture sous verrou anti-rejeu');
    const book=open(id),getSheet=book.getSheetByName,insert=book.insertSheet;
    function observe(sheet) {
      if(!sheet)return sheet;
      const observeRange=(range,header)=>{
        if(range.getValues){
          const read=range.getValues;
          range.getValues=()=>{metrics.reads++;if(header)metrics.headers++;return read();};
        }
        return range;
      };
      const range=sheet.getRange,data=sheet.getDataRange;
      sheet.getRange=(...args)=>observeRange(range(...args),args[0]===1 && args[2]===1);
      sheet.getDataRange=()=>observeRange(data(),false);
      return sheet;
    }
    return {...book,getSheetByName:name=>{metrics.sheets++;return observe(getSheet(name));},
      insertSheet:name=>observe(insert(name))};
  };
  const makeLock=r.api.LockService.getScriptLock;
  r.api.LockService.getScriptLock=()=>{
    const lock=makeLock();
    return {
      waitLock(ms){assert.equal(holding,false,'verrous imbriqués');lock.waitLock(ms);holding=true;metrics.locks++;},
      releaseLock(){assert.equal(holding,true);holding=false;lock.releaseLock();}
    };
  };
  return {...r,metrics,execute(body){metrics.executions++;return r.post(body);}};
}

function fakeGoogle(r,{request,reply,interruption}={}) {
  const bodies=[],responses=new Map();
  const fetcher=async(url,{method,body})=>{
    if(method==='POST'){
      assert.equal(url,endpoint);
      r.metrics.post++;
      r.metrics.postBytes+=Buffer.byteLength(body);
      const envelope=JSON.parse(body);
      bodies.push(JSON.parse(envelope.payload));
      if(interruption?.('before',bodies.at(-1)))throw Error('TIMEOUT_FIXTURE');
      const out=r.execute(request ? request(envelope):envelope);
      if(interruption?.('after',bodies.at(-1)))throw Error('TIMEOUT_FIXTURE');
      const location=redirect+bodies.length;
      responses.set(location,out);
      return new Response(null,{status:302,headers:{Location:location}});
    }
    assert.equal(method,'GET');
    r.metrics.get++;
    assert.ok(responses.has(url));
    const result=reply ? reply(responses.get(url)):responses.get(url);
    r.metrics.responseBytes+=Buffer.byteLength(JSON.stringify(result));
    return Response.json(result);
  };
  return {fetcher,bodies};
}

function connect(r,{oldWorker=false,singleExecution=true,request,reply,interruption}={}) {
  const google=fakeGoogle(r,{request,reply,interruption});
  const call=(oldWorker?legacyBridge:bridge)({endpoint,key},{...google,now,singleExecution});
  return {...google,call:(body,actor=user)=>call(body,actor)};
}
const sign=data=>{const payload=JSON.stringify(data);return {action:'rec.gateway',payload,mac:mac(payload,key)};};
const signedRequest=body=>({version:3,timestamp:now(),nonce:random(),
  actor:{id:user.id,role:user.role,authVersion:user.version},request:body,target});
const preview=async(call,transaction=rent)=>{
  const reply=await call({action:'finance.preview',transaction});
  assert.equal(reply.ok,true,JSON.stringify(reply));
  return reply;
};
const write=(reply,transaction=rent,requestId='lot3-finance-fictif')=>({action:'finance.write',transaction,
  requestId,expectedRevision:reply.revision,previewHash:reply.previewHash});

for(const entry of [
  {old:true,oldWorker:true,posts:2},
  {old:false,oldWorker:true,posts:2},
  {old:true,oldWorker:false,posts:1,refused:true},
  {old:false,oldWorker:false,posts:1}
])test(`compatibilité Worker ${entry.oldWorker?'v7':'lot 3'} / Apps Script ${entry.old?'v7':'lot 3'}`,async()=>{
  const r=fake(entry),{call,bodies}=connect(r,entry);
  const read={action:'rec.reference'},draft={action:'finance.preview',transaction:rent};
  if(entry.refused){
    for(const body of [read,draft,write(await preview(connect(fake()).call))]){
      await assert.rejects(()=>call(body),/REC_RESPONSE_NOT_AUTHENTICATED/);
    }
    assert.deepEqual(bodies.map(x=>x.version),[3,3,3]);
    assert.equal(r.metrics.opens,0);
    assert.deepEqual(r.writes,[]);
  }else{
    assert.equal((await call(read)).ok,true);
    const result=await preview(call);
    assert.deepEqual(r.writes,[]);
    const written=await call(write(result));
    assert.equal(written.ok,true);
    assert.equal(r.tables.rec_finance_commits.length,2);
    assert.equal(r.metrics.opens,3*entry.posts);
  }
  assert.equal(r.metrics.post,3*entry.posts);
  assert.equal(r.metrics.get,3*entry.posts);
});

test('rec.status explicite et mode historique choisi avant la requête',async()=>{
  const r=fake(),optimized=connect(r);
  const status=await optimized.call({action:'rec.status'});
  assert.equal(status.ok,true);
  assert.equal(status.scriptHash,pins.script);
  assert.deepEqual(optimized.bodies.map(x=>x.version),[2]);
  const legacy=connect(r,{singleExecution:false});
  assert.equal((await legacy.call({action:'rec.reference'})).ok,true);
  assert.deepEqual(legacy.bodies.map(x=>[x.version,x.request.action]),[[2,'rec.status'],[2,'rec.reference']]);
});

for(const [label,mutate] of [
  ['HMAC invalide',e=>({...e,mac:'invalid'})],
  ['HMAC absent',e=>({action:e.action,payload:e.payload})],
  ['payload modifié après signature',e=>({...e,payload:e.payload.replace('finance.write','finance.preview')})],
  ['nonce invalide',e=>sign({...JSON.parse(e.payload),nonce:'invalid'})],
  ['nonce expiré',e=>sign({...JSON.parse(e.payload),timestamp:now()-120001})],
  ['preuve absente',e=>sign({...JSON.parse(e.payload),target:undefined})],
  ['preuve incohérente',e=>sign({...JSON.parse(e.payload),target:{...target,sheetHash:'a'.repeat(64)}})],
  ['version inconnue',e=>sign({...JSON.parse(e.payload),version:999})],
  ['action non autorisée',e=>sign({...JSON.parse(e.payload),request:{action:'unknown'}})],
  ['rôle de lecteur',e=>sign({...JSON.parse(e.payload),actor:{...JSON.parse(e.payload).actor,role:'reader'}})]
])test('refus avant Sheets et sans second POST — '+label,async()=>{
  const r=fake(),{call}=connect(r,{request:mutate});
  await assert.rejects(()=>call({action:'finance.write'}),/REC_RESPONSE_NOT_AUTHENTICATED/);
  assert.equal(r.metrics.post,1);
  assert.equal(r.metrics.opens,0);
  assert.deepEqual(r.writes,[]);
});

for(const [label,properties] of [
  ['environnement PROD',{APP_ENV:'PROD'}],
  ['classeur configuré étranger',{REC_SPREADSHEET_ID:'FOREIGN',SPREADSHEET_ID:'FOREIGN'}],
  ['cibles divergentes',{SPREADSHEET_ID:'FOREIGN'}],
  ['authentification locale désactivée',{REC_LOCAL_AUTH_ENABLED:'0'}],
  ['mode OAuth',{REC_AUTH_MODE:'oauth'}],
])test('refus de configuration — '+label,async()=>{
  const r=fake({properties}),{call}=connect(r);
  await assert.rejects(()=>call({action:'finance.write'}),/REC_RESPONSE_NOT_AUTHENTICATED/);
  assert.equal(r.metrics.opens,0);
  assert.deepEqual(r.writes,[]);
});

for(const label of ['projet étranger','classeur ouvert étranger','en-têtes invalides','transport signé inactif'])test('cible réelle — '+label,async()=>{
  const r=fake({signedTransport:label!=='transport signé inactif'});
  if(label==='projet étranger')r.api.ScriptApp.getScriptId=()=> 'FOREIGN';
  if(label==='classeur ouvert étranger'){
    const open=r.api.SpreadsheetApp.openById;
    r.api.SpreadsheetApp.openById=id=>({...open(id),getId:()=> 'FOREIGN'});
  }
  if(label==='en-têtes invalides')r.tables.transactions[0][0]='bad header';
  await assert.rejects(()=>connect(r).call({action:'finance.write'}),/REC_RESPONSE_NOT_AUTHENTICATED/);
  assert.equal(r.metrics.opens,['projet étranger','transport signé inactif'].includes(label)?0:1);
  assert.ok(r.metrics.reads<=1);
  assert.deepEqual(r.writes,[]);
});

test('nonce rejoué refusé avant la seconde ouverture du classeur',()=>{
  const r=fake(),envelope=sign(signedRequest({action:'rec.reference'}));
  assert.equal(JSON.parse(r.execute(envelope).payload).response.ok,true);
  assert.deepEqual(r.execute(envelope),{ok:false,error:'FORBIDDEN'});
  assert.equal(r.metrics.opens,1);
  assert.deepEqual(r.writes,[]);
});

test('changement de cible après validation du classeur et avant mutation',async()=>{
  const r=fake(),{call}=connect(r),approved=write(await preview(call));
  const lockFactory=r.api.LockService.getScriptLock;
  let locks=0;
  r.api.LockService.getScriptLock=()=>{
    const lock=lockFactory();
    if(++locks===2){
      const wait=lock.waitLock;
      lock.waitLock=ms=>{wait(ms);r.props.SPREADSHEET_ID=r.props.REC_SPREADSHEET_ID='FOREIGN';};
    }
    return lock;
  };
  assert.equal((await call(approved)).ok,false);
  assert.deepEqual(r.writes,[]);
});

for(const [label,alter,error] of [
  ['MAC réponse',e=>({...e,mac:'invalid'}),'REC_RESPONSE_NOT_AUTHENTICATED'],
  ['nonce autre requête',e=>sign({...JSON.parse(e.payload),nonce:random()}),'REC_RESPONSE_REPLAY'],
  ['réponse ancienne',e=>sign({...JSON.parse(e.payload),version:undefined,target:undefined}),'REC_TARGET_NOT_CONFIRMED'],
  ['preuve absente',e=>sign({...JSON.parse(e.payload),target:undefined}),'REC_TARGET_NOT_CONFIRMED'],
  ['preuve différente',e=>sign({...JSON.parse(e.payload),target:{...target,scriptHash:'a'.repeat(64)}}),'REC_TARGET_NOT_CONFIRMED'],
])test('aucune nouvelle soumission — '+label,async()=>{
  const r=fake(),{call}=connect(r,{reply:alter});
  await assert.rejects(()=>call({action:'rec.reference'}),new RegExp(error));
  assert.equal(r.metrics.post,1);
  assert.deepEqual(r.writes,[]);
});

test('vrai rejeu de réponse signée ; le second nonce est différent',async()=>{
  const r=fake();let cached;
  const {call}=connect(r,{reply:response=>cached??=response});
  assert.equal((await call({action:'rec.reference'})).ok,true);
  await assert.rejects(()=>call({action:'v2.read'}),/REC_RESPONSE_REPLAY/);
  assert.equal(r.metrics.post,2);
  assert.deepEqual(r.writes,[]);
});

for(const stage of ['before','after'])test('timeout du POST métier '+stage+' ; reprise explicite avec le même requestId',async()=>{
  const r=fake(),{call}=connect(r),approved=write(await preview(call));
  const transport=connect(r,{interruption:step=>step===stage});
  const sent=r.metrics.post;
  await assert.rejects(()=>transport.call(approved),/REC_GATEWAY_POST_FAILED/);
  assert.equal(r.metrics.post-sent,1);
  assert.equal((r.tables.rec_finance_commits?.length ?? 0),stage==='before'?0:2);
  const retried=await call(approved);
  assert.equal(retried.ok,true);
  assert.equal(retried.replayed,stage==='after');
  assert.equal(r.tables.rec_finance_commits.length,2);
});

test('deux soumissions concurrentes, idempotence interversions et conflit de contenu',async()=>{
  // Les deux requêtes HTTP sont concurrentes. Le mock exécute les handlers
  // synchrones en série, comme les sections critiques sous verrou Apps Script.
  const r=fake(),legacy=connect(r,{oldWorker:true}),optimized=connect(r);
  const approved=write(await preview(legacy.call));
  const result=await Promise.all([optimized.call(approved),legacy.call(approved)]);
  assert.deepEqual(result.map(x=>x.replayed).sort(),[false,true]);
  assert.equal(r.tables.rec_finance_commits.length,2);
  const conflict=await optimized.call({...approved,transaction:{...rent,amount:19000}});
  assert.equal(conflict.error,'IDEMPOTENCY_CONFLICT');
  assert.equal(r.tables.rec_finance_commits.length,2);
});

test('révision obsolète et changement de référentiel après prévisualisation',async()=>{
  const r=fake(),{call}=connect(r);
  const previous=await preview(call);
  const expense={performedBy:'Personne de recette',direction:'out',activity:'famille',category:'divers',operationDate:'2026-11-20',amount:100,payment:'cash'};
  assert.equal((await call(write(await preview(call,expense),expense,'depense-fictive-lot3'))).ok,true);
  assert.equal((await call(write(previous))).error,'STALE_REVISION');
  const current=await preview(call);
  const change={action:'v2.write',expectedRevision:0,requestId:'site-fictif-lot3',
    command:{action:'site',data:{nom:'Site fictif',actif:true}}};
  assert.equal((await call(change)).ok,true);
  assert.equal((await call(write(current))).error,'PREVIEW_CHANGED');
  assert.equal(r.tables.rec_finance_commits.length,2);
});

test('changement de version entre POST et GET ; seule la restitution est lue',async()=>{
  const r=fake();let routeLegacy=false;
  const old=fake({old:true});
  const transport=fakeGoogle(r,{reply:value=>{routeLegacy=true;return value;}});
  const fallback=fakeGoogle(old);
  let serving=transport;
  const call=bridge({endpoint,key},{now,singleExecution:true,fetcher:(url,opts)=>{
    if(opts.method==='POST')serving=routeLegacy?fallback:transport;
    return serving.fetcher(url,opts);
  }});
  const approved=write(await preview(connect(r).call));
  assert.equal((await call(approved,user)).ok,true);
  await assert.rejects(()=>call(approved,user),/REC_RESPONSE_NOT_AUTHENTICATED/);
  assert.equal(old.metrics.post,1);
  assert.deepEqual(old.writes,[]);
  assert.equal(r.tables.rec_finance_commits.length,2);
});

test('échec de la première restitution : seul le GET est retenté',async()=>{
  const r=fake(),google=fakeGoogle(r);
  let interrupted=false;
  const call=bridge({endpoint,key},{now,singleExecution:true,fetcher:async(url,opts)=>{
    if(opts.method==='GET' && !interrupted){interrupted=true;r.metrics.get++;return new Response(null,{status:503});}
    return google.fetcher(url,opts);
  }});
  const approved=write(await preview(connect(r).call));
  const {post,get}=r.metrics;
  assert.equal((await call(approved,user)).ok,true);
  assert.equal(r.metrics.post-post,1);
  assert.equal(r.metrics.get-get,2);
  assert.equal(r.tables.rec_finance_commits.length,2);
});

test('budget Sheets, réponses et journaux identiques à la base sur les actions exposées',async t=>{
  const baseline=fake({old:true}),candidate=fake();
  const old=connect(baseline,{oldWorker:true}),optimized=connect(candidate);
  const measured=async(r,call,body)=>{
    const before={...r.metrics,writes:r.writes.length};
    const result=await call(body);
    const after={...r.metrics,writes:r.writes.length};
    const delta=Object.fromEntries(Object.keys(after).map(key=>[key,after[key]-before[key]]));
    const duration=(network,execution)=>network*(delta.post+delta.get)+execution*delta.executions;
    return {result,delta,seconds:[1,3,5,10].map(latency=>duration(latency,latency))};
  };
  async function check(body,label=body.action){
    const base=await measured(baseline,old.call,body),next=await measured(candidate,optimized.call,body);
    assert.deepEqual(next.result,base.result,label);
    assert.equal(next.result.ok,true,JSON.stringify(next.result));
    assert.deepEqual(candidate.tables,baseline.tables,label);
    assert.deepEqual(candidate.writes,baseline.writes,label);
    assert.equal(base.delta.writes,next.delta.writes,label);
    for(const k of ['executions','post','get','opens','locks'])assert.equal(base.delta[k]-next.delta[k],1,label+' '+k);
    for(const k of ['sheets','reads','headers'])assert.equal(base.delta[k]-next.delta[k],4,label+' '+k);
    for(const k of ['postBytes','responseBytes'])assert.ok(base.delta[k]>next.delta[k],label+' '+k);
    assert.deepEqual(base.seconds,[6,18,30,60]);
    assert.deepEqual(next.seconds,[3,9,15,30]);
    t.diagnostic(JSON.stringify({action:label,before:base.delta,after:next.delta,beforeSeconds:base.seconds,afterSeconds:next.seconds}));
    return next.result;
  }
  await check({action:'rec.reference'});
  await check({action:'v2.read'});
  await check({action:'finance.read',source:'v1'},'finance.read V1');
  await check({action:'finance.read',source:'v2',multisite:true},'finance.read V2');
  const {period,unit,...common}=rent;
  for(const [label,transaction] of [
    ['loyer',rent],
    ['encaissement caution',{...common,unit,category:'caution'}],
    ['restitution caution',{...common,unit,category:'caution',direction:'out'}],
    ['dépense',{...common,activity:'famille',category:'divers',direction:'out'}]
  ]){
    const approved=await check({action:'finance.preview',transaction},'finance.preview '+label);
    await check(write(approved,transaction,'operation-fictive-'+approved.revision),'finance.write '+label);
  }
  await check({action:'finance.configure',expectedRevision:4,requestId:'catalogue-fictif-lot3',
    category:{id:'travaux-fictif',label:'Travaux fictifs',activity:'headm',subcategories:[]}});
  const rows=[{num:'01',type:'F3',etage:'RDC',locataire:'LOCATAIRE FICTIF',loyer:18000}];
  const simulation=await check({action:'v2.simulate',rows});
  await check({action:'v2.import',rows,expectedRevision:simulation.revision,preview:simulation.preview,requestId:'import-fictif-lot3'});
  await check({action:'v2.write',expectedRevision:1,requestId:'local-fictif-lot3',
    command:{action:'logement',data:{siteId:'headm',numero:'L01',type:'Local',actif:true}}});
  const ref=await old.call({action:'v2.read'});
  const bail=ref.state.baux[0];
  await check({action:'rec.testTransaction.create',requestId:'transaction-test-lot3',transaction:{
    environment:'REC',testOnly:true,activity:'rental',direction:'in',nature:'income',operationDate:'2026-11-21',
    period:'2026-11',amount:18000,payment:'cash',logementId:bail.logementId,bailId:bail.id,
    locataireId:bail.locataireId,description:'Loyer 2026-11 — TEST REC'}});
  await check({action:'rec.testTransaction.list'});
});

test('la preuve supplémentaire ne réduit pas le budget du corps métier v7',async()=>{
  const r=fake(),request=signedRequest({action:'rec.reference',padding:''});
  const base=JSON.stringify({...request,version:2,target:undefined}).length;
  request.request.padding='a'.repeat(600000-base);
  // rec.reference ignore historiquement les données hors action.
  assert.equal(JSON.parse(r.execute(sign(request)).payload).response.ok,true);
  assert.equal(JSON.parse(r.execute(sign({...request,version:2,target:undefined,nonce:random()})).payload).response.ok,true);
  assert.deepEqual(r.execute(sign({...request,nonce:random(),request:{...request.request,padding:request.request.padding+'a'}})),
    {ok:false,error:'FORBIDDEN'});
});

test('V1 : projections ciblées et échange en une exécution par requête',async t=>{
 const r=fake(),{call}=connect(r);
 const snapshot=()=>({...r.metrics});
 const measure=async body=>{
  const before=snapshot(), result=await call(body);
  assert.equal(result.ok,true,JSON.stringify(result));
  const stats=Object.fromEntries(Object.keys(before).map(k=>[k,r.metrics[k]-before[k]]));
  assert.equal(stats.executions,1);
  assert.equal(stats.opens,1);
  return {result,stats};
 };
 const legacy={action:'finance.read',multisite:true};
 const baseRent=await preview(call);
 assert.equal((await call(write(baseRent))).ok,true);
 const previous=await measure(legacy);
 const entry=await measure({...legacy,scope:'entry'});
 const settings=await measure({...legacy,scope:'settings'});
 assert.equal(entry.result.rentals.length,previous.result.rentals.length);
 assert.equal(entry.result.transactions.length,0);
 assert.equal(settings.result.rentals,undefined);
 const seeded=await call({action:'finance.configure',scope:'settings',seed:true,requestId:'v1-seed-fictif',
  expectedRevision:settings.result.revision});
 assert.equal(seeded.ok,true);
 const transaction={performedBy:'Personne de recette',type:'exchange',direction:'out',operationDate:'2026-11-20',accountId:'cash-eur',
  destinationId:'cash-dzd',amount:20,destinationAmount:5000,fee:2};
 const exchange=await measure({action:'finance.preview',scope:'entry',multisite:true,transaction});
 const beforeRows=r.tables.rec_finance_commits.length;
 const commit=await measure({...write(exchange.result,transaction,'v1-change-fictif'),scope:'entry',multisite:true});
 assert.equal(r.tables.rec_finance_commits.length,beforeRows+1);
 const replay=await measure({...write(exchange.result,transaction,'v1-change-fictif'),scope:'entry',multisite:true});
 assert.equal(replay.result.replayed,true);
 assert.equal(r.tables.rec_finance_commits.length,beforeRows+1);
 const bank=await measure({...legacy,scope:'bank'});
 const loanPage=await measure({...legacy,scope:'loans'});
 const summary=await measure({...legacy,scope:'summary'});
 assert.equal(bank.result.history.length,2);
 assert.equal(bank.result.transactions,undefined);
 assert.ok(bank.stats.reads<previous.stats.reads);
 assert.equal(loanPage.result.loans.length,0);
 assert.equal(loanPage.result.rentals,undefined);
 assert.equal(summary.result.transactions.find(t=>t.type==='exchange').financialClass,'transfer');
 assert.equal(summary.result.transactions.find(t=>t.type==='exchange').feeCents,200);
 t.diagnostic(JSON.stringify(Object.fromEntries(Object.entries({previous,entry,settings,exchange,commit,bank,loanPage,summary})
  .map(([k,item])=>[k,item.stats]))));
});

if(process.env.REC_MEASURE_EVO_ANO==='1')test('Lot global : 1 800 écritures sur trois ans, V1 contre candidat',async t=>{
 const base='e24b36fccc067f7aee5dcfeceae15a92028334dd';
 const sources=Object.fromEntries(['Code.gs','ReferentielV2.gs','ReferentielV2Api.gs'].map(file=>
  [file,execFileSync('git',['show',base+':apps-script/src/'+file],{encoding:'utf8'})]));
 const before=fake({sources}),after=fake();
 const original={action:'finance.read',scope:'summary',multisite:true};
 const operation={direction:'out',activity:'famille',category:'misc-out',siteId:'',operationDate:'2026-11-20',
  amount:52,accountId:'cash-dzd',description:'Dépense fictive'};
 for(const r of [before,after]){
  const {call}=connect(r);
  const seed=await call({action:'finance.configure',scope:'settings',seed:true,requestId:'measure-seed',
   expectedRevision:0});
  assert.equal(seed.ok,true,JSON.stringify(seed));
  const start=Date.UTC(2023,10,20), end=Date.UTC(2026,10,19);
  for(let i=0;i<1800;i++){
   const date=new Date(start+(end-start)*i/1800).toISOString().slice(0,10);
   const requestId='measure-fixture-'+String(i).padStart(4,'0'), created=date+'T12:00:00.000Z';
   const amount=100+i%30;
   const transaction={...operation,operationDate:date,amount,currency:'DZD',payment:'cash',financialClass:'expense',
    movements:[{accountId:'cash-dzd',cents:-amount*100}]};
   r.tables.rec_finance_commits.push([requestId,JSON.stringify({kind:'transaction',transaction}),created,'local:'+user.id]);
  }
 }
 async function measure(r,body){
  const {call}=connect(r);
  const previous={...r.metrics}, start=performance.now(), result=await call(body);
  const milliseconds=Math.round((performance.now()-start)*100)/100;
  assert.equal(result.ok,true,JSON.stringify(result));
  return {result,stats:{...Object.fromEntries(Object.keys(previous).map(key=>[key,r.metrics[key]-previous[key]])),milliseconds}};
 }
 const measures={};
 for(const [name,r,scope] of [['v1',before,'summary'],['lot',after,'overview']]){
  const overview=await measure(r,{...original,scope});
  const warm=await measure(r,{...original,scope});
  const entry=await measure(r,{...original,scope:'entry'});
  const transaction=r===before?operation:{...operation,performedBy:'Personne de recette'};
  const preview=await measure(r,{action:'finance.preview',scope:'entry',multisite:true,transaction});
  const saved=await measure(r,{...write(preview.result,transaction,'measure-write'),scope:'entry',multisite:true});
  const detail=name==='lot'?await measure(r,{...original,scope:'details'}):undefined;
  if(detail)assert.equal(detail.result.rows.length,20);
  measures[name]={overview:overview.stats,secondBackendRead:warm.stats,entry:entry.stats,preview:preview.stats,
   write:saved.stats,detail:detail?.stats};
 }
 assert.ok(measures.lot.overview.responseBytes<measures.v1.overview.responseBytes/10);
 assert.equal(measures.lot.overview.opens,1);
 assert.equal(measures.lot.overview.executions,1);
 t.diagnostic(JSON.stringify(measures));
});
