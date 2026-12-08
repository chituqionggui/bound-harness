'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const {writeLedger,readLedger,restoreProjection}=require('../core/state-store.cjs');
function batch(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'state-test-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const c={schema:2,controlRoot:root,ledgerPath:path.join(root,'ledger.json'),configSha256:'test-config',approvalSourceSha256:'test-authority',candidateSha256:'test-candidate',policySha256:'test-policy',installationSha256:'test-core'};
 fs.writeFileSync(path.join(root,'approval.json'),JSON.stringify({batchId:'TEST_ONLY',configSha256:c.configSha256,sourceSha256:c.approvalSourceSha256,candidateSha256:c.candidateSha256,policySha256:c.policySha256,installationSha256:c.installationSha256}));
 writeLedger(c,{batchId:'TEST_ONLY',configSha256:c.configSha256,authorizationSha256:c.approvalSourceSha256,status:'READY',callsUsed:0});
 return c;
}
test('SQLite reservations survive a missing projection without replaying the call',t=>{
 const c=batch(t),before=fs.readFileSync(c.ledgerPath),l=readLedger(c);
 l.status='RUNNING';l.callsUsed++;writeLedger(c,l);
 fs.writeFileSync(c.ledgerPath,before);
 assert.throws(()=>readLedger(c),/drift/);
 assert.deepEqual(restoreProjection(c),{revision:2,status:'RUNNING',restored:true,runReplayed:false});
 assert.equal(readLedger(c).callsUsed,1);
});
test('SQLite rejects stale writers, terminal jumps and unknown projection content',t=>{
 const c=batch(t),old=readLedger(c),state=readLedger(c);
 state.status='RUNNING';writeLedger(c,state);
 old.status='RUNNING';assert.throws(()=>writeLedger(c,old),/Conflicting/);
 const running=readLedger(c);running.status='AWAITING_ACCEPTANCE';assert.throws(()=>writeLedger(c,running),/illegal/);
 fs.writeFileSync(c.ledgerPath,'{"unknown":true}');
 assert.throws(()=>restoreProjection(c),/Unknown projection/);
 assert.equal(fs.readFileSync(c.ledgerPath,'utf8'),'{"unknown":true}');
});
