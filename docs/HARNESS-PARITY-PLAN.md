# Closing the gap to OpenCode / Hermes-class harnesses — realistic plan

> **Status update (2026-12-10):** two pieces below are now built — the
> MCP client (done first, ahead of the dev build: `docs/MCP-PLAN.md`,
> verified live headless + on phone) and local reminders via
> `expo-notifications` (tools built; OS firing not yet verified on device,
> needs an EAS dev build). Everything else in this plan (dev build,
> calendar/photo-filing, mini-shell 2.0, modes/delegation, Track B) is
> still plan only. The text below is kept as the original plan.

Status: plan only, except as noted above. No other code in this document is implemented yet.
Grounded in current SMAR state (Expo SDK 58, CNG — no `android/`/`ios/` dirs, no
`eas.json`, Expo Go today) and in open-source Android harnesses checked
2026-12-10. Effort figures are order-of-magnitude for one developer.

## The one decision that shapes everything

There are two different products hiding in "close the gap":

- **Track A — ship-safe SMAR (Play-Store-compatible).** Stay on Expo, move from
  Expo Go to an **EAS development build** (our own native shell, any Expo
  library). Agents stay bounded; capability grows via OS APIs and remote
  services, never via on-device code execution.
- **Track B — power-user sideload (separate artifact).** A Termux/PRoot or
  Shizuku execution backend so agents can really run shell commands, Git, and
  tests on the phone. This cannot be the Play Store build (see constraints).

Recommendation: **do Track A fully, then optionally Track B as a sideloaded
companion/extreme mode.** Do not blur them into one build.

### Hard constraints (checked, not assumed)

1. **Play policy:** apps may not download executable code (dex/JAR/.so) outside
   Google Play; interpreter/VM exception exists, but native binaries fetched at
   runtime are the violation zone. (Google Play Developer Program Policy.)
2. **Android execution rule:** with `targetSdkVersion >= 29`, files in app-private
   data dirs are not executable (SELinux `app_data_file`). The Android-approved
   path is shipping executables inside the APK native-lib directory
   (`lib/<arch>/`, SELinux `apk_data_file`) — i.e. toolchains must be **bundled
   at build time**, not downloaded. Termux itself ships sideload/F-Droid only
   for this reason. (termux.dev, "Termux execution environment".)
3. **Expo Go:** no custom native code at all. A dev build removes this limit;
   nothing else about the JS agent logic needs to change.
4. **Background execution:** `expo-background-task` rides WorkManager/BGTask —
   deferred, battery/network-gated, minimum-interval based. It is not a daemon
   and cannot promise timely autonomous runs.
5. **Shizuku:** gives shell-user (uid 2000) APIs without root, but on
   non-rooted devices the Shizuku server must be restarted (wireless debugging
   on Android 11+, or ADB) after every boot. Power-user feature, by design.

## What the proven mobile harnesses actually do (inspiration, with sources)

| Project | Pattern worth stealing | Source |
|---|---|---|
| **AiCode** | PRoot+Alpine on-device; BUILD/PLAN/AUTO permission modes; checkpoints + rollback; subagents; MCP stdio+HTTP; Shizuku backend; optional remote SSH backend | https://github.com/jieapi/AiCode |
| **PhoneCode** | Bounded file/process tools + Git on-device; **explicit per-action approval**; keys in Android Keystore; durable todos | https://github.com/dttdrv/phonecode |
| **DroidAgent** | Native Kotlin, MIT; per-tool approval table (read free, write/shell/delete gated); background jobs list | https://github.com/muzhou07/DroidAgent |
| **TaiXu** | PRoot runtimes; file checkpoints + rewind; large tool output spilled to disk; multi-agent write-path leases; persistent goals/workflows | https://github.com/taixu-lab/taixu |
| **Khabeer** | Hermes workflows (memory, skills, delegation) mapped onto Termux, native Android shell | https://github.com/bakka22/khabeer |
| **Pipkin** | Pi harness running inside Termux on the phone — no PC/cloud in the loop | https://github.com/jeph/pipkin |
| **ClawMobile** | Progressive control: local tools first, then Termux:API/ADB/app-control only when user enables; runs become reusable skills | https://github.com/ClawMobile/ClawMobile |
| **AndroidMCP** | Phone as MCP server: **default-deny double gate + per-call approval + hashed bearer tokens**; sideloaded, explicitly not Play | https://github.com/SixOfFive/AndroidMCP |
| **mcp-droid / PocketMCP** | Phone capabilities (camera, clipboard, notifications, files) exposed as MCP over Streamable HTTP | https://github.com/AlessandroAnnini/mcp-droid , https://github.com/axonixtools/PocketMCP |
| **AndroidHarness** | Pluggable shell backends: Shizuku / wireless ADB / root / Termux / toybox fallback, behind one policy | https://github.com/Sanuu7/AndroidHarness |

