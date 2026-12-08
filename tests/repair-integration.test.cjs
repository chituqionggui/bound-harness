'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const cp = require('node:child_process');
const workflow = require('../workflow.cjs');
const vendor = require('../vendor/lock.json');

const spawn = cp.spawnSync;
const source = 'src/normalize.cjs';
const testFile = 'tests/normalize.test.cjs';
const phase = '.planning/phases/01-sample';
const plan = phase + '/01-01-PLAN.md';
const planCheck = phase + '/01-PLAN-CHECK.md';
const review = phase + '/01-REVIEW.md';
const verification = phase + '/01-VERIFICATION.md';
const branch = 'phase/repair';

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJson = (file, value) => write(file, JSON.stringify(value));
const writeEvents = (file, events) => write(file, events.map(event => JSON.stringify(event)).join('\n'));

function fixture(t, scenario) {
  const temp = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(temp, 'workflow-repair-'));
  t.after(() => {
    assert.equal(path.dirname(root), temp);
    assert.match(path.basename(root), /^workflow-repair-/);
    fs.rmSync(root, { recursive: true, force: true });
  });
  const project = path.join(root, 'project');
  const control = path.join(root, 'control');
  const runtime = path.join(root, 'synthetic-runtime');
  const projectFile = file => path.join(project, file);
  const batch = path.join(control, 'batch.json');
  const ledgerFile = path.join(control, 'ledger.json');
  const scope = path.join(control, 'scope.md');
  const core = '.codex/gsd-core/bin/gsd-tools.cjs';
  const gitDirectory = path.join(root, 'synthetic-git');
  const gitPort = path.join(gitDirectory, 'cmd', 'git.exe');
  const powershell = path.join(root, 'synthetic-pwsh');
  const codex = path.join(root, 'synthetic-codex');

  write(projectFile(source), "module.exports = 'baseline';\n");
  write(projectFile(testFile), [
    "const assert = require('node:assert/strict');",
    "const test = require('node:test');",

    "test('approved repair',()=>assert.equal(require('../src/normalize.cjs'), 'fixed'));",
    ''
  ].join('\n'));
  write(projectFile('requirements.md'), 'Only the approved source may be committed.\n');
  write(projectFile('KEEP.txt'), 'preserve this fixture file\n');
  write(projectFile('out-of-scope.txt'), 'preserve this unapproved output\n');
  write(scope, 'Synthetic controller integration only.\n');
  for (const file of [gitPort, powershell, codex]) write(file, 'Synthetic port marker.\n');

  const emptyGitConfig = path.join(root, 'empty.gitconfig');
  write(emptyGitConfig, '');
  const gitEnv = Object.fromEntries(['PATH', 'SystemRoot', 'WINDIR', 'COMSPEC', 'TMP', 'TEMP', 'PATHEXT']
    .filter(name => process.env[name]).map(name => [name, process.env[name]]));
  Object.assign(gitEnv, {
    GIT_CONFIG_GLOBAL: emptyGitConfig, GIT_CONFIG_SYSTEM: emptyGitConfig, GIT_CONFIG_NOSYSTEM: '1',
    GIT_ATTR_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0'
  });
  function git(...args) {
    const result = spawn('git', args, { cwd: project, env: gitEnv, encoding: 'utf8', windowsHide: true });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  }
  git('init', '-b', branch);
  fs.mkdirSync(projectFile('.git/hooks'), { recursive: true });
  git('config', '--local', 'user.name', 'Repair Fixture');
  git('config', '--local', 'user.email', 'repair@example.invalid');
  git('add', '--', source, testFile, 'requirements.md', 'KEEP.txt', 'out-of-scope.txt');
  git('commit', '-m', 'synthetic baseline');
  const baseline = git('rev-parse', 'HEAD');
  const testHash = workflow.digest(projectFile(testFile));
  write(projectFile(core), 'Synthetic Core port marker.\n');
  writeJson(path.join(control, 'core-installation.json'), {
    kind: 'CLEAN_CORE_INSTALL', projectRoot: project, coreVersion: vendor.coreVersion,
    archiveSha256: vendor.artifactSha256, files: [{ path: core, sha256: workflow.digest(projectFile(core)) }]
  });
  writeJson(batch, {
    schema: 1, projectRoot: project, controlRoot: control, approvalSource: scope,
    approvalSourceSha256: workflow.digest(scope),
    spec: { path: 'requirements.md', sha256: workflow.digest(projectFile('requirements.md')) },
    inputHashes: { 'KEEP.txt': workflow.digest(projectFile('KEEP.txt')) },
    host: {
      runtime, gitDirectory, node: process.execPath, nodeSha256: workflow.digest(process.execPath),
      pwsh: powershell, pwshSha256: workflow.digest(powershell), codex, codexSha256: workflow.digest(codex)
    },
    limits: { repairRounds: scenario.limit ?? 3 },
    remote: false, publish: false, allowLocalCommit: true,
    localGit: { branch, plan: '01-01', files: [source], gitSha256: workflow.digest(gitPort) },
    writePaths: [source, ...(scenario.changeTest ? [testFile] : [])],
    nativeRuntimePaths: scenario.runtimeArtifacts ? ['.gsd/.gitignore','.gsd/dispatch-isolation-sentinel.json'] : [],
    checkArgs: ['--test', testFile],
    acceptance:{schema:1,dependencyMode:'explicit-reviewed',assets:{[testFile]:testHash},dependencies:{[testFile]:{assets:[],implementation:[source]}},cases:['approved repair']},
    units: [{ id: 'plan', action: 'plan', phase: '1' }, { id: 'execute', action: 'execute', phase: '1' }]
  });
  const candidate = workflow.loadConfig(batch).candidateSha256;
  const testEnv = { ...process.env };
  delete testEnv.NODE_TEST_CONTEXT;
  const ledger = () => read(ledgerFile);
  const checks = [];
  const requests = [];
  const execSession = randomUUID();
  const modelPlanSession = randomUUID();
  const reports = [source, testFile, review];
  const fileHashes = files => Object.fromEntries(files.map(file => [file, workflow.digest(projectFile(file))]));
  const fingerprint = () => createHash('sha256').update(JSON.stringify(fileHashes(reports))).digest('hex');
  const sessionFile = (date, id) => path.join(runtime, 'codex-home', 'sessions', ...date.slice(0, 10).split('-'), 'fixture-'+id+'.jsonl');

  function terminal(request, dir, session, status, roles) {
    const timestamp = new Date().toISOString();
    const rows = [{ payload: { id: session, cwd: project } }, { timestamp, payload: { type: 'task_started' } }];
    const claimed = roles.map(([role, verdict, files]) => {
      const id = randomUUID();
      const agentPath = '/root/'+role;
      rows.push({ type: 'event_msg', timestamp, payload: { item: { type: 'SubAgentActivity', kind: 'started', agent_thread_id: id, agent_path: agentPath } } });
      const evidence = { schema: 1, candidate, run: request.runId, role, status: verdict, files: fileHashes(files) };
      const message = verdict ? 'GSD_EVIDENCE '+JSON.stringify(evidence) : 'Synthetic executor complete';
      writeEvents(sessionFile(timestamp, id), [
        { payload: { id, cwd: project, source: { subagent: { thread_spawn: { parent_thread_id: session, agent_path: agentPath, agent_role: role } } } } },
        { timestamp, payload: { type: 'task_complete', turn_id: randomUUID(), last_agent_message: message } }
      ]);
      return { role, id };
    });
    writeEvents(sessionFile(timestamp, session), rows);
    writeEvents(path.join(dir, 'stdout.jsonl'), [
      { type: 'thread.started', thread_id: session },
      { type: 'item.completed', item: { type: 'agent_message', text: 'WORKFLOW_RESULT '+JSON.stringify({ status, phase: '01', roles: claimed }) } },
      { type: 'turn.completed' }
    ]);
  }

  const finished = {
    processExited: true, observedProcessTreeEnded: true, evidenceComplete: true, persistenceFatal: false,
    stdoutStderrDrained: true, completedNaturally: true, failure: null, exitCode: 0
  };
  let implementations = 0;
  function host(executable, args) {
    if (executable === gitPort) return { status: 0, stdout: git(...args) };
    if (executable === process.execPath) {
      const query = args.slice(2).join(' ');
      let value;
      if (query === 'planning inspect') {
        value = { phases: [{
          phase_id: '01', scope: 'complete', dir: '01-sample', plan_count: 1, summary_count: 1,
          complete:true, plans: [{ id: '01-01', file: '01-01-PLAN.md', hasSummary: true, superseded:false, scope:'complete', tasks:[{status:'done',provenance:'task_scoped',agreement:'agreed'}] }], verification: { status: 'passed' }
        }] };
      } else if (query.endsWith('01-01-SUMMARY.md')) {
        value={phase:'01-sample',plan:'01',status:'complete'};
      } else if (query.startsWith('verification.resolve-file ')) {
        value = { verification_file: projectFile(verification) };
      } else if (query === 'frontmatter.get '+projectFile(review)) {
        value = { status: 'clean' };
      } else if (query === 'frontmatter.get '+projectFile(verification)) {
        value = read(projectFile(verification));
      } else {
        assert.match(query, /^verification\.fingerprint /);
        value = { covered_files: reports, covered_digest: fingerprint() };
      }
      return { status: 0, stdout: JSON.stringify(value) };
    }
    assert.equal(executable, powershell);
    if(args.includes('-RunPath')){
      return {status:0,stdout:JSON.stringify({processExited:true,stdoutStderrDrained:true,observations:[]})};
    }
    const requestPath = args[args.indexOf('-RequestPath')+1];
    const dir = path.dirname(requestPath);
    const request = read(requestPath);
    if (args.includes('-LocalCheck')) {
      const result = spawn(process.execPath, request.checkArgs, { cwd: project, env: testEnv, encoding: 'utf8' });
      assert.ifError(result.error);
      checks.push(result.status);
      if(scenario.sideEffect)fs.appendFileSync(projectFile(source),'// synthetic test process side effect\n');
      const stage = path.join(dir, 'deterministic-check');
      write(path.join(stage, 'stdout.jsonl'), result.stdout);
      writeJson(path.join(stage, 'process-result.json'), {
        ...finished, exitCode: result.status, observedProcessTreeEnded: !scenario.unknown
      });
      if (scenario.stop) write(path.join(control, 'STOP'), 'Synthetic stop request\n');
      return { status: scenario.unknown ? 20 : result.status === 0 ? 0 : 21 };
    }
    requests.push(request);
    if(scenario.runtimeArtifacts&&request.action!=='plan'){write(projectFile('.gsd/.gitignore'),'*\n');writeJson(projectFile('.gsd/dispatch-isolation-sentinel.json'),{kind:'SIMULATED_NATIVE_RUNTIME_RECORD',run:request.runId});}
    writeJson(path.join(dir, 'process-result.json'), finished);
    if (request.action === 'plan') {
      write(projectFile(plan), '# Fresh fixture plan\n');
      write(projectFile(planCheck), '# Independent fixture plan check\n');
      terminal(request, dir, modelPlanSession, 'PASS', [
        ['gsd-planner', null, []], ['gsd-plan-checker', 'passed', [plan, planCheck]]
      ]);
    } else if (ledger().gitReceipt) {
      assert.equal(request.sessionId, execSession);
      const commit = ledger().gitReceipt.commit;
      write(projectFile(review), commit+'\n'+workflow.digest(projectFile(source))+'\n');
      writeJson(projectFile(verification), { status: 'passed', covered_files: reports, covered_digest: fingerprint() });
      terminal(request, dir, execSession, 'PASS', [
        ['gsd-code-reviewer', 'clean', [...reports,plan,phase+'/01-01-SUMMARY.md']], ['gsd-verifier', 'passed', [verification, ...reports,plan,phase+'/01-01-SUMMARY.md']]
      ]);
    } else {
      if (request.action === 'resume') assert.equal(request.sessionId, execSession);
      const output = scenario.outputs[implementations++];
      assert.notEqual(output, undefined, 'unexpected extra implementation');
      write(projectFile(source), 'module.exports = '+JSON.stringify(output)+';\n');
      write(projectFile(phase+'/01-01-SUMMARY.md'), '# Fixture implementation\n');
      if (implementations > 1 && scenario.changeTest) fs.appendFileSync(projectFile(testFile), '// changed\n');
      if (implementations > 1 && scenario.outOfScope) write(projectFile('out-of-scope.txt'), 'changed\n');
      terminal(request, dir, execSession, 'READY_TO_COMMIT', [['gsd-executor', null, []]]);
      if(scenario.hostUnknown&&implementations===1)writeJson(path.join(dir,'process-result.json'),{...finished,observedProcessTreeEnded:false});
    }
    return { status: 0 };
  }

  function cli(command,...rest) {
    const argv = process.argv;
    try {
      process.argv = [...argv.slice(0, 2), command, batch,...rest];
      cp.spawnSync = host;
      return require('./legacy-fixture.cjs').dispatch(workflow);
    } finally {
      process.argv = argv;
      cp.spawnSync = spawn;
    }
  }
  cli('approve');
  return { cli, ledger, git, baseline, checks, requests, execSession, testHash, projectFile,control,project,candidate };
}

