# Getting started

## Requirements

- A native Windows workstation with an account able to run Codex MXC permission profiles and, for local promotion, move files on the selected volume.
- Node.js 24 with `node:sqlite`, PowerShell 7.5 or later and Git for Windows. The controller pins the Git installation root and expects `cmd/git.exe` under it.
- The native Windows `codex.exe`. Install Codex using the [official CLI instructions](https://learn.chatgpt.com/docs/codex/cli). npm installations can put the real executable inside the installed package. Use its full path when the shell exposes only a PowerShell or command shim.
- The executable and exact version for any optional Python JSON adapter. The example below uses Node.js.
- GSD Core 1.20.1 is included as a pinned archive. BoundHarness has no npm install step.

## Run the verification-only quote example

Start in a clean BoundHarness clone in PowerShell 7. The example makes disposable copies under `.work/`. It passes fictional input to a local Node process and uses MXC to check filesystem permissions. Use the exact native Codex executable on your machine.

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$codexExe = Read-Host 'Full path to the native Windows codex.exe'
$codexExe = (Resolve-Path -LiteralPath $codexExe).Path
if ([IO.Path]::GetFileName($codexExe) -ne 'codex.exe') {
    throw 'Use the native codex.exe'
}

$demo = Join-Path (Get-Location) ('.work/quote-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$recipeDir = Join-Path $demo 'recipe'
[void][IO.Directory]::CreateDirectory($recipeDir)
Copy-Item -LiteralPath './examples/quote/source' -Destination (Join-Path $demo 'source-project') -Recurse
Copy-Item -LiteralPath './examples/quote/scope.md' -Destination (Join-Path $recipeDir 'scope.md')

$recipe = Get-Content -LiteralPath ./init.example.json -Raw | ConvertFrom-Json
$recipe.host.node = (Get-Command node.exe).Source
$recipe.host.pwsh = (Get-Command pwsh.exe).Source
$recipe.host.codex = $codexExe
$recipe.host.gitDirectory = (Resolve-Path (Join-Path (& git --exec-path) '../../..')).Path
$recipe.version = & $recipe.host.node --version
$recipeFile = Join-Path $recipeDir 'init.json'
$recipe | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $recipeFile -Encoding utf8

$project = Join-Path $demo 'candidate-workspace'
$control = Join-Path $demo 'batch-control'
$batch = Join-Path $control 'batch.json'
$nodeHash = (Get-FileHash -LiteralPath $recipe.host.node -Algorithm SHA256).Hash

node ./workflow.cjs init $recipeFile
node ./workflow.cjs workspace-open $batch
pwsh -NoProfile -NonInteractive -File ./Install-Core.ps1 -Action Install -ProjectRoot $project -ControlRoot $control -NodePath $recipe.host.node -NodeSha256 $nodeHash
pwsh -NoProfile -NonInteractive -File ./Install-Core.ps1 -Action Verify -ProjectRoot $project -ControlRoot $control -NodePath $recipe.host.node -NodeSha256 $nodeHash
node ./workflow.cjs init-profile $batch
node ./workflow.cjs inspect $batch
node ./workflow.cjs check-isolation $batch
node ./workflow.cjs preflight $batch
```

Review the copied [scope](../examples/quote/scope.md), the generated `batch.json` and the inputs and expected values in `cases.json`. Confirm that `verificationOnly` is enabled. Once both permission profiles pass, approve the local verification and run the cases.

```powershell
node ./workflow.cjs approve $batch
node ./workflow.cjs verify-contract $batch
node ./workflow.cjs status $batch
```

The case output should report `clean: true` and `match: true` for `empty-order` and `mixed-shipping`. The batch stays `READY` with zero model calls and execution disabled. A failed isolation or planning preflight blocks the example. Preserve the output and check the reported host or input problem.

## Prepare a separate execution batch

1. Create a new recipe with an independently reviewed source inventory, native GSD planning records, written scope, requirements mapping, exact outputs and external cases. Start with the [configuration reference](configuration.md). Choose disjoint source, candidate, control and runtime directories. Use fresh paths for the candidate and control roots, and keep a real batch’s trust domains separate from this clone.
2. For model execution, omit `verificationOnly` or set it to `false` before `init`. For a multi-plan phase, set `allowLocalCommit: true` and configure `localGit` with `byPlan: true`, a `phase/…` branch and the hash of the pinned installation’s `cmd/git.exe`. Include the plan IDs and exact per-plan outputs in the recipe. Source files to be committed must exist as clean baseline files at initial Git preflight.
3. Run `init`, then `workspace-open`. On the host, initialize an independent Git repository in the candidate workspace and explicitly stage only the frozen manifest. Use the approved branch and a repository-local operator identity. Keep the index clean and the repository free of remotes, active hooks and Git attributes affecting approved files. The formal source’s Git metadata remains in place.

   ```powershell
   $git = Join-Path $recipe.host.gitDirectory 'cmd/git.exe'
   & $git -C $project init -b $recipe.localGit.branch
   & $git -C $project config --local user.name $approvedName
   & $git -C $project config --local user.email $approvedEmail
   $baselineFiles = @($recipe.files)
   & $git -C $project add -- @baselineFiles
   & $git -C $project commit -m 'Freeze approved candidate baseline'
   ```

4. Install the locked Core and initialize the runtime profile. For the authorized native GSD roles, register only the required TOML byte copies from the installation receipt in the batch’s dedicated `codex-home/agents`. Record their provenance, fingerprints and intended roles. The workspace stays untrusted. Run `check-isolation` and `preflight` on each host. Keep the approved Codex version and capture the effective sandbox on the real host.
5. Review the finished batch and the exact model authority and budgets. For actual model work, authenticate the native CLI in the generated batch runtime’s `codex-home`. Follow the [official authentication instructions](https://learn.chatgpt.com/docs/auth) and keep the credential files in the operator trust domain. Approve the batch and run the baseline comparator if that is part of the approved plan. A failing comparator preserves its evidence.
6. Run `context` for the bound handoff, then use `run-one` for one model attempt or `watch` for automated serial advancement. Inspect progress with `status`. If the batch reaches `AWAITING_ACCEPTANCE`, review the evidence and the exact changes before separately authorizing the `prepare` and `promote` steps. Keep the formal project quiescent during promotion. The owner decides business acceptance after local delivery.

Refer to the [CLI](cli-reference.md), [verification](verification.md) and [recovery](recovery.md) guides for command details, expected evidence and interrupted work.
