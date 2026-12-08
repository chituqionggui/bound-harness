'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const {real,inside,inventory,hash,digest,read,atomic,fail}=require('./files.cjs');
const {DatabaseSync}=require('node:sqlite');
const canonical=files=>JSON.stringify(Object.entries(files).sort(([a],[b])=>a<b?-1:a>b?1:0));
function disjoint(...roots){
 for(const [i,r] of roots.entries())for(const other of roots.slice(i+1))if(inside(r,other)||inside(other,r))fail('Transaction roots overlap');
}
function fileName(s){
 return typeof s==='string'&&s.split('/').every(x=>x&&x!=='.'&&x!=='..'&&!/[<>:"\\|?*\x00-\x1f]/.test(x)&&!/[. ]$/.test(x)&&! /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(x)&&!['.git','.codex','.agents'].includes(x.toLowerCase()));
}
function roots(c){
 const t=c.transaction;if(c.schema!==2||!t||!path.isAbsolute(t.sourceRoot)||!Array.isArray(t.promotePaths)||!t.baseline||Array.isArray(t.baseline)||typeof t.baseline!=='object')fail('Frozen transaction source, file manifest and exact promotion scope required');
 const source=real(t.sourceRoot),working=real(c.projectRoot),control=real(c.controlRoot),runtime=real(c.host.runtime);
 disjoint(source,working,control,runtime);
 for(const p of [source,working,control,runtime])if(p===path.parse(p).root)fail('Dedicated roots required');
 if(!fs.statSync(source).isDirectory()||[c.configFile,c.approvalSource].some(p=>inside(source,real(p))||inside(working,real(p))))fail('Invalid transaction root or governance location');
 const names=[...Object.keys(t.baseline),...t.promotePaths];
 if(names.some(n=>!fileName(n))||Object.values(t.baseline).some(h=>!/^[A-F0-9]{64}$/.test(h))||new Set(t.promotePaths.map(n=>n.toLowerCase())).size!==t.promotePaths.length)fail('Invalid transaction manifest');
 return {source,working,control,dir:real(path.join(control,'transaction'))};
}
const listed=root=>inventory(root,n=>n==='.git');
function verifyBase(c,source){
 if(canonical(listed(source))!==canonical(c.transaction.baseline))fail('Formal project changed from frozen baseline');
}
function open(c){
 const {source,working,dir}=roots(c);
 verifyBase(c,source);
 if(fs.existsSync(working)||fs.existsSync(dir))fail('Workspace or transaction already exists');
 fs.mkdirSync(dir,{recursive:true});fs.mkdirSync(working,{recursive:false});
 for(const [file,sha] of Object.entries(c.transaction.baseline)){
  const dest=real(path.join(working,file));fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.copyFileSync(real(path.join(source,file)),dest,fs.constants.COPYFILE_EXCL);
  if(digest(dest)!==sha||fs.statSync(dest).nlink!==1)fail('Workspace copy drift');
 }
 verifyBase(c,source);
 atomic(path.join(dir,'open.json'),{schema:1,source,working,config:c.configSha256,baseline:hash(canonical(c.transaction.baseline))});
 return {status:'WORKSPACE_OPEN',working};
}
function verifyOpen(c){
 const {source,working,dir}=roots(c),r=read(real(path.join(dir,'open.json')));
 if(r.source!==source||r.working!==working||r.config!==c.configSha256||r.baseline!==hash(canonical(c.transaction.baseline)))fail('Workspace identity drift');
 return {source,working,dir};
}
function verifiedFiles(c,ledger){
 if(ledger.active||ledger.status!=='AWAITING_ACCEPTANCE'||!c.units.every(u=>ledger.attempts.some(a=>a.unitId===u.id&&a.outcome==='PASS'&&a.candidateSha256===c.candidateSha256)))fail('Engineering completion evidence required');
 const last=ledger.attempts.at(-1);
 if(!last||last.outcome!=='PASS'||!last.localActivityEnded||!last.logicalActivityEnded||!/^unit-[a-z0-9._-]+$/i.test(last.runId))fail('Invalid terminal evidence');
 const proof=real(path.join(c.controlRoot,'runs',last.runId,'artifacts.json'));
 if(digest(proof)!==last.artifactsSha256||canonical(read(proof))!==canonical(listed(c.projectRoot)))fail('Verified workspace bytes changed');
 return read(proof);
}
function prepare(c,ledger){
 const {source,working,dir}=verifyOpen(c);verifyBase(c,source);
 const verified=verifiedFiles(c,ledger),baseline=c.transaction.baseline;
 const outputs=c.transaction.promotePaths,changes=[];
 for(const file of new Set([...Object.keys(baseline),...Object.keys(verified)])){
  const old=baseline[file]??null,next=verified[file]??null;
  if(next===old)continue;
  if(!outputs.includes(file)){
   if(['.planning/','.codex/','.agents/','.gsd/'].some(p=>file.startsWith(p)))continue;
   fail('Changed business output missing from promotion scope: '+file);
  }
  if(!file.startsWith('.planning/')&&!c.writePaths.some(n=>file===n||file.startsWith(n+'/')))fail('Promotion outside approved write scope');
  changes.push({file,old,next});
 }
 const prepared={schema:1,batch:ledger.batchId,config:c.configSha256,candidate:c.candidateSha256,verified:ledger.attempts.at(-1).artifactsSha256,changes};
 const target=real(path.join(dir,'prepare.json'));
 if(fs.existsSync(target)){if(JSON.stringify(read(target))!==JSON.stringify(prepared))fail('Conflicting PREPARE');return prepared;}
 for(const [i,x] of changes.entries())if(x.next){
  const stage=real(path.join(dir,'new-'+i));fs.copyFileSync(real(path.join(working,x.file)),stage,fs.constants.COPYFILE_EXCL);
  if(digest(stage)!==x.next)fail('Staging drift');
 }
 fs.writeFileSync(target,JSON.stringify(prepared),{flag:'wx'});return prepared;
}
function current(file){if(!fs.existsSync(real(file)))return null;const s=fs.lstatSync(file);if(!s.isFile()||s.nlink!==1)fail('Unowned target type');return digest(file)}
function move(c,src,dst,sha){
 const helper=path.join(__dirname,'../runtime/Move-Checked.ps1');
 const r=cp.spawnSync(c.host.pwsh,['-NoProfile','-NonInteractive','-File',helper,'-Source',real(src),'-Destination',real(dst),'-Sha256',sha],{cwd:c.controlRoot,windowsHide:true,timeout:30000,encoding:'utf8'});
 if(r.status!==0||r.error)fail('Checked local move incomplete: '+(r.error?.message||r.stderr).slice(0,600));
}
function promote(c,ledger,authorize){
 const {source}=verifyOpen(c);
 // Shared by all control roots for this source. SQLite releases the exclusive reservation on process death.
 const key=hash(source.toLowerCase()).slice(0,24);
 const owner=new DatabaseSync(real(path.join(path.dirname(source),'.workflow-'+key+'.promotion.sqlite')),{timeout:0});
 try{owner.exec('BEGIN IMMEDIATE');return applyPrepared(c,ledger,authorize)}finally{owner.close()}
}
function applyPrepared(c,ledger,authorize){
 const {source,dir}=verifyOpen(c),prepared=read(real(path.join(dir,'prepare.json')));
 verifiedFiles(c,ledger);
 if(prepared.batch!==ledger.batchId||prepared.config!==c.configSha256||prepared.candidate!==c.candidateSha256||prepared.verified!==ledger.attempts.at(-1).artifactsSha256)fail('PREPARE identity mismatch');
 const proof=read(real(path.join(c.controlRoot,'runs',ledger.attempts.at(-1).runId,'artifacts.json')));
 const paths=new Set();
 for(const x of prepared.changes){
  if(!c.transaction.promotePaths.includes(x.file)||paths.has(x.file)||x.old!==(c.transaction.baseline[x.file]??null)||x.next!==(proof[x.file]??null)||x.old===x.next)fail('Invalid prepared change');
  paths.add(x.file);
 }
 for(const name of c.transaction.promotePaths)if((proof[name]??null)!==(c.transaction.baseline[name]??null)&&!paths.has(name))fail('Missing prepared output');
 const verifiedScope=Object.keys({...c.transaction.baseline,...proof}).filter(f=>!['.codex/','.agents/','.gsd/','.planning/'].some(p=>f.startsWith(p))&&(proof[f]??null)!==(c.transaction.baseline[f]??null));
 if(verifiedScope.some(f=>!paths.has(f)))fail('Verified business output omitted');
 const db=new DatabaseSync(real(path.join(dir,'promotion.sqlite')),{timeout:1000});
 try{
  db.exec('CREATE TABLE IF NOT EXISTS operations(id INTEGER PRIMARY KEY, intent TEXT NOT NULL, receipt TEXT); BEGIN IMMEDIATE');
  // Commit each intent before any filesystem effect. A separate OS-backed writer lock serializes the outer operation.
  db.exec('COMMIT');
  function verifyLive(){
   const actual=listed(source),expected={...c.transaction.baseline};
   for(const [i,x] of prepared.changes.entries()){
    const row=db.prepare('SELECT intent,receipt FROM operations WHERE id=?').get(i);
    if(!row){
     if(current(path.join(dir,'old-'+i))!==null||current(path.join(dir,'new-'+i))!==x.next)fail('Unclaimed staging file changed; preserve the formal baseline');
     continue;
    }
    if(row.intent!==JSON.stringify(x))fail('Changed promotion intent');
    const saved=current(path.join(dir,'old-'+i));
    const stage=current(path.join(dir,'new-'+i));
    const live=actual[x.file]??null;
    const done=live===x.next&&stage===null&&saved===x.old;
    const between=live===null&&saved===x.old&&stage===x.next;
    const prior=live===x.old&&saved===null&&stage===x.next;
    if(row.receipt?!done:!done&&!between&&!prior)fail('Unknown promotion activity or changed file: '+x.file);
    if(live===null)delete expected[x.file];else expected[x.file]=live;
   }
   if(canonical(actual)!==canonical(expected))fail('Formal project drift during promotion');
  }
  verifyLive();
  for(const [i,x] of prepared.changes.entries()){
   authorize();verifyLive();
   const dst=real(path.join(source,x.file)),old=real(path.join(dir,'old-'+i)),stage=real(path.join(dir,'new-'+i));
   db.prepare('INSERT OR IGNORE INTO operations(id,intent) VALUES(?,?)').run(i,JSON.stringify(x));
   if(x.old&&current(old)===null)move(c,dst,old,x.old);
   if(x.next&&current(stage)!==null){fs.mkdirSync(path.dirname(dst),{recursive:true});move(c,stage,dst,x.next)}
   if(current(dst)!==x.next||current(old)!==x.old||current(stage)!==null)fail('Promotion pending reconciliation');
   db.prepare('UPDATE operations SET receipt=COALESCE(receipt,?) WHERE id=?').run(new Date().toISOString(),i);
  }
  verifyLive();return {status:'LOCAL_FILES_VERIFIED',files:prepared.changes.length,business:'AWAITING_ACCEPTANCE'};
 }finally{db.close()}
}
module.exports={roots,open,verifyOpen,prepare,promote,canonical};