test('controller repairs first failed check in the same session, then commits once and rechecks', t => {
  const f = fixture(t, { outputs: ['bad', 'fixed'], limit: 1 });
  f.cli('run');
  const ledger = f.ledger();
  assert.equal(ledger.status, 'AWAITING_ACCEPTANCE',JSON.stringify(ledger.attempts.map(a=>a.failure)));
  assert.deepEqual(ledger.attempts.map(a => [a.outcome, a.repairRound]), [
    ['PASS', 0], ['REPAIR_NEEDED', 0], ['READY_TO_COMMIT', 1], ['PASS', 0]
  ]);
  assert.deepEqual(f.requests.slice(2).map(r => [r.action, r.sessionId]), [['resume', f.execSession], ['resume', f.execSession]]);
  assert.deepEqual(f.checks, [1, 0, 0]);
  assert.equal(f.git('rev-list', f.baseline+'..HEAD'), ledger.gitReceipt.commit);
  assert.equal(f.git('diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD'), source);
  assert.equal(workflow.digest(f.projectFile(testFile)), f.testHash);
});

test('controller allows a different failing output, then stops when it has seen the output before', t => {
  const f = fixture(t, { outputs: ['bad-1', 'bad-2', 'bad-1'] });
  f.cli('run');
  const ledger = f.ledger();
  assert.deepEqual(ledger.attempts.map(a => a.outcome), ['PASS', 'REPAIR_NEEDED', 'REPAIR_NEEDED', 'BLOCKED']);
  const [, first, second, last] = ledger.attempts;
  assert.notEqual(second.repairOutputSha256, first.repairOutputSha256);
  assert.equal(last.repairOutputSha256, first.repairOutputSha256);
  assert.equal(last.repairRound, 2);
  assert.equal(ledger.status, 'BLOCKED');
  assert.equal(f.git('rev-parse', 'HEAD'), f.baseline);
});

