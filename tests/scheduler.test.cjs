'use strict';
const {checkPlanTasks}=require('../core/plan-checkpoint.cjs');
require('node:test')('checkpoint binds task outputs and host verification before review',()=>{
 const a=require('node:assert/strict');
 const plan='---\nsummary_before_commit: true\nreview_after_commit: true\n---\n<task type="auto"><files>src/a</files><action>Implement A</action><verify><ownership>HOST CONTROLLER ONLY</ownership><automated>host check</automated><fails_when>nonzero</fails_when></verify><done>Handoff</done></task>';
 a.doesNotThrow(()=>checkPlanTasks(plan,['src/a']));
 const host={mode:'HOST_GIT_CHECKPOINT_V1',when:'after_READY_TO_COMMIT_before_commit',files:['src/a'],caseIds:['example']};
 const managed=plan.replace('HOST CONTROLLER ONLY','EXECUTOR DEVELOPMENT SELF-CHECK')+'<host_checkpoint>'+JSON.stringify(host)+'</host_checkpoint>';
 a.doesNotThrow(()=>checkPlanTasks(managed,['src/a'],['example']));
 a.throws(()=>checkPlanTasks(managed,['src/a'],['unapproved']));
 a.throws(()=>checkPlanTasks(managed.replace('EXECUTOR DEVELOPMENT SELF-CHECK','HOST CONTROLLER ONLY'),['src/a'],['example']));
 for(const change of [plan.replace('src/a','src/b'),plan.replace('HOST CONTROLLER ONLY','executor'),plan.replace('review_after_commit: true','review_after_commit: false'),plan.replace('</files>','</files><files>src/b</files>')])
  a.throws(()=>checkPlanTasks(change,['src/a']));
});
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const scheduler=require('../core/scheduler.cjs'),ctl=require('../workflow.cjs');
function units(){return [{id:'finish',action:'execute',phase:'1',planId:'01-02',outputs:['b']},{id:'plan',action:'plan',phase:'1',plans:['01-01','01-02']},{id:'start',action:'execute',phase:'1',planId:'01-01',outputs:['a']}]}
test('explicit GSD serial waves reject cycles, missing dependencies, wrong plan order and incomplete outputs',()=>{
 const c={units:units(),writePaths:['a','b']},sorted=scheduler.ordered(c);
 assert.deepEqual(sorted.map(u=>u.id),['plan','start','finish']);
 assert.throws(()=>scheduler.dependencies(sorted[2],{attempts:[{unitId:'plan',outcome:'PASS'}]}),/predecessor/);
 c.units[1].dependsOn=['finish'];assert.throws(()=>scheduler.ordered(c),/cycle/);
 const p={phase_id:'01',dir:'01-demo',scope:'complete',plan_count:2,summary_count:1,verification:{status:'passed'},plans:['01-01','01-02'].map((id,i)=>({id,file:id+'-PLAN.md',superseded:false,scope:'complete',wave:i+1,dependsOn:i?['01-01']:[],tasks:[{status:'done',provenance:'task_scoped',agreement:'agreed'}],hasSummary:i===0}))};
 const gate=u=>ctl.phaseGate({phases:[p]},u,{phase:'1'});
 p.verification.status='pending';assert.doesNotThrow(()=>gate(sorted[1]));p.verification.status='passed';assert.throws(()=>gate(sorted[2]));
 p.plans[1].hasSummary=true;assert.throws(()=>gate(sorted[1]));
 p.summary_count=2;p.complete=true;assert.doesNotThrow(()=>gate(sorted[2]));
 p.plans[1].wave=1;assert.throws(()=>gate(sorted[2]),/wave/);
});
test('a competing process cannot acquire the same Windows SQLite reservation; next holder can after release',t=>{
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'owner-test-'));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const c={projectRoot:path.join(base,'p')},code="require(process.argv[1]).ownership(JSON.parse(process.argv[2]),()=>process.stdout.write('claimed'))";
 const claim=()=>cp.spawnSync(process.execPath,['-e',code,require.resolve('../core/scheduler.cjs'),JSON.stringify(c)],{encoding:'utf8',windowsHide:true});
 scheduler.ownership(c,()=>{const r=claim();assert.notEqual(r.status,0);assert.match(r.stderr,/locked/);assert.equal(r.stdout,'')});
 assert.equal(claim().stdout,'claimed');
});
test('intermediate wave needs fresh independently bound reports for every changed output; phase stays open',()=>{
 const dir='01-demo',id='01-01',prefix='.planning/phases/'+dir+'/'+id,summary=prefix+'-SUMMARY.md';
 const before={'a':'old'},after={'a':'new',[prefix+'-PLAN.md']:'plan',[summary]:'summary',[prefix+'-CHECKER-NOTES.md']:'review',[prefix+'-VERIFIER-NOTES.md']:'verify'};
 const run={runId:'unit-1-test',candidateSha256:'TEST_ONLY'},unit={action:'execute',wave:1,planId:id,plans:['01-01','01-02']},phase={dir};
 const protocol={claim:{roles:[]},sessionIds:['parent'],nativeRoles:{}};
 for(const [role,status,report] of [['gsd-code-reviewer','clean','-CHECKER-NOTES.md'],['gsd-verifier','passed','-VERIFIER-NOTES.md']]){
  const files=Object.fromEntries(['a',prefix+'-PLAN.md',summary,prefix+report].map(p=>[p,after[p]]));
  const receipt={schema:1,candidate:'TEST_ONLY',run:run.runId,role,status,files};
  protocol.claim.roles.push({role,id:role});protocol.nativeRoles[role]={role,turnId:'test-'+role,message:'GSD_EVIDENCE '+JSON.stringify(receipt)};
 }
 const validate=()=>ctl.waveReceipts(phase,unit,summary,before,after,protocol,run);
 assert.equal(validate().phaseComplete,false);
 const reviewer=protocol.nativeRoles['gsd-code-reviewer'];const stale=JSON.parse(reviewer.message.slice(13));delete stale.files.a;
 reviewer.message='GSD_EVIDENCE '+JSON.stringify(stale);assert.throws(validate);
});

