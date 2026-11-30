// Rapport structurel seulement : jamais de lignes, d'extraits, ni de hash par ligne.
// Toutes les positions sont des numéros de ligne à base 1 ; une plage vide vaut null.
const MAX_CELLS = 1_000_000;
const MAX_RANGES = 40;

function lines(source) {
  const normalized = source.replace(/\r\n?/g, '\n');
  return normalized.length ? normalized.split('\n') : [];
}

function range(start, end) {
  return start === end ? null : {start: start + 1, end};
}

function entry(gStart, gEnd, rStart, rEnd) {
  return {
    kind: gStart === gEnd ? 'google-only' : rStart === rEnd ? 'github-only' : 'changed',
    github: range(gStart, gEnd),
    google: range(rStart, rEnd)
  };
}

export function summarizeLineDiff(githubSource, googleSource) {
  const a = lines(githubSource), b = lines(googleSource);
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < a.length - prefix && suffix < b.length - prefix &&
    a[a.length - suffix - 1] === b[b.length - suffix - 1]) suffix++;

  const n = a.length - prefix - suffix, m = b.length - prefix - suffix;
  if (n === 0 && m === 0) {
    return {githubLines:a.length,googleLines:b.length,ranges:[],truncated:false,coarse:false};
  }
  // La borne mémoire/CPU empêche une réponse coûteuse sur un fichier hostile ou volumineux.
  if (n * m > MAX_CELLS) {
    return {githubLines:a.length,googleLines:b.length,
      ranges:[entry(prefix,prefix+n,prefix,prefix+m)],truncated:false,coarse:true};
  }

  // Plus longue sous-séquence commune ; calcul interne uniquement, jamais publié.
  const dp = new Uint32Array((n+1)*(m+1));
  for (let i=n-1;i>=0;i--) for (let j=m-1;j>=0;j--) {
    const k=i*(m+1)+j;
    dp[k]=a[prefix+i]===b[prefix+j] ? 1+dp[(i+1)*(m+1)+j+1] :
      Math.max(dp[(i+1)*(m+1)+j],dp[i*(m+1)+j+1]);
  }
  const changes=[];
  let i=0,j=0, startI=null,startJ=null;
  function flush() {
    if (startI!==null) {
      changes.push(entry(prefix+startI,prefix+i,prefix+startJ,prefix+j));
      startI=null;startJ=null;
    }
  }
  while (i<n || j<m) {
    if (i<n && j<m && a[prefix+i]===b[prefix+j]) {flush();i++;j++;}
    else {
      if (startI===null) {startI=i;startJ=j;}
      if (j<m && (i===n || dp[i*(m+1)+j+1]>=dp[(i+1)*(m+1)+j])) j++;
      else i++;
    }
  }
  flush();
  return {githubLines:a.length,googleLines:b.length,
    ranges:changes.slice(0,MAX_RANGES),truncated:changes.length>MAX_RANGES,coarse:false};
}
