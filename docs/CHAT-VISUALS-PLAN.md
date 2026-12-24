# Chat visuals - agent-generated UI in the chat page

Status: slices A/B/C implemented and hardened in code (2026-12-23); pre-output verification gates (`responseGates.ts`) and off-screen WebView visual probe (`HiddenVisualProbe.native.tsx`) added (2026-12-24, commit `3e8ee01` on `power-terminal-bridge`); off-device gates green (`tsc --noEmit`, `smoke.ts` including `VERIFICATION GATES OK`); full-doc normalization injects trusted CSP/runtime first; quota throws 'quota' and marks visual unavailable without failing the turn; device QA (real WebView adversarial suite, watchdog, mount gating, expand/reload, backup restore, verification gates) pending. Rev 2 (2026-12-19): rewritten after a backend and a principal-engineer review of Rev 1.

## Goal

Agents should be able to output more than text: charts, bars, body silhouettes,
diagrams - anything visual - and have it render inside the chat. No hardcoded
"chart tool": the agent sends a generic visual block and the app renders it.

## Decisions (already agreed)

| Question | Decision |
|---|---|
| Rendering approach | Agent writes HTML/CSS/SVG (+ optional inline JS); app renders it in an isolated WebView (native) / sandboxed iframe (web) |
| Interactivity | Interactive controls allowed, including agent-authored JS inside the sandbox |
| Control behavior | Tapping a control sends the follow-up immediately as a user message |
| Placement | Full-width card in the agent column, in message order between text segments |
| Output format | One fenced block: ```` ```smar-ui title="..." ```` |
| Security posture | CSP + navigation blocking + allowlisted message bridge; no external loads |

Key principle: visuals are not a mini web platform. No network, no assets, no
persistence, no API beyond `SMAR.send` / `SMAR.open`.

## Format contract

````
```smar-ui title="Spending by month"
<svg>...</svg>
<script>/* optional local interactivity */</script>
```
````

- HTML fragment + inline CSS, inline SVG, inline JS. No external URLs, fonts,
  images, scripts or libraries.
- Theme CSS variables injected by the app: `--bg`, `--surface`, `--text`,
  `--muted`, `--accent`, `--line`.
- Must still make sense from the surrounding text if JS or the visual fails.
- `title` feeds the card label, the expand modal and the replay placeholder.
- Prompt rules (`llm.ts`): format, theme vars, phone width 320-600px, compact
  size, one visual per reply by default, controls should be real
  `<button>` / `<select>` / `<input>`, interaction API below.

### Contract constants (single source of truth)

`mobile/src/visual/contract.ts` exports, and parser, runtime builder, host
validator, prompt builder and smoke tests all import:

```ts
FENCE_TAG = 'smar-ui'
CHANNEL = 'smar-visual-v1'
PROTOCOL_VERSION = 1
ACTIONS = ['send', 'open'] as const
MAX_VISUALS_PER_MESSAGE = 2
MAX_VISUAL_BYTES = 24 * 1024      // UTF-8 bytes, not JS string length
MAX_TITLE_CHARS = 120
MAX_SEND_CHARS = 2000
VISUAL_QUOTA_BYTES = 20 * 1024 * 1024
MAX_ACTIVE_WEBVIEWS = 3
HANDSHAKE_TIMEOUT_MS = 4000
```

A smoke test asserts the prompt text mentions `SMAR.send` / `SMAR.open` and the
`data-smar-*` attributes, so prompt and runtime cannot drift silently.

## Data model and storage

### Message parts (durable structure)

```ts
// types.ts
export type MessagePart =
  | { type: 'text'; text: string }
  | { type: 'visual'; visualId: string; title: string; height?: number;
      status: 'ready' | 'unavailable'; reason?: 'incomplete' | 'oversize' | 'quota' | 'expired' };
