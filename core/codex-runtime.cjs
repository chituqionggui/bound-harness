'use strict';
const fs=require('node:fs'),path=require('node:path');
const {read,real,fail,digest,inside,hash}=require('./files.cjs');
function events(file){
 const all=fs.readFileSync(file,'utf8').split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
 const sessions=[...new Set(all.filter(x=>x.type==='thread.started').map(x=>x.thread_id))];
 const messages=all.filter(x=>x.type==='item.completed'&&x.item?.type==='agent_message').map(x=>x.item.text||'');
 const match=messages.join('\n').match(/WORKFLOW_RESULT\s*(\{[^\n]*\})/g);let claim=null;if(match?.length)claim=JSON.parse(match.at(-1).replace(/^WORKFLOW_RESULT\s*/,''));
 return {sessionIds:sessions,turnCompleted:all.some(x=>x.type==='turn.completed'),failed:all.some(x=>['turn.failed','error'].includes(x.type)),claim,roles:all.filter(x=>/collab/i.test(x.item?.type||x.type)).map(x=>({type:x.type,item:x.item||x})),usage:all.filter(x=>x.usage).map(x=>x.usage)};
}
function sessionFile(c,id,observedAt){
 if(!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id))fail('Invalid Codex session identity');
 const base=c.host.runtime?path.join(c.host.runtime,'codex-home'):process.env.CODEX_HOME;
 if(!base)return null;
 const sessions=real(path.join(base,'sessions'));
 if(!fs.existsSync(sessions))return null;
 const found=[];
 const centers=[Date.now()];
 if(Number.isFinite(Date.parse(observedAt)))centers.push(Date.parse(observedAt));
 const dates=new Set(centers.flatMap(time=>[-86400000,0,86400000].map(offset=>new Date(time+offset).toISOString().slice(0,10))));
 for(const dayKey of dates){
  const [year,month,day]=dayKey.split('-');
  const folder=real(path.join(sessions,year,month,day));
  if(!fs.existsSync(folder))continue;
  for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
   if(entry.isFile()&&entry.name.endsWith('-'+id+'.jsonl'))found.push(path.join(folder,entry.name));
  }
 }
 if(found.length>1)fail('Duplicate Codex session evidence');
 return found[0]||null;
}
function sessionRows(file){
 return fs.readFileSync(file,'utf8').trimEnd().split(/\r?\n/).map(line=>JSON.parse(line));
}
function attachNativeRoles(c,protocol,sessionCreatedAt,runStartedAt){
 if(!c.host.runtime||!protocol.sessionIds.length)return;
 if(protocol.sessionIds.length!==1)fail('Multiple sessions in one unit');
 const sessionId=protocol.sessionIds[0],parentFile=sessionFile(c,sessionId,sessionCreatedAt);
 if(!parentFile)fail('Codex parent session evidence unavailable');
 const rows=sessionRows(parentFile);
 const latest=rows.findLastIndex(row=>row.payload?.type==='task_started');
 const parent=rows[0]?.payload;
 if(latest<0||parent?.id!==sessionId||typeof parent.cwd!=='string'||path.relative(c.projectRoot,parent.cwd)!=='')fail('Codex session provenance mismatch');
 if(runStartedAt&&!(Date.parse(rows[latest].timestamp)>=Date.parse(runStartedAt)))fail('Codex turn predates the reserved run');
 protocol.turnId=rows[latest].payload.turn_id??null;
 protocol.observedRoleCalls=rows.slice(latest).filter(row=>row.type==='event_msg'&&row.payload?.item?.type==='SubAgentActivity'&&['started','interacted'].includes(row.payload.item.kind)).length;
 protocol.nativeRoles={};
 const originalStarts=new Map();
 for(const row of rows){
  const item=row.payload?.item;
  if(row.type==='event_msg'&&item?.type==='SubAgentActivity'&&item.kind==='started')originalStarts.set(item.agent_thread_id,row.timestamp);
 }
 const dispatches=new Map();
 const parentActivity=new Map();
 for(const row of rows.slice(latest)){
  const item=row.payload?.item;
  if(row.type==='event_msg'&&item?.type==='SubAgentActivity')parentActivity.set(item.agent_thread_id,{...item,at:row.timestamp});
  if(row.type==='event_msg'&&item?.type==='SubAgentActivity'&&['started','interacted'].includes(item.kind))dispatches.set(item.agent_thread_id,{...item,at:row.timestamp});
 }
 for(const [id,item] of dispatches){
  protocol.roles.push({type:'item.completed',item:{type:'collab_tool_call',tool:'spawn_agent',receiver_thread_ids:[id],evidenceSource:'codex-session'}});
  const childFile=sessionFile(c,id,originalStarts.get(id));
  if(!childFile)continue;
  const child=sessionRows(childFile);
  const meta=child[0]?.payload,spawn=meta?.source?.subagent?.thread_spawn;
  if(meta?.id!==id||!meta.cwd||path.relative(c.projectRoot,meta.cwd)!==''||
     spawn?.parent_thread_id!==sessionId||spawn.agent_path!==item.agent_path)continue;
  const ending=child.findLast(row=>['task_complete','task_started','turn_aborted'].includes(row.payload?.type));
  const role=spawn.agent_role;
  const message=ending?.payload?.last_agent_message;
  if(typeof role!=='string')continue;
  protocol.roles.push({type:'item.completed',item:{type:'collab_tool_call',tool:'spawn_agent',receiver_thread_ids:[id],agent_type:role,evidenceSource:'codex-session'}});
  if(ending?.payload?.type==='task_complete'&&Date.parse(ending.timestamp)>=Date.parse(item.at)&&typeof message==='string'&&message.trim()){
   protocol.nativeRoles[id]={role,message,turnId:ending.payload.turn_id??null,dispatchedAt:item.at,endedAt:ending.timestamp};
   protocol.roles.push({type:'item.completed',item:{type:'collab_tool_call',tool:'wait',receiver_thread_ids:[id],agents_states:{[id]:{status:'completed',message}}}});
   for(const claimed of protocol.claim?.roles||[]){
    if(claimed.id===item.agent_path&&claimed.role===role)claimed.id=id;
   }
  }else{
   const stopped=parentActivity.get(id),parentEnd=rows.slice(latest).findLast(row=>row.payload?.type==='task_complete'),childStart=child.findLast(row=>row.payload?.type==='task_started');
   if(protocol.turnCompleted&&stopped?.kind==='interrupted'&&stopped.agent_path===item.agent_path&&
      ending?.payload?.type==='turn_aborted'&&ending.payload.reason==='interrupted'&&
      typeof childStart?.payload.turn_id==='string'&&!!childStart.payload.turn_id&&ending.payload.turn_id===childStart.payload.turn_id&&
      Date.parse(ending.timestamp)>=Date.parse(item.at)&&Date.parse(ending.timestamp)>=Date.parse(childStart?.timestamp)&&
      Date.parse(stopped.at)>=Date.parse(item.at)&&Date.parse(ending.timestamp)>=Date.parse(stopped.at)&&
      Date.parse(parentEnd?.timestamp)>=Date.parse(ending.timestamp)){
    // Positive, two-sided termination evidence only. Cancellation never supplies a success receipt.
    protocol.nativeTerminations??=[];
    protocol.nativeTerminations.push({id,role,status:'cancelled',turnId:ending.payload.turn_id,parentInterruptedAt:stopped.at,childAbortedAt:ending.timestamp,childSessionSha256:digest(childFile)});
    protocol.roles.push({type:'item.completed',item:{type:'collab_tool_call',tool:'wait',receiver_thread_ids:[id],agents_states:{[id]:{status:'cancelled',message:'Native role was interrupted, not completed successfully'}}}});
   }
  }
 }
}
function activity(protocol){
 const states=new Map(),dispatch=new Map(),messages=new Map();let unknownSchema=!!protocol.claim?.roles?.length&&!protocol.roles.length;
 for(const e of protocol.roles){const i=e.item,tool=i.tool||i.tool_name;const ids=i.receiver_thread_ids;
  if(i.type!=='collab_tool_call'||!['spawn_agent','resume_agent','send_input','send_message','followup_task','close_agent','wait','wait_agent','list_agents'].includes(tool)||!Array.isArray(ids)){unknownSchema=true;continue}
  for(const id of ids){if(!states.has(id)||['spawn_agent','resume_agent','send_input','send_message','followup_task'].includes(tool)){states.set(id,'UNKNOWN');messages.delete(id)}if(tool==='spawn_agent'&&e.type==='item.completed'){const role=i.agent_type||i.prompt?.match(/^GSD_ROLE:\s*(gsd-[a-z-]+)/)?.[1];if(role)dispatch.set(id,role)}}
  for(const [id,state] of Object.entries(i.agents_states||{})){states.set(id,state.status||'UNKNOWN');if(state.status==='completed')messages.set(id,typeof state.message==='string'?state.message:'')}
 }
 const pending=[...states].filter(([,s])=>!['completed','errored','shutdown','cancelled','failed'].includes(s));
 return {knownEnded:!unknownSchema&&!pending.length,pending,unknownSchema,states:Object.fromEntries(states),dispatch:Object.fromEntries(dispatch),messages:Object.fromEntries(messages)};
}
// Multiple identities may review successive revisions in one parent turn. Only a
// strictly sequential, independently observed last dispatch can bind the result.
function effectiveRoleId(protocol,role,observed){
 const claims=(protocol.claim?.roles||[]).filter(item=>item.role===role).map(item=>item.id);
 const native=Object.entries(protocol.nativeRoles||{}).filter(([,entry])=>entry.role===role);
 const dispatched=Object.entries(observed?.dispatch||{}).filter(([,name])=>name===role).map(([id])=>id);
 const ids=new Set([...claims,...native.map(([id])=>id),...dispatched]);
 if(ids.size===1&&claims.length===1)return claims[0];
 if(!ids.size||claims.length!==ids.size||new Set(claims).size!==ids.size||native.length!==ids.size)return null;
 const sequence=native.map(([id,e])=>({id,start:Date.parse(e.dispatchedAt),end:Date.parse(e.endedAt)})).sort((a,b)=>a.start-b.start);
 for(const [i,e] of sequence.entries()){
  if(!Number.isFinite(e.start)||!Number.isFinite(e.end)||e.end<e.start||(i&&sequence[i-1].end>=e.start))return null;
 }
 return sequence.at(-1).id;
}
function roleGate(protocol,action,{legacyVerdicts=true}={}){
 const required={plan:['gsd-planner','gsd-plan-checker'],'plan-reuse':['gsd-plan-checker'],execute:['gsd-executor','gsd-verifier','gsd-code-reviewer'],commit:['gsd-executor'],closeout:['gsd-verifier','gsd-code-reviewer']}[action]||[];
 const observed=activity(protocol);if(!observed.knownEnded)fail('Unresolved role activity');
 const patterns={
  'gsd-plan-checker':/^## VERIFICATION PASSED\s*$/m,
  'gsd-verifier':/^(?:\*\*Status:\*\*\s*passed\b|status:\s*passed\b|\*\*Verification complete: passed\b)/im,
  'gsd-code-reviewer':/^(?:(?:\*\*Status:\*\*|status:)\s*clean\b|Review complete:\s*\*\*clean\*\*)/im
 };
 const used=new Set();
 for(const role of required){
  const id=effectiveRoleId(protocol,role,observed);
  if(!id||!['completed','shutdown'].includes(observed.states[id])||!observed.messages[id]||observed.dispatch[id]!==role||
     protocol.sessionIds.includes(id)||used.has(id))fail('Missing independently completed role dispatch evidence: '+role);
  if(legacyVerdicts&&patterns[role]&&!patterns[role].test(observed.messages[id]))fail('Independent role did not return recognized success: '+role);
  used.add(id);
 }
}
function runtimeEnvironment(c){
 const env={};
 for(const name of ['SystemRoot','WINDIR','COMSPEC','SystemDrive','OS','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS']){
  if(process.env[name])env[name]=process.env[name];
 }
 const profile=path.join(c.host.runtime,'host-profile');
 Object.assign(env,{
  HOME:profile,USERPROFILE:profile,APPDATA:path.join(profile,'AppData','Roaming'),
  LOCALAPPDATA:path.join(profile,'AppData','Local'),CODEX_HOME:path.join(c.host.runtime,'codex-home'),
  CODEX_SQLITE_HOME:path.join(c.host.runtime,'sqlite'),TEMP:path.join(c.host.runtime,'tmp'),TMP:path.join(c.host.runtime,'tmp'),
  PATH:[path.dirname(c.host.node),path.dirname(c.host.pwsh),path.join(c.host.gitDirectory,'cmd'),path.join(env.SystemRoot||'C:\\Windows','System32')].join(path.delimiter),
  PATHEXT:'.COM;.EXE;.BAT;.CMD',NODE_DISABLE_COMPILE_CACHE:'1',NODE_OPTIONS:'--preserve-symlinks --preserve-symlinks-main'
 });
 return env;
}

module.exports={events,sessionFile,sessionRows,attachNativeRoles,activity,effectiveRoleId,roleGate,runtimeEnvironment};
