import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inspectPendingDeploy,RECOVERY_ONE_RUN,RECOVERY_V6} from '../../scripts/rec-automation/inspect-pending-deploy.mjs';
import {inspect} from '../../scripts/rec-automation/core.mjs';
import {readOnlyFetcher} from '../../scripts/rec-automation/diagnose-version.mjs';
import {digest,deploymentState} from '../../scripts/rec-automation/validation.mjs';
import {setup,policy,candidate,deployment,clone} from './helpers.mjs';

async function inspectLegacy(f) {
  const state=await inspect(f);
  return inspectPendingDeploy({...f,state,pending:await f.store.pending()});
}

function fixture({published=6,created=6,profile=RECOVERY_V6}={}) {
  const current=candidate('function nouvelleVersion(){}');
  const previous=candidate('function ancienneVersion(){}');
  const baseline=deployment(5),active=deployment(published);
  active.deploymentConfig.description='REC '+profile.sourceSha+' '+profile.tag;
  const t=setup({head:current,deployments:[active]});
  t.versions.set(5,{files:previous.files});
  t.versions.set(created,{files:current.files});
  if(!t.versions.has(published))t.versions.set(published,{files:current.files});
  t.api.versions=async()=>[{scriptId:policy.scriptId,versionNumber:created,
    description:'REC '+profile.sourceSha+' '+profile.tag}];
  const backup={schema:1,kind:'backup',tag:profile.backupTag,
    targetHash:policy.pins.scriptHash,sheetHash:policy.pins.sheetHash,
    account:policy.email,headHash:current.contentHash,content:{files:current.files},deployments:[baseline]};
  const pending={tag:profile.tag,status:'pending',operation:'deploy',
    sourceSha:profile.sourceSha,desiredHash:current.contentHash,
    account:policy.email,targetHash:policy.pins.scriptHash,
    checkpoint:{tag:profile.backupTag,hash:digest(backup)},
    deploymentsBefore:deploymentState([baseline],policy)};
  t.records.set('backup:'+profile.backupTag,clone(backup));
  t.records.set('operation:'+profile.tag,clone(pending));
  return {t,api:t.api,store:t.store,policy:{...policy,gatewayTransport:true,deploymentId:active.deploymentId},
    expected:{...profile,hash:current.contentHash,backupHash:digest(backup)}};

}

test('cible épinglée au reçu du run unique #50',()=>{
  assert.equal(RECOVERY_ONE_RUN.tag,'gha-45038142518-deploy');
  assert.equal(RECOVERY_ONE_RUN.hash,'cbee0b2b863fba15257480eef44d3615191e1e07d2352e4c5cecf27a03abce61');
  assert.equal(RECOVERY_ONE_RUN.backupTag,'0e71f760-7814-456f-8a7c-c16ac696f265');
});
test('diagnostic fail-closed si preuves fictives différentes, aucune mutation',async()=>{
  const f=fixture();
  await assert.rejects(()=>inspectLegacy({...f,expected:RECOVERY_V6}),/PENDING_PROOF_MISMATCH|HEAD_CHANGED/);
  assert.deepEqual(f.t.writes,[]);
});
test('aucune mutation possible depuis le transport diagnostic',async()=>{
  const fetcher=readOnlyFetcher(async()=>({ok:true}));
  assert.throws(()=>fetcher('https://script.googleapis.com/v1/projects/target/content',{method:'PUT'}),/DIAGNOSTIC_WRITE_REFUSED/);
  assert.throws(()=>fetcher('https://www.googleapis.com/drive/v3/files',{method:'POST'}),/DIAGNOSTIC_WRITE_REFUSED/);
});
test('workflow sans paramètre d’écriture ni mutation',()=>{
  const workflow=readFileSync('.github/workflows/rec-diagnose-pending-one-run.yml','utf8');
  assert.match(workflow,/workflow_dispatch:/);
  assert.match(workflow,/diagnose-pending-one-run\.mjs/);
  assert.doesNotMatch(workflow,/REC_MUTATIONS_ENABLED|REC_RECONCILE_CONFIRMED|REC_OPERATION:|install|deploy\.mjs/);
});


test('profil v6 épinglé à l’incident et à la sauvegarde attestée',()=>{
  assert.deepEqual(RECOVERY_V6,{
    tag:'gha-47351903544-deploy',sourceSha:'5c9ed7409102ac1af8237317d7b65f3a6ef2a27d',version:6,
    hash:'f079bfbd3e930388fccbfeead31c55fff9a1f7d31060c8cab4fde7f4b9656d37',
    backupTag:'07d26183-6e43-4868-9184-6b614f525ba2',
    backupHash:'9508d600c87d80686bc04785713059bc1e1289c1efec152e3e71ff6d2e67d87a'
  });
});

