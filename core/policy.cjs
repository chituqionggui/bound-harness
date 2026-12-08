'use strict';
const {fail,real,inside,digest}=require('./files.cjs');
const path=require('node:path');
const nativeRuntimeFiles=['.gsd/.gitignore','.gsd/dispatch-isolation-sentinel.json'];
function nativeRuntimePath(c,file){return nativeRuntimeFiles.includes(file)&&(c.nativeRuntimePaths||[]).includes(file)}
function verifyInputs(c){
 const files={...c.inputHashes,...c.acceptance?.assets,[c.spec.path]:c.spec.sha256};
 for(const [file,expected] of Object.entries(files)){
  const target=real(path.resolve(c.projectRoot,file));
  if(!inside(c.projectRoot,target)||digest(target)!==expected)fail('Approved input changed: '+file);
 }
}
function verifyScope(c,unit,before,after){
 const canWrite=unit.action==='execute'?c.writePaths:[];
 const protectedFiles=new Set([c.spec?.path,...Object.keys(c.inputHashes||{}),...Object.keys(c.acceptance?.assets||{}),...(c.protectedInputs||[])]);
 for(const file of new Set([...Object.keys(before),...Object.keys(after)])){
  if(before[file]===after[file])continue;
  if(protectedFiles.has(file))fail('Approved input changed: '+file);
  if(file.startsWith('.planning/')){
   if(planningWriteAllowed(unit,file))continue;
   fail('Out-of-scope planning file changed: '+file);
  }
  if(unit.gitStage==='closeout')fail('Out-of-scope closeout output changed: '+file);
  if(unit.action==='execute'&&nativeRuntimePath(c,file))continue;
  if(canWrite.some(allowed=>file===allowed||file.startsWith(allowed+'/'))&&(!unit.outputs||unit.outputs.includes(file)))continue;
  fail('Out-of-scope file changed: '+file);
 }
}
function waveReports(unit){
 if(unit.action!=='execute'||!unit.wave||!Array.isArray(unit.plans)||unit.wave>=unit.plans.length)return null;
 return {reviewer:unit.planId+'-CHECKER-NOTES.md',verifier:unit.planId+'-VERIFIER-NOTES.md'};
}
function planningWriteAllowed(unit,file){
 // Resume retains the original unit action and phase; it never grants a broader matrix.
 if(['.planning/STATE.md','.planning/state.json'].includes(file))return true;
 if(unit.action==='execute'&&['.planning/ROADMAP.md','.planning/milestone.lock'].includes(file))return true;
 const dir=unit.phaseDirectory;
 if(!/^\d+(?:\.\d+)?-[a-z0-9-]+$/i.test(dir||'')||phaseIdentity(dir)!==phaseIdentity(unit.phase))return false;
 const prefix='.planning/phases/'+dir+'/';
 if(!file.startsWith(prefix))return false;
 const name=file.slice(prefix.length),id=dir.slice(0,dir.indexOf('-'));
 const suffix={discuss:['CONTEXT.md','DISCUSS-CHECKPOINT.json'],plan:['RESEARCH.md','PATTERNS.md','VALIDATION.md','PLAN-CHECK.md'],
  execute:['VALIDATION.md','REVIEW.md','REVIEW-DISPOSITION.md','UI-REVIEW.md','SECURITY.md','VERIFICATION.md','CHECK.md']}[unit.action]||[];
 if((unit.gitStage==='implementation'||unit.action==='execute'&&unit.wave&&unit.wave<unit.plans.length)&&['REVIEW.md','VERIFICATION.md','REVIEW-DISPOSITION.md'].some(tail=>name===id+'-'+tail))return false;
 if(suffix.some(tail=>name===id+'-'+tail))return true;
 if(unit.action==='plan'&&new RegExp('^'+id.replaceAll('.','\\.')+'-\\d+-PLAN\\.md$').test(name))return true;
 const planId=unit.planId||id+'-01';
 const planOutputs=unit.gitStage==='closeout'?[]:[planId+'-SUMMARY.md',planId+'-RED-EVIDENCE.json'];
 const reports=waveReports(unit);
 if(reports&&unit.gitStage!=='implementation')planOutputs.push(reports.reviewer,reports.verifier);
 return unit.action==='execute'&&planOutputs.includes(name);
}
function projectPath(name){return typeof name==='string'&&/^[\w.-]+(?:\/[\w.-]+)*$/.test(name)&&!name.split('/').some(part=>part==='.'||part==='..');}
function validateLimits(input={}) {
 const {topLevelCalls=null,totalWallSeconds=null,singleWallSeconds=1800,concurrentTopLevel=1,repairRounds=3,longUnitReason=''}=input;
 const positive=value=>Number.isSafeInteger(value)&&value>0;
 if((topLevelCalls!==null&&!positive(topLevelCalls))||(totalWallSeconds!==null&&!positive(totalWallSeconds))||
    !positive(singleWallSeconds)||singleWallSeconds<30||singleWallSeconds>3600||
    (singleWallSeconds>1800&&(typeof longUnitReason!=='string'||!longUnitReason.trim()))||
    concurrentTopLevel!==1||!Number.isInteger(repairRounds)||repairRounds<0||repairRounds>3)fail('Invalid execution limits');
 return {topLevelCalls,totalWallSeconds,singleWallSeconds,concurrentTopLevel,repairRounds,longUnitReason};
}
function budget(c,l){
 if(l.status!=='READY'||l.active)fail('Batch not READY; reconcile or supply explicit human response');
 for(const key of Object.keys(c.limits))if(l.limits[key]!==c.limits[key])fail('Execution limits differ from approved config');
 if(l.callsUsed!==l.attempts.length||(l.limits.topLevelCalls!==null&&l.callsUsed>=l.limits.topLevelCalls)||(l.limits.totalWallSeconds!==null&&l.wallSecondsUsed>=l.limits.totalWallSeconds))fail('Configured total limit reached or accounting inconsistent');
 if(!Number.isFinite(l.wallSecondsUsed)||l.wallSecondsUsed<0||l.attempts.some(a=>!Number.isFinite(a.wallSeconds)||a.wallSeconds<0)||Math.abs(l.wallSecondsUsed-l.attempts.reduce((s,a)=>s+a.wallSeconds,0))>0.001)fail('Wall accounting invalid');
 if(c.schema===2){
  if(l.attempts.some(a=>!Number.isSafeInteger(a.observedRoleCalls)||a.observedRoleCalls<0)||
     l.attempts.reduce((n,a)=>n+a.observedRoleCalls,0)>=c.limits.observedRoleCalls)fail('Observable role budget exhausted or unknown');
  const tail=l.attempts.slice(l.attempts.findLastIndex(a=>a.outcome==='PASS')+1);
  if(tail.filter(a=>['BLOCKED','REPAIR_NEEDED'].includes(a.outcome)).length>=c.limits.consecutiveFailures)fail('Consecutive failure limit reached');
 }
 for(let i=0;i<l.attempts.length;i++)if(l.attempts[i].number!==i+1)fail('Attempt history invalid');
}
function phaseIdentity(value){
 if(typeof value!=='string')return null;
 const match=value.match(/^(\d+(?:\.\d+)?)(?:-[a-z][a-z0-9-]*)?$/i);
 return match?match[1].replace(/^0+(?=\d)/,''):null;
}

module.exports={waveReports,nativeRuntimeFiles,nativeRuntimePath,verifyInputs,verifyScope,planningWriteAllowed,projectPath,validateLimits,budget,phaseIdentity};
