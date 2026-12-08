'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const {atomic,read,real,digest,fail}=require('./files.cjs');

function timeoutMs(value){
 const ms=Math.floor(value);
 if(!Number.isFinite(value)||!Number.isSafeInteger(ms)||ms<1||ms>2147483647)fail('Invalid or exhausted process timeout');
 return ms;
}
function binding(c,a){
 return {schema:1,run:a.runId,attempt:a.number,candidate:a.candidateSha256,requestSha256:a.requestSha256,
  pwsh:c.host.pwsh,pwshSha256:c.host.pwshSha256,codexSha256:c.host.codexSha256};
}
function checkBinding(expected,actual){
 for(const [k,v] of Object.entries(expected))if(actual[k]!==v)fail('Prelaunch evidence binding mismatch: '+k);
}
function verifyDecision(c,a,dir){
 const proof=read(real(path.join(dir,'launch-decision.json')));
 checkBinding(binding(c,a),proof);
 if(fs.readFileSync(real(path.join(dir,'host-dispatch.claim')),'utf8')!==a.requestSha256)fail('Dispatch claim does not match request');
 const request=read(real(path.join(dir,'request.json')));
 if(request.runId!==a.runId||request.candidateSha256!==a.candidateSha256||request.attemptNumber!==a.number||request.host.pwshSha256!==c.host.pwshSha256||request.host.codexSha256!==c.host.codexSha256)fail('Prelaunch request binding mismatch');
 if(digest(real(path.join(dir,'request.json')))!==a.requestSha256||proof.model!=='NOT_STARTED'||
    !Number.isFinite(Date.parse(proof.at))||!Number.isFinite(proof.wallSeconds)||proof.wallSeconds<0||typeof proof.failure!=='string'||!proof.failure)fail('Invalid prelaunch failure evidence');
 if(proof.host==='EXITED'){
  const file=real(path.join(dir,'host-preflight.json')),host=read(file);
  checkBinding(binding(c,a),host);
  if(digest(file)!==proof.hostReceiptSha256||host.stage!=='BEFORE_PROCESS_START'||host.hostPid!==proof.hostPid||
     !Number.isSafeInteger(proof.hostPid)||proof.hostPid<1||!/^\d{10,20}$/.test(host.hostCreationTicks)||proof.hostExit!==22||
     host.failure!==proof.failure||fs.readFileSync(real(path.join(dir,'model-launch.claim')),'utf8')!==a.requestSha256||digest(real(path.join(dir,'model-launch.claim')))!==host.claimSha256)fail('Invalid host prelaunch evidence');
 }else if(proof.host!=='NOT_STARTED'||proof.stage!=='BEFORE_HOST_CALL')fail('Unknown host launch disposition');
 return proof;
}
function invoke(c,a,dir,request,timeout,started){
 const file=path.join(dir,'request.json'),script=path.join(__dirname,'../runtime/Invoke-Unit.ps1');
 const args=['-NoLogo','-NoProfile','-File',script,'-RequestPath',file];
 const opts={cwd:c.controlRoot,stdio:'inherit',windowsHide:true};
 const base=binding(c,a);
 function seal(fields){
  atomic(path.join(dir,'launch-decision.json'),{...base,...fields,model:'NOT_STARTED',at:new Date().toISOString(),wallSeconds:(performance.now()-started)/1000});
  return {notStarted:verifyDecision(c,a,dir)};
 }
 if(c.schema===2){
  fs.writeFileSync(path.join(dir,'host-dispatch.claim'),a.requestSha256,{flag:'wx'});
  // This block completes before the sole call that may create the host.
  try{
   opts.timeout=timeoutMs(timeout);
   if(fs.existsSync(c.stopPath))fail('Stop requested before host creation');
   const deadline=Date.parse(request.deadlineUtc);
   if(!Number.isFinite(deadline)||deadline-Date.now()<=5000)fail('Invalid or exhausted deadline before host creation');
   for(const name of ['pwsh','node','codex'])if(digest(real(c.host[name]))!==c.host[name+'Sha256'])fail('Pinned tool changed before host creation: '+name);
  }catch(e){return seal({host:'NOT_STARTED',stage:'BEFORE_HOST_CALL',failure:e.message})}
 }
 if(c.schema!==2)opts.timeout=timeoutMs(timeout);
 const result=cp.spawnSync(c.host.pwsh,args,opts);
 if(c.schema===2&&!result.error&&!result.signal&&result.status===22){
  const hostFile=real(path.join(dir,'host-preflight.json')),host=read(hostFile);
  checkBinding(base,host);
  if(!Number.isSafeInteger(result.pid)||host.hostPid!==result.pid||host.stage!=='BEFORE_PROCESS_START'||
     !/^\d{10,20}$/.test(host.hostCreationTicks)||typeof host.failure!=='string'||!host.failure||
     digest(real(path.join(dir,'model-launch.claim')))!==host.claimSha256)fail('Host prelaunch receipt did not match the completed system process');
  return seal({host:'EXITED',hostPid:result.pid,hostExit:22,hostReceiptSha256:digest(hostFile),failure:host.failure});
 }
 return {result};
}
module.exports={timeoutMs,invoke,verifyDecision};
