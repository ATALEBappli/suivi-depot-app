import test from 'node:test';
import assert from 'node:assert/strict';
import {operate} from '../../scripts/rec-automation/core.mjs';
import {CONFIRMATION_MS} from '../../scripts/rec-automation/confirm-deployment.mjs';
import {Refusal} from '../../scripts/rec-automation/validation.mjs';
import {candidate,clone,deployment,policy,request,setup} from './helpers.mjs';

function fixture() {
  const before=deployment(6),t=setup({head:candidate(),deployments:[before]});
  const p={...policy,deploymentId:before.deploymentId};
  const r=request(t,'deploy');
  const reports=[],delays=[];
  const opts={request:r,api:t.api,store:t.store,policy:p,uuid:t.uuid,now:t.now,
    reportPublication:e=>reports.push(e),confirmation:{wait:async ms=>{delays.push(ms);}}};
  const get=t.api.getDeployment,put=t.api.updateDeployment;
  let putAttempts=0,reads=0;
  t.api.updateDeployment=(...args)=>{putAttempts++;return put(...args);};
  t.api.getDeployment=signal=>{if(putAttempts)reads++;return get(signal);};
  return {...t,before,p,r,reports,delays,opts,go:()=>operate(opts),
    journal:()=>t.records.get('operation:'+r.requestTag),reads:()=>reads,putAttempts:()=>putAttempts};
}

function count(t,name) {return t.calls.filter(c=>c.name===name).length;}
function effects(t,{versions=1,puts=1}={}) {
  assert.equal(count(t,'createVersion'),versions);
  assert.equal(t.putAttempts(),puts);
  assert.equal(count(t,'createDeployment')+count(t,'updateContent'),0);
}

for(const scenario of [
  {name:'nominale',oldReads:0},
  {name:'réponse PUT ancienne',oldPut:true,oldReads:0},
  {name:'réponse PUT conforme, GET ancien',oldReads:1},
  {name:'conforme au dernier GET',oldPut:true,oldReads:4},
  {name:'réponse PUT perdue après mutation',lostPut:true,oldReads:0},
  {name:'GET transitoire',transient:true,oldReads:0},
])test('publication '+scenario.name,async()=>{
  const t=fixture(),put=t.api.updateDeployment,get=t.api.getDeployment;
  let read=0;
  t.api.updateDeployment=async(...args)=>{
    const d=await put(...args);
    if(scenario.lostPut)throw new Refusal('GOOGLE_WRITE_UNCERTAIN',true);
    return scenario.oldPut?clone(t.before):d;
  };
  t.api.getDeployment=async signal=>{
    const d=await get(signal);
    if(!signal)return d;
    read++;
    if(scenario.transient && read===1)throw new Refusal('GOOGLE_READ_TRANSIENT');
    return read<=scenario.oldReads?clone(t.before):d;
  };
  const result=await t.go();
  effects(t);
  assert.equal(result.status,'done');
  assert.equal(t.journal().publication.versionNumber,result.versionNumber);
  assert.equal(t.journal().publication.stage,'put_armed');
  assert.equal(t.reports[0].state,'confirmed');
  assert.equal(t.reads(),Math.max(1,scenario.oldReads+1,scenario.transient?2:0));
  assert.deepEqual(t.delays,[1000,2000,4000,8000].slice(0,t.reads()-1));
  assert.ok(await t.store.read('backup',result.backupTag));
  assert.equal((await t.go()).replayed,true);
  effects(t);
});

for(const mode of ['version précédente persistante','PUT perdu sans effet','timeout après PUT','échéance globale'])test(mode,async()=>{
  const t=fixture(),put=t.api.updateDeployment,get=t.api.getDeployment;
  t.api.updateDeployment=async(...args)=>{
    await put(...args);
    t.setDeployments([t.before]);
    if(mode!=='version précédente persistante')throw new Refusal('GOOGLE_WRITE_UNCERTAIN',true);
    return clone(t.before);
  };
  if(mode==='échéance globale') {
    const clock=new AbortController();
    t.opts.confirmation={timeout:()=>clock.signal,wait:async()=>clock.abort()};
  }
  if(mode==='timeout après PUT')t.api.getDeployment=async signal=>{
    const d=await get(signal);
    if(signal)throw new Refusal('GOOGLE_READ_INTERRUPTED');
    return d;
  };
  await assert.rejects(t.go,/PUBLICATION_INDETERMINATE/);
  assert.equal(t.reads(),mode==='échéance globale'?1:5);
  assert.equal(CONFIRMATION_MS,30000);
  assert.equal(t.reports[0].state,'indeterminate');
  assert.equal(t.journal().status,'pending');
  await assert.rejects(t.go,/UNCERTAIN_PREVIOUS_OPERATION/);
  effects(t);
});

