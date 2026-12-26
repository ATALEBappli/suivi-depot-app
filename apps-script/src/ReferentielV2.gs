/* Modèle partagé Apps Script/Node/navigateur, sans I/O ni données personnelles. */
var ReferentielV2 = (() => {
  'use strict';
  const entities = ['logements','locataires','baux','loyers','historique','imports','sites'];
  const fail = code => { throw new Error(code); };
  const copy = x => JSON.parse(JSON.stringify(x));
  const initialSites = [{id:'depot',nom:'Dépôt',actif:true},{id:'headm',nom:'HEADM',actif:true}];
  const empty = () => ({...Object.fromEntries(entities.map(k => [k, []])),sites:copy(initialSites)});
  const siteOf = l => l.siteId ?? null;
  const unavailable = l => !l.actif || ['travaux','construction','indisponible'].includes(l.disponibilite);
  function text(x, required = true) {
    if (typeof x !== 'string' || x.length > 2000 || (required && !x.trim()) || /^[\s\u0000-\u001f]*[=+@-]/.test(x) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(x)) fail('INVALID_TEXT');
    return x.trim().replace(/\s+/g,' ');
  }
  const key = x => text(x).normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const numero = x => {const n=text(x).toUpperCase();return /^\d+$/.test(n)?n.replace(/^0+(?=\d)/,'').padStart(2,'0'):n;};
  const type = x => text(x).replace(/^f\s*(\d+)$/i,(_,n)=>'F'+Number(n)).replace(/^local$/i,'Local');
  function etage(x) {
    const v=text(x,false),k=v.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[ ._-]/g,'');
    if(['rdc','rezdechaussee','rezdechausse'].includes(k))return 'RDC';
    if(['toit','terrasse'].includes(k))return 'Toit';
    const n=k.match(/^(\d+)(?:er|ere|e|eme)?(?:etage)?$/);
    return n?Number(n[1])+(Number(n[1])===1?'er étage':'e étage'):v;
  }
  const nom = (x,preserve=false) => {const v=text(x);return preserve?v:v.toLocaleLowerCase('fr').replace(/(^|[\s'’\-])(\p{L})/gu,(_,sep,c)=>sep+c.toLocaleUpperCase('fr'));};
  const defaults={types:['F1','F2','F3','F4','Local'],etages:['RDC','1er étage','2e étage','3e étage','Toit']};
  function references(s) {
    const out={};
    for(const category of ['types','etages']) {
      const normal=category==='types'?type:etage;
      const labels=defaults[category];
      out[category]=[...new Set(labels)].map(label=>({id:category+':'+key(label),label,actif:true}));
      for(const h of s.historique.filter(h=>h.entity==='references' && h.apres.category===category)) {
        const i=out[category].findIndex(r=>r.id===h.entityId);
        const row={id:h.entityId,label:h.apres.label,actif:h.apres.actif};
        if(i<0)out[category].push(row);else out[category][i]=row;
      }
      for(const l of s.logements){const label=normal(l[category==='types'?'type':'etage']);if(label && !out[category].some(r=>key(r.label)===key(label)))out[category].push({id:category+':'+key(label),label,actif:true});}
    }
    return out;
  }
  function allowedReference(s,category,value,previous) {
    if(!value && category==='etages')return;
    if(previous!==undefined && key(value)===key(previous))return;
    const reference=references(s)[category].find(r=>key(r.label)===key(value));
    if(!reference && category==='types' && /^F[1-9]\d*$/.test(value))return;
    if(!reference?.actif)fail('INACTIVE_OR_UNKNOWN_REFERENCE');
  }
  function date(x) {
    if (x === null || x === '') return null;
    if (typeof x !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(x)) fail('INVALID_DATE');
    const d = new Date(x + 'T00:00:00Z');
    if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0,10) !== x) fail('INVALID_DATE');
    return x;
  }
  function amount(x, optional = false) {
    if (optional && (x === null || x === '')) return null;
    if (!['string','number'].includes(typeof x) || (typeof x === 'string' && !/^\d+(\.\d{1,2})?$/.test(x))) fail('INVALID_AMOUNT');
    const n = Number(x);
    if (!Number.isFinite(n) || n < 0 || n > 1e9 || Math.abs(n*100-Math.round(n*100)) > .00001) fail('INVALID_AMOUNT');
    return n;
  }
  function object(x, fields) {
    if (!x || typeof x !== 'object' || Array.isArray(x) || Object.keys(x).some(k => !fields.includes(k))) fail('INVALID_FIELDS');
  }
  const find = (s,k,id) => s[k].find(r => r.id === id) || fail('NOT_FOUND');
  function validate(s) {
    object(s, entities);
    for (const k of entities) {
      if (!Array.isArray(s[k])) fail('INVALID_STATE');
      const ids = new Set();
      for (const row of s[k]) { text(row.id); if (ids.has(row.id)) fail('DUPLICATE_ID'); ids.add(row.id); }
    }
    for(const site of s.sites){
      object(site,['id','nom','actif']);text(site.nom);
      if(typeof site.actif!=='boolean' || s.sites.some(o=>o.id!==site.id && key(o.nom)===key(site.nom)))fail('INVALID_SITE');
    }
    const nums = new Set();
    s.logements.forEach(r => {
      object(r,['id','numero','type','etage','actif','disponibilite','loyerReference','cautionReference','siteId']); text(r.numero);text(r.type);text(r.etage,false);
      if(siteOf(r)!==null)find(s,'sites',siteOf(r));
      const propertyKey=(siteOf(r) ?? '')+':'+numero(r.numero);
      if (r.numero !== r.numero.trim() || nums.has(propertyKey) || typeof r.actif !== 'boolean' || (r.disponibilite !== undefined && !['libre','travaux','construction','indisponible'].includes(r.disponibilite))) fail('INVALID_LOGEMENT'); nums.add(propertyKey);
      if(r.loyerReference !== undefined)amount(r.loyerReference,true);
      if(r.cautionReference !== undefined)amount(r.cautionReference,true);
    });
    s.locataires.forEach(r => {object(r,['id','nom','prenom','complement','cassePersonnalisee','archive']);text(r.nom);text(r.prenom ?? '',false);text(r.complement,false);if(r.archive!==undefined && typeof r.archive!=='boolean')fail('INVALID_TENANT');});
    s.baux.forEach(b => {
      object(b,['id','logementId','locataireId','arrivee','depart','suiviFinancierDepuis','statut','cautionPrevue','devise']);
      find(s,'logements',b.logementId);find(s,'locataires',b.locataireId);
      date(b.arrivee);date(b.depart);date(b.suiviFinancierDepuis);amount(b.cautionPrevue,true);
      if (!['actif','termine'].includes(b.statut) || b.devise !== 'DZD' || (b.statut === 'termine' && !b.depart)) fail('INVALID_BAIL');
      if (b.arrivee && b.depart && b.depart <= b.arrivee) fail('INVALID_INTERVAL');
      if (b.suiviFinancierDepuis && ((b.arrivee && b.suiviFinancierDepuis < b.arrivee) || (b.depart && b.suiviFinancierDepuis >= b.depart))) fail('INVALID_FINANCIAL_START');
      if (!s.loyers.some(l => l.bailId === b.id)) fail('MISSING_RENT');
    });
    for (let i=0;i<s.baux.length;i++) for (let j=i+1;j<s.baux.length;j++) {
      const a=s.baux[i], b=s.baux[j];
      // Intervalles [arrivée, départ) ; une arrivée inconnue est une borne ouverte prudente.
      if (a.logementId === b.logementId && (a.arrivee || '0000') < (b.depart || '9999') && (b.arrivee || '0000') < (a.depart || '9999')) fail('OVERLAPPING_BAILS');
    }
    for(const b of s.baux.filter(b=>b.statut==='actif')) {
      if(find(s,'locataires',b.locataireId).archive || unavailable(find(s,'logements',b.logementId)))fail('ACTIVE_LEASE_CONFLICT');
    }
    s.loyers.forEach(l => {
      object(l,['id','bailId','montant','effet']);find(s,'baux',l.bailId);amount(l.montant);date(l.effet);
      if (s.loyers.some(o => o.id !== l.id && o.bailId === l.bailId && o.effet === l.effet)) fail('DUPLICATE_RENT_DATE');
      const b=find(s,'baux',l.bailId);
      if (l.effet && ((b.arrivee && l.effet < b.arrivee) || (b.depart && l.effet >= b.depart))) fail('RENT_OUTSIDE_BAIL');
    });
    return s;
  }
  function rent(s,id,at) {
    return s.loyers.filter(l => l.bailId === id && (!l.effet || l.effet <= at)).sort((a,b)=>(b.effet || '').localeCompare(a.effet || ''))[0]?.montant ?? null;
  }
  function legacy(s,at) {
    return s.logements.filter(l=>l.actif && siteOf(l)==='depot').map(l=>{
      const b=s.baux.find(b=>b.logementId===l.id && (!b.arrivee || b.arrivee<=at) && (!b.depart || at<b.depart));
      return {num:l.numero,type:l.type,locataire:b?find(s,'locataires',b.locataireId).nom:'',loyer:b?rent(s,b.id,at) ?? 0:0};
    });
  }
  function financial(s,id,period) {
    const b=find(s,'baux',id);date(period);if(!period)fail('INVALID_DATE');
    return {bailId:id,statut:(b.arrivee && period<b.arrivee) || (b.depart && period>=b.depart)?'hors_bail':!b.suiviFinancierDepuis || period<b.suiviFinancierDepuis?'non_determine':'a_rapprocher',
      cautionPrevue:b.cautionPrevue,cautionEncaissee:null,restitutions:null,retenues:null,soldeARestituer:null};
  }
  function apply(state, command, ctx) {
    validate(state);object(command,['action','data']);
    const s=copy(state), d=command.data;
    text(ctx.actor);text(ctx.now);const id=()=>ctx.id();
    let entity, before=null, after;
    if(command.action==='reference') {
      object(d,['id','category','label','actif']);
      if(!['types','etages'].includes(d.category) || typeof d.actif!=='boolean')fail('INVALID_REFERENCE');
      const normal=d.category==='types'?type:etage,label=normal(d.label);text(label);
      const rows=references(s)[d.category],previous=d.id?rows.find(r=>r.id===d.id):null;
      if(d.id && !previous)fail('NOT_FOUND');
      if(rows.some(r=>r.id!==d.id && key(r.label)===key(label)))fail('DUPLICATE_REFERENCE');
      if(previous && key(label)!==key(previous.label) && s.logements.some(l=>key(normal(l[d.category==='types'?'type':'etage']))===key(previous.label)))fail('REFERENCE_IN_USE');
      const refId=previous?.id || id();
      s.historique.push({id:id(),entity:'references',entityId:refId,avant:previous,apres:{category:d.category,label,actif:d.actif},auteur:ctx.actor,date:ctx.now});
      return validate(s);
    }
    if(command.action==='nouvelleLocation'){
      object(d,['locataire','bail']);
      object(d.locataire,['nom','prenom','complement','cassePersonnalisee']);
      const created=apply(s,{action:'locataire',data:d.locataire},ctx);
      return apply(created,{action:'bail',data:{...d.bail,locataireId:created.locataires.at(-1).id}},ctx);
    }
    if(command.action==='informationsLocation'){
      object(d,['locataire','bail']);
      const bail=find(s,'baux',d.bail.id);
      if(d.locataire.id!==bail.locataireId)fail('IMMUTABLE_BAIL_PARTIES');
      const updated=apply(s,{action:'locataire',data:d.locataire},ctx);
      return apply(updated,{action:'bail',data:d.bail},ctx);
    }
    switch(command.action) {
      case 'site':
        object(d,['id','nom','actif']);entity='sites';
        if(d.id)before=copy(find(s,entity,d.id));
        after={id:before?.id || id(),nom:text(d.nom),actif:d.actif};break;
      case 'logement':
        object(d,['id','numero','type','etage','actif','disponibilite','loyerReference','cautionReference','siteId']);
        entity='logements';if(d.id)before=copy(find(s,entity,d.id));
        if(d.siteId!==undefined && typeof d.siteId!=='string')fail('INVALID_SITE');
        const siteId=d.siteId ?? (before ? siteOf(before) : null);
        if(!before && ctx.requireSite && siteId===null)fail('INVALID_SITE');
        const site=siteId===null?null:find(s,'sites',siteId);
        if(site && (!before || siteOf(before)!==siteId) && !site.actif)fail('INVALID_SITE');
        if(before && siteOf(before)!==siteId && s.baux.some(b=>b.logementId===before.id))fail('SITE_IN_USE');
        after={id:d.id || id(),numero:numero(d.numero),type:type(d.type),etage:etage(d.etage ?? ''),actif:d.actif};
        if(d.siteId!==undefined || before?.siteId!==undefined)after.siteId=siteId;
        if(d.siteId!==undefined && (!before || after.numero!==before.numero || after.type!==before.type) &&
          !(after.type==='Local'?/^L[0-9]{2,}$/.test(after.numero):/^[0-9]{2,}$/.test(after.numero)))fail('INVALID_LOGEMENT');
        if(d.disponibilite!==undefined || before?.disponibilite!==undefined)after.disponibilite=d.disponibilite ?? before?.disponibilite;
        for(const reference of ['loyerReference','cautionReference']){
         if(Object.hasOwn(d,reference))after[reference]=amount(d[reference],true);
         else if(before?.[reference]!==undefined)after[reference]=before[reference];
        }
        allowedReference(s,'types',after.type,before?.type);allowedReference(s,'etages',after.etage,before?.etage);break;
      case 'locataire':
        object(d,['id','nom','prenom','complement','cassePersonnalisee','archive']);entity='locataires';if(d.id)before=copy(find(s,entity,d.id));
        if(d.cassePersonnalisee!==undefined && typeof d.cassePersonnalisee!=='boolean')fail('INVALID_FIELDS');
        after={id:d.id || id(),nom:nom(d.nom,d.cassePersonnalisee===true),complement:text(d.complement ?? '',false)};
        const prenom=text(d.prenom ?? before?.prenom ?? '',false);if(prenom)after.prenom=nom(prenom,d.cassePersonnalisee===true);
        if(d.archive!==undefined || before?.archive!==undefined)after.archive=d.archive ?? before?.archive;
        if(d.cassePersonnalisee)after.cassePersonnalisee=true;
        if(s.locataires.some(t=>t.id!==after.id && key(t.nom)===key(after.nom) && (t.prenom || '').toLocaleLowerCase('fr')===(after.prenom || '').toLocaleLowerCase('fr')))fail('DUPLICATE_TENANT');break;
      case 'bail':
        object(d,['id','logementId','locataireId','arrivee','depart','suiviFinancierDepuis','statut','cautionPrevue','loyer']);entity='baux';
        if(d.id) {
          before=copy(find(s,entity,d.id));
          if (d.logementId !== before.logementId || d.locataireId !== before.locataireId || d.loyer !== undefined) fail('IMMUTABLE_BAIL_PARTIES');
        }
        after={id:d.id || id(),logementId:d.logementId,locataireId:d.locataireId,arrivee:date(d.arrivee ?? null),depart:date(d.depart ?? null),suiviFinancierDepuis:date(d.suiviFinancierDepuis ?? null),statut:d.statut,cautionPrevue:amount(d.cautionPrevue ?? null,true),devise:'DZD'};
        if(!before){const unit=find(s,'logements',d.logementId);if(unavailable(unit) || (siteOf(unit)===null ? ctx.requireSite : !find(s,'sites',siteOf(unit)).actif) || find(s,'locataires',d.locataireId).archive)fail('INACTIVE_ENTITY');s.loyers.push({id:id(),bailId:after.id,montant:amount(d.loyer),effet:null});}
        break;
      case 'archiver': {
        object(d,['entity','id']);if(!['logements','locataires'].includes(d.entity))fail('INVALID_ACTION');
        entity=d.entity;before=copy(find(s,entity,d.id));
        if(s.baux.some(b=>(entity==='logements'?b.logementId:b.locataireId)===d.id && b.statut==='actif'))fail('ACTIVE_LEASE_CONFLICT');
        after=entity==='logements'?{...before,actif:false}:{...before,archive:true};break;
      }
      case 'loyer': {
        object(d,['bailId','montant','effet']);const b=find(s,'baux',d.bailId);const effet=date(d.effet);
        if(!effet || b.statut!=='actif' || effet<(ctx.today || ctx.now.slice(0,10)) || s.loyers.some(l=>l.bailId===b.id && l.effet && l.effet>=effet))fail('INVALID_RENT_EFFECT');
        entity='loyers';after={id:id(),bailId:b.id,montant:amount(d.montant),effet};break;
      }
      default:fail('INVALID_ACTION');
    }
    const index=s[entity].findIndex(r=>r.id===after.id);
    if(index<0)s[entity].push(after);else s[entity][index]=after;
    s.historique.push({id:id(),entity,entityId:after.id,avant:before,apres:copy(after),auteur:ctx.actor,date:ctx.now});
    return validate(s);
  }
  function normalize(rows) {
    if(!Array.isArray(rows) || !rows.length || rows.length>5000)fail('INVALID_IMPORT');
    const nums=new Set();
    return rows.map(r=>{
      object(r,['num','type','etage','locataire','loyer']);text(r.num);text(r.type);text(r.etage,false);text(r.locataire);
      const num=numero(r.num);if(nums.has(num))fail('DUPLICATE_NUMBER');nums.add(num);
      return {num,type:type(r.type),etage:etage(r.etage),locataire:nom(r.locataire),loyer:amount(r.loyer)};
    }).sort((a,b)=>a.num.localeCompare(b.num));
  }
  // Identité déterministe du contenu ; ce n'est pas une signature d'autorisation.
  function fingerprint(rows) {return JSON.stringify(normalize(rows));}
  function simulate(s,rows,at) {
    validate(s);const source=normalize(rows);
    const items=source.map(r=>{
      const l=s.logements.find(l=>siteOf(l)==='depot' && numero(l.numero)===r.num);
      if(!l && s.logements.some(l=>siteOf(l)===null && numero(l.numero)===r.num))return {...r,decision:'conflit'};
      if(!l){allowedReference(s,'types',r.type);allowedReference(s,'etages',r.etage);return {...r,decision:s.locataires.filter(t=>key(t.nom)===key(r.locataire)).length>1?'conflit':'creation'};}
      const b=s.baux.find(b=>b.logementId===l.id && (!b.arrivee || b.arrivee<=at) && (!b.depart || at<b.depart));
      const same=l.actif && type(l.type)===r.type && etage(l.etage)===r.etage && b && key(find(s,'locataires',b.locataireId).nom)===key(r.locataire) && rent(s,b.id,at)===r.loyer;
      return {...r,decision:same?'identique':'conflit'};
    });
    return {total:source.length,creations:items.filter(i=>i.decision==='creation').length,identiques:items.filter(i=>i.decision==='identique').length,conflits:items.filter(i=>i.decision==='conflit').length,misesAJour:0,ignorees:items.filter(i=>i.decision==='identique').length,totalMensuel:source.reduce((n,r)=>n+Math.round(r.loyer*100),0)/100,transactionsCreees:0,items};
  }
  function importRows(state,rows,ctx) {
    const report=simulate(state,rows,ctx.today || ctx.now.slice(0,10));if(report.conflits)fail('IMPORT_CONFLICT');let s=copy(state);
    for(const r of normalize(rows)) {
      if(s.logements.some(l=>siteOf(l)==='depot' && numero(l.numero)===r.num))continue;
      s=apply(s,{action:'logement',data:{siteId:'depot',numero:r.num,type:r.type,etage:r.etage,actif:true,loyerReference:r.loyer}},ctx);const l=s.logements.at(-1);
      const matches=s.locataires.filter(t=>key(t.nom)===key(r.locataire));if(matches.length>1)fail('AMBIGUOUS_TENANT');
      let t=matches[0];if(!t){s=apply(s,{action:'locataire',data:{nom:r.locataire}},ctx);t=s.locataires.at(-1);}
      s=apply(s,{action:'bail',data:{logementId:l.id,locataireId:t.id,statut:'actif',loyer:r.loyer}},ctx);
    }
    if(report.creations)s.imports.push({id:ctx.id(),source:fingerprint(rows),date:ctx.now,auteur:ctx.actor,rapport:report});
    return validate(s);
  }
  function delta(a,b) {return Object.fromEntries(entities.map(k=>[k,b[k].filter(row=>JSON.stringify(a[k].find(r=>r.id===row.id))!==JSON.stringify(row))]));}
  function replay(s,patch) {
    const next=copy(s);object(patch,entities);
    for(const k of entities){if(k==='sites' && patch[k]===undefined)continue;if(!Array.isArray(patch[k]))fail('INVALID_PATCH');for(const row of patch[k]){const i=next[k].findIndex(r=>r.id===row.id);if(i<0)next[k].push(row);else next[k][i]=row;}}
    return validate(next);
  }
  return {siteOf,unavailable,normalizers:{numero,type,etage,nom},references,empty,validate,apply,legacy,rent,financial,normalize,fingerprint,simulate,importRows,delta,replay};
})();

// Modèle pur des opérations de TEST REC. Aucun mouvement historique n'est modifié.
var RecFinance=(function(){
 const activities=[
  {id:'depot',label:'Dépôt locatif',siteId:'depot',rental:true},
  {id:'headm-locatif',label:'HEADM locatif',siteId:'headm',rental:true},
  {id:'headm',label:'HEADM — Construction',siteId:'headm'},
  {id:'charges',label:'Charges communes',siteRequired:true},
  {id:'famille',label:'Famille / Divers'}
 ];
 const headmCategories=[
  {id:'headm-loyer',activity:'headm-locatif',label:'Loyer',behavior:'rent',subcategories:[]},
  {id:'headm-caution',activity:'headm-locatif',label:'Caution',behavior:'deposit',subcategories:[]}
 ];
 const defaults=[{id:'loyer',activity:'depot',label:'Loyer',subcategories:[]},{id:'caution',activity:'depot',label:'Caution',subcategories:[]},{id:'travaux',activity:'headm',label:'Travaux',subcategories:[]},{id:'entretien',activity:'charges',label:'Entretien',subcategories:[]},{id:'divers',activity:'famille',label:'Divers',subcategories:[]},...headmCategories];
 const ensure=(v,c)=>{if(!v)throw Error(c);};
 function text(v,max,normalize=true){
  ensure(typeof v==='string' && v.trim() && v.length<=max && !/[\x00-\x1f]/.test(v),'INVALID_FINANCE');
  const label=v.trim();
  return normalize?label.replace(/ +/g,' '):label;
 }
 const identity=v=>typeof v==='string' && /^[a-z][a-z0-9_-]{1,49}$/.test(v);
 const behavior=c=>c.behavior || ({loyer:'rent',caution:'deposit'})[c.id] || '';
 const validSense=v=>['in','out','both'].includes(v);
 const frequencies=['once','monthly','bimonthly','quarterly','semiannual','annual'];
 const subLabel=v=>typeof v==='string'?v:v?.label;
 function catalog(value,activityList=activities,strict=true,maxCategories=100){
  ensure(Array.isArray(value) && value.length>0 && value.length<=maxCategories,'INVALID_CATALOG');
  const ids=new Set(), branches=new Set();
  return value.map(c=>{
   const activity=activityList.find(a=>a.id===c?.activity);
   ensure(c && identity(c.id) && !ids.has(c.id) && activity,'INVALID_CATALOG');
   ids.add(c.id);
   const label=text(c.label,80,strict), branch=c.activity+':'+label.toLocaleLowerCase('fr');
   ensure(!strict || !branches.has(branch),'INVALID_CATALOG');branches.add(branch);
   ensure(Array.isArray(c.subcategories) && c.subcategories.length<=30,'INVALID_CATALOG');
   ensure((!behavior(c) || activity.rental && ['rent','deposit'].includes(behavior(c))) &&
    (!['loyer','caution'].includes(c.id) || c.activity==='depot' && (!c.behavior || c.behavior===(c.id==='loyer'?'rent':'deposit'))),'INVALID_CATALOG');
   const labels=new Set(), subIds=new Set();
   const subcategories=c.subcategories.map(s=>{
    const label=text(subLabel(s),80,strict), key=label.toLocaleLowerCase('fr');
    ensure(!strict || !labels.has(key),'INVALID_CATALOG');labels.add(key);
    if(typeof s==='string')return label;
    ensure(identity(s.id) && !subIds.has(s.id) && typeof s.active==='boolean' && validSense(s.sense) && Number.isSafeInteger(s.order),'INVALID_CATALOG');
    subIds.add(s.id);
    const legacyLabel=s.legacyLabel===undefined?undefined:text(s.legacyLabel,80);
    ensure(s.frequency===undefined || c.rule==='periodic' && frequencies.includes(s.frequency),'INVALID_CATALOG');
    return {id:s.id,label,active:s.active,sense:s.sense,order:s.order,...(legacyLabel?{legacyLabel}:{}),
     ...(s.frequency===undefined?{}:{frequency:s.frequency})};
   });
   ensure((c.active===undefined || typeof c.active==='boolean') && (c.sense===undefined || validSense(c.sense)) &&
    (c.order===undefined || Number.isSafeInteger(c.order)),'INVALID_CATALOG');
   ensure(c.rule===undefined || ['ordinary','gift','periodic','misc','work','maintenance'].includes(c.rule),'INVALID_CATALOG');
   ensure(c.rule==='periodic'?frequencies.includes(c.frequency):c.frequency===undefined,'INVALID_CATALOG');
   return {id:c.id,activity:c.activity,label,subcategories,
    ...(c.rule===undefined?{}:{rule:c.rule}),...(c.frequency===undefined?{}:{frequency:c.frequency}),
    ...(c.active===undefined?{}:{active:c.active}),...(c.sense===undefined?{}:{sense:c.sense}),
    ...(c.order===undefined?{}:{order:c.order}),...(c.behavior===undefined?{}:{behavior:c.behavior})};
  });
 }
 function activity(input,sites,current){
  const rental=input?.rental ?? (current?Boolean(current.rental):true),siteId=input?.siteId || null;
  ensure(input && identity(input.id) && !['bank','loan','treasury'].includes(input.id) &&
   typeof rental==='boolean' && (input.active===undefined || typeof input.active==='boolean') &&
   (input.order===undefined || Number.isSafeInteger(input.order)) && (input.sense===undefined || validSense(input.sense)) &&
   (input.siteRequired===undefined || typeof input.siteRequired==='boolean') &&
   (siteId?sites.some(s=>s.id===siteId && (s.actif || current?.siteId===siteId)):!rental) &&
   (!current || siteId===(current.siteId || null) && rental===Boolean(current.rental)),'INVALID_CATALOG');
  return {id:input.id,label:text(input.label,80),...(siteId?{siteId}:{}),rental,
   ...(input.siteRequired===undefined?{}:{siteRequired:input.siteRequired}),
   ...(input.active===undefined?{}:{active:input.active}),...(input.order===undefined?{}:{order:input.order}),
   ...(input.sense===undefined?{}:{sense:input.sense})};
 }
 function transaction(input,categories,units,activityList=activities,sites=[],allowLegacySiteless=false){
  ensure(input && typeof input==='object' && !Array.isArray(input),'INVALID_FINANCE');
  ensure(Object.keys(input).every(k=>['direction','activity','category','subcategory','operationDate','period','periodStart','periodEnd','amount','payment','unit','bailId','description','siteId','bienId','subcategoryId'].includes(k)),'INVALID_FINANCE');
  const c=categories.find(c=>c.id===input.category && c.activity===input.activity);
  const activity=activityList.find(a=>a.id===input.activity);
  const siteId=activity?.siteId || input.siteId || null;
  const permits=s=>!s || s==='both' || s===input.direction;
  const modern=Object.hasOwn(input,'siteId') || Object.hasOwn(input,'bienId');
  ensure(modern || activities.some(a=>a.id===input.activity && a.id!=='headm-locatif'),'INVALID_REFERENCE');
  ensure(activity && activity.active!==false && (!activity.sense || activity.sense==='both' || activity.sense===input.direction) && (!activity.siteId || !modern || !input.siteId || input.siteId===activity.siteId) &&
   (!activity.siteRequired || siteId || !modern && allowLegacySiteless) && (!siteId || sites.length===0 ||
    sites.some(s=>s.id===siteId && (s.actif || activity.rental))),'INVALID_REFERENCE');
  ensure(c && c.active!==false && permits(c.sense) && ['in','out'].includes(input.direction) && ['cash','bank','card','cheque'].includes(input.payment),'INVALID_FINANCE');
  ensure(typeof input.operationDate==='string' && /^\d{4}-\d{2}-\d{2}$/.test(input.operationDate),'INVALID_FINANCE');
  const date=new Date(input.operationDate);
  ensure(Number.isFinite(date.getTime()) && date.toISOString().slice(0,10)===input.operationDate,'INVALID_FINANCE');
  ensure(typeof input.amount==='number' && Number.isFinite(input.amount) && input.amount>0 && input.amount<=100000000 && Math.abs(input.amount*100-Math.round(input.amount*100))<0.000001,'INVALID_FINANCE');
  const eligibleSubs=c.subcategories.filter(s=>typeof s==='string' || s.active && permits(s.sense));
  const sub=eligibleSubs.find(s=>typeof s==='string'?s===input.subcategory:
    input.subcategoryId?s.id===input.subcategoryId:!modern && (s.label===input.subcategory || s.legacyLabel===input.subcategory));
  ensure(c.subcategories.length?sub:!input.subcategory && !input.subcategoryId,'INVALID_FINANCE');
  const result={environment:'REC',testOnly:true,direction:input.direction,activity:c.activity,category:c.id,subcategory:sub?subLabel(sub):'',operationDate:input.operationDate,amount:Math.round(input.amount*100)/100,payment:input.payment,description:input.description?text(input.description,300):''};
  if(modern){result.siteId=siteId;result.categoryLabel=c.label;if(sub && typeof sub!=='string')result.subcategoryId=sub.id;}
  const validDate=value=>typeof value==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
   Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value;
  const custom=input.periodStart!==undefined || input.periodEnd!==undefined;
  if(activity.rental && behavior(c)){
   const rent=behavior(c)==='rent';
   const month=typeof input.period==='string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(input.period);
   ensure(rent?input.direction==='in' && (custom?!input.period && validDate(input.periodStart) &&
    validDate(input.periodEnd) && input.periodStart<=input.periodEnd:month):!input.period && !custom,'INVALID_FINANCE');
   const from=custom?input.periodStart:month?input.period+'-01':null;
   const monthEnd=month?new Date(from+'T00:00:00Z'):null;
   if(monthEnd)monthEnd.setUTCMonth(monthEnd.getUTCMonth()+1,0);
   const to=custom?input.periodEnd:monthEnd?.toISOString().slice(0,10) ?? null;
   const matches=units.filter(u=>u.siteId===siteId &&
    (modern?u.bienId===input.bienId && (!input.bailId || u.bailId===input.bailId):u.num===input.unit) && u.locataire && (!input.bailId || u.bailId===input.bailId) &&
    (rent?(!u.arrivee || u.arrivee<=to) && (!u.depart || from<u.depart):
     (!u.arrivee || u.arrivee<=input.operationDate) &&
     (!u.depart || input.operationDate<u.depart || input.direction==='out' && input.bailId===u.bailId)));
   ensure(matches.length===1,'INVALID_REFERENCE');
   const unit=matches[0];
   if(modern)result.bienId=unit.bienId;
   result.unit=unit.num;result.tenant=unit.locataire;
   if(rent)Object.assign(result,{...(month?{period:input.period}:{}),periodStart:from,periodEnd:to});
   if(unit.bailId)Object.assign(result,{bailId:unit.bailId,leaseStart:unit.arrivee ?? null,leaseEnd:unit.depart ?? null});
  }else ensure(!input.unit && !input.bienId && !input.period && !custom && !input.bailId,'INVALID_FINANCE');
  return result;
 }
 return {activities,defaults,headmCategories,behavior,activity,catalog,transaction};
})();
