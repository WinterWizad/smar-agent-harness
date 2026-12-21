# SMAR Linux Engine — Design

Status: implementation blueprint (M0/M1). This document maps the verified
Power-side contracts to the Kotlin engine that will implement them. It does not
authorise shortcuts around the security boundary.

Related: `docs/adr/` (0001–0007), `docs/TERMINAL-PROTOCOL.md`, `docs/POWER-BUILD.md`.

## 1. Shape

```
SMAR Power  com.smar.harness        (own UID)
   AIDL client ── signature-protected Binder ──►  SMAR Linux Engine
                                                  com.smar.harness.linux (own UID)
                                                    ├─ ISmarEngine service
                                                    ├─ Supervisor actor
                                                    ├─ PRoot supervisor
                                                    ├─ smar-init (guest)
                                                    ├─ Storage/pack managers
                                                    └─ Audit log
```

- Both APKs are signed with the same release key.
- Power holds `com.smar.harness.permission.BIND_ENGINE`; the engine service is
  declared with that signature-level permission. No exported debug components.
- The engine requests only `INTERNET`, `POST_NOTIFICATIONS`,
  `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_DATA_SYNC`, `WAKE_LOCK`. It has **no**
  storage, camera, contacts, calendar or clipboard permission.
- Provider keys, MCP secrets and SMAR passwords never cross into the engine.

## 2. Executable contracts

The TypeScript modules are the executable specification. Kotlin mirrors them,
and the same smoke/check suites are the yardstick for parity.

| Contract module | Side | Kotlin counterpart | Role |
|---|---|---|---|
| `services/terminal/protocol.ts` | both | `protocol/Protocol.kt` | state machines, `ErrorCode` + retry classes, `LIMITS`, frame vocabulary, protocol version, ABI |
| `services/terminal/rpc.ts` | both | `ipc/Rpc.kt` | method catalog, request/response envelopes, event cursor, snapshot |
| `services/terminal/frames.ts` | engine | `guest/Frames.kt` | length-prefixed frame codec and caps |
| `services/terminal/guestMessages.ts` | engine | `guest/GuestMessages.kt` | typed spawn/input/resize/signal/close/output/exit/state/heartbeat/ack |
| `services/terminal/contract.ts` | Power | `ipc/ToolContract.kt` (shared shapes) | tool args/results, session facts, access rules |
| `services/terminal/sessionLog.ts` | engine | `session/SeqLog.kt` | append-only seq log, cursors, gaps, delivery window |
| `services/terminal/provisioningJournal.ts` | engine | `rootfs/ProvisioningJournal.kt` | persisted rootfs lifecycle and recovery |
| `services/terminal/storageLedger.ts` | engine | `storage/ReservationLedger.kt` | reservation ledger, budget and device reserve |
| `services/terminal/packs.ts` | engine | `packs/PackManager.kt` | pack manifests, dependency/conflict/removal/repair plans |
| `services/terminal/approvals.ts` | engine | `approvals/ApprovalBook.kt` | hash-bound, expiring, single-use approvals |
| `services/terminal/bridgeManifest.ts` | both | `bridge/BatchManifest.kt` | inbox/outbox manifest, sanitised names, caps |
| `lib/importLedger.ts` | Power | `bridge/ImportLedger.kt` (engine copy for acks) | applied-import ids, bounded |
| `services/terminal/importFlow.ts` | Power | `bridge/OutboxSender.kt` | per-file import state machine |
| `services/terminal/bridgeService.ts` | Power | `bridge/WorkspaceTarget.kt` | Workspace writes for imports |
| `services/terminal/loopback.ts` | Power | `testing/LoopbackParity.kt` | RPC parity harness |
| `services/terminal/provisioningJournal.ts` | engine | `rootfs/Recovery.kt` | startup GC and activation decisions |
| `services/terminal/engineSetup.ts` | Power | `ui/SetupState.kt` | setup states/actions (Power renders it) |
| `services/terminal/viewModel.ts` | Power | `ui/TerminalState.kt` | screen model (Power) |
| `services/terminal/renderer.ts` | Power | `ui/OutputModel.kt` | cursor-driven output model |
| `services/terminal/ansi.ts` | Power | `ui/Ansi.kt` | bounded ANSI preparation |
| `services/terminal/keys.ts` | Power | `ui/ExtraKeys.kt` | mobile key mapping |
| `services/browser/policy.ts` | Power | `ui/browser/Policy.kt` | navigation, refs, sensitive-action guard |
| `services/browser/snapshot.ts` | Power | `ui/browser/Snapshot.kt` | bounded page observation |
| `services/browser/controller.ts` | Power | `ui/browser/Controller.kt` | page lease, action queue, takeover, downloads |
| `services/browser/contract.ts` | Power | `ui/browser/Tools.kt` | browser tool args |
| `services/browser/client.ts` | Power | `ui/browser/WebViewClient.kt` | WebView runtime interface |
| `services/terminal/auditLog.ts` | both | `audit/AuditLog.kt` | rotated, redacted, bounded audit |
| `services/terminal/auditService.ts` | Power | `audit/AuditEvents.kt` | action names and summaries |
| `services/terminal/releaseManifest.ts` | Power | `update/ReleaseManifest.kt` | signed payload validation, replay floor, key rotation |

