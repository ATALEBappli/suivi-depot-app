import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {reconcilePendingDeploy,pendingReconciliationGate} from '../../scripts/rec-automation/reconcile-pending-deploy.mjs';
import {RECOVERY_ONE_RUN,RECOVERY_V6} from '../../scripts/rec-automation/inspect-pending-deploy.mjs';
import {reconciliationFetcher} from '../../scripts/rec-automation/reconcile-version.mjs';
import {digest,deploymentState} from '../../scripts/rec-automation/validation.mjs';
import {setup,policy,candidate,deployment,clone} from './helpers.mjs';

function fixture(profile=RECOVERY_ONE_RUN,version=4,hooks={}) {
  const newContent=candidate('function nouvelleVersion(){}');
  const oldContent=candidate('function ancienneVersion(){}');
  const previous=deployment(version-1),active=deployment(version);
  active.deploymentConfig.description='REC '+profile.sourceSha+' '+profile.tag;
  active.entryPoints[0].webApp.entryPointConfig.access='ANYONE_ANONYMOUS';
  previous.entryPoints[0].webApp.entryPointConfig.access='ANYONE_ANONYMOUS';
  const f=setup({head:newContent,deployments:[active],hooks});
  f.versions.set(version-1,{files:oldContent.files});
  f.versions.set(version,{files:newContent.files});
  f.api.versions=async()=>[{scriptId:policy.scriptId,versionNumber:version,
    description:'REC '+profile.sourceSha+' '+profile.tag}];
  const b={schema:1,kind:'backup',tag:profile.backupTag,
    targetHash:policy.pins.scriptHash,sheetHash:policy.pins.sheetHash,
    account:policy.email,headHash:newContent.contentHash,
    content:{files:newContent.files},deployments:[previous]};
  const p={schema:1,kind:'operation',tag:profile.tag,status:'pending',
    operation:'deploy',sourceSha:profile.sourceSha,desiredHash:newContent.contentHash,
    account:policy.email,targetHash:policy.pins.scriptHash,
    checkpoint:{tag:b.tag,hash:digest(b)},deploymentsBefore:deploymentState([previous],{...policy,gatewayTransport:true}),
    headBeforeHash:newContent.contentHash,intentHash:'f'.repeat(64)};
  f.records.set('backup:'+b.tag,clone(b));
  f.records.set('operation:'+p.tag,clone(p));
  return {...f,policy:{...policy,deploymentId:active.deploymentId,gatewayTransport:true},
    expected:{...profile,hash:newContent.contentHash,backupHash:digest(b)},
    expectedVersion:version,operationHash:digest(p),deploymentHash:digest(active.deploymentId)};
}

test('version 4 publiée : archive le reçu exact et clôture sans Google Apps Script ni Sheets',async()=>{
  const f=fixture(),before=clone(f.getDeployments()),result=await reconcilePendingDeploy(f);
  assert.equal(result.status,'reconciled');assert.equal(result.version,4);
  assert.equal(f.records.get('operation:'+RECOVERY_ONE_RUN.tag).status,'done');
  assert.equal(f.records.get('backup:reconcile-'+RECOVERY_ONE_RUN.tag).originalOperation.status,'pending');
  assert.deepEqual(f.writes,[]);assert.deepEqual(f.getDeployments(),before);
  assert.equal((await reconcilePendingDeploy(f)).replayed,true);
});
test('preuve divergente ou version 4 non publiée : refuse avant toute écriture',async()=>{
  for(const defect of ['operation','deployment','version','backup','pending']) {
    const f=fixture();
    if(defect==='operation')f.operationHash='0'.repeat(64);
    if(defect==='deployment')f.deploymentHash='0'.repeat(64);
    if(defect==='version'){const ds=f.getDeployments();ds[0].deploymentConfig.versionNumber=3;f.setDeployments(ds);}
    if(defect==='backup')f.records.get('backup:'+RECOVERY_ONE_RUN.backupTag).account='unexpected@example.invalid';
    if(defect==='pending')f.records.set('operation:extra-fictif',{status:'pending',tag:'extra-fictif'});
    await assert.rejects(()=>reconcilePendingDeploy(f));
    assert.deepEqual(f.writes,[]);
    assert.equal(f.calls.some(c=>['createRecord','updateRecord'].includes(c.name)),false);
  }
});
test('transport refuse toute écriture hors sauvegarde privée/reçu précis',()=>{
  const fetcher=reconciliationFetcher({fetcher:async()=>({ok:true}),operationId:()=> 'RECORD_REC_FICTIF_1234567890'});
  assert.throws(()=>fetcher('https://script.googleapis.com/v1/projects/abc/deployments',{method:'POST'}),/RECONCILIATION_WRITE_REFUSED/);
  assert.throws(()=>fetcher('https://www.googleapis.com/upload/drive/v3/files/DIFFERENT?uploadType=multipart',{method:'PATCH'}),/RECONCILIATION_WRITE_REFUSED/);
});
test('workflow manuel et fermé : aucun déploiement ni déclenchement automatique',()=>{
  const workflow=readFileSync('.github/workflows/rec-reconcile-pending-one-run.yml','utf8');
  assert.match(workflow,/on:\n  workflow_dispatch:/);
  assert.match(workflow,/inputs\.audit_confirmed == true/);
  assert.match(workflow,/environment: REC/);
  assert.match(workflow,/group: apps-script-rec/);
  assert.match(workflow,/reconcile-pending-one-run\.mjs/);
  assert.doesNotMatch(workflow,/push:|pull_request:|schedule:|workflow_call:|contents: write/);
});


