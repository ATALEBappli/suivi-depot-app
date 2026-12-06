import {backupValue,inspect} from './core.mjs';
import {checkManifestDeployment,checkPinnedDeployment,checkSameDeployment,pinnedDeploymentProof,verifyVersionContent} from './confirm-deployment.mjs';
import {canonical,contentHash,digest,isHash,isSha,isTag,requireThat,deploymentState,rememberDeploymentProject} from './validation.mjs';

export function publicationReference(env) {
  return checkedReference({tag:env.REC_OPERATION_REFERENCE,sourceSha:env.REC_APPROVED_SOURCE_SHA,
    hash:env.REC_APPROVED_CANDIDATE_HASH,previousHash:env.REC_APPROVED_PREVIOUS_HASH,
    installationExpected:env.REC_EXPECT_INSTALLATION});
}

export function checkedReference(expected) {
  requireThat(isTag(expected?.tag) && isSha(expected.sourceSha) && isHash(expected.hash) &&
    isHash(expected.previousHash) && ['true','false'].includes(expected.installationExpected),'INVALID_PUBLICATION_REFERENCE');
  if(expected.installationExpected==='true')
    requireThat(/^gha-[0-9]+-deploy$/.test(expected.tag),'INVALID_INSTALLATION_REFERENCE');
  return expected;
}

function checkReceipt(record,policy,expected,operation,statuses) {
  const p=record?.value;
  requireThat(p?.schema===1 && p.kind==='operation' && p.tag===expected.tag && p.operation===operation &&
    p.targetHash===policy.pins.scriptHash && p.account===policy.email && p.sourceSha===expected.sourceSha &&
    p.desiredHash===expected.hash && statuses.includes(p.status) && isHash(p.intentHash) &&
    isTag(p.checkpoint?.tag) && isHash(p.checkpoint.hash),'PUBLICATION_RECEIPT_MISMATCH');
  return p;
}

export function sameRecord(a,b) {
  return Boolean(a && b && a.id===b.id && digest(a.value)===digest(b.value));
}

export async function assertCurrentReceipt(store,current) {
  requireThat(sameRecord(await store.read('operation',current.value.tag),current),'OPERATION_CHANGED');
  const pending=await store.pending();
  requireThat(current.value.status==='pending'?
    pending.length===1 && sameRecord(pending[0],current):pending.length===0,'PENDING_SET_MISMATCH');
}

export async function originalReceipt(store,policy,current) {
  const p=current.value;
  if(Object.hasOwn(p,'reconciliationArchive')) {
    const a=p.reconciliationArchive;
    requireThat(a?.schema===2 && a.originalRecordId===current.id && a.originalOperation?.status==='pending' &&
      a.operationHash===digest(a.originalOperation) && isHash(a.deploymentHash) && isHash(a.proofHash),'RECONCILIATION_ARCHIVE_MISMATCH');
    if(p.status==='pending') {
      const {reconciliationArchive,...unarchived}=p;
      requireThat(digest(unarchived)===a.operationHash,'ORIGINAL_OPERATION_MISMATCH');
    } else requireThat(p.reconciliation?.schema===2 && p.reconciliation.archiveHash===digest(a),'RECONCILIATION_ARCHIVE_MISMATCH');
    return a.originalOperation;
  }
  if(p.reconciliation) {
    const r=p.reconciliation;
    requireThat(p.status==='done' && r.schema===1 && r.archiveTag==='reconcile-'+p.tag,'RECONCILIATION_ARCHIVE_MISMATCH');
    const saved=await store.read('backup',r.archiveTag);
    const a=backupValue(saved,policy,r.archiveHash,{serialized:true});
    requireThat(a.tag===r.archiveTag && a.originalRecordId===current.id && a.originalOperation?.status==='pending' &&
      digest(a.originalOperation)===r.operationHash && a.operationHash===r.operationHash &&
      a.deploymentHash===r.deploymentHash && r.deploymentHash===digest(policy.deploymentId),'RECONCILIATION_ARCHIVE_MISMATCH');
    return a.originalOperation;
  }
  return p;
}