Rules:

- A behaviour change lands in the TS module, this document and the Kotlin
  mirror in one change.
- Kotlin must not invent states or error codes outside `protocol.ts`.
- Power-only modules (UI, browser runtime, Workspace target) have no engine
  counterpart.

## 3. AIDL surface

Package `com.smar.harness.linux.ipc`. All calls are async from Power's side:
Power gets an `operationId`, subscribes for events, and queries status after a
reconnect.

```aidl
interface ISmarEngine {
  HelloReply hello(in HelloRequest request);
  SnapshotReply snapshot();
  void ping();

  StartResult start(in StartRequest request);
  ReadPage read(in ReadRequest request);
  WaitResult waitFor(in WaitRequest request);
  InputResult input(in InputRequest request);
  SignalResult interrupt(in SessionRef request);
  SignalResult kill(in SessionRef request);
  SessionList listSessions();
  CloseResult close(in SessionRef request);
  SessionFacts sessionFacts(in SessionRef request);

  StageResult stageInbox(in StageRequest request, in ParcelFileDescriptor[] files);
  OutboxListing listOutbox();
  ParcelFileDescriptor fetchOutboxFile(in OutboxRef request);
  void ackOutbox(in AckRequest request);

  // Rootfs setup (JSON envelopes, same RPC contract as the other calls)
  String rootfsStatus();
  String provisionRootfs(in String argsJson);

  void subscribe(in IEngineEvents events);
  void unsubscribe(in IEngineEvents events);
}

oneway interface IEngineEvents {
  void onEvent(in EngineEvent event);   // (engineEpoch, seq, type, payload)
}
```

- Parcelables stay small (< 256 KiB): output text is paged; file bytes travel
  as `ParcelFileDescriptor`, never as strings through the JS bridge.
- `EngineEvent` payloads are the bounded JSON values from `rpc.ts`
  (`session`, `output`, `outbox`, `approval`, `notice`).
- Power validates the engine's signing certificate and the signature
  permission at bind time, and the protocol range in `hello`.
- A response echoes `operationId`; Power rejects a mismatch (see
  `validateRpcResponse`).

## 4. Threading model

```
Binder thread pool (incoming calls)
  └─ validate envelope -> enqueue command (never mutate state here)

SupervisorActor (single-threaded dispatcher)
  ├─ owns sessions, provisioning, packs, approvals, reservations
  ├─ sole writer of state files (atomic write-then-publish)
  └─ emits events -> event dispatcher -> subscribed clients (bounded queues)

Per-session PTY reader thread
  └─ master fd -> frames -> SeqLog append -> event dispatch + flow-control window

Guest-init socket thread
  └─ frames <-> smar-init (spawn/input/resize/signal/close/output/exit/state/heartbeat/ack)

PRoot supervisor
  └─ owns the rootfs mount view and the smar-init process group

Watchdog (scheduled executor)
  └─ RSS/process/FD sampling, action timeouts, lease expiry, thermal checks

IO executor (bounded)
  └─ archive verification/extraction, PFD transfers, hashing, storage scans
```

Rules:

- Binder threads never block on disk or on the guest.
- Every queue is bounded with a typed overflow (`BUSY`, `GAP`, `LIMIT_REACHED`).
- A slow consumer cannot slow PTY execution or another session
  (per-session windows, `DeliveryWindow`).
- The supervisor never trusts guest-reported status: process facts come from
  its own process table and the frames it validates.

## 5. On-disk state (engine private, no-backup)