test('version 6 : clôture simulée, relecture et rejeu idempotent',async()=>{
  const f=fixture(RECOVERY_V6,6),before=clone(f.getDeployments());
  const first=await reconcilePendingDeploy(f);
  assert.equal(first.status,'reconciled');
  assert.equal(first.version,6);
  assert.equal(first.appsScriptWrites,0);
  assert.equal(f.records.get('operation:'+RECOVERY_V6.tag).status,'done');
  assert.equal(f.records.get('backup:reconcile-'+RECOVERY_V6.tag).originalOperation.status,'pending');
  assert.equal((await f.store.pending()).length,0);
  assert.deepEqual(f.getDeployments(),before);
  assert.equal((await reconcilePendingDeploy(f)).replayed,true);
  assert.deepEqual(f.calls.filter(c=>['createRecord','updateRecord'].includes(c.name)).map(c=>c.name),['createRecord','updateRecord']);
  assert.deepEqual(f.writes,[]);
});

for(const defect of ['operationHash','deploymentHash','drift','unknown'])test('régularisation v6 refuse '+defect,async()=>{
  const f=fixture(RECOVERY_V6,6);
  if(defect==='operationHash' || defect==='deploymentHash')f[defect]='0'.repeat(64);
  if(defect==='drift'){const ds=f.getDeployments();ds[0].deploymentConfig.versionNumber=5;f.setDeployments(ds);}
  if(defect==='unknown')f.expected={...f.expected,tag:'gha-99999999999-deploy'};
  await assert.rejects(()=>reconcilePendingDeploy(f));
  assert.equal(f.calls.some(c=>['createRecord','updateRecord'].includes(c.name)),false);
  assert.deepEqual(f.writes,[]);
});

test('v6 : attestation obligatoire avant régularisation',()=>{
  assert.throws(()=>pendingReconciliationGate({REC_AUTOMATION_ENABLED:'true',REC_MUTATIONS_ENABLED:'true'}),/MANUAL_AUDIT_REQUIRED/);
});

test('v6 : interruption après archivage puis reprise sans doublon',async()=>{
  let interrupted=false;
  const f=fixture(RECOVERY_V6,6,{afterRecord(kind){
    if(kind==='backup' && !interrupted){interrupted=true;throw Error('INTERRUPTION_FICTIVE');}
  }});
  await assert.rejects(()=>reconcilePendingDeploy(f),/INTERRUPTION_FICTIVE/);
  assert.equal(f.records.get('operation:'+RECOVERY_V6.tag).status,'pending');
  assert.equal((await reconcilePendingDeploy(f)).status,'reconciled');
  assert.equal(f.calls.filter(c=>c.name==='createRecord').length,1);
  assert.deepEqual(f.writes,[]);
});
