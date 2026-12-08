'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {assemble}=require('../core/context.cjs'),{digest}=require('../core/files.cjs');
test('context rebuild preserves the approved contract and active budget; drift blocks reconstruction',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'context-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const spec=path.join(root,'SPEC.md');fs.writeFileSync(spec,'R-1 protected');const c={projectRoot:root,controlRoot:root,stopPath:path.join(root,'STOP'),units:[{id:'implement'}],configSha256:'TEST_ONLY',candidateSha256:'test-controller',spec:{path:'SPEC.md',sha256:digest(spec)},context:{schema:1,requirements:{'R-1':['implement']},decisions:[],interfaces:[]},transaction:{baseline:{'SPEC.md':digest(spec)}}};
 const l={attempts:[],status:'UNKNOWN_ACTIVITY',active:{runId:'unknown'},limits:{topLevelCalls:5},callsUsed:3,wallSecondsUsed:85};
 const a=assemble(c,l,c.units[0]);assert.deepEqual(a.activity,l.active);assert.equal(a.used.calls,3);assert.equal(a.hiddenContext,'UNKNOWN');
 assert.deepEqual(a.contracts.requirements,{'R-1':['implement']});assert.deepEqual(a.pending,['implement']);
 fs.writeFileSync(spec,'new suggestion');assert.throws(()=>assemble(c,l,c.units[0]),/Approved input changed/);
});