test('controller stops when an available repair was consumed even with different output', t => {
  const f = fixture(t, { outputs: ['bad-1', 'bad-2'], limit: 1 });
  f.cli('run');
  const ledger = f.ledger();
  assert.deepEqual(ledger.attempts.map(a => a.outcome), ['PASS', 'REPAIR_NEEDED', 'BLOCKED']);
  assert.notEqual(ledger.attempts[1].repairOutputSha256, ledger.attempts[2].repairOutputSha256);
  assert.equal(f.git('rev-parse', 'HEAD'), f.baseline);
});

for (const [label, scenario, failure, status] of [
  ['zero repair allowance', { limit: 0 }, /not PASS/, 'BLOCKED'],
  ['check side effect', { sideEffect: true }, /changed project content/, 'BLOCKED'],
  ['unknown test activity', { unknown: true }, /not PASS/, 'UNKNOWN_ACTIVITY']
]) {
  test('controller suppresses automatic repair for '+label, t => {
    const f = fixture(t, { outputs: ['bad'], ...scenario });
    f.cli('run');
    assert.equal(f.ledger().status, status);
    assert.equal(f.ledger().attempts.length, 2);
    assert.match(f.ledger().attempts.at(-1).failure, failure);
    assert.equal(f.git('rev-parse', 'HEAD'), f.baseline);
  });
}

