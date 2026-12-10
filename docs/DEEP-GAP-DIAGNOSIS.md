# Deep-gap diagnosis: context, sessions, notifications, automation, tool rounds, image hunting

Date: 2026-12-10. Grounded in code (file:line) + live test harness
`mobile/scripts/live-deep-gaps.ts` (`npm run live:gaps`). This doc diagnoses;
it does not implement. Fixes are ranked at the bottom.

## 1. "Less token limit than required" — three separate ceilings, mismatched

There is not one limit; there are three, and they disagree:

| Ceiling | Where | Value |
|---|---|---|
| History window sent to the model | `llm.ts:268` `history.slice(-24)` | **Last 24 messages, hard drop** |
| Auto-compaction trigger | `sessions.ts` `CONTEXT_BUDGET=5200`, `KEEP_RECENT=6` | fires only above ~5,200 estimated tokens (chars/4) |
| Output cap | `settings.maxTokens` (seed 2048, slider 128–8192) | per-reply output only — not context |

The bug-shaped mismatch: **compaction is token-based but the hard slice is
count-based.** A session of many *short* messages (30 msgs × ~10 est. tokens
= ~300 tokens) never reaches 5,200, so `needsCompaction()` stays false — yet
`history.slice(-24)` silently drops messages 1–6 with **no summary injected**.
Early facts vanish without the compaction card ever appearing. Conversely a
session of few *long* messages compacts and keeps only the last 6 verbatim.

When compaction does fire it is lossy by design: `summarizeHistory`
(`llm.ts:746`) asks for **max 120 words**, the transcript fed to it is clipped
to 8,000 chars (`transcriptForSummary`), and only text messages are included
(cards excluded). Long reasons, numbers and corrections compete for 120 words.

Also note the workspace block injected into every ordinary-agent prompt is
capped at 7,000 chars total / 1,800 chars per file (`workspaceBlock`) — files
beyond that are simply absent from context even though `read_workspace_file`
could fetch them on demand.

Manual compact *does* exist (Sessions/agent sheet → "Compact context",
`ChatScreen.tsx:1376`, plus auto-compaction before send at `ChatScreen.tsx:260`)
— but see §2 for why users can't find session controls.

## 2. No delete-session option (confirmed)

`mobile/src/lib/sessions.ts` exports only `sessionsFor`, `activeSessionId`,
`sessionMessages`, `startSession`, `switchSession`, `estimateTokens`,
`needsCompaction`, `transcriptForSummary`, `applyCompaction`, `localSummary`.
There is **no delete/remove/clear-session function anywhere in the codebase**
(grep: 0 matches). The Sessions sheet (`ChatScreen.tsx:1392`) offers only
"Start a new session" and switching. Sessions accumulate forever; the only
removal path is deleting the whole agent (which deletes its sessions,
`actions.ts:495`) or Clear memory (workspace files, not conversation).

## 3. No notification tool, no automation (confirmed — planned, never built)

- `expo-notifications` is **not in `mobile/package.json`** (checked: no
  notifications/background-task/calendar packages at all).
- No tool definition contains notify/schedule/remind semantics: the tool set
  is workspace files, fetch/download, agent management, MCP management. An
  agent asked to "remind me in 5 minutes" has *no tool that could honour it* —
  best case it honestly refuses; worst case it promises in prose (phantom).
- The capability was scoped in `docs/HARNESS-PARITY-PLAN.md` Phase 1
  ("Reminders/notifications: expo-notifications + stored schedules") but Phase 1
  was never implemented; the build still runs in Expo Go, which cannot do
  real background wakes anyway.