```
state/engine.json          epoch, rootfs pointer, protocol, settings mirror
state/journal.json         ProvisioningJournal (active/previous/job)
state/sessions.json        session ownership, leases, tombstones
state/packs.json           installed pack registry + manifests
state/reservations.json    StorageLedger committed/reserved
state/approvals.json       ApprovalBook
state/batches.json         inbox/outbox batch records (batch journal)
state/outbox-acks.json     applied outbox import acks (acked copies may be deleted)
state/bridge-claims.json   claimed batches and the first expiry warning per batch
rootfs/                    active Debian rootfs (PRoot view)
rootfs.prev/               optional rollback tree during an update
downloads/                 verified archives and .part files
tmp/                       extraction/transfer staging (startup GC)
data/home/                 bind -> /home/smar
data/tools/                bind -> /opt/smar
data/inbox/                bind -> /home/smar/inbox
data/outbox/               bind -> /home/smar/outbox
run/smar.sock              guest-init control socket
logs/                      rotated engine + per-session logs
audit/                     audit.N.log rotated segments
```

- Every state file is versioned JSON written through
  `temp + fsync + rename`. Startup recovery resolves every non-terminal record.
- `epoch` changes on every engine process start; reservations and leases from
  an old epoch are dropped, committed usage and rootfs pointers are kept.
- Home, tools, inbox and outbox survive rootfs repair. A factory reset deletes
  the environment, never the SMAR Workspace.

## 6. Rootfs lifecycle

Mirrors `provisioningJournal.ts`:

1. `start` records the target and download path (`downloading`).
2. `markVerifying` after the signed manifest, version floor, SHA-256 and size
   checks.
3. `markExtracting` into a temp tree bounded by declared size and entry count;
   tar entries with absolute paths, `..`, devices or escaping symlinks are
   rejected.
4. `markActivating(runningSessions)` refuses while a session runs.
5. `finalize` performs the one atomic swap (active = target, previous = old,
   job cleared, state ready).
6. `recover()` at startup resumes a download, discards an extraction, finishes
   or blocks an activation, finishes a reset, or offers repair/retry.

Startup GC removes temp trees and stale downloads that the journal does not
reference.

`StartupRecovery` acts on the plan: it deletes only garbage paths inside the
engine's `data/` root (never the Workspace, the active/previous rootfs or a kept
download), then reconciles the storage ledger by releasing committed
allocations whose backing directory is gone and dropping stale reservations.

### Bundled setup (v1)

v1 has no release feed for the rootfs yet. Instead the engine APK bundles a
pinned Debian bookworm-slim arm64 gzip tar (`assets/rootfs/rootfs-1.0.tar.gz`)
and PRoot as native libraries (`jniLibs/arm64-v8a/libproot.so`, its loader,
`libtalloc.so`, `libandroid-shmem.so`). `engine/scripts/fetch-runtime.mjs`
fetches and verifies these inputs at build time; they are gitignored.

`RootfsWorker` runs the setup on a worker thread (never on the Binder thread):
copy the asset to `data/downloads/`, then `RootfsProvisioner.provision()` with
the pinned SHA-256. The journal records every step; `rootfs.status` reports
`{state, busy, activeVersion?, activeSchema?, error?, jobId?}` and
`rootfs.provision` starts the worker (`BUSY` when one is running or a rootfs is
already active). Power maps "no active rootfs" to the `not-provisioned` setup
card and polls until `ready` or `failed`.

PRoot executes from the APK native library directory, not `filesDir`: Android
blocks exec of app-private data files for `targetSdk >= 29`. The manifest sets
`extractNativeLibs="true"`, and `ProotConfig.extraEnv` passes `PROOT_LOADER`,
`PROOT_TMP_DIR` and `PROOT_L2S_DIR`. The Termux PRoot binary is patched so its
`RUNPATH` is `$ORIGIN` and its `NEEDED` entry is `libtalloc.so`.

## 7. Sessions

- One persistent PRoot guest init hosts all PTYs.
- Sessions are owned by `user` or an agent id; the supervisor enforces
  ownership for tool calls, while the UI may attach to anything.
- Command mode (`bash -lc`) reports a real exit code; interactive mode is
  heuristic and never used as a completion signal.
- Output is an append-only seq log with per-subscriber cursors. A reader behind
  retention gets `truncatedBefore` and a gap marker, never wrong bytes.
- Turn leases expire (heartbeat 15 s, expiry 45 s) and detach sessions instead
  of killing running jobs.
- Durable session records (`state/sessions.json`) survive a restart. Each
  record carries owner, mode, cwd, label, state, exit code, cursor, lease and,
  on recovery, why it was interrupted. `recover()` marks records that were live
  at the crash as `interrupted`, clears their leases and keeps them (and their
  logs) for the log retention window.
