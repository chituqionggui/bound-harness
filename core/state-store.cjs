'use strict';
const fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {read,real,atomic,hash,fail}=require('./files.cjs');
const version=Symbol('revision');
const transitions={
 NEW:['READY'],READY:['RUNNING','AWAITING_ACCEPTANCE'],RUNNING:['READY','BLOCKED','UNKNOWN_ACTIVITY','WAITING_HUMAN','READY_TO_COMMIT','REPAIR_NEEDED'],
 UNKNOWN_ACTIVITY:['WAITING_HUMAN','BLOCKED'],BLOCKED:['READY','CLOSEOUT_RETRY'],CLOSEOUT_RETRY:['RUNNING'],
 READY_TO_COMMIT:['READY'],REPAIR_NEEDED:['RUNNING'],WAITING_HUMAN:['RUNNING'],AWAITING_ACCEPTANCE:[]
};
function database(c,mode){
 const file=real(path.join(c.controlRoot,'controller.sqlite'));
 if(mode!=='create'&&!fs.existsSync(file))fail('Missing authoritative state database');
 const db=new DatabaseSync(file,{readOnly:mode==='read',timeout:1000});
 if(mode==='create')db.exec('CREATE TABLE revisions(id INTEGER PRIMARY KEY,batch TEXT NOT NULL,status TEXT NOT NULL,body TEXT NOT NULL,digest TEXT NOT NULL,at TEXT NOT NULL)');
 return db;
}
function latest(db){return db.prepare('SELECT * FROM revisions ORDER BY id DESC LIMIT 1').get()}
function checked(c,row){
 if(!row||hash(row.body)!==row.digest)fail('State revision integrity mismatch');
 const state=JSON.parse(row.body),a=read(real(path.join(c.controlRoot,'approval.json')));
 if(state.batchId!==a.batchId||row.batch!==a.batchId||state.configSha256!==c.configSha256||state.authorizationSha256!==c.approvalSourceSha256||row.status!==state.status)fail('State revision binding mismatch');
 Object.defineProperty(state,version,{value:row.id});
 return state;
}
function projection(c){return fs.existsSync(real(c.ledgerPath))?JSON.stringify(read(c.ledgerPath)):null}
function readLedger(c){
 if(c.schema!==2)return read(real(c.ledgerPath));
 const db=database(c,'read');
 try{
  const row=latest(db),state=checked(c,row);
  if(projection(c)!==row.body)fail('Ledger projection drift; explicit reconciliation required');
  return state;
 }finally{db.close()}
}
function writeLedger(c,state){
 if(c.schema!==2)return atomic(c.ledgerPath,state);
 const creating=state[version]===undefined;
 if(creating&&fs.existsSync(real(path.join(c.controlRoot,'controller.sqlite'))))fail('Preserve existing database');
 const db=database(c,creating?'create':'write');
 try{
  db.exec('PRAGMA synchronous=FULL; BEGIN IMMEDIATE');
  const previous=latest(db),from=previous?.status??'NEW';
  if(previous)checked(c,previous);
  if(previous?.id!==state[version]||!transitions[from]?.includes(state.status))fail('Conflicting revision or illegal state transition');
  if(projection(c)!==(previous?.body??null))fail('Ledger projection changed');
  const body=JSON.stringify(state);
  db.prepare('INSERT INTO revisions(batch,status,body,digest,at) VALUES(?,?,?,?,?)').run(state.batchId,state.status,body,hash(body),new Date().toISOString());
  db.exec('COMMIT');
  db.exec('BEGIN IMMEDIATE');
  const committed=latest(db);
  if(committed.body!==body)fail('State advanced before projection');
  const seen=projection(c);
  if(seen!==body&&seen!==(previous?.body??null))fail('Unknown projection edit after transaction');
  if(seen!==body)atomic(c.ledgerPath,state);
  db.exec('COMMIT');
 }finally{db.close()}
}
function restoreProjection(c){
 const approval=read(real(path.join(c.controlRoot,'approval.json')));
 if(approval.configSha256!==c.configSha256||approval.sourceSha256!==c.approvalSourceSha256||
    approval.candidateSha256!==c.candidateSha256||approval.policySha256!==c.policySha256||approval.installationSha256!==c.installationSha256)fail('Restore requires original approval and installation');
 const db=database(c,'write');
 try{
  db.exec('BEGIN IMMEDIATE');
  const row=latest(db),state=checked(c,row),seen=projection(c);
  if(seen!==row.body){
   const previous=db.prepare('SELECT body FROM revisions WHERE id=?').get(row.id-1);
   if(seen!==null&&seen!==previous?.body)fail('Unknown projection content; preserve evidence');
   atomic(c.ledgerPath,state);
  }
  db.exec('COMMIT');
  return {revision:row.id,status:state.status,restored:seen!==row.body,runReplayed:false};
 }finally{db.close()}
}
module.exports={readLedger,writeLedger,restoreProjection};
