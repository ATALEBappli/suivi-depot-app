// Exporte les sources REC du dépôt courant. Aucun réseau ni publication.
import {execFileSync} from 'node:child_process';
import {lstatSync,mkdirSync,readdirSync,readFileSync,writeFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {hex} from '../rec-server/security.mjs';
import {site,frontendRepository,frontendPaths} from '../rec-server/site.mjs';
import {overlayReference} from './overlay-reference.mjs';

const repo=fileURLToPath(new URL('../',import.meta.url));
export function prepare({out=resolve(repo,'rec-server/public'),sourceSha}={}){
 const head=execFileSync('git',['rev-parse','HEAD'],{cwd:repo,encoding:'utf8'}).trim();
 if(sourceSha!==undefined && sourceSha!==head)throw Error('Le SHA demandé doit correspondre au checkout courant.');
 mkdirSync(out);
 const manifest={schema:1,repository:frontendRepository,sourceSha:head,files:[]};
 for(const path of [...frontendPaths,...readdirSync(resolve(repo,'rec-frontend/assets')).sort().map(name=>'assets/'+name)]){
  const source=resolve(repo,path.startsWith('local/')?'rec-local/'+path.slice(6):'rec-frontend/'+path);
  if(!lstatSync(source).isFile())throw Error('Fichier REC non ordinaire.');
  let bytes=readFileSync(source);
  if(path==='index.html')bytes=Buffer.from(bytes.toString().replace("connect-src 'none';","connect-src 'self';"));
  const file=resolve(out,path);
  mkdirSync(dirname(file),{recursive:true});writeFileSync(file,bytes);
  manifest.files.push({path,sha256:hex(bytes)});
 }
 writeFileSync(out+'/manifest.json',JSON.stringify(manifest,null,2)+'\n');
 overlayReference(out);
 site(out,'https://rec-fictif.compte-fictif.workers.dev');
 return JSON.parse(readFileSync(out+'/manifest.json'));
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
 const manifest=prepare({sourceSha:process.argv[2]});
 writeFileSync(resolve(repo,'rec-worker/generated-manifest.mjs'),'// Généré localement, aucun secret.\nexport default '+JSON.stringify(manifest)+';\n');
 console.log('Frontend REC préparé et vérifié. Aucune publication.');
}
