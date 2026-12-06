import test from 'node:test';
import assert from 'node:assert/strict';
import {diagnosePendingOneRun,recoveryInputs} from '../../scripts/rec-automation/diagnose-pending-one-run.mjs';
import {reconcilePendingOneRun,receiptOnlyFetcher} from '../../scripts/rec-automation/reconcile-pending-one-run.mjs';
import {packageCommit} from '../../scripts/rec-automation/package.mjs';
import {digest,deploymentState} from '../../scripts/rec-automation/validation.mjs';
import {pinnedDeploymentProof} from '../../scripts/rec-automation/confirm-deployment.mjs';
import {setup,policy,candidate,deployment,clone} from './helpers.mjs';

const incident={
  previous:6,number:7,tag:'gha-47578470164-deploy',sourceSha:'5ffc86dde175d6f59f13d6158138dd906931b1c7',
  previousSha:'5c9ed7409102ac1af8237317d7b65f3a6ef2a27d',
  hash:'28b0701ab2793bbd1c443c8341f27dac1dac9ebb52898e1a816e8006856b93ad',
  previousHash:'f079bfbd3e930388fccbfeead31c55fff9a1f7d31060c8cab4fde7f4b9656d37',
};

function fixture({number=24,previous=number-2,tag='gha-99900111-deploy',sourceSha='b'.repeat(40),
  install=true,legacy=true,status='pending',exact=false,hooks={}}={}) {
  const prior=exact?packageCommit(incident.previousSha,undefined,{gatewayTransport:true}):candidate('function previous(){}');
  const current=exact?packageCommit(sourceSha,undefined,{gatewayTransport:true}):candidate('function current(){}');
  const active=deployment(number),before=deployment(previous),description='REC '+sourceSha+' '+tag;
  if(exact)for(const d of [active,before])d.entryPoints[0].webApp.entryPointConfig.access='ANYONE_ANONYMOUS';
  active.deploymentConfig.description=description;
  active.updateTime='2026-12-05T23:44:00Z';
  const t=setup({head:current,deployments:[active],hooks});
  const p={...policy,gatewayTransport:true,deploymentId:active.deploymentId};
  const known={scriptId:p.scriptId,versionNumber:number,description};
  t.api.versions=async()=>[known];
  t.api.getVersion=async n=>n===number?known:null;
  t.versions.set(number,clone(current));
  t.versions.set(previous,clone(prior));
  const privateFields={schema:1,account:p.email,targetHash:p.pins.scriptHash};
  const installs=tag.replace(/-deploy$/,'-install');
  function addReceipt(ref,operation,isDone,old,backupTag) {
    const saved={...privateFields,kind:'backup',tag:backupTag,sheetHash:p.pins.sheetHash,
      headHash:old.contentHash,content:{files:old.files},deployments:[before]};
    const checkpoint={tag:backupTag,hash:digest(saved)};
    const receipt={...privateFields,kind:'operation',tag:ref,operation,status:isDone?'done':'pending',
      intentHash:'d'.repeat(64),checkpoint,sourceSha,desiredHash:current.contentHash,headBeforeHash:old.contentHash,
      deploymentsBefore:deploymentState([before],p)};
    if(isDone)receipt.result={operation,status:'done',requestTag:ref,backupTag,backupHash:checkpoint.hash,
      headHash:current.contentHash,versionNumber:operation==='deploy'?number:null};
    t.records.set('backup:'+backupTag,saved);
    t.records.set('operation:'+ref,receipt);
    return receipt;
  }
  if(install)addReceipt(installs,'install',true,prior,'backup-install-fictif');
  const receipt=addReceipt(tag,'deploy',status==='done',current,'backup-deploy-fictif');
  if(!legacy)receipt.publication={schema:1,stage:'put_armed',installationTag:install?installs:null,
    versionNumber:number,description,contentHash:current.contentHash,baselineHash:digest(pinnedDeploymentProof(before))};
  return {...t,policy:p,number,previous,before,active,receipt,
    expected:{tag,sourceSha,hash:current.contentHash,previousHash:prior.contentHash,installationExpected:String(install)}};
}

const writes=t=>t.calls.filter(c=>['createRecord','updateRecord','createVersion','createDeployment','updateDeployment','updateContent'].includes(c.name));
const approvals=({operationHash,deploymentHash,proofHash})=>({operationHash,deploymentHash,proofHash});
const diagnose=diagnosePendingOneRun;
async function reconcile(t,approval) {
  return reconcilePendingOneRun({...t,approval:approval ?? approvals(await diagnose(t))});
}

