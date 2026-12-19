# SMAR Terminal Protocol (v1 core)

Status: draft for M0 implementation. This document defines the shared vocabulary of
the terminal/browser feature: authority, version negotiation, resynchronisation, the
persisted state machines, the error taxonomy, and the limits every component uses.

The executable source of truth is `mobile/src/services/terminal/protocol.ts`. The
state-machine blocks below are generated from it and checked in CI by
`mobile/scripts/terminal-protocol-check.ts`; changing a transition means changing
both files in the same commit.

Related: `docs/adr/` (0001–0007).

## 1. Roles and authority

| Component | Owns | Never owns |
|---|---|---|
| SMAR Power (`com.smar.harness`) | Workspace, settings, agents, approvals decisions, browser profile, phone permissions, provider keys | PTY processes, engine state files, rootfs |
| SMAR Linux Engine (`com.smar.harness.linux`) | Rootfs, packs, PTY sessions, reservations, batches, pending approvals, engine audit log | Workspace content, keys, phone data, browser cookies |
| Guest (`smar-init` + shell) | Running processes | Any state claim trusted by the engine |

Rules:

- The engine supervisor is the **single writer** of engine state. Binder threads
  enqueue commands; they never mutate shared state directly.
- Power is the single writer of SMAR state. The engine never edits Workspace
  files; imports go through Power's write path.
- Guest-reported status is advisory. Session status, exit codes, and process
  facts come from the engine's own process table and guest-init protocol.
- Every persistent state file is written atomically (temporary file, fsync,
  rename). Startup recovery resolves or reports every non-terminal state.

## 2. Version negotiation

- `PROTOCOL_VERSION` is the current protocol minor version.
- Power accepts an engine with the **current** minor or the **previous** one
  (`isProtocolCompatible`). Newer is unknown; older is unsupported.
- The handshake returns Power version, engine version, protocol range, engine
  epoch, rootfs schema, and ABI (`arm64-v8a` only).
- A mismatch blocks terminal/browser engine features with `PROTOCOL_MISMATCH`;
  Workspace and chat remain usable.
- Additive fields/methods are allowed within a minor; breaking changes bump the
  major and require the engine update flow.

## 3. Epochs, sequences, and resynchronisation

- Every engine process start gets a random `engineEpoch`. Ids from another epoch
  are rejected with `ENGINE_EPOCH_CHANGED`.
- Every engine event carries `(engineEpoch, seq)` with strictly increasing `seq`.
- On bind/reconnect Power subscribes first, then calls `getSnapshot()`, which
  returns the epoch, the last `seq`, and the authoritative state. Power discards
  events at or below the snapshot `seq`; a sequence gap forces a new snapshot.
- Oneway callbacks are treated as lossy: correctness never depends on them.
- Long operations return an `operationId` whose state is queryable after a
  reconnect.

## 4. State machines

Conventions:

- Each machine has a start state and a transition table.
- A state with no outgoing transitions is terminal.
- Illegal transitions are rejected; they are never silently coerced.
- Recovery on startup must map every non-terminal state to a decision
  (resume, fail, or report), never leave a job "unknown".

### 4.1 Session

A shell or command session. `command` mode (`bash -lc ...`) reports a real exit
code; interactive shells are heuristic and must not be treated as completion
signals. `detached` means the owning turn lease expired or Power died while
processes keep running; a detached job can be reattached, watched, killed, or
closed, but is never silently killed by lease expiry.

<!-- machine:session -->
```text
starting -> running, failed, killed
running -> exited, killed, detached
exited -> closed
killed -> closed
failed -> closed
detached -> running, exited, killed, closed
closed ->
```
<!-- /machine:session -->

### 4.2 Turn lease

Issued per agent turn. Power renews before `turnLeaseHeartbeatMs`; the engine
expires the lease after `turnLeaseExpiryMs`. Expiry detaches sessions and drops
agent write permission; it never kills running processes. A closed or cancelled
turn marks the lease accordingly.

<!-- machine:turn_lease -->
```text
active -> completed, cancelled, expired
completed ->
cancelled ->
expired ->
```
<!-- /machine:turn_lease -->

### 4.3 Provisioning

Rootfs download, verification, extraction, and activation. Activation requires
zero running guest processes. A failure keeps the previous rootfs pointer.
`repairing` re-enters the download path; `resetting` is a factory reset of the
environment and ends at `idle` (it never deletes the SMAR Workspace).

<!-- machine:provisioning -->
```text
idle -> downloading, repairing, resetting
downloading -> verifying, failed, resetting
verifying -> extracting, failed, resetting
extracting -> activating, failed, resetting
activating -> ready, failed, resetting
ready -> downloading, repairing, resetting
failed -> downloading, repairing, resetting
repairing -> downloading, failed, resetting
resetting -> idle
```
<!-- /machine:provisioning -->

### 4.4 Pack install

A managed tool pack. Storage is reserved before download. Any failure before
`registering` rolls back the extracted files and releases the reservation. A
failure while registering leaves a `broken` pack that can only be re-registered
or removed. Removal deletes only manifest-recorded, unchanged files.

