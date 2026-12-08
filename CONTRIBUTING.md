# Contributing

## Development setup

Use a native Windows shell with Node.js 24, PowerShell 7.5 or later and Git for Windows. The offline regression suite uses temporary fixtures and runs without model authorization. Check the [getting started guide](docs/getting-started.md) for the separate prerequisites for testing the live MXC profile.

From the repository root in PowerShell 7:

```powershell
pwsh -NoProfile -NonInteractive -File ./tests/Check-Release.ps1
$suites = Get-ChildItem ./tests -Filter '*.test.cjs' | ForEach-Object FullName
node --test --test-reporter=tap @suites
$out = Join-Path (Get-Location) ('.work/tests-' + [guid]::NewGuid().ToString('N'))
pwsh -NoProfile -NonInteractive -File ./tests/process-creation-exclusion.ps1 -OutputRoot $out
pwsh -NoProfile -NonInteractive -File ./tests/process-lifecycle.ps1 -OutputRoot $out
pwsh -NoProfile -NonInteractive -File ./tests/review-regression.ps1
```

Run the suite in a dedicated clone or from the GitHub Actions workflow. Report which tests used synthetic processes, which exercised Windows APIs, and whether live MXC probes ran.

## Issues and pull requests

- Open an issue with the expected behavior, observed behavior, platform, version, and a minimal example using fictional data. Use [private reporting](SECURITY.md) for vulnerabilities.
- Keep pull requests focused. Describe how callers and existing batches are affected, list the actual verification commands and outcomes, and update the English and Chinese entry points when user-facing behavior changes.
- Preserve the [engineering policy](POLICY.md). Changes to state transitions, approval scope, process identity, acceptance evidence or promotion need explicit treatment in review and focused regression coverage.
- Keep credentials, local paths, control records, sessions and test artifacts out of commits. Preserve the fixed archive, patch fingerprints and upstream notices when working with the Core integration. See [third-party notices](THIRD_PARTY_NOTICES.md).
