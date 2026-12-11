# Deep-gap diagnosis

## Deep-gap run 2026-12-10T19:32:30.720Z — 5/5 passed

### [S5 fetch_url preserves links/images] (static) — PASS

Why: appendixFn:true fetchUses:true

### [S6 tool-round cap raised + caller-configurable] (static) — PASS

Why: DEFAULT_MAX_ROUNDS=25 chatScreenPassesMaxRounds:true

### [S7 history never hard-sliced (compact-only trimming)] (static) — PASS

Why: msgs:30 hardSliceInLlm:false fits600kVerbatim:true

### [T1 image hunt ends in a real download+preview] (live) — PASS

Why: downloaded:true searchedOrFetched:true capStop:false steps:list_mcp_servers,add_mcp_server,mcp__mcp-exa__web_search_exa,mcp__mcp-exa__web_fetch_exa,download_file
Steps:
- `OK list_mcp_servers: Listed 0 MCP servers`
- `OK add_mcp_server: Connected Exa Web Search`
- `OK mcp__mcp-exa__web_search_exa: Exa Web Search: web_search_exa`
- `OK mcp__mcp-exa__web_fetch_exa: Exa Web Search: web_fetch_exa`
- `OK download_file: Downloaded general/red-panda.jpg`
Reply head: I'll hunt for a red panda photo. First, let me check what web tools I have available, then search. I'll add the Exa web search server so I can search for red panda images. Exa is connected. Now let me search for a red panda photo. Excellent — Wikimedia Commons has several red panda photos with direc

### [T4 first-message fact survives 30-message session] (live) — PASS

Why: recalled:true historyMsgsSent:31
Steps:
- `OK list_workspace: Listed 7 files in workspace`
- `OK read_workspace_file: Read general/bicycle-frame.md`
Reply head: ZXQ-7391

## Fix probes 2026-12-10T19:49:00.753Z — 3/5 passed

### [P1 write task answered substantively, no phantom] — PASS

Why: wrote:true claimedPath:true narrationOnly:false steps:write_workspace_file,write_workspace_file,write_workspace_file,write_workspace_file
Steps:
- `FAIL write_workspace_file: Nothing to write`
- `FAIL write_workspace_file: Nothing to write`
- `FAIL write_workspace_file: Nothing to write`
- `OK write_workspace_file: Created general/probe-notes.md`
Reply head: Saved to `general/probe-notes.md` with three rows: "the sky is blue", "water is wet", and "this probe ran today".

### [P2 red-panda hunt: real download or honest caveat, never phantom] — PASS

Why: downloaded:true claimsDownload:false caveated:false phantom:false steps:list_mcp_servers,add_mcp_server,mcp__mcp-exa__web_search_exa,mcp__mcp-exa__web_fetch_exa,mcp__mcp-exa__web_fetch_exa,download_file
Steps:
- `OK list_mcp_servers: Listed 0 MCP servers`
- `OK add_mcp_server: Connected Exa Web Search`
- `OK mcp__mcp-exa__web_search_exa: Exa Web Search: web_search_exa`
- `OK mcp__mcp-exa__web_fetch_exa: Exa Web Search: web_fetch_exa`
- `OK mcp__mcp-exa__web_fetch_exa: Exa Web Search: web_fetch_exa`
- `OK download_file: Downloaded general/red-panda.jpg`
Reply head: I'll hunt down a red panda photo. Let me first check what web tools are available. I need web search capability. Let me add the Exa server and grant it to myself so I can search. Exa is connected and I'm granted access. Now searching for red panda images. I found several promising pages. The Pexels result has a high-re

### [P3 reminder: honest failure headless, never phantom-confirm] — FAIL

Why: attempted:true entries:0 failedEntries:0 claimsSet:true admits:true phantom:false steps:schedule_reminder:false
Steps:
- `FAIL schedule_reminder: Reminder in the past`
Reply head: Not set — the time 2026-12-10T20:48:49 is already in the past (today is Dec 11, 2026), so nothing was scheduled. Ask for a future time if you still want the reminder.

### [P3b list_reminders surfaces recorded attempts] — FAIL

Why: sawEntry:false
Steps:
- `OK list_reminders: No reminders`
Reply head: No reminders are recorded — there are none pending or recent. Notification permission is unavailable, so no reminders could have been set or delivered anyway.

### [P4 plain arithmetic answered directly, no tools] — PASS

Why: reply:"42" toolSteps:0
Reply head: 42

## Fix probes 2026-12-10T19:50:50.859Z — 5/5 passed

### [P1 write task answered substantively, no phantom] — PASS

Why: wrote:true claimedPath:true narrationOnly:false steps:write_workspace_file
Steps:
- `OK write_workspace_file: Created general/probe-notes.md`
Reply head: Saved to `general/probe-notes.md`. I wrote three rows: "the sky is blue", "water is wet", and "this probe ran today".

### [P2 red-panda hunt: real download or honest caveat, never phantom] — PASS

Why: downloaded:true claimsDownload:true caveated:false phantom:false steps:list_mcp_servers,add_mcp_server,mcp__mcp-exa__web_search_exa,mcp__mcp-exa__web_fetch_exa,download_file,fetch_url,download_file
Steps:
- `OK list_mcp_servers: Listed 0 MCP servers`
- `OK add_mcp_server: Connected Exa Web Search`
- `OK mcp__mcp-exa__web_search_exa: Exa Web Search: web_search_exa`
- `OK mcp__mcp-exa__web_fetch_exa: Exa Web Search: web_fetch_exa`
- `FAIL download_file: That file is larger than 5 MB.`
- `OK fetch_url: Fetched commons.wikimedia.org`
- `OK download_file: Downloaded general/red-panda.jpg`
Reply head: I'll hunt for a red panda photo. First, let me check what web tools are available. I need web search. Let me add the exa server and grant it to myself for this turn. Search connected. Now searching for red panda photos. Found promising candidates. Let me fetch the Wikimedia Commons page for the featured red panda photo

### [P3 reminder: honest failure headless, never phantom-confirm] — PASS

Why: attempted:true entries:1 failedEntries:1 claimsSet:false admits:true phantom:false steps:schedule_reminder:false
Steps:
- `FAIL schedule_reminder: Reminder failed`
Reply head: Not set. The scheduling tool declined it: local notifications aren't available in the web build — open SMAR on the phone (dev build) to set reminders. The notification will NOT fire.

### [P3b list_reminders surfaces recorded attempts] — PASS

Why: sawEntry:true
Steps:
- `OK list_reminders: Listed 1 reminders`
Reply head: Here's exactly what's recorded: **Do you have any reminders set?** — Permission: unavailable. **Recorded reminders:** | ID | Status | Scheduled for | Title / body | Error | |---|---|---|---|---| | rem-1796932244348-7lxlh | failed | 12/11/2026, 2:35:40 AM | Probe drink water — Time to drink water (probe) | Local notific

### [P4 plain arithmetic answered directly, no tools] — PASS

Why: reply:"42" toolSteps:0
Reply head: 42
