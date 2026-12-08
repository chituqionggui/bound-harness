param([Parameter(Mandatory)][string]$RequestPath,[switch]$InspectOnly,[switch]$LocalCheck,[switch]$NativeQuery)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Process.ps1')

function Assert-RealPath([string]$Path){
 $p=[IO.Path]::GetFullPath($Path);while(-not (Test-Path -LiteralPath $p)){$p=Split-Path -Parent $p}
 $x=Get-Item -LiteralPath $p;while($x){if($x.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Reparse path rejected'};$x=$x.Parent}
}
function Set-UUtf8TextPipes($p){$p.StandardInputEncoding=[Text.UTF8Encoding]::new($false);$p.StandardOutputEncoding=[Text.UTF8Encoding]::new($false);$p.StandardErrorEncoding=[Text.UTF8Encoding]::new($false)}
$requestFull=[IO.Path]::GetFullPath($RequestPath);Assert-RealPath $requestFull
$request=Get-Content -LiteralPath $requestFull -Raw | ConvertFrom-Json -Depth 30 -DateKind String
$dir=[IO.Path]::GetDirectoryName($requestFull);$project=[IO.Path]::GetFullPath($request.projectRoot).TrimEnd('\')
Assert-RealPath $project;Assert-RealPath $request.ledgerPath
if($dir.Equals($project,[StringComparison]::OrdinalIgnoreCase) -or $dir.StartsWith($project+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Controller records must be outside child workspace'}
$ledger=Get-Content -LiteralPath $request.ledgerPath -Raw | ConvertFrom-Json -Depth 30 -DateKind String
if($ledger.status -ne 'RUNNING' -or $ledger.active.runId -ne $request.runId -or $ledger.active.requestSha256 -ne (Get-FileHash -LiteralPath $requestFull).Hash){throw 'Missing exact reserved request'}
$attest=$false
$ctx=$null
if($request.scopedProfile -and !$InspectOnly -and !$LocalCheck -and !$NativeQuery){
 $expectedRequest=[IO.Path]::GetFullPath((Join-Path (Split-Path -Parent $request.ledgerPath) ('runs/'+$request.runId+'/request.json')))
 if($request.runId -notmatch '^unit-[a-z0-9._-]+$' -or $request.attemptNumber -ne $ledger.active.number -or $request.candidateSha256 -cne $ledger.active.candidateSha256 -or
    $requestFull -ne $expectedRequest){throw 'Invalid launch receipt destination or binding'}
 $hostProcess=[Diagnostics.Process]::GetCurrentProcess()
 $actualHost=$hostProcess.MainModule.FileName
 if($actualHost -ne $request.host.pwsh -or (Get-FileHash -LiteralPath $actualHost).Hash -cne $request.host.pwshSha256){throw 'Host identity mismatch'}
 $claimFile=Join-Path $dir 'model-launch.claim'
 $claim=[IO.File]::Open($claimFile,'CreateNew','Write','None')
 try{$claim.Write([Text.Encoding]::UTF8.GetBytes($ledger.active.requestSha256));$claim.Flush($true)}finally{$claim.Dispose()}
 $attest=$true
}
try{
Add-Type -Path (Join-Path $PSScriptRoot 'ProcessIdentity.cs')
if(![double]::IsFinite([double]$request.limitSeconds) -or [math]::Floor($request.limitSeconds) -ne $request.limitSeconds -or $request.limitSeconds -le 5 -or $request.limitSeconds -gt 3600 -or $request.limitSeconds -gt $ledger.active.wallLimitSeconds){throw 'Invalid unit deadline'}
if($request.action -notin @('plan','discuss','execute','resume')){throw 'Unapproved action'}
if($request.sessionId -and ($request.action -ne 'resume' -or $request.sessionId -notmatch '^[a-f0-9-]{36}$')){throw 'Explicit resume identity required'}
$hostConfig=$request.host
foreach($name in @('codex','pwsh','node')){Assert-RealPath $hostConfig.$name;if((Get-FileHash -LiteralPath $hostConfig.$name).Hash -ne $hostConfig.($name+'Sha256')){throw ('Pinned executable changed: '+$name)}}
$runtime=[IO.Path]::GetFullPath($hostConfig.runtime);Assert-RealPath $runtime
$promptPath=[IO.Path]::GetFullPath($request.promptPath)
if(-not $promptPath.StartsWith($dir+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Prompt must be in reserved run directory'}
if((Get-FileHash -LiteralPath $promptPath).Hash -ne $request.promptSha256){throw 'Prompt changed'}
$argsList=@('--no-daemon','-a','never','-s','workspace-write','-c','sandbox_mode="workspace-write"','-c','sandbox_workspace_write.network_access=false','-c','agents.max_concurrent_threads_per_session=1','-c','agents.max_depth=1','-c','web_search="disabled"','-c','mcp_servers={}')
if($request.scopedProfile){
 $profileFile=Join-Path $runtime 'codex-home/config.toml'
 Assert-RealPath $profileFile
 if($profileFile -ne $request.scopedProfile.file -or (Get-FileHash -LiteralPath $profileFile).Hash -ne $request.scopedProfile.sha256){throw 'Scoped permissions changed'}
 $argsList=@('--no-daemon','-a','never','-c','windows.sandbox="mxc"','-c','agents.max_concurrent_threads_per_session=1','-c','agents.max_depth=1','-c','web_search="disabled"','-c','mcp_servers={}')
 if(-not ($LocalCheck -or $NativeQuery)){$argsList+=@('-c','default_permissions="engineering-agent"')}
}
if($hostConfig.python -and $request.scopedProfile){
 $argsList+=@('-c','shell_environment_policy.set.PYTHONDONTWRITEBYTECODE="1"')
}
foreach($feature in @('hooks','apps','plugins','remote_plugin','memories','browser_use','browser_use_external','in_app_browser','shell_snapshot')){$argsList+=@('--disable',$feature)}
if($LocalCheck -or $NativeQuery){
 $checkArgs=@($request.checkArgs)
 if($NativeQuery){$checkArgs=@((Join-Path $project '.codex\gsd-core\bin\gsd-tools.cjs'),'query','planning','inspect')}
 elseif($checkArgs.Count -lt 2 -or $checkArgs[0] -ne '--test'){throw 'Only approved local Node test entry supported'}
 $argsList+=@('sandbox');if($request.scopedProfile){$argsList+=@('--include-managed-config','--permission-profile','engineering-check')};$argsList+=@('--',$hostConfig.node)+$checkArgs
 $dir=Join-Path $dir $(if($NativeQuery){'native-query'}else{'deterministic-check'});[void][IO.Directory]::CreateDirectory($dir)
}else{
 $argsList+=@('exec')
 if($request.action -eq 'resume'){$argsList+=@('resume')}
 if($request.scopedProfile -and !(Test-Path -LiteralPath (Join-Path $project '.git'))){$argsList+=@('--skip-git-repo-check')}
 if($request.action -eq 'resume'){$argsList+=@('--json',$request.sessionId,'-')}else{$argsList+=@('--json','--color','never','-')}
}
$psi=[Diagnostics.ProcessStartInfo]::new($hostConfig.codex);$psi.UseShellExecute=$false;$psi.CreateNoWindow=$true;$psi.WorkingDirectory=$project;$psi.Environment.Clear()
foreach($key in @('SystemRoot','WINDIR','COMSPEC','SystemDrive','OS','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS')){$value=[Environment]::GetEnvironmentVariable($key);if($value){$psi.Environment[$key]=$value}}
$profile=Join-Path $runtime 'host-profile'
foreach($key in @('HOME','USERPROFILE')){$psi.Environment[$key]=$profile}
$psi.Environment['APPDATA']=Join-Path $profile 'AppData\Roaming';$psi.Environment['LOCALAPPDATA']=Join-Path $profile 'AppData\Local'
$psi.Environment['CODEX_HOME']=Join-Path $runtime 'codex-home';$psi.Environment['CODEX_SQLITE_HOME']=Join-Path $runtime 'sqlite'
foreach($key in @('TEMP','TMP','TMPDIR')){$psi.Environment[$key]=Join-Path $runtime 'tmp'}
$psi.Environment['PATH']=(@((Split-Path -Parent $hostConfig.node),(Split-Path -Parent $hostConfig.pwsh),(Join-Path $hostConfig.gitDirectory 'cmd'),'C:\Windows\System32','C:\Windows') -join ';')
$psi.Environment['PATHEXT']='.COM;.EXE;.BAT;.CMD'
$psi.Environment['PWSH']=$hostConfig.pwsh
$psi.Environment['NODE_DISABLE_COMPILE_CACHE']='1'
if($hostConfig.python){$psi.Environment['PYTHONDONTWRITEBYTECODE']='1'}
if($LocalCheck -or $NativeQuery){$psi.Environment['NODE_OPTIONS']='--preserve-symlinks --preserve-symlinks-main'}
$psi.Environment['GIT_CONFIG_NOSYSTEM']='1';$psi.Environment['GIT_CONFIG_GLOBAL']='NUL';$psi.Environment['GIT_CONFIG_SYSTEM']='NUL';$psi.Environment['GIT_TERMINAL_PROMPT']='0';$psi.Environment['GCM_INTERACTIVE']='never'
foreach($arg in $argsList){$psi.ArgumentList.Add($arg)}
$ctx=@{run=$request.runId;number=$request.attemptNumber;started=[DateTimeOffset]::Now.ToString('o');directory=$dir;journalPath=(Join-Path $dir 'journal.json');promptSha256=$request.promptSha256;authorization=$request.authorizationSha256;priorBudget=$ledger.limits;reserved=$true;pid=$null;creationTicks=$null;sessionId='';errors=[Collections.Generic.List[object]]::new();firstError=$null;knownProcesses=@();cleanupConfirmed=$false;blocked=$false;evidenceComplete=$true;persistenceFatal=$false;fallbackFiles=[Collections.Generic.List[string]]::new();stopFile=$request.stopPath}
if($request.scopedProfile -and !$LocalCheck -and !$NativeQuery){
 $ctx.roleLimit=[int]$request.roleRemaining;$ctx.roleUsed=0;$ctx.rolePoll=0.0;$ctx.roleOffset=0L;$ctx.rolePartial='';$ctx.sessions=Join-Path $runtime 'codex-home/sessions'
}
Write-UAtomicJson (Join-Path $dir 'invocation.json') ([ordered]@{executable=$psi.FileName;arguments=$argsList;cwd=$project;permissionMode="workspace-write";network=$false;topLevelConcurrency=1;identity='existing official runtime; credentials not inspected'})
if($InspectOnly){return}
$inputText=if($LocalCheck -or $NativeQuery){''}else{[IO.File]::ReadAllText($promptPath,[Text.UTF8Encoding]::new($false,$true))}
$deadline=if($LocalCheck -or $NativeQuery){[Math]::Min(45,$request.limitSeconds)}else{$request.limitSeconds}
if($request.deadlineUtc){$deadline=[Math]::Min($deadline,([DateTimeOffset]::Parse($request.deadlineUtc)-[DateTimeOffset]::UtcNow).TotalSeconds)}
if($deadline -le 5){throw 'Total unit deadline reached before subprocess start'}
$profileGuard=$null
try{
 if($request.scopedProfile){
  # Bind the bytes checked here to the same file throughout the supervised process.
  $profileGuard=[IO.File]::Open($profileFile,'Open','Read','Read')
  if([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($profileGuard)) -ne $request.scopedProfile.sha256){
   throw 'Scoped permissions changed before launch'
  }
 }
 if($ctx.stopFile -and (Test-Path -LiteralPath $ctx.stopFile)){throw 'Stop requested before model creation'}
 $result=Invoke-USupervisedProcess $psi $inputText (Join-Path $dir 'stdout.jsonl') (Join-Path $dir 'stderr.txt') $deadline $ctx
}finally{
 if($profileGuard){$profileGuard.Dispose()}
}
if($attest -and !$ctx.launchAttempted){throw 'Supervision failed before model creation'}
}catch{
 if(!$attest -or ($ctx -and $ctx.launchAttempted)){throw}
 $receipt=[ordered]@{schema=1;run=$request.runId;attempt=$request.attemptNumber;candidate=$request.candidateSha256;requestSha256=$ledger.active.requestSha256;pwsh=$request.host.pwsh;pwshSha256=$request.host.pwshSha256;codexSha256=$request.host.codexSha256;stage='BEFORE_PROCESS_START';hostPid=$PID;hostCreationTicks=[string]$hostProcess.StartTime.ToUniversalTime().Ticks;claimSha256=(Get-FileHash -LiteralPath $claimFile).Hash;failure=$_.Exception.Message}
 Write-UAtomicJson (Join-Path $dir 'host-preflight.json') $receipt
 exit 22
}
Write-UAtomicJson (Join-Path $dir 'process-result.json') $result
if(-not $result.observedProcessTreeEnded -or $result.persistenceFatal -or -not $result.evidenceComplete){exit 20}
if($result.failure -or $result.exitCode -ne 0){exit 21}
