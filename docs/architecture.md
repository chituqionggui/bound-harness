# Architecture

The operator approves the task and controls the host. The controller implements governance. Installed GSD Core supplies requirements, planning, native executor workflows and validation conventions. Codex CLI runs those workflows and the local sandbox commands. The owner determines business acceptance.

## Execution domains

| Domain | Contents and authority |
| --- | --- |
| Operator and controller | BoundHarness installation, approved scope, frozen cases, authoritative SQLite state, run evidence, process supervisor and transaction backups. The host takes local Git checkpoints and performs explicit file promotion. |
| Formal source | Existing project and optional Git metadata. The controller reads the file baseline and performs a reviewed promotion into exact authorized paths. |
| Candidate workspace | Isolated copy of the approved file manifest, installed GSD Core and optional standalone Git repository. The implementation sandbox permits candidate writes subject to protected assets and a controller-enforced scope check. |
| Independent checking | A separate MXC permission profile. During JSON verification a supervised process consumes the case input over standard input and returns observed output. The comparison and the expected values stay in the control domain. |
| Dedicated runtime | One batch’s Codex home, sessions, profile and host environment. Treat this as operator-owned evidence and authentication state. |

See the [architecture diagram](../README.md#architecture) and [security model](security-model.md) for the relationships and trust assumptions.

## Code map

| Entry point or files | Responsibility |
| --- | --- |
| [`workflow.cjs`](../workflow.cjs) | CLI, approval, run orchestration, evidence checks, local Git checkpoints and reconciliation. |
| [`core/`](../core/) | Configuration and manifest admission, deterministic scheduler, SQLite revisions, contracts, evidence and filesystem transaction logic. |
| [`runtime/`](../runtime/) | PowerShell supervision, Windows process identity, checked move helper and legacy Node TAP acceptance parser. |
| [`Install-Core.ps1`](../Install-Core.ps1), [`vendor/`](../vendor/) | Local, fingerprinted Core installation and tightly scoped GSD modifications. |
| [`tests/`](../tests/) | Node and PowerShell regressions with synthetic fixtures, including tests exercising native Windows process and move APIs. |

The controller stores schema 2 revisions in `controller.sqlite` and writes `ledger.json` as a projection for the PowerShell supervisor. Reads verify the linkage between the latest revision, approval and projection. SQLite reservations serialize work for a candidate and separately serialize promotions for the same formal source. The host records intents and observes their effects before accepting a receipt.