```

- `message.text` stays the cleaned prose (text parts joined) for backward
  compatibility: old builds and downgraded APKs still render the text.
- Old snapshots without `parts` keep working (additive field, no version bump
  needed; `normalize()` leaves unknown data alone).
- Only agent replies are parsed. User text containing a fence is never treated
  as a visual.

### Visual blobs, not state text

Raw HTML/JS must never live in `message.text` or the app snapshot: the store
re-saves the whole state to AsyncStorage on every change (~6 MB budget, see
`photoStore.ts`), backups export it, and streaming would serialize partial
markup on every delta.

`mobile/src/visual/visualStore.native.ts` / `.web.ts`:

- Native: files under `documentDirectory/chat-visuals/<id>.html` (mirrors
  `photoStore.ts`). Web: IndexedDB.
- API: `put(html) -> {id, bytes, sha256}`, `get(id)`, `delete(ids)`,
  `gc(referencedIds)`, `usage()`.
- Write blob atomically (temp file + move), then commit state referencing it.
  Orphan blobs are swept on boot; blobs are deleted on session delete, agent
  delete, clear demo data, reset, and when compaction/backup validation drops
  them.
- Quota: oldest blobs of deleted sessions are evicted first; when full, new
  visuals become `unavailable` placeholder cards instead of failing the turn.

### Backups

- Redacted export: visual parts become `[visual]`, titles redacted, source
  never included (extend `redactState` / `redactMessage` in `backup.ts`).
- Full export: metadata only (like local photos); on restore, visuals show
  `unavailable` with a note. Document that visuals do not travel across devices.

### Consumers that must switch to shared helpers

`mobile/src/visual/parts.ts` provides `messageHasContent`,
`messagePreview` (`Visual: <title>`), `projectForModel` (`[Visual shown:
<title>]`), `estimateMessageTokens`. These replace direct `message.text` reads
in:

- `AppStore.tsx` normalize (the empty-bubble cleanup must keep a message with
  visual parts - today it deletes text messages with no text/attachments).
- `lib/sessions.ts` `estimateTokens`, `transcriptForSummary`, `localSummary`,
  `isUsableAgentText`.
- `services/llm.ts` `historyToApi` (visual-only messages must not disappear; the
  HTML is never replayed, only the placeholder).
- `screens/ChatsScreen.tsx` last-message preview.
- `lib/backup.ts`.

## Streaming state machine

Explicit per-turn states: `text` -> `fence-open` -> `fence-closed`.

- While streaming, deltas stay in memory. When an opening `smar-ui` fence
  starts, stop appending source to the persisted message text and show a
  "Drawing visual..." skeleton; normal prose keeps streaming.
- On closing fence: parse, validate, cap -> `visualStore.put` -> patch the
  message with parts + cleaned text in ONE state update. No partial HTML is
  ever persisted.
- Turn ends truncated or stopped mid-fence: discard the buffer, delete any
  uncommitted blob, store at most an `unavailable` placeholder
  (`reason: 'incomplete'`). Never persist half a document.
- Retry/error: clear previous parts and blob ids before re-streaming; async
  blob writes carry the turn id so a slow write from an aborted attempt cannot
  land on a retry.
- Finalize runs on EVERY completion path (`finish(fallbackText)`, loop breaker,
  output-limit continuation, empty-reply synthesis). A visual-only reply counts
  as non-empty and must not be replaced by the fallback text.
- Restart mid-stream: boot cleanup keeps visual-only messages (see
  `AppStore.tsx` normalize).

## Renderer, sandbox and security

### Hosts

- `ChatVisual.native.tsx`: `react-native-webview` (incognito, no cache/DOM
  storage, file access off, navigation blocked, no multiple windows).
- `ChatVisual.web.tsx`: `<iframe sandbox="allow-scripts" srcDoc=...>`.
- `visualDocument.ts` wraps the agent fragment: `<head>` gets the CSP meta and
  the trusted runtime first, theme CSS variables, resize script. Full
  documents are normalized so the runtime is first, or the block falls back.

### CSP

```
default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:;
script-src 'unsafe-inline'; connect-src 'none'; frame-src 'none';
object-src 'none'; form-action 'none'; base-uri 'none'; worker-src 'none';
```

- Slice B (controls, no agent JS) uses `script-src 'nonce-<random>'` for the
  runtime only. Slice C switches to `'unsafe-inline'` (a nonce would disable
  inline agent scripts anyway). `eval` / `new Function` stay blocked by CSP.
- Sanitization strips `<iframe>`, `<object>`, `<embed>`, `<link>`, `<meta>`,
  `<base>` defensively; scripts, styles and forms stay (JS is allowed in C).

### Trust model (write this in the docs)

Model-generated executable UI is a new trust domain. It can look like system
UI and social-engineer taps even with a perfect CSP.

- Mitigations: permanent "Generated visual" chrome; microcopy "Controls send a
  message to the agent"; controls only produce a normal visible user bubble;
  a visual can never execute a tool, approve a card, or impersonate system
  chrome; every action goes through host validation.
- Stored source is personal data: excluded from diagnostics, logs and backups.
- Residual risks: a hostile visual can still try to trick the user with fake
  buttons; a script can freeze its own visual (recovered by the watchdog).

### Runtime bridge

Injected first; provides:

```js
window.SMAR.send(text)   // -> user message
window.SMAR.open(url)    // -> approval card, never opens directly
```

Declarative equivalents:

```html
<button data-smar-send="Make the bars green">Green</button>
<form data-smar-send="Show {{month}} in detail">
  <select name="month">...</select>
  <button type="submit">Inspect</button>
