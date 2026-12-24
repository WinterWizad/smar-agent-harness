# SMAR Power — Consumer Redesign Plan

> **Status (2026-12-24): Implemented in `mobile/src/`, pending on-device verification.**
> Phases 0–4 are implemented across `navigation.tsx`, `components/ui.tsx`, `components/BrowserChrome.tsx`, `screens/{ChatsScreen,BuildScreen,WorkspaceScreen,FileScreen,ChatScreen,SettingsScreen,AdvancedScreen,TerminalScreen,BrowserScreen,JobsScreen}.tsx`, and `scripts/{ui-smoke,live-test,senku-user-test}.mjs`. Off-device checks pass (`tsc --noEmit` 0 errors, `scripts/smoke.ts` `SMOKE OK`); live Expo web / Android device QA is pending.

Goal: same app, same features, same behavior. The everyday screens speak plain language and show only everyday controls. Everything technical still exists, in Settings → Advanced. The mockups use the current design system (tokens, type, spacing, radius, accent), so this is a surface change, not a reimplementation.

Companion documents: `AUDIT.md` (what is wrong today), `index.html` (slideshow with before shots and after mockups).

## 1. Rules

1. Plain words on the front, engineer words only in Advanced.
2. One primary action per screen. The accent color marks that action only.
3. Everyday settings first. Move, do not remove, the rest.
4. Keep one term for one thing everywhere (see glossary).
5. Hide machine text from people: tool logs, paths, raw ids, raw paths, `×2`, `—`. Show it only when asked ("Show details").
6. Never show a dead end. Every empty state names the next step as a button, not only as a sentence to type.
7. No feature removal. Every control in the parity checklist (section 6) keeps a home and the same behavior.

## 2. Navigation

Before (5 tabs): Chats · Build · Workspace · Terminal · Settings
After (4 tabs): Home · Create · Files · Settings

| Before | After | What changes |
|---|---|---|
| Chats tab | Home tab | Same list, plain labels, cleaner previews |
| Build tab | Create tab | Same flow ("Start a build"), plain labels |
| Workspace tab | Files tab | Same files, cleaner grouping, tidier numbers |
| Terminal tab | Settings → Advanced → Computer | Full Terminal screen; also reachable from Browser and from "Send to Computer" in a file |
| Settings tab | Settings tab | Everyday part on top; all engine, AI plumbing, tools and backups under Advanced |

Detail screens do not move: Chat stays a screen opened from Home, File detail stays opened from Files, Reminders & jobs stays opened from Settings → Reminders. The Browser becomes Settings → Advanced → Browser, and the Computer screen keeps its "Open browser" button.

Advanced hub (Settings → Advanced) is a plain list of entries, each opening the existing screen or sheet:

- Computer (terminal sessions and approvals)
- Browser (in-app browser, downloads, upload approvals)
- Apps & tools (MCP servers)
- AI connection (provider, address, key, model list, model settings)
- What helpers may do (write access, confirm before saving, shell access per helper, working-mode note)
- Storage on this phone (engine, packs, home files, caches, logs, audit, downloads; budget; clear)
- Device & engine info (the Diagnostics card, sync status, release feed, "Send to engine")
- Activity & approvals (permission audit, change log)
- Back up & restore

## 3. Glossary (UI words)

