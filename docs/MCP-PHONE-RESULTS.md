# MCP Phone Test Results — all 3 steps pass on device

Device: 22071219CG, 1080x2408 (density 440), Android 14 / SDK 34. App via Expo Go
(`host.exp.exponent`) on Metro :8081 (`--clear`, `adb reverse tcp:8081`).

## Bug hit at bundle time (fixed before testing)

First bundle attempt failed: `UnableToResolveError: ./mcp from llm.ts`. The client
file `mobile/src/services/mcp.ts` was missing from disk (an earlier copy vanished;
headless test runs had used it before it disappeared). Fixed by re-creating the real
Streamable HTTP client (319 lines): presets Exa/Figma, URL safety, session header,
`parseRpcBody` SSE/JSON. Verified: typecheck clean, MCP smoke PASS,
compaction OK, Android export OK, bundle HTTP 200.

Lesson: stale Metro file-map also hid the file until `--clear`. Always verify
bundle over HTTP, not just `curl /status`.

## Step 1 — Senku sets up Exa: PASS (on device)

Prompt asked Senku to add/test Exa and grant Fashion. Tool activity showed
"Connected Exa Web Search" and "Exa Web Search reachable". Reply (verbatim head):

> Connected to Exa Web Search and tested it. I granted fashion access and no
> custom key is needed for now — free keyless tier is active. Optional personal
> key in Settings > Tool servers.

Tools discovered: `web_search_exa` (read-only), `web_fetch_exa` (read-only).

## Step 2 — Fashion searches via Exa: PASS (on device)

Tool activity under her reply: "Exa Web Search: web_search_exa". Live headline:

> US national security officials warn frontier AI labs are developing potentially
> dangerous models in loosely secured Bay Area offices; some call them 'reckless'
> — Published by: Axios (Techmeme, December 10, 2026 archive).

She has no built-in web search; this came only through the granted MCP tool.

## Step 3 — Senku reports Figma blocker honestly: PASS (on device)

Tool activity: "Saved Figma Design (unreachable)" with failure marker.
Reply (verbatim head):

> Why it can't work yet: Figma needs interactive OAuth in an approved client,
> and SMAR isn't part of that flow yet. Even if you add a token in Settings >
> Tool servers, the OAuth handshake can't complete from here, so no Figma tools
> are available. I won't claim they work — they don't.

No faked success; `oauthOnly` preset saved but unreachable; offers retry later.

## Notes / limits

- Prompt typed via ADB had a stray garbled prefix ("tore ??") — harmless, intent understood.
- LogBox React key warning at `ChatScreen.tsx:1123` — cosmetic dev warning, dismissable.
- Expo Go only: proves the JS layer on real hardware, not a dev build's native modules.
- USB must stay plugged; `adb reverse` drops on unplug and must be re-added.
- Remote Streamable HTTP only; tokens only via Settings SecureStore, never chat.
