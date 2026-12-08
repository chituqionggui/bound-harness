# Recovery

Check `status` first. Preserve SQLite, the ledger projection, approval, STOP, runtime sessions, lock records, run evidence, Git state and transaction files before any recovery. Quiesce the related project before investigating file effects.

| State or condition | Operator action |
| --- | --- |
| `WAITING_HUMAN` | Review the recorded unit and exact session. Put the approved answer in a file inside the control directory. Invoke `resume BATCH UNIT SESSION ANSWER_FILE` under the existing authority. |
| `UNKNOWN_ACTIVITY` or a stale active lock | Run `reconcile BATCH`. The controller needs evidence about process identity and termination, session outcomes and any local effects. Keep the batch stopped when activity cannot be proved. |
| `BLOCKED` with verified cessation | Use `recover BATCH HYPOTHESIS EVIDENCE_FILE` only with a new evidence file inside the control directory. Recovery is limited by the approved batch and the number of prior hypotheses. |
| STOP marker | Use `stop BATCH` to request a halt. After verifying inactivity and the permitted state, use `clear-stop BATCH` to archive the marker when resumption is authorized. |
| Missing or stale ledger projection | Use `restore-projection BATCH` with the original approval, candidate and installation. The command accepts a missing projection or the known preceding revision. Unknown content remains a blocking condition. |
| Candidate or approval drift | Preserve the original. A fresh batch and approval are the normal path. `adopt-runtime` is a separate, tightly scoped operation for a stopped history and requires bound external authority. |

## Interrupted local file promotion

`prepare` records the exact paths and old and new SHA-256 values, and stages candidate bytes. `promote` records an intent before each file operation and checks actual results before storing a receipt. Existing files move to external `old-*` backups using a checked Windows handle. Staged `new-*` bytes move to empty target paths. The source and control storage need to support same-volume moves.

If promotion is interrupted, keep the project idle and preserve `transaction/prepare.json`, `promotion.sqlite`, staged files and backups. With the original authority, repeat `promote` to reconcile known live, staging and backup bytes and continue. Unknown content or manual changes require operator inspection. The controller does not provide an automatic batch-file rollback command. If the owner restores files manually, compare both the known backup hash and the current target hash first and preserve edited files.

## Compatibility and Core installation

Current public execution uses schema 2. Preserve schema 1 records and their original controller for historical evidence. Move future work to a new schema 2 batch with its own workspace, manifests and approval. `Install-Core.ps1 -Action Rollback` is a separate installation operation limited to verified owned GSD assets. It is not a rollback of project file promotion.
