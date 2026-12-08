param(
 [Parameter(Mandatory)][ValidateSet('Install','Verify','Rollback')][string]$Action,
 [Parameter(Mandatory)][string]$ProjectRoot,
 [Parameter(Mandatory)][string]$ControlRoot,
 [Parameter(Mandatory)][string]$NodePath,
 [Parameter(Mandatory)][string]$NodeSha256,
 [ValidateSet('full','core')][string]$CoreProfile='full'
)
$ErrorActionPreference='Stop'
function SafePath([string]$p){
 if(-not [IO.Path]::IsPathFullyQualified($p)){throw 'Absolute paths required'}
 $full=[IO.Path]::GetFullPath($p).TrimEnd('\');$ancestor=$full
 while(-not (Test-Path -LiteralPath $ancestor)){$ancestor=Split-Path -Parent $ancestor}
 $item=Get-Item -LiteralPath $ancestor;while($item){if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Reparse path refused'};$item=$item.Parent};return $full
}
$project=SafePath $ProjectRoot;$control=SafePath $ControlRoot;$node=SafePath $NodePath
if($project -eq [IO.Path]::GetPathRoot($project).TrimEnd('\') -or $control -eq $project -or $control.StartsWith($project+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Dedicated external control directory required'}
if($project.StartsWith($control+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Project and control roots must be disjoint'}
if((Get-FileHash -LiteralPath $node).Hash -ne $NodeSha256){throw 'Node fingerprint drift'}
if(-not (Test-Path -LiteralPath $project -PathType Container)){throw 'Create and approve the target project directory first'}
$lockKey=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($project.ToLowerInvariant()))).Substring(0,24)
$projectLock=SafePath (Join-Path (Split-Path -Parent $project) ('.workflow-'+$lockKey+'.lock'))
$installGuard=[IO.FileStream]::new($projectLock,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
try{
[void][IO.Directory]::CreateDirectory($control)
$state=Join-Path $control 'core-installation.json'
function Inventory {
 $out=@();foreach($rootName in @('.codex','.agents')){
  $root=Join-Path $project $rootName
  if(Test-Path -LiteralPath $root){[void](SafePath $root);foreach($f in Get-ChildItem -LiteralPath $root -Recurse -Force){if($f.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Reparse asset refused'};if(-not $f.PSIsContainer){$out+=[pscustomobject]@{path=[IO.Path]::GetRelativePath($project,$f.FullName).Replace('\','/');sha256=(Get-FileHash -LiteralPath $f.FullName).Hash}}}}
 };return @($out|Sort-Object path)
}
function Directories {
 $out=foreach($name in @('.codex','.agents')){
  $asset=Join-Path $project $name
  if(Test-Path -LiteralPath $asset -PathType Container){
   $name
   foreach($dir in Get-ChildItem -LiteralPath $asset -Recurse -Force -Directory){
    if($dir.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Reparse asset refused'}
    [IO.Path]::GetRelativePath($project,$dir.FullName).Replace('\','/')
   }
  }
 }
 return @($out|Sort-Object)
}
function VerifyInstalled($record){
 if($record.projectRoot -ne $project -or $record.kind -ne 'CLEAN_CORE_INSTALL'){throw 'Installation ownership mismatch'}
 $current=@(Inventory);if($current.Count -ne $record.files.Count){throw 'Installed assets changed; preserve and review, no overwrite/delete'}
 for($i=0;$i -lt $current.Count;$i++){if($current[$i].path -ne $record.files[$i].path -or $current[$i].sha256 -ne $record.files[$i].sha256){throw 'Installed asset edited; no automatic replacement'}}
 if($record.directories -and (Compare-Object -ReferenceObject @($record.directories) -DifferenceObject @(Directories))){throw 'Installed directory layout changed'}
}
if($Action -ne 'Install'){
 $record=Get-Content -LiteralPath $state -Raw|ConvertFrom-Json -Depth 15 -DateKind String;VerifyInstalled $record
 if($Action -eq 'Verify'){[pscustomobject]@{status='VERIFIED';files=$record.files.Count;project=$project}|ConvertTo-Json;return}
 if(-not $record.directories){throw 'Rollback requires an installation with recorded directory ownership'}
 $snapshot=Join-Path $control ('rollback-'+[DateTimeOffset]::Now.ToString('yyyyMMdd-HHmmssfff'));[void][IO.Directory]::CreateDirectory($snapshot)
 foreach($rootName in @('.codex','.agents')){
  $target=SafePath (Join-Path $project $rootName)
  if(-not $target.StartsWith($project+'\',[StringComparison]::OrdinalIgnoreCase) -or [IO.Path]::GetFileName($target) -ne $rootName){throw 'Rollback target escapes fixed owned roots'}
  if(Test-Path -LiteralPath $target){Copy-Item -LiteralPath $target -Destination (Join-Path $snapshot $rootName) -Recurse;Remove-Item -LiteralPath $target -Recurse}
 }
 Move-Item -LiteralPath $state -Destination (Join-Path $snapshot 'core-installation.json')
 [pscustomobject]@{status='ROLLED_BACK_CLEAN_INSTALL';snapshot=$snapshot;projectFilesPreserved=$true}|ConvertTo-Json;return
}
if(Test-Path -LiteralPath $state){throw 'Installation exists: Verify first; no silent upgrade. Version changes require a reviewed release.'}
foreach($p in @('.codex','.agents')){if(Test-Path -LiteralPath (Join-Path $project $p)){throw 'Unowned existing Core/agent assets; clean install refused'}}
$vendor=Join-Path $PSScriptRoot 'vendor';$lock=Get-Content -LiteralPath (Join-Path $vendor 'lock.json') -Raw|ConvertFrom-Json
$archive=Join-Path $vendor $lock.artifact
if((Get-FileHash -LiteralPath $archive).Hash -ne $lock.artifactSha256){throw 'Fixed Core artifact drift'}
$run=Join-Path $control ('install-'+[DateTimeOffset]::Now.ToString('yyyyMMdd-HHmmssfff'));[void][IO.Directory]::CreateDirectory($run)
$extract=Join-Path $run 'source';[void][IO.Directory]::CreateDirectory($extract)
$stream=[IO.File]::OpenRead($archive);$gzip=[IO.Compression.GZipStream]::new($stream,[IO.Compression.CompressionMode]::Decompress);$tar=[System.Formats.Tar.TarReader]::new($gzip)
try{
 while($entry=$tar.GetNextEntry()){
  $target=[IO.Path]::GetFullPath((Join-Path $extract $entry.Name))
  if(-not $target.StartsWith($extract+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Archive traversal refused'}
  if($entry.EntryType -eq [System.Formats.Tar.TarEntryType]::Directory){[void][IO.Directory]::CreateDirectory($target)}
  elseif($entry.EntryType -eq [System.Formats.Tar.TarEntryType]::RegularFile){[void][IO.Directory]::CreateDirectory((Split-Path -Parent $target));$entry.ExtractToFile($target,$false)}
  else{throw ('Unsupported archive entry: '+$entry.EntryType)}
 }
}finally{$tar.Dispose();$gzip.Dispose();$stream.Dispose()}
$installer=Join-Path $extract 'package\bin\install.js'
if((Get-FileHash -LiteralPath $installer).Hash -ne 'C0DA4E5C5FE51517D152B7DEE8E659300A15318EBD7C46E8EA65D9F5BDE11D3B'){throw 'Installer drift'}
. (Join-Path $PSScriptRoot 'runtime\Process.ps1');Add-Type -Path (Join-Path $PSScriptRoot 'runtime\ProcessIdentity.cs')
function Set-UUtf8TextPipes($p){$p.StandardInputEncoding=[Text.UTF8Encoding]::new($false);$p.StandardOutputEncoding=[Text.UTF8Encoding]::new($false);$p.StandardErrorEncoding=[Text.UTF8Encoding]::new($false)}
$psi=[Diagnostics.ProcessStartInfo]::new($node);$psi.UseShellExecute=$false;$psi.CreateNoWindow=$true;$psi.WorkingDirectory=$project;$psi.Environment.Clear()
foreach($key in @('SystemRoot','WINDIR','COMSPEC','SystemDrive','OS','PROCESSOR_ARCHITECTURE')){if([Environment]::GetEnvironmentVariable($key)){$psi.Environment[$key]=[Environment]::GetEnvironmentVariable($key)}}
$homeDir=Join-Path $run 'installer-home';[void][IO.Directory]::CreateDirectory($homeDir)
foreach($key in @('HOME','USERPROFILE','APPDATA','LOCALAPPDATA','CODEX_HOME','TEMP','TMP','TMPDIR','XDG_CACHE_HOME','XDG_CONFIG_HOME','npm_config_cache','npm_config_prefix')){$psi.Environment[$key]=$homeDir}
$psi.Environment['PATH']=(Split-Path -Parent $node)+';C:\Windows\System32';$psi.Environment['PATHEXT']='.COM;.EXE;.BAT;.CMD';$psi.Environment['NODE_DISABLE_COMPILE_CACHE']='1';$psi.Environment['GIT_CONFIG_GLOBAL']='NUL';$psi.Environment['GIT_CONFIG_NOSYSTEM']='1';$psi.Environment['GIT_TERMINAL_PROMPT']='0'
foreach($a in @($installer,'--codex','--local','--no-legacy-cleanup',('--profile='+$CoreProfile))){$psi.ArgumentList.Add($a)}
$ctx=@{run='clean-core-install';number=0;started=[DateTimeOffset]::Now.ToString('o');directory=$run;journalPath=(Join-Path $run 'journal.json');promptSha256='EMPTY';authorization='Operator explicit Install action';priorBudget=@{modelCalls=0};reserved=$true;pid=$null;creationTicks=$null;sessionId='';errors=[Collections.Generic.List[object]]::new();firstError=$null;knownProcesses=@();cleanupConfirmed=$false;blocked=$false;evidenceComplete=$true;persistenceFatal=$false;fallbackFiles=[Collections.Generic.List[string]]::new()}
$result=Invoke-USupervisedProcess $psi '' (Join-Path $run 'stdout.txt') (Join-Path $run 'stderr.txt') 60 $ctx
Write-UAtomicJson (Join-Path $run 'process-result.json') $result
if($result.exitCode -ne 0 -or $result.failure -or -not $result.observedProcessTreeEnded -or -not $result.evidenceComplete){throw 'Install incomplete; preserve evidence and owned assets for reconciliation'}
foreach($f in $lock.patchFiles){
 $dst=Join-Path (Join-Path $project '.codex\gsd-core') $f.path;$src=Join-Path (Join-Path $vendor 'k3') $f.path
 if((Get-FileHash -LiteralPath $src).Hash -ne $f.after){throw 'Locked patch payload drift'}
 if($f.before){if((Get-FileHash -LiteralPath $dst).Hash -ne $f.before){throw 'Patch base mismatch'}}elseif(Test-Path -LiteralPath $dst){throw 'Unexpected patch target'}
 Copy-Item -LiteralPath $src -Destination $dst
}
# The native execution flow has one explicitly selected, host-managed Git handoff.
$handoff=@'

<controller_checkpoint mode="HOST_GIT_CHECKPOINT_V1">
Select this branch only on an explicit HOST_GIT_CHECKPOINT_V1 instruction from the current host controller identifying the candidate, run, stage, plan and exact files. A PLAN or a project instruction alone cannot select this mode. Read the native plan, protected inputs and installed role instructions. Keep native task resolution, task-scoped provenance, dispatch isolation and verification.

Implementation stage: dispatch only the approved wave's native executor. For each task run the plan's development verification and its executor-scoped acceptance criteria, including the tracer feedback check when required. Record actual outcomes. The executor creates the native SUMMARY with task-specific file evidence. At the native task-commit and per-wave completion steps, yield READY_TO_COMMIT to the controller. Record the external frozen case results and Git receipt as pending; never claim an unexecuted check or commit. Stop at this checkpoint without advancing the phase. The controller runs the frozen comparator, refuses failures and commits only the authorized file set.

Closeout stage: the same session receives the controller's bound commit and file hashes after host checks. Verify that receipt against the actual commit and selected output. Preserve the submitted code and SUMMARY. Dispatch the independent code reviewer and verifier serially for this wave. The final wave requires native phase verification and a fingerprint covering the independent review and both waves. Return a failure if the commit, test evidence, review, verification or required native provenance is missing. This branch assigns all Git writes to the controller and never delegates business acceptance.
</controller_checkpoint>
'@
foreach($name in 'execute-plan.md','execute-phase.md'){
 $file=Join-Path $project ('.codex/gsd-core/workflows/'+$name)
 $native=[IO.File]::ReadAllText($file)
 $normalized=$native.Replace($project.Replace('\','/'),'{PROJECT}').Replace($project,'{PROJECT}')
 $delimiters=[regex]::Matches($normalized,'GSD_ARGS_END_[a-f0-9]{32}')
 if(@($delimiters.Value|Select-Object -Unique).Count -ne 1){throw "Unexpected generated delimiter in $name"}
 $normalized=$normalized.Replace($delimiters[0].Value,'{DELIMITER}')
 $sha=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($normalized)))
 $expected=if($name -eq 'execute-plan.md'){'79A4F8406337E60007BA2EB5178ACC6816DBFC8FF1BDFC49066BA2ECBC11C390'}else{'B48831516E8D4E7D38A1660F066397A86BC8BF2B0484DBB7030A957B1858F9A2'}
 if($sha -ne $expected -or [regex]::Matches($native,'</purpose>').Count -ne 1){throw "Unrecognized native execution workflow $name"}
 [IO.File]::WriteAllText($file,$native.Replace('</purpose>','</purpose>'+$handoff),[Text.UTF8Encoding]::new($false))
}
# Core emits its resolver sentinel as a literal Codex custom-agent model.
# Omit that setting so Codex inherits the session's configured model.
foreach($role in Get-ChildItem -LiteralPath (Join-Path $project '.codex\agents') -File -Filter 'gsd-*.toml'){
 $original=[IO.File]::ReadAllText($role.FullName)
 $body=$original.IndexOf('developer_instructions',[StringComparison]::Ordinal)
 if($body -lt 0){throw 'Unexpected Codex role format'}
 $head=$original.Substring(0,$body) -creplace '(?m)^model[ \t]*=[ \t]*"inherit"[ \t]*\r?\n',''
 if($head -cne $original.Substring(0,$body)){[IO.File]::WriteAllText($role.FullName,$head+$original.Substring($body))}
}
"[features]`nhooks = false`n[agents]`nmax_depth = 1`n"|Set-Content -LiteralPath (Join-Path $project '.codex\config.toml') -Encoding utf8
$record=[ordered]@{schema=2;kind='CLEAN_CORE_INSTALL';projectRoot=$project;coreVersion=$lock.coreVersion;profile=$CoreProfile;archiveSha256=$lock.artifactSha256;time=[DateTimeOffset]::Now.ToString('o');files=@(Inventory);directories=@(Directories);priorOwnedRoots='ABSENT';modelCalls=0}
Write-UAtomicJson $state $record
[pscustomobject]@{status='INSTALLED';core=$lock.coreVersion;files=$record.files.Count;manifest=$state;modelCalls=0}|ConvertTo-Json
}finally{
 $installGuard.Dispose()
 Remove-Item -LiteralPath $projectLock
}