async function confirmFixture(t) {
  const backups=[...t.records.entries()].filter(([k])=>k.startsWith('backup:')).map(clone);
  const proof=await diagnose(t);
  assert.equal(proof.classification,'confirmed');
  assert.equal(proof.createdVersion,t.number);
  assert.equal(proof.activeVersion,t.number);
  assert.equal(proof.previousVersion,t.previous);
  assert.equal(proof.immutableHash,t.expected.hash);
  assert.equal(proof.headHash,t.expected.hash);
  assert.deepEqual(proof.backupIntegrity,{deployment:true,installation:t.expected.installationExpected==='true'?true:null});
  assert.deepEqual(await diagnose(t),proof);
  assert.deepEqual(writes(t),[]);
  assert.equal(JSON.stringify(proof).includes('https:'),false);
  assert.equal(JSON.stringify(proof).includes(t.policy.scriptId),false);
  assert.equal(JSON.stringify(proof).includes(t.receipt.checkpoint.tag),false);
  const result=await reconcile(t,approvals(proof));
  assert.equal(result.status,'reconciled');
  assert.equal(result.version,t.number);
  assert.equal(result.appsScriptWrites,0);
  assert.equal((await reconcile(t,approvals(proof))).replayed,true);
  const after=await diagnose(t);
  assert.equal(after.receiptStatus,'done');
  assert.equal(after.reconciled,true);
  assert.equal(after.proofHash,proof.proofHash);
  assert.deepEqual(writes(t).map(c=>c.name),['updateRecord','updateRecord']);
  for(const [key,value] of backups)assert.deepEqual(t.records.get(key),value);
  const saved=t.records.get('operation:'+t.expected.tag);
  assert.deepEqual(saved.reconciliationArchive.originalOperation,t.receipt);
  assert.equal(digest(saved.reconciliationArchive),saved.reconciliation.archiveHash);
}

test('reçu historique v7, sauvegardes distinctes, diagnostic et clôture simulés',async()=>{
  const exact=process.env.AUT01_USE_GIT_FIXTURES==='true';
  const t=fixture({...incident,exact});
  assert.equal(t.expected.sourceSha,incident.sourceSha);
  assert.equal(t.expected.tag,incident.tag);
  if(exact) {
    assert.equal(t.expected.hash,incident.hash);
    assert.equal(t.expected.previousHash,incident.previousHash);
  }
  await confirmFixture(t);
});

test('nouveau reçu : version lue directement, autre SHA et autre référence',async()=>{
  const t=fixture({number:45,sourceSha:'c'.repeat(40),tag:'gha-87300911-deploy',legacy:false,install:false});
  t.api.versions=async()=>assert.fail('version list interdite quand le numéro est enregistré');
  await confirmFixture(t);
});

test('reçu de publication autonome done : diagnostic possible sans réarchivage',async()=>{
  const t=fixture({tag:'gha-77123456',install:false,status:'done'});
  assert.equal((await diagnose(t)).receiptStatus,'done');
  await assert.rejects(()=>reconcile(t),/ALREADY_COMPLETED_WITHOUT_RECONCILIATION/);
  assert.deepEqual(writes(t),[]);
});

test('ancien reçu déjà réconcilié : archive privée externe conservée',async()=>{
  const t=fixture(),proof=await diagnose(t);
  const tag='reconcile-'+t.expected.tag;
  const archive={...t.records.get('backup:backup-deploy-fictif'),tag,
    originalRecordId:'operation:'+t.expected.tag,originalOperation:clone(t.receipt),
    operationHash:proof.operationHash,deploymentHash:digest(t.policy.deploymentId)};
  t.records.set('backup:'+tag,archive);
  t.records.set('operation:'+t.expected.tag,{...t.receipt,status:'done',
    result:{operation:'deploy',status:'done',requestTag:t.expected.tag,headHash:t.expected.hash,
      backupTag:t.receipt.checkpoint.tag,backupHash:t.receipt.checkpoint.hash,versionNumber:t.number},
    reconciliation:{schema:1,archiveTag:tag,archiveHash:digest(archive),operationHash:proof.operationHash,deploymentHash:archive.deploymentHash}});
  assert.equal((await diagnose(t)).reconciled,true);
  assert.equal((await reconcile(t,approvals(proof))).replayed,true);
  assert.deepEqual(writes(t),[]);
});