| Before | After | Notes |
|---|---|---|
| agent | helper | One word for a helper the user makes or uses |
| spec / draft spec | plan | "Senku drafts a plan — you approve it first" |
| Start a build | Create a helper | Same action, same flow |
| go live | start working | "Only then does the helper start working" |
| Build (tab) | Create (tab) | |
| Workspace | Files | Tab and everywhere in copy |
| Conversations | Helpers | Home list title |
| Add an agent | New helper | |
| session (chat) | chat | "Sessions (4)" → "Chats (4)" |
| live / demo chip | Connected / Sample data | With a short hint under it |
| memory: Workspace-backed / Ask every time / No memory | Remembers: On / Ask me first / Off | Same three choices |
| Working mode: Plan / Build / Auto | Look only / Normal / Automatic | Same behavior |
| Enforced by the harness, not the prompt | (removed) | The modes explain themselves |
| Files it loads / Read folders / Files by name | What it can read: Shared files and this helper's files; Advanced: read folders, file list | Same grants |
| Compact context | Shorten chat | Advanced |
| Clear memory | Forget saved notes | Advanced |
| Open workspace | Open files | |
| Delete agent | Delete helper | |
| Terminal / shell | Computer | Advanced |
| New shell | New session | |
| Session id `s2 · interactive · running` | Session 2 · Active | |
| cwd /home/smar | Starting folder: Home | |
| Ctrl-C / Kill / Hand back to agent / Stop all | Stop / End session / Let the helper take over / Stop everything | Same actions |
| "you in control" | "You are typing" / "The helper is working" | |
| xterm notice | (removed) | Bug fix hides it; see F7 |
| Approvals | Approvals | Same |
| Browser: staged | Downloaded / waiting | "Files you download in the browser stay here." / "No downloaded files to clear." |
| Reminders & jobs | Reminders | Tab copy keeps "daily routines" |
| Time (24h) | Time | |
| Provider | AI service | Advanced |
| Endpoint | Service address | Advanced |
| OpenAI-compatible `/chat/completions` | (removed from sheet) | Kept in Advanced help text only |
| Model id | Model | Advanced |
| Parameters: Temperature / Top P / Max tokens | Model settings: Creativity / Variety / Longest answer | Same numbers and controls |
| Effective | (only in Device info) | Same values |
| API keys | Keys | Advanced; "Stored safely on this phone" |
| Tool servers (MCP) | Apps & tools | Advanced; each row says what it does ("Web search", "Time and dates", "Places") |
| MCP server … returned HTTP 401 | "Sign-in needed" + Sign in button | Same error data in details |
| Permission audit | Activity & approvals | |
| Engine / Linux environment | On-device computer | Advanced; "Engine 0.1.0" only in Device info |
| epoch / protocol / rootfs | (Device info only) | |
| Storage budget / Linux environment | Space for the computer | Advanced |
| Diagnostics | Device info | Advanced |
| Export backup (Share JSON file) | Back up (Save a file) | Same export |
| Export redacted backup | Back up without personal text | |
| Import backup (Replace current data) | Restore | |
| Share diagnostics (Counts and errors) | Send device report | |
| Response length: Short / Balanced / Detailed | Reply length | Same |
| Device mode / Omni effects / Energy | Extras: Device look, Effects, Accent color | Advanced → Extras, or Appearance; same behavior |
| SMAR / "Small Harness · local-first" | SMAR / "Helpers and notes on this phone" | |

## 4. Screen-by-screen changes

### Home (was Chats)
- Header: `SMAR`, hint "Your helpers and their notes stay on this phone." Chip `Connected` with a small hint (tap → AI connection) or `Sample data` with "Set up your AI service" button.
- Hero card keeps the Senku flow, plain words: "Tell Senku what you need. It drafts a plan — you approve it first. Then your helper starts working." Button `Create a helper`.
- Drop the duplicated `Start a build`; `+` in the header becomes the same `Create a helper` action.
- List title `Helpers`. Previews: 1 line, markdown stripped, real sentences only (`Arrival (2016) — a slow sci-fi film…`). Unread counter as a quiet dot instead of a preview of unread markdown.
- `New helper` template cards: snap-scroll with a visible gap at the edge and a "See all" link, so the cut-off card looks intentional. Move template list to the Create tab and keep 3 suggestions here.
- Empty state: "No helpers yet" + `Create your first helper`.

### Create (was Build)
- Title `Create`, subtitle "6 helpers".
- Same illustration (`diagram-build-flow.png`), same Senku flow. Primary `Create a helper`.
- `Templates` row → vertical cards: name, plain description, and `Use template`. No clipping.
- `Your helpers`: row shows helper name, 1-line description, file count as "5 notes" (not "5 files"), and last active as "2 days ago".
- Empty state: "Start from a template, or tell Senku what you need."

### Files (was Workspace)
- Header: `Files`, figures `81 files`, `8.4 MB used`, `10 folders`. A quiet "Storage details" link goes to Settings → Advanced → Storage.
- "New file" is one labelled button instead of a bare `+`; the gear is removed (it only jumped to Settings).
- Groups: folder name, then "Bookkeeper's notes" (owner), with a count. No repeated `bookkeeper · bookkeeper — 6`.
- Hide `tool-output` and machine-named files (`*<timestamp>.md`) from the default list. Keep them behind a single row: "Show 12 helper work files" (same data, collapsed; parity note in 6).
- Real notes show title, one-line preview, and date. No `.md` suffix in the list.
- New file sheet: "Files are notes every helper can read. Choose a folder or type one (for example `gifts`)." Field placeholder `Gift ideas` or `Fashion/Wardrobe`. `.md` is added automatically.

