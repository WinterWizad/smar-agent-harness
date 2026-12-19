# ADR-0002: Use a PRoot Debian userland instead of a VM

- Status: Accepted (M0 stop gate)
- Date: 2026-12-17
- Related: ADR-0001

## Context

The environment must feel like a laptop shell on the phone: run Linux binaries,
install tools at runtime, compile when asked, run scripts and servers, use Git.
The phone is a normal unmodified Android device; there is no root, ADB, or
Shizuku. The target is arm64 Android 10+, tested on Android 14.

Linux userland options without host privileges:

- **PRoot**: user-space `chroot`/`mount` emulation via `ptrace`; runs an existing
  ARM64 rootfs directly; no VM, no kernel image.
- **QEMU user-mode**: CPU emulation inside a PRoot-like setup; slower.
- **Full VM (QEMU system / AVF)**: needs a kernel, image, and often host support
  the app cannot assume; much larger and slower on constrained devices.
- **Termux-style approach**: Termux works with its own packaging and historically
  shipped an older target SDK; SMAR must follow current Play/GitHub build rules.

Storage is constrained (the plan budgets a 2 GB soft cap), so a multi-GB VM image
is not acceptable.

## Decision

Use a minimal Debian ARM64 rootfs executed under **PRoot** with fake root
(`-0`), inside the SMAR Linux Engine package (ADR-0001). The engine supervises
PRoot, runs one persistent guest init, and hosts PTY sessions. No VM, no QEMU
system emulation, no host root.

This decision is a stop gate: if PRoot cannot execute under the app's current
target SDK on the target device in the M0 spike (Android blocks exec of binaries
from app-private data for `targetSdk >= 29`), we do not weaken security or ship a
hack silently. M0 must either prove a compliant runtime or the feature stops and
the runtime choice is revisited in a new ADR.

## Consequences

Positive:

- Real ARM64 binaries run at native speed with a small base image.
- Packages, Git, Node, Python, and compilers can be installed on demand.
- The environment fits the storage budget.

Negative / risks:

- PRoot is path translation, not a kernel boundary. Every guest process runs as
  the engine UID and can read the engine's files, kill `smar-init`, or alter the
  control socket. Session ownership and pack hygiene are supervisor policy, not a
  sandbox. The UID boundary in ADR-0001 is what protects SMAR.
- `ptrace`-based execution is slower for syscall-heavy work (package managers,
  compilers) and can be fragile with some programs.
- Feasibility on modern target SDKs is not guaranteed and must be proven first.
- GPL obligations for PRoot must be shipped (source offer/notice).

Mitigations: M0 spike before UI work; process/session caps; honest docs about the
non-guarantees; a separate engine UID so a PRoot escape still cannot read SMAR's
private data.

## Alternatives considered

- **QEMU user-mode:** rejected as the default; slower and no security benefit
  over PRoot for this use case.
- **Full VM:** rejected. Too large for the storage budget and not reliably
  available on the target device without host support.
- **No Linux, extend workspace tools only:** rejected by the product decision in
  ADR-0007 context (document/data/browser work needs arbitrary tooling).
