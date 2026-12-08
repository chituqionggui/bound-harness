'use strict';
const path=require('node:path'),fs=require('node:fs'),{DatabaseSync}=require('node:sqlite');
const {fail,hash,real}=require('./files.cjs');
const {phaseIdentity}=require('./policy.cjs');
function ordered(c){
 const byId=new Map(c.units.map(u=>[u.id,u])),requirements=new Map();
 for(const u of c.units){
  if(u.wave!==undefined||u.plans!==undefined&&u.action!=='plan'||u.planId!==undefined&&u.action!=='execute')fail('Only approved planner membership can assign waves');
  if(u.outputs!==undefined&&(u.action!=='execute'||!Array.isArray(u.outputs)||!u.outputs.length||new Set(u.outputs).size!==u.outputs.length||u.outputs.some(file=>!c.writePaths?.includes(file))))fail('Unit outputs exceed approved batch scope');
  const deps=u.dependsOn??[];
  if(!Array.isArray(deps)||new Set(deps).size!==deps.length||deps.some(id=>!byId.has(id)||id===u.id))fail('Invalid unit dependency');
  requirements.set(u.id,new Set(deps));
 }
 for(const phase of new Set(c.units.map(u=>phaseIdentity(u.phase)))){
  const group=c.units.filter(u=>phaseIdentity(u.phase)===phase),planners=group.filter(u=>u.action==='plan'),exec=group.filter(u=>u.action==='execute');
  if(!exec.length)continue;
  if(planners.length!==1)fail('Unique planning authority required for each executed phase');
  const planner=planners[0];for(const u of exec)requirements.get(u.id).add(planner.id);
  if(exec.length===1&&!planner.plans){if(exec[0].planId!==undefined)fail('Plan ID requires an explicit approved set');continue}
  const plans=planner.plans;
  if((c.localGit && c.localGit.byPlan!==true)||!Array.isArray(plans)||plans.length!==exec.length||plans.length<2||new Set(plans).size!==plans.length)fail('Explicit serial plan set and per-plan Git scope required');
  for(const [i,id] of plans.entries()){
   if(!/^\d+(?:\.\d+)?-\d+$/.test(id)||phaseIdentity(id.split('-')[0])!==phase)fail('Invalid scheduled plan');
   const unit=exec.find(u=>u.planId===id);
   if(!unit||!Array.isArray(unit.outputs)||!unit.outputs.length||unit.outputs.some(p=>!c.writePaths?.includes(p)))fail('Each plan needs an exact approved output scope');
   if(i)requirements.get(unit.id).add(exec.find(u=>u.planId===plans[i-1]).id);
  }
 }
 const done=new Set(),result=[];
 while(result.length<c.units.length){
  const next=c.units.find(u=>!done.has(u.id)&&[...requirements.get(u.id)].every(d=>done.has(d)));
  if(!next)fail('Dependency cycle');
  done.add(next.id);
  const plans=c.units.find(u=>u.action==='plan'&&phaseIdentity(u.phase)===phaseIdentity(next.phase))?.plans;
  result.push({...next,dependsOn:[...requirements.get(next.id)],...(plans?{plans,wave:next.planId?plans.indexOf(next.planId)+1:null}:{})});
 }
 for(const u of result){
  if(u.caseIds&&(!u.wave||u.wave===u.plans.length||!Array.isArray(u.caseIds)||!u.caseIds.length||new Set(u.caseIds).size!==u.caseIds.length||u.caseIds.some(id=>!c.verification?.cases?.includes(id))))fail('Invalid intermediate-wave case selection');
 }
 return result;
}
function dependencies(unit,ledger){
 if(unit.dependsOn?.some(id=>!ledger.attempts.some(a=>a.unitId===id&&a.outcome==='PASS')))fail('Required predecessor has not passed');
}
function ownership(c,fn){
 const key=hash(real(c.projectRoot).toLowerCase()).slice(0,24);
 const file=real(path.join(path.dirname(c.projectRoot),'.workflow-'+key+'.owner.sqlite'));
 const db=new DatabaseSync(file,{timeout:0});
 try{db.exec('BEGIN IMMEDIATE');return fn()}finally{db.close()}
}
function watch(c,run,status){
 const end=Date.now()+Math.min(c.limits.totalWallSeconds,3600)*1000;
 let delay=250;
 while(Date.now()<end){
  if(fs.existsSync(c.stopPath))return {status:'STOPPED'};
  try{
   const current=status();
   if(!['READY','REPAIR_NEEDED','READY_TO_COMMIT','CLOSEOUT_RETRY'].includes(current.status))return {status:current.status};
   return run();
  }catch(e){
   if(!['ERR_SQLITE_ERROR','SQLITE_BUSY'].includes(e.code)||!String(e.message).includes('locked'))throw e;
   Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,delay);
   delay=Math.min(delay*2,5000);
  }
 }
 return {status:'WAIT_LIMIT'};
}
module.exports={ordered,dependencies,ownership,watch};