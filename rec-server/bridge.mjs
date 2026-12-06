import {mac,equal,requireThat,random,pins} from './security.mjs';
const actions=new Set(['rec.status','v2.read','v2.simulate','v2.write','v2.import','rec.testTransaction.create','rec.testTransaction.list','rec.reference','finance.read','finance.preview','finance.write','finance.configure']);
export function authorized(body,user){
 requireThat(body && actions.has(body.action),'ACTION_NOT_ALLOWED');
 requireThat(['admin','manager','reader'].includes(user.role),'FORBIDDEN');
 if(['v2.simulate','v2.write','v2.import','finance.configure','rec.testTransaction.create'].includes(body.action))requireThat(user.role==='admin','FORBIDDEN');
 if(['finance.preview','finance.write'].includes(body.action))requireThat(['admin','manager'].includes(user.role),'FORBIDDEN');
}
const localSingleVersion=3;
const responseLimit=3_000_000;
const targetEnvelopeAllowance=256;
const expectedTarget=Object.freeze({environment:'REC',scriptHash:pins.script,sheetHash:pins.sheet});
const targetMatches=target=>target?.environment===expectedTarget.environment &&
 target.scriptHash===expectedTarget.scriptHash && target.sheetHash===expectedTarget.sheetHash;

export function bridge(config,{fetcher=fetch,now=Date.now,nonce=random,singleExecution=false}={}) {
 function googleResponseUrl(value){
  let url;try{url=new URL(value);}catch{throw Error('REC_GATEWAY_REDIRECT_INVALID');}
  requireThat(url.protocol==='https:' && url.hostname==='script.googleusercontent.com' && !url.username && !url.password && !url.port,'GOOGLE_REDIRECT_REFUSED');
  return url;
 }
 async function signed(body,user,{single=false}={}) {
  const local=user.authMode==='local',id=nonce();
  const version=single?localSingleVersion:local?2:1;
  const actor=local?{id:user.id,role:user.role,authVersion:user.version}:{email:user.email,sub:user.sub};
  const payload=JSON.stringify({version,timestamp:now(),nonce:id,actor,request:body,
   ...(single?{target:expectedTarget}:{})});
  let signedPayload;try{signedPayload=mac(payload,config.key);}catch{throw Error('REC_GATEWAY_SIGNING_FAILED');}
  // Un POST a peut-être été exécuté avant un échec réseau : aucun nouvel essai automatique.
  let r;try{r=await fetcher(config.endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'rec.gateway',payload,mac:signedPayload}),redirect:'manual',signal:AbortSignal.timeout(45000)});}catch{throw Error('REC_GATEWAY_POST_FAILED');}
  if([302,303].includes(r.status)){
   const location=googleResponseUrl(r.headers.get('location'));
   // Seul le GET de restitution est réessayé : jamais le POST susceptible d'écrire.
   let received=false;
   for(let attempt=0;attempt<2 && !received;attempt++){
    if(attempt)await new Promise(resolve=>setTimeout(resolve,350));
    try{
     let answer=await fetcher(location.href,{method:'GET',redirect:'manual',signal:AbortSignal.timeout(20000)});
     // Certaines réponses ContentService effectuent une deuxième redirection.
     // Ne suivre qu'un GET HTTPS sur le domaine Google prévu, sans transmettre
     // le POST signé, cookies ou en-têtes d'authentification.
     if([301,302,303,307,308].includes(answer.status)){
      const next=googleResponseUrl(answer.headers.get('location'));
      answer=await fetcher(next.href,{method:'GET',redirect:'manual',signal:AbortSignal.timeout(20000)});
      requireThat(![301,302,303,307,308].includes(answer.status),'REC_GATEWAY_REDIRECT_CHAIN_REFUSED');
     }
     // Le service Google a déjà exécuté doPost ; certaines réponses ContentService
     // échouent momentanément en 404/502/503/504 à la première lecture.
     if([404,502,503,504].includes(answer.status) && attempt===0)continue;
     r=answer;received=true;
    }catch(error){
     if(['GOOGLE_REDIRECT_REFUSED','REC_GATEWAY_REDIRECT_INVALID','REC_GATEWAY_REDIRECT_CHAIN_REFUSED'].includes(error?.message))throw error;
     if(attempt===1)throw Error('REC_GATEWAY_REDIRECT_FETCH_FAILED');
    }
   }
   requireThat(received,'REC_GATEWAY_REDIRECT_FETCH_FAILED');
  }
  requireThat(r.ok,'REC_CONNECTION_FAILED');let envelope;
  try{envelope=await r.json();}catch{throw Error('REC_GATEWAY_INVALID_JSON');}
  requireThat(envelope && typeof envelope==='object','REC_GATEWAY_INVALID_ENVELOPE');
  const envelopeLimit=responseLimit+(single?targetEnvelopeAllowance:0);
  requireThat(typeof envelope.payload==='string' && envelope.payload.length<envelopeLimit && equal(envelope.mac,mac(envelope.payload,config.key)),'REC_RESPONSE_NOT_AUTHENTICATED');
  let result;try{result=JSON.parse(envelope.payload);}catch{throw Error('REC_GATEWAY_INVALID_ENVELOPE');}
  requireThat(result && result.nonce===id,'REC_RESPONSE_REPLAY');
  if(single){
   requireThat(result.version===localSingleVersion && targetMatches(result.target),'REC_TARGET_NOT_CONFIRMED');
   requireThat(result.response && !Array.isArray(result.response) && typeof result.response.ok==='boolean' &&
    (envelope.payload.length<responseLimit || JSON.stringify({nonce:result.nonce,response:result.response}).length<responseLimit),'REC_GATEWAY_INVALID_ENVELOPE');
  }
  return result.response;
 }
 return async(body,user)=>{
  authorized(body,user);
  // Le choix est local et définitif avant le POST. Une réponse ambiguë ou
  // incompatible ne peut jamais provoquer une nouvelle soumission métier.
  if(singleExecution && user.authMode==='local' && body.action!=='rec.status')return signed(body,user,{single:true});
  const status=await signed({action:'rec.status'},user);
  requireThat(status.ok && targetMatches(status),'REC_TARGET_NOT_CONFIRMED');
  if(body.action==='rec.status')return status;
  return signed(body,user);
 };
}