test('version précédente active : résultat indéterminé, reçu non clôturé',async()=>{
  const t=fixture();
  t.setDeployments([t.before]);
  const proof=await diagnose(t);
  assert.equal(proof.classification,'indeterminate');
  assert.equal(proof.activeHash,t.expected.previousHash);
  await assert.rejects(()=>reconcile(t,approvals(proof)),/PUBLISHED_VERSION_NOT_VERIFIED/);
  assert.deepEqual(writes(t),[]);
});

for(const stage of ['before_version','version_requested','version_verified'])test('checkpoint '+stage+' : PUT non effectué',async()=>{
  const t=fixture({legacy:false});
  t.setDeployments([t.before]);
  if(stage!=='version_verified')t.receipt.publication={schema:1,stage,installationTag:t.receipt.publication.installationTag};
  else t.receipt.publication.stage=stage;
  const proof=await diagnose(t);
  assert.equal(proof.classification,'not_attempted');
  assert.equal(proof.createdVersion,stage==='before_version'?null:t.number);
  await assert.rejects(()=>reconcile(t,approvals(proof)),/PUBLISHED_VERSION_NOT_VERIFIED/);
  assert.deepEqual(writes(t),[]);
});

for(const [defect,change,code] of [
  ['description absente',t=>{t.api.versions=async()=>[];},'AMBIGUOUS_CREATED_VERSION'],
  ['description ambiguë',t=>{const list=t.api.versions;t.api.versions=async()=>{const l=await list();return [...l,...l];};},'AMBIGUOUS_CREATED_VERSION'],
  ['autre opération',t=>{t.receipt.tag='another-operation';},'PUBLICATION_RECEIPT_MISMATCH'],
  ['SHA différent',t=>{t.receipt.sourceSha='a'.repeat(40);},'PUBLICATION_RECEIPT_MISMATCH'],
  ['reçu incomplet',t=>{delete t.receipt.intentHash;},'PUBLICATION_RECEIPT_MISMATCH'],
  ['reçu d’installation',t=>{t.receipt.operation='install';},'PUBLICATION_RECEIPT_MISMATCH'],
  ['sauvegarde de publication absente',t=>{t.records.delete('backup:backup-deploy-fictif');},'BACKUP_HASH_MISMATCH'],
  ['sauvegarde d’installation altérée',t=>{t.records.get('backup:backup-install-fictif').sheetHash='0'.repeat(64);},'BACKUP_HASH_MISMATCH'],
  ['version immuable divergente',t=>{t.versions.set(t.number,candidate());},'VERSION_CONTENT_CHANGED'],
  ['empreinte précédente erronée',t=>{t.expected.previousHash='0'.repeat(64);},'VERSION_CONTENT_CHANGED'],
  ['candidat erroné',t=>{t.expected.hash='0'.repeat(64);},'PUBLICATION_RECEIPT_MISMATCH'],
  ['ancienne sauvegarde déclarée absente',t=>{t.expected.installationExpected='false';},'INSTALLATION_REFERENCE_MISMATCH'],
  ['mauvaise identité',t=>{t.api.identity=async()=>({email:'other@example.invalid'});},'WRONG_GOOGLE_ACCOUNT'],
  ['mauvais projet',t=>{t.api.project=async()=>({scriptId:'OTHER'});},'WRONG_PROJECT'],
  ['droits Sheets incorrects',t=>{const metadata=t.api.fileMetadata;t.api.fileMetadata=async id=>id===t.policy.sheetId?{}:metadata(id);},'INVALID_FILE_PERMISSIONS'],
  ['HEAD modifié',t=>{t.setContent(candidate());},'HEAD_CHANGED'],
  ['concurrence du déploiement',t=>{t.setDeployments([deployment(t.number+1)]);},'CONCURRENT_DEPLOYMENT_VERSION'],
])test('diagnostic refuse '+defect,async()=>{
  const t=fixture();
  change(t);
  await assert.rejects(()=>diagnose(t),new RegExp(code));
  assert.deepEqual(writes(t),[]);
});