for (const [label, scenario, failure] of [
  ['test mutation', { changeTest: true }, /Approved input changed/],
  ['out-of-scope change', { outOfScope: true }, /Out-of-scope file changed/]
]) {
  test('controller blocks a repair with '+label, t => {
    const f = fixture(t, { outputs: ['bad', 'fixed'], ...scenario });
    f.cli('run');
    assert.deepEqual(f.ledger().attempts.map(a => a.outcome), ['PASS', 'REPAIR_NEEDED', 'BLOCKED']);
    assert.match(f.ledger().attempts.at(-1).failure, failure);
    assert.deepEqual(f.checks, [1]);
    assert.equal(f.git('rev-parse', 'HEAD'), f.baseline);
  });
}

test('controller rechecks authorization before launching repair', t => {
  const f = fixture(t, { outputs: ['bad'], stop: true });
  assert.throws(() => f.cli('run'), /Authorization revoked or stop requested/);
  assert.equal(f.requests.length, 2);
  assert.equal(f.git('rev-parse', 'HEAD'), f.baseline);
});

test('reconciled precommit preserves implementation and uses one commit in the same session',t=>{
 const f=fixture(t,{outputs:['fixed','fixed'],hostUnknown:true});
 f.cli('run');
 assert.equal(f.ledger().status,'UNKNOWN_ACTIVITY');
 const old=f.ledger().attempts.at(-1);
 const lock=path.join(path.dirname(f.project),'.workflow-'+createHash('sha256').update(f.project.toLowerCase()).digest('hex').toUpperCase().slice(0,24)+'.lock');
 const owner=read(lock);
 // Synthetic crashed-controller identity, with real process and role ports mocked above.
 writeJson(lock,{...owner,pid:1073741823});
 write(path.join(f.control,'STOP'),'Preserve the recorded checkpoint while stopped.');
 const processFile=path.join(f.control,'runs',old.runId,'process-result.json');
 const originalProcess=fs.readFileSync(processFile);
 fs.appendFileSync(processFile,' ');
 assert.throws(()=>f.cli('reconcile'),/Recorded activity evidence changed/);
 assert.equal(f.ledger().status,'UNKNOWN_ACTIVITY');
 fs.writeFileSync(processFile,originalProcess);
 f.cli('reconcile');
 assert.equal(f.ledger().reconciled.precommit,true);
 assert.equal(f.ledger().status,'BLOCKED');
 assert.throws(()=>f.cli('run'),/Authorization revoked or stop requested/);
 const evidence=path.join(f.control,'recovery.md');
 write(evidence,'New process reconciliation has positive terminal evidence. Resume existing implementation only.');
 f.cli('recover','reconciled-terminal',evidence);
 f.cli('run');
 const ledger=f.ledger();
 assert.equal(ledger.status,'AWAITING_ACCEPTANCE',JSON.stringify(ledger.attempts.map(a=>a.failure)));
 assert.deepEqual(ledger.attempts.map(a=>a.outcome),['PASS','BLOCKED','READY_TO_COMMIT','PASS']);
 assert.deepEqual(ledger.attempts[1],old);
 assert.deepEqual(f.requests.slice(2).map(r=>[r.action,r.sessionId]),[['resume',f.execSession],['resume',f.execSession]]);
 assert.equal(f.git('rev-list',f.baseline+'..HEAD'),ledger.gitReceipt.commit);
 assert.equal(workflow.digest(f.projectFile(testFile)),f.testHash);
});

