'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),os=require('node:os');
const {budget,real}=require('../workflow.cjs');
test('real CLI refuses schema 1 mutations before project or tool access',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'legacy-admission-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const file=path.join(root,'historic.json');fs.writeFileSync(file,'{"schema":1}');
 for(const cmd of ['approve','run','resume','recover','adopt-runtime','promote','workspace-open']){
  const r=cp.spawnSync(process.execPath,[require.resolve('../workflow.cjs'),cmd,file],{encoding:'utf8',windowsHide:true});
  assert.equal(r.status,1);assert.match(r.stderr,/Legacy batch is read-only/);
 }
 assert.deepEqual(fs.readdirSync(root),['historic.json']);
});
test('junctions and nonexistent descendant files cannot cross a workspace root',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'junction-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const outside=path.join(root,'other'),link=path.join(root,'alias');fs.mkdirSync(outside);fs.symlinkSync(outside,link,'junction');
 assert.throws(()=>real(path.join(link,'missing.txt')),/Reparse/);
});
test('unknown role accounting and exhausted role or failure budgets persist across reconstruction',()=>{
 const limits={observedRoleCalls:3,consecutiveFailures:2,topLevelCalls:8,totalWallSeconds:7200};
 function check(calls,outcomes){const attempts=calls.map((value,i)=>({number:i+1,wallSeconds:1,observedRoleCalls:value,outcome:outcomes[i]}));return budget({schema:2,limits},JSON.parse(JSON.stringify({limits,status:'READY',callsUsed:attempts.length,wallSecondsUsed:attempts.length,attempts})))}
 assert.throws(()=>check([null],['BLOCKED']),/unknown/);assert.throws(()=>check([2,1],['PASS','PASS']),/budget/);assert.throws(()=>check([0,1],['BLOCKED','REPAIR_NEEDED']),/failure limit/);
 assert.doesNotThrow(()=>check([1,1],['BLOCKED','PASS']));
});