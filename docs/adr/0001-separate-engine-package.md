# ADR-0001: Run the Linux environment in a separate Android package

- Status: Accepted
- Date: 2026-12-17
- Related: ADR-0002, ADR-0004

## Context

SMAR now has an on-device terminal plan: a Linux userland that runs arbitrary
commands, installs packages on demand, and hosts multiple shell sessions while the
agent works in them. The environment is also the least trusted component in the app:
it executes downloaded code, untrusted packages, and scripts the model writes.

The app currently stores provider keys in SecureStore, the whole chat/Workspace
snapshot in AsyncStorage, and holds phone permissions (photos, calendar, clipboard,
notifications) in the React Native process. Whatever runs Linux commands must not be
able to read that data or use those permissions, because a compromised environment
would otherwise equal a compromised SMAR.

Two shapes were on the table:

- **A. Same process / same UID** as the Power UI app (simplest, fastest to build).
- **B. Separate Android package** with its own UID, bound over Binder.
- **C. No Linux at all**, extend the current workspace tools only.

## Decision

Build the environment into a separate Android application, **SMAR Linux Engine**
(`com.smar.harness.linux`), signed with the same release key as SMAR Power
(`com.smar.harness`). Power binds to an AIDL service protected by a
signature-level permission. The engine owns the rootfs, PTY sessions, tool packs,
and storage reservations. Power owns the UI, Workspace, agent loop, approvals,
browser, and phone data.

The engine is granted only internet, notifications, foreground-service, and
wake-lock permissions. It receives file bytes only through explicit, user-approved
transfers over the Binder boundary.

## Consequences

Positive:

- Android's UID sandbox, not PRoot, becomes the security boundary between agent
  code and SMAR's private data and phone permissions.
- Resetting or uninstalling the engine cannot destroy the SMAR Workspace, and a
  crash in the environment cannot take down the chat UI.
- The engine can be updated independently of the Power UI.

Negative / costs:

- Cross-process AIDL surface: async request ids, bounded queues, file-descriptor
  transfer, reconnect/resync, signature-permission checks, and version handshake
  must all be designed and tested.
- Two APKs to build, sign, install, and update; sideload friction is higher.
- Debugging spans two processes, so correlation ids and durable logs are mandatory.

Mitigations: single-writer supervisor in the engine, typed errors, a protocol
version handshake, and the crash-point test matrix in the plan (§14).

## Alternatives considered

- **A. Same UID/process:** rejected. It gives the environment direct access to
  keys, chat data, and phone permissions, and makes the security claim false.
- **C. No Linux:** rejected by the product decision that document/data work and
  authenticated browser tasks need arbitrary local tooling.
