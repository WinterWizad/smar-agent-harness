# SMAR Power — UI/UX Audit (before the consumer redesign)

Date: 2026-12-23
Device: Xiaomi 22071219CG (Android 14), app `com.smar.harness` (Power build), engine `com.smar.harness.linux`.
State during capture: **Device mode off, Omni effects off** (normal UI), dark theme (system), sample agents and files loaded, 2 container sessions, 4 MCP servers connected, NVIDIA NIM configured.

All screenshots are in `before/`. Each screen was captured from the live app with `adb`, and its labels were checked against the source in `mobile/src`.

## How to read the technicality score

| Score | Meaning |
|---|---|
| 1 | Plain for any user |
| 2 | One or two unusual words |
| 3 | Several engineer words, still usable |
| 4 | A normal person would need help |
| 5 | Engineer-only: internals, raw formats, or machine text on screen |

## Screens we captured and reviewed

| # | Screen | Shot | Technicality | Role today |
|---|---|---|---|---|
| 1 | Chats tab | `chats.png` | 3 | Home list of agents and templates |
| 2 | Build tab | `build.png` | 3 | Agent creation entry + templates |
| 3 | Workspace tab | `workspace.png` | 4 | File browser grouped by folder |
| 4 | New file sheet | `workspace-new-file-sheet.png` | 3 | Create a file |
| 5 | File detail | `file-reading-list.png`, `file-reading-list-2.png` | 5 | View one file, edit, rename, send, delete |
| 6 | Chat (Senku) | `chat-senku.png` | 4 | Conversation with the builder agent |
| 7 | Chat (Bookkeeper) | `chat-bookkeeper.png` | 2 | Normal agent conversation (near empty) |
| 8 | Agent sheet, top | `chat-agent-menu.png` | 5 | New session, sessions, memory, working mode |
| 9 | Agent sheet, scrolled | `chat-agent-menu-2.png` | 5 | Read folders, file-by-file grants |
| 10 | Terminal tab | `terminal.png` | 5 | Shell session with engine controls |
| 11 | Browser | `browser.png` | 4 | In-app browser + downloads + approvals |
| 12 | Reminders & jobs | `jobs.png` | 3 | Reminders and daily jobs |
| 13 | Settings, top | `settings-1.png` | 4 | Workspace, sound, terminal switches |
| 14 | Settings, engine | `settings-2.png` | 5 | Engine sync, storage, diagnostics |
| 15 | Settings, middle | `settings-3.png` | 5 | End of engine block, approvals, shell access |
| 16 | Settings, models | `settings-4.png` | 5 | MCP, automation, preferences |
| 17 | Settings, bottom | `settings-5.png` | 3 | Backup & diagnostics, About |
| 18 | Provider sheet | `settings-sheet-provider.png` | 4 | Pick the AI backend |
| 19 | Endpoint sheet | `settings-sheet-endpoint.png` | 5 | Raw API URL |
| 20 | Model sheet | `settings-sheet-model.png` | 4 | Raw model ids |
| 21 | Parameters sheet | `settings-sheet-parameters.png` | 4 | Temperature, Top P, Max tokens |
| 22 | API keys sheet | `settings-sheet-keys.png` | 4 | Keys per provider |
| 23 | Tool servers (MCP) sheet | `settings-sheet-mcp.png` | 5 | MCP servers, tool counts, errors |
| 24 | Default agent sheet | `settings-sheet-default-agent.png` | 2 | Default agent picker |
| 25 | Permission audit sheet | `settings-permission-audit.png` | 2 | Audit trail (empty) |
| 26 | Terminal session (earlier state) | `terminal-session.png` | 5 | Session view with no output |

Not captured on purpose: Device mode / Omni dial screens (excluded by request), and disabled states we could not reach without changing data.

## Page-by-page findings

### 1. Chats (home) — 3/5
What is on screen: SMAR header, "Your agents and their files, stored on this phone.", a `Live` chip, a Senku hero card ("Describe the agent you need. Senku drafts the spec — you approve before it goes live.", `Start a build`), `CONVERSATIONS` list, and `ADD AN AGENT` template cards.