test('version 6 conforme : preuves expurgées et diagnostic sans écriture',async()=>{
  const f=fixture(),proof=await inspectLegacy(f);
  assert.equal(proof.classification,'new_version_published');
  assert.equal(proof.publishedVersion,6);
  assert.equal(proof.createdVersion,6);
  assert.equal(proof.publishedHash,f.expected.hash);
  assert.equal(proof.existingUrlUnchanged,true);
  assert.equal(proof.backupVerified,true);
  assert.equal(proof.readOnly,true);
  assert.match(proof.operationHash,/^[a-f0-9]{64}$/);
  assert.equal(proof.deploymentHash,digest(f.policy.deploymentId));
  const output=JSON.stringify(proof);
  for(const privateValue of [f.policy.deploymentId,f.policy.email,f.policy.sheetId,f.policy.scriptId,f.expected.backupTag,'https://']){
    assert.equal(output.includes(privateValue),false);
  }
  assert.deepEqual(f.t.writes,[]);
  assert.equal(f.t.calls.some(c=>['createRecord','updateRecord'].includes(c.name)),false);
});

const v6Refusals=[
  ['version active antérieure',()=>fixture({published:5}),/PUBLISHED_VERSION_NOT_VERIFIED/],
  ['version créée différente',()=>fixture({created:7}),/PUBLISHED_VERSION_NOT_VERIFIED/],
  ['empreinte immuable divergente',()=>{const f=fixture();f.t.versions.set(6,candidate());return f;},/CREATED_VERSION_CONTENT_CHANGED/],
  ['HEAD divergent',()=>{const f=fixture();f.t.setContent(candidate());return f;},/HEAD_CHANGED/],
  ['description du déploiement divergente',()=>{const f=fixture();const ds=f.t.getDeployments();ds[0].deploymentConfig.description='REC autre';f.t.setDeployments(ds);return f;},/PUBLISHED_VERSION_NOT_VERIFIED/],
  ['description de la version divergente',()=>{const f=fixture();f.api.versions=async()=>[{scriptId:policy.scriptId,versionNumber:6,description:'REC autre'}];return f;},/AMBIGUOUS_CREATED_VERSION/],
  ['identifiant de déploiement divergent',()=>{const f=fixture();f.t.setDeployments([deployment(6,'AUTRE_DEPLOIEMENT_FICTIF')]);return f;},/UNEXPECTED_EXISTING_DEPLOYMENT/],
  ['URL divergente',()=>{const f=fixture();const ds=f.t.getDeployments();ds[0].entryPoints[0].webApp.url='https://script.google.com/macros/s/AUTRE/exec';f.t.setDeployments(ds);return f;},/BASELINE_DEPLOYMENT_MISMATCH/],
  ['reçu inconnu',()=>{const f=fixture();f.t.records.get('operation:'+RECOVERY_V6.tag).tag='autre-recu';return f;},/PENDING_PROOF_MISMATCH/],
  ['SHA du reçu divergent',()=>{const f=fixture();f.t.records.get('operation:'+RECOVERY_V6.tag).sourceSha='b'.repeat(40);return f;},/PENDING_PROOF_MISMATCH/],
  ['sauvegarde absente',()=>{const f=fixture();f.t.records.delete('backup:'+RECOVERY_V6.backupTag);return f;},/BACKUP_HASH_MISMATCH/],
  ['sauvegarde divergente',()=>{const f=fixture();f.t.records.get('backup:'+RECOVERY_V6.backupTag).sheetHash='0'.repeat(64);return f;},/BACKUP_HASH_MISMATCH/],
  ['identité Google étrangère',()=>{const f=fixture();f.api.identity=async()=>({email:'autre@example.invalid',email_verified:true,sub:'fictif'});return f;},/WRONG_GOOGLE_ACCOUNT/],
  ['projet Apps Script étranger',()=>{const f=fixture();f.api.project=async()=>({scriptId:'AUTRE_PROJET',title:policy.pins.title});return f;},/WRONG_PROJECT/]
];
for(const [label,build,error] of v6Refusals)test('v6 refuse '+label,async()=>{
  const f=build();
  await assert.rejects(()=>inspectLegacy(f),error);
  assert.deepEqual(f.t.writes,[]);
  assert.equal(f.t.calls.some(c=>['createRecord','updateRecord'].includes(c.name)),false);
});
