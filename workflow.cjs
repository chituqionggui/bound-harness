#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process');
const scheduler=require('./core/scheduler.cjs');
const context=require('./core/context.cjs');
const contract=require('./core/contract.cjs');
const launch=require('./core/launch.cjs');
const planCheckpoint=require('./core/plan-checkpoint.cjs');
const transaction=require('./core/transaction.cjs');
const permissions=require('./core/windows-profile.cjs');
const acceptance=require('./runtime/acceptance.cjs');
const {hash,read,digest,atomic,fail,inside,real,inventory}=require('./core/files.cjs');
const {waveReports,nativeRuntimeFiles,nativeRuntimePath,verifyInputs,verifyScope:checkScope,planningWriteAllowed,projectPath,validateLimits,budget,phaseIdentity}=require('./core/policy.cjs');
const {events,sessionFile,sessionRows,attachNativeRoles,activity,effectiveRoleId,roleGate,runtimeEnvironment}=require('./core/codex-runtime.cjs');
const {readLedger,writeLedger,restoreProjection}=require('./core/state-store.cjs');
function verifyScope(c,unit,before,after){
 if(c.configFile&&!unit.phaseDirectory){
  const phase=validatedCoreQuery(c,30000,'planning','inspect').phases.find(value=>phaseIdentity(value.phase_id)===phaseIdentity(unit.phase));
  unit={...unit,phaseDirectory:phase?.dir,planId:unit.planId||(phase?.plans?.length===1?phase.plans[0].id:undefined)};
 }
 return checkScope(unit.outputs?{...c,writePaths:unit.outputs}:c,unit,before,after);
}
function sourceIdentity(){
 const files=inventory(__dirname, file=>['.git','.work','tests'].includes(file));
 return hash(JSON.stringify(files));
}
const loadedIdentity=sourceIdentity();
function loadConfig(file,{diagnostic=false}={}){
 const configFile=real(file),c=read(configFile);if(![1,2].includes(c.schema))fail('Unsupported config schema');
 const relative=p=>real(path.resolve(path.dirname(configFile),p));
 c.projectRoot=relative(c.projectRoot);c.controlRoot=relative(c.controlRoot);c.approvalSource=relative(c.approvalSource);
 if(inside(c.projectRoot,configFile)||inside(c.projectRoot,c.approvalSource))fail('Approval and batch config must be outside the project');
 c.host.runtime=relative(c.host.runtime);
 if(inside(c.projectRoot,c.host.runtime)||inside(c.host.runtime,c.projectRoot))fail('Runtime and project must be disjoint');
 c.ledgerPath=c.ledgerPath?relative(c.ledgerPath):real(path.join(c.controlRoot,'ledger.json'));
 if(inside(c.controlRoot,c.host.runtime)||inside(c.host.runtime,c.controlRoot))fail('Runtime and control roots must be disjoint');
 if(c.projectRoot===path.parse(c.projectRoot).root||c.controlRoot===path.parse(c.controlRoot).root||inside(c.projectRoot,c.controlRoot)||inside(c.controlRoot,c.projectRoot)||!inside(c.controlRoot,c.ledgerPath))fail('Project and control roots must be disjoint');
 if(!Array.isArray(c.units)||!c.units.length||new Set(c.units.map(x=>x.id)).size!==c.units.length)fail('Unique explicit units required');
 for(const u of c.units){if(!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(u.id)||!['plan','discuss','execute'].includes(u.action)||!phaseIdentity(u.phase))fail('Unsupported Core unit');}
 if(c.schema===2)c.units=scheduler.ordered(c);
 for(const [index,unit] of c.units.entries()){
  if(unit.research!==undefined&&(unit.action!=='plan'||!['run','skip'].includes(unit.research)))fail('Invalid native research choice');
  if(unit.action==='execute'&&!c.units.slice(0,index).some(before=>before.action==='plan'&&phaseIdentity(before.phase)===phaseIdentity(unit.phase)))fail('Execution requires a preceding approved native plan');
 }
 if(c.remote!==false||c.publish!==false)fail('This release supports local delivery only');
 c.writePaths??=['src','tests'];
 c.nativeRuntimePaths??=[];
 if(!Array.isArray(c.nativeRuntimePaths)||new Set(c.nativeRuntimePaths).size!==c.nativeRuntimePaths.length||
    c.nativeRuntimePaths.some(file=>!nativeRuntimeFiles.includes(file)))fail('Only exact fixed Core runtime artifacts may be approved');
 if(!Array.isArray(c.writePaths)||c.writePaths.some(file=>typeof file!=='string'||!/^[\w.-]+(?:\/[\w.-]+)*$/.test(file)||
   file.split('/').some(segment=>segment==='.'||segment==='..')||file.startsWith('.')))fail('Invalid approved output paths');
 if(c.units.some(unit=>unit.action==='execute')&&!c.writePaths.length)fail('Configure approved execute output paths');
 if(c.localGit){
  const execute=c.units.filter(unit=>unit.action==='execute');
  if(c.localGit.byPlan===true){
   if(c.schema!==2||c.allowLocalCommit!==true||!/^phase\/[a-z0-9][a-z0-9-]{0,48}$/.test(c.localGit.branch)||
      !/^[A-F0-9]{64}$/i.test(c.localGit.gitSha256)||c.localGit.files!==undefined||c.localGit.plan!==undefined||
      !execute.length||execute.some(u=>!u.wave||!u.planId||!u.outputs?.length))fail('Each local Git wave requires its own approved plan and exact outputs');
   c.localGit={...c.localGit,files:[...new Set(execute.flatMap(u=>u.outputs))]};
  }else if(c.allowLocalCommit!==true||!/^phase\/[a-z0-9][a-z0-9-]{0,48}$/.test(c.localGit.branch)||
     !/^\d+(?:\.\d+)?-\d+$/.test(c.localGit.plan)||!Array.isArray(c.localGit.files)||!c.localGit.files.length||
     new Set(c.localGit.files).size!==c.localGit.files.length||
     c.localGit.files.some(file=>!c.writePaths.includes(file))||execute.length!==1||
     phaseIdentity(c.localGit.plan.slice(0,c.localGit.plan.lastIndexOf('-')))!==phaseIdentity(execute[0].phase))fail('Configure exact approved local Git scope');
 }
 for(const unit of c.units){
  if(!unit.reusePlan)continue;
  const plan=real(path.resolve(c.projectRoot,unit.reusePlan.path));
  if(unit.action!=='plan'||!inside(path.join(c.projectRoot,'.planning'),plan)||(!diagnostic&&digest(plan)!==unit.reusePlan.sha256))fail('Invalid version-bound native plan reuse');
 }
 if(c.schema===2){context.validate(c);if(!diagnostic)contract.contract(c);c.checkArgs??=[];c.acceptance??={assets:{}};}
 if((c.schema!==2||c.checkArgs.length)&&(!Array.isArray(c.checkArgs)||c.checkArgs.length<2||c.checkArgs[0]!=='--test'||
    c.checkArgs.slice(1).some(file=>typeof file!=='string'||!/^[-a-zA-Z0-9_./]+\.(?:cjs|mjs|js)$/.test(file)||
      !inside(c.projectRoot,real(path.resolve(c.projectRoot,file))))))fail('Configure one or more local Node test files');
 if(!c.spec?.path||!c.spec.sha256||!c.approvalSource||!c.approvalSourceSha256)fail('Spec and owner authorization source required');
 for(const [name,sha] of Object.entries({...c.inputHashes,[c.spec.path]:c.spec.sha256})){
  if(!projectPath(name)||!/^([A-F0-9]{64})$/.test(sha))fail('Explicit version-bound project input required: '+name);
 }
 if(c.protectedInputs!==undefined&&(!Array.isArray(c.protectedInputs)||c.protectedInputs.some(name=>!projectPath(name)||
    !(name===c.spec.path?c.spec.sha256:c.inputHashes?.[name]))))fail('Every protectedInputs file requires an explicit approved input hash');
 if(!diagnostic){if(c.schema!==2||c.checkArgs.length)acceptance.validate(c,{real,digest,inside});verifyInputs(c);}
 if(digest(c.approvalSource)!==c.approvalSourceSha256)fail('Authorization source changed');
 for(const [p,h] of Object.entries(c.runtimeHashes||{})){
  const target=real(path.resolve(__dirname,p));
  if(!inside(__dirname,target)||digest(target)!==h)fail('Reviewed runtime changed: '+p);
 }
 const requestedLimits=c.limits||{};
 c.limits=c.schema===1?validateLimits(c.limits):validateLimits({topLevelCalls:8,totalWallSeconds:7200,repairRounds:2,...c.limits});
 if(c.schema===2&&(c.limits.topLevelCalls===null||c.limits.totalWallSeconds===null))fail('Finite batch budgets required; keep historical batches with their original controller');
 if(c.schema===2){
  for(const [key,fallback,max] of [['observedRoleCalls',24,256],['consecutiveFailures',3,8]]){
   const value=requestedLimits[key]??fallback;
   if(!Number.isSafeInteger(value)||value<1||value>max)fail('Invalid observable role budget or failure limit');c.limits[key]=value;
  }
 }
 c.policySha256=digest(path.join(__dirname,'POLICY.md'));
 c.candidateSha256=sourceIdentity();
 if(c.candidateSha256!==loadedIdentity)fail('Controller source changed since startup');
 c.stopPath=real(path.join(c.controlRoot,'STOP'));
 for(const k of ['codex','pwsh','node']){real(c.host[k]);if(digest(c.host[k])!==c.host[k+'Sha256'])fail('Host identity drift: '+k)}
 c.configFile=configFile;c.configSha256=digest(configFile);return c;
}
function approve(c){
 fs.mkdirSync(c.controlRoot,{recursive:true});
 const p=real(path.join(c.controlRoot,'approval.json'));
 if(fs.existsSync(p)||fs.existsSync(c.ledgerPath))fail('Approval or ledger exists; preserve it and use a new authorized batch');
 const baselineHead=executionGitPreflight(c);
 const fd=fs.openSync(p,'wx'),batchId=crypto.randomUUID();
 try{fs.writeFileSync(fd,JSON.stringify({schema:1,batchId,...(baselineHead?{baselineHead}:{}),ledgerPath:c.ledgerPath,projectRoot:c.projectRoot,controlRoot:c.controlRoot,configSha256:c.configSha256,source:c.approvalSource,sourceSha256:c.approvalSourceSha256,policySha256:c.policySha256,candidateSha256:c.candidateSha256,installationSha256:c.installationSha256,approvedAt:new Date().toISOString(),authority:'Operator explicitly invoked approve'}));}
 finally{fs.closeSync(fd);}
 writeLedger(c,{schema:1,batchId,configSha256:c.configSha256,authorizationSha256:c.approvalSourceSha256,limits:c.limits,callsUsed:0,wallSecondsUsed:0,status:'READY',active:null,attempts:[]});
 return {status:'APPROVED',approval:p};
}
function authorization(c,{allowStopped=false,historical=false}={}){
 const a=read(real(path.join(c.controlRoot,'approval.json'))),l=readLedger(c);
 if(a.configSha256!==c.configSha256||a.sourceSha256!==c.approvalSourceSha256||a.policySha256!==c.policySha256||
    l.configSha256!==c.configSha256||l.authorizationSha256!==c.approvalSourceSha256)fail('Approval/config/ledger mismatch');
 if(c.configFile&&(digest(c.configFile)!==c.configSha256||digest(c.approvalSource)!==c.approvalSourceSha256))fail('Batch authorization bytes changed');
 if(c.configFile&&!historical&&(!a.candidateSha256||(a.candidateSha256!==c.candidateSha256&&!runtimeTransition(c,a))||c.candidateSha256!==sourceIdentity()||
    a.installationSha256!==digest(installationRecord(c))))fail('Candidate or installation changed after batch approval');
 if(fs.existsSync(path.join(c.controlRoot,'REVOKED'))||(!allowStopped&&fs.existsSync(c.stopPath)))fail('Authorization revoked or stop requested');
 return a;
}
function runtimeTransition(c,approval){
 const file=path.join(c.controlRoot,'runtime-transition.json');
 if(!fs.existsSync(file))return null;
 const t=read(real(file));
 if(t.schema!==1||t.to!==c.candidateSha256||t.from!==approval.candidateSha256||
    t.approvalSha256!==digest(path.join(c.controlRoot,'approval.json'))||t.configSha256!==c.configSha256||
    t.installationSha256!==digest(installationRecord(c))||!inside(c.controlRoot,real(t.authority))||
    digest(t.authority)!==t.authoritySha256)fail('Runtime transition changed');
 for(const [relative,sha] of Object.entries(t.evidence||{})){
  const target=real(path.resolve(c.controlRoot,relative));
  if(!inside(c.controlRoot,target)||digest(target)!==sha)fail('Original transition evidence changed');
 }
 return t;
}
function recordCandidateAccepted(c,attempt){
 if(attempt?.candidateSha256===c.candidateSha256)return true;
 const t=runtimeTransition(c,read(path.join(c.controlRoot,'approval.json')));
 return !!t&&attempt?.candidateSha256===t.from&&t.records[attempt.runId]===hash(JSON.stringify(attempt));
}
function prompt(c,u,answer,recovery,runId,closing=false){
 const skill={plan:'gsd-plan-phase',discuss:'gsd-discuss-phase',execute:'gsd-execute-phase',review:'gsd-code-review'}[u.action];
 const precommit=u.action==='execute'&&c.localGit&&!closing;
 const wave=u.wave?' --wave '+u.wave:'';
 const research=u.research==='run'?' --research':u.research==='skip'?' --skip-research':'';
 const checkOnly=u.action==='plan'&&u.reusePlan?.checkpoint;
 const hostCheckpoint=c.schema===2&&c.localGit?.byPlan&&u.action==='execute'&&runId;
 return `${answer?'Continue exactly this session using the authorized response below.':`$${skill} ${u.phase} --text${research}${wave}`}\n\n`+
 `This is an owner-approved local engineering batch. Read the installed .codex/skills/${skill}/SKILL.md and follow the actual fixed GSD Core workflow. Do not replace Core planning, implementation, or review with an invented workflow.\n`+
 (hostCheckpoint?`HOST_GIT_CHECKPOINT_V1 candidate=${c.candidateSha256} run=${runId} stage=${closing?'closeout':'implementation'} plan=${u.planId} files=${JSON.stringify(u.outputs)}. Apply the installed execute-phase and execute-plan controller_checkpoint branch. Give the same bound context to the responsible roles. Frozen acceptance is run by the host.\n`:'')+
 `Scope: ${c.projectRoot}. Approved requirements: ${c.spec.path}, SHA256 ${c.spec.sha256}. Only the current approved phase. Preserve requirements/PROJECT/CONTEXT. No remote writes, network tools, production, installation/update, credentials, external messages, Ship or new top-level CLI calls. Never modify Git metadata from the Codex session.\n`+
 `Do not invoke mutating Core phase.complete or requirements-completion commands that rewrite protected REQUIREMENTS. Use documented read-only native completion/verification queries and the permitted STATE/ROADMAP records; all native checks and independent roles remain required. If a necessary gate cannot run without changing protected inputs, return BLOCKED rather than bypassing it or rehashing the input.\n`+
 `Native runtime writes for this turn: ${u.action==='execute'&&!closing?(c.nativeRuntimePaths||[]).join(', ')||'(none)':'(none)'}. Only the implementation turn may let the fixed Core dispatch-isolation recorder maintain the listed files. Other .gsd paths remain forbidden. Do not replace actual native dispatch recording with an inspection result. These runtime records are preserved as evidence, not included in the scoped source commit.\n`+
 (precommit?`The controller is the sole Git writer. The executor may run its own scoped development self-checks. The host alone runs and judges the frozen acceptance cases. The executor writes the native task-scoped SUMMARY before the host tests and commits and accurately records outstanding host checks. End the parent turn with READY_TO_COMMIT. Defer independent code review and verification to the resumed turn.\n`:'')+
 `Planning writes are limited to the ${u.action} matrix for phase directory ${u.phaseDirectory||u.phase}: STATE.md/state.json plus current phase artifacts only; execute also permits ROADMAP.md and milestone.lock. Preserve all other phases, REQUIREMENTS, PROJECT, config, CONTEXT, all approved inputs and acceptance assets. Never modify an independently checked PLAN. Approved non-planning writable paths: ${u.action==='execute'&&!closing?(u.outputs||c.writePaths||[]).join(', '):'(none)'}. The controller checks these scopes after execution; workspace-write is not a per-file ACL.\n`+
 `Use normal Codex workspace-write and PowerShell 7. Run node .codex/gsd-core/bin/gsd-tools.cjs from the project root with the installed workflow's documented verb and arguments, including native check commands. Do not read personal files or credentials. Disable auto-advance at the workflow boundary and use existing approved decisions. Run only local project commands.\n`+
 `Native role agents are explicitly authorized, at most ONE active role at a time, no further nested delegation. ${c.schema===2?'Dispatch only the approved fixed native roles by type. If a required role is unavailable, return BLOCKED.':"Inspect the actual tool schema and follow the fixed skill for role dispatch."} Never send the literal model ID inherit. Omit the parameter for inheritance. Start every role dispatch prompt with GSD_ROLE: followed by the exact role name. Record actual agent IDs, roles, outcomes, and artifacts. Wait for every role to terminate before ending the parent turn, including human checkpoints or failures. Parent may not impersonate independent checker/reviewer.\n`+
 `A wait timeout alone is not evidence that a native role stalled. Do not impose a shorter arbitrary role timeout or interrupt a role because repeated waits returned empty; allow the approved common unit deadline unless actual error or safe-stop evidence requires interruption. The external supervisor enforces that deadline.\n`+
 `Stop at this unit's boundary. Do not auto-start the next phase/unit. Follow the action and handoff for this turn. For planning obtain the independent native plan-checker result. For implementation complete the approved tasks and scope checks. For postcommit closeout preserve the existing implementation and SUMMARY and obtain fresh independent review and verification. A missing gate is BLOCKED, not success.\n`+
 `If the native workflow needs an unapproved human choice, present its question(s), output WAITING_HUMAN and end this turn without self-approval. The controller will supply an explicit authorized response using this exact session if allowed.\n`+
 (c.host?.python?'All Python probes and child interpreter invocations must use -B, including commands using -I. Preserve the frozen write scope and do not generate bytecode in the project.\n':'')+
 (checkOnly?'This is the independent check checkpoint of the installed GSD plan-phase workflow. The host has supplied version-bound research and revised plans as read-only inputs. Skip research, planning and revision. Dispatch exactly one gsd-plan-checker against every approved plan. The checker must independently inspect all task scopes and verification ownership, the SUMMARY before commit, and fresh review after commit. On issues, persist the checker report and end BLOCKED for a separate revision checkpoint. Do not repair in this turn.\n':
 u.action==='plan'&&c.localGit?.byPlan?'For every PLAN write native frontmatter summary_before_commit: true and review_after_commit: true. Have the executor write the native task-scoped SUMMARY before READY_TO_COMMIT. The host alone judges frozen acceptance and commits. Fresh independent reviewer and verifier check the resulting commit. Obtain a fresh independent check after any revision.\n':'')+
 (runId&&!precommit?roleInstructions(c,u,runId):'')+
 (u.plans?'Exact approved effective plans in serial wave order: '+u.plans.join(', ')+'. Use one native plan per wave and obtain checker hashes for every plan. For execution, only the selected wave and its exact outputs may change. Fresh independent review and verification belong to the postcommit closeout. Do not mark later tasks complete.\n':'')+
 (waveReports(u)?'Leave the phase open after this intermediate wave.\n':'')+
 (!precommit&&u.wave&&u.wave===u.plans.length?'Final wave: both independent roles must bind every approved PLAN and SUMMARY in addition to the phase-level review and native verification.\n':'')+
 (u.instructions||'')+'\n'+(answer?`Authorized response (source recorded by controller):\n${answer}\n`:'')+
 (recovery?`Bound operator recovery evidence for this unit only:\n${recovery}\n`:'')+
 `The FINAL line of your final message MUST be WORKFLOW_RESULT followed by compact JSON with status (PASS, WAITING_HUMAN, BLOCKED or the explicitly authorized READY_TO_COMMIT), phase as a JSON string, roles: [{role: "gsd-plan-checker", id: "actual agent ID or host-returned agent path"}], artifact paths, and remaining limitations. Emit the required line outside code fences for every terminal outcome. The controller verifies actual events, files and checks.\n`;
}
function roleInstructions(c,u,runId){
 const intermediate=waveReports(u);
 const reports=u.action!=='execute'?'':intermediate
  ? 'For this intermediate wave, the reviewer writes only '+intermediate.reviewer+' and the verifier writes only '+intermediate.verifier+' in the approved phase directory. Each binds its own notes, current PLAN, SUMMARY and each changed output in its own receipt. Run native review and verification against the current commit. Reserve phase-level reports and fingerprints for the final wave.'
  : 'Reviewer writes the native NN-REVIEW.md, includes the reviewed commit and each reviewed source/test SHA256, and binds the report, PLAN, SUMMARY and each reviewed output. Verifier binds its native NN-VERIFICATION.md, PLAN and SUMMARY, with native fingerprint covering the independent review and all changed output files.';
 return 'Evidence contract 1. Candidate '+c.candidateSha256+'; run '+runId+'. Pass these identifiers and the following contract directly to each applicable independent child (gsd-plan-checker, gsd-code-reviewer, gsd-verifier). Each child must emit exactly one line in its own final response, GSD_EVIDENCE followed by compact JSON: {"schema":1,"candidate":"<candidate>","run":"<run>","role":"<role>","status":"<passed for checker/verifier or clean for reviewer>","files":{"<project-relative forward-slash path>":"<uppercase SHA256>"}}. Compute raw-file hashes using Get-FileHash. Checker writes a separate phase NN-PLAN-CHECK.md and binds that report and every approved active PLAN.md it checked. SUMMARY must have native frontmatter phase matching the phase directory, plan matching its plan number, and status: complete. Use native task-scoped SUMMARY provenance (Files modified entries per Task in Deviations from Plan) so planning inspect reports every task done/task_scoped/agreed; a filename alone is insufficient. '+reports+' Emit success receipts only for genuine passes. Parent must preserve the files after receipts, wait for terminal results and list actual child identifiers. Parent must never author a child receipt.\n';
}
function boundRole(protocol,role,status,run,files){
 const id=effectiveRoleId(protocol,role,protocol.roles&&activity(protocol));
 const observed=id&&protocol.nativeRoles?.[id];
 if(!observed||observed.role!==role||!observed.turnId||protocol.sessionIds.includes(id))fail('Missing independent host role: '+role);
 const lines=observed.message.split(/\r?\n/).filter(line=>line.startsWith('GSD_EVIDENCE '));
 if(lines.length!==1)fail('Missing or ambiguous structured role evidence: '+role);
 const receipt=JSON.parse(lines[0].slice('GSD_EVIDENCE '.length));
 if(receipt.schema!==1||receipt.candidate!==run.candidateSha256||receipt.run!==run.runId||receipt.role!==role||receipt.status!==status||
    !receipt.files||Array.isArray(receipt.files)||typeof receipt.files!=='object'||!Object.keys(receipt.files).length)fail('Independent role evidence identity mismatch: '+role);
 for(const [file,sha] of Object.entries(receipt.files)){
  if(!Object.hasOwn(files,file)||files[file]!==sha)fail('Independent role artifact changed: '+file);
 }
 return {schema:1,id,turnId:observed.turnId,candidate:receipt.candidate,run:receipt.run,role,status,files:receipt.files};
}
function evidenceIncludes(receipt,required){
 if(required.some(file=>!file||!Object.hasOwn(receipt.files,file)))fail('Independent role evidence is missing required files: '+receipt.role);
}
function bindPlanEvidence(protocol,run,files,phase){
 const directory='.planning/phases/'+phase.dir+'/';
 const members=activePlans(phase,run.plans),plans=members.map(plan=>directory+plan.file);
 const receipt=boundRole(protocol,'gsd-plan-checker','passed',run,files);
 const reports=Object.keys(receipt.files).filter(file=>file.startsWith(directory)&&/^[\d.]+-PLAN-CHECK\.md$/.test(path.posix.basename(file)));
 if(reports.length!==1)fail('Exactly one independent plan check report required');
 evidenceIncludes(receipt,plans);
 return {...receipt,activePlans:members.map(plan=>({id:plan.id,path:directory+plan.file,sha256:files[directory+plan.file],superseded:false}))};
}
function localStage(c,requestPath,dir,kind,stages,deadline){
 if(kind==='deterministic-check'&&c.schema===2){
  const stage={kind:'external-contract',ended:true};stages.push(stage);
  const evidence=contract.run(c,path.join(dir,c.checkArgs.length?'external-contract':'deterministic-check'),deadline,stage,digest(requestPath),c.units.find(u=>u.id===read(requestPath).unitId));
  if(!c.checkArgs.length)return evidence;
 }
 const remaining=deadline-performance.now();
 if(remaining<=5000)fail('Unit deadline reached before '+kind);
 const entry={kind,ended:false};
 stages.push(entry);
 const result=cp.spawnSync(c.host.pwsh,['-NoLogo','-NoProfile','-File',path.join(__dirname,'runtime','Invoke-Unit.ps1'),
  '-RequestPath',requestPath,kind==='native-query'?'-NativeQuery':'-LocalCheck'],
  {cwd:c.controlRoot,stdio:'inherit',timeout:launch.timeoutMs(Math.min(60000,remaining)),windowsHide:true});
 const proof=read(path.join(dir,kind,'process-result.json'));
 entry.result=proof;
 entry.ended=!result.error&&!!proof.observedProcessTreeEnded;
 if(result.error||result.status!==0||proof.failure||!entry.ended||!proof.evidenceComplete||proof.persistenceFatal){
  const error=new Error('Sandboxed '+kind+' not PASS');
  error.repairable=kind==='deterministic-check'&&result.status===21&&proof.exitCode===1&&
   entry.ended&&proof.completedNaturally&&proof.stdoutStderrDrained&&proof.evidenceComplete&&!proof.failure&&!proof.persistenceFatal;
  throw error;
 }
 if(kind==='deterministic-check'&&c.configFile){
  verifyInputs(c);
  const output=real(path.join(dir,kind,'stdout.jsonl'));
  const executed=acceptance.verifyTap(fs.readFileSync(output,'utf8'),c.acceptance);
  atomic(path.join(dir,kind,'acceptance-evidence.json'),{schema:1,candidate:c.candidateSha256,config:c.configSha256,
   request:digest(requestPath),command:read(requestPath).checkArgs,node:c.host.nodeSha256,assets:c.acceptance.assets,
   project:inventory(c.projectRoot,file=>file==='.git'),stdout:digest(output),...executed});
 }
 return kind==='native-query'?read(path.join(dir,kind,'stdout.jsonl')):proof;
}
function effectiveAttempt(ledger){
 const attempt=ledger.attempts.at(-1);
 const reconciled=ledger.reconciled;
 if(attempt?.modelDisposition==='NOT_STARTED'&&attempt.action==='resume'&&attempt.resumeTarget){
  const original=ledger.attempts.find(a=>a.runId===attempt.gitCheckpointRun&&a.unitId===attempt.unitId&&a.sessionId===attempt.resumeTarget);
  if(original)return {...attempt,sessionId:original.sessionId};
 }
 return reconciled?.runId&&reconciled.runId===attempt?.runId
  ?{...attempt,...reconciled,outcome:reconciled.waiting?'WAITING_HUMAN':'BLOCKED'}
  :attempt;
}
function resumePreflight(c,l,u,answer){
 const a=effectiveAttempt(l);
 if(l.status!=='WAITING_HUMAN'||l.active||!u||!a||a.unitId!==u.id||a.outcome!=='WAITING_HUMAN'||
    (c.configFile&&!recordCandidateAccepted(c,l.attempts.at(-1)))||
    !a.sessionId||!a.localActivityEnded||!a.logicalActivityEnded||!answer?.text?.trim()||
    !inside(c.controlRoot,real(answer.source))||inside(c.projectRoot,real(answer.source))||digest(answer.source)!==answer.sha256)fail('Exact waiting unit/session and nonempty bound operator response required');
 verifyCheckpoint(c,a);
 return a;
}
function snapshot(c,attempt,file,expected){
 if(!/^unit-[a-z0-9._-]+$/i.test(attempt?.runId||'')||!/^[A-F0-9]{64}$/.test(expected||''))fail('Missing bound '+file);
 const target=real(path.join(c.controlRoot,'runs',attempt.runId,file));
 const bytes=fs.readFileSync(target);
 if(hash(bytes)!==expected)fail('Changed '+file);
 const files=JSON.parse(bytes.toString('utf8'));
 if(!files||Array.isArray(files)||typeof files!=='object'||Object.values(files).some(sha=>!/^[A-F0-9]{64}$/.test(sha)))fail('Invalid '+file);
 return files;
}
function verifyCheckpoint(c,attempt){
 snapshot(c,attempt,'before.json',attempt.beforeSha256);
 const files=snapshot(c,attempt,'waiting-files.json',attempt.waitingFilesSha256);
 if(JSON.stringify(files)!==JSON.stringify(inventory(c.projectRoot,file=>file==='.git')))fail('Project changed while waiting');
}
function originalBaseline(c,ledger,attempt){
 const origin=ledger.attempts.find(item=>item.runId===(attempt.originalRun||attempt.runId)&&item.unitId===attempt.unitId);
 return snapshot(c,origin,'before.json',origin?.beforeSha256);
}
function verifyAcceptedPlan(c,ledger,unit){
 if(unit.action!=='execute')return;
 const planned=c.units.find(item=>item.action==='plan'&&phaseIdentity(item.phase)===phaseIdentity(unit.phase));
 if(!planned)fail('Missing approved native plan');
 const passed=ledger.attempts.findLast(item=>item.unitId===planned.id&&item.outcome==='PASS');
 if(!passed||!recordCandidateAccepted(c,passed)||!passed.planEvidenceSha256)fail('Missing approved native plan evidence');
 const file=real(path.join(c.controlRoot,'runs',passed.runId,'independent-plan.json'));
 const bytes=fs.readFileSync(file);
 if(hash(bytes)!==passed.planEvidenceSha256)fail('Native plan evidence changed');
 const receipt=JSON.parse(bytes);
 for(const [name,sha] of Object.entries(receipt.files)){
  const target=real(path.resolve(c.projectRoot,name));
  if(!inside(c.projectRoot,target)||digest(target)!==sha)fail('Checked plan content changed: '+name);
 }
 const phase=validatedCoreQuery(c,30000,'planning','inspect').phases.find(value=>phaseIdentity(value.phase_id)===phaseIdentity(unit.phase));
 verifyDeclaredOutputs(c,phase,unit);
 const current=activePlans(phase,unit.plans).map(plan=>({id:plan.id,path:'.planning/phases/'+phase.dir+'/'+plan.file,
  sha256:digest(real(path.join(c.projectRoot,'.planning/phases',phase.dir,plan.file))),superseded:false}));
 if(JSON.stringify(current)!==JSON.stringify(receipt.activePlans))fail('Native plan membership changed after independent review');
}
function verifyDeclaredOutputs(c,phase,unit){
 if(!unit.plans)return;
 for(const plan of activePlans(phase,unit.plans)){
  const binding=c.units.find(u=>u.action==='execute'&&u.planId===plan.id);
  if(!binding||!Array.isArray(plan.plannedFiles)||new Set(plan.plannedFiles).size!==plan.plannedFiles.length||
     JSON.stringify([...plan.plannedFiles].sort())!==JSON.stringify([...binding.outputs].sort()))fail('GSD plan files differ from approved unit outputs: '+plan.id);
 }
}
function activePlans(phase,expected){
 if(!phase||phase.scope!=='complete'||!/^\d+(?:\.\d+)?-[a-z0-9-]+$/i.test(phase.dir||'')||
    !Array.isArray(phase.plans)||phase.plans.length!==(expected?.length??1)||phase.plan_count!==phase.plans.length)fail('Only one standard active native plan is supported; empty, mixed and multi-plan layouts are refused');
 const members=expected?expected.map(id=>phase.plans.find(p=>p.id===id)):phase.plans;
 if(new Set(members).size!==members.length||members.some(p=>!p))fail('Native plan membership differs from approved set');
 for(const [index,plan] of members.entries()){
 if(expected&&(Number(plan.wave)!==index+1||!Array.isArray(plan.dependsOn)||plan.dependsOn.some(id=>!expected.slice(0,index).includes(id))))fail('Native dependencies or wave differ from approved serial schedule');
 if(plan.superseded!==false||plan.scope!=='complete'||!/^\d+(?:\.\d+)?-\d+$/.test(plan.id)||plan.file!==plan.id+'-PLAN.md'||
    phaseIdentity(plan.id.slice(0,plan.id.lastIndexOf('-')))!==phaseIdentity(phase.phase_id))fail('Unsupported native plan identity or superseded layout');
 }
 return members;
}
function verifyPlanSummary(c,phase,unit={}){
 const plans=activePlans(phase,unit.plans),plan=unit.planId?plans.find(p=>p.id===unit.planId):plans[0],file='.planning/phases/'+phase.dir+'/'+plan.id+'-SUMMARY.md';
 const summary=validatedCoreQuery(c,30000,'frontmatter.get',real(path.join(c.projectRoot,file)));
 if(phaseIdentity(summary.phase)!==phaseIdentity(phase.phase_id)||String(summary.plan).replace(/^0+(?=\d)/,'')!==plan.id.split('-').at(-1).replace(/^0+(?=\d)/,'')||
    summary.status!=='complete')fail('SUMMARY identity/completion does not match the approved native plan');
 return file;
}
function phaseGate(state,u,claim){
 const target=phaseIdentity(u.phase);
 if(!target||phaseIdentity(claim.phase)!==target)fail('Claim phase mismatch');
 const phase=state.phases.find(value=>phaseIdentity(value.phase_id)===target);
 if(u.action==='discuss'){if(!phase||phase.scope!=='complete')fail('Target native discussion phase missing');return phase;}
 const plans=activePlans(phase,u.plans);
 const selected=u.planId?plans.filter(p=>p.id===u.planId):plans;
 if(u.wave&&(!selected.length||plans.slice(u.wave).some(p=>p.hasSummary)))fail('Unexpected plan completion outside the selected wave');
 const interim=u.wave&&u.wave<plans.length;
 if(u.action==='execute'&&((!interim&&phase.complete!==true)||phase.summary_count!==(u.wave||1)||(!interim&&phase.verification?.status!=='passed')||(interim&&phase.complete===true)||
    (interim?plans.slice(0,u.wave):plans).some(plan=>plan.hasSummary!==true||!Array.isArray(plan.tasks)||!plan.tasks.length||
      plan.tasks.some(task=>task.status!=='done'||task.provenance!=='task_scoped'||task.agreement!=='agreed'))))fail('Target phase implementation/verification not passed for every approved plan task');
 return phase;
}
function verifyClaimRoles(protocol,unit,legacyVerdicts){
 if(unit.action!=='plan'||!unit.reusePlan)return roleGate(protocol,unit.action,{legacyVerdicts});
 roleGate(protocol,'plan-reuse',{legacyVerdicts});
 if(unit.reusePlan.checkpoint&&(Object.keys(activity(protocol).dispatch).length!==1||Object.keys(protocol.nativeRoles||{}).length!==1))fail('Independent check requires exactly one observed checker');
 const plan=real(path.resolve(unit.projectRoot,unit.reusePlan.path));
 if(!inside(unit.projectRoot,plan)||digest(plan)!==unit.reusePlan.sha256)fail('Reused native plan changed');
}
function gitScopeForUnit(c,u){
 if(!c.localGit?.byPlan||u?.action!=='execute')return c;
 if(!u.planId||!u.outputs?.length)fail('Missing exact Git wave scope');
 return {...c,localGit:{...c.localGit,plan:u.planId,files:u.outputs}};
}
function runUnit(c,u,answer,automaticResume){
 c=gitScopeForUnit(c,u);
 if(c.schema===2 && c.units.some(unit=>unit.action==='execute') && (!c.localGit||c.allowLocalCommit!==true))fail('Native GSD execution requires an approved local Git checkpoint');
 authorization(c);verifyInputs(c);if(c.schema===2){contract.contract(c);transaction.verifyOpen(c);permissions.probe(c,'agent');permissions.probe(c,'check')}let l=readLedger(c);const isResume=answer!==undefined||!!automaticResume;
 if(c.configFile){
  const existing=validatedCoreQuery(c,30000,'planning','inspect').phases.find(value=>phaseIdentity(value.phase_id)===phaseIdentity(u.phase));
  if(!existing)fail('Approved native phase missing');
    planCheckpoint.checkInputs(c,u,existing);
  if(u.wave&&!isResume&&!l.attempts.some(a=>a.unitId===u.id)&&activePlans(existing,u.plans).slice(u.wave-1).some(p=>p.hasSummary))fail('Unexpected preexisting completion of an unclaimed wave');
  u={...u,phaseDirectory:existing.dir,planId:u.planId||(existing.plans?.length===1?existing.plans[0].id:undefined)};
  if(u.action==='plan'&&(existing.plan_count||existing.plans?.length))activePlans(existing,u.plans);
 }
 if(c.configFile){scheduler.dependencies(u,l);verifyAcceptedPlan(c,l,u);}
 const before=c.configFile?inventory(c.projectRoot,file=>file==='.git'):null;
 if(c.schema===2&&c.localGit&&u.action==='plan'&&gitBoundary(c,true)('rev-parse','--verify','HEAD^{commit}')!==(l.gitReceipt?verifiedGitHead(c,l):authorization(c).baselineHead))fail('Git baseline changed before planning');
 const initialGit=c.localGit&&u.action==='execute'&&!isResume?gitBoundary(c,true)('rev-parse','HEAD'):null;
 if(initialGit && c.localGit.byPlan){
  const expected=l.gitReceipt?verifiedGitHead(c,l):authorization(c).baselineHead;
  if(initialGit!==expected)fail('Approved wave Git HEAD changed');
 }
 const prior=automaticResume?.attempt||(isResume?effectiveAttempt(l):l.attempts.filter(a=>a.unitId===u.id).at(-1));
 if(answer&&!automaticResume&&prior?.gitCheckpointRun){
  const checkpoint=l.attempts.find(item=>item.runId===prior.gitCheckpointRun);
  automaticResume=loadGitContinuation(c,l,checkpoint,prior);
 }
 if(c.schema===2&&c.localGit?.byPlan&&u.action==='execute')u={...u,gitStage:automaticResume?.receipt?'closeout':'implementation'};
 if(prior&&!isResume&&prior.outcome==='PASS')fail('Duplicate completed unit');
 if(answer){resumePreflight(c,l,u,answer);originalBaseline(c,l,prior);l.status='READY'}
 if(automaticResume?.receipt&&l.status==='CLOSEOUT_RETRY')l.status='READY';
 if(automaticResume?.repairRound){
  if(l.status!=='REPAIR_NEEDED'||l.attempts.at(-1)?.runId!==prior.runId)fail('Missing current repair checkpoint');
  l.status='READY';
 }
 budget(c,l);
 const totalRemaining=c.limits.totalWallSeconds===null?Infinity:c.limits.totalWallSeconds-l.wallSecondsUsed;
 const reserved=Math.min(c.limits.singleWallSeconds,totalRemaining),limit=Math.floor(reserved-Math.min(u.action==='execute'?140:80,reserved/4));
 const hostTimeout=launch.timeoutMs((limit+15)*1000);
 if(!Number.isFinite(reserved)||!Number.isSafeInteger(limit)||limit<=5)fail('Insufficient time for bounded startup and cleanup');
 const runId=`unit-${l.callsUsed+1}-${u.id}-${crypto.randomUUID().slice(0,8)}`,dir=path.join(c.controlRoot,'runs',runId);fs.mkdirSync(dir,{recursive:true});
 if(before)atomic(path.join(dir,'before.json'),before);
 const originalRun=isResume&&prior?.originalRun?prior.originalRun:runId;
 const recovery=l.recoveries?.findLast(item=>item.unitId===u.id&&item.runId===prior?.runId);
 if(recovery&&digest(recovery.source)!==recovery.sha256)fail('Recovery evidence changed');
 const assembled=c.schema===2?context.assemble(c,l,u):null;
 if(assembled)atomic(path.join(dir,'context.json'),assembled);
 const brief=assembled?JSON.stringify({...assembled,baseline:hash(JSON.stringify(assembled.baseline))}):'';
 if(Buffer.byteLength(brief)>32768)fail('Governed context exceeds 32 KiB; revise approved scope before launch');
 const text=(assembled?'Bound context manifest '+hash(JSON.stringify(assembled))+': '+brief+'\n':'')+prompt(c,u,answer?.text||automaticResume?.message,recovery&&fs.readFileSync(recovery.source,'utf8'),runId,!!automaticResume?.receipt);
 const promptPath=path.join(dir,'prompt.txt');fs.writeFileSync(promptPath,text,{flag:'wx'});
 const writes=u.gitStage==='closeout'?['.planning']:u.action==='execute'?['.planning',...(c.nativeRuntimePaths||[]),...(u.outputs||c.writePaths||[])]:['.planning'];
 const roleRemaining=c.schema===2?c.limits.observedRoleCalls-l.attempts.reduce((sum,x)=>sum+x.observedRoleCalls,0):null;
 const request={candidateSha256:c.candidateSha256,unitId:u.id,roleRemaining,scopedProfile:c.schema===2?permissions.verifyProfile(c):null,runId,attemptNumber:l.callsUsed+1,projectRoot:c.projectRoot,ledgerPath:c.ledgerPath,stopPath:c.stopPath,limitSeconds:limit,deadlineUtc:new Date(Date.now()+(reserved-5)*1000).toISOString(),action:isResume?'resume':u.action,sessionId:isResume?prior.sessionId:null,answerSource:answer?.source,answerSha256:answer?.sha256,host:c.host,promptPath,promptSha256:digest(promptPath),authorizationSha256:c.approvalSourceSha256,writePaths:writes,allowLocalCommit:c.allowLocalCommit===true,protectedInputs:[c.spec.path,...Object.keys(c.inputHashes||{}),...Object.keys(c.acceptance?.assets||{})],checkArgs:['--test','--test-reporter=tap',...c.checkArgs.slice(1)]};
 const requestPath=path.join(dir,'request.json');atomic(requestPath,request);
 const a={...(u.plans?{plans:u.plans,planId:u.planId,wave:u.wave}:{}),number:l.callsUsed+1,kind:'CORE_UNIT',unitId:u.id,action:request.action,runId,originalRun,started:new Date().toISOString(),wallLimitSeconds:reserved,resumeTarget:request.sessionId,sessionCreatedAt:isResume?(prior.sessionCreatedAt||prior.started):null,requestSha256:digest(requestPath),beforeSha256:before?digest(path.join(dir,'before.json')):null,candidateSha256:c.candidateSha256,roleReceiptSchema:1,status:'START_RESERVED',initialGit:initialGit||prior?.initialGit||null,gitCheckpointRun:automaticResume?.receipt?(automaticResume.checkpointRun||automaticResume.attempt.runId):null,repairRound:automaticResume?.repairRound??0};
 l.callsUsed++;l.attempts.push(a);l.active=a;l.status='RUNNING';writeLedger(c,l);
 const start=performance.now();let notStarted=null,processResult=null,protocol=null,failure=null,logicalEnded=false,modelFiles=null;const stages=[];
 try{
  const invocation=launch.invoke(c,a,dir,request,hostTimeout,start);
  notStarted=invocation.notStarted;
  if(notStarted)fail(notStarted.failure);
  const r=invocation.result;
  if(r.error)fail('Controller subprocess did not return normally: '+r.error.message);
  processResult=read(path.join(dir,'process-result.json'));
  protocol=events(path.join(dir,'stdout.jsonl'));
  attachNativeRoles(c,protocol,prior?.sessionCreatedAt||prior?.started,a.started);
  atomic(path.join(dir,'protocol.json'),protocol);
  if(c.schema===2&&(!Number.isSafeInteger(protocol.observedRoleCalls)||protocol.observedRoleCalls>roleRemaining))fail('Observable role budget exhausted or unknown');
  logicalEnded=protocol.turnCompleted&&!protocol.failed&&protocol.sessionIds.length===1&&activity(protocol).knownEnded;
  if(before&&logicalEnded&&processResult.processExited&&processResult.stdoutStderrDrained&&
     protocol.claim?.status==='WAITING_HUMAN'&&phaseIdentity(protocol.claim.phase)===phaseIdentity(u.phase)&&
     (!isResume||protocol.sessionIds[0]===prior.sessionId)){
   verifyInputs(c);
   const waiting=inventory(c.projectRoot,file=>file==='.git');
   verifyScope(c,u,before,waiting);
   atomic(path.join(dir,'waiting-files.json'),waiting);
  }
  if(r.status!==0||processResult.failure||!processResult.observedProcessTreeEnded||!processResult.evidenceComplete||processResult.persistenceFatal)fail('Supervision/evidence failed; no semantic success');
  if(!activity(protocol).knownEnded)fail('Unresolved role activity; freeze affected batch');
  if(protocol.failed||!protocol.turnCompleted||protocol.sessionIds.length!==1||!protocol.claim)fail('Missing valid terminal/session evidence');
  if(isResume&&protocol.sessionIds[0]!==prior.sessionId)fail('Resume session mismatch');
  if(!['PASS','WAITING_HUMAN','BLOCKED','READY_TO_COMMIT'].includes(protocol.claim.status))fail('Unknown workflow outcome');
  if(phaseIdentity(protocol.claim.phase)!==phaseIdentity(u.phase))fail('Claim phase mismatch');
  authorization(c);
  verifyInputs(c);
  if(c.configFile)verifyAcceptedPlan(c,l,u);
  modelFiles=before?inventory(c.projectRoot,file=>file==='.git'):null;
  if(before)verifyScope(c,u,before,modelFiles);
  if(a.repairRound&&c.checkArgs.slice(1).some(file=>{
   const relative=path.relative(c.projectRoot,path.resolve(c.projectRoot,file)).split(path.sep).join('/');
   return before[relative]!==modelFiles[relative];
  }))fail('Approved test files changed during automatic repair');
  if(protocol.claim.status==='WAITING_HUMAN'&&(!before||!fs.existsSync(path.join(dir,'waiting-files.json'))))fail('Missing waiting snapshot');
  if(protocol.claim.status==='READY_TO_COMMIT'){
   if(!c.localGit||u.action!=='execute'||automaticResume?.receipt||phaseIdentity(protocol.claim.phase)!==phaseIdentity(u.phase))fail('Unexpected local Git checkpoint');
   roleGate(protocol,'commit');
   const gitPlan=validatedCoreQuery(c,30000,'planning','inspect').phases.find(item=>phaseIdentity(item.phase_id)===phaseIdentity(u.phase));
   const gitMember=activePlans(gitPlan,u.plans).find(member=>member.id===c.localGit.plan);
   if(!gitMember?.hasSummary||(u.wave&&activePlans(gitPlan,u.plans).slice(u.wave).some(member=>member.hasSummary)))fail('Scoped Git checkpoint does not match a completed native plan');
   verifyPlanSummary(c,gitPlan,u);
   localStage(c,requestPath,dir,'deterministic-check',stages,start+(reserved-1)*1000);
   if(JSON.stringify(modelFiles)!==JSON.stringify(inventory(c.projectRoot,file=>file==='.git')))fail('Checks changed project content before Git checkpoint');
   atomic(path.join(dir,'commit-files.json'),modelFiles);
  }
  if(protocol.claim.status==='PASS'){
   if(c.localGit&&u.action==='execute'&&!automaticResume?.receipt)fail('Approved Git close-out requires the controller receipt');
   // Live batches validate each independent verdict against the host receipt and artifact bytes below.
   if(c.configFile&&u.action==='execute')roleGate(protocol,automaticResume?.receipt?'closeout':'execute',{legacyVerdicts:false});
   else verifyClaimRoles(protocol,{...u,projectRoot:c.projectRoot},!c.configFile);
   if(u.action==='execute')localStage(c,requestPath,dir,'deterministic-check',stages,start+(reserved-1)*1000);
   const state=c.configFile
    ?validatedCoreQuery(c,Math.min(30000,Math.floor(start+reserved*1000-performance.now())),'planning','inspect')
    :localStage(c,requestPath,dir,'native-query',stages,start+(reserved-1)*1000);
   atomic(path.join(dir,'core-state.json'),state);
   const phase=phaseGate(state,u,protocol.claim);
   if(u.action==='plan')verifyDeclaredOutputs(c,phase,u);
   if(u.action==='plan'&&before){
    const planEvidence=bindPlanEvidence(protocol,a,modelFiles,phase);
    if(c.localGit?.byPlan){
     for(const member of planEvidence.activePlans){
      const remaining=Math.min(30000,Math.floor(start+(reserved-1)*1000-performance.now()));
      const fields=validatedCoreQuery(c,remaining,'frontmatter.get',real(path.join(c.projectRoot,member.path)));
      if(![true,'true'].includes(fields.summary_before_commit)||![true,'true'].includes(fields.review_after_commit))fail('Approved plan lacks required local Git handoff: '+member.id);
     }
    }
    atomic(path.join(dir,'independent-plan.json'),planEvidence);
   }
   if(u.reusePlan){
    const approved=path.join('.planning','phases',phase.dir,path.basename(u.reusePlan.path));
    if(path.relative(approved,u.reusePlan.path)!==''||!phase.plans?.some(plan=>plan.file===path.basename(approved)&&!plan.superseded))fail('Approved reused plan is outside the target native phase');
   }
   const finalBaseline=automaticResume?.baseline||before;
   if(automaticResume?.receipt){
    const receipt=automaticResume.receipt;
    const gitRecord=readLedger(c).gitReceipt;
    const file=real(path.join(c.controlRoot,'runs',a.gitCheckpointRun,'git-receipt.json'));
    if(gitRecord?.runId!==a.gitCheckpointRun||digest(file)!==gitRecord.sha256||
       gitBoundary(c,false)('rev-parse','HEAD')!==receipt.commit)fail('Scoped Git receipt or HEAD changed');
    verifyCommitOutput(receipt,finalBaseline,modelFiles,c);
   }
   if(u.action==='execute'&&before&&u.wave&&u.wave<u.plans.length){
    const summary=verifyPlanSummary(c,phase,u);
    const receipts=waveReceipts(phase,u,summary,finalBaseline,modelFiles,protocol,a);
    atomic(path.join(dir,'independent-wave.json'),receipts);
   }else if(u.action==='execute'&&before)verifyFinalArtifacts(c,phase,finalBaseline,modelFiles,dir,start+(reserved-1)*1000,automaticResume?.receipt,{protocol,run:a});
   verifyInputs(c);
   if(before){
    const after=inventory(c.projectRoot,file=>file==='.git');
    verifyScope(c,u,before,after);
    if(JSON.stringify(modelFiles)!==JSON.stringify(after))fail('Deterministic checks changed project content');
    atomic(path.join(dir,'artifacts.json'),after);
   }
  }
 }catch(e){
  failure=e.message;
  if(e.repairable&&before&&logicalEnded&&((c.localGit&&protocol?.claim?.status==='READY_TO_COMMIT')||(c.schema===2&&!c.localGit&&protocol?.claim?.status==='PASS'&&u.action==='execute'))){
   try{
    const currentFiles=inventory(c.projectRoot,file=>file==='.git');
    verifyInputs(c);
    verifyScope(c,u,before,currentFiles);
    if(JSON.stringify(currentFiles)!==JSON.stringify(modelFiles))fail('Failing deterministic check changed project content');
    a.repairLogPath=c.schema===2&&c.checkArgs.length&&e.contractMismatch?'external-contract':'deterministic-check';
    a.repairLogSha256=digest(path.join(dir,a.repairLogPath,'stdout.jsonl'));
    atomic(path.join(dir,'repair-files.json'),currentFiles);
    a.repairOutputSha256=hash(JSON.stringify(c.localGit?c.localGit.files.map(file=>[file,currentFiles[file]]):Object.entries(currentFiles).filter(([file])=>(u.outputs||c.writePaths).some(p=>file===p||file.startsWith(p+'/')))));
   }catch(error){failure=error.message;}
  }
 }
 const elapsed=(performance.now()-start)/1000;l=readLedger(c);const current=l.attempts.find(x=>x.runId===runId);
 if(elapsed>reserved)failure='Total unit deadline exceeded; all elapsed time charged';
 if(!current||current.accountingApplied)fail('Attempt accounting mismatch');
 current.ended=new Date().toISOString();current.wallSeconds=elapsed;current.accountingApplied=true;current.localActivityEnded=!!processResult?.observedProcessTreeEnded&&stages.every(x=>x.ended);current.logicalActivityEnded=logicalEnded;current.sessionId=protocol?.sessionIds?.[0]||null;current.outcome=failure?'BLOCKED':protocol.claim.status;current.failure=failure;current.status=current.outcome;current.usage=protocol?.usage||'UNKNOWN';current.roleEvidence=protocol?.roles?.length||0;current.localStages=stages;
 if(notStarted){
  current.launchDecisionSha256=digest(path.join(dir,'launch-decision.json'));
  current.hostDisposition=notStarted.host;
  current.localActivityEnded=true;current.logicalActivityEnded=true;
 }
 current.modelDisposition=notStarted?'NOT_STARTED':current.localActivityEnded&&logicalEnded?'STARTED_ENDED':'UNKNOWN_ACTIVITY';
 if(c.schema===2){
  current.observationVersion=2;
  current.executionObservation=notStarted?'NOT_STARTED':current.localActivityEnded?'OBSERVED_TREE_ENDED':'UNRESOLVED';
  current.parentProtocol=notStarted?'NOT_STARTED':protocol?.failed?'EXPLICIT_FAILURE':protocol?.turnCompleted?'COMPLETED':'NO_TERMINAL_RECEIPT';
  current.engineeringResult=current.outcome==='PASS'?'PASSED':current.outcome==='READY_TO_COMMIT'?'AWAITING_COMMIT_AND_REVIEW':'UNACCEPTED';
  current.observedRoleCalls=notStarted?0:protocol?.observedRoleCalls??null;
  current.turnId=protocol?.turnId??null;
  current.cost=null;
 }
 current.sessionCreatedAt=isResume?(prior.sessionCreatedAt||prior.started):current.started;
 if(fs.existsSync(path.join(dir,'process-result.json')))current.processResultSha256=digest(path.join(dir,'process-result.json'));
 if(fs.existsSync(path.join(dir,'stdout.jsonl')))current.stdoutSha256=digest(path.join(dir,'stdout.jsonl'));
 const repairFile=path.join(dir,'repair-files.json');
 if(elapsed<=reserved&&fs.existsSync(repairFile)){
  current.repairFilesSha256=digest(repairFile);
  current.repairOutputSha256=a.repairOutputSha256;
  current.repairLogSha256=a.repairLogSha256;
  current.repairLogPath=a.repairLogPath;
  const priorRepair=l.attempts.some(item=>item.number<current.number&&item.unitId===u.id&&item.repairOutputSha256===current.repairOutputSha256);
  const consumed=l.attempts.filter(item=>item.unitId===u.id&&item.repairRound>0).length;
  if(current.localActivityEnded&&current.logicalActivityEnded&&!priorRepair&&consumed<c.limits.repairRounds)current.status=current.outcome='REPAIR_NEEDED';
 }
 l.wallSecondsUsed+=elapsed;l.active=null;l.status=current.outcome==='PASS'?'READY':['REPAIR_NEEDED','READY_TO_COMMIT','WAITING_HUMAN'].includes(current.outcome)?current.outcome:current.localActivityEnded?'BLOCKED':'UNKNOWN_ACTIVITY';
 if(!current.localActivityEnded||!current.logicalActivityEnded){l.status='UNKNOWN_ACTIVITY';l.active={runId,uncertainTailFrom:current.ended};l.remainingTimeFrozen=true}
 if(current.outcome==='PASS'&&fs.existsSync(path.join(dir,'independent-wave.json')))current.waveEvidenceSha256=digest(path.join(dir,'independent-wave.json'));
 if(current.outcome==='PASS'&&before)current.artifactsSha256=digest(path.join(dir,'artifacts.json'));
 if(current.outcome==='PASS'&&before&&u.action==='plan')current.planEvidenceSha256=digest(path.join(dir,'independent-plan.json'));
 const waitingFile=path.join(dir,'waiting-files.json');
 if(fs.existsSync(waitingFile))current.waitingFilesSha256=digest(waitingFile);
 if(current.outcome==='READY_TO_COMMIT')current.commitFilesSha256=digest(path.join(dir,'commit-files.json'));
 atomic(path.join(dir,'unit-result.json'),current);if(c.schema===2)atomic(path.join(dir,'settled-ledger.json'),l);writeLedger(c,l);return current;
}
function lockPath(c){
 const key=hash(c.projectRoot.toLowerCase()).slice(0,24);
 return real(path.join(path.dirname(c.projectRoot),'.workflow-'+key+'.lock'));
}
function withLock(c,fn){
 if(c.schema!==2)return withFileLock(c,fn);
 return scheduler.ownership(c,()=>{
  const lock=lockPath(c);
  if(fs.existsSync(lock)){
   const owner=read(lock),ledger=readLedger(c);
   if(owner.config!==c.configFile||owner.generation!==2||ledger.active||!['READY','READY_TO_COMMIT','WAITING_HUMAN','BLOCKED','REPAIR_NEEDED','CLOSEOUT_RETRY','AWAITING_ACCEPTANCE'].includes(ledger.status))fail('Existing activity requires reconciliation');
   diagnosticStatus(c);
   fs.renameSync(lock,path.join(c.controlRoot,'released-'+crypto.randomUUID()+'.json'));
  }
  return withFileLock(c,fn);
 });
}
function withFileLock(c,fn){
 const lock=lockPath(c);
 const token=crypto.randomUUID();
 const guard=lock+'.reconcile',gate=fs.openSync(guard,'wx');
 try{
  const fd=fs.openSync(lock,'wx');
  try{fs.writeFileSync(fd,JSON.stringify({token,generation:c.schema,pid:process.pid,config:c.configFile,started:new Date().toISOString()}));}
  finally{fs.closeSync(fd);}
 }finally{fs.closeSync(gate);fs.unlinkSync(guard);}
 try{return fn();}
 finally{
  const ledger=readLedger(c);
  if(!ledger.active&&ledger.status!=='UNKNOWN_ACTIVITY'&&read(lock).token===token)fs.unlinkSync(lock);
 }
}
function verifyStoppedOwner(c,owner){
 if(owner.config!==c.configFile||owner.generation!==c.schema||!Number.isSafeInteger(owner.pid)||owner.pid<1||!owner.token)fail('Unrecognized controller owner');
 try{process.kill(owner.pid,0);fail('Previous controller still exists')}catch(e){if(e.code!=='ESRCH')throw e}
}
function settleBeforeLaunch(c,l,a,dir,lock,owner){
 const proof=launch.verifyDecision(c,a,dir),sha=digest(path.join(dir,'launch-decision.json'));
 if(l.status!=='RUNNING'||a.accountingApplied||l.active?.runId!==a.runId||a.candidateSha256!==c.candidateSha256||l.callsUsed!==l.attempts.length)fail('Invalid prelaunch reservation');
 if(read(lock).token!==owner.token)fail('Controller lock changed before prelaunch settlement');
 // Only the controller can attest a returned host. Never derive non-start from missing output.
 const resultFile=path.join(dir,'unit-result.json');
 const result=fs.existsSync(resultFile)?read(resultFile):{...a,ended:proof.at,wallSeconds:proof.wallSeconds,accountingApplied:true,localActivityEnded:true,logicalActivityEnded:true,sessionId:null,outcome:'BLOCKED',status:'BLOCKED',failure:proof.failure,observedRoleCalls:0,modelDisposition:'NOT_STARTED',hostDisposition:proof.host,launchDecisionSha256:sha,cost:null};
 if(result.runId!==a.runId||result.requestSha256!==a.requestSha256||result.number!==a.number||result.candidateSha256!==a.candidateSha256||result.launchDecisionSha256!==sha||result.modelDisposition!=='NOT_STARTED'||result.hostDisposition!==proof.host||result.outcome!=='BLOCKED'||result.status!=='BLOCKED'||result.observedRoleCalls!==0||!result.localActivityEnded||!result.logicalActivityEnded||!result.accountingApplied||!Number.isFinite(result.wallSeconds)||result.wallSeconds<proof.wallSeconds)fail('Conflicting prelaunch result');
 if(!fs.existsSync(resultFile))atomic(resultFile,result);
 Object.assign(a,result);l.active=null;l.status='BLOCKED';l.wallSecondsUsed+=result.wallSeconds;
 atomic(path.join(dir,'settled-ledger.json'),l);writeLedger(c,l);fs.unlinkSync(lock);
 return {status:l.status,modelDisposition:a.modelDisposition,replayed:false};
}
function reconcile(c){
 if(c.schema===2)return scheduler.ownership(c,()=>{
  authorization(c,{allowStopped:true});
  const l=readLedger(c);
  const origin=l.attempts.at(-1),lock=lockPath(c);
  if(l.status==='BLOCKED'&&origin?.modelDisposition==='NOT_STARTED'){
   const dir=real(path.join(c.controlRoot,'runs',origin.runId));
   launch.verifyDecision(c,origin,dir);
   if(origin.launchDecisionSha256!==digest(real(path.join(dir,'launch-decision.json'))))fail('Prelaunch decision drift');
   if(fs.existsSync(lock)){const owner=read(lock);verifyStoppedOwner(c,owner);fs.unlinkSync(lock)}
   return {status:l.status,modelDisposition:'NOT_STARTED',replayed:false};
  }
  if(l.status!=='RUNNING')return reconcileFile(c);
  const dir=real(path.join(c.controlRoot,'runs',origin.runId)),owner=read(lock);
  verifyStoppedOwner(c,owner);
  const settled=real(path.join(dir,'settled-ledger.json'));
  if(!fs.existsSync(settled)&&fs.existsSync(real(path.join(dir,'launch-decision.json'))))return settleBeforeLaunch(c,l,origin,dir,lock,owner);
  const checkpoint=read(settled),last=checkpoint.attempts.at(-1);
  if(last?.modelDisposition==='NOT_STARTED'){
   launch.verifyDecision(c,origin,dir);
   if(last.launchDecisionSha256!==digest(real(path.join(dir,'launch-decision.json'))))fail('Prelaunch decision drift');
  }
  if(owner.config!==c.configFile||owner.generation!==2||l.active?.runId!==last.runId||origin.requestSha256!==last.requestSha256||digest(real(path.join(dir,'request.json')))!==last.requestSha256||!last.localActivityEnded||!last.logicalActivityEnded||last.candidateSha256!==c.candidateSha256||JSON.stringify(last)!==JSON.stringify(read(real(path.join(dir,'unit-result.json'))))||checkpoint.batchId!==l.batchId||checkpoint.callsUsed!==l.callsUsed||JSON.stringify(l.attempts.slice(0,-1))!==JSON.stringify(checkpoint.attempts.slice(0,-1)))fail('Incomplete settled checkpoint; preserve unknown activity');
  Object.assign(l,checkpoint);writeLedger(c,l);fs.unlinkSync(lock);return {status:l.status,replayed:false};
 });
 return reconcileFile(c);
}
function reconcileFile(c){
 authorization(c,{allowStopped:true});
 const lock=lockPath(c),guard=real(lock+'.reconcile');
 const fd=fs.openSync(guard,'wx');
 try{return reconcileExclusive(c,lock);}
 finally{fs.closeSync(fd);fs.unlinkSync(guard);}
}
function reconcileExclusive(c,lock){
 const owner=read(lock),ledger=readLedger(c);
 if(owner.config!==c.configFile||ledger.status!=='UNKNOWN_ACTIVITY'||!ledger.active?.runId)fail('No matching unresolved activity');
 try{process.kill(owner.pid,0);fail('Previous controller still exists');}
 catch(error){if(error.code!=='ESRCH')throw error;}
 if(!/^unit-[a-z0-9._-]+$/i.test(ledger.active.runId))fail('Invalid active run identity');
 const dir=real(path.join(c.controlRoot,'runs',ledger.active.runId));
 const attempt=ledger.attempts.at(-1);
 if(digest(path.join(dir,'request.json'))!==attempt.requestSha256)fail('Reserved request changed before reconciliation');
 for(const [name,sha] of [['process-result.json',attempt.processResultSha256],['stdout.jsonl',attempt.stdoutSha256]]){
  if(sha){if(digest(path.join(dir,name))!==sha)fail('Recorded activity evidence changed');}
  else if(!recordCandidateAccepted(c,attempt)||attempt.candidateSha256===c.candidateSha256)fail('Missing bound historical process evidence');
 }
 const stagePaths=(attempt?.localStages||[]).map(stage=>{
  if(!['native-query','deterministic-check'].includes(stage.kind))fail('Unrecognized execution stage');
  return path.join(dir,stage.kind);
 });
 const verified=[dir,...stagePaths].map(stage=>{
  const probe=cp.spawnSync(c.host.pwsh,['-NoProfile','-File',path.join(__dirname,'runtime','Recheck-Unit.ps1'),'-RunPath',stage],
   {encoding:'utf8',timeout:30000,windowsHide:true});
  if(probe.error||probe.status!==0)fail('Recorded process activity could not be reconciled');
  return JSON.parse(probe.stdout);
 });
 const protocol=events(path.join(dir,'stdout.jsonl'));
 attachNativeRoles(c,protocol,attempt?.sessionCreatedAt||attempt?.started,attempt?.started);
 if(!protocol.turnCompleted||!activity(protocol).knownEnded||protocol.sessionIds.length!==1)fail('Logical activity remains unresolved');
 if(attempt.runId!==ledger.active.runId)fail('Active attempt mismatch');
 const unit=c.units.find(u=>u.id===attempt.unitId);
 const baseline=originalBaseline(c,ledger,attempt);
 verifyInputs(c);
 verifyScope(c,unit,baseline,inventory(c.projectRoot,file=>file==='.git'));
 const precommit=protocol.claim?.status==='READY_TO_COMMIT'&&unit.action==='execute'&&
   phaseIdentity(protocol.claim.phase)===phaseIdentity(unit.phase);
 if(precommit){
  roleGate(protocol,'commit');
  verifyAcceptedPlan(c,ledger,unit);
  if(!attempt.initialGit||gitBoundary(c,false)('rev-parse','HEAD')!==attempt.initialGit)fail('Precommit baseline HEAD changed');
 }
 const claimedWaiting=protocol.claim?.status==='WAITING_HUMAN'&&phaseIdentity(protocol.claim.phase)===phaseIdentity(c.units.find(u=>u.id===attempt.unitId)?.phase);
 const missingCheckpoint=claimedWaiting&&(!attempt.waitingFilesSha256||!fs.existsSync(path.join(dir,'waiting-files.json')));
 const waiting=claimedWaiting&&!missingCheckpoint;
 if(waiting){
  verifyInputs(c);
  verifyCheckpoint(c,attempt);
  originalBaseline(c,ledger,attempt);
 }
 atomic(path.join(dir,'reconciliation.json'),{verified,sessionId:protocol.sessionIds[0],terminal:true,waiting,claimedWaiting,missingCheckpoint,nativeTerminations:protocol.nativeTerminations||[],at:new Date().toISOString()});
 ledger.active=null;
 delete ledger.remainingTimeFrozen;
 ledger.status=waiting?'WAITING_HUMAN':'BLOCKED';
 ledger.reconciled={runId:attempt.runId,sessionId:protocol.sessionIds[0],waiting,precommit,localActivityEnded:true,logicalActivityEnded:true,
  resumeAllowed:!missingCheckpoint,blockedReason:missingCheckpoint?'Original waiting snapshot missing; preserve this instance and use a separately approved fresh instance':null};
 if(read(lock).token!==owner.token)fail('Controller lock changed during reconciliation');
 writeLedger(c,ledger);
 fs.unlinkSync(lock);
 return {status:ledger.status,sessionId:protocol.sessionIds[0]};
}
function diagnosticStatus(c){
 const a=authorization(c,{allowStopped:true,historical:true}),ledger=readLedger(c);
 if(a.schema!==1||a.ledgerPath!==c.ledgerPath||a.projectRoot!==c.projectRoot||a.controlRoot!==c.controlRoot||
    !/^[a-f0-9-]{36}$/.test(a.batchId||'')||ledger.schema!==1||ledger.batchId!==a.batchId||
    !['READY','RUNNING','BLOCKED','UNKNOWN_ACTIVITY','WAITING_HUMAN','READY_TO_COMMIT','REPAIR_NEEDED','CLOSEOUT_RETRY','AWAITING_ACCEPTANCE'].includes(ledger.status)||
    !Array.isArray(ledger.attempts)||ledger.callsUsed!==ledger.attempts.length||!Number.isFinite(ledger.wallSecondsUsed)||ledger.wallSecondsUsed<0||
    JSON.stringify(ledger.limits)!==JSON.stringify(c.limits))fail('Untrusted diagnostic ledger format/source');
 for(const [index,attempt] of ledger.attempts.entries()){
  if(attempt.number!==index+1||!/^unit-[a-z0-9._-]+$/i.test(attempt.runId||'')||!c.units.some(unit=>unit.id===attempt.unitId))fail('Untrusted diagnostic attempt identity');
  const root=real(path.join(c.controlRoot,'runs',attempt.runId)),request=real(path.join(root,'request.json'));
  if(!inside(c.controlRoot,root)||digest(request)!==attempt.requestSha256)fail('Untrusted diagnostic request binding');
  const recorded=read(request);
  if(recorded.runId!==attempt.runId||recorded.projectRoot!==c.projectRoot||recorded.ledgerPath!==c.ledgerPath||recorded.authorizationSha256!==c.approvalSourceSha256)fail('Untrusted diagnostic request source');
  if(attempt.modelDisposition==='NOT_STARTED'){
   launch.verifyDecision(c,attempt,root);
   if(attempt.launchDecisionSha256!==digest(real(path.join(root,'launch-decision.json'))))fail('Diagnostic prelaunch evidence changed');
  }
  if(attempt.ended){
   const result=read(real(path.join(root,'unit-result.json')));
   if(JSON.stringify(result)!==JSON.stringify(attempt))fail('Diagnostic attempt differs from preserved result');
  }
 }
 if(!ledger.attempts.length&&(ledger.status!=='READY'||ledger.active||ledger.wallSecondsUsed!==0)||
    ledger.status==='AWAITING_ACCEPTANCE'&&(ledger.active||!c.units.every(unit=>ledger.attempts.some(attempt=>attempt.unitId===unit.id&&attempt.outcome==='PASS'))))fail('Diagnostic ledger state contradicts its preserved attempts');
 const last=ledger.attempts.at(-1),effective=effectiveAttempt(ledger);
 if(last){
  const reconciled=ledger.reconciled?.runId===last.runId&&ledger.reconciled.localActivityEnded&&ledger.reconciled.logicalActivityEnded;
  if(reconciled){
   const proof=read(real(path.join(c.controlRoot,'runs',last.runId,'reconciliation.json')));
   if(!proof.terminal||proof.sessionId!==ledger.reconciled.sessionId)fail('Untrusted diagnostic reconciliation');
  }
  const unknown=(!last.localActivityEnded||!last.logicalActivityEnded)&&!reconciled;
  if(ledger.status==='RUNNING'&&last.ended||ledger.status==='UNKNOWN_ACTIVITY'&&!unknown)fail('Diagnostic active state contradicts preserved terminal result');
  if((unknown&&!['RUNNING','UNKNOWN_ACTIVITY'].includes(ledger.status))||
     (['RUNNING','UNKNOWN_ACTIVITY'].includes(ledger.status)&&ledger.active?.runId!==last.runId)||
     (ledger.active&&!['RUNNING','UNKNOWN_ACTIVITY'].includes(ledger.status)))fail('Diagnostic activity contradicts recorded state');
  if(ledger.status==='READY'&&last.outcome!=='PASS'||ledger.status==='CLOSEOUT_RETRY'){
   const recovery=ledger.recoveries?.findLast(item=>item.runId===last.runId&&item.unitId===last.unitId);
   const checkpoint=ledger.gitReceipt?.runId===last.runId&&last.outcome==='READY_TO_COMMIT';
   if(checkpoint){
    if(digest(real(path.join(c.controlRoot,'runs',last.runId,'git-receipt.json')))!==ledger.gitReceipt.sha256)fail('Untrusted diagnostic Git checkpoint');
   }else if(!recovery||!effective.localActivityEnded||!effective.logicalActivityEnded||!inside(c.controlRoot,real(recovery.source))||digest(recovery.source)!==recovery.sha256)fail('Diagnostic READY/retry lacks bound recovery');
  }
  if(['READY_TO_COMMIT','REPAIR_NEEDED','WAITING_HUMAN'].includes(ledger.status)&&effective.outcome!==ledger.status)fail('Diagnostic checkpoint contradicts recorded outcome');
 }
 const issues=[];
 try{verifyInputs(c)}catch(error){issues.push(error.message)}
 if(a.candidateSha256!==c.candidateSha256)issues.push('Current candidate differs from original approval');
 return {...ledger,diagnostic:{readOnly:true,inputsValid:!issues.length,executionAllowed:false,issues,
  trust:'Locally bound approval/config/request/results; no authenticity guarantee against full control-directory replacement'}};
}
function main(){
 const [command,file,...rest]=process.argv.slice(2);
 if(!command||!file)fail('Usage: node workflow.cjs <inspect|preflight|approve|run|run-one|resume|recover|reconcile|status|stop> <batch.json> [command arguments]');
 if(command==='init')return require('./core/init.cjs').init(file);
 if(command==='stop'){
  const configFile=real(file),raw=read(configFile),root=real(path.resolve(path.dirname(configFile),raw.controlRoot)),a=read(path.join(root,'approval.json'));
  if(a.configSha256!==digest(configFile))fail('Stop control/config binding changed');
  fs.writeFileSync(real(path.join(root,'STOP')),new Date().toISOString());
  return {stopRequested:true};
 }
 require('./core/migration.cjs').check(command,read(real(file)).schema);
 if(command==='workspace-open'){
  const configFile=real(file),raw=read(configFile),resolve=p=>real(path.resolve(path.dirname(configFile),p));
  const c={...raw,configFile,configSha256:digest(configFile),projectRoot:resolve(raw.projectRoot),controlRoot:resolve(raw.controlRoot),host:{...raw.host,runtime:resolve(raw.host.runtime)},approvalSource:resolve(raw.approvalSource)};
  if(digest(c.approvalSource)!==c.approvalSourceSha256)fail('Changed scope source');
  return transaction.open(c);
 }
 const c=loadConfig(file,{diagnostic:command==='status'});
 if(c.schema===2){
  if(c.verificationOnly===true&&['run','run-one','watch','resume','recover','promote'].includes(command))fail('Verification-only batch forbids model execution and promotion');
  transaction.verifyOpen(c);
  if(!['status','inspect'].includes(command)&&fs.existsSync(real(path.join(c.controlRoot,'active-verification.json'))))fail('Unresolved supervised contract verification; preserve its run evidence');
 }
 if(command==='context'&&c.schema===2){authorization(c,{allowStopped:true});return context.assemble(c,readLedger(c),null)}
 if(command==='verify-contract'&&c.schema===2)return withLock(c,()=>{
  authorization(c);verifyInstalledCore(c);permissions.probe(c,'check');
  const l=readLedger(c);if(l.active||!['READY','AWAITING_ACCEPTANCE'].includes(l.status))fail('Verifier requires idle approved batch');
  const folder=path.join(c.controlRoot,'verify-'+crypto.randomUUID());
  const marker=real(path.join(c.controlRoot,'active-verification.json')),stage={ended:true};
  fs.writeFileSync(marker,JSON.stringify({batch:l.batchId,folder,candidate:c.candidateSha256}),{flag:'wx'});
  try{return contract.run(c,folder,performance.now()+Math.min(c.limits.singleWallSeconds,300)*1000,stage,l.batchId)}
  finally{if(stage.ended)fs.renameSync(marker,folder+'-ended.json')}
 });
 if(command==='init-profile'&&c.schema===2)return permissions.installProfile(c);
 if(command==='check-isolation'&&c.schema===2)return ['agent','check'].map(role=>permissions.probe(c,role));
 if(c.schema===2&&['prepare','promote'].includes(command))return withLock(c,()=>{
  const authorize=()=>{authorization(c);verifyInputs(c);verifyInstalledCore(c);permissions.verifyProfile(c)};
  authorize();
  const ledger=readLedger(c);
  if(command==='prepare')return transaction.prepare(c,ledger);
  return transaction.promote(c,ledger,authorize);
 });
 if(command==='restore-projection'){
  if(c.schema!==2)fail('SQLite state requires schema 2');
  verifyInstalledCore(c);
  return restoreProjection(c);
 }
 if(command==='inspect')return {valid:true,project:c.projectRoot,configSha256:c.configSha256,limits:c.limits};
 if(command==='preflight')return preflight(c);
 if(command==='approve'){
  verifyInstalledCore(c);
  if(c.schema===2)for(const role of ['agent','check'])permissions.probe(c,role);
  return approve(c);
 }
 if(command==='status')return diagnosticStatus(c);
 if(command==='adopt-runtime'){
  const guard=lockPath(c)+'.reconcile',fd=fs.openSync(guard,'wx');
  try{
  const lock=lockPath(c);
  if(fs.existsSync(lock)){
   const owner=read(lock);
   if(owner.config!==c.configFile)fail('Different instance owns the controller lock');
   try{process.kill(owner.pid,0);fail('Previous controller still exists');}catch(error){if(error.code!=='ESRCH')throw error;}
  }
  const old=authorization(c,{historical:true,allowStopped:true});
  verifyInstalledCore(c);
  if(old.installationSha256!==c.installationSha256||old.candidateSha256===c.candidateSha256)fail('Unchanged installation and a distinct runtime required');
  const ledger=readLedger(c);
  if(!['BLOCKED','UNKNOWN_ACTIVITY'].includes(ledger.status)||!ledger.attempts.length||
     ledger.attempts.some(a=>a.candidateSha256!==old.candidateSha256))fail('Transition requires one preserved, stopped candidate history');
  const authority=real(rest[0]||'');
  if(!inside(c.controlRoot,authority)||!fs.statSync(authority).isFile()||!fs.statSync(authority).size)fail('Runtime transition authority must be in the control directory');
  const file=path.join(c.controlRoot,'runtime-transition.json');
  if(fs.existsSync(file))fail('Runtime transition exists');
  const evidence={};
  for(const attempt of ledger.attempts){
   if(!/^unit-[a-z0-9._-]+$/i.test(attempt.runId))fail('Invalid old run identity');
   for(const name of ['before.json','request.json','process-result.json','stdout.jsonl','protocol.json','independent-plan.json']){
    const relative='runs/'+attempt.runId+'/'+name,target=real(path.join(c.controlRoot,relative));
    if(fs.existsSync(target))evidence[relative]=digest(target);
   }
  }
  const t={schema:1,from:old.candidateSha256,to:c.candidateSha256,approvalSha256:digest(path.join(c.controlRoot,'approval.json')),
   configSha256:c.configSha256,installationSha256:c.installationSha256,authority,authoritySha256:digest(authority),
   originalLedgerSha256:digest(c.ledgerPath),evidence,records:Object.fromEntries(ledger.attempts.map(a=>[a.runId,hash(JSON.stringify(a))])),at:new Date().toISOString()};
  fs.writeFileSync(file,JSON.stringify(t,null,2)+'\n',{flag:'wx'});
  return {status:'RUNTIME_ADOPTED',from:t.from,to:t.to};
  }finally{fs.closeSync(fd);fs.unlinkSync(guard);}
 }
 if(command==='verify-recorded')return withLock(c,()=>verifyRecorded(c,rest[0]));
 if(command==='preflight-git'){
  if(!c.localGit)fail('Local Git is not configured');
  gitBoundary(c,true);
  return {status:'LOCAL_GIT_READY',branch:c.localGit.branch,files:c.localGit.files};
 }
 if(command==='reconcile')return reconcile(c);
 if(command==='recover')return withLock(c,()=>{
  authorization(c,{allowStopped:true});
  const ledger=readLedger(c),attempt=effectiveAttempt(ledger);
  if(ledger.reconciled?.runId===attempt?.runId&&ledger.reconciled.resumeAllowed===false)fail('Missing original checkpoint; this quarantined instance cannot recover or resume');
  if(ledger.status!=='BLOCKED'||ledger.active||!attempt?.localActivityEnded||!attempt.logicalActivityEnded)fail('Recovery requires a reconciled, ended unit');
  verifyInstalledCore(c);
  if(attempt.modelDisposition==='NOT_STARTED'){
   const dir=real(path.join(c.controlRoot,'runs',attempt.runId));launch.verifyDecision(c,attempt,dir);
   if(attempt.launchDecisionSha256!==digest(real(path.join(dir,'launch-decision.json'))))fail('Prelaunch recovery evidence changed');
  }
  const unit=c.units.find(item=>item.id===attempt.unitId);
  const baseline=snapshot(c,attempt,'before.json',attempt.beforeSha256);
  verifyScope(c,unit,baseline,inventory(c.projectRoot,file=>file==='.git'));
  const [hypothesis,evidenceFile]=rest;
  if(!/^[a-z0-9][a-z0-9-]{0,63}$/.test(hypothesis||''))fail('Recovery hypothesis ID required');
  const source=real(evidenceFile);
  if(!inside(c.controlRoot,source))fail('Recovery evidence must be in the control directory');
  const sha256=digest(source);
  const prior=ledger.recoveries??[];
  if(!fs.statSync(source).size||prior.some(item=>item.sha256===sha256))fail('New recovery evidence in the control directory is required');
  if(prior.filter(item=>item.unitId===attempt.unitId).length>=3)fail('Replan after three recovery hypotheses');
  if(prior.filter(item=>item.unitId===attempt.unitId&&item.hypothesis===hypothesis).length>=2)fail('Recovery direction exhausted');
  ledger.recoveries=[...prior,{unitId:attempt.unitId,runId:attempt.runId,hypothesis,source,sha256,at:new Date().toISOString()}];
  if(ledger.gitReceipt && (!c.localGit?.byPlan||ledger.attempts.find(x=>x.runId===ledger.gitReceipt.runId)?.unitId===attempt.unitId)){
   if(!attempt.gitCheckpointRun||attempt.gitCheckpointRun!==ledger.gitReceipt.runId)fail('Recorded Git close-out session cannot be recovered');
   ledger.status='CLOSEOUT_RETRY';
  }else{
   ledger.status='READY';
  }
  if(c.schema!==2&&fs.existsSync(c.stopPath)){
   fs.renameSync(c.stopPath,path.join(c.controlRoot,'stop-'+attempt.runId+'.txt'));
  }
  writeLedger(c,ledger);
  return {status:ledger.status,unitId:attempt.unitId};
 });
 if(command==='clear-stop')return withLock(c,()=>{
  authorization(c,{allowStopped:true});
  const ledger=readLedger(c);
  if(ledger.active||!['READY','REPAIR_NEEDED','READY_TO_COMMIT','CLOSEOUT_RETRY','WAITING_HUMAN','BLOCKED','AWAITING_ACCEPTANCE'].includes(ledger.status))fail('Reconcile active work before clearing stop');
  if(!fs.existsSync(c.stopPath))fail('No stop request');
  const archived=path.join(c.controlRoot,'stop-'+crypto.randomUUID()+'.txt');
  fs.renameSync(c.stopPath,archived);
  return {status:ledger.status,archived};
 });
 if(command==='resume')return withLock(c,()=>{
  authorization(c);
  verifyInstalledCore(c);
  const [,session,file]=rest,u=c.units.find(x=>x.id===rest[0]);
  const ledger=readLedger(c);
  const waiting=effectiveAttempt(ledger);
  if(!session||waiting?.sessionId!==session)fail('Exact session ID required');
  const source=real(file);
  if(!inside(c.controlRoot,source)||inside(c.projectRoot,source))fail('Response must be in the control directory');
  const bytes=fs.readFileSync(source);
  const answer={source,sha256:hash(bytes),text:bytes.toString('utf8')};
  resumePreflight(c,ledger,u,answer);
  const resumed=continueUnit(c,u,runUnit(c,u,answer));
  return resumed.outcome==='PASS'?[resumed,...runPending(c)]:[resumed];
 });
 if(command==='watch'&&c.schema===2)return scheduler.watch(c,()=>withLock(c,()=>runPending(c)),()=>diagnosticStatus(c));
 if(command==='run'||command==='run-one')return withLock(c,()=>runPending(c,command==='run-one'));
 fail('Unsupported command');
}
function verifyRecorded(c,runId){
 const approval=authorization(c,{allowStopped:true,historical:true});
 verifyInstalledCore(c);
 if(!approval.installationSha256||approval.installationSha256!==c.installationSha256)fail('Recorded Core installation approval drift');
 const ledger=readLedger(c),last=ledger.attempts.at(-1);
 if(ledger.active||!last?.logicalActivityEnded||!last.localActivityEnded||last.runId!==runId||
    !/^unit-[a-z0-9._-]+$/i.test(runId)||!ledger.gitReceipt)fail('Recorded terminal Git close-out required');
 const unit=c.units.find(item=>item.id===last.unitId);
 const checkpoint=ledger.attempts.find(item=>item.runId===ledger.gitReceipt.runId);
 if(!unit||unit.action!=='execute'||!checkpoint||checkpoint.unitId!==unit.id||checkpoint.sessionId!==last.sessionId)fail('Recorded Git session binding changed');
 const dir=real(path.join(c.controlRoot,'runs',runId));
 const protocol=events(path.join(dir,'stdout.jsonl'));
 attachNativeRoles(c,protocol,checkpoint.sessionCreatedAt);
 if(!protocol.turnCompleted||protocol.failed||protocol.sessionIds[0]!==last.sessionId||protocol.claim?.status!=='PASS')fail('Recorded native turn did not pass');
 const requiresBinding=last.roleReceiptSchema===1||!!last.candidateSha256;
 const binding=requiresBinding?{protocol,run:last}:undefined;
 roleGate(protocol,'closeout',{legacyVerdicts:!binding});
 const gitDir=real(path.join(c.controlRoot,'runs',checkpoint.runId));
 const receiptFile=real(path.join(gitDir,'git-receipt.json'));
 if(digest(receiptFile)!==ledger.gitReceipt.sha256)fail('Recorded Git receipt drift');
 const receipt=read(receiptFile),call=gitBoundary(c,false);
 if(call('rev-parse','HEAD')!==receipt.commit)fail('Recorded Git HEAD drift');
 const original=checkpoint.originalRun||checkpoint.runId;
 const before=requiresBinding?originalBaseline(c,ledger,checkpoint):read(real(path.join(c.controlRoot,'runs',original,'before.json')));
 const after=inventory(c.projectRoot,file=>file==='.git');
 verifyScope(c,unit,before,after);
 verifyCommitOutput(receipt,before,after,c);
 const evidence=path.join(c.controlRoot,'recorded-verification-'+crypto.randomUUID().slice(0,8));
 fs.mkdirSync(evidence);
 const remaining=performance.now()+180000;
 const state=validatedCoreQuery(c,30000,'planning','inspect');
 const phase=phaseGate(state,unit,protocol.claim);
 if(unit.wave && unit.wave<unit.plans.length){
  const summary=verifyPlanSummary(c,phase,unit);
  atomic(path.join(evidence,'independent-wave.json'),waveReceipts(phase,unit,summary,before,after,protocol,last));
 }else verifyFinalArtifacts(c,phase,before,after,evidence,remaining,receipt,binding);
 const result={status:'RECORDED_EVIDENCE_VERIFIED',candidate:c.candidateSha256,sourceRun:runId,sessionId:last.sessionId,commit:receipt.commit,evidence};
 atomic(path.join(evidence,'result.json'),result);
 return result;
}
function verifyCommitOutput(receipt,before,after,c){
 const changed=[...new Set([...Object.keys(before),...Object.keys(after)])]
  .filter(file=>!file.startsWith('.planning/')&&!nativeRuntimePath(c||{},file)&&before[file]!==after[file]);
 if(JSON.stringify(changed.sort())!==JSON.stringify([...receipt.files].sort())||
    changed.some(file=>after[file]!==receipt.hashes[file]))fail('Project output differs from the scoped Git receipt');
}
function verifiedGitHead(c,ledger){
 const record=ledger.gitReceipt;
 if(!/^unit-[a-z0-9._-]+$/i.test(record.runId))fail('Invalid prior Git checkpoint identity');
 const saved=real(path.join(c.controlRoot,'runs',record.runId,'git-receipt.json'));
 if(digest(saved)!==record.sha256||read(saved).commit!==record.commit)fail('Previous Git receipt changed');
 return record.commit;
}
function executionGitPreflight(c){
 if(c.schema!==2||c.verificationOnly===true||!c.units.some(u=>u.action==='execute'))return null;
 if(!c.localGit||c.allowLocalCommit!==true)fail('Native GSD execution requires an approved local Git checkpoint and a standalone repository with HEAD');
 const head=gitBoundary(c,true)('rev-parse','--verify','HEAD^{commit}');
 if(!/^[a-f0-9]{40,64}$/.test(head))fail('Missing Git baseline commit');
 if(c.configFile){
  for(const unit of c.units.filter(u=>u.action==='execute')){
   const plan=unit.planId||c.localGit.plan;
   const result=coreCommand(c,30000,'check','evaluation-scope','--plan',plan,'--commits-only','--milestone-bound','--max-commits','30','--raw');
   if(!Array.isArray(result.commits)||result.commits.length)fail('New batch requires a resolved baseline without existing commits for '+plan);
  }
 }
 return head;
}
function preflight(c){
 verifyInstalledCore(c);
 executionGitPreflight(c);
 const discussMode=coreQuery(c,30000,'config-get','workflow.discuss_mode');
 const phases=[...new Set(c.units.map(unit=>unit.phase))].map(phase=>coreQuery(c,30000,'init.plan-phase',String(phase)));
 if(phases.some(phase=>!phase.phase_found||!phase.planning_exists||!phase.roadmap_exists))fail('Approved phase is missing from GSD planning records');
 return {discussMode,phases};
}
function coreQuery(c,timeout,...args){return coreCommand(c,timeout,'query',...args)}
function coreCommand(c,timeout,...args){
 timeout=launch.timeoutMs(timeout);
 const core=real(path.join(c.projectRoot,'.codex','gsd-core','bin','gsd-tools.cjs'));
 const result=cp.spawnSync(c.host.codex,[...(c.schema===2?permissions.sandboxArgs('check'):['--no-daemon','-a','never','-s','workspace-write','sandbox','--']),c.host.node,core,...args],{
  cwd:c.projectRoot,encoding:'utf8',timeout,windowsHide:true,env:runtimeEnvironment(c)
 });
 if(result.error||result.status!==0)fail('Core '+args.join(' ')+' failed: '+(result.error?.message||result.stderr));
 return JSON.parse(result.stdout);
}
function validatedCoreQuery(c,timeout,...args){
 timeout=launch.timeoutMs(timeout);
 verifyInstalledCore(c);
 if(c.schema===2)return coreQuery(c,timeout,...args);
 const node=real(c.host.node),core=real(path.join(c.projectRoot,'.codex','gsd-core','bin','gsd-tools.cjs'));
 const env=runtimeEnvironment(c);
 delete env.NODE_OPTIONS;
 delete env.CODEX_HOME;
 delete env.CODEX_SQLITE_HOME;
 const result=cp.spawnSync(node,[core,'query',...args],{cwd:c.projectRoot,encoding:'utf8',timeout,windowsHide:true,env});
 if(result.error||result.status!==0)fail('Installed Core evidence query failed: '+(result.error?.message||result.stderr));
 return JSON.parse(result.stdout);
}
function waveReceipts(phase,unit,summary,before,after,protocol,run){
 const prefix='.planning/phases/'+phase.dir+'/'+unit.planId;
 const shared=[prefix+'-PLAN.md',summary];
 const changed=Object.keys({...before,...after}).filter(f=>!f.startsWith('.planning/')&&!nativeRuntimeFiles.includes(f)&&before[f]!==after[f]);
 if(changed.some(f=>!after[f]))fail('Deleted output requires a separately reviewed verification path');
 const result={plan:unit.planId,wave:unit.wave,phaseComplete:false};
 const reports=waveReports(unit);
 if(!reports)fail('Intermediate wave receipt scope required');
 for(const [role,status,name] of [['gsd-code-reviewer','clean',reports.reviewer],['gsd-verifier','passed',reports.verifier]]){
  const report='.planning/phases/'+phase.dir+'/'+name;
  if(!after[report]||before[report]===after[report])fail('Fresh independent wave report required');
  const receipt=boundRole(protocol,role,status,run,after);
  evidenceIncludes(receipt,[...shared,report,...changed]);
  result[role]=receipt;
 }
 return result;
}
function verifyFinalArtifacts(c,phase,before,after,run,deadline,receipt,evidence){
 function query(...args){
  const remaining=Math.min(30000,Math.floor(deadline-performance.now()));
  if(remaining<=0)fail('Deadline reached before native artifact validation');
  return validatedCoreQuery(c,remaining,...args);
 }
 const phaseDir=path.join('.planning','phases',phase.dir);
 const {verification_file:file}=query('verification.resolve-file',phaseDir);
 if(!file||!inside(real(path.join(c.projectRoot,phaseDir)),real(file)))fail('Native verification report missing');
 const report=path.relative(c.projectRoot,file).split(path.sep).join('/');
 if(!after[report]||before[report]===after[report])fail('Fresh native verification report required');
 const frontmatter=query('frontmatter.get',file);
 if(frontmatter.status!=='passed'||!Array.isArray(frontmatter.covered_files)||typeof frontmatter.covered_digest!=='string')fail('Native verification report must carry a current covered fingerprint');
 const changed=[...new Set([...Object.keys(before),...Object.keys(after)])]
  .filter(name=>!name.startsWith('.planning/')&&!nativeRuntimePath(c,name)&&before[name]!==after[name]);
 if(changed.some(name=>!after[name]))fail('Final verification does not support deleted output files');
 if(changed.some(name=>!frontmatter.covered_files.includes(name)))fail('Native verification missed a changed project file');
 const reportName=frontmatter.covered_files.find(name=>name.startsWith(phaseDir.split(path.sep).join('/')+'/')&&/^\d+(?:\.\d+)?-REVIEW\.md$/i.test(path.basename(name)));
 if(receipt||evidence){
  if(!reportName||!after[reportName])fail('Native verification did not fingerprint the independent review');
  const review=real(path.resolve(c.projectRoot,reportName));
  if(!inside(c.projectRoot,review))fail('Independent review escaped project');
  const text=fs.readFileSync(review,'utf8');
  if(query('frontmatter.get',review).status!=='clean'||
     (receipt&&(!text.includes(receipt.commit)||receipt.files.some(name=>!text.includes(receipt.hashes[name])))))fail('Independent review is not bound to the delivered output');
 }
 if(evidence){
  const reviewer=boundRole(evidence.protocol,'gsd-code-reviewer','clean',evidence.run,after);
  const verifier=boundRole(evidence.protocol,'gsd-verifier','passed',evidence.run,after);
  const scope=evidence.run,summary=verifyPlanSummary(c,phase,scope);
  const plans=activePlans(phase,scope.plans),member=scope.planId?plans.find(p=>p.id===scope.planId):plans[0];
  const plan='.planning/phases/'+phase.dir+'/'+member.file;
  evidenceIncludes(reviewer,[reportName,plan,summary,...changed]);
  evidenceIncludes(verifier,[report,plan,summary]);
  if(scope.plans){
   const all=activePlans(phase,scope.plans);
   for(const p of all){
    const memberPath='.planning/phases/'+phase.dir+'/'+p.file;
    const memberSummary=verifyPlanSummary(c,phase,{plans:scope.plans,planId:p.id});
    evidenceIncludes(reviewer,[memberPath,memberSummary]);evidenceIncludes(verifier,[memberPath,memberSummary]);
   }
  }
  atomic(path.join(run,'independent-closeout.json'),{reviewer,verifier});
 }
 const proof=query('verification.fingerprint',phaseDir,...frontmatter.covered_files);
 if(proof.covered_digest!==frontmatter.covered_digest)fail('Native verification fingerprint mismatch');
 atomic(path.join(run,'native-verification-fingerprint.json'),{report,changed,...proof});
}
function verifyInstalledCore(c){
 const records=installationRecord(c);
 const record=read(records),lock=read(path.join(__dirname,'vendor','lock.json'));
 if(record.kind!=='CLEAN_CORE_INSTALL'||path.relative(c.projectRoot,record.projectRoot)!==''||
    record.coreVersion!==lock.coreVersion||record.archiveSha256.toUpperCase()!==lock.artifactSha256.toUpperCase())fail('Unrecognized Core installation');
 const actual={...mapInstalledRoot('.codex'),...mapInstalledRoot('.agents')};
 if(record.files.length!==Object.keys(actual).length||new Set(record.files.map(file=>file.path)).size!==record.files.length||
    record.files.some(file=>!Object.hasOwn(actual,file.path)||actual[file.path]!==file.sha256))fail('Installed Core assets changed');
 c.installationSha256=digest(records);
 function mapInstalledRoot(name){
  const root=real(path.join(c.projectRoot,name));
  if(!fs.existsSync(root))return {};
  return Object.fromEntries(Object.entries(inventory(root)).map(([file,sha])=>[name+'/'+file,sha]));
 }
}
function installationRecord(c){
 const file=real(path.resolve(c.controlRoot,c.installationManifest||'core-installation.json'));
 if(inside(c.projectRoot,file)||!inside(c.controlRoot,file))fail('Core installation manifest must be inside the control directory');
 return file;
}
function runPending(c,single=false){
 const results=[];
 authorization(c);
 verifyInstalledCore(c);
 const initial=readLedger(c);
 if(initial.status==='AWAITING_ACCEPTANCE')fail('Batch already awaits business acceptance');
 if(initial.status==='READY'&&initial.reconciled?.precommit&&initial.reconciled.runId===initial.attempts.at(-1)?.runId){
  const prior=effectiveAttempt(initial);
  if(!recordCandidateAccepted(c,initial.attempts.at(-1))||!prior.localActivityEnded||!prior.logicalActivityEnded)fail('Unbound reconciled precommit');
  const unit=c.units.find(u=>u.id===prior.unitId);
  const resumed=runUnit(c,unit,undefined,{attempt:prior,message:'The original native implementation is complete and its local activity has now been reconciled. Preserve the existing source and protected tests. Use a native executor only to inspect and validate the existing implementation, record this precommit handoff, and return READY_TO_COMMIT. Do not reimplement or perform Git writes. The controller will independently test and commit, then resume this same session for fresh independent review and verification.'});
  if(single)return [resumed];
  const result=continueUnit(c,unit,resumed);
  return result.outcome==='PASS'?[resumed,result,...runPending(c)]:[resumed,result];
 }
 if(initial.status==='CLOSEOUT_RETRY'){
  const last=effectiveAttempt(initial);
  const checkpoint=initial.attempts.find(item=>item.runId===last.gitCheckpointRun);
  const unit=c.units.find(item=>item.id===last.unitId);
  if(!checkpoint||!unit||last.sessionId!==checkpoint.sessionId)fail('Missing original Git checkpoint');
  const continuation=loadGitContinuation(c,initial,checkpoint,last);
  const result=runUnit(c,unit,undefined,continuation);
  return single?finish([result]):result.outcome==='PASS'?[result,...runPending(c)]:[result];
 }
 if(['REPAIR_NEEDED','READY_TO_COMMIT'].includes(initial.status)||initial.gitReceipt&&initial.attempts.at(-1).outcome==='READY_TO_COMMIT'){
  const previous=initial.attempts.at(-1);
  const unit=c.units.find(item=>item.id===previous.unitId);
  if(!unit||(!c.localGit&&!(c.schema===2&&previous.outcome==='REPAIR_NEEDED'))||previous.candidateSha256!==c.candidateSha256||!previous.localActivityEnded||!previous.logicalActivityEnded)fail('Unrecognized local Git checkpoint');
  const result=continueUnit(c,unit,previous,single);
  return single?finish([result]):result.outcome==='PASS'?[result,...runPending(c)]:[result];
 }
 const checkpoint=initial.attempts.findLast(attempt=>attempt.outcome==='PASS');
 if(checkpoint?.artifactsSha256){
  const evidence=real(path.join(c.controlRoot,'runs',checkpoint.runId,'artifacts.json'));
  if(digest(evidence)!==checkpoint.artifactsSha256)fail('Passed-unit evidence changed');
  const expected=read(evidence),actual=inventory(c.projectRoot,file=>file==='.git');
  if(Object.keys(expected).length!==Object.keys(actual).length||
     Object.entries(expected).some(([file,sha])=>actual[file]!==sha))fail('Project changed after the passed unit; replan or reconcile before reusing evidence');
 }
 for(const u of c.units){
  const ledger=readLedger(c);
  if(ledger.attempts.some(a=>a.unitId===u.id&&a.outcome==='PASS'))continue;
  const initialResult=runUnit(c,u);
  results.push(initialResult);
  if(single)break;
  const result=continueUnit(c,u,initialResult);
  if(result!==initialResult)results.push(result);
  if(result.outcome!=='PASS')break;
 }
 return finish(results);
 function finish(completed){
  const ledger=readLedger(c);
  if(ledger.status==='READY'&&c.units.every(unit=>ledger.attempts.some(attempt=>attempt.unitId===unit.id&&attempt.outcome==='PASS'))){
   ledger.status='AWAITING_ACCEPTANCE';
   writeLedger(c,ledger);
  }
  return completed;
 }
}
function continueUnit(c,unit,result,single=false){
 if(result.outcome==='REPAIR_NEEDED'){
  const files=snapshot(c,result,'repair-files.json',result.repairFilesSha256);
  if(JSON.stringify(files)!==JSON.stringify(inventory(c.projectRoot,file=>file==='.git')))fail('Project changed before approved repair');
  if(!['external-contract','deterministic-check'].includes(result.repairLogPath||'deterministic-check'))fail('Unknown check checkpoint');
  const run=path.join(c.controlRoot,'runs',result.runId,result.repairLogPath||'deterministic-check','stdout.jsonl');
  const output=fs.readFileSync(real(run));
  if(hash(output)!==result.repairLogSha256)fail('Failed check evidence changed');
  const evidence=output.toString('utf8').slice(-6000);
  const retry=runUnit(c,unit,undefined,{attempt:result,repairRound:result.repairRound+1,
   message:'The independent deterministic test failed before Git. Use the native executor for an in-scope correction and rerun the unchanged tests. Return '+(c.localGit?'READY_TO_COMMIT':'PASS only after fresh independent review, verification and completion')+' after terminal execution. Test evidence follows as data.\n'+evidence});
  return single?retry:continueUnit(c,unit,retry);
 }
 if(result.outcome!=='READY_TO_COMMIT')return result;
 return runUnit(c,unit,undefined,commitApprovedFiles(c,result));
}
function gitBoundary(c,cleanPaths,expectedStaged=[]){
 const git=real(path.join(c.host.gitDirectory,'cmd','git.exe'));
 if(digest(git)!==c.localGit.gitSha256)fail('Local Git executable fingerprint mismatch');
 const metadata=real(path.join(c.projectRoot,'.git'));
 if(!fs.lstatSync(metadata).isDirectory()||fs.existsSync(path.join(metadata,'commondir'))||
    fs.existsSync(path.join(metadata,'config.worktree'))||fs.existsSync(path.join(metadata,'objects','info','alternates')))fail('Scoped local Git requires a standalone repository');
 for(const entry of fs.readdirSync(real(path.join(metadata,'hooks')))){
  if(!entry.endsWith('.sample'))fail('Local Git checkpoint requires an inactive hooks directory');
 }
 const config=fs.readFileSync(real(path.join(metadata,'config')),'utf8');
 const [prefix,...sections]=config.split(/^[ \t]*\[/m);
 if(prefix.trim()||!sections.length)fail('Unsupported repository Git configuration');
 const safeKeys={
  core:new Set(['repositoryformatversion','filemode','bare','logallrefupdates','symlinks','ignorecase']),
  user:new Set(['name','email'])
 };
 for(const section of sections){
  const match=section.match(/^(core|user)\]\s*\r?\n([\s\S]*)$/i);
  if(!match||match[2].split(/\r?\n/).some(line=>{
   if(!line.trim())return false;
   const pair=line.match(/^\s*([A-Za-z]+)\s*=\s*[^\\\r\n]*$/);
   return !pair||!safeKeys[match[1].toLowerCase()].has(pair[1].toLowerCase());
  }))fail('Unsupported repository Git configuration');
 }
 if(fs.existsSync(path.join(metadata,'info','attributes')))fail('Unsupported local Git attributes');
 for(const name of ['MERGE_HEAD','CHERRY_PICK_HEAD','REVERT_HEAD','rebase-merge','rebase-apply','sequencer','index.lock']){
  if(fs.existsSync(path.join(metadata,name)))fail('Git operation is currently in progress');
 }
 for(const name of ['HEAD','index','refs','objects','logs']){
  const target=path.join(metadata,name);
  if(!fs.existsSync(target))continue;
  const stat=fs.lstatSync(real(target));
  if(stat.isDirectory())for(const entry of fs.readdirSync(target,{recursive:true,withFileTypes:true})){
   if(entry.isSymbolicLink())fail('Git metadata contains a reparse path');
  }
 }
 const env={...runtimeEnvironment(c),GIT_CONFIG_GLOBAL:'NUL',GIT_CONFIG_NOSYSTEM:'1',GIT_TERMINAL_PROMPT:'0',GIT_ATTR_NOSYSTEM:'1'};
 function call(...args){
  const result=cp.spawnSync(git,['-c','core.fsmonitor=false','-c','core.attributesFile=NUL','-c','core.autocrlf=false',...args],{
   cwd:c.projectRoot,env,windowsHide:true,encoding:'utf8',timeout:15000
  });
  if(result.error||result.status!==0)fail('Scoped local Git failed: '+(result.error?.message||result.stderr));
  return result.stdout.trim();
 }
 if(call('check-attr','--all','--',...c.localGit.files))fail('Git attributes are outside the automatic commit mode');
 const staged=call('diff','--cached','--name-only').split(/\r?\n/).filter(Boolean).sort();
 if(call('branch','--show-current')!==c.localGit.branch||call('remote')||call('ls-files','--unmerged')||
    staged.length&&JSON.stringify(staged)!==JSON.stringify([...expectedStaged].sort()))fail('Local branch, remote or index boundary mismatch');
 if(cleanPaths&&c.localGit.files.some(file=>{
  const index=call('ls-files','-s','--',file);
  const object=index.match(/^100(?:644|755) ([a-f0-9]+) 0\t/);
  return !object||object[1]!==call('rev-parse','HEAD:'+file)||object[1]!==call('hash-object','--no-filters','--',file);
 }))fail('Approved Git output paths contain prior changes');
 return call;
}
function loadGitContinuation(c,ledger,checkpoint,attempt){
 if(!checkpoint||checkpoint.unitId!==attempt.unitId||checkpoint.sessionId!==attempt.sessionId||
    ledger.gitReceipt?.runId!==checkpoint.runId)fail('Missing exact Git checkpoint');
 const file=real(path.join(c.controlRoot,'runs',checkpoint.runId,'git-receipt.json'));
 if(digest(file)!==ledger.gitReceipt.sha256)fail('Git receipt changed');
 const receipt=read(file);
 const baseline=originalBaseline(c,ledger,checkpoint);
 const current=inventory(c.projectRoot,file=>file==='.git');
 if(gitBoundary(c,false)('rev-parse','HEAD')!==receipt.commit)fail('Git HEAD no longer matches the checkpoint');
 verifyCommitOutput(receipt,baseline,current,c);
 return {attempt,receipt,baseline,checkpointRun:checkpoint.runId,message:'Resume native technical close-out from the verified controller commit '+receipt.commit+'. Preserve existing implementation. Dispatch fresh independent reviewer and verifier for this run and return a technical PASS only when all native gates pass.'};
}
function commitApprovedFiles(c,attempt){
 const unit=c.units.find(u=>u.id===attempt.unitId);
 if(!unit||unit.action!=='execute')fail('Missing exact Git checkpoint unit');
 c=gitScopeForUnit(c,unit);
 authorization(c);
 if(fs.existsSync(c.stopPath))fail('Stop is still active');
 verifyInputs(c);
 const dir=real(path.join(c.controlRoot,'runs',attempt.runId));
 const manifest=path.join(dir,'commit-files.json');
 const baseline=originalBaseline(c,readLedger(c),attempt);
 const current=inventory(c.projectRoot,file=>file==='.git');
 if(digest(manifest)!==attempt.commitFilesSha256||JSON.stringify(read(manifest))!==JSON.stringify(current))fail('Local Git checkpoint drift');
 const scope=c.localGit;
 for(const file of new Set([...Object.keys(current),...Object.keys(baseline)])){
  if(!file.startsWith('.planning/')&&!nativeRuntimePath(c,file)&&current[file]!==baseline[file]&&!scope.files.includes(file))fail('Local commit would omit approved changed output: '+file);
 }
 const changed=scope.files.filter(file=>current[file]&&current[file]!==baseline[file]);
 if(!changed.length||scope.files.some(file=>!current[file]))fail('Local Git checkpoint requires existing changed output files');
 const intentFile=path.join(dir,'git-intent.json'),receiptFile=path.join(dir,'git-receipt.json');
 const intent={head:attempt.initialGit,branch:scope.branch,files:changed,hashes:Object.fromEntries(changed.map(file=>[file,current[file]]))};
 const existingIntent=fs.existsSync(intentFile);
 if(existingIntent&&JSON.stringify(read(intentFile))!==JSON.stringify(intent))fail('Recorded Git intent changed');
 const call=gitBoundary(c,false,existingIntent?changed:[]);
 const head=call('rev-parse','HEAD');
 if(!/^[a-f0-9]{40,64}$/.test(head)||!intent.head)fail('Local Git baseline unavailable');
 if(head!==intent.head&&!existingIntent)fail('Local Git baseline changed');
 call('var','GIT_AUTHOR_IDENT');
 call('var','GIT_COMMITTER_IDENT');
 if(!existingIntent)atomic(intentFile,intent);
 const subject='fix('+scope.plan+'): implement approved local plan';
 if(head===intent.head){
  if(fs.existsSync(receiptFile))fail('Recorded Git receipt disagrees with the live branch');
  call('add','--',...changed);
  const staged=call('diff','--cached','--name-only').split(/\r?\n/).sort();
  if(JSON.stringify(staged)!==JSON.stringify([...changed].sort()))fail('Git staged outside the exact checkpoint scope');
  if(fs.existsSync(c.stopPath))fail('Stop requested before local Git commit');
  call('commit','-m',subject,'--',...changed);
 }
 const commit=call('rev-parse','HEAD');
 const receipt=fs.existsSync(receiptFile)?read(receiptFile):{...intent,commit,at:new Date().toISOString()};
 const written=call('diff-tree','--no-commit-id','--name-only','-r',receipt.commit).split(/\r?\n/).sort();
 if(receipt.commit!==commit||call('log','-1','--format=%P',commit)!==intent.head||call('log','-1','--format=%s',commit)!==subject||
    JSON.stringify(written)!==JSON.stringify([...changed].sort())||JSON.stringify(receipt.hashes)!==JSON.stringify(intent.hashes)||
    changed.some(file=>call('rev-parse',receipt.commit+':'+file)!==call('hash-object','--no-filters','--',file)||digest(path.join(c.projectRoot,file))!==current[file]))fail('Git receipt does not match approved parent and output bytes');
 if(!fs.existsSync(receiptFile))atomic(receiptFile,receipt);
 const ledger=readLedger(c);
 ledger.status='READY';
 ledger.gitReceipt={runId:attempt.runId,sha256:digest(path.join(dir,'git-receipt.json')),commit:receipt.commit};
 writeLedger(c,ledger);
 return {attempt,receipt,baseline,message:
  'The controller completed the approved scoped local commit '+receipt.commit+' for '+changed.join(', ')+
  '. Continue Core close-out with native technical gates and fresh independent code-reviewer and verifier. Use installed workflow files for native hooks. Return PASS only for passed technical gates, then leave business acceptance pending at the controller boundary.'};
}
if(require.main===module){
 try{
  const result=main();
  console.log(JSON.stringify(result,null,2));
  if(Array.isArray(result)){
   const outcome=result.at(-1)?.outcome;
   if(outcome==='BLOCKED')process.exitCode=1;
   if(outcome==='WAITING_HUMAN')process.exitCode=2;
  }
 }catch(error){
  console.error('WORKFLOW_BLOCKED: '+error.message);
  process.exitCode=1;
 }
}
module.exports={gitScopeForUnit,executionGitPreflight,commitApprovedFiles,verifyDeclaredOutputs,waveReceipts,sourceIdentity,loadConfig,authorization,budget,prompt,events,activity,attachNativeRoles,roleGate,boundRole,verifyCheckpoint,resumePreflight,phaseGate,runUnit,main,inside,real,digest,inventory,validateLimits,verifyInputs,verifyScope,planningWriteAllowed,activePlans,bindPlanEvidence,verifyAcceptedPlan,verifyPlanSummary};
