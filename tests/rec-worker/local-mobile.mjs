// Bundle local, authentification Worker et Apps Script en mémoire, sans réseau externe.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {mkdir, mkdtemp, readFile, rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:https';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {localWorker} from './harness.mjs';
import {passwordRecord} from '../../rec-worker/passwords.mjs';
import {runtime} from '../../scripts/v2-local-runtime.mjs';
const {chromium,webkit}=createRequire(import.meta.url)('playwright');
const origin='https://rec-fictif.compte-fictif.workers.dev';
const password='Fictitious mobile password 2026!';
const username='admin-mobile';
const env={
 APP_ENV:'REC',REC_SERVER_URL:origin,REC_AUTH_MODE:'local',REC_BACKEND_ENABLED:'false',
 REC_BOOTSTRAP_ADMIN:JSON.stringify({id:randomUUID(),username,role:'admin',password:await passwordRecord(password)})
};
const worker=await localWorker({cfg:{base:origin},site:new URL('../../rec-server/public',import.meta.url).pathname,productionEnv:env});
const engines=process.env.REC_BROWSER==='webkit'?{webkit}:{chromium};
const screenshotDir=process.env.REC_SCREENSHOTS;
if(screenshotDir)await mkdir(screenshotDir,{recursive:true});
const tls=await mkdtemp(join(tmpdir(),'suivi-depot-tls-'));
try{
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-subj','/CN=localhost','-days','1',
  '-keyout',join(tls,'key.pem'),'-out',join(tls,'cert.pem')],{stdio:'ignore'});
 const [key,cert]=await Promise.all(['key.pem','cert.pem'].map(file=>readFile(join(tls,file))));
 for(const [name,engine] of Object.entries(engines)){
  const browser=await engine.launch(name==='chromium'?{
   executablePath:process.env.REC_CHROMIUM_PATH || (process.env.CI?undefined:'/usr/bin/chromium'),args:['--no-sandbox']
  }:{});
  try{
   for(const width of [1440,390,320]){
    const context=await browser.newContext({viewport:{width,height:900},isMobile:width<600,hasTouch:width<600,ignoreHTTPSErrors:true});
    try{
     const page=await context.newPage();
     const errors=[];page.on('pageerror',err=>errors.push(err.message));
     const r=runtime({properties:{REC_FINANCE_ENABLED:'1'}});
     r.api._recVerifiedActor_={role:'admin',email:'admin@example.invalid',targetId:'MOCK_REC'};
     function ref(action,data){
      const result=r.api.v2Client({action:'v2.write',expectedRevision:r.api._v2Load_().revision,
       command:{action,data},requestId:randomUUID()});
      assert.equal(result.ok,true,JSON.stringify(result));return r.api._v2Load_().state;
     }
     ref('logement',{siteId:'depot',numero:'01',type:'F2',actif:true});
     ref('logement',{siteId:'headm',numero:'01',type:'F3',actif:true});
     ref('logement',{siteId:'headm',numero:'L01',type:'Local',actif:true,disponibilite:'construction'});
     let state=ref('locataire',{nom:'Fictif',prenom:'Camille'});
     for(const logement of state.logements.slice(0,2))state=ref('bail',{
      logementId:logement.id,locataireId:state.locataires[0].id,statut:'actif',arrivee:'2025-01-01',loyer:18000
     });
     r.tables.transactions.splice(1);
     r.tables.transactions.push(['Entrée','2026-11-20',1000,'APP','Historique fictif','APP 01','Fictif','','2026-11','cash','']);
     const legacy=JSON.stringify(r.tables.transactions);
     let failWrite=true, failReference=false, holdV1, notifyV1;const attempts=[], businessReads=[];
     const server=createServer({key,cert},async (request,response)=>{
      try{
       const localOrigin='https://127.0.0.1:'+server.address().port;
       const url=new URL(request.url,origin), chunks=[];
       for await(const chunk of request)chunks.push(chunk);
       const bytes=Buffer.concat(chunks);
       const headers=new Headers();
       for(const [name,value] of Object.entries(request.headers)){
        if(name==='host' || name==='connection' || name==='content-length')continue;
        headers.set(name,name==='origin' && value===localOrigin?origin:value);
       }
       const opts={method:request.method,headers,...(bytes.length?{body:bytes}:{})};
       if(url.pathname==='/local/api'){
        const auth=await worker.mf.dispatchFetch(origin+'/local/api',{...opts,body:JSON.stringify({action:'rec.localStatus'})});
        const identity=await auth.json();
        if(!identity.ok){response.writeHead(auth.status,{'Content-Type':'application/json'});response.end(JSON.stringify(identity));return;}
        const body=JSON.parse(bytes);let data;businessReads.push(body.action);
        if(body.action==='v2.read' && failReference){failReference=false;return response.end(JSON.stringify({ok:false,error:'REC_REQUEST_FAILED'}));}
        if(body.action==='finance.write'){
         attempts.push(body.requestId);
         if(failWrite){
          failWrite=false;
          assert.equal(r.api._recFinanceChecked_(body).ok,true);
          data={ok:false,error:'REC_REQUEST_FAILED'};
         }
        }
        if(!data){
         if(body.action==='finance.read' && body.source==='v1' && holdV1){notifyV1();await holdV1;}
         if(body.action.startsWith('finance.'))data=r.api._recFinanceChecked_(body);
         else if(body.action==='rec.reference')data=r.api._recReference_();
         else data=r.api.v2Client(body);
        }
        response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify(data));return;
       }
       const upstream=await worker.mf.dispatchFetch(url,opts);
       const outHeaders=Object.fromEntries(upstream.headers);delete outHeaders['content-length'];
       const raw=Buffer.from(await upstream.arrayBuffer());
       response.writeHead(upstream.status,outHeaders);
       response.end(url.pathname==='/local/session'?JSON.stringify({...JSON.parse(raw),backendEnabled:true}):raw);
      }catch(error){
       errors.push(error.message);
       if(!response.headersSent)response.writeHead(500);
       response.end();
      }
     });
     server.listen(0,'127.0.0.1');
     await once(server,'listening');
     const localOrigin='https://127.0.0.1:'+server.address().port;
     try{
      await page.route('**/*',route=>{
       const actual=new URL(route.request().url()).origin;
       if(actual===localOrigin)return route.continue();
       errors.push('Appel inattendu vers '+actual);return route.abort();
      });
      const click=label=>page.getByRole('button',{name:label,exact:true}).click();
      const field=name=>page.locator(`#view [name="${name}"]`);
      const fits=()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth);
      const shot=async label=>{if(screenshotDir && width!==320 && name==='chromium')await page.screenshot({path:join(screenshotDir,`${label}-${width}.png`),fullPage:true});};
      await page.goto(localOrigin);
      await page.locator('#login-form [name=username]').fill(username);
      await page.locator('#login-form [name=password]').fill(password);
      await click('Se connecter');
      try{await page.getByRole('heading',{name:'Recettes et dépenses de la sélection'}).waitFor({timeout:10000});}
      catch(error){throw new Error('Connexion de recette · '+await page.locator('#notice').textContent()+' · '+errors.join(', '),{cause:error});}
      assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
      assert.deepEqual(await page.locator('#nav button').allTextContents(),
       ['Synthèse','Saisie','Biens et locataires','Banque','Prêts et emprunts','Paramétrage']);
      await click('Biens et locataires');
      await page.getByText('Locataires · 1',{exact:true}).waitFor();
      assert.equal(await page.getByRole('button',{name:'Biens et locataires',exact:true}).getAttribute('aria-current'),'page');
      const panels=page.locator('#view article');
      assert.equal(await panels.count(),3);
      assert.equal(businessReads.filter(a=>a==='rec.reference').length,0);
      const legacyResponse=page.waitForResponse(r=>new URL(r.url()).pathname==='/local/api' && r.request().postDataJSON()?.action==='rec.reference');
      await page.getByText('Fiches Dépôt avant reprise',{exact:true}).click();
      await legacyResponse;
      await page.getByText('Fiches Dépôt avant reprise',{exact:true}).click();
      assert.equal(businessReads.filter(a=>a==='rec.reference').length,1);
      assert.equal(await panels.nth(0).locator('tbody tr').count(),2);
      assert.deepEqual(await panels.nth(1).locator('th').allTextContents(),['Site','Bien','Type','Action']);
      await field('site').selectOption('headm');
      await page.getByText('Appartements · 1',{exact:true}).waitFor();
      await page.getByText('Locaux commerciaux · 1',{exact:true}).waitFor();
      await click('Modifier HEADM / L01');
      assert.equal(await field('disponibilite').inputValue(),'construction');
      await click('Annuler');
      await page.locator('dialog').waitFor({state:'detached'});
      assert.equal(await fits(),true);
      await shot('gestion-locative');
      failReference=true;
      await page.getByRole('button',{name:'Modifier la location de Camille Fictif',exact:true}).click();
      await click('Loyer');
      await page.getByLabel('Nouveau loyer (DA)').fill('18100');
      await click('Enregistrer');
      await page.locator('dialog').waitFor({state:'detached'});
      await page.getByText('Modification enregistrée. L’actualisation des données a échoué.',{exact:false}).waitFor();
      await page.getByRole('button',{name:'Actualiser',exact:true}).filter({visible:true}).first().click();
      await page.getByText(/18.100 DA/).waitFor();
      await click('Historique locataires');
      await field('query').fill('Camille');
      assert.equal(await page.locator('#view tbody tr').count(),2);
      await page.getByRole('button',{name:'Consulter',exact:true}).first().click();
      await page.getByText('Opérations associées · TEST REC').waitFor();
      await click('Fermer');
      await click('Paramétrage');
      await page.locator('summary').getByText('HEADM — Construction',{exact:true}).click();
      await click('Ajouter une catégorie');
      await field('label').fill('Chantier fictif');
      await click('Enregistrer');
      await page.getByText('Chantier fictif',{exact:true}).waitFor();
      assert.equal(r.tables.rec_finance_commits.length,2);
      await page.locator('summary').getByText('Chantier fictif',{exact:true}).click();
      await click('Ajouter une sous-catégorie');
      await field('label').fill('Peinture');
      await click('Enregistrer');
      await page.getByText('Peinture',{exact:false}).first().waitFor();
      assert.equal(r.tables.rec_finance_commits.length,3);
      await shot('categories');
      await click('Sites');
      await click('Ajouter un site');
      await field('nom').fill('Autre site fictif');
      await click('Enregistrer');
      await page.getByText('Autre site fictif',{exact:true}).waitFor();
      assert.equal(r.api._recFinanceState_(false).activityList.length,5);
      await click('Utilisateurs');
      await page.getByRole('heading',{name:'Utilisateurs'}).waitFor();
      await click('Saisie');
      await field('activity').selectOption('headm-locatif');
      assert.equal(await field('siteId').inputValue(),'headm');
      assert.equal(await field('siteId').isDisabled(),true);
      await field('category').selectOption('headm-loyer');
      const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Paris'});
      await field('operationDate').fill(today);
      await field('bienId').selectOption(state.logements[1].id);
      await field('period').fill(today.slice(0,7));
      for(const name of ['operationDate','period']){
       assert.equal(await field(name).evaluate(input=>{
        const bounds=input.getBoundingClientRect(), parent=input.parentElement.getBoundingClientRect(), form=input.form.getBoundingClientRect();
        return bounds.left>=Math.max(parent.left,form.left)-1 && bounds.right<=Math.min(parent.right,form.right)+1;
       }),true,`Le champ ${name} tient dans son formulaire à ${width} px`);
      }
      assert.equal(await field('amount').inputValue(),'18100');
      await click('Prévisualiser');
      await page.getByRole('heading',{name:'Prévisualisation — TEST REC'}).waitFor();
      await shot('saisie');
      assert.equal(await fits(),true);
      const confirm=page.getByRole('button',{name:'Confirmer l’enregistrement de TEST',exact:true});
      await confirm.evaluate(button=>{button.click();button.click();});
      await page.getByText('La requête REC a échoué.',{exact:false}).waitFor();
      assert.equal(r.api._recFinanceState_(false).transactions.length,1);
      await confirm.click();
      await page.getByText('Opération de test enregistrée.').waitFor();
      assert.equal(attempts.length,2);assert.equal(attempts[0],attempts[1]);
      assert.equal(r.api._recFinanceState_(false).transactions.length,1);
      await field('filterSite').selectOption('headm');
      await page.getByText(/Recettes 18\s?100(,00)?\s*DZD/).waitFor();
      let releaseV1;
      holdV1=new Promise(resolve=>{releaseV1=resolve;});
      const delayedRequest=request=>new URL(request.url()).pathname==='/local/api' && request.postDataJSON()?.source==='v1';
      const v1Started=new Promise(resolve=>{notifyV1=resolve;});
      const v1Finished=page.waitForResponse(response=>delayedRequest(response.request()));
      try{
       await field('source').selectOption('v1');
       await v1Started;
       const beforeCachedReturn=businessReads.length;
       await field('source').selectOption('v2');
       await page.getByText(/Recettes 18\s?100(,00)?\s*DZD/).waitFor();
       assert.equal(businessReads.length,beforeCachedReturn);
      }finally{releaseV1();}
      await (await v1Finished).finished();
      await page.getByText(/Recettes 18\s?100(,00)?\s*DZD/).waitFor();
      await field('source').selectOption('v1');
      await page.getByText(/Recettes 1\s?000(,00)?\s*DZD/).waitFor();
      assert.equal(JSON.stringify(r.tables.transactions),legacy);
      assert.equal(await fits(),true);
      await click('Paramétrage');
      await click('Trésorerie et références');
      await page.getByText('Simuler la préconfiguration V1').click();
      await click('Préparer l’application en REC');
      await click('Enregistrer');
      await page.getByText('Aucune création proposée.').waitFor();
      await click('Banque');
      await page.getByText('Soldes calculés à ce jour').waitFor();
      assert.equal(await page.locator('#view tbody tr').count(),9);
      assert.equal(await page.getByRole('button',{name:'Banque',exact:true}).getAttribute('aria-current'),'page');
      await field('owner').selectOption('mother');
      await page.waitForFunction(()=>document.querySelectorAll('#view tbody tr').length===4);
      assert.equal(await fits(),true);
      await shot('banque');

      async function record(){
       await click('Prévisualiser');
       await page.getByRole('heading',{name:'Prévisualisation — TEST REC'}).waitFor();
       await click('Confirmer l’enregistrement de TEST');
       await page.getByText('Opération de test enregistrée.').waitFor();
      }
      await click('Saisie');
      await field('direction').selectOption('out');
      await field('activity').selectOption('bank');
      await field('category').selectOption('exchange');
      await field('accountId').selectOption('cash-eur');
      await field('destinationId').selectOption('cash-dzd');
      await field('amount').fill('10');
      await field('destinationAmount').fill('2500');
      await field('fee').fill('1');
      assert.equal(await field('payment').isVisible(),false);
      await shot('echange');
      await record();
      await page.getByText(/Dépenses 1,00\s*€/).waitFor();
      await click('Saisie');
      await field('direction').selectOption('out');
      await field('activity').selectOption('charges');
      await field('category').selectOption('sonelgaz');
      await field('siteId').selectOption('headm');
      await field('accountId').selectOption('cash-dzd');
      await field('chargePeriod').selectOption('4');
      await field('meterLabel').fill('Référence fictive');
      await field('amount').fill('500');
      assert.equal(await field('beneficiary').isVisible(),false);
      assert.equal(await field('chargeYear').isVisible(),true);
      assert.equal(await fits(),true);
      await shot('charge-periodique');
      await record();

      await click('Saisie');
      await field('direction').selectOption('out');
      await field('activity').selectOption('loan');
      await field('category').selectOption('loanGranted');
      await field('accountId').selectOption('cash-eur');
      await field('person').fill('Personne fictive');
      await field('amount').fill('50');
      await record();
      await click('Saisie');
      await field('direction').selectOption('in');
      await field('activity').selectOption('loan');
      await field('category').selectOption('loanRepaid');
      await field('accountId').selectOption('cash-eur');
      await field('loanId').selectOption({index:1});
      await field('amount').fill('20');
      await record();
      await click('Prêts et emprunts');
      await page.getByText('Personne fictive · Prêt accordé · En cours').click();
      await page.getByText(/Restant 30,00/).waitFor();
      assert.equal(await fits(),true);
      await shot('prets-emprunts');
      await click('Synthèse');
      await page.getByRole('heading',{name:'Trésorerie et capital restant à ce jour'}).waitFor();
      await page.getByText(/Recettes 18\s?100(,00)?\s*DZD.*Dépenses 500(,00)?\s*DZD/).waitFor();
      await page.getByText(/Recettes 0,00\s*€.*Dépenses 1,00\s*€/).waitFor();
      assert.equal(await fits(),true);
      await shot('synthese-v1');
      assert.equal(JSON.stringify(r.tables.transactions),legacy);
      assert.deepEqual(errors,[]);
      console.log(`OK ${name} ${width}px — gestion locative, catalogue, reprise, sources séparées, préconfiguration, change, charge et remboursement`);
     }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    }finally{await context.close();}
   }
  }finally{await browser.close();}
 }
}finally{await rm(tls,{recursive:true,force:true});await worker.mf.dispose();}