### File detail (was reading-list.md)
- Header with back arrow, title `Reading list`, subtitle `Bookkeeper's note` (no duplicate title and no `.md`).
- Access line in plain words: "Bookkeeper and Senku can edit this note. Other helpers can read it only with your approval."
- Structured notes become cards, not rows: each entry shows the title as a heading on its own line, then chips for `Want to read`, `Format: undecided`, `Rating —`, and the note in normal reading text. `author` and title no longer share a line. No `|` separators. Empty fields are hidden, not shown as `—`, with `Edit` to fill them.
- `Agent notes` → `Helper note`.
- Actions: primary `Edit note`; `Rename` and `Delete` in a quiet "More" menu. `Send to Terminal` becomes `Send to Computer` (Advanced only; hidden unless the Computer feature is on — the same guard the feature already has).
- Edit sheet: "Facts — one `Label: Value` per line" → a small key/value form (rows with two fields) that writes the same format. The raw text format stays as an "Edit as text" option in the same sheet.

### Chat
- Header: helper avatar + name, subtitle is the chat title. Plain hint when a chat is empty: suggested questions as chips, tailored to the helper.
- `Tool activity` becomes a single quiet line: "Worked with 7 helpers, 4 apps, and 18 files · 6 steps" with a chevron. Expanded view keeps the same steps in plain words ("Read Bookkeeper's context", "Searched the web"), and raw names (`mcp__…`, `×2`) are only in Advanced → Activity.
- Error: "Senku could not reach your AI service. Check the connection or try again." + `Try again` (same retry).
- Composer placeholder `Message Senku` stays. `Add photo`, `Attach`, `Send` unchanged.
- Demo state becomes an inline notice above the composer: "Sample data — replies are not from your AI service. Set it up." Button → AI connection.

### Helper sheet (was agent menu)
Split into three short groups in this order:
1. **This chat**: `New chat`, `Chats (4)`.
2. **Memory**: title "What it remembers", three choices as plain rows with a one-line hint each: `On — remembers between chats`, `Ask me first`, `Off`. Same three values sent to the engine. `Forget saved notes` and `Shorten chat` are in a small "More" group at the bottom.
3. **What it can read**: a single row `What Bookkeeper can read — Shared files and its own files` → the existing list (read folders, per-file list). File rows show titles, not paths; helper work files are collapsed as on Files. `Read folders` and the per-file checks stay, same values.
- `Open files` and `Delete helper` at the bottom; delete keeps its confirm dialog.

### Computer (was Terminal) — now Settings → Advanced → Computer
- Title `Computer`, subtitle "On this phone".
- Session card: `Session 2`, `Active`, `Folder: Home`. Buttons: `Stop` (one tap sends Ctrl-C), `End session`, `Let the helper take over`, `Stop everything` — same actions.
- Output: real output only; the xterm notice goes away with the engine fix (already tracked). Empty state that is true: "Nothing has been printed yet." only when the log is empty.
- Input `Type a command…` stays, but the key row moves behind a small "Keys" toggle (Esc, Tab, Ctrl, Alt, arrows — same buttons).
- `Copy log` and `Share log` stay as quiet icons.
- `Approvals`: "Nothing needs your approval." stays; sessions list shows `New session` as before.
- `Open browser` button stays and opens Browser.

### Browser — now Settings → Advanced → Browser
- One empty state: keep the card and drop the banner. `Open` is the primary button; `Close` becomes a quiet icon.
- "Files you download in the browser stay here." `Downloads` stays.
- Browser data: "Clear browsing data" with a note "Removes cookies and cache from the in-app browser."
- Upload approvals keep the same list; copy "Approve uploads from the Computer screen."
- Address field: hint `Type a web address` instead of `https://…`.

### Reminders & jobs (was Jobs)
- Title `Reminders`; count line "0 reminders · 0 daily routines".
- Info line: "Reminders fire on this phone. Daily routines can be delayed when the phone sleeps."
- Empty state has buttons: `Ask a helper for a reminder` (opens a chat with an example sentence) and `Set up a daily routine`. The example prompts stay.
- Time field: `Time` with the phone's 12/24-hour setting. Same value stored.