async function verifyBackup(store,policy,receipt) {
  const saved=await store.read('backup',receipt.checkpoint.tag);
  const b=backupValue(saved,policy,receipt.checkpoint.hash,{serialized:true});
  requireThat(b.tag===receipt.checkpoint.tag && b.headHash===receipt.headBeforeHash,'BACKUP_BASELINE_MISMATCH');
  const versioned=b.deployments.filter(d=>d?.deploymentConfig?.versionNumber!==undefined);
  requireThat(versioned.length===1,'BACKUP_BASELINE_COUNT_MISMATCH');
  const [baseline]=versioned;
  // La sauvegarde privée a été authentifiée et son hash contrôlé. Les anciens
  // JSON peuvent omettre scriptId, mais jamais contredire le projet épinglé.
  rememberDeploymentProject(baseline,policy.scriptId);
  checkPinnedDeployment(baseline,policy);
  requireThat(canonical(deploymentState(b.deployments,policy))===canonical(receipt.deploymentsBefore),'BACKUP_BASELINE_MISMATCH');
  return baseline;
}

async function checkInstallation(store,policy,expected,p,baseline) {
  const tag=expected.installationExpected==='true'?expected.tag.replace(/-deploy$/,'-install'):null;
  if(p.publication)requireThat(p.publication.installationTag===tag,'INSTALLATION_REFERENCE_MISMATCH');
  if(!tag) {
    if(/^gha-[0-9]+-deploy$/.test(expected.tag))
      requireThat(!await store.read('operation',expected.tag.replace(/-deploy$/,'-install')),'INSTALLATION_REFERENCE_MISMATCH');
    return null;
  }
  const install=await store.read('operation',tag);
  const receipt=checkReceipt(install,policy,{...expected,tag},'install',['done']);
  requireThat(receipt.checkpoint.tag!==p.checkpoint.tag && receipt.result?.status==='done' &&
    receipt.result.operation==='install' && receipt.result.requestTag===tag &&
    receipt.result.headHash===p.headBeforeHash && receipt.result.backupTag===receipt.checkpoint.tag &&
    receipt.result.backupHash===receipt.checkpoint.hash,'INSTALLATION_RECEIPT_MISMATCH');
  const before=await verifyBackup(store,policy,receipt);
  requireThat(canonical(pinnedDeploymentProof(before))===canonical(pinnedDeploymentProof(baseline)),'INSTALLATION_BASELINE_MISMATCH');
  return install;
}

async function createdVersion(api,policy,p,expected,baseline) {
  const description='REC '+expected.sourceSha+' '+expected.tag;
  const checkpoint=p.publication;
  const number=checkpoint?.versionNumber;
  if(Object.hasOwn(p,'publication')) {
    requireThat(checkpoint?.schema===1 && ['before_version','version_requested','version_verified','put_armed'].includes(checkpoint.stage),
      'INVALID_PUBLICATION_CHECKPOINT');
    if(['version_verified','put_armed'].includes(checkpoint.stage))
      requireThat(Number.isSafeInteger(number) && number>0 && checkpoint.description===description &&
        checkpoint.contentHash===expected.hash && checkpoint.baselineHash===digest(pinnedDeploymentProof(baseline)),
      'INVALID_PUBLICATION_CHECKPOINT');
    else {
      requireThat(number===undefined && p.status==='pending','INVALID_PUBLICATION_CHECKPOINT');
      if(checkpoint.stage==='before_version')return null;
    }
  }
  const matches=number===undefined?(await api.versions()).filter(v=>v?.description===description):[await api.getVersion(number)];
  if(matches.length===0 && checkpoint?.stage==='version_requested')return null;
  requireThat(matches.length===1 && matches[0]?.description===description && matches[0].scriptId===policy.scriptId &&
    Number.isSafeInteger(matches[0].versionNumber) && matches[0].versionNumber>baseline.deploymentConfig.versionNumber &&
    (number===undefined || matches[0].versionNumber===number),'AMBIGUOUS_CREATED_VERSION');
  const created=matches[0].versionNumber;
  await verifyVersionContent(api,policy,created,expected.hash);
  return created;
}

