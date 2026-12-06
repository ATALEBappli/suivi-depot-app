import {pathToFileURL} from 'node:url';
import {Google,PrivateDrive} from './google.mjs';
import {mask,recoveryInputs} from './diagnose-pending-one-run.mjs';
import {checkedReference,originalReceipt,verifyPublication,sameRecord} from './publication-proof.mjs';
import {Refusal,requireThat,isHash,digest,policyFromEnv} from './validation.mjs';

function checkApproval({operationHash,deploymentHash,proofHash}) {
  requireThat([operationHash,deploymentHash,proofHash].every(isHash),'MISSING_PROOF_HASHES');
}

export async function reconcilePendingOneRun({api,store,policy,expected,approval,now=()=>new Date().toISOString()}) {
  checkApproval(approval);
  checkedReference(expected);
  let current=await store.read('operation',expected.tag);
  requireThat(current,'MISSING_OPERATION');
  const original=await originalReceipt(store,policy,current);
  requireThat(original.status==='pending','ALREADY_COMPLETED_WITHOUT_RECONCILIATION');
  async function verify() {
    const checked=await verifyPublication({api,store,policy,expected,current,original});
    requireThat(checked.proof.classification==='confirmed','PUBLISHED_VERSION_NOT_VERIFIED');
    requireThat(['operationHash','deploymentHash','proofHash'].every(key=>checked.proof[key]===approval[key]),
      'APPROVED_PROOF_MISMATCH');
    return checked;
  }
  let {proof,deployment}=await verify();
  const version=proof.createdVersion;
  const replayed=current.value.status==='done';
  // Les anciennes réconciliations ont déjà conservé une archive privée distincte.
  if(replayed && current.value.reconciliation?.schema===1)
    return {status:'reconciled',replayed,version,appsScriptWrites:0,archiveHash:current.value.reconciliation.archiveHash};
  const archive=current.value.reconciliationArchive || {schema:2,originalRecordId:current.id,
    originalOperation:original,operationHash:approval.operationHash,deploymentHash:approval.deploymentHash,
    proofHash:approval.proofHash,createdAt:now()};
  requireThat(['operationHash','deploymentHash','proofHash'].every(key=>archive[key]===approval[key]),'RECONCILIATION_ARCHIVE_MISMATCH');
  const archiveHash=digest(archive);
  if(!current.value.reconciliationArchive) {
    // Une seule archive intégrée au reçu. Un PATCH ambigu laisse un reçu qui
    // indique lui-même si l'archive existe, sans recherche Drive d'un nouveau fichier.
    const preserved={...original,reconciliationArchive:archive};
    await store.update(current,preserved);
    const fresh=await store.read('operation',expected.tag);
    requireThat(sameRecord(fresh,{id:current.id,value:preserved}),'ARCHIVE_VERIFICATION_FAILED');
    current=fresh;
  }
  ({proof,deployment}=await verify());
  const done={...original,reconciliationArchive:archive,status:'done',completedAt:archive.createdAt,
    result:{operation:'deploy',status:'done',requestTag:expected.tag,backupTag:original.checkpoint.tag,
      backupHash:original.checkpoint.hash,headHash:expected.hash,versionNumber:proof.createdVersion},
    deployment,reconciliation:{schema:2,archiveHash,...approval}};
  const before=await store.read('operation',expected.tag);
  requireThat(sameRecord(before,current),'OPERATION_CHANGED');
  if(replayed)requireThat(sameRecord(before,{id:current.id,value:done}),'COMPLETED_RECEIPT_MISMATCH');
  else await store.update(before,done);
  requireThat(sameRecord(await store.read('operation',expected.tag),{id:current.id,value:done}),'RECEIPT_VERIFICATION_FAILED');
  return {status:'reconciled',replayed,version,appsScriptWrites:0,archiveHash};
}

export function receiptOnlyFetcher({fetcher=fetch,operationId}) {
  return (url,options={})=>{
    const method=options.method || 'GET';
    const u=new URL(url);
    const id=operationId();
    requireThat(method==='GET' || (method==='POST' && url==='https://oauth2.googleapis.com/token') ||
      (method==='PATCH' && id && u.origin==='https://www.googleapis.com' && !u.username && !u.password &&
        u.pathname==='/upload/drive/v3/files/'+encodeURIComponent(id) && u.searchParams.get('uploadType')==='multipart'),
    'RECONCILIATION_WRITE_REFUSED');
    return fetcher(url,options);
  };
}

async function main(env) {
  requireThat(env.REC_AUTOMATION_ENABLED==='true' && env.REC_MUTATIONS_ENABLED==='true','RECONCILIATION_DISABLED');
  requireThat(env.REC_RECONCILE_CONFIRMED==='true','MANUAL_AUDIT_REQUIRED');
  const expected=recoveryInputs(env);
  const approval={operationHash:env.REC_EXPECTED_OPERATION_HASH,deploymentHash:env.REC_EXPECTED_DEPLOYMENT_HASH,
    proofHash:env.REC_EXPECTED_PROOF_HASH};
  checkApproval(approval);
  if(process.argv[2]==='validate')return;
  const policy=policyFromEnv(env);
  let operationId='';
  const api=new Google({policy,fetcher:receiptOnlyFetcher({operationId:()=>operationId}),mask});
  await api.authenticate(JSON.parse(env.REC_GOOGLE_OAUTH || '{}'));
  const store=new PrivateDrive(api),record=await store.read('operation',expected.tag);
  requireThat(record,'MISSING_OPERATION');
  operationId=record.id;
  console.log(JSON.stringify(await reconcilePendingOneRun({api,store,policy,expected,approval}),null,2));
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
  main(process.env).catch(error=>{
    console.error('REC_RECONCILE_STOP '+(error instanceof Refusal?error.code:'RECONCILIATION_FAILED'));
    process.exitCode=1;
  });