### Settings
Top: profile block with `SMAR` and "Helpers and notes on this phone".
Everyday order:
1. **AI service** (status row): `NVIDIA NIM · qwen/qwen4-35b-a3b` or "Not set up — Add a key". Tap → AI connection.
2. **Appearance**: Theme (System/Light/Dark), Sounds (one switch), Reply length (Short/Balanced/Detailed), Visual replies.
3. **Helpers**: `Default helper` (the picker, renamed copy), `Helpers can save notes` (was "Agents can write to workspace"), `Ask before a helper saves`, `Show what helpers did` (Activity).
4. **Safety**: `Approvals` (nothing pending), `What helpers may do` (shell access per helper, monitor note) → the existing rows.
5. **Reminders**: row → Reminders screen.
6. **Extras**: `Device look` (was Device mode), `Effects` (was Omni effects), `Accent color` (was Energy). These three were the earlier "device mode" block; they move here from the bottom and keep the same controls.
7. **Back up & restore**: `Back up`, `Back up without personal text`, `Restore`, `Send device report`.
8. **About**: `Version 1.0`, `Keys & chats stay on this phone`, `Reset all app data`, the privacy note in plain words ("Chat requests go from this phone straight to the AI service you chose. No SMAR server in between. Keys stay in this phone's secure storage.").
9. **Advanced** → opens the hub (section 2).

Removed from the main scroll and moved to Advanced, unchanged in behavior: `Terminal & browser`, `Browser automation`, `Keep browser profile`, `Engine update prompts`, `Shell sessions 1–4`, `Storage budget`, engine sync rows and `Send to engine`, release feed, storage breakdown, all Diagnostics rows, Models & providers and its sheets (provider, address, model, model settings, keys) — reached from AI service too — Agent models, Tool servers (MCP), Permission audit.

### Advanced sheets (renamed, same fields)
- **AI connection**: a guided list. First `NVIDIA NIM · Connected` (check mark), then `OpenAI`, `Anthropic`, `Google Gemini`, `Local (Ollama)`, `Custom`. Copy: "Which AI service your helpers use." Each row shows the chosen model in plain words, not an id. The key sheet is unchanged except `Stored safely on this phone. Keys are sent only to that service and are never put in chat text.`
- **Model settings**: `Creativity` (0–2, default 0.7), `Variety` (Top P), `Longest answer` (max tokens, −/+). Hint under the title: "Used for every chat unless a helper has its own model." The same three values and ranges. Raw names stay in a "Technical names" line.
- **Apps & tools**: rows name the job (`Web search — exa`, `Time and dates — aisense`, `Places — latlng`, `Geo data — geo-mcp`). Each has an on/off switch matching today's state and a `Tools: 2` chip. The 401 error becomes `Sign-in needed` with a `Sign in` button that runs the same OAuth flow; the raw HTTP line goes under "Details". Add server and remove server stay.
- **Device & engine info**: everything from Diagnostics, sync and release feed, in a definition list. Same values, same actions (`Send to engine`, update prompts). Raw `epoch`, `protocol`, `rootfs` lines stay here, labelled "for support".

## 5. Design system applied (unchanged tokens)

- Canvas `#000`, soft `#1f1f1f`, soft2/line `#364153`, text `#f5f5f5`, text2 `#d4d4d4`, muted `#99a1af`, accent `#e42b0c`, success `#86efac`.
- Radius 8. Spacing 4 / 8 / 16 / 24 / 32 / 48. Type 28 / 22 / 18 / 16 / 14 / 12. Font Telegraf, fallback system-ui.
- One accent button per screen. Quiet secondary = text2 on soft. Danger = accent outline only in menus and confirms.
- Section labels: "Helper" case in 12px muted, not ALL CAPS (the ALL CAPS labels are a large part of the "machine panel" feel).
- Touch targets at least 44px. WCAG AA contrast for text2 on soft.
- Illustrations: the existing `diagram-build-flow.png` on Create. No new art.

## 6. Parity checklist (nothing removed)

