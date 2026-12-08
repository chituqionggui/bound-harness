param([Parameter(Mandatory)][string]$OutputRoot)
$ErrorActionPreference='Stop'
$source=Split-Path -Parent $PSScriptRoot
. (Join-Path $source 'runtime/Process.ps1')
$root=[IO.Directory]::CreateDirectory((Join-Path $OutputRoot ('creation-exclusion-'+[guid]::NewGuid().ToString('N')))).FullName
$results=[Collections.Generic.List[object]]::new()
$script:cimCalls=0;$script:cimMode='one';$script:rows=@();$script:probe=$null
function Get-CimInstance {
 param($ClassName,$Filter,$OperationTimeoutSec,$ErrorAction)
 $script:cimCalls++
 if($ClassName -ne 'Win32_Process' -or $Filter -ne 'ProcessId = 77' -or $OperationTimeoutSec -ne 1){throw 'Unexpected synthetic query'}
 if($script:cimMode -eq 'throw'){throw 'SYNTHETIC_PROVIDER_FAILURE'}
 return $script:rows
}
function Get-UProcessState($Id,$Ticks,$RootProcess){return $script:probe}
function Assert-Case($Name,$Pass){$results.Add([pscustomobject]@{name=$Name;pass=[bool]$Pass});if(-not $Pass){throw ('Assertion failed: '+$Name)}}
function Baseline {
 $now=[DateTime]::UtcNow
 $script:cimCalls=0;$script:cimMode='one'
 $script:candidate=[pscustomobject]@{pid=77;expectedTicks=0L;observedTicks=$null;confirmedOwned=$false;state='UNKNOWN';reason='unconfirmed_parentage: OpenProcess(query|synchronize)';nativeErrorCode=5;nominatedParentPid=88;nominatedParentTicks=$now.AddMinutes(-5).Ticks;parentObservedTicks=$now.AddMinutes(-5).Ticks;observedAtTicks=$now.AddMinutes(-1).Ticks;parentState='ALIVE'}
 $script:probe=[pscustomobject]@{pid=77;expectedTicks=0L;observedTicks=$null;confirmedOwned=$false;state='UNKNOWN';reason='OpenProcess(query|synchronize)';nativeErrorCode=5}
 $script:rows=@([pscustomobject]@{ProcessId=77;ParentProcessId=88;CreationDate=$now.AddMinutes(-10)})
}
try {
 Baseline
 $r=Get-UCreationExclusion $candidate $probe @()
 Assert-Case 'older unique local identity is unrelated, not exited or owned' ($r.state -eq 'UNRELATED' -and -not $r.confirmedOwned -and $r.creationExclusionEvidence -and $cimCalls -eq 1)
 Assert-Case 'original unknown observations remain unchanged' ($candidate.state -eq 'UNKNOWN' -and $probe.state -eq 'UNKNOWN' -and $null -eq $probe.PSObject.Properties['creationExclusionEvidence'])
 foreach($case in @(
  @{name='confirmed ownership';edit={$script:candidate.confirmedOwned=$true}},
  @{name='owned PID mapping';edit={}},
  @{name='known expected identity';edit={$script:candidate.expectedTicks=1L}},
  @{name='known observed identity';edit={$script:candidate.observedTicks=1L}},
  @{name='missing parent identity';edit={$script:candidate.nominatedParentTicks=0L}},
  @{name='unconfirmed original parent';edit={$script:candidate.parentState='UNKNOWN'}},
  @{name='mismatched original parent identity';edit={$script:candidate.parentObservedTicks++}},
  @{name='missing original observation';edit={$script:candidate.observedAtTicks=0L}},
  @{name='wrong probe PID';edit={$script:probe.pid=78}},
  @{name='probe has expected identity';edit={$script:probe.expectedTicks=1L}},
  @{name='probe has same-handle creation';edit={$script:probe.observedTicks=[DateTime]::UtcNow.Ticks}},
  @{name='different API failure';edit={$script:probe.reason='WaitForSingleObject(0)'}},
  @{name='query before original observation';edit={$script:candidate.observedAtTicks=[DateTime]::UtcNow.AddMinutes(1).Ticks}},
  @{name='missing CIM row';edit={$script:rows=@()}},
  @{name='duplicate CIM rows';edit={$script:rows=@($script:rows[0],$script:rows[0])}},
  @{name='wrong CIM PID';edit={$script:rows[0].ProcessId=78}},
  @{name='wrong original numeric parent';edit={$script:rows[0].ParentProcessId=89}},
  @{name='non-date creation';edit={$script:rows[0].CreationDate='not a date'}},
  @{name='ambiguous timezone';edit={$script:rows[0].CreationDate=[DateTime]::SpecifyKind($script:rows[0].CreationDate,[DateTimeKind]::Unspecified)}},
  @{name='same creation';edit={$script:rows[0].CreationDate=[DateTime]::new([long]$script:candidate.nominatedParentTicks,[DateTimeKind]::Utc)}},
  @{name='younger creation';edit={$script:rows[0].CreationDate=[DateTime]::UtcNow}},
  @{name='insufficient precision margin';edit={$script:rows[0].CreationDate=[DateTime]::new(([long]$script:candidate.nominatedParentTicks-5000000L),[DateTimeKind]::Utc)}},
  @{name='provider failure';edit={$script:cimMode='throw'}}
 )){
  Baseline
  & $case.edit
  $owned=if($case.name -eq 'owned PID mapping'){@([pscustomobject]@{pid=77;expectedTicks=42L;state='EXITED'})}else{@()}
  $r=Get-UCreationExclusion $candidate $probe $owned
  Assert-Case ($case.name+' remains UNKNOWN') ($r.state -eq 'UNKNOWN')
 }
 Baseline
 $r=Resolve-UCandidate $candidate @()
 Assert-Case 'execution polling never invokes CIM exclusion' ($r.state -eq 'UNKNOWN' -and $cimCalls -eq 0)
 $r=Resolve-UCandidate $candidate @() -AllowCreationExclusion
 Assert-Case 'explicit cleanup resolution may exclude with proof' ($r.state -eq 'UNRELATED' -and $cimCalls -eq 1)
}catch{$results.Add([pscustomobject]@{name='suite-error';pass=$false;detail=($_ | Out-String)})}
$summary=[ordered]@{classification='SIMULATED process/CIM ports, actual production PowerShell functions';processSha256=(Get-FileHash -LiteralPath (Join-Path $source 'runtime/Process.ps1')).Hash;pass=@($results|Where-Object pass).Count;fail=@($results|Where-Object {-not $_.pass}).Count;results=@($results);directory=$root}
$summary|ConvertTo-Json -Depth 12|Set-Content -LiteralPath (Join-Path $root 'summary.json') -Encoding utf8
[pscustomobject]@{pass=$summary.pass;fail=$summary.fail;directory=$root}|ConvertTo-Json
if($summary.fail){throw 'Creation exclusion tests failed'}
