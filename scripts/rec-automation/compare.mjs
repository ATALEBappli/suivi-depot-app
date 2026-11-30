// Comparaison REC strictement en lecture seule. Aucun contenu ni identifiant Google dans le rapport.
import {inspect} from './core.mjs';
import {summarizeLineDiff} from './line-diff.mjs';
import {candidateOf,contentHash,contentOf,digest,requireThat} from './validation.mjs';

const EXPECTED = Object.freeze(['Code','ReferentielV2','ReferentielV2Api','ParametrageV2','appsscript']);
const DETAIL = new Set(['Code','ReferentielV2Api','ParametrageV2','appsscript']);

// Inspect effectue seulement des lectures Google (identité, métadonnées, contenu, déploiements).
// candidate provient du packageCommit d'un commit GitHub explicitement choisi.
export async function compareRecFiles({api,policy,candidate}) {
  const expected = candidateOf(candidate,{gatewayTransport:policy.gatewayTransport});
  const observed = await inspect({api,policy});
  const remote = contentOf(observed.content);
  const byName = new Map(remote.files.map(file => [file.name,file]));
  const expectedFiles = new Map(expected.files.map(file => [file.name,file]));

  requireThat(expectedFiles.size===EXPECTED.length && EXPECTED.every(name=>expectedFiles.has(name)),'WRONG_BUNDLE');
  const files = EXPECTED.map(name => {
    const a=expectedFiles.get(name),b=byName.get(name);
    const githubSha256=digest(a.source);
    const googleSha256=b ? digest(b.source) : null;
    const status=!b ? 'MISSING' : b.type!==a.type ? 'TYPE_MISMATCH' :
      githubSha256===googleSha256 ? 'IDENTICAL' : 'DIFFERENT';
    return {
      name,status,githubSha256,googleSha256,
      ...(status==='DIFFERENT' && DETAIL.has(name) ?
        {lineDiff:summarizeLineDiff(a.source,b.source)} : {})
    };
  });
  const unexpectedFiles=remote.files.filter(f=>!expectedFiles.has(f.name)).length;
  const exact=unexpectedFiles===0 && files.every(f=>f.status==='IDENTICAL') &&
    observed.headHash===expected.contentHash &&
    contentHash(remote)===expected.contentHash;
  return {
    operation:'compare',status:exact?'identical':'different',
    sourceSha:expected.sourceSha,
    githubHeadHash:expected.contentHash,
    googleHeadHash:observed.headHash,
    unexpectedFiles,
    files
  };
}
