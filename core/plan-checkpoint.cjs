'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {digest, fail, real} = require('./files.cjs');

// The controller compares the native plan tree to approved waves before dispatch.
// Free-form engineering judgments still belong to the independently observed checker.
function checkPlanTasks(text, outputs, hostCases) {
 const tasks = [...text.matchAll(/<task\b[^>]*>([\s\S]*?)<\/task>/g)].map(match=>match[1]);
 if(!tasks.length)fail('Missing native plan tasks');
 const declared = new Set();
 for(const task of tasks){
  const files = element(task,'files').split(/[,\n]/).map(file=>file.trim());
  if(files.some(file=>!outputs.includes(file)))fail('Task writes outside its approved wave');
  files.forEach(file=>declared.add(file));
  const verify = element(task,'verify');
  const expectedOwner=hostCases?'EXECUTOR DEVELOPMENT SELF-CHECK':'HOST CONTROLLER ONLY';
  if(!element(verify,'ownership').startsWith(expectedOwner)||!element(verify,'automated')||
     !element(verify,'fails_when'))fail('Invalid task verification ownership');
  element(task,'action');
  element(task,'done');
 }
 if(outputs.some(file=>!declared.has(file)))fail('Plan omits approved wave output');
 if(hostCases){
  const contract=JSON.parse(element(text,'host_checkpoint'));
  if(contract.mode!=='HOST_GIT_CHECKPOINT_V1'||contract.when!=='after_READY_TO_COMMIT_before_commit'||
     JSON.stringify(contract.files)!==JSON.stringify(outputs)||JSON.stringify(contract.caseIds)!==JSON.stringify(hostCases))
   fail('Host acceptance differs from approved wave contract');
 }
 for(const flag of ['summary_before_commit','review_after_commit']){
  const frontmatter=text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if(!frontmatter||!frontmatter[1].split(/\r?\n/).includes(flag+': true'))fail('Missing plan handoff '+flag);
 }
}

function element(text,name){
 const matches=[...text.matchAll(new RegExp('<'+name+'>([\\s\\S]*?)</'+name+'>','g'))];
 if(matches.length!==1||!matches[0][1].trim())fail('Missing or ambiguous task element '+name);
 return matches[0][1].trim();
}

function checkInputs(c,unit,phase){
 if(!unit.reusePlan?.checkpoint)return;
 const keys=unit.reusePlan.checkpoint;
 if(!Array.isArray(keys)||new Set(keys).size!==keys.length||!unit.plans?.length)fail('Invalid planning checkpoint');
 const prefix='.planning/phases/'+phase.dir+'/';
 for(const name of keys){
  if(!name.startsWith(prefix)||name.slice(prefix.length).includes('/')||!/^[-\w.]+\.md$/.test(name.slice(prefix.length))||
     !c.protectedInputs.includes(name)||!c.inputHashes[name]||digest(real(path.join(c.projectRoot,name)))!==c.inputHashes[name])fail('Unbound planning checkpoint input');
 }
 for(const id of unit.plans){
  const name=prefix+id+'-PLAN.md';
  const wave=c.units.find(u=>u.action==='execute'&&u.planId===id);
  if(!keys.includes(name)||!wave?.outputs?.length)fail('Missing planned wave binding');
  checkPlanTasks(fs.readFileSync(real(path.join(c.projectRoot,name)),'utf8'),wave.outputs,
   unit.reusePlan.hostCheckpoint?wave.caseIds||c.verification.cases:undefined);
 }
}
module.exports={checkPlanTasks,checkInputs};
