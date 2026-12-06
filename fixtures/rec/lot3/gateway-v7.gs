function _recGateway_(body) {
  let verified=false,request,key;
  try {
    const p=PropertiesService.getScriptProperties();
    key=p.getProperty('REC_GATEWAY_KEY');
    if(!key || !/^[a-f0-9]{64}$/.test(key) || typeof body.payload!=='string' || body.payload.length>600000 || !_recEqual_(body.mac,_recMac_(body.payload,key)))throw Error('FORBIDDEN');
    request=JSON.parse(body.payload);
    if(![1,2].includes(request.version) || !Number.isFinite(request.timestamp) || Math.abs(Date.now()-request.timestamp)>120000 || typeof request.nonce!=='string' || !/^[A-Za-z0-9_-]{43}$/.test(request.nonce))throw Error('FORBIDDEN');
    const targetId=p.getProperty('REC_SPREADSHEET_ID') || '',scriptHash=_recHex_(ScriptApp.getScriptId()),sheetHash=_recHex_(targetId);
    if(p.getProperty('APP_ENV')!=='REC' || scriptHash!=='78e98c211f7c0a055fd26ef132598d27e4e91d6fac2adacf9e3c71f7015d0d71' || sheetHash!=='defa8602371f49e0c1f118047af17a5c72c06f858d436884c3f1d902a98cce95')throw Error('FORBIDDEN');
    const actor=request.actor;let user;
    if(request.version===2){
      if(p.getProperty('REC_AUTH_MODE')!=='local' || p.getProperty('REC_LOCAL_AUTH_ENABLED')!=='1' ||
        !actor || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(actor.id) ||
        !['admin','manager','reader'].includes(actor.role) || !Number.isSafeInteger(actor.authVersion) || actor.authVersion<1)throw Error('FORBIDDEN');
      user={email:'local:'+actor.id,sub:actor.id,role:actor.role};
    }else{
      if(p.getProperty('REC_AUTH_MODE')==='local')throw Error('FORBIDDEN');
      const users=JSON.parse(p.getProperty('REC_USER_ALLOWLIST') || '[]');
      user=Array.isArray(users) && users.find(u=>u.email===actor?.email && u.sub===actor?.sub && ['reader','admin'].includes(u.role));
    }
    if(!user)throw Error('FORBIDDEN');
    const action=request.request?.action;
    if(!['rec.status','v2.read','v2.simulate','v2.write','v2.import','rec.testTransaction.create','rec.testTransaction.list','rec.reference','finance.read','finance.preview','finance.write','finance.configure'].includes(action))throw Error('FORBIDDEN');
    if(['v2.simulate','v2.write','v2.import','rec.testTransaction.create','finance.configure'].includes(action) && user.role!=='admin')throw Error('FORBIDDEN');
    if(['finance.preview','finance.write'].includes(action) && !['admin','manager'].includes(user.role))throw Error('FORBIDDEN');
    _recVerifiedActor_={email:user.email,sub:user.sub,role:user.role,targetId};
    // Avant le nonce, valider la cible et les schémas sans charger les journaux.
    const context=_sheetContext_();
    const lock=LockService.getScriptLock();lock.waitLock(10000);
    try {
      const cache=CacheService.getScriptCache(),nonceKey='rec:'+request.nonce;
      if(cache.get(nonceKey))throw Error('FORBIDDEN');cache.put(nonceKey,'1',300);
    } finally {lock.releaseLock();}
    verified=true;
    if(action==='rec.status')context.checkTarget();
    const response=action==='rec.status'
      ? {ok:true,environment:'REC',scriptHash,sheetHash,active:_v2Enabled_(),canWrite:_v2Enabled_() && user.role==='admin',testTransactionsEnabled:p.getProperty('REC_TEST_TRANSACTIONS')==='1'}
      : action==='rec.reference' ? _recReference_(context)
      : action.indexOf('finance.')===0 ? _recFinanceChecked_(request.request,context)
      : action==='rec.testTransaction.list' ? _recTestList_(context)
      : action==='rec.testTransaction.create' ? _recTestCreate_(request.request,context)
      : _v2Dispatch_(request.request,context);
    const payload=JSON.stringify({nonce:request.nonce,response});return _json_({payload,mac:_recMac_(payload,key)});
  }catch {
    if(verified){const payload=JSON.stringify({nonce:request.nonce,response:{ok:false,error:'REC_REQUEST_FAILED'}});return _json_({payload,mac:_recMac_(payload,key)});}
    return _json_({ok:false,error:'FORBIDDEN'});
  }finally{_recVerifiedActor_=null;}
}
