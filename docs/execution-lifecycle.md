# Execution lifecycle

## Approval and dispatch

`init` produces a draft recipe result. `workspace-open` creates a new candidate and records the binding to the batch and source manifest. The operator checks the pinned installation, approved paths, cases and MXC profiles. `approve` creates the initial `READY` revision in the SQLite state store.

The scheduler processes explicit dependencies and approved serial GSD waves. It selects an eligible unit in declared order, records its identity and reserves budget before execution. A unit is a supervised top-level invocation or continuation. Recovery and repair use the same frozen authority and finite budgets.

```mermaid
stateDiagram-v2
    [*] --> READY: approve
    READY --> RUNNING: claim
    RUNNING --> READY: unit passed
    RUNNING --> WAITING_HUMAN: operator input needed
    WAITING_HUMAN --> RUNNING: bound answer
    RUNNING --> REPAIR_NEEDED: eligible check mismatch
    REPAIR_NEEDED --> RUNNING: bounded continuation
    RUNNING --> READY_TO_COMMIT: local checkpoint
    READY_TO_COMMIT --> READY: host commit receipt
    RUNNING --> BLOCKED: stopped or failed with proof
    RUNNING --> UNKNOWN_ACTIVITY: unresolved activity
    UNKNOWN_ACTIVITY --> WAITING_HUMAN: reconcile waiting session
    UNKNOWN_ACTIVITY --> BLOCKED: reconcile ended activity
    BLOCKED --> READY: bounded recovery
    BLOCKED --> CLOSEOUT_RETRY: bound Git continuation
    CLOSEOUT_RETRY --> RUNNING: resume closeout
    READY --> AWAITING_ACCEPTANCE: all units passed
```

The diagram summarizes the schema 2 ledger transitions. STOP is a durable marker outside those states. It controls future launches independently of the ledger snapshot.

## Engineering gates

A plan needs independent checking and binds the exact planned paths. For a host-managed execute wave, the native executor returns a checkpoint, the host runs frozen checks, and approved files receive a local Git commit. Fresh independent review and verification bind the resulting artifacts. Intermediate waves have plan-specific checker and verifier notes. The final wave checks the complete phase and all frozen cases.

When every unit passes, the ledger reaches `AWAITING_ACCEPTANCE`. `prepare` stages the reviewed changes and `promote` moves the exact candidate files into the formal source using checked writes and recoverable receipts. After local delivery, the batch remains at the engineering completion boundary. The owner records their business decision separately.

See [verification](verification.md), [operator commands](cli-reference.md) and [recovery](recovery.md).
