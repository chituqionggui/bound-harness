'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const ctl=require('../workflow.cjs');
const limits={topLevelCalls:8,totalWallSeconds:7200,singleWallSeconds:1200,concurrentTopLevel:1};
const config={limits};const fresh=()=>({status:'READY',active:null,limits,callsUsed:2,wallSecondsUsed:422.4226436,attempts:[{number:1,wallSeconds:231.2463469},{number:2,wallSeconds:191.1762967}]});
test('existing independent review budget is preserved and admissible',()=>assert.doesNotThrow(()=>ctl.budget(config,fresh())));
test('unknown activity and frozen budget reject new start',()=>{const l=fresh();l.status='UNKNOWN_ACTIVITY';l.active={runId:'uncertain'};assert.throws(()=>ctl.budget(config,l));});
test('budget NaN, reset, cap escalation, count forgery fail closed',()=>{for(const edit of [l=>l.wallSecondsUsed=NaN,l=>l.wallSecondsUsed=0,l=>l.callsUsed=0,l=>l.limits={...limits,topLevelCalls:9}]){const l=fresh();edit(l);assert.throws(()=>ctl.budget(config,l));}});
test('the ninth attempt is admitted only when no total ceiling was set',()=>{
 const limits=ctl.validateLimits(),l=fresh();
 l.limits=limits;l.callsUsed=8;l.attempts=Array.from({length:8},(_,i)=>({number:i+1,wallSeconds:1}));l.wallSecondsUsed=8;
 assert.equal(limits.singleWallSeconds,1800);
 assert.doesNotThrow(()=>ctl.budget({limits},l));
 l.limits={...limits,topLevelCalls:8};
 assert.throws(()=>ctl.budget({limits:l.limits},l));
 assert.throws(()=>ctl.validateLimits({singleWallSeconds:3600}));
 assert.equal(ctl.validateLimits({singleWallSeconds:3600,longUnitReason:'Measured install and test window'}).singleWallSeconds,3600);
});
test('decimal phase identity preserves the minor component',()=>{
 const s={phases:[{phase_id:'01.1',dir:'01.1-sample',scope:'complete',plan_count:1,plans:[{id:'01.1-01',file:'01.1-01-PLAN.md',scope:'complete',superseded:false}]}]};
 assert.throws(()=>ctl.phaseGate(s,{action:'plan',phase:'1.10'},{phase:'1.1'}));
 assert.doesNotThrow(()=>ctl.phaseGate(s,{action:'plan',phase:'1.1'},{phase:'01.1'}));
});
test('self-reported checker and reused parent cannot replace independent completion',()=>{for(const id of ['parent','unknown'])assert.throws(()=>ctl.roleGate({sessionIds:['parent'],roles:[],claim:{roles:[{role:'gsd-planner',id},{role:'gsd-plan-checker',id}]}},'plan'));});
function event(tool,ids,states={},prompt){return {type:'item.completed',item:{type:'collab_tool_call',tool,receiver_thread_ids:ids,agents_states:states,prompt}}}
function protocol(){return {sessionIds:['parent'],roles:[event('spawn_agent',['planner'],{},'GSD_ROLE: gsd-planner'),event('wait',['planner'],{planner:{status:'completed',message:'PLAN COMPLETE'}}),event('spawn_agent',['checker'],{},'GSD_ROLE: gsd-plan-checker'),event('wait',['checker'],{checker:{status:'completed',message:'## VERIFICATION PASSED'}})],claim:{roles:[{role:'gsd-planner',id:'planner'},{role:'gsd-plan-checker',id:'checker'}]}}}
test('separate dispatched and completed roles with actual checker success pass',()=>{const p=protocol();assert.doesNotThrow(()=>ctl.roleGate(p,'plan'));p.claim.roles[1].id='planner';assert.throws(()=>ctl.roleGate(p,'plan'));});
test('live plan accepts a bound checker receipt without a legacy heading',()=>{
 const p=protocol(),role='gsd-plan-checker';
 const run={runId:'unit-1-plan-live',candidateSha256:'A'.repeat(64)};
 const report='.planning/phases/01-sample/01-PLAN-CHECK.md';
 const plan='.planning/phases/01-sample/01-01-PLAN.md';
 const files={[report]:'B'.repeat(64),[plan]:'C'.repeat(64)};
 const receipt={schema:1,candidate:run.candidateSha256,run:run.runId,role,status:'passed',files};
 const observe=message=>{
  p.nativeRoles={checker:{role,turnId:'child-turn',message}};
  p.roles.at(-1).item.agents_states.checker.message=message;
 };
 observe('GSD_EVIDENCE '+JSON.stringify(receipt));
 assert.throws(()=>ctl.roleGate(p,'plan'),/recognized success/);
 assert.doesNotThrow(()=>ctl.roleGate(p,'plan',{legacyVerdicts:false}));
 assert.equal(ctl.boundRole(p,role,'passed',run,files).id,'checker');
 observe('The plan looks good.');
 assert.throws(()=>ctl.boundRole(p,role,'passed',run,files),/structured role evidence/);
 observe('GSD_EVIDENCE '+JSON.stringify({...receipt,status:'failed'}));
 assert.throws(()=>ctl.boundRole(p,role,'passed',run,files),/identity mismatch/);
});
test('sequential native recheck binds the last host dispatch and preserves prior rejection',()=>{
 const p=protocol(),role='gsd-plan-checker',run={candidateSha256:'A'.repeat(64),runId:'plan-revised'},files={'plan.md':'B'.repeat(64)};
 const receipt='GSD_EVIDENCE '+JSON.stringify({schema:1,candidate:run.candidateSha256,run:run.runId,role,status:'passed',files});
 const at=n=>new Date(1700000000000+n*1000).toISOString();
 p.roles.at(-1).item.agents_states.checker.message='ISSUES FOUND';
 p.roles.push(event('spawn_agent',['recheck'],{},'GSD_ROLE: '+role),event('wait',['recheck'],{recheck:{status:'completed',message:receipt}}));
 p.claim.roles.unshift({role,id:'recheck'});
 p.nativeRoles={checker:{role,turnId:'first',dispatchedAt:at(0),endedAt:at(1),message:'ISSUES FOUND'},
  recheck:{role,turnId:'final',dispatchedAt:at(2),endedAt:at(3),message:receipt}};
 ctl.roleGate(p,'plan',{legacyVerdicts:false});
 assert.equal(ctl.boundRole(p,role,'passed',run,files).id,'recheck');
 p.claim.roles.reverse();
 assert.equal(ctl.boundRole(p,role,'passed',run,files).id,'recheck');
 for(const mutate of [
  q=>q.claim.roles.splice(q.claim.roles.findIndex(x=>x.id==='recheck'),1),
  q=>q.claim.roles.push({id:'recheck',role}),
  q=>q.nativeRoles.recheck.dispatchedAt=at(1),
  q=>delete q.nativeRoles.recheck.dispatchedAt,
  q=>delete q.nativeRoles.recheck,
  q=>{q.nativeRoles.checker.message=receipt;q.nativeRoles.recheck.message='ISSUES FOUND';}
 ]){
  const q=structuredClone(p);mutate(q);assert.throws(()=>ctl.boundRole(q,role,'passed',run,files));
 }
});
test('extra running or UNKNOWN child blocks even human checkpoint',()=>{for(const state of ['running','UNKNOWN']){const p=protocol();p.claim.status='WAITING_HUMAN';p.roles.push(event('spawn_agent',['other'],{other:{status:state}},'GSD_ROLE: gsd-planner'));assert.equal(ctl.activity(p).knownEnded,false);assert.throws(()=>ctl.roleGate(p,'plan'));}});
test('completed then resumed/sent input without terminal resets old completion',()=>{for(const tool of ['resume_agent','send_input','followup_task']){const p=protocol();p.roles.push(event(tool,['checker']));assert.equal(ctl.activity(p).knownEnded,false)}});
test('unknown collaboration protocol/tool fails closed',()=>{for(const e of [{type:'new_collab_event',item:{type:'collab_v2'}},event('unrecognized_tool',[])]){const p=protocol();p.roles.push(e);assert.equal(ctl.activity(p).knownEnded,false)}});
test('completed checker failure cannot be replaced with parent PASS',()=>{const p=protocol();p.claim.status='PASS';p.roles.at(-1).item.agents_states.checker.message='## ISSUES FOUND';assert.throws(()=>ctl.roleGate(p,'plan'));});
test('observed Codex close-out verdicts are recognized without accepting failed verdicts',()=>{
 const roles=[['gsd-code-reviewer','review','Review complete: **clean**. Both files reviewed.'],
  ['gsd-verifier','verify','**Verification complete: passed — 6/6 must-haves verified.**']];
 const evidence={sessionIds:['parent'],roles:roles.flatMap(([role,id,message])=>[
  event('spawn_agent',[id],{},'GSD_ROLE: '+role),
  event('wait',[id],{[id]:{status:'completed',message}})
 ]),claim:{roles:roles.map(([role,id])=>({role,id}))}};
 assert.doesNotThrow(()=>ctl.roleGate(evidence,'closeout'));
 evidence.roles.at(-1).item.agents_states.verify.message='**Verification complete: failed.**';
 assert.throws(()=>ctl.roleGate(evidence,'closeout'));
});
test('role name self-report without actual dispatch rejected',()=>{const p=protocol();p.roles=p.roles.filter(x=>x.item.tool!=='spawn_agent');assert.throws(()=>ctl.roleGate(p,'plan'));});
test('target phase cannot borrow another phase plan or claim',()=>{const s={phases:[{phase_id:'01',scope:'complete',plan_count:0},{phase_id:'02',scope:'complete',plan_count:1}]};assert.throws(()=>ctl.phaseGate(s,{action:'plan',phase:'1'},{phase:'1'}));assert.throws(()=>ctl.phaseGate(s,{action:'plan',phase:'1'},{phase:'2'}))});
test('wrong or empty resume does not mutate waiting ledger',()=>{const l={status:'WAITING_HUMAN',active:null,attempts:[{unitId:'human',outcome:'WAITING_HUMAN',sessionId:'id',localActivityEnded:true,logicalActivityEnded:true}]};const saved=JSON.stringify(l);for(const [u,a] of [[{id:'wrong'},{text:'yes'}],[{id:'human'},{text:'  '}]]){assert.throws(()=>ctl.resumePreflight({},l,u,a));assert.equal(JSON.stringify(l),saved)}});
test('operator response must be outside project even when control root is parent',()=>{const root=path.join(__dirname,'resume-fixture'),project=path.join(root,'project');fs.mkdirSync(project,{recursive:true});const source=path.join(project,'answer.txt');fs.writeFileSync(source,'yes');const l={status:'WAITING_HUMAN',active:null,attempts:[{unitId:'human',outcome:'WAITING_HUMAN',sessionId:'id',localActivityEnded:true,logicalActivityEnded:true}]};try{assert.throws(()=>ctl.resumePreflight({controlRoot:root,projectRoot:project},l,{id:'human'},{text:'yes',source,sha256:ctl.digest(source)}))}finally{fs.unlinkSync(source);fs.rmdirSync(project);fs.rmdirSync(root)}});
test('path prefix sibling and traversal are outside control root',()=>{assert.equal(ctl.inside('D:/x/allowed','D:/x/allowed-other'),false);assert.equal(ctl.inside('D:/x/allowed','D:/x/secret'),false);assert.equal(ctl.inside('D:/x/allowed','D:/x/allowed/run'),true)});
test('event parser refuses malformed/truncated output',()=>{const p=path.join(__dirname,'parser-fixture.jsonl');try{fs.writeFileSync(p,'{"type":"thread.started"');assert.throws(()=>ctl.events(p));}finally{fs.unlinkSync(p)}});
test('role receipt binds current candidate, turn and preserved files',()=>{
 const run={runId:'unit-1-closeout-a',candidateSha256:'A'.repeat(64)};
 const files={'.planning/phases/01-sample/01-REVIEW.md':'B'.repeat(64),'src/value.mjs':'C'.repeat(64)};
 const receipt={schema:1,candidate:run.candidateSha256,run:run.runId,role:'gsd-code-reviewer',status:'clean',files};
 const observed={role:receipt.role,turnId:'child-turn',message:'GSD_EVIDENCE '+JSON.stringify(receipt)};
 const protocol={sessionIds:['parent'],claim:{roles:[{role:receipt.role,id:'independent'}]},nativeRoles:{independent:observed}};
 assert.equal(ctl.boundRole(protocol,receipt.role,'clean',run,files).id,'independent');
 assert.throws(()=>ctl.boundRole(protocol,receipt.role,'clean',{...run,candidateSha256:'D'.repeat(64)},files),/identity mismatch/);
 assert.throws(()=>ctl.boundRole(protocol,receipt.role,'clean',run,{...files,'src/value.mjs':'D'.repeat(64)}),/artifact changed/);
 observed.message='Review complete: clean';
 assert.throws(()=>ctl.boundRole(protocol,receipt.role,'clean',run,files),/structured role evidence/);
});
test('waiting recovery requires the original baseline and unchanged waiting snapshot',()=>{
 const os=require('node:os');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'workflow-wait-'));
 const c={controlRoot:path.join(root,'control'),projectRoot:path.join(root,'project')};
 const attempt={runId:'unit-1-plan-frozen'};
 const dir=path.join(c.controlRoot,'runs',attempt.runId);
 const before=path.join(dir,'before.json'),waiting=path.join(dir,'waiting-files.json');
 fs.mkdirSync(dir,{recursive:true});
 fs.mkdirSync(c.projectRoot);
 try{
  const asset=path.join(c.projectRoot,'keep.txt');
  fs.writeFileSync(asset,'before');
  const special=path.join(c.projectRoot,'__proto__');
  fs.writeFileSync(special,'protected');
  assert.equal(ctl.inventory(c.projectRoot).__proto__,ctl.digest(special));
  const contents=JSON.stringify(ctl.inventory(c.projectRoot));
  fs.writeFileSync(waiting,contents);
  attempt.waitingFilesSha256=ctl.digest(waiting);
  assert.throws(()=>ctl.verifyCheckpoint(c,attempt),/Missing bound before/);
  fs.writeFileSync(before,contents);
  attempt.beforeSha256=ctl.digest(before);
  assert.doesNotThrow(()=>ctl.verifyCheckpoint(c,attempt));
  fs.writeFileSync(before,'{}');
  assert.throws(()=>ctl.verifyCheckpoint(c,attempt),/Changed before/);
  fs.writeFileSync(before,contents);
  fs.writeFileSync(asset,'changed while waiting');
  assert.throws(()=>ctl.verifyCheckpoint(c,attempt),/Project changed while waiting/);
  fs.unlinkSync(waiting);
  assert.throws(()=>ctl.verifyCheckpoint(c,attempt),/waiting-files/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
