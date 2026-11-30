import test from 'node:test';
import assert from 'node:assert/strict';
import {compareRecFiles} from '../../scripts/rec-automation/compare.mjs';
import {setup,policy,candidate} from './helpers.mjs';

const run=t=>compareRecFiles({api:t.api,policy,candidate:candidate()});
const safe=result=>{
  const text=JSON.stringify(result);
  assert.ok(!text.includes(policy.scriptId));
  assert.ok(!text.includes(policy.email));
  assert.ok(!text.includes('function '));
};

test('cinq fichiers identiques, aucune écriture et aucun contenu dans le rapport',async()=>{
  const c=candidate(),t=setup({head:c});
  const report=await compareRecFiles({api:t.api,policy,candidate:c});
  assert.equal(report.status,'identical');
  assert.equal(report.files.length,5);
  assert.ok(report.files.every(f=>f.status==='IDENTICAL'));
  assert.deepEqual(t.writes,[]);
  assert.equal(t.records.size,0);
  safe(report);
});

test('une différence est localisée par nom de fichier sans exposer le code',async()=>{
  const c=candidate(),t=setup({head:c});
  const old=t.api.getContent;
  t.api.getContent=async()=>{const copy=structuredClone(await old());copy.files.find(f=>f.name==='Code').source+='\\n// écart fictif';return copy;};
  const report=await compareRecFiles({api:t.api,policy,candidate:c});
  assert.equal(report.status,'different');
  assert.deepEqual(report.files.filter(f=>f.status==='DIFFERENT').map(f=>f.name),['Code']);
  assert.deepEqual(t.writes,[]);
  safe(report);
});

test('fichier absent et fichier inattendu sont signalés sans nom arbitraire',async()=>{
  const c=candidate(),t=setup({head:c});
  const old=t.api.getContent;
  t.api.getContent=async()=>{const copy=structuredClone(await old());copy.files=copy.files.filter(f=>f.name!=='Code');copy.files.push({name:'FichierInattendu',type:'SERVER_JS',source:'private'});return copy;};
  const report=await compareRecFiles({api:t.api,policy,candidate:c});
  assert.equal(report.status,'different');
  assert.equal(report.files.find(f=>f.name==='Code').status,'MISSING');
  assert.equal(report.unexpectedFiles,1);
  assert.ok(!JSON.stringify(report).includes('FichierInattendu'));
  assert.deepEqual(t.writes,[]);
  safe(report);
});

test('une mauvaise identité Google bloque la comparaison sans écrire',async()=>{
  const t=setup();t.api.identity=async()=>({email:'other@example.invalid',email_verified:true,sub:'x'});
  await assert.rejects(()=>run(t),e=>e.code==='WRONG_GOOGLE_ACCOUNT');
  assert.deepEqual(t.writes,[]);
});

test('un candidat corrompu est refusé avant toute lecture Google',async()=>{
  const t=setup(),c=candidate();c.contentHash='0'.repeat(64);
  t.api.identity=async()=>{throw Error('Google ne doit pas être lu');};
  await assert.rejects(()=>compareRecFiles({api:t.api,policy,candidate:c}),e=>e.code==='CANDIDATE_HASH_MISMATCH');
  assert.deepEqual(t.writes,[]);
});
