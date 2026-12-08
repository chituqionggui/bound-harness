'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process');
const {digest,inventory,hash}=require('../core/files.cjs');
const tx=require('../core/transaction.cjs');
function setup(t){
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'升级 空格-'));
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const source=path.join(base,'formal'),projectRoot=path.join(base,'work'),controlRoot=path.join(base,'control');
 fs.mkdirSync(source);fs.mkdirSync(controlRoot);
 fs.writeFileSync(path.join(source,'a.txt'),'owner draft');
 fs.writeFileSync(path.join(source,'keep.txt'),'keep');
 const c={schema:2,configFile:path.join(controlRoot,'batch'),approvalSource:path.join(controlRoot,'scope'),projectRoot,controlRoot,
 host:{runtime:path.join(base,'runtime'),pwsh:process.env.PWSH||'pwsh.exe'},configSha256:'TEST_ONLY',candidateSha256:'candidate',writePaths:['a.txt','b.txt'],units:[{id:'change'}],
 transaction:{sourceRoot:source,baseline:inventory(source),promotePaths:['a.txt','b.txt']}};
 tx.open(c);
 fs.writeFileSync(path.join(projectRoot,'a.txt'),'new');fs.writeFileSync(path.join(projectRoot,'b.txt'),'added');
 const dir=path.join(controlRoot,'runs/unit-test');fs.mkdirSync(dir,{recursive:true});
 const af=path.join(dir,'artifacts.json');fs.writeFileSync(af,JSON.stringify(inventory(projectRoot)));
 const ledger={batchId:'TEST_ONLY',status:'AWAITING_ACCEPTANCE',attempts:[{runId:'unit-test',unitId:'change',candidateSha256:'candidate',outcome:'PASS',artifactsSha256:digest(af),localActivityEnded:true,logicalActivityEnded:true}]};
 return {base,c,source,ledger};
}
test('Windows checked moves resume partially promoted files without replacing user data',t=>{
 const {c,source,ledger}=setup(t);
 tx.prepare(c,ledger);
 let checks=0;
 assert.throws(()=>tx.promote(c,ledger,()=>{if(++checks===2)throw Error('TEST_ONLY injected interruption')}),/injected/);
 assert.equal(fs.readFileSync(path.join(source,'a.txt'),'utf8'),'new');assert.equal(fs.existsSync(path.join(source,'b.txt')),false);
 assert.equal(fs.readFileSync(path.join(c.controlRoot,'transaction/old-0'),'utf8'),'owner draft');
 const r=tx.promote(c,ledger,()=>{});assert.equal(r.files,2);assert.equal(r.business,'AWAITING_ACCEPTANCE');
 assert.equal(fs.readFileSync(path.join(source,'b.txt'),'utf8'),'added');assert.equal(tx.promote(c,ledger,()=>{}).files,2);
});
test('unverified work, drift and unknown files block transaction promotion',t=>{
 const {c,source,ledger}=setup(t);
 assert.throws(()=>tx.prepare(c,{...ledger,status:'BLOCKED'}),/completion/);
 tx.prepare(c,ledger);
 fs.writeFileSync(path.join(source,'external.txt'),'owner');
 assert.throws(()=>tx.promote(c,ledger,()=>{}),/drift/);
 assert.equal(fs.readFileSync(path.join(source,'a.txt'),'utf8'),'owner draft');
 fs.writeFileSync(path.join(c.projectRoot,'a.txt'),'changed');
 assert.throws(()=>tx.promote(c,ledger,()=>{}),/workspace bytes changed/);
});
test('hardlinked input refuses workspace creation',t=>{
 const {c,source,base}=setup(t);
 fs.linkSync(path.join(source,'keep.txt'),path.join(base,'shared'));
 assert.throws(()=>tx.open({...c,projectRoot:path.join(base,'another')}),/Linked project/);
});