Problems
- Words "agent", "spec", "build" sound like a developer tool. A consumer thinks this app makes software.
- Preview text shows raw markdown (`**Arrival** (2016) — ...`) and a 6-line preview for Recommender.
- The `Live` chip is never explained. It does not say "connected to your AI".
- Two primary actions lead to the same place: `Start a build` here and a `Build` tab, plus `+` in the header.
- The hero and the Build tab repeat the same text.

### 2. Build — 3/5
What is on screen: Build header with "6 agents", illustration, "Describe the job. Senku drafts the spec, you edit it, and only then does the agent go live.", `Start a build`, three template cards (`Meal Prep Coach`, `Research Scout`, `Ledger Reviewer`; the third is cut off), `YOUR AGENTS` list.

Problems
- "Build" is the wrong promise for people who want a helper, not a build.
- "spec", "go live", "agent" again.
- Horizontal cards cut off at the right edge, so the third template looks broken.
- Rows say "5 files" with no clue what that means.

### 3. Workspace — 4/5
What is on screen: figures (`81 Files`, `8427.8 KB Used`, `10 Folders`), folder headers, file rows with folder path, owner, time and size.

Problems
- Machine output fills the folder: `list_workspace-2026-12-21T12-35-29-379Z.md` in `bookkeeper/tool-output/`. In the Bookkeeper folder only 1 of the first 6 rows is a real note. This is agent exhaust shown as equal to the user's own files.
- Title "BOOKKEEPER · BOOKKEEPER — 6" repeats the owner. The same pattern on the New file screenshot shows each row labelled `bookkeeper/ · Bookkeeper`.
- Size is formatted as raw "8427.8 KB" (8.4 MB would be normal).
- The gear icon goes to the Settings tab, not to file settings — a surprise.
- New file sheet: "Use a folder prefix (e.g. fashion/wardrobe.md)" teaches a path syntax to a consumer. Placeholder "gift-ideas.md or photos/fit.jpg" leaks the `.md` model.

### 4. File detail (reading list) — 5/5 (worst single screen)
What is on screen: header `reading-list.md` / `Bookkeeper · Thu`, a large cover, big title `reading-list`, one sentence about write access, then 4 rows, `AGENT NOTES`, "Read by Bookkeeper and any agent you approve.", and 4 full-width buttons (`Edit file`, `Rename file`, `Send to Terminal`, `Delete file`).

Problems
- The rows are broken for reading. Each book is one row: the title is cut ("The Muscle and Strength Training Pyramid (2015 ed…") and the whole record is a right-aligned paragraph: `author: Eric Helms, Andy Morgan & Andrea Valdez | status: want-to-read | date started: — | date finished: — | format: undecided | rating: — | note: …`. The pipe `|` is a data separator, not punctuation. The long values are set right-aligned, which makes them harder to read.
- `—` is used as "empty" without a legend.
- The name repeats: `reading-list.md` in the bar and `reading-list` as a hero title.
- `Send to Terminal` is shown to every user. There is no terminal for a consumer.
- The edit sheet says "Facts — one “Key: Value” per line", which is a data format instruction.
- `AGENT NOTES` is an internal label for what is really the helper's note.

### 5. Chat — 4/5
What is on screen (Senku): header, user message, `TOOL ACTIVITY` card (`· Listed 7 agents`, `· Listed 18 files in general/ ×2`, `× Read bookkeeper/context.md ×2`, `· Listed 4 MCP servers`, `Show all 6 steps`), then the error `Try again.`, composer (`Add photo`, `Attach`, `Message Senku`, send).

Problems
- Tool activity is an engineer's log: paths, `×2` counters, `MCP`, "Listed 7 agents". People want "what did it do for me", not the call trace.
- No plain-language explanation of the error; only `Try again.`
- The second chat (Bookkeeper) is just "Hi" — an empty conversation looks broken, with no opening hints for that helper.

### 6. Agent sheet (menu) — 5/5
What is on screen: `New session`, `Sessions (4)`, `MEMORY` (3 radio choices), `WORKING MODE` ("Enforced by the harness, not the prompt…"), `FILES IT LOADS` (long paragraph), `READ FOLDERS (read-only)` checkboxes, `FILES BY NAME` list with 19+ rows including `trip/tool-output/mcp__mcp-exa__web_fetch_exa-2026-12-17T16-57-20-255Z.md`, then `Compact context`, `Clear memory`, `Open workspace`, `Delete agent`.

