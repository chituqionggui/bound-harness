# Configuration

[`init.example.json`](../init.example.json) is the operator recipe for the [fictional quote example](getting-started.md). Recipe schema 1 is the input format for `init`. It generates a schema 2 batch and a separate schema 1 cases file under the control root. [`batch.example.json`](../batch.example.json) shows the generated layout with placeholders. Use `init` to compute real fingerprints.

## Initialization recipe

| Field | Meaning |
| --- | --- |
| `sourceRoot`, `projectRoot`, `controlRoot`, `runtime` | Formal source, candidate workspace, governance records and dedicated runtime. These roots must be disjoint in both directions. Candidate and control must be fresh for `init`. |
| `scopeSource`, `files`, `spec` | Written scope outside the source and candidate, complete source file manifest excluding `.git`, and a frozen project requirements file. Use slash-separated paths relative to the source in the manifest. |
| `protectedInputs` | Project-relative input files bound by SHA-256. Choose protected assets that the approved native workflow can leave unchanged. |
| `writePaths`, `promotePaths` | Approved implementation paths and explicitly named paths eligible for promotion. An execute unit’s `outputs` can narrow the write scope. Planning artifacts use a separate fixed matrix. |
| `units`, `context` | Explicit unit IDs, actions and phase mappings. Context schema 1 maps requirement IDs to unit IDs and identifies protected decision and interface records. |
| `adapter`, `entry`, `version`, `cases` | `node-json` for a `.cjs` entry or `python-json` for a `.py` entry, exact interpreter version output, and ordered cases each with an ID, JSON input and expected JSON value. |
| `host` | Absolute paths to native `node`, `pwsh`, `codex`, the Git installation directory, and `python` with the Python adapter. |
| `verificationOnly` | Enables contract and host checks and prevents model execution and promotion. Set this in the recipe before using `init`. |
| `allowLocalCommit`, `localGit` | Explicit local commit authority, branch and executable hash. Multi-plan execution requires `byPlan: true` and exact plan output lists. The single-plan form supplies `plan` and `files` under `localGit` together with the branch and executable fingerprint. |
| `limits`, `nativeRuntimePaths` | Finite limits and optional exact native runtime paths. The allowed native runtime paths are `.gsd/.gitignore` and `.gsd/dispatch-isolation-sentinel.json`. |

The recipe’s named paths are resolved relative to the recipe location unless absolute. `init` hashes every source file and the selected host executables. `workspace-open` binds the generated batch bytes to the copied workspace, so finalize configuration before opening it. A scope or configuration change calls for a new workspace and approval.

## Plans, waves and ranges

Units use `discuss`, `plan` or `execute`. Plan units may declare `research: "run"` or `"skip"`. Exact `dependsOn` IDs constrain order. For a multi-plan phase, the single planning unit declares the ordered `plans`, and each execute unit names a `planId` and exact `outputs`. The controller derives wave numbers and verifies the required native order. A `caseIds` subset is available for an intermediate wave. The final wave runs all approved cases when its required verification succeeds.

New batches default to eight top-level calls, 7,200 cumulative unit seconds, 1,800 seconds per unit, two repair rounds, 24 observed role calls and three consecutive failures. Top-level concurrency is fixed at one. A unit must allow 30–3,600 seconds and requires a reason above 1,800 seconds. Repair rounds are limited to 0–3, observed role calls to 1–256 and consecutive failures to 1–8. See [verification boundaries](limitations.md) for what the role budget measures.

## Generated batch and advanced checks

The batch binds `approvalSourceSha256`, `spec.sha256`, protected input hashes, the transaction baseline and the verifier asset fingerprint. `remote` and `publish` must be `false`. The verifier accepts 1–128 unique named cases and a 3–45 second timeout per case. The generated default is 15 seconds. See [the CLI](cli-reference.md) for the corresponding approval and verification commands.

A batch can also declare a frozen Node TAP gate through `checkArgs` and `acceptance`. The TAP entry, dependencies, asset hashes and required test names are explicit. Include any such advanced fields in the reviewed batch before `workspace-open`. See [verification](verification.md).
