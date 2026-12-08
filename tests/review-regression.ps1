$ErrorActionPreference='Stop'
$e=Join-Path (Split-Path -Parent $PSScriptRoot) '.work';$d=Split-Path -Parent $PSScriptRoot
. (Join-Path $d 'runtime\Process.ps1');Add-Type -Path (Join-Path $d 'runtime\ProcessIdentity.cs')
function Set-UUtf8TextPipes($p){$p.StandardInputEncoding=[Text.UTF8Encoding]::new($false);$p.StandardOutputEncoding=[Text.UTF8Encoding]::new($false);$p.StandardErrorEncoding=[Text.UTF8Encoding]::new($false)}
$root=Join-Path $e ('runs/'+[DateTimeOffset]::Now.ToString('yyyyMMdd-HHmmss')+'-review-regression');[void][IO.Directory]::CreateDirectory($root)
$results=[Collections.Generic.List[object]]::new();$watch=[Diagnostics.Stopwatch]::StartNew()
$originalDiscover=${function:Get-UDescendants};$originalWrite=${function:Write-UAtomicJson};$fault='none';$candidate=$null
function Get-UDescendants($Owned,$RootProcess){
 if($fault -eq 'unconfirmed-live'){return [pscustomobject]@{pid=$candidate.Id;expectedTicks=0;observedTicks=$candidate.StartTime.ToUniversalTime().Ticks;state='ALIVE';reason='SYNTHETIC_UNCONFIRMED_PARENTAGE';confirmedOwned=$false}}
 if($fault -eq 'unconfirmed-query'){return [pscustomobject]@{pid=0;expectedTicks=0;observedTicks=$null;state='UNKNOWN';reason='SYNTHETIC_DISCOVERY_QUERY_FAILURE';confirmedOwned=$false}}
 & $originalDiscover $Owned $RootProcess
}
function Write-UAtomicJson([string]$Path,$Value,[string]$ExpectedHash=''){
 if($fault -eq 'final-checkpoint' -and $Path.EndsWith('journal.json') -and $Value.stage -eq 'CLEANUP_FINISHED_OR_UNKNOWN'){throw [IO.IOException]::new('SYNTHETIC_FINAL_CHECKPOINT_WRITE_FAILURE')}
 & $originalWrite $Path $Value $ExpectedHash
}
function Assert-Case($Name,$Pass,$Detail){$results.Add([pscustomobject]@{name=$Name;pass=[bool]$Pass;detail=$Detail});if(-not $Pass){throw ('Assertion failed '+$Name)}}
function Local-PSI([string]$Code){$p=[Diagnostics.ProcessStartInfo]::new((Get-Command node.exe).Source);$p.UseShellExecute=$false;$p.CreateNoWindow=$true;$p.WorkingDirectory=$root;$p.ArgumentList.Add('-e');$p.ArgumentList.Add($Code);$p.Environment.Clear();$p.Environment['SystemRoot']='C:\Windows';$p.Environment['NODE_DISABLE_COMPILE_CACHE']='1';return $p}
function Run-Local([string]$Name){
 if($watch.Elapsed.TotalSeconds -gt 25){throw 'Suite deadline'}
 $dir=Join-Path $root $Name;[void][IO.Directory]::CreateDirectory($dir)
 $ctx=@{run=$Name;number=0;started=[DateTimeOffset]::Now.ToString('o');directory=$dir;journalPath=(Join-Path $dir 'journal.json');promptSha256='LOCAL';authorization='engineering-20261114';priorBudget=@{};reserved=$true;pid=$null;creationTicks=$null;sessionId='';errors=[Collections.Generic.List[object]]::new();firstError=$null;knownProcesses=@();cleanupConfirmed=$false;blocked=$false;evidenceComplete=$true;persistenceFatal=$false;fallbackFiles=[Collections.Generic.List[string]]::new()}
 $code="console.log(JSON.stringify({type:'thread.started',thread_id:'22222222-2222-4222-8222-222222222222'}));process.stdin.resume();setTimeout(()=>process.exit(0),700);"
 $r=Invoke-USupervisedProcess (Local-PSI $code) '中文短输出' (Join-Path $dir 'stdout.txt') (Join-Path $dir 'stderr.txt') 3 $ctx
 $r | ConvertTo-Json -Depth 25 | Set-Content -LiteralPath (Join-Path $dir 'result.json') -Encoding utf8
 return [pscustomobject]@{process=$r;context=$ctx;directory=$dir}
}
try{
 $normal=Run-Local 'normal';Assert-Case 'normal_ends_without_failure' ($normal.process.observedProcessTreeEnded -and -not $normal.process.failure -and $normal.process.evidenceComplete) $normal.process.wallSeconds
 $journals=@(Get-ChildItem -LiteralPath $normal.directory -Force -File | Where-Object Name -Match 'journal.*json$' | ForEach-Object {Get-Content -LiteralPath $_.FullName -Raw | ConvertFrom-Json})
 Assert-Case 'short_session_saved_before_cleanup' (@($journals | Where-Object {$_.stage -eq 'SESSION_OBSERVED' -and $_.sessionId -eq '22222222-2222-4222-8222-222222222222'}).Count -gt 0) $normal.context.sessionId
 $fault='final-checkpoint';$r=Run-Local $fault;Assert-Case 'final_checkpoint_error_in_return' ($r.process.failure.phase -eq 'persist.checkpoint.CLEANUP_FINISHED_OR_UNKNOWN' -and $r.process.blocked -and -not $r.process.evidenceComplete) $r.process.failure
 $fault='unconfirmed-live';$candidate=[Diagnostics.Process]::Start((Local-PSI 'setTimeout(()=>process.exit(0),4200)'));$id=$candidate.Id;$ticks=$candidate.StartTime.ToUniversalTime().Ticks
 $parentInfo=[WorkflowProcessTree]::Probe($id,0,$null);Assert-Case 'same_handle_parent_observed' ($parentInfo.state -eq 'ALIVE' -and $parentInfo.parentPid -eq $PID -and $parentInfo.ntStatus -eq 0) $parentInfo
 $wrong=[WorkflowProcessTree]::StopOwned($id,$ticks+1,$null);Assert-Case 'wrong_creation_identity_not_killed' ($wrong.state -eq 'UNKNOWN' -and -not $wrong.stopRequested -and -not $candidate.HasExited) $wrong
 $r=Run-Local $fault;Assert-Case 'unconfirmed_alive_blocks_terminal_claim' (-not $r.process.observedProcessTreeEnded -and $r.process.unresolvedCandidates[0].state -eq 'ALIVE') $r.process.unresolvedCandidates
 if(-not $candidate.WaitForExit(2500)){throw 'Finite owned fixture failed to exit'}
 $seen=[WorkflowProcessTree]::Probe($id,$ticks,$candidate);$cached=[WorkflowProcessTree]::Probe($id,$ticks,$null);Assert-Case 'confirmed_exit_persists_for_exact_identity' ($seen.state -eq 'EXITED' -and $cached.state -eq 'EXITED') $cached;$candidate.Dispose();$candidate=$null
 $fault='unconfirmed-query';$r=Run-Local $fault;Assert-Case 'unconfirmed_query_failure_blocks' (-not $r.process.observedProcessTreeEnded -and $r.process.unresolvedCandidates[0].state -eq 'UNKNOWN') $r.process.unresolvedCandidates
}catch{$results.Add([pscustomobject]@{name='suite-error';pass=$false;detail=($_ | Out-String)})}
finally{
 if($candidate){if(-not $candidate.WaitForExit(2500)){$candidate.Kill($false);[void]$candidate.WaitForExit(1000)};$candidate.Dispose()}
 $summary=[pscustomobject]@{sourceSha256=(Get-FileHash -LiteralPath (Join-Path $d 'runtime\Process.ps1')).Hash;identitySha256=(Get-FileHash -LiteralPath (Join-Path $d 'runtime\ProcessIdentity.cs')).Hash;elapsedSeconds=$watch.Elapsed.TotalSeconds;pass=@($results | Where-Object pass).Count;fail=@($results | Where-Object {-not $_.pass}).Count;modelCalls=0;syntheticBranchesExplicit=$true;results=@($results)}
 $summary | ConvertTo-Json -Depth 30 | Set-Content -LiteralPath (Join-Path $root 'summary.json') -Encoding utf8
 $summary | Select-Object pass,fail,elapsedSeconds,@{n='directory';e={$root}} | ConvertTo-Json
}
if($summary.fail){throw 'Review regressions failed; inspect evidence'}
