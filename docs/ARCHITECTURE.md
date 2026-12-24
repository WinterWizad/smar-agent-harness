# SMAR — Architecture

## 1. Layers

```
mobile/
├─ App.tsx                    providers, navigation theme, toast, boot gate
├─ index.ts                   Expo entry
└─ src/
   ├─ navigation.tsx          root stack + bottom tabs, route types
   ├─ types.ts                Agent, WorkspaceFile, Message, Card, Draft, Session, Settings
   ├─ theme.tsx               light/dark palettes, typography, radii, ThemeProvider
   ├─ store/AppStore.tsx      single source of truth, actions, persistence, toast
   ├─ data/seed.ts            demo agents, files, sessions, messages, templates
   ├─ lib/
   │  ├─ actions.ts           selectors + pure state mutations (create agent, memory, delete)
   │  ├─ sessions.ts          session lookup, token estimate, compaction
   │  ├─ persistence.ts       AsyncStorage snapshot + SecureStore key vault
   │  ├─ providers.ts         provider registry (NVIDIA first) and defaults
   │  └─ id.ts                id/slug/deterministic pick helpers
   ├─ services/
   │  ├─ llm.ts               prompt build, SSE streaming, tool loop, spec, memory extract
   │  ├─ tools.ts             tool definitions, execution, SSRF guard, HTML→text
   │  ├─ builder.ts           heuristic spec drafts (offline/fallback)
   │  └─ demo.ts              scripted replies for demo mode
   ├─ components/             Avatar, FileCover, UI kit (Button, Sheet, Switch, …)
   └─ screens/                Chats, Chat, Build, Workspace, File, Settings
```

Data flows one way: a screen calls a store action, the store replaces its snapshot
immutably, a debounced effect writes it to AsyncStorage, and React re-renders.

## 2. State

`AppState` (version `2`):

- `agents[]` — id, name, role, art, optional portrait, theme, unread, type
  (`system` = Builder, `agent`), `memory` count, `memoryMode`, optional `tone`, optional
  per-agent `model`, `terminalAccess` (shell access; Senku defaults on, others off).
- `files[]` — workspace memory: id, name, owner, owning agent (or `null` = shared), cover,
  `rows: [key, value][]`, notes, `updatedAt`. Binary entries add `mime`, `uri`, `size`
  and `binary`; `textOnDisk` marks text kept in a file instead of the snapshot, read
  only through bounded `read_workspace_file` pages (see `lib/textWindow.ts`).
- `messages{agentId: Message[]}` — text or card messages, each tagged with `sessionId`.
- `sessions{agentId: Session[]}`, `activeSessions{agentId: sessionId}`.
- `settings` — theme, response length, default agent, provider, model, baseUrl, sampling
  params, write/confirm switches, per-agent model overrides, custom model ids, and the
  terminal switches (enabled, browser automation/profile, session cap, storage budget,
  update prompts; normalised and clamped by `lib/terminalState.ts`).
- `dismissedCards[]` — reserved for card dismissal.

Cards are discriminated unions: `draft`, `memory`, `summary`, `info`, `file`, `delete`.
They are persisted so an approval card still works after a reload. The `delete` card gates
every agent-initiated delete: the tool only suggests it, and the entry is removed only when
the user taps Delete (see the tool table).

### Persistence

- Whole snapshot → AsyncStorage key `smar.state.v2`, debounced 350 ms, flushed when the app
  leaves the foreground. Unknown versions fall back to the seed instead of half-migrating;
  missing fields are normalised.
- API keys → SecureStore (`smar.apiKeys.v1`), never inside the snapshot. Keys are held in
  memory after boot for request headers.
- Image attachments are resized/compressed by ImagePicker (`quality 0.45`) and stored as
  data URIs so they survive reloads. Snapshot writes that exceed storage quota are skipped
  without crashing the session.

## 3. Model layer

Every provider is treated as OpenAI-compatible:

```
POST {baseUrl}/chat/completions
Authorization: Bearer <key>        (omitted for keyless endpoints)
{ model, messages, temperature, top_p, max_tokens, stream, tools?, tool_choice? }
```

`baseUrl` defaults to the provider preset and is user-editable (Settings → Endpoint). A
custom model id can be added at runtime, which is how future NVIDIA models are supported
without shipping an update.

Streaming uses `expo/fetch` and a hand-written SSE parser (`data:` events, `[DONE]`,
delta text, delta tool calls). If a gateway ignores `stream: true`, the reply falls back to
one non-streaming request. HTTP errors are mapped to human messages (401/403 → key,
404 → model/endpoint, 429 → rate limit).

### Context construction

