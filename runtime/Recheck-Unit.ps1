param([Parameter(Mandatory)][string]$RunPath)
$ErrorActionPreference = 'Stop'
Add-Type -Path (Join-Path $PSScriptRoot 'ProcessIdentity.cs')
. (Join-Path $PSScriptRoot 'Process.ps1')
$record = Get-Content -Raw -LiteralPath (Join-Path $RunPath 'process-result.json') | ConvertFrom-Json -Depth 70
if (-not $record.processExited -or -not $record.stdoutStderrDrained) {
    throw 'Missing terminal process and pipe evidence'
}
$observations = @(foreach ($entry in @($record.ownedProcessStates) + @($record.unresolvedCandidates)) {
    if ($entry.state -ne 'EXITED') {
        if ($entry.pid -le 0) { throw 'Unresolved process identity' }
        $ticks=if($entry.expectedTicks -gt 0){[long]$entry.expectedTicks}else{[long]$entry.observedTicks}
        $ended=@($record.confirmedExitHistory | Where-Object {
            $_.pid -eq $entry.pid -and $_.expectedTicks -eq $ticks -and $ticks -gt 0 -and
            $_.state -eq 'EXITED' -and $_.reason -in @('started_root_handle','signaled_process','kernel_invalid_pid','signaled_before_terminate','terminate_failed_same_handle_exit_confirmed','identity_mismatch_or_pid_reuse') -and
            (($_.reason -eq 'identity_mismatch_or_pid_reuse' -and $_.observedTicks -gt $ticks) -or
             ($_.reason -ne 'identity_mismatch_or_pid_reuse' -and (!$_.observedTicks -or $_.observedTicks -eq $ticks)))
        })
        if($ended.Count -gt 1){throw 'Conflicting terminal process evidence'}
        if($ended.Count -eq 1){$ended[0]}else{
            $seen=Get-UProcessState $entry.pid $ticks $null
            if($seen.state -eq 'UNKNOWN' -and $ticks -eq 0 -and
               -not @($record.ownedProcessStates | Where-Object pid -eq $entry.pid).Count){
                # Only the bound original nomination can supply its parent identity.
                # The current numeric parent PID is never used to invent a baseline.
                $origins=@($record.candidateHistory | Where-Object {
                    -not $_.resolved -and $_.first.pid -eq $entry.pid -and
                    $_.first.expectedTicks -eq $entry.expectedTicks -and $_.first.observedTicks -eq $entry.observedTicks
                })
                if($origins.Count -eq 1){$seen=Get-UCreationExclusion $origins[0].first $seen $record.ownedProcessStates}
            }
            $seen
        }
    }
})
if (@($observations | Where-Object {
    $_.state -ne 'EXITED' -and -not ($_.state -eq 'UNRELATED' -and $_.confirmedOwned -ne $true -and $_.creationExclusionEvidence)
}).Count) {
    throw 'Recorded process activity has not ended'
}
[ordered]@{processExited=$true; stdoutStderrDrained=$true; sourceSha256=(Get-FileHash -LiteralPath (Join-Path $RunPath 'process-result.json')).Hash; observations=$observations} | ConvertTo-Json -Depth 10
[WorkflowProcessTree]::ReleaseHandles()