for(const [name,mutate,code,atPut] of [
  ['mauvaise cible PUT',d=>{d.deploymentConfig.scriptId='OTHER';},'WRONG_DEPLOYMENT_TARGET',true],
  ['mauvais identifiant',d=>{d.deploymentId='OTHER_DEPLOYMENT_FICTIF';},'UNEXPECTED_DEPLOYMENT_ID'],
  ['manifeste étranger',d=>{d.deploymentConfig.manifestFileName='other';},'WRONG_DEPLOYMENT_MANIFEST'],
  ['URL différente',d=>{d.entryPoints[0].webApp.url='https://script.google.com/macros/s/OTHER/exec';},'DEPLOYMENT_CONFIGURATION_CHANGED'],
  ['droits différents',d=>{d.entryPoints[0].webApp.entryPointConfig.access='ANYONE_ANONYMOUS';},'DEPLOYMENT_CONFIGURATION_CHANGED'],
  ['exécution différente',d=>{d.entryPoints[0].webApp.entryPointConfig.executeAs='USER_ACCESSING';},'PUBLIC_DEPLOYMENT_REFUSED'],
  ['concurrence pendant GET',d=>{d.deploymentConfig.versionNumber=49;},'CONCURRENT_DEPLOYMENT_VERSION'],
  ['GET invalide',()=>{throw new Refusal('INVALID_GOOGLE_RESPONSE');},'INVALID_GOOGLE_RESPONSE'],
  ['autorisation GET',()=>{throw new Refusal('GOOGLE_READ_FAILED');},'GOOGLE_READ_FAILED'],
])test('refus immédiat '+name,async()=>{
  const t=fixture(),put=t.api.updateDeployment,get=t.api.getDeployment;
  t.opts.policy.gatewayTransport=true;
  t.api.updateDeployment=async(...args)=>{const d=await put(...args);if(atPut)mutate(d);return d;};
  t.api.getDeployment=async signal=>{const d=await get(signal);if(signal)mutate(d);return d;};
  await assert.rejects(t.go,new RegExp(code));
  assert.equal(t.reads(),atPut?0:1);
  assert.equal(t.reports[0].phase,atPut?'put':'confirmation');
  assert.equal(t.journal().status,'pending');
  effects(t);
});

test('refus immédiat en cas d’autorisation PUT refusée',async()=>{
  const t=fixture();
  t.api.updateDeployment=async()=>{throw new Refusal('GOOGLE_WRITE_FAILED',true);};
  await assert.rejects(t.go,/GOOGLE_WRITE_FAILED/);
  assert.equal(t.reads(),0);
  assert.equal(t.journal().status,'pending');
  assert.equal(count(t,'createVersion'),1);
});

for(const mode of ['création refusée','création ambiguë','contenu immuable incorrect','concurrence avant PUT','HEAD modifié avant PUT'])test(mode,async()=>{
  const t=fixture(),create=t.api.createVersion;
  t.api.createVersion=async(...args)=>{
    if(mode==='création refusée'){t.calls.push({name:'createVersion'});throw new Refusal('GOOGLE_WRITE_FAILED',true);}
    const v=await create(...args);
    if(mode==='création ambiguë')throw new Refusal('GOOGLE_WRITE_UNCERTAIN',true);
    if(mode==='contenu immuable incorrect')t.versions.set(v.versionNumber,candidate('function other(){}'));
    if(mode==='concurrence avant PUT')t.setDeployments([deployment(15)]);
    if(mode==='HEAD modifié avant PUT')t.setContent(candidate('function other(){}'));
    return v;
  };
  await assert.rejects(t.go);
  assert.equal(t.journal().status,'pending');
  assert.equal(t.reports[0].state,'not_attempted');
  await assert.rejects(t.go,/UNCERTAIN_PREVIOUS_OPERATION/);
  effects(t,{puts:0});
});

for(const mode of ['HEAD','version'])test('contenu '+mode+' modifié pendant la confirmation',async()=>{
  const t=fixture(),get=t.api.getDeployment;
  t.api.getDeployment=async signal=>{
    const d=await get(signal);
    if(signal) {
      const other=candidate('function altered(){}');
      if(mode==='HEAD')t.setContent(other);
      else t.versions.set(d.deploymentConfig.versionNumber,other);
    }
    return d;
  };
  await assert.rejects(t.go,mode==='HEAD'?/HEAD_CHANGED/:/VERSION_CONTENT_CHANGED/);
  assert.equal(t.reads(),1);
  assert.equal(t.journal().status,'pending');
  effects(t);
});
