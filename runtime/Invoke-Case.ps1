param([Parameter(Mandatory)][string]$Request)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Process.ps1')
Add-Type -Path (Join-Path $PSScriptRoot 'ProcessIdentity.cs')
function Set-UUtf8TextPipes($p){$e=[Text.UTF8Encoding]::new($false);$p.StandardInputEncoding=$e;$p.StandardOutputEncoding=$e;$p.StandardErrorEncoding=$e}
$dir=Split-Path -Parent $Request
$r=Get-Content -Raw -LiteralPath $Request|ConvertFrom-Json -AsHashtable
$p=[Diagnostics.ProcessStartInfo]::new($r.executable)
$p.UseShellExecute=$false;$p.CreateNoWindow=$true;$p.WorkingDirectory=$r.cwd;$p.Environment.Clear()
foreach($k in $r.env.Keys){$p.Environment[$k]=$r.env[$k]}
foreach($a in $r.args){$p.ArgumentList.Add($a)}
$ctx=@{run=$r.id;number=0;started=[DateTimeOffset]::Now.ToString('o');directory=$dir;journalPath=(Join-Path $dir 'journal.json');promptSha256=(Get-FileHash -LiteralPath $Request).Hash;authorization=$r.binding;priorBudget=@{seconds=$r.seconds};reserved=$true;pid=$null;creationTicks=$null;sessionId='';errors=[Collections.Generic.List[object]]::new();firstError=$null;knownProcesses=@();cleanupConfirmed=$false;blocked=$false;evidenceComplete=$true;persistenceFatal=$false;fallbackFiles=[Collections.Generic.List[string]]::new();stopFile=$r.stop}
$result=Invoke-USupervisedProcess $p $r.input (Join-Path $dir 'stdout.jsonl') (Join-Path $dir 'stderr.txt') $r.seconds $ctx
Write-UAtomicJson (Join-Path $dir 'process-result.json') $result
if($result.failure -or $result.exitCode -ne 0 -or !$result.observedProcessTreeEnded -or !$result.evidenceComplete -or $result.persistenceFatal){exit 21}
