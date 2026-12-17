import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const app=readFileSync(new URL('../../rec-local/app.mjs',import.meta.url),'utf8');
const source=app.slice(app.indexOf('const freshness='),app.indexOf('function formSubmit('));
const identity={user:{id:'fictif',role:'admin'},csrf:'fictif',backendEnabled:true};
const v2={action:'finance.read',multisite:true},v1={...v2,source:'v1'};
function fixture({restored=false}={}){
 let time=0, timer;
 const calls=[];
 const context={location:{origin:'https://rec.invalid'},Date:{now:()=>time},messages:{},render:()=>{},notice:()=>{},
  setTimeout:fn=>{timer=fn;},clearTimeout:()=>{timer=null;},
  fetch:(path,opts)=>new Promise(resolve=>calls.push({
   path,body:opts.body && JSON.parse(opts.body),
   reply:(data={ok:true},status=200)=>resolve({ok:status<400,status,json:async()=>data})
  }))};
 const helpers=runInNewContext('let user=null,csrf=null,enabled=false;'+source+
  ';({read,api,setSession,requireCurrent,reads})',context);
 helpers.setSession({...identity,expiresAt:restored?0:900000});
 return {...helpers,calls,tick:ms=>{time+=ms;},expire:()=>timer(),reply:(i,data)=>calls[i].reply(data)};
}

test('cache V2 partagé, source V1 isolée, TTL financier de 15 s et actualisation explicite',async()=>{
 const f=fixture();
 const a=f.read(v2), b=f.read({multisite:true,action:'finance.read'});
 assert.equal(f.calls.length,1);
 f.reply(0,{ok:true,revision:1});
 assert.strictEqual(await a,await b);
 const cached=f.read(v2);
 assert.equal(f.calls[1].path,'/local/session');
 f.reply(1,{ok:true,...identity});
 assert.equal((await cached).revision,1);
 const historical=f.read(v1);
 f.reply(2,{ok:true,revision:2});
 assert.equal((await historical).revision,2);
 f.tick(15000);
 const expired=f.read(v2);f.reply(3,{ok:true,revision:3});
 assert.equal((await expired).revision,3);
 const forced=f.read(v2,{force:true});f.reply(4,{ok:true,revision:4});
 assert.equal((await forced).revision,4);
});

test('échecs non mémorisés et réponse antérieure à une mutation écartée',async()=>{
 const f=fixture();
 const bad=f.read(v2);
 f.reply(0,{ok:false,error:'REC_REQUEST_FAILED'});
 await assert.rejects(bad,{code:'REC_REQUEST_FAILED'});
 const old=f.read(v2);
 const write=f.api({action:'finance.write',requestId:'fictif'});
 f.reply(2,{ok:true,revision:5});
 await write;
 const fresh=f.read(v2);
 f.reply(3,{ok:true,revision:5});
 assert.equal((await fresh).revision,5);
 f.reply(1,{ok:true,revision:4});
 await assert.rejects(old,{code:'OBSOLETE_READ'});
 const cached=f.read(v2);f.reply(4,{ok:true,...identity});
 assert.equal((await cached).revision,5);
});

test('écritures et prévisualisations distinctes, ancien état inutilisable après modification',async()=>{
 const f=fixture();
 const base=f.read({action:'v2.read'});f.reply(0,{ok:true,revision:1});
 const snapshot=await base;
 const preview={action:'finance.preview',transaction:{}}, mutation={action:'v2.write'};
 const calls=[f.api(preview),f.api(preview),f.api(mutation),f.api(mutation)];
 assert.equal(f.calls.length,5);
 for(let i=1;i<5;i++)f.reply(i,{ok:true,revision:2});
 await Promise.all(calls);
 assert.throws(()=>f.requireCurrent(snapshot),{code:'STALE_VIEW'});
});

test('fin de session et changement de compte empêchent le retour de données privées',async()=>{
 const f=fixture(), late=f.read(v2);
 const other={...identity,user:{id:'autre',role:'reader'}};
 f.expire();f.setSession({...other,expiresAt:900000});
 const current=f.read(v2);
 f.reply(1,{ok:true,revision:2});
 await current;
 f.calls[0].reply({ok:false,error:'SESSION_REQUIRED'},403);
 await assert.rejects(late,{code:'OBSOLETE_READ'});
 const cached=f.read(v2);f.reply(2,{ok:true,...other});
 assert.equal((await cached).revision,2);
});

for(const mode of ['role','session'])test('session restaurée : vérifie '+mode+' avant de réutiliser le cache',async()=>{
 const f=fixture({restored:true}), cold=f.read(v2);
 f.reply(0);await cold;
 const cached=f.read(v2);
 assert.equal(f.calls[1].path,'/local/session');
 f.reply(1,{ok:true,...identity,user:mode==='role'?{...identity.user,role:'reader'}:null});
 await assert.rejects(cached,{code:'OBSOLETE_READ'});
 assert.equal(f.reads.size,0);
});
