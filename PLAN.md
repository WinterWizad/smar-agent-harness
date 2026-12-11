# SMAR — Build Plan and Status

## Direction

The Open Design HTML prototype in `design/` is visual direction only. The deliverable is a
native mobile app in `mobile/` (Expo SDK 58 + React Native + TypeScript) with real
functionality: persistent local state, model-backed chat, an agent builder that is a
general working agent, workspace memory, tool execution, sessions and context compaction.

## Stack decision

- Expo / React Native — one codebase, installable through Expo Go, native camera and
  secure storage.
- TypeScript strict — shared contract between store, prompts, tools and UI.
- React Navigation — native stack for chat/file, bottom tabs for the four sections.
- AsyncStorage for the app snapshot; SecureStore for API keys.
- Direct OpenAI-compatible HTTP from the phone (`expo/fetch` streaming). No backend, no
  accounts, no telemetry.
- NVIDIA NIM is the primary provider, defaulting to
  `nvidia/nemotron-3.5-super-vl-120b-a12b`. Custom model ids are supported at runtime.

## Delivered

1. App shell, theme system (light/dark/system), navigation, icons, illustrations.
2. Chats: search, unread, previews (tool-activity cards skipped), templates, builder hero.
3. Chat: streaming replies, demo mode, attachments (camera/library/documents via a sheet),
   quick replies, stop, error states, cards, inline-markdown rendering, tool activity.
4. Senku — the general agent (renamed from "Agent Builder", Dr. Stone-inspired scientist
   persona + generated mascot portrait/flask cover; id stays `builder`): streams through the
   normal tool loop with `list_agents`, `update_agent` (role, tone, memory mode, model,
   owned files, loaded files) and `draft_agent` (draft card → user approves). No canned
   reply path. Senku is unrestricted across folders; his desk is `general/`.
