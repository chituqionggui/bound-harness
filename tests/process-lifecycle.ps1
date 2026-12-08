param([Parameter(Mandatory)][string]$OutputRoot)
$ErrorActionPreference='Stop'
$source=Split-Path -Parent $PSScriptRoot
. (Join-Path $source 'runtime\Process.ps1')
Add-Type -Path (Join-Path $source 'runtime\ProcessIdentity.cs')
function Set-UUtf8TextPipes($p){$p.StandardInputEncoding=[Text.UTF8Encoding]::new($false);$p.StandardOutputEncoding=[Text.UTF8Encoding]::new($false);$p.StandardErrorEncoding=[Text.UTF8Encoding]::new($false)}
$root=[IO.Directory]::CreateDirectory((Join-Path $OutputRoot ('lifecycle-'+[guid]::NewGuid().ToString('N')))).FullName
$results=[Collections.Generic.List[object]]::new()
$discover=${function:Get-UDescendants};$probe=${function:Get-UProcessState};$mode='normal';$polls=0;$child=$null
$saveCheckpoint=${function:Save-UCheckpoint}
function Save-UCheckpoint($Context,[string]$Stage){
 if($mode -eq 'lost-identity' -and $Stage -eq 'PROCESS_STARTED_PID_KNOWN'){return $false}
 & $saveCheckpoint $Context $Stage
}
function Get-UDescendants($Owned,$RootProcess){
 if($mode -eq 'later-owned'){
  $script:polls++
  $seen=[WorkflowProcessTree]::Probe($child.Id,0,$null)
  if($polls -eq 1){$seen.confirmedOwned=$false;return $seen}
  if(-not $Owned.ContainsKey($child.Id)){$Owned.Add($child.Id,$child.StartTime.ToUniversalTime().Ticks)}
  return
 }
 if($mode -in @('error5','reappear','reappear-ended')){
  $script:polls++
  if($mode -eq 'reappear-ended' -and $polls -gt 4){return}
  return [pscustomobject]@{pid=99999;expectedTicks=0;observedTicks=$null;state='UNKNOWN';reason='SYNTHETIC_ACCESS_DENIED';nativeErrorCode=5}
 }
 if($mode -eq 'unrelated'){
  $seen=[WorkflowProcessTree]::Probe($child.Id,0,$null)
  $parent=[WorkflowProcessTree]::Probe($RootProcess.Id,$RootProcess.StartTime.ToUniversalTime().Ticks,$RootProcess)
  if(-not [WorkflowProcessTree]::ExcludesParent($seen,$parent,$RootProcess.Id,$RootProcess.StartTime.ToUniversalTime().Ticks)){throw 'Expected independent same-handle parent'}
  $seen.state='UNRELATED';$seen.reason='same_handle_parent_or_creation_excludes_recorded_parent';return $seen
 }
 & $discover $Owned $RootProcess
}
function Get-UProcessState([int]$Id,[long]$Ticks,$RootProcess){
 if($mode -in @('error5','reappear','reappear-ended') -and $Id -eq 99999){
  if(($mode -ne 'error5' -and $polls -eq 1) -or ($mode -eq 'reappear-ended' -and $polls -ge 3)){return [pscustomobject]@{pid=$Id;expectedTicks=$Ticks;state='EXITED';reason='SYNTHETIC_POSITIVE_ABSENCE'}}
  return [pscustomobject]@{pid=$Id;expectedTicks=$Ticks;state='UNKNOWN';reason='SYNTHETIC_ACCESS_DENIED';nativeErrorCode=5}
 }
 & $probe $Id $Ticks $RootProcess
}
function Assert-Case($Name,$Passed,$Detail){$results.Add([pscustomobject]@{name=$Name;pass=[bool]$Passed;detail=$Detail});if(-not $Passed){throw ('Failed '+$Name)}}
function Node-PSI([string]$Code){
 $psi=[Diagnostics.ProcessStartInfo]::new((Get-Command node.exe).Source)
 $psi.UseShellExecute=$false;$psi.CreateNoWindow=$true;$psi.WorkingDirectory=$root
 $psi.ArgumentList.Add('-e');$psi.ArgumentList.Add($Code)
 return $psi
}
function Run-Case([string]$Name,[string]$Code){
 $dir=[IO.Directory]::CreateDirectory((Join-Path $root $Name)).FullName
 $ctx=@{run=$Name;number=0;started=[DateTimeOffset]::Now.ToString('o');directory=$dir;journalPath=(Join-Path $dir 'journal.json');promptSha256='LOCAL';authorization='synthetic-lifecycle';priorBudget=@{};reserved=$true;pid=$null;creationTicks=$null;sessionId='';errors=[Collections.Generic.List[object]]::new();firstError=$null;knownProcesses=@();cleanupConfirmed=$false;blocked=$false;evidenceComplete=$true;persistenceFatal=$false;fallbackFiles=[Collections.Generic.List[string]]::new()}
 $result=Invoke-USupervisedProcess (Node-PSI $Code) '' (Join-Path $dir 'stdout.txt') (Join-Path $dir 'stderr.txt') 6 $ctx
 $result|ConvertTo-Json -Depth 40|Set-Content -LiteralPath (Join-Path $dir 'process-result.json') -Encoding utf8
 return @{result=$result;dir=$dir}
}
$short='setTimeout(()=>process.exit(0),600)'
try {
 $mode='lost-identity'
 $lost=Run-Case 'pid-checkpoint-unavailable' $short
 Assert-Case 'created-child-without-durable-identity-is-failure' ($lost.result.pid -gt 0 -and $lost.result.failure -and -not $lost.result.creationTicks) $lost.result
 $mode='normal'
 $run=Run-Case 'parent-child' "const c=require('node:child_process').spawn(process.execPath,['-e','setTimeout(()=>process.exit(0),1000)'],{stdio:'inherit'});setTimeout(()=>process.exit(0),600)"
 Assert-Case 'real-parent-child-natural-terminal' ($run.result.observedProcessTreeEnded -and -not $run.result.failure -and $run.result.ownedProcessStates.Count -ge 2) $run.result.ownedProcessStates.Count
 $recheck=& pwsh -NoProfile -File (Join-Path $source 'runtime\Recheck-Unit.ps1') -RunPath $run.dir
 Assert-Case 'production-recheck-normal-record' ($LASTEXITCODE -eq 0) $recheck
 $child=[Diagnostics.Process]::Start((Node-PSI 'setTimeout(()=>process.exit(0),4000)'))
 $script:polls=0;$mode='later-owned'
 $run=Run-Case 'later-owned' $short
 Assert-Case 'candidate-later-owned-exit-settled' ($run.result.observedProcessTreeEnded -and @($run.result.candidateHistory|Where-Object {$_.resolved -and $_.first.pid -eq $child.Id}).Count -eq 1) $run.result.candidateHistory
 if(-not $child.WaitForExit(2000)){throw 'Child did not end'};$child.Dispose();$child=$null
 $child=[Diagnostics.Process]::Start((Node-PSI 'setTimeout(()=>process.exit(0),4000)'))
 $id=$child.Id;$ticks=$child.StartTime.ToUniversalTime().Ticks
 $mode='unrelated';$run=Run-Case 'unrelated' $short
 Assert-Case 'proven-different-parent-unrelated-live-not-killed' ($run.result.observedProcessTreeEnded -and -not $run.result.failure -and -not $child.HasExited -and @($run.result.candidateHistory|Where-Object {$_.last.state -eq 'UNRELATED'}).Count -eq 1) $run.result.candidateHistory
 $wrong=[WorkflowProcessTree]::StopOwned($id,$ticks+1,$null)
 Assert-Case 'wrong-generation-never-killed' ($wrong.state -eq 'UNKNOWN' -and -not $wrong.stopRequested -and -not $child.HasExited) $wrong
 $replacement=[WorkflowProcessTree]::Probe($id,$ticks-1,$null)
 Assert-Case 'synthetic-prior-generation-replacement' ($replacement.state -eq 'EXITED' -and $replacement.reason -eq 'identity_mismatch_or_pid_reuse' -and -not $replacement.stopRequested -and -not $child.HasExited) $replacement
 $actual=[WorkflowProcessTree]::Probe($id,$ticks,$null)
 if(-not $child.WaitForExit(4500)){throw 'Child did not end'}
 $exit=[WorkflowProcessTree]::Probe($id,$ticks,$null)
 Assert-Case 'retained-exact-handle-terminal' ($actual.state -eq 'ALIVE' -and $exit.state -eq 'EXITED' -and $exit.observedTicks -eq $ticks) $exit
 $saved=[IO.Directory]::CreateDirectory((Join-Path $root 'historical-terminal')).FullName
 [ordered]@{processExited=$true;stdoutStderrDrained=$true;ownedProcessStates=@();unresolvedCandidates=@(@{pid=$id;expectedTicks=$ticks;state='UNKNOWN'});confirmedExitHistory=@($exit)}|ConvertTo-Json -Depth 12|Set-Content -LiteralPath (Join-Path $saved 'process-result.json') -Encoding utf8
 $savedCheck=& pwsh -NoProfile -File (Join-Path $source 'runtime\Recheck-Unit.ps1') -RunPath $saved
 Assert-Case 'production-recheck-consumes-exact-preserved-terminal' ($LASTEXITCODE -eq 0 -and (($savedCheck|ConvertFrom-Json).observations[0].observedTicks -eq $ticks)) $savedCheck
 $record=Get-Content -LiteralPath (Join-Path $saved 'process-result.json') -Raw|ConvertFrom-Json
 $record.confirmedExitHistory=@($exit,$exit)
 $record|ConvertTo-Json -Depth 12|Set-Content -LiteralPath (Join-Path $saved 'process-result.json') -Encoding utf8
 $savedCheck=& pwsh -NoProfile -File (Join-Path $source 'runtime\Recheck-Unit.ps1') -RunPath $saved 2>&1
 Assert-Case 'production-recheck-conflicting-terminal-blocked' ($LASTEXITCODE -ne 0 -and ($savedCheck -join ' ') -match 'Conflicting terminal') ($savedCheck -join ' ')
 $child.Dispose();$child=$null
 $mode='error5';$run=Run-Case 'error5' $short
 Assert-Case 'synthetic-error5-stays-blocked' (-not $run.result.observedProcessTreeEnded -and $run.result.unresolvedCandidates[0].state -eq 'UNKNOWN') $run.result.unresolvedCandidates
 $mode='reappear';$script:polls=0;$run=Run-Case 'unbound-reappearance' $short
 Assert-Case 'new-unbound-episode-does-not-borrow-old-exit' (-not $run.result.observedProcessTreeEnded -and $run.result.unresolvedCandidates[0].state -eq 'UNKNOWN' -and $run.result.candidateHistory.Count -ge 2) $run.result.candidateHistory
 $mode='reappear-ended';$script:polls=0;$run=Run-Case 'unbound-reappearance-ended' $short
 Assert-Case 'each-unbound-episode-needs-its-own-positive-terminal' ($run.result.observedProcessTreeEnded -and $run.result.candidateHistory.Count -ge 2 -and @($run.result.candidateHistory|Where-Object {-not $_.resolved}).Count -eq 0) $run.result.candidateHistory
 $parent=[WorkflowProcessState]::new();$parent.state='UNKNOWN'
 $candidate=[WorkflowProcessState]::new();$candidate.observedTicks=100;$candidate.parentPid=8
 Assert-Case 'uncertain-parent-same-numeric-relation-not-excluded' (-not [WorkflowProcessTree]::ExcludesParent($candidate,$parent,8,50)) 'synthetic relation'
 $parent.state='EXITED';$parent.observedAtTicks=90
 Assert-Case 'new-child-after-parent-terminal-excluded' ([WorkflowProcessTree]::ExcludesParent($candidate,$parent,8,50)) 'synthetic lifecycle'
} finally {
 if($child){if(-not $child.WaitForExit(5000)){throw 'Finite fixture remains active'};$child.Dispose()}
 [WorkflowProcessTree]::ReleaseHandles()
 $results|ConvertTo-Json -Depth 30|Set-Content -LiteralPath (Join-Path $root 'results.json') -Encoding utf8
 [ordered]@{pass=@($results|Where-Object pass).Count;fail=@($results|Where-Object {-not $_.pass}).Count;directory=$root}|ConvertTo-Json
}