</form>
<button data-smar-open="https://example.com">Open</button>
```

- Envelope to host: `{ v: 1, visualId, action: 'send'|'open', requestId, text?, url? }`.
- Host binds `agentId` and `sessionId` from the mounted message; events for a
  non-active session are ignored. The payload never names the target.
- Host acks `{ type: 'ack', requestId, ok, reason? }`; the runtime disables the
  control until the ack and shows inline "Sending..." / "Wait for the current
  reply". The host pushes `busy: true/false` to mounted visuals.
- Synchronous in-flight guard (`sendingRef`) on top of the busy overlay (also in
  the expanded modal), per-visual throttle (~1/s) and requestId dedupe.
- `send`: trim, non-empty, <= `MAX_SEND_CHARS`, routed through the normal chat
  `send()` as a real user message.
- `open`: `http`/`https` only, one shared URL validator, existing approval
  card. Fix the known double-tap / premature-opened issues rather than
  inheriting them.
- Gesture gate: only accept send/open within a short window of an `isTrusted`
  pointer/key event, so scripts cannot auto-send on load or from timers.
  `alert` / `confirm` / `prompt` stubbed, `window.open` neutralized, anchor
  navigation prevented.
- Rejected envelopes are counted only - never log the payload.

### Watchdog and mount gating

- Runtime posts `ready` + content height; host expects a handshake within
  `HANDSHAKE_TIMEOUT_MS` and a periodic heartbeat. No handshake -> unmount the
  WebView (kills a runaway script), show fallback + "Reload visual".
- Height is clamped 120-600px and cached in the blob metadata, so offscreen
  placeholders reserve space without mounting.
- Only visuals near the viewport mount a live WebView, with a global
  `MAX_ACTIVE_WEBVIEWS` cap. The expanded modal gets its own instance that
  unmounts on close.

## Layout and card UX

- Full-width card in the agent column, ordered exactly with text segments.
- Header: "Generated visual" label + title, expand, reload, view source.
- Expand -> full-screen modal (state resets there; acceptable).
- Busy turn: pointer-blocking overlay and dimmed card.
- Fallback card for: oversize, malformed, incomplete, unavailable blob, watchdog
  timeout - always with the title and a short reason, never raw HTML dumped in
  the bubble.
- Caps: 2 visuals per message, 24 KB each; over-cap blocks become fallback cards.

## Model economics

- Prompt: static HTML/CSS/SVG first, JS only when it enables a real interaction,
  short scripts, no framework-like bloat, one visual per answer unless asked.
- Measure on the real models (MiniMax slow, Nemotron fast): median/p95 turn
  time, output tokens, truncation/fallback rate, before vs after.
- Exit gate: visual turns stay within an agreed budget (target: p95 no more
  than ~50% above a comparable text-only turn). If exceeded: lower caps or
  static-only default for that model.
- Settings kill switch "Visual replies": off -> visuals render as compact
  placeholders, blobs are kept, no data loss.

## Module boundary and files

New isolated module `mobile/src/visual/`:

- `contract.ts` - constants above.
- `uiBlocks.ts` - parser (`parseVisualSegments(text, {streaming})`), byte caps,
  fence grammar (line-start fences, closing fence with >= opening length,
  ignore later fences inside a completed block, title escaping).
- `parts.ts` - the shared helpers.
- `visualStore.native.ts` / `visualStore.web.ts`.
- `visualDocument.ts` - wrapper, CSP, theme vars, runtime + resize script.
- `validateAction.ts` - host-side envelope validation.

Components: `mobile/src/components/ChatVisual.native.tsx`,
`ChatVisual.web.tsx`.

Integration points (call only the public API):

- `mobile/src/types.ts` - `MessagePart`, `Message.parts`.
- `mobile/src/screens/ChatScreen.tsx` - segment rendering, busy overlay,
  expanded modal, fallback, wiring `send` / `open`, finalize hook.
- `mobile/src/services/llm.ts` - prompt section, history projection.
- `mobile/src/lib/sessions.ts` - compaction/token projection.
- `mobile/src/store/AppStore.tsx` - normalize keeps visual-only messages.
- `mobile/src/lib/backup.ts` - redaction/strip.
- `mobile/src/screens/ChatsScreen.tsx` - preview.
- `mobile/package.json` - `npx expo install react-native-webview` (APK rebuild;
  no other native dependency).
- Docs: contract reference; results recorded separately.

Merge care: `ChatScreen.tsx`, `llm.ts`, `sessions.ts`, `AppStore.tsx`,
`types.ts` are also touched by the concurrent browser-tools / TerminalView
work. Land the standalone `visual/` module first, integrate in small commits
after those files settle.

## Delivery slices (same final scope, gated)

1. **Slice A - static visuals.** Parser + helpers + visualStore + parts +
   renderer (native + web) + CSP sandbox + fallback + prompt fragment WITHOUT
   JS or controls.
   Gate: smoke tests, device QA, existing flows regression (stop, retry,
   compaction, sessions, delete, backup).
2. **Slice B - declarative controls.** Runtime, `data-smar-*`, bridge with acks,
   busy overlay, send/open wiring; CSP nonce-only (no agent JS).
   Gate: web + device interaction tests.
3. **Slice C - agent JS.** CSP `unsafe-inline`, `SMAR.send/open` from JS,
   gesture gate, watchdog, adversarial suite on the real Android WebView.
   Gate: security suite green, then default-on.

Each slice is shippable and rollbackable; stopping after B still gives visuals
with tappable controls and no agent JS.

## Tests and definition of done

Smoke / unit:
- Parser: complete, multiple, unclosed while streaming, malformed, nested
  backticks in JS, fences with indentation, oversize (UTF-8 bytes), title caps.
- Document builder: CSP present, runtime first, theme vars.
- Helpers: history/compaction projection, token estimates ignore source,
  preview, visual-only counts as non-empty.
- Host validator: bad channel/action/version/URL, over-length, unknown keys,
  rate limit, duplicate requestId.
- State: old snapshot loads; visual-only message survives normalize; backup
  redaction; GC on delete/compaction/reset/boot; quota eviction.
- Verification gates (`VERIFICATION GATES OK` in `smoke.ts`): smart trigger
  (`visual` / `complex` / `always` / `skip`), `normalizeVisualResponse`
  (converting `html`/`htm`/`svg` fences or bare HTML/SVG docs to `smar-ui`),
  `runDeterministicGates` (fence closure, tag balance, visual presence),
  criteria/evaluation JSON parsing, and repair prompt generation. On native,
  `HiddenVisualProbe.native.tsx` also checks rendered WebView JS errors,
  non-zero content height, and horizontal overflow before reveal.

Web (Playwright):
- Chart renders and auto-sizes; local JS tabs/toggle work.
- `fetch`, external img/script/font blocked; alert/window.open suppressed;
  anchor navigation blocked.
- `data-smar-send` click sends a user message; form `{{month}}` works;
  `SMAR.send` from a click works; auto-send on load ignored.
- Busy overlay + ack disable a second click; `data-smar-open` only produces the
  approval card; forged/wrong-session envelope dropped; malformed/oversize
  falls back.

Device (real Android WebView, after APK rebuild):
- Fashion SVG silhouette with a tappable suggestion; finance bar chart with a
  JS month tab and an "inspect March" send.
- Dark/light theme re-themes visuals.
- Malicious visual (`fetch`, `<img src=https>`, `<iframe>`, auto `onclick`
  send on load, `javascript:` link, postMessage storm) does nothing harmful.
- Infinite-loop script recovered by the watchdog; 20+ visual chat stays smooth
  (mount gating, cap verified); expand/reload resets state; old chats intact;
  restart mid-stream does not drop the turn; backup restore shows unavailable
  placeholders.

Definition of done:
- Snapshot growth per visual is metadata only (< ~2 KB); a 100-visual chat
  state stays bounded.
- Zero forbidden network/capability findings in the real-device adversarial
  suite.
- Watchdog fallback within ~4s for broken or looping visuals; offscreen
  WebViews unmounted; active cap verified.
- Existing critical flows unchanged: stop, retry, empty-reply fallback,
  compaction, session switch/delete, agent delete, clear demo data, backup
  export/redacted.
- Real-model latency/fallback within the agreed budget.
- Local diagnostics counters (rendered, fallback reasons, bytes, active
  WebViews, rejected envelopes, watchdog timeouts) available; no source or
  titles in logs.

## Later (explicitly out of scope now)

- Declarative JSON -> native primitives (A2UI-style) if visual token cost on
  slow models becomes a real problem.
- Persistent visual state across remounts, richer sandbox tiers, visual assets.