Problems
- Everyday choices and system grants live in one sheet with no grouping or order of importance.
- "Enforced by the harness, not the prompt" is a sentence for developers.
- The file list exposes internal file names and tool-output files.
- Memory, working mode and file access are three different questions ("What does it remember?", "How much may it do?", "What may it read?") and should read that way.
- `Open workspace` goes to the Files tab, but the label says another product word.

### 7. Terminal — 5/5
What is on screen: `New shell`, `Open browser`, `SESSION`, `s2 · interactive · running`, `cwd /home/smar`, `Ctrl-C`, `Kill`, `Hand back to agent`, `Stop all`, `Type a command…` + `Send`, a key row (`Esc`, `Tab`, `Ctrl`, `Alt`, `↑ ↓ ← →`, `|`), a status line ("running · you in control · Waiting for output"), a notice about the xterm view, "No output yet.", `Copy log`, `Share log`, `APPROVALS`.

Problems
- Every label is a terminal word: shell, session id `s2`, `interactive`, `cwd`, `Ctrl-C`, `Kill`, "you in control".
- The status line and the xterm notice are internal notes about the viewer, not about the task.
- "No output yet." while the session log has output is a real bug (engine `session.read` shape mismatch with the mobile `ReadResult`, tracked in `docs/DEVICE-QA.md` row 59). It makes the screen look dead.
- The key row takes a lot of space and is meaningless to a consumer who arrived here by accident.
- The tab is in the main bar for everyone.

### 8. Browser — 4/5
What is on screen: `Browser` / `In-app browser`, address field, `Open`, `Back`, `Reload`, `Close`, `Upload`, `No page is open.` banner, a second card `No page open / Enter an address above to open a page.`, `Downloads` ("No downloads yet." / "Files you download in the browser are staged here."), `Browser data` ("Clear…" / "Nothing is staged; cookies and cache are still cleared."), `UPLOAD APPROVALS`.

Problems
- Two empty states say the same thing back to back.
- "staged" is warehouse jargon. "Nothing is staged; cookies and cache are still cleared." reads like a contradiction.
- `Close` is outlined like a primary action, while `Open` is a quiet button; the emphasis is wrong.
- Upload approval copy sends people to another tab ("Approve it in Terminal → Approvals").

### 9. Reminders & jobs — 3/5
What is on screen: `Reminders & jobs`, `0 reminders · 0 daily jobs`, an info card about Android background limits, two empty states that tell the user to type a chat sentence, and an edit sheet using `Time (24h)`.

Problems
- "Daily jobs run in the background when Android allows it…" is an implementation apology, not a promise. It should be one plain sentence ("Daily routines run while your phone is awake and may be delayed when it sleeps.").
- Users must learn that the only way to add a reminder is to ask a helper in chat. There is no path on the page that opens a chat with an example.
- `Time (24h)` assumes 24-hour clocks.

### 10. Settings — 5/5 (biggest issue)
What is on screen: about 18 sections in one long scroll, roughly 60 controls. It mixes:
- Everyday things: sound, `Response length`, `Appearance`, `Energy` colors, `Default agent`.
- Agent permissions: `Agents can write to workspace`, `Confirm before an agent saves`, per-agent `Shell access`.
- Linux engine internals: `Terminal & browser`, `Browser automation`, `Keep browser profile`, `Engine update prompts`, `Shell sessions`, `Storage budget`, `Engine settings` (`2 setting(s) differ from the engine`, `this app On · engine Off`, `this app 2 · engine 4`, `Engine 0.1.0 · epoch f12ea1af-581`, `Send to engine`), `Engine release` (`Connected` / `Release feed` / `Not configured`), `Storage` (Linux environment, Packs, Home files, Caches, Logs, Audit, Inbox, Outbox, Downloads and temp), `Diagnostics` (`Protocol v1`, `Epoch 29def841-…`, `Last audit rootfs.provision · Started the Linux environment setup`), `Approvals`, `Permission audit`.
- AI plumbing: `Provider`, `Endpoint`, `Model`, `Parameters` (`temp 0.7 · 8192 tok`), `Effective` (`nvidia · integrate.api.nvidia.com · qwen/qwen4-35b-a3b · max_tokens · output 8192 · standard · sampling set`), `API keys`, `Agent models` (six raw model ids), `Tool servers (MCP)`.
- Data: `Export backup / Share JSON file`, `Export redacted backup`, `Import backup / Replace current data`, `Share diagnostics / Counts and errors`.

