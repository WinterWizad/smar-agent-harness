# ADR-0005: Per-subscriber cursors with snapshot/resync

- Status: Accepted
- Date: 2026-12-17
- Related: ADR-0001

## Context

A terminal session produces a continuous byte stream that is consumed by at least
two independent readers: the on-screen terminal UI and the agent's
`terminal_read` tool. Sessions also outlive individual consumers: the WebView
reloads, the agent turn ends, Power reconnects, the engine restarts.

A naive design has one consume pointer per session (whoever reads first steals the
bytes) or relies on Binder callbacks being delivered reliably and in order. Binder
`oneway` callbacks can be dropped or coalesced across reconnects, and a single
consumer pointer makes UI and agent reads corrupt each other.

## Decision

Keep an append-only, per-session sequence log `(seq, stream, bytes)` in the
engine. Every subscriber (UI renderer, each agent tool call) has its **own
cursor**; reading never consumes for anyone else. Reads return
`(chunks, nextSeq, truncatedBefore)`; if a cursor is older than retained data the
reader gets an explicit `GAP` marker and a head/tail excerpt, never silently wrong
bytes.

Engine events carry `(engineEpoch, seq)`. On reconnect, Power subscribes, calls
`getSnapshot()`, and discards events at or below the snapshot sequence; a gap
triggers a new snapshot. Flow control is per session with a bounded window, so a
slow WebView only slows its own session.

## Consequences

Positive:

- UI and agent reads are independent and race-free.
- Reconnect and WebView reload are well-defined: replay or gap, not corruption.
- Backpressure is explicit and bounded; one noisy session cannot starve others.

Negative / costs:

- More moving parts: sequence logs, per-subscriber cursors, retention/rotation
  metadata, snapshot generation, and gap accounting.
- Ring/log overflow is a real state that the UI and tools must display honestly.
- Extra protocol surface to test (ordering, epoch changes, malformed frames).

Mitigations: contract tests for fragmentation, oversized and malformed frames,
epoch changes, two-reader independence, and gap reporting (plan §14).

## Alternatives considered

- **Single consume pointer:** rejected; breaks the two-reader case.
- **Reliable ordered RPC streams:** not available over Binder callbacks; would
  require a custom socket protocol anyway.
- **No persistence, only live UI:** rejected; background jobs and agent reads
  need history after the UI is gone.
