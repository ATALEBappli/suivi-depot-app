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
      logementId:logement.id,locataireId:state.locataires[0].id,statut:'actif',arrivee:'2025-03-20',loyer:18000
     });
     r.tables.transactions.splice(1);
     r.tables.transactions.push(['Entrée','2026-11-20',1000,'APP','Historique fictif','APP 01','Fictif','','2026-11','cash','']);
     const legacy=JSON.stringify(r.tables.transactions);
     let failWrite=true, failReference=false, requireLogin=false, holdV1, notifyV1;const attempts=[], businessReads=[];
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
        if(requireLogin && body.action==='finance.preview'){
         requireLogin=false;response.writeHead(403,{'Content-Type':'application/json'});
         response.end(JSON.stringify({ok:false,error:'SESSION_REQUIRED'}));return;
        }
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
      const shot=async label=>{if(screenshotDir && width<600)await page.screenshot({path:join(screenshotDir,`${name}-${label}-${width}.png`),fullPage:true});};
      const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Paris'});
      await page.goto(localOrigin);
      await page.locator('#login-form [name=username]').fill(username);
      await page.locator('#login-form [name=password]').fill(password);
      await click('Se connecter');
      try{await page.getByRole('button',{name:'Vue d’ensemble'}).waitFor({timeout:10000});}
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
      assert.deepEqual(await panels.nth(1).locator('th').allTextContents(),['Site','Bien','Type','Loyer de référence','Caution de référence','Statut','Action']);
      await field('site').selectOption('headm');
      await page.getByText('Appartements · 1',{exact:true}).waitFor();
      await page.getByText('Locaux commerciaux · 1',{exact:true}).waitFor();
      await click('Modifier Haddam / L01');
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
      await click('Ajouter un utilisateur');
      await page.getByRole('heading',{name:'Ajouter un utilisateur'}).waitFor();
      await click('Annuler');
      await click('Saisie');
      await field('activity').selectOption('headm-locatif');
      assert.equal(await field('siteId').inputValue(),'headm');
      assert.equal(await field('siteId').isDisabled(),true);
      await field('category').selectOption('headm-loyer');
      await page.getByText('Options complémentaires',{exact:true}).click();
      await field('operationDate').fill(today);
      await field('bienId').selectOption(state.logements[1].id);
      const nextMonth=new Date(today.slice(0,7)+'-01T00:00:00Z');
      nextMonth.setUTCMonth(nextMonth.getUTCMonth()+1);
      await field('period').fill(nextMonth.toISOString().slice(0,7));
      for(const name of ['operationDate','period']){
       assert.equal(await field(name).evaluate(input=>{
        const bounds=input.getBoundingClientRect(), parent=input.parentElement.getBoundingClientRect(), form=input.form.getBoundingClientRect();
        return bounds.left>=Math.max(parent.left,form.left)-1 && bounds.right<=Math.min(parent.right,form.right)+1;
       }),true,`Le champ ${name} tient dans son formulaire à ${width} px`);
      }
      assert.equal(await field('amount').inputValue(),'18100');
      await field('performedBy').fill('Personne de recette');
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
      assert.equal(await field('payment').inputValue(),'cash');
      await click('Synthèse');
      await click('Détail des opérations');
      await page.getByText(/Entrées 18\s?100(,00)?\s*DZD/).waitFor();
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
       await page.getByText(/Entrées 18\s?100(,00)?\s*DZD/).waitFor();
       assert.equal(businessReads.length,beforeCachedReturn);
      }finally{releaseV1();}
      await (await v1Finished).finished();
      await page.getByText(/Entrées 18\s?100(,00)?\s*DZD/).waitFor();
      await field('source').selectOption('v1');
      await page.getByText(/Entrées 1\s?000(,00)?\s*DZD/).waitFor();
      assert.equal(JSON.stringify(r.tables.transactions),legacy);
      assert.equal(await fits(),true);
      await click('Paramétrage');
      await click('Trésorerie et références');
      await page.getByText('Simuler la préconfiguration V1').click();
      await click('Préparer l’application en REC');
      await click('Enregistrer');
      await page.getByText('Aucune création proposée.').waitFor();
      await click('Saisie');
      await click('Sortie');
      await field('activity').selectOption('haddam-depenses');
      assert.equal(await field('activity').locator('option[value="haddam-depenses"]').evaluate(option=>option.parentElement.label),'Haddam');
      await field('category').selectOption('haddam-maintenance');
      await field('subcategory').selectOption('haddam-maintenance-appartements');
      assert.equal(await field('propertyId').locator('option[value]:not([value=""])').count(),1);
      await field('propertyId').selectOption(state.logements[1].id);
      assert.equal(await field('propertyId').evaluate(control=>
       Boolean(control.compareDocumentPosition(control.form.elements.amount)&Node.DOCUMENT_POSITION_FOLLOWING)),true);
      assert.equal(await field('activity').locator('option:checked').textContent(),'Haddam — Dépenses');
      await field('amount').fill('3500');
      await field('performedBy').fill('Personne de recette');
      await click('Prévisualiser');
      await page.getByRole('heading',{name:'Prévisualisation — TEST REC'}).waitFor();
      assert.equal(await fits(),true);
      await shot('maintenance');
      await field('category').selectOption('haddam-charges');
      await field('subcategory').selectOption('haddam-charges-sonelgaz');
      await field('chargeFrequency').selectOption('monthly');
      assert.equal(await field('chargePeriod').locator('option').count(),12);
      assert.equal(await field('meterLabel').getAttribute('required'),null);
      await click('Banque');
      await page.getByText('Soldes calculés à ce jour').waitFor();
      await page.waitForFunction(()=>document.querySelectorAll('.owner-group li').length===9);
      assert.equal(await page.getByRole('button',{name:'Banque',exact:true}).getAttribute('aria-current'),'page');
      await field('owner').selectOption('mother');
      await page.waitForFunction(()=>document.querySelectorAll('.owner-group li').length===4);
      assert.equal(await fits(),true);
      await shot('banque');
      await click('Entrée bancaire');
      await field('category').selectOption('bankIn');
      await field('accountId').selectOption('personal-checking');
      await field('counterparty').fill('Provenance fictive');
      await field('amount').fill('300');
      await field('performedBy').fill('Personne de recette');
      await click('Prévisualiser');
      await page.getByRole('heading',{name:'Prévisualisation — TEST REC'}).waitFor();
      await page.getByText('Provenance fictive',{exact:true}).waitFor();
      assert.equal(await fits(),true);
      await shot('entree-bancaire');

      async function record(){
       await field('performedBy').fill('Personne de recette');
       await click('Prévisualiser');
       await page.getByRole('heading',{name:'Prévisualisation — TEST REC'}).waitFor();
       await click('Confirmer l’enregistrement de TEST');
       await page.getByText('Opération de test enregistrée.').waitFor();
      }
      await click('Saisie');
      await click('Sortie');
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
      assert.equal(await field('payment').inputValue(),'cash');
      await click('Saisie');
      await click('Sortie');
      await field('activity').selectOption('charges');
      await field('category').selectOption('sonelgaz');
      await field('siteId').selectOption('headm');
      assert.equal(await field('accountId').inputValue(),'cash-dzd');
      await field('chargePeriod').selectOption('4');
      await field('meterLabel').fill('Référence fictive');
      await field('amount').fill('500');
      assert.equal(await field('beneficiary').isVisible(),false);
      assert.equal(await field('chargeYear').isVisible(),true);
      if(width===390){
       requireLogin=true;
       await field('performedBy').fill('Personne de recette');
       await click('Prévisualiser');
       await page.getByText('Session expirée ou révoquée.',{exact:false}).waitFor();
       await page.locator('#login-form [name=username]').fill(username.toUpperCase());
       await page.locator('#login-form [name=password]').fill(password);
       await click('Se connecter');
       await field('amount').waitFor();
       assert.equal(await field('amount').inputValue(),'500');
       assert.equal(await field('meterLabel').inputValue(),'Référence fictive');
       assert.equal(await field('accountId').inputValue(),'cash-dzd');
       assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
      }
      assert.equal(await fits(),true);
      await shot('charge-periodique');
      await record();

      await click('Saisie');
      await click('Sortie');
      await field('activity').selectOption('loan');
      await field('category').selectOption('loanGranted');
      await field('accountId').selectOption('cash-eur');
      await field('person').fill('Personne fictive');
      await field('amount').fill('50');
      await record();
      await click('Saisie');
      await click('Entrée');
      await field('activity').selectOption('loan');
      await field('category').selectOption('loanRepaid');
      await field('accountId').selectOption('cash-eur');
      await field('loanId').selectOption({index:1});
      await field('amount').fill('20');
      await record();
      await click('Prêts et emprunts');
      await page.getByText(/Personne fictive · On me doit/).click();
      await page.getByText(/Restant 30,00/).waitFor();
      assert.equal(await fits(),true);
      await shot('prets-emprunts');
      await click('Synthèse');
      try{await page.getByText('Trésorerie totale théorique',{exact:true}).first().waitFor({timeout:10000});}
      catch(error){throw new Error((await page.locator('#notice').textContent())+' · '+errors.join(', '),{cause:error});}
      await click('Détail des opérations');
      await field('source').selectOption('v2');
      await page.getByText(/Entrées 18\s?100(,00)?\s*DZD.*Sorties 500(,00)?\s*DZD/).waitFor();
      await page.getByText(/Entrées 0,00\s*€.*Sorties 1,00\s*€/).waitFor();
      assert.equal(await fits(),true);
      await page.getByRole('button',{name:'Consulter',exact:true}).first().click();
      await page.getByText('Détail de l’opération',{exact:true}).waitFor();
      await click('Ajouter une information');
      await page.getByLabel('Information à ajouter').fill('Complément fictif de recette');
      await field('performedBy').fill('Personne de recette');
      await click('Enregistrer');
      await page.locator('dialog').waitFor({state:'detached'});
      await click('Consulter le journal des événements');
      await page.getByText('Complément fictif de recette',{exact:true}).waitFor();
      await click('Fermer');
      const exported=page.waitForEvent('download');
      await click('Exporter les opérations effectives');
      const workbook=await exported;
      assert.equal(workbook.suggestedFilename(),'suivi-depot-rec-effective.xlsx');
      const bytes=await readFile(await workbook.path());
      assert.equal(bytes.readUInt32LE(0),0x04034b50);
      if(screenshotDir && width!==320 && name==='chromium')await workbook.saveAs(join(screenshotDir,'export-'+width+'.xlsx'));
      await shot('synthese-detail');
      await click('Vue d’ensemble');
      const card=page.locator('.cash-cycle').filter({has:page.getByRole('heading',{name:'Caisse espèces DZD'})});
      const inCash=name=>card.getByRole('button',{name,exact:true});
      const dialog=page.locator('dialog');
      const confirmBox=()=>dialog.getByRole('checkbox');
      await inCash('Renseigner la caisse de départ').click();
      assert.equal(await dialog.locator('[name=date]').inputValue(),r.api._recV2Cash_(r.api._recFinanceState_(false)).find(c=>c.accountId==='cash-dzd').latestOpeningDate);
      await dialog.locator('[name=date]').fill('2025-01-01');
      await dialog.getByLabel('Montant initial (DZD)').fill('100000');
      await dialog.locator('[name=performedBy]').fill('Personne de recette');
      assert.equal(await dialog.getByRole('button',{name:'Confirmer la caisse de départ'}).isDisabled(),true);
      await confirmBox().check();
      await click('Confirmer la caisse de départ');
      await dialog.waitFor({state:'detached'});
      await inCash('Renseigner la caisse de départ').waitFor({state:'detached'});
      await inCash('Renseigner la caisse à date').click();
      const counted=dialog.getByLabel('Montant réellement disponible (DZD)');
      await counted.fill('114000');
      await dialog.locator('[name=performedBy]').fill('Personne de recette');
      const confirmCount=dialog.getByRole('button',{name:'Confirmer le comptage'});
      assert.equal(await confirmCount.isDisabled(),true);
      await confirmBox().check();
      await counted.fill('115000');
      assert.equal(await confirmBox().isChecked(),false);
      assert.equal(await confirmCount.isDisabled(),true);
      await confirmBox().check();
      await confirmCount.click();
      await dialog.waitFor({state:'detached'});
      await inCash('Valider l’écart').waitFor();
      assert.equal(await inCash('Clôturer la caisse').isDisabled(),true);
      await inCash('Valider l’écart').click();
      await dialog.getByLabel('Conserver uniquement le comptage').check();
      await dialog.getByLabel('Commentaire',{exact:true}).fill('Comptage fictif');
      await dialog.locator('[name=performedBy]').fill('Personne de recette');
      await click('Valider le traitement');
      await dialog.waitFor({state:'detached'});
      await inCash('Clôturer la caisse').click();
      await dialog.getByText('Récapitulatif',{exact:true}).waitFor();
      await dialog.locator('[name=performedBy]').fill('Personne de recette');
      assert.equal(await dialog.getByRole('button',{name:'Confirmer la clôture'}).isDisabled(),true);
      await confirmBox().check();
      await click('Confirmer la clôture');
      await dialog.waitFor({state:'detached'});
      assert.equal(r.api._recV2Cash_(r.api._recFinanceState_(false)).find(c=>c.accountId==='cash-dzd').in,0);
      await card.getByRole('button',{name:'Historique des comptages et clôtures',exact:true}).click();
      await page.locator('dialog summary').getByText(/Clôture/).waitFor();
      await click('Fermer');
      assert.equal(await fits(),true);
      await shot('synthese-caisse');

      await click('Paramétrage');
      await click('Trésorerie et références');
      await page.getByText('Titulaire collectif',{exact:true}).waitFor();
      await click('Ajouter · Titulaires');
      await field('label').fill('Titulaire individuel fictif');
      await click('Enregistrer');
      await page.getByText('Titulaire individuel fictif',{exact:true}).waitFor();
      await page.locator('details[data-owner="personal"] > summary').click();
      await click('Modifier BADR – Compte chèque');
      await field('ownerId').selectOption('shared');
      await click('Enregistrer');
      await page.locator('dialog').waitFor({state:'detached'});
      await page.locator('details[data-owner="shared"] > summary').click();
      await page.locator('details[data-owner="shared"]').getByRole('button',{name:'Modifier BADR – Compte chèque'}).waitFor();
      await click('Modifier Caisse espèces DZD');
      assert.equal(await field('ownerId').inputValue(),'shared');
      assert.equal(await field('ownerId').isDisabled(),true);
      assert.equal(await field('openingAmount').isDisabled(),true);
      await click('Annuler');
      await click('Banque');
      await field('owner').selectOption('shared');
      await page.locator('details[data-owner="shared"] > summary').waitFor();

      state=ref('locataire',{nom:'Ancien fictif'});
      const former=state.locataires.at(-1);
      state=ref('bail',{logementId:state.logements[1].id,locataireId:former.id,statut:'termine',
       arrivee:'2025-01-15',depart:'2025-03-20',loyer:17000});
      const ended=state.baux.find(b=>b.locataireId===former.id);
      await click('Saisie');
      await click('Actualiser');
      await page.getByText('Options complémentaires',{exact:true}).click();
      await field('operationDate').fill('2025-01-10');
      await field('activity').selectOption('headm-locatif');
      await field('category').selectOption('headm-loyer');
      await field('period').fill('2025-02');
      await field('bienId').selectOption(ended.logementId);
      await field('bailId').selectOption(ended.id);
      assert.equal(await field('amount').inputValue(),'17000');
      await field('amount').fill('16001');
      await field('description').fill('Arriéré fictif');
      const readsBeforeDates=businessReads.length;
      for(const date of ['2025-07-14','2025-02-20','2025-06-30']){
       await field('operationDate').fill(date);
       assert.equal(await field('bienId').inputValue(),ended.logementId);
       assert.equal(await field('bailId').inputValue(),ended.id);
       assert.equal(await field('period').inputValue(),'2025-02');
       assert.equal(await field('amount').inputValue(),'16001');
       assert.equal(await field('description').inputValue(),'Arriéré fictif');
      }
      assert.equal(businessReads.length,readsBeforeDates);
      await field('period').fill('2025-03');
      assert.equal(await field('bailId').locator('option[value]:not([value=""])').count(),2);
      assert.equal(await field('bailId').inputValue(),ended.id);
      await field('period').fill('2025-04');
      await page.getByText(/Le bien ou le bail sélectionné ne correspond pas/).waitFor();
      assert.equal(await field('bailId').inputValue(),'');
      await field('period').fill('2025-02');
      await field('bailId').selectOption(ended.id);
      await record();
      const historical=r.api._recFinanceState_(false).transactions.find(t=>t.description==='Arriéré fictif');
      assert.equal(historical.bailId,ended.id);
      assert.equal(historical.period,'2025-02');
      assert.equal(historical.operationDate,'2025-06-30');
      assert.equal(historical.amount,16001);

      for(const [id,type,label] of [['old-bank-test','bank','Banque TEST fictive'],['old-cash-test','cash','Caisse TEST fictive']]){
       const finance=r.api._recFinanceState_(false);
       const result=r.api._recFinanceChecked_({action:'finance.configure',expectedRevision:finance.revision,requestId:randomUUID(),
        record:{id,kind:'account',type,currency:'DZD',label,ownerId:'shared',active:true,performedBy:'Personne de recette',opening:{date:'2025-01-01',amount:100}}});
       assert.equal(result.ok,true,JSON.stringify(result));
      }
      const openings=[
       ['cash-dzd',1000000],['cash-eur',5000],['personal-checking',200000],['personal-savings',100000],
       ['mother-checking',150000],['mother-savings',50000],['personal-euro',2000],['mother-euro',1000],['mother-ccp',30000]
      ].map(([accountId,amount])=>({accountId,amount,previousIsTest:true}));
      for(const accountId of ['old-bank-test','old-cash-test'])openings.push({accountId,amount:null,previousIsTest:true,deactivate:true});
      const campaign={date:'2025-01-01',backupHash:'a'.repeat(64),openings};
      const journal=JSON.stringify(r.tables.rec_finance_commits);
      await click('Paramétrage');
      await click('Campagne TEST');
      await page.getByLabel('Plan de réinitialisation approuvé').fill(JSON.stringify(campaign));
      await click('Simuler');
      await page.getByRole('heading',{name:'Simulation sans écriture'}).waitFor();
      assert.equal(await page.getByText('Inactif · Hors des totaux',{exact:true}).count(),2);
      assert.equal(await fits(),true);
      assert.equal(JSON.stringify(r.tables.rec_finance_commits),journal);
      await click('Démarrer la nouvelle campagne TEST');
      await confirmBox().check();
      await click('Confirmer le démarrage');
      await dialog.waitFor({state:'detached'});
      assert.equal(JSON.stringify(r.tables.rec_finance_commits.slice(0,-1)),journal);
      await click('Synthèse');
      const totals=page.locator('.metric').filter({hasText:'Trésorerie totale théorique'}).locator('strong');
      await totals.first().waitFor();
      assert.deepEqual((await totals.allTextContents()).map(s=>s.replace(/\s/g,'')),['1530000,00DZD','8000,00€']);
      assert.equal(await page.getByText('Solde incomplet',{exact:true}).count(),0);
      await click('Banque');
      await page.locator('details[data-owner="shared"] > summary').click();
      await page.getByText(/Banque TEST fictive · Hors des totaux · Inactif/).waitFor();
      assert.equal(await fits(),true);
      assert.equal(JSON.stringify(r.tables.transactions),legacy);
      assert.deepEqual(errors,[]);
      console.log(`OK ${name} ${width}px — recette V1, paiement historique et totaux de campagne TEST`);
     }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    }finally{await context.close();}
   }
  }finally{await browser.close();}
 }
}finally{await rm(tls,{recursive:true,force:true});await worker.mf.dispose();}