Problems
- No priority. A user who wants dark mode scrolls past engine epochs and storage budgets.
- Engine terms leak into ordinary screens: `epoch`, `protocol`, `rootfs`, `MCP`, `tokens`, `JSON`, `secure store`, `harness`.
- Raw model ids (`qwen/qwen4-35b-a3b`) and raw URLs (`integrate.api.nvidia.com`) are shown as preferred values.
- The Settings row `Workspace` → `Files and storage` jumps to another tab.
- The profile line "Small Harness · local-first" explains the product to its own user.

### 11. Settings sheets — 4–5/5
- Provider: "Which OpenAI-compatible endpoint agents talk to." Lists providers with raw model ids and "key set". No hint about which one to pick, cost, or why.
- Endpoint: "Must expose an OpenAI-compatible `/chat/completions`. For Ollama on a computer, use its LAN address." This is API documentation in a phone sheet.
- Model: "Used by new conversations and agents without an override." Then 10 ids such as `nvidia/nemotron-3.5-super-vl-120b-a12b` and `meta/llama-3.1-70b-instruct`, then "Add a custom model id".
- Parameters: "Defaults for every request. Per-agent models override the model only." `Temperature`, `Top P`, `Max tokens` with no explanation.
- API keys: good short note ("Stored in the device secure store…"). Rows use `Not set`, `Not required`, `Saved · ends in FX4c`.
- Tool servers (MCP): four servers with URLs, "on", tool counts, and a raw error: "MCP server mcp.glc-rag.hu returned HTTP 401. It may need sign-in (OAuth/API key) in Settings." No plain "Sign in" action, no plain name for the job each server does.
- Default agent: "Which agent a fresh launch should surface first." "Surface first" is odd; should be "Which helper opens first".

### 12. Other sheets
- New file: described in Workspace above.
- Permission audit: mostly plain; "MCP access changes and agent updates made by agents" is the only hard line.

## Top findings (ranked)

| # | Severity | Finding | Where |
|---|---|---|---|
| F1 | Critical | Settings is an ungrouped 18-section list; everyday controls are buried under engine internals | Settings |
| F2 | Critical | Engineer language is the default: agent, spec, workspace, session, shell, engine, rootfs, MCP, provider, endpoint, epoch, tokens | All screens |
| F3 | High | Power surfaces (Terminal, Browser) sit in the main tab bar | Terminal, Tabs |
| F4 | High | File details are unreadable: values become right-aligned "key: value \| key: value" blobs; long titles are cut | File detail |
| F5 | High | The helper sheet mixes memory, working mode, and file grants in one long list | Agent sheet |
| F6 | Medium-High | Machine text leaks to the person: raw markdown, `TOOL ACTIVITY`, paths, `×2`, tool-output files, raw sizes | Chat, Home, Files |
| F7 | Medium | Duplicate or contradictory states: two "no page open" blocks; "No output yet." with real output; "Nothing is staged; cookies and cache are still cleared." | Browser, Terminal |
| F8 | Medium | "Live" vs "Demo" is a chip with no explanation and no guided setup path | Home |
| F9 | Low | Formatting defects: `8427.8 KB`, `BOOKKEEPER · BOOKKEEPER — 6`, `0 reminders` on an empty state, model ids and URLs as raw text | Files, Jobs, Settings |

## What the redesign must keep

Every capability seen above stays. The change is where it lives, what it is called, and how much of it a person sees before asking for it:

- 5 tabs of features → 4 tabs (Home, Create, Files, Settings); Terminal, Browser, engine, tools, diagnostics, backups live in Settings → Advanced.
- Every switch, action, sheet, and value still exists and still works the same way. See `REDESIGN-PLAN.md` for the parity checklist.
