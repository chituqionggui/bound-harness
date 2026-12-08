'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const ctl=require('../workflow.cjs');
const phase=()=>({phase_id:'01',dir:'01-sample',scope:'complete',complete:true,plan_count:1,summary_count:1,verification:{status:'passed'},plans:[{id:'01-01',file:'01-01-PLAN.md',superseded:false,scope:'complete',hasSummary:true,tasks:[{status:'done',provenance:'task_scoped',agreement:'agreed'}]}]});
const gate=p=>ctl.phaseGate({phases:[p]},{action:'execute',phase:'1'},{phase:'01'});
test('A T03 standard single plan passes and planning does not require implementation',()=>{
 assert.doesNotThrow(()=>gate(phase()));const p=phase();p.complete=false;p.summary_count=0;p.verification.status='missing';p.plans[0].hasSummary=false;p.plans[0].tasks=[];
 assert.doesNotThrow(()=>ctl.phaseGate({phases:[p]},{action:'plan',phase:'1'},{phase:'1'}));
});
for(const [label,edit] of [
 ['T01 multi plan missing summary',p=>{p.plan_count=2;p.plans.push({...p.plans[0],id:'01-02',file:'01-02-PLAN.md',hasSummary:false})}],
 ['T02 empty passed set',p=>{p.plans=[];p.plan_count=0}],
 ['T04 mixed superseded layout',p=>{p.plans.push({...p.plans[0],superseded:true})}],
 ['T05 superseded drift',p=>p.plans[0].superseded=true],
 ['mismatched plan filename',p=>p.plans[0].file='01-02-PLAN.md'],
 ['missing SUMMARY',p=>p.plans[0].hasSummary=false],
 ['SUMMARY without native task evidence',p=>p.plans[0].tasks[0].status='unknown'],
 ['native incomplete phase',p=>p.complete=false]
])test('A rejects '+label,()=>{const p=phase();edit(p);assert.throws(()=>gate(p));});
const b={spec:{path:'.planning/REQUIREMENTS.md'},inputHashes:{},writePaths:['src','tests']},unit={action:'execute',phase:'1',phaseDirectory:'01-sample'};
test('B T06 other phase and approved REQUIREMENTS are protected',()=>{
 for(const file of ['.planning/phases/02-other/02-01-PLAN.md','.planning/REQUIREMENTS.md','.planning/PROJECT.md','.planning/phases/01-sample/01-01-PLAN.md'])assert.throws(()=>ctl.verifyScope(b,unit,{[file]:'old'},{[file]:'new'}));
});
test('B T07 current artifacts and necessary Core state pass; resume uses same action matrix',()=>{
 for(const file of ['.planning/phases/01-sample/01-01-SUMMARY.md','.planning/phases/01-sample/01-VERIFICATION.md','.planning/STATE.md','.planning/state.json','.planning/ROADMAP.md','.planning/milestone.lock'])assert.doesNotThrow(()=>ctl.verifyScope(b,unit,{}, {[file]:'new'}));
 assert.doesNotThrow(()=>ctl.verifyScope(b,{...unit,action:'plan'},{},{'.planning/phases/01-sample/01-01-PLAN.md':'new'}));
 assert.throws(()=>ctl.verifyScope(b,{...unit,action:'plan'},{},{'.planning/phases/01-sample/01-01-SUMMARY.md':'new'}));
 assert.doesNotThrow(()=>ctl.verifyScope(b,{...unit,action:'discuss'},{},{'.planning/phases/01-sample/01-CONTEXT.md':'new'}));
 assert.throws(()=>ctl.verifyScope(b,unit,{},{'.planning/phases/01-sample/01-CONTEXT.md':'new'}));
});
test('B T08 explicit protected hashes override legitimate planning outputs and writable paths',()=>{
 const file='.planning/STATE.md';assert.throws(()=>ctl.verifyScope({...b,inputHashes:{[file]:'old'}},unit,{[file]:'old'},{[file]:'new'}));
 assert.throws(()=>ctl.verifyScope({...b,protectedInputs:['tests/fixture.json']},unit,{'tests/fixture.json':'old'},{'tests/fixture.json':'new'}));
});
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const acceptance=require('../runtime/acceptance.cjs');
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ae-fixture-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const project=path.join(root,'project'),control=path.join(root,'control');fs.mkdirSync(project);fs.mkdirSync(control);
 const put=(file,text)=>{const target=path.join(project,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,text);return ctl.digest(target)};
 put('src/value.cjs','module.exports=0;');
 const expected=put('tests/expected.json','1');
 const entry=put('tests/acceptance.cjs',"const test=require('node:test'),assert=require('node:assert/strict');const expected=require('./expected.json');test('value contract',()=>assert.equal(require('../src/value.cjs'),expected));");
 const spec=put('.planning/REQUIREMENTS.md','approved requirement'),keep=put('KEEP.txt','keep');
 fs.writeFileSync(path.join(control,'authority.md'),'Authorized non-business fixture.');
 const config={schema:1,projectRoot:project,controlRoot:control,approvalSource:'authority.md',approvalSourceSha256:ctl.digest(path.join(control,'authority.md')),
  spec:{path:'.planning/REQUIREMENTS.md',sha256:spec},inputHashes:{'KEEP.txt':keep},protectedInputs:['KEEP.txt'],
  host:{runtime:path.join(root,'runtime'),gitDirectory:root,...Object.fromEntries(['node','pwsh','codex'].flatMap(key=>[[key,process.execPath],[key+'Sha256',ctl.digest(process.execPath)]]))},
  remote:false,publish:false,writePaths:['src','tests'],checkArgs:['--test','tests/acceptance.cjs'],
  acceptance:{schema:1,dependencyMode:'explicit-reviewed',assets:{'tests/acceptance.cjs':entry,'tests/expected.json':expected},dependencies:{'tests/acceptance.cjs':{assets:['tests/expected.json'],implementation:['src/value.cjs']}},cases:['value contract']},
  units:[{id:'plan',phase:'1',action:'plan'},{id:'execute',phase:'1',action:'execute'}]};
 const batch=path.join(control,'batch.json');const save=()=>fs.writeFileSync(batch,JSON.stringify(config));save();
 return {root,project,control,put,config,batch,save};
}
test('B protectedInputs alone is explicitly refused before approval',t=>{
 const f=fixture(t);delete f.config.inputHashes;f.save();assert.throws(()=>ctl.loadConfig(f.batch),/protectedInputs/);
 f.config.inputHashes={'KEEP.txt':ctl.digest(path.join(f.project,'KEEP.txt'))};f.save();const c=ctl.loadConfig(f.batch);f.put('KEEP.txt','drift');assert.throws(()=>ctl.verifyInputs(c),/Approved input changed/);
});
test('C T09 changing only expected turns wrong implementation green but approval still rejects it',t=>{
 const f=fixture(t),c=ctl.loadConfig(f.batch),env={...process.env};delete env.NODE_TEST_CONTEXT;
 const run=()=>cp.spawnSync(process.execPath,['--test','--test-reporter=tap','tests/acceptance.cjs'],{cwd:f.project,encoding:'utf8',env});
 assert.equal(run().status,1);f.put('tests/expected.json','0');assert.equal(run().status,0);
 assert.throws(()=>ctl.verifyInputs(c),/Approved input changed: tests\/expected.json/);
 assert.throws(()=>ctl.verifyScope(c,{action:'execute',phase:'1',phaseDirectory:'01-sample'},{'tests/expected.json':'old'},{'tests/expected.json':'new'}),/Approved input changed/);
});
test('C T10 development tests and implementation may change without weakening approved assets',t=>{
 const f=fixture(t),c=ctl.loadConfig(f.batch);f.put('src/value.cjs','module.exports=1;');f.put('tests/development.cjs','// new development test');
 assert.doesNotThrow(()=>ctl.verifyInputs(c));assert.doesNotThrow(()=>ctl.verifyScope(c,{action:'execute',phase:'1',phaseDirectory:'01-sample'},{'src/value.cjs':'old'},{'src/value.cjs':'new','tests/development.cjs':'new'}));
 const env={...process.env};delete env.NODE_TEST_CONTEXT;const result=cp.spawnSync(process.execPath,['--test','--test-reporter=tap','tests/acceptance.cjs'],{cwd:f.project,encoding:'utf8',env});
 assert.equal(result.status,0);assert.equal(acceptance.verifyTap(result.stdout,c.acceptance).pass,1);
 assert.throws(()=>acceptance.verifyTap('',c.acceptance));assert.throws(()=>acceptance.verifyTap(result.stdout,{cases:['never executed']}));
 assert.throws(()=>acceptance.verifyTap(result.stdout.replace('# skipped 0','# skipped 1'),c.acceptance));
});
test('C incomplete and dynamic verdict dependency manifests are refused',t=>{
 const f=fixture(t);delete f.config.acceptance.assets['tests/expected.json'];f.save();assert.throws(()=>ctl.loadConfig(f.batch),/dependency/);
});
function cli(command,batch){const saved=process.argv;try{process.argv=[...saved.slice(0,2),command,batch];return require('./legacy-fixture.cjs').dispatch(ctl)}finally{process.argv=saved}}
function approveFixture(f){
 const core='.codex/gsd-core/bin/gsd-tools.cjs',sha=f.put(core,'// fixture core'),vendor=require('../vendor/lock.json');
 fs.writeFileSync(path.join(f.control,'core-installation.json'),JSON.stringify({kind:'CLEAN_CORE_INSTALL',projectRoot:f.project,coreVersion:vendor.coreVersion,archiveSha256:vendor.artifactSha256,files:[{path:core,sha256:sha}]}));
 cli('approve',f.batch);
}
test('D T11 status diagnoses drift read-only while execution continues to reject it',t=>{
 const f=fixture(t);approveFixture(f);const ledger=path.join(f.control,'ledger.json'),before=fs.readFileSync(ledger);f.put('.planning/REQUIREMENTS.md','changed requirement');
 const state=cli('status',f.batch);assert.equal(state.status,'READY');assert.equal(state.diagnostic.inputsValid,false);assert.match(state.diagnostic.issues[0],/Approved input changed/);assert.equal(state.diagnostic.executionAllowed,false);assert.deepEqual(fs.readFileSync(ledger),before);assert.throws(()=>cli('run',f.batch),/Approved input changed/);
});
test('D T12 unsafe control roots, ledger paths, forged identity and format are refused',t=>{
 const f=fixture(t);approveFixture(f);const original=JSON.stringify(f.config),ledger=path.join(f.control,'ledger.json'),record=fs.readFileSync(ledger);
 for(const edit of [c=>c.controlRoot=c.projectRoot,c=>c.ledgerPath=path.join(f.root,'forged.json')]){edit(f.config);f.save();assert.throws(()=>cli('status',f.batch));Object.assign(f.config,JSON.parse(original));delete f.config.ledgerPath;f.save();}
 const value=JSON.parse(record);value.batchId='forged';fs.writeFileSync(ledger,JSON.stringify(value));assert.throws(()=>cli('status',f.batch),/Untrusted/);
 fs.writeFileSync(ledger,'[]');assert.throws(()=>cli('status',f.batch));fs.writeFileSync(ledger,record);
});
test('review C regression rejects escaped require and incomplete hidden fixture binding',t=>{
 const f=fixture(t);const file='tests/acceptance.cjs';const sha=f.put(file,"const test=require('node:test');const assert=require('node:assert/strict');const actual=require('../src/value.cjs');const disk=requ\\u0069re('node:fs');test('value contract',()=>assert.equal(actual,JSON.parse(disk.readFileSync('tests/expected.json','utf8'))));");
 f.config.acceptance.assets={[file]:sha};f.config.acceptance.dependencies={[file]:{assets:[],implementation:['src/value.cjs']}};f.save();assert.throws(()=>ctl.loadConfig(f.batch),/Unsupported dynamic/);
});
test('review D regression rejects READY over preserved unknown activity',t=>{
 const f=fixture(t);approveFixture(f);const file=path.join(f.control,'ledger.json'),value=JSON.parse(fs.readFileSync(file)),runId='unit-1-plan-probe',root=path.join(f.control,'runs',runId);fs.mkdirSync(root,{recursive:true});
 const request={runId,projectRoot:f.project,ledgerPath:file,authorizationSha256:f.config.approvalSourceSha256};fs.writeFileSync(path.join(root,'request.json'),JSON.stringify(request));
 const attempt={number:1,unitId:'plan',runId,requestSha256:ctl.digest(path.join(root,'request.json')),ended:new Date().toISOString(),outcome:'BLOCKED',status:'BLOCKED',localActivityEnded:false,logicalActivityEnded:false,wallSeconds:1};
 fs.writeFileSync(path.join(root,'unit-result.json'),JSON.stringify(attempt));value.attempts=[attempt];value.callsUsed=1;value.wallSecondsUsed=1;value.status='READY';value.active=null;fs.writeFileSync(file,JSON.stringify(value));assert.throws(()=>cli('status',f.batch),/Diagnostic activity/);
});
test('review A-B regression matrix follows actual single native plan number',()=>{
 const p=phase();p.plans[0].id='01-02';p.plans[0].file='01-02-PLAN.md';assert.doesNotThrow(()=>ctl.activePlans(p));
 assert.doesNotThrow(()=>ctl.verifyScope(b,{...unit,planId:p.plans[0].id},{},{'.planning/phases/01-sample/01-02-SUMMARY.md':'new'}));
 assert.throws(()=>ctl.verifyScope(b,{...unit,planId:p.plans[0].id},{},{'.planning/phases/01-sample/01-01-SUMMARY.md':'new'}));
});
test('review D2 regression rejects RUNNING over an already ended result',t=>{
 const f=fixture(t);approveFixture(f);const file=path.join(f.control,'ledger.json'),value=JSON.parse(fs.readFileSync(file)),runId='unit-1-plan-ended',root=path.join(f.control,'runs',runId);fs.mkdirSync(root,{recursive:true});
 const request={runId,projectRoot:f.project,ledgerPath:file,authorizationSha256:f.config.approvalSourceSha256};fs.writeFileSync(path.join(root,'request.json'),JSON.stringify(request));
 const attempt={number:1,unitId:'plan',runId,requestSha256:ctl.digest(path.join(root,'request.json')),ended:new Date().toISOString(),outcome:'BLOCKED',status:'BLOCKED',localActivityEnded:true,logicalActivityEnded:true,wallSeconds:1};fs.writeFileSync(path.join(root,'unit-result.json'),JSON.stringify(attempt));
 value.attempts=[attempt];value.callsUsed=1;value.wallSecondsUsed=1;value.active={runId};
 for(const status of ['RUNNING','UNKNOWN_ACTIVITY']){value.status=status;fs.writeFileSync(file,JSON.stringify(value));assert.throws(()=>cli('status',f.batch),/Diagnostic active state/);}
});
function cancellationFixture(t,edit=()=>{}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'workflow-cancel-')),project=path.join(root,'project'),runtime=path.join(root,'runtime'),day=new Date().toISOString().slice(0,10),dir=path.join(runtime,'codex-home','sessions',...day.split('-'));
 fs.mkdirSync(project);fs.mkdirSync(dir,{recursive:true});t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const parent='aaaaaaaa-1111-4111-8111-111111111111',child='bbbbbbbb-2222-4222-8222-222222222222',at=n=>day+'T00:00:0'+n+'.000Z';
 const started={type:'SubAgentActivity',kind:'started',agent_thread_id:child,agent_path:'/root/planner'};
 const p=[{payload:{id:parent,cwd:project}},{timestamp:at(0),payload:{type:'task_started'}},{type:'event_msg',timestamp:at(1),payload:{item:started}},{type:'event_msg',timestamp:at(3),payload:{item:{...started,kind:'interrupted'}}},{timestamp:at(5),payload:{type:'task_complete'}}];
 const c=[{payload:{id:child,cwd:project,source:{subagent:{thread_spawn:{parent_thread_id:parent,agent_path:'/root/planner',agent_role:'gsd-planner'}}}}},{timestamp:at(2),payload:{type:'task_started',turn_id:'cancelled-turn'}},{timestamp:at(4),payload:{type:'turn_aborted',reason:'interrupted',turn_id:'cancelled-turn'}}];
 edit(p,c);for(const [id,rows]of[[parent,p],[child,c]])fs.writeFileSync(path.join(dir,'fixture-'+id+'.jsonl'),rows.map(JSON.stringify).join('\n'));
 const protocol={sessionIds:[parent],turnCompleted:true,roles:[],claim:{status:'WAITING_HUMAN',roles:[{id:'/root/planner',role:'gsd-planner'}]}};
 ctl.attachNativeRoles({projectRoot:project,host:{runtime}},protocol,at(0),at(0));return protocol;
}
test('integration regression paired native abort is terminal cancellation, never a successful role',t=>{
 const p=cancellationFixture(t);assert.equal(ctl.activity(p).knownEnded,true);assert.equal(p.nativeTerminations[0].status,'cancelled');assert.deepEqual(p.nativeRoles,{});assert.throws(()=>ctl.roleGate(p,'plan'));assert.throws(()=>ctl.boundRole(p,'gsd-planner','passed',{runId:'x'},{}));
});
for(const [name,edit] of [
 ['one-sided child abort',p=>p.splice(3,1)],
 ['one-sided parent interrupt',(_p,c)=>c.pop()],
 ['wrong abort reason',(_p,c)=>c[2].payload.reason='unknown'],
 ['wrong abort turn',(_p,c)=>c[2].payload.turn_id='other-turn'],
 ['child restarted after abort',(_p,c)=>c.push({timestamp:c[2].timestamp,payload:{type:'task_started'}})],
 ['parent interacted after interrupt',p=>p.splice(4,0,{...p[3],payload:{item:{...p[3].payload.item,kind:'interacted'}}})],
 ['abort before dispatch',(_p,c)=>c[2].timestamp='2000-01-01T00:00:00Z']
])test('integration regression keeps unknown '+name,t=>assert.equal(ctl.activity(cancellationFixture(t,edit)).knownEnded,false));
test('native Core plan pre-hook PATTERNS is permitted only for current unprotected phase',()=>{
 const file='.planning/phases/01-sample/01-PATTERNS.md',u={...unit,action:'plan'};
 assert.doesNotThrow(()=>ctl.verifyScope(b,u,{}, {[file]:'new'}));
 assert.throws(()=>ctl.verifyScope(b,u,{}, {'.planning/phases/02-other/02-PATTERNS.md':'new'}));
 assert.throws(()=>ctl.verifyScope({...b,inputHashes:{[file]:'old'}},u,{[file]:'old'}, {[file]:'new'}),/Approved input changed/);
 assert.throws(()=>ctl.verifyScope(b,{...u,action:'execute'}, {}, {[file]:'new'}));
});
for(const suffix of ['UI-REVIEW.md','REVIEW-DISPOSITION.md'])test('fixed Core execute hook permits only current unprotected '+suffix,()=>{
 const file='.planning/phases/01-sample/01-'+suffix;
 assert.doesNotThrow(()=>ctl.verifyScope(b,unit,{}, {[file]:'new'}));
 assert.throws(()=>ctl.verifyScope(b,unit,{}, {['.planning/phases/02-other/02-'+suffix]:'new'}));
 assert.throws(()=>ctl.verifyScope({...b,inputHashes:{[file]:'old'}},unit,{[file]:'old'}, {[file]:'new'}));
 assert.throws(()=>ctl.verifyScope(b,{...unit,action:'plan'},{}, {[file]:'new'}));
});
test('fixed Core runtime artifacts require explicit exact approval and original execute action',()=>{
 const paths=['.gsd/.gitignore','.gsd/dispatch-isolation-sentinel.json'];const c={...b,nativeRuntimePaths:paths};
 for(const file of paths){assert.doesNotThrow(()=>ctl.verifyScope(c,unit,{}, {[file]:'new'}));assert.throws(()=>ctl.verifyScope(b,unit,{}, {[file]:'new'}));assert.throws(()=>ctl.verifyScope(c,{...unit,action:'plan'},{}, {[file]:'new'}));assert.throws(()=>ctl.verifyScope({...c,inputHashes:{[file]:'old'}},unit,{[file]:'old'}, {[file]:'new'}));}
 assert.throws(()=>ctl.verifyScope(c,unit,{}, {'.gsd/other.json':'new'}));
});
