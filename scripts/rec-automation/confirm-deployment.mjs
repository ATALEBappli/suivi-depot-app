import {setTimeout as delay} from 'node:timers/promises';
import {Refusal,requireThat,checkDeployment,canonical,contentHash,contentOf,privateManifest} from './validation.mjs';

export const CONFIRMATION_MS=30_000;
const READ_MS=5_000;
const pauses=[0,1_000,2_000,4_000,8_000];
const transientReads=new Set(['GOOGLE_READ_INTERRUPTED','GOOGLE_READ_TRANSIENT']);

export function checkPinnedDeployment(deployment,policy) {
  checkDeployment(deployment,policy);
  requireThat(deployment.deploymentId===policy.deploymentId,'UNEXPECTED_DEPLOYMENT_ID');
  requireThat(deployment.deploymentConfig.manifestFileName==='appsscript','WRONG_DEPLOYMENT_MANIFEST');
  return deployment.deploymentConfig.versionNumber;
}

export function checkSameDeployment(deployment,baseline,policy) {
  const version=checkPinnedDeployment(deployment,policy);
  requireThat(canonical(deployment.entryPoints)===canonical(baseline.entryPoints),'DEPLOYMENT_CONFIGURATION_CHANGED');
  return version;
}

// Le projet est validé séparément, y compris si le chemin HTTP fournit la preuve.
export function pinnedDeploymentProof(deployment) {
  const {versionNumber,manifestFileName,description}=deployment.deploymentConfig;
  return {id:deployment.deploymentId,versionNumber,manifestFileName,description:description ?? null,
    entryPoints:deployment.entryPoints,updateTime:deployment.updateTime ?? null};
}

export function checkManifestDeployment(manifest,deployment) {
  const {access,executeAs}=deployment.entryPoints[0].webApp.entryPointConfig;
  requireThat(manifest.webapp?.access===access && manifest.webapp?.executeAs===executeAs,
    'MANIFEST_DEPLOYMENT_CONFIGURATION_MISMATCH');
}

export async function verifyVersionContent(api,policy,version,expectedHash,signal) {
  const snapshot=await api.getContent(version,signal);
  requireThat(snapshot?.scriptId===policy.scriptId,'WRONG_CONTENT_TARGET');
  requireThat(contentHash(snapshot)===expectedHash,'VERSION_CONTENT_CHANGED');
  const {manifest}=contentOf(snapshot);
  privateManifest(manifest,{gatewayTransport:policy.gatewayTransport});
  return manifest;
}

export async function updateAndConfirm({api,policy,baseline,version,description,hash,report,
  wait=(ms,signal)=>delay(ms,undefined,{signal}),timeout=()=>AbortSignal.timeout(CONFIRMATION_MS)}) {
  const previous=baseline.deploymentConfig.versionNumber;
  const evidence={phase:'put',previousVersion:previous,expectedVersion:version,putVersion:null,putCode:null,reads:[]};
  let started,seenCandidate=false;
  function observe(deployment,stage) {
    const observed=deployment?.deploymentConfig?.versionNumber;
    if(Number.isSafeInteger(observed))stage.observedVersion=observed;
    const number=checkSameDeployment(deployment,baseline,policy);
    requireThat(number===previous || number===version,'CONCURRENT_DEPLOYMENT_VERSION');
    // La description ne peut changer que pour la version candidate.
    requireThat(deployment.deploymentConfig.description===(number===version?description:baseline.deploymentConfig.description),
      'DEPLOYMENT_DESCRIPTION_CHANGED');
    return number;
  }
  try {
    let response,putReceived=false;
    try {
      response=await api.updateDeployment(policy.deploymentId,version,description);
      putReceived=true;
    } catch(error) {
      evidence.putCode=error instanceof Refusal?error.code:'PUT_FAILED';
      if(error.code!=='GOOGLE_WRITE_UNCERTAIN')throw error;
    }
    if(putReceived) {
      const put={};
      try {observe(response,put);}
      finally {evidence.putVersion=put.observedVersion ?? null;}
    }
    evidence.phase='confirmation';
    started=performance.now();
    const signal=timeout();
    // Une échéance commune couvre l'attente, le GET et la lecture du contenu.
    for(const pause of pauses) {
      if(pause) {
        try {await wait(pause,signal);}
        catch(error) {if(!signal.aborted)throw error;}
      }
      if(signal.aborted)break;
      const read={};
      evidence.reads.push(read);
      try {
        const readSignal=AbortSignal.any([signal,AbortSignal.timeout(READ_MS)]);
        const deployment=await api.getDeployment(readSignal);
        const observed=observe(deployment,read);
        requireThat(!seenCandidate || observed===version,'CONCURRENT_DEPLOYMENT_VERSION');
        if(observed===version) {
          seenCandidate=true;
          const manifest=await verifyVersionContent(api,policy,version,hash,readSignal);
          checkManifestDeployment(manifest,deployment);
          const head=await api.getContent(undefined,readSignal);
          requireThat(head?.scriptId===policy.scriptId,'WRONG_CONTENT_TARGET');
          requireThat(contentHash(head)===hash,'HEAD_CHANGED');
          if(signal.aborted)break;
          evidence.state='confirmed';
          return deployment;
        }
      } catch(error) {
        read.code=error instanceof Refusal?error.code:'CONFIRMATION_FAILED';
        if(!transientReads.has(error.code))throw error;
      }
    }
    throw new Refusal('PUBLICATION_INDETERMINATE',true);
  } catch(error) {
    evidence.code=error instanceof Refusal?error.code:'CONFIRMATION_FAILED';
    evidence.state=error.code==='PUBLICATION_INDETERMINATE' || error.code==='GOOGLE_READ_FAILED' ||
      error.code==='INVALID_GOOGLE_RESPONSE' || error.code==='GOOGLE_WRITE_FAILED'?'indeterminate':'blocked';
    if(error instanceof Refusal)throw new Refusal(error.code,true);
    throw error;
  } finally {
    evidence.elapsedMs=started===undefined?0:Math.round(performance.now()-started);
    report(evidence);
  }
}
