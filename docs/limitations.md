# Current limitations

## Supported scope

BoundHarness 1.0.0-rc.2 targets native Windows, Node.js 24, PowerShell 7.5 or newer, Git for Windows, GSD Core 1.20.1 and the native Codex CLI with MXC permission profiles. The execution architecture is currently tied to those integrations. Linux, macOS, WSL, alternate model CLIs and alternative sandbox backends are outside the supported scope.

The controller governs local delivery. The transaction accepts a reviewed regular-file manifest and exact promotion paths. Promotion is atomic at individual checked moves and resumable as a sequence. Other programs can observe intermediate state, so keep the formal project idle while promoting. Power-loss durability across every platform or filesystem scenario has not been established.

## What the evidence covers

- SHA-256 binds local records to reviewed bytes. The controller assumes an uncompromised operator domain and a trusted host.
- Process ownership depends on observed Windows state, creation identities and the retained session and supervision evidence. An unknown process or missing parent receipt does not authorize progress.
- Sub-role counts come from observed session events. Sampling can lag, and hidden interactions, service-side token usage and costs can remain unknown. Strict preauthorization of each child request needs a host that can enforce that policy before invocation.
- File scope checks compare inventories and support the configured sandbox rules. They do not cover every reparse-point case, kernel-level adversary or action between snapshots.
- External verification measures the cases chosen by the operator. Model-independent comparison does not establish correctness for untested behavior.
- A local `AWAITING_ACCEPTANCE` result leaves final business acceptance with the owner.

## Release verification

Local Windows checks exercised the fixed Core installer and verification, both live MXC filesystem profiles and both frozen cases of the bundled verification-only example. These checks used Node.js 24, PowerShell 7 and Codex CLI 0.167.2. The Windows regression suite covers real local process supervision and checked file movement, along with synthetic model sessions, controller state and gated recovery.

GitHub-hosted CI runs the offline regression suite and dependency checks without an authorized model identity. Real model execution, live native child-role permissions in a model session, production promotion, sudden power loss and full reboot recovery require separate validation.
