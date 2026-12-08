'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),cp=require('node:child_process');
const ctl=require('../workflow.cjs');
const os=require('node:os');const root=fs.mkdtempSync(path.join(os.tmpdir(),'workflow-test-'));test.after(()=>fs.rmSync(root,{recursive:true,force:true}));const write=(p,v)=>{fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,JSON.stringify(v))};
const limits={topLevelCalls:8,totalWallSeconds:7200,singleWallSeconds:1200,concurrentTopLevel:1};
const c={controlRoot:root,projectRoot:path.join(root,'project'),ledgerPath:path.join(root,'ledger.json'),configSha256:'test-config',approvalSourceSha256:'test-approval',spec:{path:'requirements.md',sha256:'synthetic'},limits,host:{pwsh:'NEVER_EXECUTE_SYNTHETIC',node:'NEVER_EXECUTE_SYNTHETIC'},checkArgs:['--test','tests/example.mjs']};
fs.mkdirSync(c.projectRoot);fs.writeFileSync(path.join(c.projectRoot,c.spec.path),'fixture');c.spec.sha256=ctl.digest(path.join(c.projectRoot,c.spec.path));c.stopPath=path.join(root,'STOP');
write(path.join(root,'approval.json'),{configSha256:c.configSha256,sourceSha256:c.approvalSourceSha256});
test('actual controller merges UNKNOWN secondary-stage activity and freezes ledger copy',()=>{
 write(c.ledgerPath,{configSha256:c.configSha256,authorizationSha256:c.approvalSourceSha256,status:'READY',active:null,limits,callsUsed:0,wallSecondsUsed:0,attempts:[]});
 const original=cp.spawnSync;let invoked=0;
 cp.spawnSync=(exe,args)=>{invoked++;assert.equal(exe,'NEVER_EXECUTE_SYNTHETIC');const req=JSON.parse(fs.readFileSync(args[args.indexOf('-RequestPath')+1]));const dir=path.dirname(args[args.indexOf('-RequestPath')+1]);
  const result={observedProcessTreeEnded:true,evidenceComplete:true,persistenceFatal:false,failure:null,exitCode:0};
  if(args.includes('-NativeQuery')){write(path.join(dir,'native-query/process-result.json'),result);write(path.join(dir,'native-query/stdout.jsonl'),{phases:[{phase_id:'01',scope:'complete',summary_count:1,verification:{status:'passed'}}]});}
  else if(args.includes('-LocalCheck'))write(path.join(dir,'deterministic-check/process-result.json'),{...result,observedProcessTreeEnded:false,failure:{message:'SYNTHETIC_CLEANUP_UNKNOWN'}});
  else{write(path.join(dir,'process-result.json'),result);const roles=['gsd-executor','gsd-verifier','gsd-code-reviewer'],messages=['Completed implementation','**Status:** passed','**Status:** clean'];const ev=[{type:'thread.started',thread_id:'parent'}];for(let i=0;i<3;i++){ev.push({type:'item.completed',item:{type:'collab_tool_call',tool:'spawn_agent',receiver_thread_ids:['role-'+i],prompt:'GSD_ROLE: '+roles[i],agents_states:{}}});ev.push({type:'item.completed',item:{type:'collab_tool_call',tool:'wait',receiver_thread_ids:['role-'+i],agents_states:{['role-'+i]:{status:'completed',message:messages[i]}}}})}ev.push({type:'item.completed',item:{type:'agent_message',text:'WORKFLOW_RESULT '+JSON.stringify({status:'PASS',phase:'1',roles:roles.map((role,i)=>({role,id:'role-'+i}))})}},{type:'turn.completed'});fs.writeFileSync(path.join(dir,'stdout.jsonl'),ev.map(JSON.stringify).join('\n'))}
  return {status:0};
 };
 try{const r=ctl.runUnit(c,{id:'execute-local',phase:'1',action:'execute'});const l=JSON.parse(fs.readFileSync(c.ledgerPath));assert.equal(invoked,2);assert.equal(r.localActivityEnded,false);assert.equal(l.status,'UNKNOWN_ACTIVITY');assert.equal(l.remainingTimeFrozen,true);assert.equal(l.callsUsed,1);assert.ok(l.active);assert.throws(()=>ctl.budget(c,l));}finally{cp.spawnSync=original}
});
test('fractional remaining time admits a real harmless process with an integer bounded timeout',()=>{
 const used=limits.totalWallSeconds-178.1219364;
 write(c.ledgerPath,{configSha256:c.configSha256,authorizationSha256:c.approvalSourceSha256,status:'READY',active:null,limits,callsUsed:1,wallSecondsUsed:used,attempts:[{number:1,wallSeconds:used}]});
 const original=cp.spawnSync;let observation=null;
 cp.spawnSync=(exe,args,opts)=>{
  assert.equal(exe,'NEVER_EXECUTE_SYNTHETIC');
  const request=JSON.parse(fs.readFileSync(args[args.indexOf('-RequestPath')+1]));
  observation={timeout:opts.timeout,seconds:request.limitSeconds};
  return original(process.execPath,['-e','process.exitCode=0'],{timeout:opts.timeout,windowsHide:true});
 };
 try{
  const attempt=ctl.runUnit(c,{id:'fractional',phase:'1',action:'execute'});
  assert.ok(Number.isInteger(observation.seconds)&&observation.seconds>5);
  assert.ok(Number.isInteger(observation.timeout)&&observation.timeout<178122);
  assert.match(attempt.failure,/process-result.json/);
  assert.equal(attempt.localActivityEnded,false);
 }finally{cp.spawnSync=original}
});
test('STOP bypasses changed project/runtime validation but stays bound to approved control config',()=>{
 const file=path.join(root,'config.json');write(file,{controlRoot:root,projectRoot:'INVALID_CHANGED_PROJECT'});write(path.join(root,'approval.json'),{configSha256:ctl.digest(file)});const saved=process.argv;try{process.argv=[...saved.slice(0,2),'stop',file];assert.equal(ctl.main().stopRequested,true);assert.ok(fs.existsSync(path.join(root,'STOP')))}finally{process.argv=saved}
});
