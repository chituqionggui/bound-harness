param([Parameter(Mandatory)][string]$Source,[Parameter(Mandatory)][string]$Destination,[Parameter(Mandatory)][string]$Sha256)
$ErrorActionPreference='Stop'
Add-Type -Path (Join-Path $PSScriptRoot 'CheckedMove.cs')
[CheckedMove]::Move($Source,$Destination,$Sha256)