test('runtime adoption preserves old approval and rejects changed transition authority',t=>{
 const f=fixture(t,{outputs:['fixed'],hostUnknown:true});
 f.cli('run');
 const approvalFile=path.join(f.control,'approval.json');
 const legacy='A'.repeat(64),approval=read(approvalFile),ledger=read(path.join(f.control,'ledger.json'));
 // A synthetic historical candidate, never substituted for a real native run.
 writeJson(approvalFile,{...approval,candidateSha256:legacy});
 for(const attempt of ledger.attempts)attempt.candidateSha256=legacy;
 writeJson(path.join(f.control,'ledger.json'),ledger);
 const lock=path.join(path.dirname(f.project),'.workflow-'+createHash('sha256').update(f.project.toLowerCase()).digest('hex').toUpperCase().slice(0,24)+'.lock');
 writeJson(lock,{...read(lock),pid:1073741823});
 const preservedApproval=workflow.digest(approvalFile);
 const authority=path.join(f.control,'runtime-authority.md');
 write(authority,'Explicit synthetic runtime upgrade approval with identical task scope.');
 write(path.join(f.control,'STOP'),'Preserve stop during transition.');
 const transition=f.cli('adopt-runtime',authority);
 assert.equal(transition.from,legacy);
 assert.equal(transition.to,f.candidate);
 assert.equal(workflow.digest(approvalFile),preservedApproval);
 assert.equal(f.ledger().status,'UNKNOWN_ACTIVITY');
 assert.ok(fs.existsSync(path.join(f.control,'STOP')));
 fs.appendFileSync(authority,'changed');
 assert.throws(()=>f.cli('reconcile'),/Runtime transition changed/);
 assert.equal(f.ledger().status,'UNKNOWN_ACTIVITY');
});
test('controller preserves explicitly approved native runtime records without adding them to the source commit',t=>{
 const f=fixture(t,{outputs:['fixed'],runtimeArtifacts:true});f.cli('run');const l=f.ledger();assert.equal(l.status,'AWAITING_ACCEPTANCE',JSON.stringify(l.attempts.map(a=>a.failure)));assert.equal(f.git('diff-tree','--no-commit-id','--name-only','-r','HEAD'),source);assert.ok(fs.existsSync(f.projectFile('.gsd/dispatch-isolation-sentinel.json')));assert.ok(l.attempts.at(-1).artifactsSha256);
});