| Feature today | New home | Same behavior |
|---|---|---|
| 5 tabs incl. Terminal | 4 tabs; Computer under Settings → Advanced | Terminal screen opens from hub and from Browser; all controls (New session, Ctrl-C, Kill, Hand back, Stop all, Send, keys, Copy/Share log, Approvals) stay |
| Start a build / Senku flow | Home and Create: `Create a helper` | Same flow and screens |
| Templates (3 cards) | Create (vertical) + 3 on Home | Same templates |
| Agent list + previews + times | Home `Helpers` | Same data, cleaner preview |
| Live/Demo chip | Header chip `Connected` / `Sample data` | Same state; tap goes to AI connection |
| Workspace stats | Files figures (81 files, 8.4 MB used, 10 folders) | Same numbers, better units |
| Tool-output files | Collapsed "helper work files" row | Same rows, revealed on tap |
| New file (+ sheet) | Files `New file` | Same creation, same folder prefix support |
| File view (facts rows, agent notes, access line) | Structured cards | Same stored data and format |
| Edit / Rename / Send to Terminal / Delete | Edit note, More menu, Send to Computer, Delete | Same actions; Send to Computer gated by the same switch |
| Chat, photos, attach, send | Chat | Same |
| Tool activity + step list | One summary line + plain steps + raw in Activity | Same data, hidden by default |
| Agent sheet: new session, sessions, memory modes, working mode, read folders, per-file grants, compact, clear, open files, delete | Grouped helper sheet | Same choices and values sent to engine |
| Working mode 3 values | `Look only / Normal / Automatic` | Same values (Plan/Build/Auto) |
| Terminal session controls + key row + approvals | Computer | Same |
| Browser, address bar, back/reload/close/upload, downloads, clear data, upload approvals | Settings → Advanced → Browser | Same |
| Reminders & jobs (+ edit time) | Reminders | Same data; adds buttons that open the same chat prompts |
| Settings: every switch (write access, confirm save, sounds, visual replies, terminal & browser, browser automation, keep profile, update prompts, sessions 1–4, budget) | Everyday (Helpers, Appearance) or Advanced | Same stored keys and behavior |
| Engine sync, release feed, storage breakdown, diagnostics, activity, session records | Advanced → Device & engine info / Storage | Same values, same `Send to engine` |
| Per-agent shell access | Helpers → What helpers may do | Same per-helper switches and log |
| Models & providers, endpoint, model list, custom model, parameters, effective values, keys, agent models | Advanced → AI connection | Same fields and validation |
| Tool servers (MCP): list, on/off, add/remove, errors | Advanced → Apps & tools | Same servers and states; error gets a Sign in path |
| Permission audit | Advanced → Activity & approvals | Same |
| Default agent, reply length, theme, accent dots, Device mode, Omni effects | Settings. Helpers / Appearance / Extras | Same controls |
| Backup, redacted backup, restore, share diagnostics | Settings → Back up & restore | Same files and actions |
| About, reset all data, privacy note | Settings → About | Same |

## 7. Rollout

| Phase | Scope | Risk |
|---|---|---|
| 0. Copy | Rename labels from the glossary in the existing components; strip markdown from previews; fix `8427.8 KB` and duplicate headings | Low; no layout change |
| 1. Navigation | 4 tabs; Settings → Advanced hub; move Terminal, Browser, engine, tools, backups | Medium; route changes only, screens unchanged |
| 2. Settings | Reorder Settings; rename sheets; plain model settings; grouped helper sheet | Medium; same state hooks |
| 3. Screen fixes | File detail cards; browser single empty state; chat activity summary; reminders buttons; Computer copy | Medium; one data-format helper for facts |
| 4. Polish | 44px targets, contrast pass, empty-state audit, 12/24-hour time | Low |

Checks per phase: the device QA script in `docs/DEVICE-QA.md` (normal mode), plus a jargon scan of the `mobile/src` strings for the glossary words, and a count of visible controls on Settings (target: 12 rows above Advanced, down from ~60).

## 8. Known engine issue in scope

`session.read` response shape previously did not match the mobile `ReadResult`, so Terminal could show "No output yet." while the session log had output (`docs/DEVICE-QA.md` row 59). **Resolved on device** (see `docs/OPEN-ISSUES.md` items 16–17: `session.read` output and Terminal idle wait label verified PASS on device, commits `46a97f9`, `21aed38`, `9070f3e`). `TerminalScreen.tsx` still guards `"Nothing has been printed yet."` so it only displays after a successful read with empty output.