5. Folders: each agent is confined to `<slugify(id)>/` (bare names scoped in, cross-folder
   writes/moves/deletes/downloads refused at the tool layer); root-level shared documents
   stay readable by all. Load-time migration moves owned root files into their agent
   folders. Workspace tab groups by folder. Verified live end-to-end (see DEVICE-QA #14).
6. Workspace: stats, folder-grouped file list, create/edit/rename/delete files, notes and
   key/value rows, per-agent "files it loads" selection plus read-only folder grants
   (`Agent.readFolders`, agent sheet + `update_agent.readFolders`).
7. Memory: agent memory modes, approval cards, clear memory, automatic extraction after
   replies, write permissions.
8. Tools: list/read/write/move/copy/search workspace, guarded URL fetch (text), downloads,
   agent tools for the builder, agentic loop of up to 25 rounds by default
   (Settings `maxRounds`, 1–40) with a no-progress guard, narration/phantom
   guards, guarded fetch with a Links/Images appendix, local reminders
   (`schedule_reminder`/`list_reminders`/`cancel_reminder`), remote MCP
   tools (`mcp__<server>__<tool>`), graceful provider
   fallback. Deletes always show a confirmation card first.
9. Sessions: per-agent session list, new session, switch; compaction (auto + manual) with
   summary cards. History is never hard-sliced: the full session goes to the model
   and compaction against `settings.contextTokens` (default 600,000, max 1,000,000)
   is the only trimming. Reply length stays separate (`maxTokens`, default 2,048).
10. Settings: NVIDIA/OpenAI/Anthropic/Gemini/Ollama/custom, endpoint, model + custom ids,
   key vault with connection test, sampling parameters (incl. Context tokens and
   Tool rounds), default agent, response length, theme, reset, Tool servers
   (MCP secrets, SecureStore only).
11. Persistence with versioned snapshot, migration guards, foreground flush, key vault.
12. Docs: README, architecture, device QA log, limitations, this plan, MCP plan +
   live/phone results, continuous-20 test + results (Meera, Vinay, Kabita),
   deep-gap diagnosis, harness-parity plan, use cases, sound effects.

## Verification

- `npx tsc --noEmit` — clean.
- `npm run smoke` — agent creation, memory merge/permissions, folder reads, copy/search/list/delete-gate tool checks, compaction and clear-memory checks pass. Runs headless via `scripts/tsconfig.smoke.json` path stubs for `expo-file-system`/`expo/fetch`/`react-native` (see `scripts/*-stub.mjs`).
- `npx expo export --platform android` — bundle produced successfully (earlier run).
- `npm run ui:test` — headless Chromium click-through of all screens, passed after the
  builder rewrite, filesystem and download changes; zero console errors.
- `npm run live:test` — real NVIDIA NIM, re-run after all changes: streamed reply, spec +
  approval, workspace tool calls, URL fetch, agent creation, memory save. All passed.
- `scripts/senku-user-test.mjs` — live act-as-user Senku/folder test: folder Q&A, build
  Budget Tracker, in-folder write, `fashion/hacked.md` confinement refusal, Senku move to
  `general/`. All steps passed; screenshots verified folder grouping.
- `npx expo export --platform android` — re-run, bundle produced (`index-7221e9….hbc`).
- On device (Expo Go, Android 14): live replies, real tool calls (`list_agents`,
  `update_agent`, `read_workspace_file`, `write_workspace_file`, `fetch_url`), builder
  draft → approve → new agent chat, rename file, chat previews, persistence across
  force-stop. See `docs/DEVICE-QA.md`.

## Workspace filesystem

Shipped: path-addressed entries (folders are implicit prefixes), `move_workspace_file`,
`copy_workspace_file`, `search_workspace`, folder-filtered `list_workspace`,
`delete_workspace_file` (confirmation card), `download_file` (images/PDF/JSON/text,
≤ 5 MB) stored with `expo-file-system`, inline image previews in chat and on the file
screen, and binaries listed by type instead of contents in the prompt. Verified on device,
including after a restart. Per-agent folders + folder-grouped workspace UI are shipped
(see item 5 above), including folder-level reads via `Agent.readFolders` (read-only).
Still open: the mini-shell.

### What the platform actually allows (checked, not assumed)

- The app runs in Expo Go: JavaScript on Hermes, **no native modules**, so there is no
  `child_process`, no `/bin/sh`, no package manager, no git binary. A real POSIX shell is
  not possible in this runtime. What is possible is a small command interpreter written in
  TypeScript over our own storage (see below).
- App storage is sandboxed. The app can read and write only its own directories; files
  elsewhere on the phone are reachable only through the picker the user drives. No `sudo`,
  no system paths.
- `expo-file-system` is the supported way to store bytes and it works in Expo Go. It must
  be added as a dependency (it is not in `package.json` today).
- AsyncStorage has a practical per-value limit of a few MB, so binary content cannot live
  in the snapshot. Bytes go to the filesystem, metadata stays in the snapshot.

### Phase 1 — path-based entries (done)

- `WorkspaceFile` gained `path`, `mime`, `uri`, `size`, `binary`; `name` is the basename.
- Old snapshots get `path = name` in the store normaliser, so no destructive migration was
  needed.
- Folders are logical (a path prefix). `renameFile` accepts paths, which also covers moves.
- `Agent.reads` is a list of file ids; `Agent.readFolders` grants whole-folder read access.
  With `reads` undefined, root-level shared files are readable by default; an explicit
  `reads` array replaces that default (folder grants still apply).

### Phase 2 — file tools (done)

Done: path-aware list/read/write, `move_workspace_file`, `copy_workspace_file`,
folder-filtered `list_workspace`, `search_workspace` over readable text, and
`delete_workspace_file` behind a confirmation card (nothing deletes inline). Every write
respects the existing write switches and the folder rule.

### Phase 3 — binaries and previews (done)

Done: `download_file` (≤ 5 MB, SSRF-guarded, mime allowlist), local storage via
`expo-file-system`, inline preview card in chat, image view and move/rename on the file
screen, persistence across restarts, `view_workspace_image` (reads one stored image or up to
4 via `paths[]` for comparisons, downscales each to a ≤1024px JPEG data URI via
`expo-image-manipulator`, and attaches them in order as image parts on the next model turn —
readable images only, vision models only), `append_workspace_log` (dated append-only log
entries that never clobber rows/notes — outfit journals, spending and score logs),
`update_self` (ordinary agents refine only their own tone/role, approval-gated, logged to
their own `learning-log.md` — cross-agent edits, name/model/memory-mode changes and Senku
self-edits stay refused), and the
shared full-screen `ImageViewer` (tap an image in chat or on the file screen; tap/X to
close, no pinch-zoom yet). Smoke coverage via a headless `expo-image-manipulator` stub.
Known limit: only vision-capable models can look at images.

### Phase 4 — optional mini-shell

`shell(command)` executing a fixed grammar over the workspace: `ls`, `cat`, `mkdir`, `mv`,
`cp`, `rm`, `grep`, `head`, `wc`, `find`, with `|` between those only. Not a process, no
binaries, no network, no escaping the sandbox. Value: familiar feel for the model and
fewer tool calls; cost: a parser to test. Only worth doing after phases 1-3 are stable.

### Phase 5 — prompts

Replace the single role prompt with a general-purpose agent prompt in the OpenCode style:
identity, capabilities with the exact tool list, working loop (inspect → act → verify →
report), tool usage rules, honesty and failure rules, finish criteria. Keep it compact —
prompt length is real context budget on a phone.

### Explicit non-goals

Real POSIX processes, git, npm, background daemons, network shell access, files outside the
app sandbox, and any model-generated code execution. Those need a custom native build and
a different security model; they are not part of this app.

## Next steps

0. MCP client (single-purpose servers, Senku self-setup): `docs/MCP-PLAN.md` —
   DONE 2026-12-10, verified live headless and on the phone (Exa set up by
   Senku himself: MCP1 9/10, Fashion search MCP2 9/10, Figma honestly
   OAuth-blocked MCP3 8/10 — `docs/MCP-LIVE-RESULTS.md`,
   `docs/MCP-PHONE-RESULTS.md`). Remote HTTP only; secrets in SecureStore
   (Settings > Tool servers), never in chat/state. Next MCP work when
   needed: OAuth browser flow, more one-job presets (mail/calendar).
0b. Harness-parity plan (research-backed, phased): `docs/HARNESS-PARITY-PLAN.md` —
   Track A (EAS dev build → device APIs → remote MCP → mini-shell 2.0 → modes/delegation)
   is the ship-safe path; Track B (bundled PRoot/Shizuku/SSH backend, sideload only)
   is an optional, separately-gated power mode. Decision gate after Phase 1.
   Status update: MCP (its Phase 2) was built first, ahead of the dev build,
   per the user's sequencing; local reminders (part of Phase 1) are also
   built. The EAS dev build itself, calendar/photo-filing, mini-shell 2.0
   and modes/delegation are still NOT done — do not read the plan as shipped.
1. Verify on a real dev build: reminder OS firing end-to-end, Parameters UI
   (Context 600,000 / Tool rounds 25), red-panda image hunt on device.
   Then device-level assertions for the new tools in `scripts/`, icon/splash
   identity and an encrypted workspace export.
2. Phone live-chat pass for Senku (web live tests cover the model path; DEVICE-QA D is a
   cosmetic legacy-owner string).
3. On-device eyeball of read-folder toggles + delete card + image viewer (`view_workspace_image`
   needs a vision model + real stored image on hardware).