for(const stage of ['archive écrite','clôture écrite','requête d’archive perdue','relecture finale interrompue'])test('reprise '+stage,async()=>{
  let interrupted=false;
  const t=fixture({hooks:{afterRecordUpdate(value) {
    if((stage==='archive écrite' && value.status==='pending') || (stage==='clôture écrite' && value.status==='done')) {
      if(!interrupted){interrupted=true;throw Error('RESPONSE_LOST');}
    }
  }}});
  const approval=approvals(await diagnose(t));
  if(stage==='requête d’archive perdue') {
    const update=t.store.update;
    t.store.update=async(...args)=>{
      if(!interrupted){interrupted=true;throw Error('RESPONSE_LOST');}
      return update(...args);
    };
  }
  if(stage==='relecture finale interrompue') {
    const read=t.store.read;
    t.store.read=async(...args)=>{
      const r=await read(...args);
      if(!interrupted && r?.value.status==='done' && r.value.operation==='deploy') {
        interrupted=true;throw Error('RESPONSE_LOST');
      }
      return r;
    };
  }
  await assert.rejects(()=>reconcile(t,approval),/RESPONSE_LOST/);
  await assert.rejects(()=>reconcile(t,{...approval,proofHash:'e'.repeat(64)}),/APPROVED_PROOF_MISMATCH/);
  assert.equal((await reconcile(t,approval)).status,'reconciled');
  assert.equal((await reconcile(t,approval)).replayed,true);
  assert.deepEqual(writes(t).map(c=>c.name),['updateRecord','updateRecord']);
});

for(const object of ['receipt','deployment','backup'])test('concurrence après archivage '+object,async()=>{
  const t=fixture({hooks:{afterRecordUpdate(value) {
    if(value.status!=='pending')return;
    if(object==='receipt')t.records.get('operation:'+t.expected.tag).headBeforeHash='0'.repeat(64);
    if(object==='deployment')t.setDeployments([deployment(t.number+1)]);
    if(object==='backup')t.records.delete('backup:backup-deploy-fictif');
  }}});
  const approval=approvals(await diagnose(t));
  await assert.rejects(()=>reconcile(t,approval));
  assert.equal(t.records.get('operation:'+t.expected.tag).status,'pending');
  assert.deepEqual(writes(t).map(c=>c.name),['updateRecord']);
});

test('les preuves du diagnostic expirent même si la version active reste la même',async()=>{
  const t=fixture(),approval=approvals(await diagnose(t));
  t.setDeployments([{...t.active,updateTime:'2026-12-06T09:00:00Z'}]);
  await assert.rejects(()=>reconcile(t,approval),/APPROVED_PROOF_MISMATCH/);
  assert.deepEqual(writes(t),[]);
});

test('gates des entrées et transport de clôture limités au reçu exact',()=>{
  const env={REC_APPROVED_AUTOMATION_SHA:'a'.repeat(40),REC_WORKFLOW_SHA:'a'.repeat(40),
    REC_APPROVED_SOURCE_SHA:'b'.repeat(40),REC_APPROVED_CANDIDATE_HASH:'c'.repeat(64),
    REC_APPROVED_PREVIOUS_HASH:'d'.repeat(64),REC_OPERATION_REFERENCE:'gha-90012345-deploy',REC_EXPECT_INSTALLATION:'true'};
  assert.equal(recoveryInputs(env).tag,env.REC_OPERATION_REFERENCE);
  assert.throws(()=>recoveryInputs({...env,REC_WORKFLOW_SHA:'b'.repeat(40)}),/WORKFLOW_SHA_MISMATCH/);
  assert.throws(()=>recoveryInputs({...env,REC_OPERATION_REFERENCE:"' or 'true"}),/INVALID_PUBLICATION_REFERENCE/);
  assert.throws(()=>recoveryInputs({...env,REC_APPROVED_SOURCE_SHA:'main'}),/INVALID_PUBLICATION_REFERENCE/);
  const send=receiptOnlyFetcher({fetcher:()=>true,operationId:()=> 'EXACT'});
  const upload='https://www.googleapis.com/upload/drive/v3/files';
  assert.equal(send(upload+'/EXACT?uploadType=multipart',{method:'PATCH'}),true);
  assert.throws(()=>send(upload+'?uploadType=multipart',{method:'POST'}),/RECONCILIATION_WRITE_REFUSED/);
  assert.throws(()=>send(upload+'/OTHER?uploadType=multipart',{method:'PATCH'}),/RECONCILIATION_WRITE_REFUSED/);
  assert.throws(()=>send('https://script.googleapis.com/v1/projects/other',{method:'PUT'}),/RECONCILIATION_WRITE_REFUSED/);
  assert.throws(()=>send('https://sheets.googleapis.com/v4/spreadsheets/other',{method:'POST'}),/RECONCILIATION_WRITE_REFUSED/);
});
