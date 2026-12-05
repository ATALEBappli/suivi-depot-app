// Chronométrage navigateur avec réponses entièrement simulées, sans accès distant.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
const {chromium}=createRequire(import.meta.url)('playwright');
const source=process.env.REC_BASELINE_SHA?
 execFileSync('git',['show',process.env.REC_BASELINE_SHA+':rec-local/app.mjs'],{encoding:'utf8'}):
 readFileSync('rec-local/app.mjs','utf8');
const html=readFileSync('rec-local/index.html','utf8');
const browser=await chromium.launch({executablePath:process.env.REC_CHROMIUM_PATH || '/usr/bin/chromium',args:['--no-sandbox']});
async function benchmark(ms){
 const context=await browser.newContext(), page=await context.newPage();
 try{
  let revision=1, counts=[],readFinish=0,writeFinish=0;
  let lastLoyer=5000;
  const sites=[{id:'depot',nom:'Dépôt',actif:true}];
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url());
   assert.equal(url.origin,'https://rec-benchmark.invalid');
   if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:html});
   if(url.pathname==='/local/app.mjs')return route.fulfill({contentType:'application/javascript',body:source});
   if(url.pathname==='/local/style.css')return route.fulfill({contentType:'text/css',body:readFileSync('rec-local/style.css')});
   if(url.pathname==='/local/session')return route.fulfill({json:{ok:true,user:{id:'fictif',username:'fictif',role:'admin'},csrf:'fictif',backendEnabled:true}});
   assert.equal(url.pathname,'/local/api');
   const body=route.request().postDataJSON();counts.push(body.action);
   await delay(ms);
   let data;
   if(body.action==='finance.read')data={transactions:[],rentals:[],categories:[],activities:[],sites};
   if(body.action==='v2.read')data={revision,canWrite:true,state:{sites,logements:[{id:'app',siteId:'depot',numero:'01',type:'F2',actif:true}],
    locataires:[{id:'loc',nom:'Fictif'}],baux:[{id:'bail',locataireId:'loc',logementId:'app',arrivee:'2025-01-01',statut:'actif'}],
    loyers:[{bailId:'bail',montant:lastLoyer}]}};
   if(body.action==='rec.reference')data={units:[]};
   if(body.action==='v2.write'){revision++;lastLoyer=6000;data={revision};writeFinish=performance.now();}
   assert.ok(data,body.action);
   await route.fulfill({json:{ok:true,...data}});
   if(body.action==='v2.read' || body.action==='rec.reference')readFinish=performance.now();
  });
  const button=n=>page.getByRole('button',{name:n,exact:true});
  await page.goto('https://rec-benchmark.invalid');
  await page.getByText('Entrées :',{exact:false}).waitFor();
  counts=[];
  await button('Saisie').click();
  await button('Prévisualiser').waitFor();
  const warm=counts.length;
  counts=[];
  const start=performance.now();
  await button('Biens et locataires').click();
  await page.getByText('Locataires · 1',{exact:true}).waitFor();
  const open=Math.round(performance.now()-start), opening=[...counts];
  await button('Modifier la location de Fictif').click();
  await button('Loyer').click();
  await page.getByLabel('Nouveau loyer (DA)').fill('6000');
  counts=[];
  const save=performance.now();
  await button('Enregistrer').click();
  await page.locator('dialog').waitFor({state:'detached'});
  const close=Math.round(performance.now()-save);
  await page.getByText(/6\s000 DA/).waitFor();
  const baseline=Boolean(process.env.REC_BASELINE_SHA);
  assert.equal(warm,baseline?1:0);
  assert.deepEqual(opening,baseline?['v2.read','rec.reference']:['v2.read']);
  assert.deepEqual(counts,baseline?['v2.write','v2.read','rec.reference']:['v2.write','v2.read']);
  return {latency:ms,warm,opening,open,saveCalls:counts,ack:Math.round(writeFinish-save),close,lastRead:Math.round(readFinish-save),refresh:Math.round(performance.now()-save)};
 }finally{await context.close();}
}
try{for(const r of await Promise.all([1000,3000,5000].map(benchmark)))console.log(JSON.stringify(r));}
finally{await browser.close();}
