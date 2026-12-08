function Add-UFailure($Context,$Failure,[string]$Phase,[Nullable[int]]$TargetPid=$null,[Nullable[long]]$Ticks=$null) {
 $exception=if($Failure -is [Management.Automation.ErrorRecord]){$Failure.Exception}elseif($Failure -is [Exception]){$Failure}else{$null}
 $chain=@();for($e=$exception;$null -ne $e;$e=$e.InnerException){$chain += [pscustomobject]@{type=$e.GetType().FullName;message=$e.Message;hresult=$e.HResult;nativeErrorCode=if($e -is [ComponentModel.Win32Exception]){$e.NativeErrorCode}else{$null}}}
 $entry=[pscustomobject]@{sequence=$Context.errors.Count+1;time=[DateTimeOffset]::Now.ToString('o');phase=$Phase;pid=$TargetPid;creationTicks=$Ticks;message=if($exception){$exception.Message}else{[string]$Failure};chain=$chain;scriptStack=if($Failure -is [Management.Automation.ErrorRecord]){$Failure.ScriptStackTrace}else{$null}}
 [void]$Context.errors.Add($entry)
 if($null -eq $Context.firstError){$Context.firstError=$entry}
 $Context.blocked=$true
}

function Write-UAtomicJson([string]$Path,$Value,[string]$ExpectedHash='') {
 $full=[IO.Path]::GetFullPath($Path);$dir=[IO.Path]::GetDirectoryName($full)
 $temp=Join-Path $dir ('.'+[IO.Path]::GetFileName($full)+'.'+[guid]::NewGuid().ToString('N')+'.tmp')
 $bytes=[Text.UTF8Encoding]::new($false).GetBytes((ConvertTo-Json -InputObject $Value -Depth 70))
 $f=[IO.FileStream]::new($temp,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
 try{$f.Write($bytes,0,$bytes.Length);$f.Flush($true)}finally{$f.Dispose()}
 [void]([IO.File]::ReadAllText($temp) | ConvertFrom-Json -Depth 70)
 if($ExpectedHash -and ((Get-FileHash -LiteralPath $full).Hash -ne $ExpectedHash)){throw 'Ledger changed before atomic replacement'}
 if([IO.File]::Exists($full)){
   $backup=Join-Path $dir ('.'+[IO.Path]::GetFileName($full)+'.'+[guid]::NewGuid().ToString('N')+'.previous.json')
   [IO.File]::Replace($temp,$full,$backup)
 }else{[IO.File]::Move($temp,$full)}
}

function Save-URecord($Context,[string]$Path,$Value,[string]$Stage) {
 try{Write-UAtomicJson $Path $Value;return $true}catch{Add-UFailure $Context $_ ('persist.'+$Stage)}
 $Context.evidenceComplete=$false
 $fallback=Join-Path $Context.directory ($Context.run+'-fault-'+[guid]::NewGuid().ToString('N')+'.json')
 try{
   Write-UAtomicJson $fallback ([ordered]@{run=$Context.run;stage=$Stage;known=$Value;firstError=$Context.firstError;errors=@($Context.errors);primarySaved=$false})
   [void]$Context.fallbackFiles.Add($fallback)
 }catch{
   Add-UFailure $Context $_ ('persist.fallback.'+$Stage);$Context.persistenceFatal=$true
   [Console]::Error.WriteLine('WORKFLOW_PERSISTENCE_FAILED run='+$Context.run+' stage='+$Stage+'; primary and fallback failed; no success claimed')
 }
 return $false
}

function Save-UCheckpoint($Context,[string]$Stage) {
 $Context.stage=$Stage;$Context.updated=[DateTimeOffset]::Now.ToString('o')
 Save-URecord $Context $Context.journalPath ([ordered]@{run=$Context.run;attempt=$Context.number;stage=$Stage;started=$Context.started;updated=$Context.updated;promptSha256=$Context.promptSha256;authorization=$Context.authorization;priorBudget=$Context.priorBudget;reserved=$Context.reserved;pid=$Context.pid;creationTicks=$Context.creationTicks;sessionId=$Context.sessionId;firstError=$Context.firstError;errors=@($Context.errors);knownProcesses=$Context.knownProcesses;unresolvedCandidates=$Context.unresolvedCandidates;cleanupConfirmed=$Context.cleanupConfirmed;blocked=$Context.blocked;evidenceComplete=$Context.evidenceComplete}) ('checkpoint.'+$Stage)
}

function Get-UProcessState([int]$Id,[long]$Ticks,$RootProcess){[WorkflowProcessTree]::Probe($Id,$Ticks,$RootProcess)}

function Get-UDescendants($Owned,$RootProcess){[WorkflowProcessTree]::Track($Owned,$RootProcess)}

function Stop-UProcess([int]$Id,[long]$Ticks,$RootProcess){[WorkflowProcessTree]::StopOwned($Id,$Ticks,$RootProcess)}

function Get-UCreationExclusion($Candidate,$Probe,$OwnedStates) {
 # An independent local creation time may exclude a PID-only nomination. It
 # never establishes ownership or exit, and is never used in the execution poll.
 if($Probe.pid -ne $Candidate.pid -or $Probe.state -ne 'UNKNOWN' -or $Probe.nativeErrorCode -ne 5 -or $Probe.confirmedOwned -eq $true -or
    $Probe.expectedTicks -ne 0 -or $Probe.observedTicks -gt 0 -or $Probe.reason -ne 'OpenProcess(query|synchronize)' -or
    $Candidate.confirmedOwned -eq $true -or $Candidate.expectedTicks -ne 0 -or $Candidate.observedTicks -gt 0 -or
    $Candidate.pid -le 0 -or $Candidate.nominatedParentPid -le 0 -or $Candidate.nominatedParentTicks -le 0 -or
    $Candidate.observedAtTicks -le 0 -or $Candidate.parentState -ne 'ALIVE' -or
    $Candidate.parentObservedTicks -ne $Candidate.nominatedParentTicks -or
    $Candidate.reason -notlike 'unconfirmed_parentage:*' -or @($OwnedStates | Where-Object pid -eq $Candidate.pid).Count){return $Probe}
 try {
  $queryStarted=[DateTime]::UtcNow.Ticks
  $rows=@(Get-CimInstance -ClassName Win32_Process -Filter ('ProcessId = '+[int]$Candidate.pid) -OperationTimeoutSec 1 -ErrorAction Stop)
  $queryEnded=[DateTime]::UtcNow.Ticks
  if($rows.Count -ne 1 -or $rows[0].ProcessId -ne $Candidate.pid -or $rows[0].ParentProcessId -ne $Candidate.nominatedParentPid -or
     $rows[0].CreationDate -isnot [DateTime] -or $rows[0].CreationDate.Kind -eq [DateTimeKind]::Unspecified){return $Probe}
  [long]$created=$rows[0].CreationDate.ToUniversalTime().Ticks
  [long]$parentCreated=$Candidate.nominatedParentTicks
  if($created -le 0 -or $parentCreated-$created -le [TimeSpan]::TicksPerSecond -or
     $created -gt [long]$Candidate.observedAtTicks -or $queryStarted -lt [long]$Candidate.observedAtTicks){return $Probe}
  $result=$Probe.PSObject.Copy()
  $result.state='UNRELATED';$result.confirmedOwned=$false;$result.reason='local_creation_time_excludes_original_parent_identity'
  # Decimal strings preserve exact Int64 identities when the controller reads JSON.
  $proof=[ordered]@{source='local Win32_Process CIM';pid=[int]$Candidate.pid;parentPid=[int]$Candidate.nominatedParentPid;
   childCreationTicks=$created.ToString();originalParentCreationTicks=$parentCreated.ToString();originalObservedAtTicks=([long]$Candidate.observedAtTicks).ToString();
   queryStartedTicks=$queryStarted.ToString();queryEndedTicks=$queryEnded.ToString();precisionMarginTicks=[TimeSpan]::TicksPerSecond;originalProbeReason=$Candidate.reason}
  $result | Add-Member NoteProperty creationExclusionEvidence $proof -Force
  return $result
 }catch{return $Probe}
}

function Resolve-UCandidate($Candidate,$OwnedStates,[switch]$AllowCreationExclusion) {
 $ticks=if($Candidate.observedTicks -gt 0){[long]$Candidate.observedTicks}else{[long]$Candidate.expectedTicks}
 if($Candidate.state -in @('EXITED','UNRELATED')){return $Candidate}
 if($Candidate.pid -le 0){return $Candidate}
 $owned=@($OwnedStates | Where-Object {$_.pid -eq $Candidate.pid -and $_.expectedTicks -eq $ticks})
 if($ticks -gt 0 -and $owned.Count -eq 1){return $owned[0]}
 $seen=Get-UProcessState $Candidate.pid $ticks $null
 if($AllowCreationExclusion){return Get-UCreationExclusion $Candidate $seen $OwnedStates}
 return $seen
}

function Get-UStates($Context,$Owned,$RootProcess,[string]$Phase) {
 $states=@()
 foreach($id in @($Owned.Keys)){
   try{$state=Get-UProcessState $id $Owned[$id] $(if($id -eq $Context.pid){$RootProcess}else{$null})}
   catch{Add-UFailure $Context $_ $Phase $id $Owned[$id];$state=[pscustomobject]@{pid=$id;expectedTicks=$Owned[$id];state='UNKNOWN';reason='Probe threw';confirmedOwned=$true}}
   $states += $state
   if($state.state -eq 'UNKNOWN'){Add-UFailure $Context ($state | ConvertTo-Json -Compress) $Phase $id $Owned[$id]}
 }
 $Context.knownProcesses=$states
 return $states
}

function Update-USessionCheckpoint($Context,[string]$OutPath) {
 if($Context.sessionId -or -not [IO.File]::Exists($OutPath)){return}
 $stream=$null;$reader=$null
 try{
   $stream=[IO.FileStream]::new($OutPath,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::ReadWrite)
   $reader=[IO.StreamReader]::new($stream,[Text.UTF8Encoding]::new($false));$limit=0
   while(-not $reader.EndOfStream -and $limit++ -lt 8){
     $line=$reader.ReadLine();try{$e=$line | ConvertFrom-Json -Depth 10}catch{continue}
     if($e.type -eq 'thread.started' -and $e.thread_id){$Context.sessionId=[string]$e.thread_id;[void](Save-UCheckpoint $Context 'SESSION_OBSERVED');break}
   }
 }catch{Add-UFailure $Context $_ 'session.checkpoint'}finally{if($reader){$reader.Dispose()}elseif($stream){$stream.Dispose()}}
}

. (Join-Path $PSScriptRoot 'RoleBudget.ps1')

function Invoke-USupervisedProcess([Diagnostics.ProcessStartInfo]$StartInfo,[string]$Prompt,[string]$OutPath,[string]$ErrPath,[double]$WallLimitSeconds,$Context) {
 if($WallLimitSeconds -le 0.5 -or -not [double]::IsFinite($WallLimitSeconds)){throw 'Invalid process deadline'}
 $StartInfo.RedirectStandardInput=$true;$StartInfo.RedirectStandardOutput=$true;$StartInfo.RedirectStandardError=$true;Set-UUtf8TextPipes $StartInfo
 $watch=[Diagnostics.Stopwatch]::StartNew();$reserve=[Math]::Min([double]2,$WallLimitSeconds/4);$stopAt=$WallLimitSeconds-$reserve
 $p=[Diagnostics.Process]::new();$p.StartInfo=$StartInfo;$cts=[Threading.CancellationTokenSource]::new()
 [WorkflowProcessTree]::ReleaseHandles()
 $unconfirmed=@{};$Context.unresolvedCandidates=@();$observations=[Collections.Generic.List[object]]::new();$owned=[Collections.Generic.Dictionary[int,long]]::new();$outFile=$null;$errFile=$null;$outTask=$null;$errTask=$null;$inputTask=$null
 $timeout=$false;$stdinClosed=$false;$clean=$false;$exitCode=$null;$killAttempted=$false;$states=@();$lastSessionPoll=0.0;$stopObservations=[Collections.Generic.List[object]]::new()
 try {
   $outFile=[IO.FileStream]::new($OutPath,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read,1,$true)
   $errFile=[IO.FileStream]::new($ErrPath,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read,1,$true)
   $Context.launchAttempted=$true
   [void]$p.Start();$Context.pid=$p.Id
   if(-not (Save-UCheckpoint $Context 'PROCESS_STARTED_PID_KNOWN')){throw 'PID checkpoint failed'}
   $Context.creationTicks=$p.StartTime.ToUniversalTime().Ticks;$owned.Add($p.Id,$Context.creationTicks)
   if(-not (Save-UCheckpoint $Context 'PROCESS_IDENTITY_KNOWN')){throw 'Identity checkpoint failed'}
   $outTask=$p.StandardOutput.BaseStream.CopyToAsync($outFile,81920,$cts.Token)
   $errTask=$p.StandardError.BaseStream.CopyToAsync($errFile,81920,$cts.Token)
   $p.StandardInput.AutoFlush=$true;$inputTask=$p.StandardInput.WriteAsync($Prompt)
   while($true){
     if($null -ne $Context.roleLimit -and $watch.Elapsed.TotalSeconds-$Context.rolePoll -ge 0.5){
       $Context.rolePoll=$watch.Elapsed.TotalSeconds
       if(!(Test-URoleBudget $Context)){Add-UFailure $Context 'Observable role budget exceeded' 'execution.roles';break}
     }
     if($Context.stopFile -and (Test-Path -LiteralPath $Context.stopFile)){Add-UFailure $Context 'Operator stop requested' 'execution.stop';break}
     if($watch.Elapsed.TotalSeconds -ge $stopAt){$timeout=$true;Add-UFailure $Context 'Process deadline reached' 'execution.deadline';break}
     if($watch.Elapsed.TotalSeconds-$lastSessionPoll -ge 0.1){Update-USessionCheckpoint $Context $OutPath;$lastSessionPoll=$watch.Elapsed.TotalSeconds}
     $diagnostics=@(Get-UDescendants $owned $p)
     foreach($d in $diagnostics){
       $key=[string]$d.pid+':'+[string]$d.observedTicks+':'+[string]$d.nominatedParentPid+':'+[string]$d.nominatedParentTicks
       if($unconfirmed.ContainsKey($key) -and $unconfirmed[$key].resolved -and
          -not ($d.observedTicks -gt 0) -and -not ($d.expectedTicks -gt 0) -and
          $d.state -notin @('EXITED','UNRELATED')){
         # An absence was true for that observation only. A later unbound
         # nomination can be another generation of the same numeric PID.
         $unconfirmed[$key+':history:'+([guid]::NewGuid().ToString('N'))]=$unconfirmed[$key]
         $unconfirmed.Remove($key)
       }
       if(-not $unconfirmed.ContainsKey($key)){
         $unconfirmed[$key]=[pscustomobject]@{first=$d;last=$d;firstSeen=[DateTimeOffset]::Now.ToString('o');resolved=($d.state -in @('EXITED','UNRELATED'))}
       }
     }
     foreach($task in @($inputTask,$outTask,$errTask)){if($task.IsFaulted){throw $task.Exception.GetBaseException()}}
     if($inputTask.IsCompleted -and -not $stdinClosed){[void]$inputTask.GetAwaiter().GetResult();$p.StandardInput.Close();$stdinClosed=$true}
     $states=@(Get-UStates $Context $owned $p 'execution.probe')
     foreach($entry in $unconfirmed.Values){
       if(-not $entry.resolved){
         $entry.last=Resolve-UCandidate $entry.first $states
         $entry.resolved=($entry.last.state -in @('EXITED','UNRELATED'))
       }
     }
     $Context.unresolvedCandidates=@($unconfirmed.Values | Where-Object {-not $_.resolved} | ForEach-Object {$_.first})
     if($Context.blocked){break}
     if(@($states | Where-Object state -ne 'EXITED').Count -eq 0 -and $stdinClosed -and $outTask.IsCompleted -and $errTask.IsCompleted){$clean=$true;break}
     [Threading.Thread]::Sleep(20)
   }
 }catch{Add-UFailure $Context $_ 'execution'}
 # No unprotected finally tail: persist known facts before attempting independent cleanup actions.
 [void](Save-UCheckpoint $Context 'PRE_CLEANUP')
 $cleanupUntil=[Math]::Min($WallLimitSeconds,$watch.Elapsed.TotalSeconds+$reserve)
 foreach($id in @($owned.Keys | Sort-Object {if($_ -eq $Context.pid){0}else{1}})){
   if($watch.Elapsed.TotalSeconds -ge $cleanupUntil -and $id -ne $Context.pid){break}
   try{
     $stopped=Stop-UProcess $id $owned[$id] $(if($id -eq $Context.pid){$p}else{$null})
     [void]$stopObservations.Add($stopped);if($stopped.stopRequested){$killAttempted=$true}
     if($stopped.state -eq 'UNKNOWN'){Add-UFailure $Context ($stopped | ConvertTo-Json -Compress) 'cleanup.stop' $id $owned[$id]}
   }catch{Add-UFailure $Context $_ 'cleanup.stop' $id $owned[$id]}
 }
 # Start succeeded but obtaining identity failed: the retained Process is still our own root.
 if($Context.pid -and -not $owned.ContainsKey([int]$Context.pid)){
   try{$p.Kill($false);$killAttempted=$true}catch{Add-UFailure $Context $_ 'cleanup.started-root'}
 }
 while($Context.pid -and $watch.Elapsed.TotalSeconds -lt $cleanupUntil){
   $states=@(Get-UStates $Context $owned $p 'cleanup.probe')
   if(@($states | Where-Object state -eq 'UNKNOWN').Count){break}
   if(@($states | Where-Object state -eq 'ALIVE').Count -eq 0 -and ($null -eq $outTask -or $outTask.IsCompleted) -and ($null -eq $errTask -or $errTask.IsCompleted) -and ($null -eq $inputTask -or $inputTask.IsCompleted)){break}
   [Threading.Thread]::Sleep(20)
 }
 try{$cts.Cancel()}catch{Add-UFailure $Context $_ 'cleanup.cancel'}
 if($Context.pid){
   foreach($name in @('StandardInput','StandardOutput','StandardError')){try{$p.$name.BaseStream.Close()}catch{Add-UFailure $Context $_ ('cleanup.pipe.'+$name)}}
   try{if($p.HasExited){$exitCode=$p.ExitCode}}catch{Add-UFailure $Context $_ 'cleanup.exit-code' $Context.pid $Context.creationTicks}
 }
 foreach($resource in @($outFile,$errFile,$p,$cts)){if($resource){try{$resource.Dispose()}catch{Add-UFailure $Context $_ 'cleanup.dispose'}}}
 Update-USessionCheckpoint $Context $OutPath
 $unresolvedStates=@()
 $recheckUntil=[Math]::Min($WallLimitSeconds,$watch.Elapsed.TotalSeconds+2)
 foreach($candidate in $unconfirmed.Values){
   if(-not $candidate.resolved){
     try{$seen=Resolve-UCandidate $candidate.first $states -AllowCreationExclusion:($recheckUntil-$watch.Elapsed.TotalSeconds -gt 1.1)}catch{Add-UFailure $Context $_ 'cleanup.unconfirmed';$seen=$candidate.first}
     while($seen.state -notin @('EXITED','UNRELATED') -and $watch.Elapsed.TotalSeconds -lt $recheckUntil -and $candidate.first.pid -gt 0){
       [Threading.Thread]::Sleep(50)
       $seen=Resolve-UCandidate $candidate.first $states -AllowCreationExclusion:($recheckUntil-$watch.Elapsed.TotalSeconds -gt 1.1)
     }
     $candidate.last=$seen;$candidate.resolved=($seen.state -in @('EXITED','UNRELATED'))
   }
   if(-not $candidate.resolved){$unresolvedStates += $candidate.last}
 }
 $Context.unresolvedCandidates=$unresolvedStates
 foreach($state in $unresolvedStates){
   if($state.state -ne 'EXITED'){Add-UFailure $Context ($state | ConvertTo-Json -Compress) 'cleanup.unconfirmed' $state.pid $state.expectedTicks}
 }
 $Context.cleanupConfirmed=($Context.pid -and $states.Count -gt 0 -and @($states | Where-Object state -ne 'EXITED').Count -eq 0 -and @($unresolvedStates | Where-Object state -ne 'EXITED').Count -eq 0)
 if(-not $Context.cleanupConfirmed){$Context.blocked=$true}
 $wall=$watch.Elapsed.TotalSeconds;$watch.Stop()
 if($wall -gt $WallLimitSeconds){Add-UFailure $Context 'Deadline exceeded during bounded cleanup/persistence' 'cleanup.deadline'}
 $result=[pscustomobject]@{pid=$Context.pid;started=$Context.started;ended=[DateTimeOffset]::Now.ToString('o');exitCode=$exitCode;timedOut=$timeout;failure=$Context.firstError;wallSeconds=$wall;wallLimitSeconds=$WallLimitSeconds;killTreeAttempted=$killAttempted;processExited=($states.Count -gt 0 -and @($states | Where-Object { $_.pid -eq $Context.pid -and $_.state -eq 'EXITED' }).Count -eq 1);stdoutStderrDrained=($null -ne $outTask -and $outTask.IsCompletedSuccessfully -and $null -ne $errTask -and $errTask.IsCompletedSuccessfully);stdinCompleted=($null -ne $inputTask -and $inputTask.IsCompletedSuccessfully);completedNaturally=$clean;cleanupWithinDeadline=($wall -le $WallLimitSeconds);ownedProcessStates=$states;confirmedExitHistory=@([WorkflowProcessTree]::ConfirmedExits());stopObservations=@($stopObservations);unresolvedCandidates=$unresolvedStates;observedProcessTreeEnded=[bool]$Context.cleanupConfirmed;childActivityRequiresEventValidation=$true;errors=@($Context.errors)}
 $Context.processResult=$result
 $result | Add-Member NoteProperty discoveryObservations @($observations)
 $result | Add-Member NoteProperty candidateHistory @($unconfirmed.Values)
 [WorkflowProcessTree]::ReleaseHandles()
 [void](Save-UCheckpoint $Context 'CLEANUP_FINISHED_OR_UNKNOWN')
 $result.failure=$Context.firstError;$result.errors=@($Context.errors)
 $result | Add-Member NoteProperty blocked ([bool]$Context.blocked)
 $result | Add-Member NoteProperty evidenceComplete ([bool]$Context.evidenceComplete)
 $result | Add-Member NoteProperty persistenceFatal ([bool]$Context.persistenceFatal)
 return $result
}