test('single and multi-plan schedules cannot enlarge approved file scopes',()=>{
 const single={writePaths:['a'],units:[{id:'p',action:'plan',phase:'1'},{id:'e',action:'execute',phase:'1',outputs:['b']}]};
 assert.throws(()=>scheduler.ordered(single),/scope/);
 const c={units:units(),writePaths:['a','b']};
 const p={phase_id:'01',dir:'01-demo',scope:'complete',plan_count:2,plans:['01-01','01-02'].map((id,i)=>({id,file:id+'-PLAN.md',superseded:false,scope:'complete',wave:i+1,dependsOn:[],plannedFiles:[i?'b':'a']}))};
 const u=c.units.find(u=>u.action==='plan');assert.doesNotThrow(()=>ctl.verifyDeclaredOutputs(c,p,u));
 p.plans[1].plannedFiles=['a','b'];assert.throws(()=>ctl.verifyDeclaredOutputs(c,p,u),/differ/);
});
test('serial Git commits use the selected wave files and require explicit authority before planning',()=>{
 const waveUnits=scheduler.ordered({units:units(),writePaths:['a','b'],localGit:{byPlan:true}});
 const c={schema:2,units:waveUnits,allowLocalCommit:false};
 assert.throws(()=>ctl.executionGitPreflight(c),/approved local Git/);
 assert.equal(ctl.executionGitPreflight({...c,verificationOnly:true}),null);
 assert.throws(()=>scheduler.ordered({units:units(),writePaths:['a','b'],localGit:{plan:'01-01',files:['a','b']}}),/per-plan Git/);
 const scoped={...c,allowLocalCommit:true,localGit:{byPlan:true,files:['a','b']}};
 assert.deepEqual(ctl.gitScopeForUnit(scoped,waveUnits[1]).localGit.files,['a']);
 assert.deepEqual(ctl.gitScopeForUnit(scoped,waveUnits[2]).localGit.files,['b']);
 assert.equal(ctl.gitScopeForUnit(scoped,waveUnits[2]).localGit.plan,'01-02');
 assert.deepEqual(scoped.localGit.files,['a','b']);
});

test('intermediate and final prompts match enforced report and source boundaries',()=>{
 const c={spec:{path:'requirements.md',sha256:'fixture'},limits:{repairRounds:1},host:{},writePaths:['src/a','src/b']};
 const wave={id:'first',action:'execute',phase:'1',phaseDirectory:'01-demo',plans:['01-01','01-02'],planId:'01-01',outputs:['src/a'],wave:1};
 const mid=ctl.prompt(c,wave,undefined,undefined,'run-mid',true);
 assert.match(mid,/reviewer writes only 01-01-CHECKER-NOTES.md/);
 assert.doesNotMatch(mid,/Reviewer writes the native NN-REVIEW.md|Verifier binds its native NN-VERIFICATION.md/);
 const end=ctl.prompt(c,{...wave,wave:2,planId:'01-02'},undefined,undefined,'run-end',true);
 assert.match(end,/Reviewer writes the native NN-REVIEW.md/);
 assert.match(end,/Verifier binds its native NN-VERIFICATION.md/);
 assert.doesNotThrow(()=>ctl.verifyScope(c,wave,{}, {'src/a':'one'}));
 for(const f of ['src/b','src/a/child','.planning/phases/01-demo/01-REVIEW.md','.planning/phases/01-demo/01-VERIFICATION.md']){
  assert.throws(()=>ctl.verifyScope(c,wave,{}, {[f]:'unexpected'}),/Out-of-scope/);
 }
});

test('both Git wave stages enforce source, summary, native recording and report boundaries',()=>{
 const ids=['01-01','01-02'],src=['src/a','src/b'],prefix='.planning/phases/01-demo/';
 const native='.gsd/dispatch-isolation-sentinel.json';
 const c={writePaths:src,nativeRuntimePaths:[native]};
 for(const [i,id] of ids.entries()){
  const wave={action:'execute',phase:'01',phaseDirectory:'01-demo',planId:id,plans:ids,wave:i+1,outputs:[src[i]]};
  const review=prefix+(i?'01-REVIEW.md':id+'-CHECKER-NOTES.md');
  const verifier=prefix+(i?'01-VERIFICATION.md':id+'-VERIFIER-NOTES.md');
  const summary=prefix+id+'-SUMMARY.md', files=(stage,f)=>ctl.verifyScope(c,{...wave,gitStage:stage},{},{[f]:'changed'});
  for(const f of [src[i],summary,native])assert.doesNotThrow(()=>files('implementation',f));
  for(const f of [src[1-i],review,verifier,prefix+'01-REVIEW.md'])assert.throws(()=>files('implementation',f));
  for(const f of [review,verifier])assert.doesNotThrow(()=>files('closeout',f));
  for(const f of [...src,summary,native,prefix+ids[1-i]+'-SUMMARY.md'])assert.throws(()=>files('closeout',f));
 }
});
