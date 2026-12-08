'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const launch=require('../core/launch.cjs'),{digest,atomic,read}=require('../core/files.cjs');
test('process timeouts cannot become zero, infinite or invalid at the OS boundary',()=>{
 for(const n of [0,-1,NaN,Infinity,-Infinity,0.99,2**31,'10',null])assert.throws(()=>launch.timeoutMs(n));
 assert.equal(launch.timeoutMs(1655121.9364),1655121);
});
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'启动 边界-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const control=path.join(root,'control'),project=path.join(root,'project'),runtime=path.join(root,'runtime'),id='unit-1-test-abc';
 const dir=path.join(control,'runs',id);
 for(const d of [dir,project,path.join(runtime,'codex-home')])fs.mkdirSync(d,{recursive:true});
 const pwsh=cp.execFileSync('pwsh.exe',['-NoProfile','-Command','[Environment]::ProcessPath'],{encoding:'utf8'}).trim();
 // The executable in the model slot is Node. No test can invoke a model.
 const host={pwsh,pwshSha256:digest(pwsh),node:process.execPath,nodeSha256:digest(process.execPath),codex:process.execPath,codexSha256:digest(process.execPath),runtime,gitDirectory:root};
 const config=path.join(runtime,'codex-home','config.toml'),prompt=path.join(dir,'prompt.txt');fs.writeFileSync(config,'# TEST_ONLY');fs.writeFileSync(prompt,'TEST_ONLY');
 const c={schema:2,controlRoot:control,stopPath:path.join(control,'STOP'),host};
 const request={unitId:'test',attemptNumber:1,runId:id,candidateSha256:'A'.repeat(64),projectRoot:project,ledgerPath:path.join(control,'ledger.json'),stopPath:c.stopPath,action:'execute',host,limitSeconds:12,deadlineUtc:new Date(Date.now()+30000).toISOString(),promptPath:prompt,promptSha256:digest(prompt),scopedProfile:{file:config,sha256:digest(config)},roleRemaining:4,checkArgs:[]};
 atomic(path.join(dir,'request.json'),request);
 const a={runId:id,number:1,candidateSha256:request.candidateSha256,wallLimitSeconds:20,requestSha256:digest(path.join(dir,'request.json'))};
 atomic(request.ledgerPath,{status:'RUNNING',active:a,limits:{}});return {c,a,dir,request,config};
}
test('actual Windows preflight failure has a bound child-free receipt and cannot launch twice',{skip:process.platform!=='win32'},t=>{
 const {c,a,dir,request,config}=fixture(t);fs.appendFileSync(config,'drift');
 const res=launch.invoke(c,a,dir,request,20000,performance.now());
 assert.equal(res.notStarted.host,'EXITED');assert.equal(res.notStarted.model,'NOT_STARTED');
 assert(!fs.existsSync(path.join(dir,'process-result.json')));
 assert.throws(()=>launch.invoke(c,a,dir,request,20000,performance.now()),{code:'EEXIST'});
 const proof=path.join(dir,'launch-decision.json'),original=read(proof);
 for(const wrong of [{run:'other'},{candidate:'B'.repeat(64)},{requestSha256:'different'},{hostPid:0},{pwshSha256:'other'},{hostExit:0}]){
  atomic(proof,{...original,...wrong});assert.throws(()=>launch.verifyDecision(c,a,dir));
 }
 atomic(proof,original);assert.equal(launch.verifyDecision(c,a,dir).host,'EXITED');
});
test('controller can attest a reserved STOP before any host creation',{skip:process.platform!=='win32'},t=>{
 const {c,a,dir,request}=fixture(t);fs.writeFileSync(c.stopPath,'stop');
 const res=launch.invoke(c,a,dir,request,15000,performance.now());
 assert.equal(res.notStarted.host,'NOT_STARTED');assert.equal(res.notStarted.model,'NOT_STARTED');
 assert(!fs.existsSync(path.join(dir,'model-launch.claim')));
});
test('real local process exit without a logical receipt cannot prove non-start',{skip:process.platform!=='win32'},t=>{
 const {c,a,dir,request}=fixture(t);
 const result=launch.invoke(c,a,dir,request,20000,performance.now());
 assert(!result.notStarted);const proof=read(path.join(dir,'process-result.json'));
 assert(proof.pid>0&&proof.observedProcessTreeEnded&&proof.exitCode!==0);
 assert.throws(()=>launch.verifyDecision(c,a,dir));
});
test('failed final receipt persistence after a real start fails closed',{skip:process.platform!=='win32'},t=>{
 const {c,a,dir,request}=fixture(t);
 fs.mkdirSync(path.join(dir,'process-result.json'));
 const outcome=launch.invoke(c,a,dir,request,20000,performance.now());
 assert(!outcome.notStarted&&outcome.result.status!==0);
 assert(read(path.join(dir,'journal.json')).pid>0);
 assert.throws(()=>launch.verifyDecision(c,a,dir));
});
