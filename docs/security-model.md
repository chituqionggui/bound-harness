# Security model

## Trust assumptions

Use a trusted native Windows host under the operator’s control. Keep the controller checkout, native executables, formal project, approval, control records and full runtime directory protected by host access controls. Treat role prompts, agent output, candidate code and implementation claims as inputs that require verification. An attacker with write access to the entire control domain can replace both evidence and its local hashes. The hashes provide binding and drift detection within the trusted host.

Only the operator can authorize budgets, local commits and file promotion. The owner decides business acceptance. The [engineering policy](../POLICY.md) governs the controlled project and limits its delivery to local actions.

## Windows isolation

The controller writes and fingerprints one dedicated Codex profile per runtime. It keeps the candidate untrusted and disables sandbox command network access for both permission profiles. The implementation profile permits workspace writes with frozen assets read-only. The checker profile gives the workspace read access. The profiles grant read access to required tool directories and omit the control and formal project roots.

`check-isolation` probes real workspace read access, profile-dependent workspace writes, selected control and formal-source reads, and writes to the specification and configured acceptance assets. The probes exercise particular paths and operations. Validate the installed host and real child-role behavior before relying on these boundaries. Model service connectivity and account usage are separate from the sandbox command network setting.

## Scope and supervision

The controller compares file inventories before and after work, applies exact plan output scopes and a native planning file matrix, and checks immutable inputs again before promotion. Inventories reject unsupported file types and linked paths. These checks observe filesystem state at defined points. They supplement the platform sandbox.

Windows process supervision binds a PID to its creation time and records descendants, drain status and unresolved identities. The controller requires appropriate terminal records and checks run, session and artifact bindings before advancing. Missing or conflicting evidence can leave the batch blocked or in `UNKNOWN_ACTIVITY`.

Within the local Git checkpoint, the host verifies the pinned Git binary, standalone metadata, branch, remotes, hooks, index, HEAD and approved paths. Remote write and publication are outside controlled execution. Maintain BoundHarness itself under the separate maintainer authority described in the policy.

See [verification](verification.md), [limitations](limitations.md) and [private reporting instructions](../SECURITY.md).
