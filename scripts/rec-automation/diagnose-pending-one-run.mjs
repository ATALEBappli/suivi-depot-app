import {pathToFileURL} from 'node:url';
import {Google,PrivateDrive} from './google.mjs';
import {readOnlyFetcher} from './diagnose-version.mjs';
import {checkedReference,originalReceipt,publicationReference,verifyPublication} from './publication-proof.mjs';
import {Refusal,isSha,policyFromEnv,requireThat} from './validation.mjs';

export async function diagnosePendingOneRun({api,store,policy,expected}) {
  checkedReference(expected);
  const current=await store.read('operation',expected.tag);
  requireThat(current,'MISSING_OPERATION');
  const original=await originalReceipt(store,policy,current);
  const {proof}=await verifyPublication({api,store,policy,expected,current,original});
  return {...proof,readOnly:true};
}

export function recoveryInputs(env) {
  requireThat(isSha(env.REC_APPROVED_AUTOMATION_SHA) && env.REC_APPROVED_AUTOMATION_SHA===env.REC_WORKFLOW_SHA,
    'WORKFLOW_SHA_MISMATCH');
  return publicationReference(env);
}

export const mask=value=>process.stdout.write('::add-mask::'+String(value).replaceAll('%','%25').replaceAll('\r','%0D').replaceAll('\n','%0A')+'\n');

async function main(env) {
  requireThat(env.REC_AUTOMATION_ENABLED==='true','AUTOMATION_DISABLED');
  const expected=recoveryInputs(env);
  if(process.argv[2]==='validate')return;
  const policy=policyFromEnv(env);
  const api=new Google({policy,fetcher:readOnlyFetcher(),mask});
  await api.authenticate(JSON.parse(env.REC_GOOGLE_OAUTH || '{}'));
  const result=await diagnosePendingOneRun({api,store:new PrivateDrive(api),policy,expected});
  console.log(JSON.stringify(result,null,2));
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
  main(process.env).catch(error=>{
    console.error('REC_DIAGNOSTIC_STOP '+(error instanceof Refusal?error.code:'DIAGNOSTIC_FAILED'));
    process.exitCode=1;
  });
