# Security policy

BoundHarness is a Windows release candidate. The current reporting target is the latest published release candidate. Include the exact BoundHarness revision, GSD Core version, Windows build, Codex CLI version and PowerShell version when possible.

Report security issues through the repository’s [private vulnerability reporting form](https://github.com/chituqionggui/bound-harness/security/advisories/new). Describe the affected boundary, prerequisites, impact and the smallest safe reproduction. Use synthetic files and redact credentials, session logs and approval material before sharing evidence.

Relevant boundaries include MXC workspace access, approval and evidence binding, process ownership, local Git scope, SQLite state and recovery, and checked file promotion. BoundHarness trusts the Windows host and the operator’s control and runtime roots. It relies on the installed Codex CLI and Windows for isolation, and on the completeness and correctness of the operator’s approved test cases. See the [security model](docs/security-model.md) and [limitations](docs/limitations.md).

Use [Issues](https://github.com/chituqionggui/bound-harness/issues) for routine bugs and usage questions. Use the affected upstream project’s reporting channel for issues isolated to its own product.
