import assert from 'node:assert/strict';
import {test} from 'node:test';
import {summarizeLineDiff} from './line-diff.mjs';

test('fichiers identiques et CRLF normalisés',()=>{
  assert.deepEqual(summarizeLineDiff('a\r\nb\r\n','a\nb\n').ranges,[]);
});

test('insertion, suppression et remplacement : positions exactes',()=>{
  assert.deepEqual(summarizeLineDiff('a\nc','a\nb\nc').ranges,[
    {kind:'google-only',github:null,google:{start:2,end:2}}
  ]);
  assert.deepEqual(summarizeLineDiff('a\nb\nc','a\nc').ranges,[
    {kind:'github-only',github:{start:2,end:2},google:null}
  ]);
  assert.deepEqual(summarizeLineDiff('a\nb\nc','a\nx\nc').ranges,[
    {kind:'changed',github:{start:2,end:2},google:{start:2,end:2}}
  ]);
});

test('aucun contenu source ni secret dans le rapport',()=>{
  const secret='GOCSPX-NE-JAMAIS-AFFICHER';
  const report=JSON.stringify(summarizeLineDiff(`avant\n${secret}\naprès`,'avant\nautre secret\naprès'));
  assert.ok(!report.includes(secret));
  assert.ok(!report.includes('autre secret'));
  assert.match(report,/"changed"/);
});

test('plafond des plages et signalement des résultats tronqués',()=>{
  const a=Array.from({length:100},(_,i)=>i%2?'commun':'ancien').join('\n');
  const b=Array.from({length:100},(_,i)=>i%2?'commun':'nouveau').join('\n');
  const result=summarizeLineDiff(a,b);
  assert.equal(result.ranges.length,40);
  assert.equal(result.truncated,true);
});

test('repli borné pour les fichiers volumineux',()=>{
  const a=Array.from({length:1100},(_,i)=>`ancien-${i}`).join('\n');
  const b=Array.from({length:1100},(_,i)=>`nouveau-${i}`).join('\n');
  const result=summarizeLineDiff(a,b);
  assert.equal(result.coarse,true);
  assert.equal(result.ranges.length,1);
  assert.deepEqual(result.ranges[0].github,{start:1,end:1100});
});
