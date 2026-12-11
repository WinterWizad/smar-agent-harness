# MCP in SMAR — plan (single-purpose servers, Senku sets them up)

Status: implemented and verified live (2026-12-10) — see
`docs/MCP-LIVE-RESULTS.md` (headless, 3/3) and `docs/MCP-PHONE-RESULTS.md`
(on device, 3/3). Supersedes the MCP part of `docs/HARNESS-PARITY-PLAN.md`
Phase 2 timing: MCP was built before device APIs, deliberately.

## Problem

Every new capability used to mean "build it into the app and publish it."
SMAR is a general-purpose agent (no coding/building/design tasks), so
capability should arrive by **connecting a remote MCP server**, not by
rebuilding the app.

## Rule: one MCP server per job

No pile-ups. SMAR ships exactly **one preset per job**:

| Job | Preset server | URL | Auth |
|---|---|---|---|
| Web search + page fetch | **Exa** | `https://mcp.exa.ai/mcp` | `x-api-key` header if a key is set; keyless trial otherwise |
| Design files (Figma) | **Figma** | `https://mcp.figma.com/mcp` | OAuth sign-in only (Figma restricts this to approved clients — SMAR will report the blocker honestly, never fake it) |

Everything else (email, calendar, files, maps, home automation, a bridge to
the user's own PC) is added as a **custom URL** by Senku when the user asks —
one server per job, chosen by the user, never duplicated search servers.

Verified live 2026-12-10: Exa `initialize` returns a session id + SSE
framing; `tools/list` returns `web_search_exa` and `web_fetch_exa`, both
annotated `readOnlyHint: true`; `tools/call` returns real search text.

## Architecture

- `mobile/src/services/mcp.ts` — minimal Streamable HTTP client:
  `initialize` → `notifications/initialized` → `tools/list` → `tools/call`.
  Handles JSON and SSE-framed responses, `mcp-session-id` header, timeouts,
  pagination cursors, Bearer / `x-api-key` secrets.
- Server configs live in `AppState.mcpServers` (name, url, preset, auth type,
  enabled, which agents may use it, cached tool list + annotations).
  **Secrets never live in app state and never enter chat**: tokens are stored
  in SecureStore (`smar.mcpSecrets.v1`, keyed by server id) and entered only
  via Settings → Tool servers (secure field).
- Tool definitions are generated dynamically per agent:
  `mcp__<serverId>__<toolName>`, only for servers enabled **and** granted to
  that agent. Senku (builder) manages servers; ordinary agents only use tools
  granted to them.
- Safety: tools annotated `readOnlyHint: true` run freely. Everything else
  (writes, unknown annotations) is refused unless workspace writes are on
  **and** the "confirm before saving" setting is off — default-deny.
  Public-internet URLs only; private/LAN hosts blocked unless the user
  explicitly allows them per server (e.g. a home bridge). Results are
  clipped; image content blocks attach to the next model turn like
  `view_workspace_image`.

## Senku self-setup flow (the point of the exercise)

User says: *"Senku, set up web search for my agents."* Senku, by himself:

1. `add_mcp_server` with preset `exa` (or a custom URL the user gave).
2. The app connects, discovers tools, caches their schemas/annotations.
3. Senku grants the server to agents via `set_mcp_access` (e.g. builder +
   fashion) and runs `test_mcp_server` to re-verify.
4. Senku reports which tools exist and what he needed from the user
   (usually nothing for Exa; a Settings token/OAuth for gated servers).
5. `remove_mcp_server` deletes the config and its stored secret.

Senku never asks for a token in chat and never sees stored secrets.

## Build order

1. Types + seed + persistence + store (secrets map).
2. `mcp.ts` client + presets.
3. Runner wiring: Senku manage tools, dynamic definitions, gated calls.
4. Prompts (Senku setup instructions; per-agent MCP tool list).
5. Settings UI: list servers, secure token field, remove.
6. Headless smoke with a local fake MCP server (add → discover → call →
   write-gate → remove), then typecheck/smoke/compaction/export.
7. **Live proof** (`npm run live:mcp`): fresh state, Senku sets up Exa
   himself end-to-end, then Fashion answers a current-fact question using
   it; Senku also attempts Figma and must report the OAuth blocker
   honestly. Transcript in `docs/MCP-LIVE-RESULTS.md`.

## Honest limits

- Remote HTTP servers only. SMAR cannot download/run MCP server code on the
  phone (Expo Go has no processes; Play policy forbids it) — "install" means
  *connect, discover, enable*.
- Figma's remote MCP requires Figma-approved OAuth clients; until/unless
  SMAR is approved, Figma setup will connect config but fail auth, and
  Senku must say so.
- MCP OAuth browser flows are not implemented; API-key headers are
  (`Authorization: Bearer` / `x-api-key`). Servers needing interactive
  OAuth (Figma) will not connect yet and Senku must say so.
- This work is uncommitted locally (with the context/compaction, round-cap,
  narration/phantom-guard and reminder changes). Nothing here has been
  pushed; see `git status` before citing it as shipped.
- A server must be online and reachable (https, or user-approved LAN/VPN).
