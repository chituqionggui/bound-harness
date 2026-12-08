# Verification and evidence

## Independent JSON cases

The operator reviews and freezes a case file outside the candidate. It contains an ordered, uniquely named list of JSON inputs and expected JSON values. Each invocation supplies one input via standard input. The program prints exactly one JSON value to standard output. Use a `.cjs` entry for `node-json` or a `.py` entry for `python-json`. The Python process uses `-I -B`, and the interpreter’s version output and executable fingerprint must agree with the approved batch.

For each case the controller starts a new supervised local process using the read-only MXC checker profile. It validates bounded execution, process and drain evidence, the exit result and output size. Then it parses the output and compares the value and structure in the control domain. A timeout, extra text, malformed JSON, missing terminal proof, wrong type or wrong value blocks the check. A clean mismatch may qualify for a bounded repair inside an approved execution run.

The receipts bind the candidate, configuration, case file, executable, profile, entry bytes, ordered case IDs, request, output and process evidence. `verify-contract` performs a standalone check on an idle approved batch. A successful standalone check does not advance model work, create implementation receipts or authorize promotion.

## GSD planning, review and closeout

BoundHarness checks native phase and plan structure, task-scoped evidence, role events and artifact fingerprints. Under the host Git checkpoint, the executor supplies a native summary and returns `READY_TO_COMMIT`. The host reruns frozen checks and commits the authorized file set. Fresh independent reviewer and verifier artifacts bind the committed wave outputs. The controller also checks the final GSD phase and all required external cases before acceptance.

Intermediate waves may declare an approved case subset and emit the plan’s `CHECKER-NOTES` and `VERIFIER-NOTES`. The final wave needs all approved cases and complete native plan, summary and verification evidence. Review roles are still part of the AI runtime. Their reports are supplemented by deterministic comparison and scope checks.

## Optional Node TAP gate

A configuration with `checkArgs` uses a fixed `--test` command followed by exact local JS test entries. Define `acceptance` schema 1, `dependencyMode: "explicit-reviewed"`, hashes for immutable test assets, an explicit per-test asset and implementation dependency inventory, and the required passing test names. Keep the approved test graph stable during changes. See [`runtime/acceptance.cjs`](../runtime/acceptance.cjs) for admissible inputs and TAP rules.

Raw inputs, expected values, case outputs and session logs may contain project data. Protect and retain them in the operator’s control and runtime domains. Share redacted, synthetic reproductions for public issue reports.