<!-- machine:pack_install -->
```text
planned -> reserved, failed
reserved -> downloading, failed
downloading -> verifying, failed
verifying -> extracting, failed
extracting -> registering, failed
registering -> installed, broken, failed
installed -> removing
broken -> registering, removing
removing -> removed, failed
removed ->
failed -> planned
```
<!-- /machine:pack_install -->

### 4.5 Import batch

Outbox files imported into the Workspace. Power commits first and acknowledges
with the same `importId`; the engine deletes the outbox copy only after that
acknowledgement. A retry of an already applied `importId` is a no-op. `failed`
keeps the outbox copy for a later retry.

<!-- machine:import_batch -->
```text
listed -> reserved, failed
reserved -> copying, failed
copying -> verified, failed
verified -> applied, failed
applied -> source_cleaned
source_cleaned ->
failed -> reserved
```
<!-- /machine:import_batch -->

### 4.6 Approval

A user decision request (import, overwrite, upload, private network, payment,
password entry, engine reset, pack removal). Bound to a request hash and a TTL
(default `approvalTtlMs`). Expiry, Power death, or engine restart makes the
request default-deny. Any change to the target invalidates it.

<!-- machine:approval -->
```text
pending -> approved, denied, expired, invalidated
approved -> expired, invalidated
denied ->
expired ->
invalidated ->
```
<!-- /machine:approval -->

### 4.7 Browser action

One serialized action against the single active WebView page. Element references
belong to a page generation; a navigation makes them `stale`. User input fences
out queued and in-flight actions (`user_taken_over`).

<!-- machine:browser_action -->
```text
queued -> executing, cancelled
executing -> done, timeout, cancelled, stale, user_taken_over
done ->
timeout ->
cancelled ->
stale ->
user_taken_over ->
```
<!-- /machine:browser_action -->

### 4.8 Session control and recovered sessions

- Control has two owners: the user (UI input) and the owning agent. User input
  takes control; `session.control` with `control: "agent"` hands it back.
  Agent mutations while the user controls are refused with `USER_IN_CONTROL`;
  reads remain allowed.
- A session record that outlives its process (engine restart) is surfaced as a
  recovered session: status `detached` unless it already ended (`exited` /
  `closed`), carrying `error`, `updatedAt` and `recovered: true`.
- `session.read` on a recovered session is read-only over the durable log and
  reports `truncatedBefore` / `dropped` exactly like a live log. `session.wait`
  returns immediately.
- `session.dismiss` removes a reviewed recovered record and its log. Live
  sessions must be closed first, an agent may only dismiss its own, and the
  action is audited.

## 5. Error taxonomy

Every user-visible failure maps to one `ErrorCode`. The full list and each code's
automatic retry class are in `ERROR_RETRY` in the protocol module.

Retry classes:

| Class | Meaning | Examples |
|---|---|---|
| `never` | Validation, permission, quota, or user-decision failure. Do not retry automatically. | `PERMISSION_DENIED`, `TAKEOVER_REQUIRED`, `QUOTA_EXCEEDED`, `STALE_REF` |
| `transient` | Safe to retry after reconnect/resync, even without an effect. | `BUSY`, `BINDER_DEAD`, `ENGINE_EPOCH_CHANGED` |
| `idempotent` | Retry only when the operation carries an idempotency key. | `TIMEOUT`, `IO_ERROR`, `INTERRUPTED` |

Rules:

- Non-idempotent effects are never retried automatically.
- A retried import, install, or provisioning job reuses its idempotency key.
- Unknown errors are logged with a correlation id and shown as `FAILED` with a
  diagnostics hint.
- `GAP` is not an error to retry: the reader must resynchronise from
  `truncatedBefore`.

Correlation ids carried across logs and diagnostics: `turnId`, `toolCallId`,
`sessionId`, `batchId`, `importId`, `operationId`, `approvalId`, `provisionJobId`.

## 6. Limits

`LIMITS` in the protocol module is the canonical numeric table: AIDL timeouts,
event queue caps, payload caps, terminal/browser wait caps, snapshot bounds,
download and pack timeouts, lease heartbeat/expiry, approval TTL, session and
process caps, bridge batch and retention caps, log sizes, storage budget, device
free-space reserve, and the engine RSS target.

Policy:

- Limits are planning defaults. M0 measurements may lower them; raising a cap
  requires a recorded decision because storage and memory are the constraint.
- Overflow is explicit: `BUSY`, `LIMIT_REACHED`, or a `GAP` marker. Silent
  truncation of state is never allowed.
- The storage budget and device reserve are checked at reservation time under
  the engine's reservation ledger, not by racing `df` calls.

## 7. Guest-init frames

The engine and `smar-init` speak length-prefixed binary frames over an
engine-private Unix socket, with a magic/version header and enforced frame and
payload caps:

`spawn`, `input`, `resize`, `signal`, `close`, `output`, `exit`, `state`,
`heartbeat`, `ack`

The frame types are the vocabulary (`GUEST_FRAME_TYPES`); the wire layout is
defined by the engine implementation and its contract tests. Malformed frames
close the connection. Guest output is untrusted: the engine bounds it, labels
it, and never interprets it as control state.

## 8. Change rules

- A protocol change updates the module, this document, and the check script's
  expectations in one commit.
- Transition tables must be reachable from their start state and free of
  self-transitions (the check script enforces both).
- Removing or renaming an error code requires the same N/N-1 compatibility care
  as any wire change.
