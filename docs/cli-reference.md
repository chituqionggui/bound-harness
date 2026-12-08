# CLI reference

Invoke the controller from the repository root as `node ./workflow.cjs COMMAND BATCH [ARGUMENTS]`. Pass the initialization recipe to `init`. Other commands use the generated `batch.json`. Output on success is JSON. Failures use a nonzero exit code and explain the blocking condition.

| Command | Additional arguments | Purpose |
| --- | --- | --- |
| `init` | — | Take an initialization recipe and freeze a draft batch and external cases. |
| `workspace-open` | — | Copy the exact source manifest into a new candidate directory and record its identity. |
| `inspect` | — | Check configuration and bound inputs. Return the project, configuration hash and normalized limits. |
| `init-profile` | — | Write the dedicated Codex MXC profile once and verify its bytes. |
| `check-isolation` | — | Run the implementation and checker filesystem probes. |
| `preflight` | — | Validate installed Core, native GSD phase records and, for model execution, the scoped Git baseline. |
| `preflight-git` | — | Verify exact local Git settings, authority and approved output paths. |
| `approve` | — | Bind authority, configuration, candidate, policy and installed Core. Probe both schema 2 profiles and create the initial READY revision. |
| `verify-contract` | — | Run all of the frozen JSON cases on an idle approved schema 2 candidate. |
| `context` | — | Assemble the current schema 2 context from the requirements and ledger. |
| `run-one` | — | Run one eligible top-level attempt or continuation. Requires explicit model authority. |
| `run` | — | Advance eligible work serially until completion or a stopping condition. Requires explicit model authority. |
| `watch` | — | Add bounded retry for lock contention and run eligible work. Requires explicit model authority. |
| `status` | — | Read-only inspection of state, evidence and blockers. |
| `stop` | — | Set a STOP marker for the bound batch. |
| `reconcile` | — | Observe unsettled process, session and local side-effect evidence. Preserve uncertainty if proof is insufficient. |
| `resume` | `UNIT SESSION ANSWER_FILE` | Resume a waiting unit with its exact session ID and an answer file inside the control root. Requires explicit model authority. |
| `recover` | `HYPOTHESIS EVIDENCE_FILE` | Record a bounded recovery hypothesis backed by new evidence inside the control root. |
| `clear-stop` | — | Archive STOP after confirming that the batch is inactive and its state permits clearing. |
| `restore-projection` | — | Restore a known missing or stale ledger projection from authoritative SQLite. |
| `verify-recorded` | `RUN_ID` | Re-evaluate evidence for a recorded run and record a fresh verification. Inspect the result and retained artifacts before using it. |
| `adopt-runtime` | `AUTHORITY_FILE` | Advanced operator action that binds a replacement controller to one stopped candidate history and unchanged installation using explicit authority. |
| `prepare` | — | Stage the exact reviewed set of local output changes after engineering completion. |
| `promote` | — | Apply or continue the prepared local file transaction and return engineering and business status. |

`Install-Core.ps1` uses a separate interface. Provide `-Action Install`, `Verify` or `Rollback`, plus `-ProjectRoot`, `-ControlRoot`, `-NodePath` and `-NodeSha256`. An optional `-CoreProfile` takes `full` (default) or `core`. Verify and rollback use the existing installation ownership record. See [the getting started guide](getting-started.md).

Legacy schema 1 batches are limited to `inspect`, `status` and `stop` through the current CLI. Historical execution and evidence stay with their original controller. See [recovery](recovery.md).