export async function verifyPublication({api,store,policy,expected,current,original}) {
  checkedReference(expected);
  requireThat(policy.deploymentId,'UNEXPECTED_DEPLOYMENT_ID');
  const receipt=checkReceipt(current,policy,expected,'deploy',['pending','done']);
  const p=checkReceipt({...current,value:original},policy,expected,'deploy',['pending','done']);
  await assertCurrentReceipt(store,current);
  const state=await inspect({api,policy});
  requireThat(state.headHash===expected.hash && p.headBeforeHash===expected.hash,'HEAD_CHANGED');
  const baseline=await verifyBackup(store,policy,p);
  const install=await checkInstallation(store,policy,expected,p,baseline);
  const previous=baseline.deploymentConfig.versionNumber;
  const previousManifest=await verifyVersionContent(api,policy,previous,expected.previousHash);
  checkManifestDeployment(previousManifest,baseline);
  const created=await createdVersion(api,policy,p,expected,baseline);
  const listed=state.deployments.filter(d=>d.deploymentConfig?.versionNumber!==undefined);
  requireThat(listed.length===1 && listed[0].deploymentId===policy.deploymentId,'UNEXPECTED_EXISTING_DEPLOYMENT');
  checkPinnedDeployment(listed[0],policy);
  const deployment=await api.getDeployment();
  const active=checkSameDeployment(deployment,baseline,policy);
  checkManifestDeployment(state.content.manifest,deployment);
  requireThat(canonical(pinnedDeploymentProof(deployment))===canonical(pinnedDeploymentProof(listed[0])),'REMOTE_STATE_CHANGED');
  requireThat(active===previous || active===created,'CONCURRENT_DEPLOYMENT_VERSION');
  const putPossible=!p.publication || p.publication.stage==='put_armed';
  requireThat(active!==created || putPossible,'DEPLOYMENT_BEFORE_PUT');
  requireThat(deployment.deploymentConfig.description===(active===previous?baseline.deploymentConfig.description:
    'REC '+expected.sourceSha+' '+expected.tag),'DEPLOYMENT_DESCRIPTION_CHANGED');
  const classification=active===created?'confirmed':putPossible?'indeterminate':'not_attempted';
  if(receipt.status==='done')requireThat(classification==='confirmed' && receipt.result?.versionNumber===created &&
    digest(receipt.checkpoint)===digest(p.checkpoint) && receipt.headBeforeHash===p.headBeforeHash &&
    receipt.result.requestTag===p.tag && receipt.result.headHash===expected.hash && receipt.result.status==='done' &&
    receipt.result.operation==='deploy' && receipt.result.backupTag===p.checkpoint.tag &&
    receipt.result.backupHash===p.checkpoint.hash,'COMPLETED_RECEIPT_MISMATCH');
  if(install)requireThat(sameRecord(await store.read('operation',install.value.tag),install),'INSTALLATION_CHANGED');
  await assertCurrentReceipt(store,current);
  const head=await api.getContent();
  requireThat(head?.scriptId===policy.scriptId,'WRONG_CONTENT_TARGET');
  // Le contenu a déjà été validé par inspect, puis est relu après les sauvegardes.
  const finalDeployment=await api.getDeployment();
  checkPinnedDeployment(finalDeployment,policy);
  const deploymentHash=digest(pinnedDeploymentProof(deployment));
  requireThat(digest(pinnedDeploymentProof(finalDeployment))===deploymentHash,'REMOTE_STATE_CHANGED');
  requireThat(contentHash(head)===expected.hash,'HEAD_CHANGED');
  const operationHash=digest(p);
  const proof={requestTag:expected.tag,sourceSha:expected.sourceSha,candidateHash:expected.hash,
    headHash:state.headHash,classification,previousVersion:previous,previousHash:expected.previousHash,
    createdVersion:created,activeVersion:active,immutableHash:created===null?null:expected.hash,
    activeHash:active===previous?expected.previousHash:expected.hash,operationHash,deploymentHash,
    targetVerified:true,deploymentIdVerified:true,urlUnchanged:true,configurationUnchanged:true,
    backupIntegrity:{deployment:true,installation:install?true:null}};
  const proofHash=digest({proof,recordId:current.id,installation:install,
    target:{scriptId:policy.scriptId,sheetId:policy.sheetId,identity:state.identity.sub,
      scriptPermissions:state.scriptFile.permissions.map(digest).sort(),sheetPermissions:state.sheetFile.permissions.map(digest).sort()}});
  return {deployment:finalDeployment,proof:{...proof,proofHash,receiptStatus:receipt.status,
    reconciled:receipt.status==='done' && Boolean(receipt.reconciliation),appsScriptWrites:0}};
}