1. System prompt: agent name/role/tone, response-length guidance, behavioural rules, and
   the readable workspace (owned files, granted readFolders, and explicit/default shared
   files per `readableFiles`) as a manifest of path/owner/size. Pinned files
   (`agent.reads` plus the agent's own `context.md`/`expertise.md`) are inlined instead,
   under a capped budget.
2. The last 24 messages of the **active session** (cards summarised to one line each).
   Assistant turns carry their persisted tool trace back to the model, so it remembers
   what earlier turns actually ran.
3. At most the two most recent user photos, attached as `image_url` content parts to the
   last user turn (only for vision-capable models).

Request fields are chosen per model (`lib/modelProfile.ts`): the token field
(`max_tokens` vs `max_completion_tokens`) and whether `temperature`/`top_p` are sent.
Reasoning models keep their reasoning within a turn: captured from the stream and
replayed on assistant tool-call messages. Structured details/opaque state (never the
chain-of-thought text) is stored on the reply, capped, and replayed on later turns only
to the provider/model that produced it. A reply cut off at the output limit is
continued (up to two times) instead of being returned as complete, and truncated tool
arguments are never executed.

### Tool loop

Tools are offered as OpenAI function definitions. The loop is agentic: it keeps running
until the model answers without a tool call, capped at `DEFAULT_MAX_ROUNDS = 32` per turn
(`streamReply({ maxRounds })` overrides it). When the cap is hit the agent says so and the
user can tell it to continue.

| Tool | Behaviour |
| --- | --- |
| `list_workspace` | Lists readable files, optionally filtered to one top-level `folder`. Blocked when memory mode is off. |
| `read_workspace_file` | Reads one readable file (rows + notes), output clipped. |
| `write_workspace_file` | Merges rows into a file. Blocked when writes are off; becomes an approval card when "confirm before save" is on. |
| `fetch_url` | GETs a public http(s) URL, rejects loopback/RFC1918/`.local`, 12 s timeout, accepts text-like content types only, strips HTML, clips to 8 KB. |
| `move_workspace_file` | Moves/renames an entry by path. Folders exist implicitly through paths (`photos/x.jpg`). Ordinary agents may only move within their own folder; Senku may move anywhere. |
| `copy_workspace_file` | Copies a readable entry to a new path inside the caller's folder (Senku anywhere). Text rows/notes are deep-cloned; binaries copy their bytes via `File.copy`. Destination must not exist. |
| `search_workspace` | Case-insensitive substring search over rows+notes of readable text files only (binaries skipped), optionally limited to one top-level folder. Returns `path: line` hits, capped. |
| `delete_workspace_file` | Never deletes inline: shows a `delete` confirmation card and reports pending. Approving removes the entry (`removeWorkspaceFile`) and deletes binary bytes. Ordinary agents may only delete inside their own folder; blocked when writes are off. |
| `download_file` | Downloads an image, PDF, JSON or text file (≤ 5 MB) into the app's documents directory, records `mime`/`size`/`uri` on the entry, and the chat renders an inline preview. Same SSRF guard as `fetch_url`. Default path is `<agent-folder>/downloads/<file>`. |
| `view_workspace_image` | Looks at one stored image or up to 4 in one call (`paths[]`, for comparisons like dress A vs B): readability + image-mime checks per path, each downscaled to ≤1024px JPEG via `expo-image-manipulator`, data URIs on `ToolRunResult.images` in the order given (skipped paths reported in the result text); the stream loop appends a user turn with up to 4 images so the next round sees them. Vision models only. |
| `append_workspace_log` | Appends a dated one-line entry (`YYYY-MM-DD: entry`) to a log file's notes inside the caller's folder — append-only, never overwrites rows or existing notes (outfit journals, spending logs, study scores). Refused outside the folder; gated by the same write switches and save-confirmation card as `write_workspace_file`. |
| `update_self` | Ordinary agents refine their OWN tone/role only (self-improvement: 'be more concise', 'always check my budget first'). No `agent` arg — it can only ever edit the caller, never another agent; `name`/`model`/`memoryMode` args are ignored (Senku/user territory). Approval-gated like other writes; every applied change is dated into the agent's own `learning-log.md` with its reason. Refused for Senku (read-only) and when writes are off. |
| `list_mcp_servers` / `add_mcp_server` / `set_mcp_access` / `test_mcp_server` / `remove_mcp_server` (Senku only) | Remote MCP management. One server per job; presets `exa` (web search+fetch) and `figma` (design, OAuth-blocked honestly). Add connects via Streamable HTTP, discovers `tools/list`, caches schemas/annotations in `AppState.mcpServers` (no secrets in state — tokens live in SecureStore `smar.mcpSecrets.v1`, entered via Settings > Tool servers). Dynamic tools `mcp__<server>__<tool>` are exposed only to granted agents; `readOnlyHint` tools run freely, effectful tools need writes on + confirmation off. Private/LAN hosts blocked unless the user-set `allowPrivate`. See `docs/MCP-PLAN.md`. |
| `list_agents` | Senku only. Every agent with id, role, tone, memory mode, model, folder and owned files. |
| `update_agent` | Senku only. Patches role, tone, memory mode, per-agent model, owned files, `readFiles` (by name or path) and `readFolders` (whole-folder read grants) of an existing agent, and relocates that agent's legacy root-level owned files into its folder. Applied to the working copy and persisted after the turn. Senku itself is read-only. Setting `readFiles` replaces the default root-shared reading. |
| `draft_agent` | Senku only. Emits a draft-spec card instead of creating anything; the user still has to tap Approve & create. The new agent's memory files land in its `<slug>/` folder. |

Executed steps are streamed back into a live "Working" card and persisted afterwards as a
tool-activity card. Tool results are appended as `role: "tool"` messages and the model is
asked to continue.

If the provider rejects `tools` with a 400/422 mentioning tools, the request is retried
once without them, so plain chat still works.

### Workspace model and folders

Entries are addressed by path; folders are just prefixes, so `photos/fit.jpg` puts the file in
`photos/` without any folder objects to keep in sync. Text entries keep key/value rows plus
notes. Binary entries (`binary: true`) carry `mime`, `size` and a `file://` URI under
`Path(documents)/workspace`, written with `expo-file-system`; only metadata lives in the
AsyncStorage snapshot. The prompt lists binaries by name and type, not contents.

**Per-agent folders.** Senku (the general agent, id `builder`) is the operator: he may read
and write anywhere, and his own desk is the `general/` folder. Every other agent is confined
to `agentFolder(agent) = slugify(agent.id)` (e.g. `fashion/`): bare filenames are scoped into
its folder, nested writes into another folder are refused, and move/delete/download are
checked against the same rule — enforced in `services/tools.ts` via `scopedWritePath` /
`isInAgentFolder` in `lib/actions.ts`, with matching prompt lines as a second layer.
Root-level files with no owner are shared documents (`profile.md`, `pantry.md`) that every
agent may read by default; an agent's `reads` list (file ids) grants specific extra files,
and `readFolders` grants read access to whole top-level folders. Grants are read-only:
`scopedWritePath` still confines writes to the agent's own folder. When `reads` is defined
(even empty), the default root-shared reading is replaced — see `readableFiles` in
`lib/actions.ts`. The folder is derived from the id, not the display name, so renaming an
agent never moves its files.
Existing installs are migrated on load (`AppStore.normalize`): owned root-level files move
into `<owner-id>/`, shared root files stay put, and seed-era "Agent Builder" snapshots become
Senku (`portrait-senku.jpg`, scientist tone, `memoryMode: workspace`). The Workspace tab
groups files by top folder (Shared first, then `<folder> · <agent name>`).

### Agentic behaviour

The prompts (builder and normal agents) instruct the model to plan in one line, inspect
with tools before changing anything, act through tools rather than describing actions, and
keep going until the request is done. Both prompts forbid asking a question and then doing
the thing in the same turn. Replies render inline `**bold**`, `*italic*` and `` `code` `` —
models emit them regardless of the instruction, so the bubble renders them instead of
showing asterisks.

### Senku (general agent flow)

The general agent is **Senku** (id `builder`, kept for navigation/message compatibility):
a Dr. Stone-inspired scientist operator with a generated mascot portrait
(`portrait-senku.jpg`) and flask cover art, and a prompt personality of curious, explains-the-
"why", light experimentation energy. He is a general agent, not a form: he can do anything
the other agents can, plus create and modify agents and reorganise any folder.

1. User asks for anything in the Builder chat ("build a language tutor", "make Fashion
   Helper blunter and give it fit-log.md", "what agents do I have?").
2. The builder replies through the normal streaming + tool loop with the three agent tools
   enabled and full workspace access (its `memoryMode` is migrated to `workspace`).
3. `draft_agent` → a draft card is pushed into the thread. Edit updates the card in place.
4. `update_agent` → the change lands on the working copy and is persisted after the turn.
5. Approve → `createAgentFromDraft`: unique id, theme, session, one greeting message,
   workspace files created for the spec, memory count updated; the draft card is marked
   approved and the new chat opens.
6. Offline (`heuristicSpec`) still produces a draft card so the flow is explorable without
   a key, and the thread shows the demo banner.

`generateSpec` (one-shot JSON spec) remains exported for scripted use, but the chat no
longer routes through it.

## 4. Sessions and compaction

- A session is a context boundary, not a memory boundary. Starting a new session keeps
  workspace files and agent configuration.
- `estimateTokens` ≈ characters / 4. Before a send, if the session exceeds ~5,200 tokens
  and has more than 8 messages, older turns are summarised.
- Summary source: the model (`summarizeHistory`, max ~120 words) when configured, otherwise
  a deterministic local extract of user asks and agent conclusions.
- `applyCompaction` keeps the last 6 turns verbatim and inserts one `summary` card carrying
  `archivedCount`; the summary card displays in the thread with provenance.
- Manual "Compact context" lives in the agent sheet.

## 5. Memory scheduling

After a model reply, if writes are enabled and memory mode is not `off`:

- `extractMemory` asks for strict JSON containing only facts the **user** stated (max 4
  rows, no sensitive inference). No rows → nothing happens.
- Memory mode `workspace` + confirm off → `recordMemory` writes immediately and a "Saved to
  workspace" card is appended.
- Memory mode `ask` or confirm on → an approval card is appended; saving applies it.
- Tool-driven writes follow the same permission switches inside `createToolRunner`.

## 6. Navigation

- Root stack: `Tabs`, `Chat {agentId}`, `File {fileId}`.
- Tabs: Chats, Build, Workspace, Settings.
- Chat and File are stack screens, so the tab bar is out of the way during a conversation.
- Sheets are in-tree React Native `Modal`s rather than navigation modals, so they can be
  opened from any screen without route churn.

## 7. Failure modes handled

- No provider/key → demo mode banner; chat still works with a scripted reply.
- Invalid key/endpoint/model → human-readable error in the thread and an inline banner.
- Network failure mid-stream → partial text is kept; an error is shown; the user can retry.
- Storage quota exceeded → session continues, snapshot write is skipped.
- Provider without tool/stream support → graceful retry without tools, single response.
- Deleted agent/file → screens fall back with a message rather than crashing.
- SecureStore unavailable → empty key map; settings still work.

## 8. Verification performed

- `npx tsc --noEmit` — clean (app code; `scripts/` is excluded and run with tsx).
- `npm run smoke` — pure state engine + tool runner (headless, via
  `scripts/tsconfig.smoke.json` stubs for `expo-file-system`/`expo/fetch`/`react-native`):
  agent creation, session tagging, memory merge and permissions, folder reads
  (`readFolders`), copy/search/list-filter/delete-gate checks, compaction, clear-memory
  isolation.
- `npm run ui:test` — headless Chromium against the react-native-web build: chats, demo
  reply, build, workspace (folder-grouped), file, settings, keys sheet, Senku draft/approval,
  new session, reload persistence, light/dark, custom tab bar. Zero console/page errors;
  screenshots inspected.
- `scripts/senku-user-test.mjs` — live act-as-user test against the real model: Senku
  folder/capability question, builds Budget Tracker (draft → approve, files in
  `budget-tracker/`), bare-named write lands in-folder, write to `fashion/hacked.md` refused
  at the tool layer, Senku moves the file to `general/`; every step screenshotted and the
  Workspace groups verified. All steps passed.
- On device (Expo Go via Metro/`adb reverse`): Senku hero + mascot render, Workspace folder
  grouping with load-time migration of owned files (`fashion/`, `language-tutor/`) on a
  pre-existing install. Phone live-model chat was not re-run this pass (web live test covers
  the model path); see `docs/DEVICE-QA.md` rows 13–14 and open cosmetic item D.
- `npm run live:test` — real NVIDIA NIM `nvidia/nemotron-3.5-super-vl-120b-a12b`: streamed
  chat, generated spec approval (agent + workspace file + session), `list_workspace`,
  `read_workspace_file`, `fetch_url` (jsonplaceholder) and automatic memory extraction.
  A local CORS-forwarding proxy is used only by the browser harness.
- `npx expo export --platform android` — Hermes bundle produced, no missing modules/assets.
- Pre-output verification gates (`services/verification/responseGates.ts`, `components/HiddenVisualProbe.*`, `ChatScreen.tsx`, `SettingsScreen.tsx`): smart-triggered on visual/complex turns (or all turns via `alwaysVerifyResponses`), running parallel criteria generation, `html`/`svg` → `smar-ui` normalization, deterministic fence/tag checks, off-screen WebView render/overflow probing, LLM criteria evaluation, and up to 2 auto-repairs before reveal (verified in `tsc --noEmit` and `smoke.ts` `VERIFICATION GATES OK`).
- Remaining: native device visual/gesture QA and on-device verification-gate run (no emulator available in this environment).
