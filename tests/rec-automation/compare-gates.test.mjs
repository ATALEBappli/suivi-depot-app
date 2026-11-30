import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {executionGate} from '../../scripts/rec-automation/cli.mjs';
import {Refusal} from '../../scripts/rec-automation/validation.mjs';

const base={REC_AUTOMATION_ENABLED:'true',REC_OPERATION:'compare',
  REC_MUTATIONS_ENABLED:'false',REC_GATEWAY_TRANSPORT:'false',REC_RESTORE_DEPLOYMENT:'false'};
const refusal=(fn,code)=>assert.throws(fn,error=>error instanceof Refusal && error.code===code);

test('compare accepte les mutations désactivées et reste sous activation explicite',()=>{
  assert.doesNotThrow(()=>executionGate(base));
  refusal(()=>executionGate({...base,REC_AUTOMATION_ENABLED:'false'}),'AUTOMATION_DISABLED');
  refusal(()=>executionGate({...base,REC_OPERATION:'install'}),'MUTATIONS_DISABLED');
});

test('compare refuse les options de transport public et de restauration',()=>{
  refusal(()=>executionGate({...base,REC_GATEWAY_TRANSPORT:'true'}),'COMPARE_GATEWAY_REFUSED');
  refusal(()=>executionGate({...base,REC_RESTORE_DEPLOYMENT:'true'}),'COMPARE_RESTORE_REFUSED');
});

test('workflow compare : source épinglée, pas d’artefact de code, pas de trigger automatique',()=>{
  const yaml=readFileSync(new URL('../../.github/workflows/rec-apps-script-manual.yml',import.meta.url),'utf8');
  assert.match(yaml,/workflow_dispatch:/);
  assert.doesNotMatch(yaml,/\n\s*(push|pull_request|schedule):/);
  assert.match(yaml,/options: \[inspect, compare, install, deploy, restore\]/);
  assert.match(yaml,/SOURCE_SHA: \$\{\{ inputs\.operation == 'compare' && github\.workflow_sha \|\| inputs\.source_sha \}\}/);
  assert.match(yaml,/fetch-depth: \$\{\{ inputs\.operation == 'compare' && '0' \|\| '1' \}\}/);
  const artifactClauses=[...yaml.matchAll(/if: inputs\.operation == 'install' \|\| inputs\.operation == 'deploy'/g)];
  assert.equal(artifactClauses.length,3);
});