- Recovered sessions are real entries, not phantoms: `session.list` merges them
  with live sessions (newest first) and `session.facts` answers for them with
  `recovered: true`, the record's error and its last update. `session.read`
  serves their durable log read-only with the usual gap fields, and
  `session.wait` answers at once instead of blocking on a process that is gone.
- Control arbitration: `session.control` hands a session between the user and
  its owning agent. While the user controls it, agent mutations are refused
  (`USER_IN_CONTROL`) but reads stay allowed.
- `session.dismiss` removes a reviewed recovered record and its log. Live
  sessions must be closed first, and an agent may only dismiss its own; the
  action is written to the engine audit log.
- Caps: 4 sessions, 24 guest processes (tuned from M0).

### Runtime choice (v1)

v1 runs engine-owned PTYs over PRoot-per-session: the native PTY executes
`proot ... <session command>` on the active rootfs (`ProotPtySpawner`), so the
shell sees the Debian userland while the PTY stays in the engine.

The guest-init protocol (`frames`, `guestMessages`, `GuestControl`,
`GuestBootstrap`) is kept for the alternative single-guest-init design that M0
may choose. A `smar-init` guest binary is **not** shipped in v1: it would run
inside the Debian glibc userland while the NDK produces bionic binaries, and
there is no device here to validate that combination. Writing it without that
validation would be an unverified claim.

## 8. Storage and packs

- Every managed operation reserves bytes first (`reserve -> commit/release`),
  under the soft budget and the device free-space reserve. Committed
  allocations are id-keyed and released exactly once.
- Pack installs check transitive dependencies and path ownership; removals are
  refused while another pack depends on them and keep APT packages another
  pack still declares.
- Rootfs repair reinstalls recorded managed packs and warns that user-installed
  APT packages are lost.

## 9. Approvals and bridge

- Approval requests are hash-bound to the exact target, expire (default 5 min),
  default to deny, and are single-use.
- Inbox: Power stages files with a manifest; the engine verifies size/hash and
  atomically publishes the batch.
- Outbox: the engine lists immutable file records; Power copies, verifies,
  imports through the Workspace write path, then acknowledges; the engine
  deletes only acknowledged files.

## 10. Security invariants

1. The engine is a separate UID and holds no SMAR keys or phone permissions.
2. PRoot root is path translation, not a boundary; the guest shares the engine
   UID and can kill `smar-init` or edit its files. The engine treats guest data
   as untrusted and recovers (restart once, mark sessions interrupted).
3. Archives and packs are verified before activation; extraction is bounded.
4. Manifest replay is prevented by a monotonic version floor; key rotation
   requires a trusted current key.
5. Browser automation stays in Power: no native bridge for page content,
   http(s) only, sensitive actions handed to the user.
6. Audit entries are redacted best-effort and never stored in the app snapshot.

## 11. M0 device spike checklist (stop gates)

- [ ] PRoot executes a Debian ARM64 rootfs under the current target SDK on the Android 14 device. If not, stop: do not weaken security or ship a hack.
- [ ] `apt` installs, the Node pack runs, four PTYs work, signals and orphan reaping behave.
- [ ] Foreground service survives 15+ minutes with the screen locked and the app minimized; the wake lock is released when idle.
- [ ] Process limits, phantom-process-killer behaviour and OEM battery behaviour are measured and recorded.
- [ ] AIDL signature binding, async operation ids, event resync and PFD transfer of a 100 MB file work with bounded memory.
- [ ] Crash-point matrix: kill at each provisioning/import step and verify recovery without duplicates or data loss.
- [ ] WebView document-start injection, login takeover, download staging and screenshot capture work on real sites (or the browser automation scope is cut honestly).
- [ ] Storage, thermal, startup-time and RSS measurements replace the planning defaults in `LIMITS`.

## 12. Implementation order

1. Engine project skeleton, AIDL, handshake/snapshot, signature permission, loopback parity.
2. Rootfs provisioning with the journal and recovery.
3. PRoot + `smar-init` + PTY sessions + frames/guest messages.
4. Seq log, event delivery, Power terminal renderer.
5. Bridge inbox/outbox over PFD with the ledgers.
6. Packs and storage guards.
7. Browser automation runtime in Power (WebView) with the policy/controller.
8. Hardening, crash matrix, release manifest and signed GitHub release.

Each step ends with its gate from `docs/TERMINAL-PROTOCOL.md` and the smoke
suites; nothing proceeds on an unverified native claim.
