'use strict';
const fs=require('node:fs'),path=require('node:path');
const {digest,real,read,fail}=require('./files.cjs');
const {verifyInputs}=require('./policy.cjs');
function validate(c){
 const a=c.context;
 if(!a||a.schema!==1||!a.requirements||typeof a.requirements!=='object'||Array.isArray(a.requirements)||!Object.keys(a.requirements).length)fail('Approved requirement mapping required');
 for(const [id,units] of Object.entries(a.requirements)){
  if(!/^[A-Za-z][A-Za-z0-9._-]{0,63}$/.test(id)||!Array.isArray(units)||!units.length||new Set(units).size!==units.length||units.some(id=>!c.units.some(u=>u.id===id)))fail('Invalid requirement-to-unit mapping');
 }
 if(c.units.some(u=>!Object.values(a.requirements).some(ids=>ids.includes(u.id))))fail('Unmapped approved unit');
 for(const key of ['decisions','interfaces']){
  if(!Array.isArray(a[key])||a[key].some(p=>!Object.hasOwn(c.inputHashes||{},p)))fail('Unbound '+key+' reference');
 }
}
function assemble(c,l,unit){
 validate(c);verifyInputs(c);
 const evidence=[];
 for(const a of l.attempts){
  if(!/^unit-[a-z0-9._-]+$/i.test(a.runId))fail('Invalid context run identity');
  if(!a.ended)continue;
  const dir=real(path.join(c.controlRoot,'runs',a.runId));
  const result=read(real(path.join(dir,'unit-result.json')));
  if(JSON.stringify(result)!==JSON.stringify(a))fail('Context result drift');
  const item={run:a.runId,unit:a.unitId,outcome:a.outcome,result:digest(path.join(dir,'unit-result.json')),plans:[]};
  if(a.planEvidenceSha256){
   const f=real(path.join(dir,'independent-plan.json'));if(digest(f)!==a.planEvidenceSha256)fail('Context plan evidence drift');
   for(const p of read(f).activePlans){if(digest(real(path.join(c.projectRoot,p.path)))!==p.sha256)fail('Context checked plan drift');item.plans.push(p)}
  }
  if(a.waveEvidenceSha256){
   if(digest(real(path.join(dir,'independent-wave.json')))!==a.waveEvidenceSha256)fail('Context wave evidence drift');
   item.waveReceipt=a.waveEvidenceSha256;
  }
  if(a.artifactsSha256){
   if(digest(real(path.join(dir,'artifacts.json')))!==a.artifactsSha256)fail('Context artifact evidence drift');
   item.artifacts=a.artifactsSha256;
  }
  evidence.push(item);
 }
 const observed={};
 if(c.host?.runtime){
  const profile=real(path.join(c.host.runtime,'codex-home','config.toml'));
  if(fs.existsSync(profile))observed['runtime/config.toml']=digest(profile);
 }
 for(const f of ['AGENTS.md','AGENTS.override.md','.codex/config.toml'])if(fs.existsSync(real(path.join(c.projectRoot,f))))observed[f]=digest(path.join(c.projectRoot,f));
 return {schema:1,batch:l.batchId,controller:c.candidateSha256,config:c.configSha256,authority:c.approvalSourceSha256,gsdSpec:c.spec,approvedInputs:c.inputHashes,scope:c.writePaths,
 contracts:c.context,baseline:c.transaction.baseline,task:unit||null,phaseFacts:evidence,pending:c.units.filter(u=>!evidence.some(e=>e.unit===u.id&&e.outcome==='PASS')).map(u=>u.id),activity:l.active,status:l.status,stopped:fs.existsSync(c.stopPath),limits:l.limits,used:{calls:l.callsUsed,wallSeconds:l.wallSecondsUsed,observedRoleCalls:l.attempts.every(a=>Number.isSafeInteger(a.observedRoleCalls))?l.attempts.reduce((n,a)=>n+a.observedRoleCalls,0):null},observedInstructions:observed,hiddenContext:'UNKNOWN',priority:['approved contract','bound observations','unapproved suggestions']};
}
module.exports={validate,assemble};