# BoundHarness

A contract-driven, fail-closed execution harness for AI-powered software engineering.

[简体中文](README.zh-CN.md) · [MIT](LICENSE) · Native Windows · [v1.0.0-rc.2](CHANGELOG.md)

![License: MIT](https://img.shields.io/badge/license-MIT-blue) ![Platform: Windows](https://img.shields.io/badge/platform-Windows-0078d4) ![Version: 1.0.0-rc.2](https://img.shields.io/badge/version-1.0.0--rc.2-orange)

> Don't trust agent claims. Verify execution.

BoundHarness is for teams running scoped development tasks on a Windows workstation. It puts approval, run state, verification and local file delivery outside the agent session. GSD Core supplies the native planning and implementation workflow. Codex CLI hosts the supervised agent work. BoundHarness records the evidence required to proceed.

## What the controller verifies

- **Contract-driven execution.** An operator approves the scope, file manifest, write paths, host tools and finite budgets. SHA-256 fingerprints tie execution to the reviewed inputs and evidence.
- **Deterministic governance.** A SQLite state machine and single-writer reservations drive serial dispatch. Missing terminal evidence, changed inputs, scope violations and unknown side effects block progress.
- **Independent verification.** Separate review roles produce bound artifacts. An external comparator runs frozen JSON cases and compares results in the operator’s control domain.
- **Human-governed delivery.** The host can commit exact approved files in the candidate’s local repository. It can prepare and resume checked file promotion. The project owner performs business acceptance separately.

## Architecture

```mermaid
flowchart LR
    subgraph Host["Trusted operator domain"]
        Operator["Operator approval"]
        Controller["BoundHarness controller"]
        Control["SQLite, cases, and receipts"]
        Formal["Formal project"]
        Operator --> Controller
        Controller <--> Control
        Controller -->|"Checked local promotion"| Formal
    end
    subgraph Candidate["Candidate workspace"]
        Agent["Codex CLI and GSD roles in MXC"]
        Files["Candidate files"]
        Check["Read-only MXC case process"]
        Agent --> Files
        Files --> Check
    end
    Controller -->|"Bound unit request"| Agent
    Controller -->|"Case input"| Check
    Check -->|"Observed output"| Controller
```

The lifecycle is **initialize → open an isolated workspace → preflight → approve → plan and execute → verify → prepare and promote locally → owner acceptance**. Recovery commands preserve unresolved evidence and require explicit reconciliation where applicable. [Architecture](docs/architecture.md) · [Lifecycle](docs/execution-lifecycle.md)

## Quick start

Use native Windows, Node.js 24, PowerShell 7.5 or later, Git for Windows and the native `codex.exe` with MXC permission profiles. Python is optional for projects using the Python verifier. GSD Core 1.20.1 comes from the fixed archive in this repository.

```powershell
git clone https://github.com/chituqionggui/bound-harness.git
Set-Location bound-harness
pwsh -NoProfile -NonInteractive -File ./tests/Check-Release.ps1
```

Follow the [verification-only quote example](docs/getting-started.md) to generate a fictional batch, install the fixed Core in a new workspace, run isolation checks and compare the frozen cases. The example requires no model login or calls. The same guide covers preparation and approval for separately authorized model execution and local delivery.

| Task | Commands |
| --- | --- |
| Prepare and inspect | `init`, `workspace-open`, `inspect`, `init-profile`, `check-isolation`, `preflight` |
| Approve and run | `approve`, `verify-contract`, `context`, `run-one`, `run`, `watch`, `status` |
| Stop and recover | `stop`, `reconcile`, `resume`, `recover`, `clear-stop`, `restore-projection` |
| Deliver locally | `prepare`, `promote` |

See the [CLI reference](docs/cli-reference.md) for arguments and the [recovery guide](docs/recovery.md) for state-specific steps.

## Security and scope

This release candidate relies on a trusted host, protected control and runtime directories, the installed Codex CLI and Windows MXC. Its checks attest approved inputs and observed work. Role-call sampling may lag, partial file promotion is visible to other applications, and full live model runs and host failure scenarios require separate validation. Managed projects remain local. [Security model](docs/security-model.md) · [Limitations](docs/limitations.md) · [Private vulnerability reporting](SECURITY.md)

## Documentation and contributions

- [Getting started](docs/getting-started.md) and [configuration](docs/configuration.md)
- [Architecture](docs/architecture.md), [lifecycle](docs/execution-lifecycle.md) and [verification](docs/verification.md)
- [Testing and contributing](CONTRIBUTING.md), [engineering policy](POLICY.md) and [changelog](CHANGELOG.md)

BoundHarness is released under the [MIT License](LICENSE). It is an independent project built with GSD Core and Codex CLI. The [third-party notices](THIRD_PARTY_NOTICES.md) identify the bundled components and their licenses.
