$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$files = @(Get-ChildItem -LiteralPath $root -File) + @(
    foreach ($directory in @('core', 'runtime', 'tests', 'examples', 'vendor')) {
        Get-ChildItem -LiteralPath (Join-Path $root $directory) -Recurse -File
    }
)

foreach ($file in $files) {
    switch ($file.Extension) {
        '.cjs' {
            & node --check $file.FullName
            if ($LASTEXITCODE -ne 0) { throw "JavaScript syntax check failed: $($file.Name)" }
        }
        '.json' {
            & node -e 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"))' $file.FullName
            if ($LASTEXITCODE -ne 0) { throw "Invalid JSON: $($file.Name)" }
        }
        '.ps1' {
            $tokens = $null
            $parseErrors = $null
            [void][System.Management.Automation.Language.Parser]::ParseFile(
                $file.FullName, [ref]$tokens, [ref]$parseErrors
            )
            if ($parseErrors.Count) { throw "PowerShell parse error in $($file.Name): $parseErrors" }
        }
    }
}

$vendor = Join-Path $root 'vendor'
$lock = Get-Content -LiteralPath (Join-Path $vendor 'lock.json') -Raw | ConvertFrom-Json
$archive = Join-Path $vendor $lock.artifact
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $lock.artifactSha256) {
    throw 'GSD Core archive hash does not match the lock'
}
$entries = @{}
$required = @{
    'package/LICENSE' = (Get-FileHash -LiteralPath (Join-Path $vendor 'GSD-Core-LICENSE')).Hash
}
foreach ($patch in $lock.patchFiles) {
    $replacement = Join-Path (Join-Path $vendor 'k3') $patch.path
    if ((Get-FileHash -LiteralPath $replacement -Algorithm SHA256).Hash -ne $patch.after) {
        throw "Replacement hash mismatch: $($patch.path)"
    }
    $required['package/gsd-core/' + $patch.path] = $patch.before
}

$stream = [IO.File]::OpenRead($archive)
$gzip = [IO.Compression.GZipStream]::new($stream, [IO.Compression.CompressionMode]::Decompress)
$reader = [System.Formats.Tar.TarReader]::new($gzip)
try {
    while ($entry = $reader.GetNextEntry()) {
        if (!$required.ContainsKey($entry.Name)) { continue }
        if ($entries.ContainsKey($entry.Name) -or !$entry.DataStream) {
            throw "Invalid vendor archive entry: $($entry.Name)"
        }
        $entries[$entry.Name] = (Get-FileHash -InputStream $entry.DataStream -Algorithm SHA256).Hash
    }
} finally {
    $reader.Dispose()
    $gzip.Dispose()
    $stream.Dispose()
}
foreach ($entryName in $required.Keys) {
    if ($entries[$entryName] -ne $required[$entryName]) {
        throw "Archive license or patch base mismatch: $entryName"
    }
}

$fixture = Join-Path $root 'examples/quote/source'
$recipe = Get-Content -LiteralPath (Join-Path $root 'init.example.json') -Raw | ConvertFrom-Json
$fixtureFiles = Get-ChildItem -LiteralPath $fixture -Recurse -Force -File | ForEach-Object {
    [IO.Path]::GetRelativePath($fixture, $_.FullName).Replace('\', '/')
}
if (Compare-Object $recipe.files $fixtureFiles) { throw 'Quote fixture differs from its declared manifest' }
foreach ($case in $recipe.cases) {
    $inputJson = $case.input | ConvertTo-Json -Depth 20 -Compress
    $expected = $case.expected | ConvertTo-Json -Depth 20 -Compress
    $actual = $inputJson | & node (Join-Path $fixture $recipe.entry)
    if ($LASTEXITCODE -ne 0 -or $actual -cne $expected) { throw "Quote fixture mismatch: $($case.id)" }
}

Write-Output 'JavaScript, JSON and PowerShell syntax, vendor integrity and quote fixtures passed.'