Common pattern across all of them: **capability is tiered, every write/command
is approval-gated, checkpoints precede damage, and big outputs go to files —
not into context.** SMAR already has the approval-card skeleton; the plan
extends it rather than replacing it.

## Track A — ship-safe (the main plan)

### Phase 0 — Development build foundation (~1–2 weeks)

- Add `eas.json` (development/preview/production profiles), `expo-dev-client`,
  generate native projects via CNG; pin `package = com.smar.harness` (already set).
- Keep 100% of JS agent logic; add only config plugins we need now
  (`expo-notifications`, `expo-background-task` later in Phase 1).
- Gate: existing headless smoke + live-story harness must pass unchanged;
  then the same 30 stories run on a real phone via ADB automation from this PC
  (tap/type/screenshot/logcat — ADB as test remote control, never as an app tool).

### Phase 1 — Real device capabilities via OS APIs (~2–4 weeks)

These close the most embarrassing gaps (calendar, photo filing, reminders)
without any code execution:

- **File picked photos as bytes:** on pick/attach, copy the asset into the
  workspace documents dir and register a `WorkspaceFile` — fixes story 2
  ("save this dress photo") properly, on-device.
- **Calendar read (permission-gated):** `expo-calendar` — "what should I wear
  today" gains real plans/weather-context hooks; events stay read-only.
- **Reminders/notifications:** `expo-notifications` + stored schedules
  — **built** (`schedule_reminder`/`list_reminders`/`cancel_reminder`,
  persisted `ScheduledReminder`, honest failure recording). Still open:
  verifying real OS firing on a phone (needs the dev build) and
  fashion-style prep nudges from agent files.
- **Deferred background tasks:** `expo-background-task` for nightly memory
  consolidation *suggestions* — documented as best-effort (WorkManager may
  delay hours; battery/network conditions apply). No daemon promises.
- **Intents via `Linking`:** open URL/app/maps/dialer/share sheet — one narrow
  `open_external` tool, approval-gated, user-visible target first.
- **Clipboard read/write** behind permission + approval.

Gate: stories 2 and 4 re-scored on device; calendar permission revocation
tested (agent must degrade honestly, as S4 already does for missing context).

### Phase 2 — MCP client, remote only (~2–3 weeks) — DONE (built first, 2026-12-10)

Implemented ahead of Phase 0/1 by user decision; see `docs/MCP-PLAN.md`.
What shipped differs from the sketch below in one deliberate way: instead of
any server, exactly **one preset per job** (Exa search, Figma design) plus
custom URLs Senku adds on request — no search-server pile-ups.

- SMAR connects to **user-configured remote MCP servers over Streamable HTTP**
  (HTTPS; loopback/LAN allowed only with the same SSRF guard as `fetch_url`).
  No stdio/local processes — impossible by construction in Track A.
- Server tokens in SecureStore; per-server tool allowlist; every MCP write
  tool reuses the existing save/approval cards (AndroidMCP's double-gate idea,
  client-side).
- This is the extensibility answer: databases, home automation, search APIs,
  a self-hosted "code runner" MCP on the user's PC — all without shell on phone.

Gate: connect one real public/self-hosted MCP server; a write tool must show
the approval card and refuse when writes are off (same rules as `write_workspace_file`).

### Phase 3 — Mini-shell 2.0 in TypeScript (~2–3 weeks)

Upgrade PLAN.md Phase 4 instead of inventing a new one. Fixed grammar
(`ls cat grep head wc find mv cp rm mkdir`, `|` between those only) over the
workspace, plus:

- **Output-to-file:** results over ~4k chars spill to a workspace file; the
  tool returns path + head (TaiXu pattern) — protects the 7k-char prompt budget.
- **Checkpoint before mutation:** snapshot affected rows/notes; one-tap/manual
  `restore_checkpoint` (workspace-level analog of AiCode/TaiXu rewind).
- Still no processes, no network, no escaping the agent folder.

Gate: parser unit tests + smoke; shell grammar fuzz cases (quoting, pipes into
`rm`, absolute paths) must all refuse safely.

### Phase 4 — Modes, goals, delegation (~2–3 weeks)

Borrow AiCode's three modes as a per-agent setting, reusing existing gates:

- **PLAN mode:** read-only tools only (enforced in the runner, not the prompt).
- **BUILD mode (default):** today's behavior (ask/confirm rules apply).
- **AUTO mode:** only for tools/user-approved lists (per-agent allowlist) —
  never for delete or cross-folder anything.
- **Durable todos per agent** (`todos.md` rows via existing write tools +
  prompt convention) so multi-turn jobs survive compaction.
- **Delegation:** Senku hands a bounded subtask to a named agent (sequential,
  results returned as a card) — our honest version of subagents; no parallel
  writers, no shared-memory free-for-all.

