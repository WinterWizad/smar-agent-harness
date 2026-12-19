# Chat visuals - agent-generated UI in the chat page

Status: planned, NOT implemented. Written 2026-12-19 from a design discussion.
Pick this up in the next development iteration.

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
- Prompt section to add in `llm.ts`: format, theme vars, phone width 320-600px,
  compact size, one visual per reply by default, controls should be real
  `<button>` / `<select>` / `<input>`, interaction API below. The app knows only
  the fence and the sandbox - never a component vocabulary.

## Interaction API

Trusted runtime injected by the app (first in the document) provides:

```js
window.SMAR.send(text)   // sends text as the user's next chat message
window.SMAR.open(url)    // asks the app to open a link via the approval card
```

Declarative equivalents for no-JS / LLM-friendly controls:

```html
<button type="button" data-smar-send="Make the bars green">Green</button>
<form data-smar-send="Show {{month}} in detail">
  <select name="month">...</select>
  <button type="submit">Inspect</button>
</form>
<button type="button" data-smar-open="https://example.com">Open</button>
```

Runtime: collects `data-smar-send` clicks, form submits (with `{{name}}`
interpolation), and `SMAR.send/open` calls; posts one versioned envelope
`{channel:'smar-visual-v1', action:'send'|'open', text|url}` to the host.
Gesture gate: only accept send/open within a short window of a real user gesture
(`isTrusted` pointer/key event) so scripts cannot auto-send on load or timers.
`alert` / `confirm` / `prompt` stubbed, `window.open` neutralized, anchor
navigation prevented.

Host validation (authoritative):
- Accept only `smar-visual-v1` from that visual's own WebView/iframe.
- `send`: trim, non-empty, ~2000 char cap, ~1/sec throttle, ignored while a turn
  is streaming; routed through the normal chat `send()` as a real user message.
- `open`: `http`/`https` only; reuse the existing open-link approval card; never
  opens directly.
- Unknown actions / channels / malformed JSON are dropped silently.

## Sandbox and security

Per-visual isolated document: native `react-native-webview`, web
`<iframe sandbox="allow-scripts">` (no same-origin, forms, popups or top
navigation). No bridge to app internals, files, keys or tools.

CSP on every visual:

```
default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:;
script-src 'unsafe-inline'; connect-src 'none'; frame-src 'none';
object-src 'none'; form-action 'none'; base-uri 'none'; worker-src 'none';
```

- Nothing external loads or sends. No `eval` / `new Function`, no iframes,
  objects or workers.
- Native WebView: JS on, navigation blocked, file access off, incognito / no
  cache / no DOM storage, no multiple windows, no mixed content.
- Sanitization strips `<iframe>`, `<object>`, `<embed>`, `<link>`, `<meta>`,
  `<base>` defensively; `<script>`, styles, forms and inline handlers stay (JS
  is allowed now).
- Busy turn: visual card gets a pointer-blocking overlay so taps cannot queue
  accidental sends.
- Residual risk (accepted): an agent script can freeze its own visual (infinite
  loop). Host offers reload/collapse; no hard JS timeout in v1.

## Renderer and chat layout

- New `ChatVisual.native.tsx` (`react-native-webview`) and
  `ChatVisual.web.tsx` (sandboxed `srcDoc` iframe), sharing
  `visualDocument.ts` (theme vars, runtime script, CSP, resize script).
- Auto-height: runtime posts content height; host clamps (e.g. 120-600px) and
  scrolls inside if taller; fixed fallback height if no height arrives.
- Full-width card in the agent column, ordered exactly with text segments.
  Small "Generated visual" label, expand button -> full-screen modal (state
  resets there; acceptable), reload and view-source actions.
- Caps: max 2 visuals per message, ~32 KB per block (larger -> fallback card,
  no WebView), one WebView per block.

## Streaming, storage, context

- Pure module `mobile/src/lib/uiBlocks.ts`:
  `parseVisualSegments(text, {streaming})` -> ordered text/visual segments.
  Handles multiple blocks, nested backticks, unclosed fences while streaming and
  at turn end.
- While a fence is open during generation: hide raw HTML, show a "Drawing
  visual..." skeleton, keep streaming normal text. Render when the fence closes.
  Incomplete at turn end -> fallback card, never raw HTML in the bubble.
- Keep the fenced source in `message.text` (snapshots, reload); parse on render,
  memoized.
- History / compaction / token estimates replace each visual with
  `[Visual shown: <title>]` so HTML/JS is never replayed to the model and never
  bloats context (`llm.ts` history projection, `lib/sessions.ts` compaction and
  counting).
- A visual-only message counts as non-empty: the empty-reply fallback must not
  replace it.
- Old messages are untouched; the feature is additive and backward compatible.

## Files expected to change

- `mobile/src/lib/uiBlocks.ts` - parse, caps, projection helpers.
- `mobile/src/components/visual/visualDocument.ts` - wrapper, theme vars, CSP,
  runtime script, resize + gesture code.
- `mobile/src/components/ChatVisual.native.tsx` / `ChatVisual.web.tsx` - host
  and message bridge.
- `mobile/src/screens/ChatScreen.tsx` - segment rendering, busy overlay, expand
  modal, fallback card, empty-reply logic, wiring `send` / `open`.
- `mobile/src/services/llm.ts` - prompt visual section, history projection,
  fallback/token handling.
- `mobile/src/lib/sessions.ts` - compaction/count projection.
- `mobile/package.json` - `npx expo install react-native-webview` (needs a new
  APK build; no other native dependency).
- Docs: format + bridge reference; device results recorded separately.

Merge care: `ChatScreen.tsx`, `llm.ts` and `sessions.ts` are also touched by the
concurrent browser-tools / TerminalView work - rebase before implementing.

## Tests and rollout

Smoke:
- Parser: complete, multiple, unclosed during streaming, malformed fence,
  nested backticks, caps.
- Document builder includes CSP, theme vars and the runtime.
- History/compaction projection, token estimates ignore source.
- Visual-only message counts as non-empty.
- Host validator: bad channel/action/URL, over-length, rate limit.
- Runtime template interpolation (extract a pure helper so node can test it).

Web (Playwright):
- Bar chart renders and auto-sizes.
- Inline JS tabs/toggle work locally.
- `fetch`, external img/script blocked; alert/window.open suppressed; anchor
  navigation blocked.
- `data-smar-send` click sends a user message; form `{{month}}` works;
  `SMAR.send` from JS click works; auto-send on load ignored.
- Busy overlay blocks a second click; `data-smar-open` only produces the
  approval card; malformed/oversize falls back cleanly.

Device (after APK rebuild):
- Fashion: SVG silhouette with a tappable suggestion.
- Finance: bar chart with a JS month tab and "inspect March" send.
- Dark/light theme switch re-themes visuals.
- Malicious visual (`fetch`, `<img src=https>`, `<iframe>`, auto `onclick`
  send on load, `javascript:` link) does nothing harmful.
- Tap during a streaming turn is ignored; expand/reload resets state; old chats
  render unchanged.

## Sequencing

1. Parser + projection + smoke tests (no UI dependency).
2. `visualDocument` wrapper + CSP + runtime; web iframe renderer; Playwright
   harness.
3. Native WebView renderer + `expo install react-native-webview` + APK rebuild.
4. ChatScreen integration (segments, overlay, modal, fallback).
5. Prompt contract + interactive controls + full test pass.
6. Docs + device verdicts.

## Later (explicitly out of scope now)

- Declarative JSON -> native primitives (A2UI-style) if visual token cost on slow
  models becomes a real problem.
- Richer sandbox tiers for agent JS (e.g. persistent state across remounts).
