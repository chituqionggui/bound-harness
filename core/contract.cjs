'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),util=require('node:util');
const {read,real,inside,hash,digest,atomic,fail}=require('./files.cjs');
const {runtimeEnvironment}=require('./codex-runtime.cjs');
const {timeoutMs}=require('./launch.cjs');
const {verifyProfile,sandboxArgs}=require('./windows-profile.cjs');
function contract(c){
 const a=c.verification;
 if(!a||!['node-json','python-json'].includes(a.adapter)||!Array.isArray(a.cases)||!a.cases.length||a.cases.length>128||new Set(a.cases).size!==a.cases.length||a.cases.some(id=>!/^[-a-zA-Z0-9_.]{1,64}$/.test(id)))fail('Named independent contract cases required');
 const name=a.adapter==='node-json'?'node':'python',exe=real(c.host[name]),entry=real(path.resolve(c.projectRoot,a.entry));
 if(!inside(c.projectRoot,entry)||!fs.statSync(entry).isFile()||!a.entry.endsWith(name==='node'?'.cjs':'.py')||digest(exe)!==c.host[name+'Sha256'])fail('Adapter entry or executable drift');
 const file=real(path.resolve(c.controlRoot,a.asset));
 if(!inside(c.controlRoot,file)||digest(file)!==a.assetSha256)fail('External contract asset drift');
 const data=read(file);
 if(data.schema!==1||!Array.isArray(data.cases)||JSON.stringify(data.cases.map(x=>x.id))!==JSON.stringify(a.cases)||data.cases.some(x=>!Object.hasOwn(x,'input')||!Object.hasOwn(x,'expected')))fail('Contract case set mismatch');
 if(!Number.isInteger(a.timeoutSeconds)||a.timeoutSeconds<3||a.timeoutSeconds>45)fail('Bounded verifier timeout required');
 return {data,exe,entry,name};
}
function run(c,dir,deadline,stage,binding,unit){
 const {data,exe,entry,name}=contract(c),profile=verifyProfile(c);
 const a=c.verification;
 const v=cp.spawnSync(exe,['--version'],{cwd:c.controlRoot,encoding:'utf8',env:runtimeEnvironment(c),timeout:5000,windowsHide:true});
 if(v.status!==0||v.stdout.trim()!==a.version)fail('Verifier tool version drift');

 fs.mkdirSync(dir,{recursive:false});
 const output=path.join(dir,'stdout.jsonl'),results=[];
 const selected=unit?.caseIds??a.cases;
 if(!Array.isArray(selected)||!selected.length||new Set(selected).size!==selected.length||selected.some(id=>!a.cases.includes(id))||
    (unit?.caseIds&&!(unit.wave>0&&unit.wave<unit.plans?.length)))fail('Only an approved intermediate wave may select a case subset');
 const cases=data.cases.filter(item=>selected.includes(item.id));
 for(const [index,item] of cases.entries()){
  if(fs.existsSync(c.stopPath))fail('Stop requested before case');
  const timeout=Math.floor(Math.min(c.verification.timeoutSeconds,(deadline-performance.now())/1000-1));
  if(!Number.isSafeInteger(timeout)||timeout<2)fail('Verification deadline reached');
  const caseRoot=path.join(dir,String(index+1));fs.mkdirSync(caseRoot);
  const env=runtimeEnvironment(c),args=[...sandboxArgs('check'),exe,...(name==='python'?['-I','-B']:['--preserve-symlinks','--preserve-symlinks-main']),entry];
  const request={schema:1,cwd:c.projectRoot,executable:c.host.codex,args,env,input:JSON.stringify(item.input)+'\n',seconds:timeout,stop:c.stopPath,binding,id:item.id};
  const file=path.join(caseRoot,'request.json');atomic(file,request);
  const started=Date.now();stage.ended=false;
  const r=cp.spawnSync(c.host.pwsh,['-NoProfile','-NonInteractive','-File',path.join(__dirname,'../runtime/Invoke-Case.ps1'),'-Request',file],{cwd:c.controlRoot,env:runtimeEnvironment(c),windowsHide:true,timeout:timeoutMs((timeout+10)*1000),encoding:'utf8'});
  const proof=read(real(path.join(caseRoot,'process-result.json')));
  stage.ended=!r.error&&proof.observedProcessTreeEnded===true&&proof.evidenceComplete===true&&!proof.persistenceFatal;
  const stdout=path.join(caseRoot,'stdout.jsonl');
  const clean=stage.ended&&r.status===0&&proof.completedNaturally&&proof.stdoutStderrDrained&&proof.exitCode===0&&!proof.failure&&fs.statSync(stdout).size<=1048576;
  let match=false;
  if(clean){try{match=util.isDeepStrictEqual(JSON.parse(fs.readFileSync(stdout,'utf8')),item.expected)}catch{}}
  results.push({id:item.id,clean,match,request:digest(file),output:digest(stdout),receipt:digest(path.join(caseRoot,'process-result.json')),elapsedMs:Date.now()-started});
  fs.appendFileSync(output,JSON.stringify(results.at(-1))+'\n');
  if(!clean||!match){const error=Error('Independent contract failed: '+item.id);error.repairable=clean&&!match;error.contractMismatch=true;throw error}
 }
 const evidence={schema:1,adapter:c.verification.adapter,config:c.configSha256,candidate:c.candidateSha256,contract:c.verification.assetSha256,entry:digest(entry),tool:digest(exe),version:c.verification.version,profile:profile.sha256,requiredCases:selected,unit:unit?.id??null,binding,results};
 atomic(path.join(dir,'acceptance-evidence.json'),evidence);return evidence;
}
module.exports={contract,run};
