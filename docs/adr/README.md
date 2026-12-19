# Architecture Decision Records

Short, immutable records of the decisions behind SMAR Terminal. Each ADR states the
context, the decision, and the consequences we accept. Once accepted, an ADR is not
edited; a later ADR supersedes it.

| ADR | Title | Status |
|---|---|---|
| [0001](0001-separate-engine-package.md) | Run the Linux environment in a separate Android package | Accepted |
| [0002](0002-proot-userland.md) | Use a PRoot Debian userland instead of a VM | Accepted (M0 stop gate) |
| [0003](0003-in-app-webview-browser.md) | In-app WebView browser instead of Playwright or Chrome control | Accepted |
| [0004](0004-explicit-inbox-outbox-bridge.md) | Explicit inbox/outbox bridge instead of a live Workspace mount | Accepted |
| [0005](0005-cursor-and-resync-protocol.md) | Per-subscriber cursors with snapshot/resync | Accepted |
| [0006](0006-curated-packs-pinned-snapshot.md) | Curated tool packs resolved against a pinned Debian snapshot | Accepted |
| [0007](0007-v1-scope-cuts.md) | No coding workstation, Playwright, GUI desktop, or daemons in v1 | Accepted |

Format: Status / Date / Context / Decision / Consequences / Alternatives.
"Accepted (M0 stop gate)" means the decision holds unless the M0 feasibility spike
proves the runtime cannot work on the target device.