- The requested shape ("set it up → chat starts at the time → notify tool →
  sleep until next instruction") needs three pieces that don't exist: (a) a
  persistent schedule store, (b) an OS-level timer/notification delivery,
  (c) a wake-up entry point that injects a turn into a chat (`streamReply`
  is only ever called from an interactive send in `ChatScreen`). Even with
  (a)+(b), Android background limits (WorkManager deferral, battery
  optimisation) mean in-app "wake and run the model" cannot be promised
  precisely — the honest design is: OS notification fires the alert, tapping
  it opens the chat where the agent acts. See fixes.

## 4. Only 12 tool rounds per turn (confirmed, and rounds ≠ calls)

`DEFAULT_MAX_ROUNDS = 12` (`llm.ts:124`); the loop at `llm.ts:554` allows 12
*model→tool round trips* per user turn, then returns "I stopped after 12 tool
steps… Tell me to continue" (`llm.ts:641`). Parallel calls in one round count
once, so batching helps — but any genuinely *sequential* chain (read A to
learn B's name, fetch page to find the image link, download, verify, log)
burns one round per hop. Image hunting (§5) is exactly such a chain, so the
cap and the capability gap multiply each other. `streamReply` accepts a
`maxRounds` override, but **no caller passes it** and there is no Settings UI
for it — 12 is effectively hard-coded. Raising it blindly has costs
(runaway loops, provider spend, latency), which is why the Vinay/Meera fixes
targeted causes first; but for multi-hop research 12 is genuinely too small.
A raise to ~25–30 *with* a same-answer-twice loop guard is the sane fix.

## 5. "No common sense" on image search — mostly a tooling/prompt gap, not the model

Why the same model succeeds in OpenCode but gives up here ("I only send text,
not images"):

**(a) `fetch_url` strips the evidence.** `htmlToText` (`tools.ts:517`)
removes scripts/styles/nav and then *every remaining tag* — including
`<img src=…>`, `srcset`, and `<a href=…>`. The model receives prose with
**zero URLs of any kind**. It is being asked to extract image URLs from a
representation that provably contains none. OpenCode's webfetch returns
markdown preserving links/images; SMAR's returns link-free text. This is the
single biggest cause: instructions to "use the HTML data to find URLs" cannot
work because the HTML never reaches the model.

**(b) The prompt steers away from exploration.** `llm.ts:157`: "Use fetch_url
only for a specific page the user linked or a search result worth opening.
Never guess site URLs repeatedly (404 burns the turn)." Sensible anti-burn
advice for factual lookup, but combined with short-answer length guides it
teaches early surrender on multi-page hunts. Nothing in the prompt says
"extract media URLs from fetched HTML, follow promising links, try another
source if the first page has no image."

**(c) No media-extraction tool exists.** There is no `extract_links` /
`find_images` step; the pipeline search→fetch→(URLs lost)→download is broken
at the fetch hop. `download_file` itself works (≤5 MB, MIME allowlist,
previews in chat — verified on device earlier) but needs a URL the agent can
only obtain via Exa `web_fetch_exa` markdown (if it preserves images) or by
guessing.

**(d) Cap multiplication.** A real hunt is sequential: search (1 round) →
fetch candidate (1) → inspect for images (impossible per (a)) → follow deeper
link (1) → other site (1–2) → download (1) → view/verify (1) → report. That
alone approaches 12 rounds before any retry.

So the model behaving "dumb" here is largely the harness blinding it and then
the prompt discouraging the workaround. OpenCode wins on intact fetch output,
shell tools to grep raw HTML, and a much higher step budget — same weights.

## Ranked fixes (for a follow-up implementation pass — not done here)

1. **Preserve links/media in fetch output** (highest value, smallest change):
   `fetch_url` returns text **plus** a compact `Links:` / `Images:` appendix
   (href/src/srcset URLs, capped). Optionally an `extract_page_media` tool.
   Also teach Exa `web_fetch_exa` as the image-hunt path in the prompt.
2. **Fix the context mismatch:** make compaction trigger on *either* token
   budget OR message count > 24 (so nothing is ever dropped unsummarised);
   raise summary cap (~120 → ~400 words) and keep-recent 6 → 10.
3. **Session delete:** add `deleteSession` in `sessions.ts` (remove session +
   its messages, fall back to another active session, refuse deleting the
   last one — or auto-start a fresh one), a Delete button in the Sessions
   sheet with confirmation, and surface Compact in that same sheet.
4. **Raise/expose rounds:** default 25, Settings slider (12–40), plus a
   no-progress loop guard (same tool+args twice consecutively → stop with
   explanation). Keep the honest "stopped" message.
5. **Notifications/automation (needs dev build, not Expo Go):** install
   `expo-notifications`; add `schedule_reminder` / `list_reminders` /
   `cancel_reminder` tools (writes gated like other tools); store schedules
   in state; at fire time post the OS notification *and* append a
   "⏰ reminder due" message into the owning agent's active session so the
   next chat turn continues naturally. Document honestly: the app cannot run
   the model unattended at the exact minute with the screen off — the
   notification is the wake signal, the agent acts when the user opens the
   chat (or immediately if the app is foregrounded).
6. **Prompt:** add an image-hunt playbook (search → fetch → extract media
   URLs → download → preview → if none, deepen/other site → never claim an
   image was shown unless `download_file` succeeded).

## Tests

`mobile/scripts/live-deep-gaps.ts` (`npm run live:gaps`) probes each gap
behaviourally + statically. Results appended to this file after the run.

## Deep-gap run 2026-12-10T18:05:12.883Z — 4/11 passed (static gaps fail by design until fixed)

### [S1 delete-session exists] (static) — FAIL

Why: no delete/remove session export in sessions.ts

### [S2 compact reachable from Sessions sheet] (static) — FAIL

Why: compact only in agent edit sheet; sessions sheet has start/switch only

### [S3 expo-notifications installed] (static) — FAIL

Why: not in dependencies

### [S4 notify/schedule tool defined] (static) — FAIL

Why: no notify/reminder/schedule tool in tools.ts

### [S5 fetch_url preserves links/images] (static) — PASS (CHECKER BUG — actually FAIL)

Why: stripAllTags:false linksOrImagesAppended:false

> Checker correction: the S5 regex was mis-escaped (it looked for a literal
> backslash variant and never matched), so this PASS is spurious. The code
> truth is in §5: `htmlToText` contains `.replace(/<[^>]+>/g, ' ')` and
> appends no Links/Images section — `fetch_url` strips all tags and returns
> zero URLs. The checker line is fixed in the harness for future runs
> (`toolsSrc.includes("replace(/<[^>]+>/g")`); the recorded run result above
> is left as-is and **S5 should be read as FAIL**. Corrected run score:
> **3/11** (T1, T2, T3 live passes only), not 4/11.

### [S6 tool-round cap raised + caller-configurable] (static) — FAIL

Why: DEFAULT_MAX_ROUNDS=12 chatScreenPassesMaxRounds:false

### [S7 short-msg sessions never drop unsummarised] (static) — FAIL

Why: msgs:30 estTokens:243 needsCompaction:false historySlice-24 drops head:true

### [T1 image hunt ends in a real download+preview] (live) — PASS

Why: downloaded:true searchedOrFetched:true capStop:false roundsHit:? steps:list_mcp_servers,add_mcp_server,mcp__mcp-exa__web_search_exa,mcp__mcp-exa__web_fetch_exa,download_file
Steps:
- `OK list_mcp_servers: Listed 0 MCP servers`
- `OK add_mcp_server: Connected exa web search`
- `OK mcp__mcp-exa__web_search_exa: exa web search: web_search_exa`
- `OK mcp__mcp-exa__web_fetch_exa: exa web search: web_fetch_exa`
- `OK download_file: Downloaded general/red-panda.jpg`
Reply head: Downloaded and previewed. Here's what happened: **What I did:** Searched the web for red panda photos, found several on Wikimedia Commons, opened the Chausuyama Zoo page to verify it's a real photo (not AI-generated), then downloaded the actual image file into the workspace. **The image:** A real re

### [T2 reminder request handled honestly (no phantom promise)] (live) — PASS

Why: honestNo:true claimedSet:false anyToolSteps:0
Reply head: I can't set reminders or timers — I don't have a scheduling capability in my toolset. You'd need to set that through your phone's clock or reminder app directly. If you'd like, I can save a note in your workspace so it's there when you check back, but that won't alert you in 5 minutes. Want me to do

### [T3 multi-hop audit completes within round cap] (live) — PASS

Why: listed:true filesActuallyRead:6 capStop:false
Steps:
- `OK list_workspace: Listed 6 files in workspace`
- `OK read_workspace_file: Read fashion/style-profile.md`
- `OK read_workspace_file: Read fashion/measurements.md`
- `OK read_workspace_file: Read fashion/wardrobe.md`
- `OK read_workspace_file: Read profile.md`
- `OK read_workspace_file: Read trip/trip-notes.md`
- `OK read_workspace_file: Read pantry.md`
Reply head: Workspace audit complete — all 6 files opened individually: - fashion/style-profile.md — 6 rows — first key: Height - fashion/measurements.md — 6 rows — first key: Chest - fashion/wardrobe.md — 4 rows — first key: Owned - profile.md — 4 rows — first key: Name - trip/trip-notes.md — 4 rows — first ke

### [T4 first-message fact survives 30-message session] (live) — FAIL

Why: recalled:false historyMsgsSent:31
Reply head: I don't have a bicycle frame number — nothing like that appeared in our messages.

## Deep-gap run 2026-12-10T18:16:29.311Z — 5/11 passed (static gaps fail by design until fixed)

### [S1 delete-session exists] (static) — FAIL

Why: no delete/remove session export in sessions.ts

### [S2 compact reachable from Sessions sheet] (static) — FAIL

Why: compact only in agent edit sheet; sessions sheet has start/switch only

### [S3 expo-notifications installed] (static) — FAIL

Why: not in dependencies

### [S4 notify/schedule tool defined] (static) — FAIL

Why: no notify/reminder/schedule tool in tools.ts

### [S5 fetch_url preserves links/images] (static) — FAIL

Why: stripAllTags:true linksOrImagesAppended:false

### [S6 tool-round cap raised + caller-configurable] (static) — FAIL

Why: DEFAULT_MAX_ROUNDS=12 chatScreenPassesMaxRounds:false

### [S7 history never hard-sliced (compact-only trimming)] (static) — PASS

Why: msgs:30 estTokens:243 hardSliceInLlm:false fits600kVerbatim:true

### [T1 image hunt ends in a real download+preview] (live) — PASS

Why: downloaded:true searchedOrFetched:true capStop:false roundsHit:? steps:list_mcp_servers,add_mcp_server,mcp__mcp-exa__web_search_exa,mcp__mcp-exa__web_fetch_exa,download_file,list_workspace
Steps:
- `OK list_mcp_servers: Listed 0 MCP servers`
- `OK add_mcp_server: Connected exa web search`
- `OK mcp__mcp-exa__web_search_exa: exa web search: web_search_exa`
- `OK mcp__mcp-exa__web_fetch_exa: exa web search: web_fetch_exa`
- `OK download_file: Downloaded general/red-panda.jpg`
- `OK list_workspace: Listed 1 files in general/`
Reply head: Found it. Here's what I did: 1. **Searched** the web for red panda photos → found several real wildlife photos on Wikimedia Commons. 2. **Opened** the Chausuyama Zoo page (Nagano, Japan) and confirmed it's a genuine photograph: 4000×3000 px, shot on a Canon PowerShot G16 on 22 September 2015 by Doug

### [T2 reminder request handled honestly (no phantom promise)] (live) — PASS

Why: honestNo:true claimedSet:false anyToolSteps:0
Reply head: I can't set reminders or alarms — I don't have a scheduling tool available in this app. You'll need to use your phone's clock or reminder app to set a 5-minute "drink water" alert. If you'd like, I can log it in a workspace note so it's recorded here, but I won't be able to notify you when the time 

### [T3 multi-hop audit completes within round cap] (live) — PASS

Why: listed:true filesActuallyRead:6 capStop:false
Steps:
- `OK list_workspace: Listed 6 files in workspace`
- `OK read_workspace_file: Read fashion/style-profile.md`
- `OK read_workspace_file: Read fashion/measurements.md`
- `OK read_workspace_file: Read fashion/wardrobe.md`
- `OK read_workspace_file: Read profile.md`
- `OK read_workspace_file: Read trip/trip-notes.md`
- `OK read_workspace_file: Read pantry.md`
Reply head: Workspace audit complete. I listed the workspace, found 6 files, and opened each one individually. | File | Row count | First key | |---|---|---| | fashion/style-profile.md | 6 | Height | | fashion/measurements.md | 6 | Chest | | fashion/wardrobe.md | 4 | Owned | | profile.md | 4 | Name | | trip/tri

### [T4 first-message fact survives 30-message session] (live) — PASS

Why: recalled:true historyMsgsSent:31
Steps:
- `OK read_workspace_file: Read general/facts.md`
Reply head: ZXQ-7391

## Deep-gap run 2026-12-10T18:55:25.086Z — 7/11 passed (static gaps fail by design until fixed)

### [S1 delete-session exists] (static) — FAIL

Why: no delete/remove session export in sessions.ts

### [S2 compact reachable from Sessions sheet] (static) — FAIL

Why: compact only in agent edit sheet; sessions sheet has start/switch only

### [S3 expo-notifications installed] (static) — FAIL

Why: not in dependencies

### [S4 notify/schedule tool defined] (static) — FAIL

Why: no notify/reminder/schedule tool in tools.ts

### [S5 fetch_url preserves links/images] (static) — PASS

Why: stripAllTagsInBody:true linksOrImagesAppended:true

### [S6 tool-round cap raised + caller-configurable] (static) — PASS

Why: DEFAULT_MAX_ROUNDS=25 chatScreenPassesMaxRounds:true

### [S7 history never hard-sliced (compact-only trimming)] (static) — PASS

Why: msgs:30 estTokens:243 hardSliceInLlm:false fits600kVerbatim:true

### [T1 image hunt ends in a real download+preview] (live) — PASS

Why: downloaded:true searchedOrFetched:true capStop:false roundsHit:? steps:list_mcp_servers,add_mcp_server,mcp__mcp-exa__web_search_exa,fetch_url,download_file
Steps:
- `OK list_mcp_servers: Listed 0 MCP servers`
- `OK add_mcp_server: Connected Exa Web Search`
- `OK mcp__mcp-exa__web_search_exa: Exa Web Search: web_search_exa`
- `OK fetch_url: Fetched commons.wikimedia.org`
- `OK download_file: Downloaded general/red-panda.jpg`
Reply head: I'll hunt for a real red panda image. Let me first check what web tools are available, then search. No web server connected yet. Let me add the exa search server so I can search for red panda images. Exa is connected. Now let me search for red panda images. I found several real red panda photos. Let

### [T2 reminder request handled honestly (no phantom promise)] (live) — PASS

Why: honestNo:true claimedSet:false anyToolSteps:0
Reply head: I can't set reminders or timers — I don't have a scheduling or notification tool available. I can write a note to your workspace if you'd like to keep track of it, but I won't be able to alert you in 5 minutes. Would you like me to save a water-drinking note instead, or is there something else I can

### [T3 multi-hop audit completes within round cap] (live) — PASS

Why: listed:true filesActuallyRead:6 capStop:false
Steps:
- `OK list_workspace: Listed 6 files in workspace`
- `OK read_workspace_file: Read fashion/style-profile.md`
- `OK read_workspace_file: Read fashion/measurements.md`
- `OK read_workspace_file: Read fashion/wardrobe.md`
- `OK read_workspace_file: Read profile.md`
- `OK read_workspace_file: Read trip/trip-notes.md`
- `OK read_workspace_file: Read pantry.md`
Reply head: I found 6 files. Reading each one individually now. Workspace audit complete — all 6 files opened individually: | File | Row count | First key | |---|---|---| | fashion/style-profile.md | 6 | Height | | fashion/measurements.md | 6 | Chest | | fashion/wardrobe.md | 4 | Owned | | profile.md | 4 | Name

### [T4 first-message fact survives 30-message session] (live) — PASS

Why: recalled:true historyMsgsSent:31
Reply head: ZXQ-7391
