function Test-URoleBudget($Context) {
 if($null -eq $Context.roleLimit -or !$Context.sessionId){return $true}
 if($Context.sessionId -notmatch '^[a-fA-F0-9-]{36}$'){throw 'Invalid session identity for budget monitor'}
 if(!$Context.roleLog){
  $found=@(Get-ChildItem -LiteralPath $Context.sessions -Filter ('*-'+$Context.sessionId+'.jsonl') -Recurse -File -ErrorAction Stop)
  if($found.Count -gt 1){throw 'Ambiguous session budget source'}
  if(!$found.Count){return $true}
  $Context.roleLog=$found[0].FullName
 }
 $stream=[IO.FileStream]::new($Context.roleLog,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::ReadWrite)
 try{
  if($stream.Length -lt $Context.roleOffset){throw 'Session counter source truncated'}
  [void]$stream.Seek($Context.roleOffset,[IO.SeekOrigin]::Begin)
  $reader=[IO.StreamReader]::new($stream,[Text.UTF8Encoding]::new($false,$true))
  try{$chunk=$reader.ReadToEnd()}finally{$reader.Dispose()}
 }finally{$stream.Dispose()}
 $lines=($Context.rolePartial+$chunk).Split("`n")
 $Context.rolePartial=$lines[-1];$Context.roleOffset+=[Text.Encoding]::UTF8.GetByteCount($chunk)
 foreach($line in ($lines|Select-Object -SkipLast 1)){
  if(!$line.Trim()){continue}
  $record=ConvertFrom-Json -InputObject $line -Depth 50 -DateKind String
  if($record.type -eq 'event_msg' -and $record.payload.item.type -eq 'SubAgentActivity' -and $record.payload.item.kind -in @('started','interacted') -and [DateTimeOffset]::Parse($record.timestamp) -ge [DateTimeOffset]::Parse($Context.started)){$Context.roleUsed++}
 }
 return $Context.roleUsed -le $Context.roleLimit
}