Gate: PLAN mode attempted write must be refused by the runner in smoke tests;
AUTO mode still refuses delete + other-agent edits.

### Phase 5 — Verification loop, SMAR-style (~2 weeks)

OpenCode verifies by running tests; SMAR can't. Closest honest analogs:

- **Structured read-back:** after every write-like tool, the harness reports
  the resulting state (rows changed, checkpoint id) — already partly true;
  make it uniform.
- **Live-story regression suite on device** (Phase 0 gate) run per release.
- **Self-check tool:** agent can re-read its own files and diff against intent
  before claiming done (prompt rule + `search_workspace`).

## Track B — sideloaded power mode (optional, separate artifact, ~6–10+ weeks)

Only if Track A proves insufficient. Pick **one** backend; do not build all:

1. **Bundled PRoot + fixed Alpine toolchain (AiCode/PhoneCode pattern).**
   Ship `proot` binary + a pinned rootfs inside the APK lib/assets at build
   time (Play-safe packaging, but distribution is sideload/F-Droid anyway due
   to GPL notices and the no-download rule). arm64 only. `pkg`-style installs
   at runtime are the Play-policy risk — keep the toolchain fixed/bundled;
   user-imported rootfs = user's responsibility, sideload only.
2. **Shizuku backend (AndroidHarness pattern).** User installs Shizuku,
   enables wireless debugging; SMAR gets shell-uid execution behind per-call
   approval. Restart-after-boot friction is documented, not hidden.
3. **Remote execution backend (AiCode SSH pattern, cheapest).** Phone stays
   the UI; commands run on the user's own server/VPS over SSH/HTTPS job API.
   No on-device execution issues at all — but it's a remote machine, not the phone.

Track B gates (all mandatory): checkpoint/rewind before shell writes, PLAN
mode enforced below the model, per-command approval with the command shown,
output spilling rules from Phase 3, GPL/compliance notices for Termux/PRoot/
Alpine components, and a written statement that this build is not Play-safe.

## Explicit non-goals (all tracks)

Root; arbitrary shell in Expo Go; downloading native code at runtime in the
Play build; guaranteed background execution; iOS parity for Track B
(PRoot/Shizuku are Android-only); phone-to-phone agent swarms.

## Revision (2026-12-10): capability via remote MCP, not built-in tools

Requirement clarified: SMAR is a **general-purpose** agent; coding/building/
design tasks are explicitly out of scope. The problem to solve is that every
new ability currently means "build it into the app." The fix is to make SMAR
an **MCP client** (Streamable HTTP): capabilities live on remote servers the
user connects by URL, new features arrive by connecting a server — no app
rebuild, no Play-policy issues.

- **Built-in tools stay** for what must be private/offline: workspace files,
  memory/self-update, logs, folder rules.
- **MCP tools** (`mcp_<server>_<tool>`) cover everything else: web search,
  browser/fetch, email, calendar, documents, maps, home automation, user-PC
  bridges. Hosted, keyless-trial servers already exist (Exa
  `https://mcp.exa.ai/mcp`, Parallel `https://mcp.parallel.ai/mcp`, Tavily,
  Firecrawl) — ship them as one-tap presets; any Streamable HTTP server works.
- **Safety:** per-tool setting (auto / ask / never); MCP `readOnlyHint`
  annotations set the default; write/effect tools go through the existing
  approval cards; keys in SecureStore; private-network URLs blocked unless
  the user explicitly allows a LAN/Tailscale server.
- **Results:** text is clipped or spilled to a workspace file; image content
  blocks attach to the next model turn (same path as `view_workspace_image`).
- **Transport reality:** Streamable HTTP is plain fetch POST (JSON or
  SSE-framed responses) — this works without local processes, so the MCP
  client core does not depend on Track B at all.
- **New sequencing:** MCP client becomes Phase 1 (before device APIs);
  per-agent server selection follows Senku's update tools; OAuth support is
  a later phase (API-key headers first).

## Sequencing & decision points

1. Phase 0 → device gate. If dev-build migration hurts, stop and reassess.
2. Phase 1 → stories 2/4 re-score. This is the highest value/effort step.
3. Phase 2 → only if users actually need external tools; MCP is pull, not push.
4. Phase 3–5 → polish/autonomy within certified-safe bounds.
5. Track B → **decision gate after Phase 1**, with real usage data. Building
   PRoot first would be the classic mistake: maximum effort, minimum user value.

## What "as close as possible" honestly means at the end of Track A

SMAR would match OpenCode/Hermes on: modes, approvals, checkpoints, todos,
delegation (sequential), MCP extensibility, memory/skills-as-files, calendar/
device intents, and verified-on-device quality loops.
It would still not match on: arbitrary code execution, builds/tests, Git,
interactive browser automation, true background autonomy, subagent parallelism,
and local/on-device model execution. Those require Track B (with its legal/
distribution constraints) or a remote backend the user operates.
