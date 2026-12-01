import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';

const {webkit}=createRequire(import.meta.url)('playwright');
const origin='https://rec-fictif.invalid';
const assets={
 '/':['index.html','text/html'],
 '/local/app.mjs':['app.mjs','text/javascript'],
 '/local/style.css':['style.css','text/css']
};
const browser=await webkit.launch();
try{
 for(const width of [320,390]){
  const context=await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,locale:'fr-FR'});
  const page=await context.newPage();
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url());
   assert.equal(url.origin,origin);
   if(url.pathname==='/local/session')return route.fulfill({json:{
    ok:true,user:{username:'fictif',role:'manager'},csrf:'fictif',backendEnabled:true
   }});
   if(url.pathname==='/local/api'){
    assert.equal(route.request().postDataJSON().action,'finance.read');
    return route.fulfill({json:{ok:true,activities:[{id:'depot',label:'Dépôt locatif'}],
     categories:[{id:'loyer',activity:'depot',label:'Loyer',subcategories:[]}],rentals:[],transactions:[]}});
   }
   const asset=assets[url.pathname];
   if(!asset)return route.abort();
   return route.fulfill({contentType:asset[1],body:await readFile(new URL('../../rec-local/'+asset[0],import.meta.url))});
  });
  await page.goto(origin);
  await page.getByRole('button',{name:'Saisie',exact:true}).click();
  await page.locator('[name=category]').selectOption('loyer');
  const date=page.locator('[name=operationDate]');
  await date.fill('2026-11-20');
  assert.equal(await date.evaluate(input=>{
   const date=input.getBoundingClientRect();
   const label=input.parentElement.getBoundingClientRect();
   const form=input.form.getBoundingClientRect();
   return date.left>=Math.max(label.left,form.left)-1 &&
    date.right<=Math.min(label.right,form.right)+1 &&
    document.documentElement.scrollWidth<=innerWidth;
  }),true,'Débordement du champ Date à '+width+' px');
  await context.close();
  console.log('WebKit '+width+' px : champ Date dans le formulaire.');
 }
}finally{await browser.close();}
