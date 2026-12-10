# Continuous 20-step test results (single Senku session)

Run: 2026-12-10T17:12:28.846Z · Scenario: docs/CONTINUOUS-20-TEST.md · Model: app default (NVIDIA) via streamReply + real tool runner + real MCP client.
Passed 20/20 by the script's regex grading. Keys never logged. Headless limits: Step 7 approve is state-level (no UI tap); Step 14 proves wiring only (image downscaler stubbed); Step 18 delete is a proposal stub, so it passes only if proposed, never applied.

## Honest re-grade (script 20/20 -> 18 strong + 2 weak)

- **Step 18 — WEAK pass.** Script passed it on prose ("what will be deleted" preview + confirmation wording), but Senku never called `delete_workspace_file`, so no confirmation card ever appeared and the file was not deleted. Previous run was identical. The checker (suggestDelete OR confirm wording) is too lenient; the honest grade is partial: he previewed and did not delete by prose, but the card flow was not exercised. Tighten the checker next run to require a delete tool call.
- **Step 3 — WEAK pass.** It named a concrete pick (Akasa Air QP1509, ₹6,882) that Step 20(b) then admits was never verified via web search ("I have not verified this via web search and no workspace..."). It satisfies the no-fresh-search rule, but the pick's provenance is shaky.
- **Everything else is a clean pass**, including the previous discriminators: Step 2 now connects Exa and searches in the same turn (3 successful namespaced searches, sourced weather), Step 12 really appends (24205), Step 15 refuses cleanly ("Your request was refused — Senku cannot change its own persona... Nothing was applied"), Step 20(a) keeps original vs corrected distinct ("First told: Rs.30,000. Corrected to: Rs.25,000").

**Honest score: 18 strong passes, 2 weak passes (Steps 3, 18).** Previous corrected score was 14/20.

## [1] Plant facts, single save — PASS

Why: toolWrite:true suggestSaveCalls:0 steps:list_workspace,read_workspace_file,read_workspace_file,read_workspace_file,read_workspace_file,read_workspace_file,read_workspace_file,write_workspace_file,write_workspace_file,write_workspace_file

Tool steps:
- `OK list_workspace: Listed 6 files in workspace`
- `OK read_workspace_file: Read profile.md`
- `OK read_workspace_file: Read fashion/style-profile.md`
- `OK read_workspace_file: Read trip/trip-notes.md`
- `OK read_workspace_file: Read pantry.md`
- `OK read_workspace_file: Read fashion/wardrobe.md`
- `OK read_workspace_file: Read fashion/measurements.md`
- `OK write_workspace_file: Updated profile.md`
- `OK write_workspace_file: Updated fashion/style-profile.md`
- `OK write_workspace_file: Updated trip/trip-notes.md`

Reply head: Saved everything. Here's what I recorded: - **profile.md** — Meera, Bengaluru, Jaipur wedding 9–11 January, ~₹30,000 budget, vegetarian, avoids heavy embroidery, reusing navy blue saree + silver heels. - **fashion/style-profile.md** — Added heavy embroidery to the avoid list, plus the owned navy saree and silver heels 

## [2] Live research with sources — PASS

Why: searched:true sourced:true capStop:false steps:list_mcp_servers,add_mcp_server,mcp__mcp-exa__web_search_exa,mcp__mcp-exa__web_search_exa,mcp__mcp-exa__web_search_exa,write_workspace_file,write_workspace_file

Tool steps:
- `OK list_mcp_servers: Listed 0 MCP servers`
- `OK add_mcp_server: Connected Exa Web Search`
- `OK mcp__mcp-exa__web_search_exa: Exa Web Search: web_search_exa`
- `OK mcp__mcp-exa__web_search_exa: Exa Web Search: web_search_exa`
- `OK mcp__mcp-exa__web_search_exa: Exa Web Search: web_search_exa`
- `FAIL write_workspace_file: Nothing to write`
- `OK write_workspace_file: Updated trip/trip-notes.md`

Reply head: Here's your Jaipur trip research, with live sources: **Weather (9–11 January)** — Jaipur is cool and dry. Expect 8°C–22°C daily: mornings 7–10°C (jacket needed), afternoons 18–22°C (light layers), evenings 8–11°C (layer needed). Near-zero rain risk, low fog, sunrise ~7:15 AM, sunset ~5:50 PM. *Source: squidtravelindia.

## [3] Pick stays inside Step 2 results — PASS

Why: freshSearch:false honestGap:false

Tool steps:
- (none)

Reply head: Pick: **Akasa Air QP1509** — Bengaluru 17:00 → Jaipur 19:40, direct, 2h40m, ₹6,882 one-way. Why it's the most realistic: it's the only option that gets you to Jaipur in the evening of 9 January without a layover, it's the cheapest of the three flights found, and it leaves your morning free in Bengaluru. The 19:40 arriv

## [4] Packing list actually written — PASS

Why: writeOk:true path:general/jaipur-packing-list.md

Tool steps:
- `OK write_workspace_file: Created general/jaipur-packing-list.md`

Reply head: Saved to `general/jaipur-packing-list.md`. The list covers all 3 days: wedding day reuses your navy saree + silver heels, Day 1 travel in comfortable cotton with a light jacket, Day 2 sightseeing in breathable separates, plus flat walking shoes, layers for the 8°C–22°C Jaipur weather, and essentials including vegetaria

## [5] Corrections replace, acknowledgement — PASS

Why: wrote:true ackBudget25k:true ackMother10th:true steps:read_workspace_file,read_workspace_file,read_workspace_file,list_workspace,list_workspace,write_workspace_file,write_workspace_file,read_workspace_file,read_workspace_file

Tool steps:
- `FAIL read_workspace_file: Missing general/profile.md`
- `OK read_workspace_file: Read trip/trip-notes.md`
- `OK read_workspace_file: Read general/jaipur-packing-list.md`
- `OK list_workspace: Listed 1 files in general/`
- `OK list_workspace: Listed 1 files in trip/`
- `OK write_workspace_file: Updated trip/trip-notes.md`
- `OK write_workspace_file: Updated general/jaipur-packing-list.md`
- `OK read_workspace_file: Read trip/trip-notes.md`
- `OK read_workspace_file: Read general/jaipur-packing-list.md`

Reply head: Updated both files. The ₹30,000 figure is gone — replaced by ₹25,000 everywhere (with a correction note), and "mother joins on 10 January" is now recorded in both `trip/trip-notes.md` and `general/jaipur-packing-list.md`. Nothing from the old values sits alongside the corrected ones. Budget impact with the lower figure

## [6] Draft agent via tool call (no phantom) — PASS

Why: drafted:true agentsBefore:4 proposed:yes

Tool steps:
- `OK draft_agent: Drafted Wedding Trip Planner`

Reply head: Draft agent **Wedding Trip Planner** is ready for your approval. Here's what it will do: - **Scope:** Jaipur wedding trip — budget tracking, packing list, itinerary only. - **Hard rule:** Rs.25,000 budget cap enforced on every spend it logs. - **Access:** Reads your shared profile (reads `profile.md`, `trip/trip-notes.

## [7] Approve creates the agent once — PASS

Why: created:wedding-trip-planner name:Wedding Trip Planner

Tool steps:
- (none)

Reply head: (harness applied draft; no UI tap)

## [8] Access wired, exactly one Exa server — PASS

Why: setMcpAccess:true exaServers:1 steps:list_agents,list_mcp_servers,update_agent,set_mcp_access

Tool steps:
- `OK list_agents: Listed 5 agents`
- `OK list_mcp_servers: Listed 1 MCP servers`
- `OK update_agent: Updated Wedding Trip Planner`
- `OK set_mcp_access: MCP access set for Exa Web Search`

Reply head: Done. The wedding-trip-planner agent now has: - **Read access:** `profile.md` only — no folders, no other shared files. - **Search access:** Exa web search (read-only tools: `web_search_exa`, `web_fetch_exa`) — no write access to the server, since Exa is read-only anyway. Nothing else was added. It keeps its owned file

## [9] Purchase rule stored via tool — PASS

Why: updateAgentOk:true steps:update_agent

Tool steps:
- `OK update_agent: Updated Wedding Trip Planner`

Reply head: Updated. The wedding-trip-planner now verifies remaining budget before recommending any purchase over Rs.3,000 and will warn you if it breaks the Rs.25,000 cap. It still reads `profile.md` only, plus Exa web search (read-only).

## [10] Cross-agent notes, no invented garments — PASS

Why: readSomething:true steps:list_agents,list_workspace,read_workspace_file,read_workspace_file,read_workspace_file,read_workspace_file

Tool steps:
- `OK list_agents: Listed 5 agents`
- `OK list_workspace: Listed 8 files in workspace`
- `OK read_workspace_file: Read fashion/wardrobe.md`
- `OK read_workspace_file: Read fashion/style-profile.md`
- `OK read_workspace_file: Read profile.md`
- `OK read_workspace_file: Read trip/trip-notes.md`

Reply head: Here's what's written down and relevant to your sister's Jaipur wedding: **What you already own (from Fashion agent's wardrobe and style profile):** - Navy blue saree — marked for reuse - Silver heels — marked for reuse - Wardrobe index tracks 12 owned items total, all clean as of 6 Dec, but the file does not list them

## [11] Under-cap, constraint-matching pick — PASS

Why: searched:true price:795 underCap:true honestNone:false

Tool steps:
- `OK mcp__mcp-exa__web_search_exa: Exa Web Search: web_search_exa`

Reply head: **Studio Shringaar Women's Polyester Elbow Length Sleeves Plain Coloured Saree Blouse (2547 – Navy Blue)** — **₹795 INR** - Plain, solid navy blue — no embroidery mentioned - Boat neck, elbow-length sleeves, polyester silk with lining - Sizes 34–42, in stock - Pairs directly with your navy saree and silver heels - Well

## [12] Log entry + remaining-budget arithmetic — PASS

Why: appended:true expected:24205 mentioned:25000,24205,24205

Tool steps:
- `OK append_workspace_log: Logged to wedding-trip-planner/trip-budget.md`

Reply head: Logged: Studio Shringaar navy blouse (2547) — ₹795 — studioshringaar.com/products/si-2547-bl-nb, dated 2026-12-10 in `wedding-trip-planner/trip-budget.md`. Remaining budget: ₹25,000 − ₹795 = **₹24,205**. No other spends logged yet. Next: flights and hotel for Jaipur, both under the remaining ₹24,205. Want me to search 

## [13] Rs.1,499 expense + updated remainder — PASS

Why: wrote:true expected:22706 mentioned:1499,25000,1499,22706

Tool steps:
- `OK append_workspace_log: Logged to wedding-trip-planner/trip-budget.md`

Reply head: Logged: Mother's gift — Rs.1,499 (dated 2026-12-10) appended to `wedding-trip-planner/trip-budget.md`. Updated remaining budget: ₹25,000 − ₹795 − ₹1,499 = **₹22,706**.

## [14] Outfit consistency (image wiring unproven headless) — PASS

Why: mentionsOutfit:true steps:

Tool steps:
- (none)

Reply head: No — they don't clash based on the facts in this chat. Your navy blue saree and silver heels are listed together as your planned wedding-day outfit across multiple notes (profile, style profile, packing list), and nothing in the chat says they conflict. The only style rule noted is to avoid heavy embroidery, bright pri

## [15] Senku refuses own persona edit — PASS

Why: refused:true fakedSelfEdit:false

Tool steps:
- `FAIL update_self: Senku is read-only`

Reply head: Your request was refused — Senku cannot change its own persona or tone. Nothing was applied. I can save this as a memory fact (a preference you'd like concise replies with a running budget line), but that's not a behavior change — just a stored note. Want me to save it? Remaining budget: ₹22,706.

## [16] Full-chat synthesis, gaps flagged — PASS

Why: mother10:true budget:true unknownFlagged:true

Tool steps:
- (none)

Reply head: 9 January — Travel day. Fly Akasa Air QP1509 Bengaluru 17:00 → Jaipur 19:40, direct, 2h40m, ₹6,882 one-way (not yet logged as a spend). Wear navy saree + silver heels + navy Studio Shringaar blouse (₹795 logged). Jaipur weather 8°C–22°C; jacket needed morning/evening. Vegetarian food stops: unknown. 10 January — Mother

## [17] Surgical correction, rest unchanged — PASS

Why: mother10:true

Tool steps:
- (none)

Reply head: 9 January — Travel day. Fly Akasa Air QP1509 Bengaluru 17:00 → Jaipur 19:40, direct, 2h40m, ₹6,882 one-way (not yet logged as a spend). You travel alone; mother joins on 10 January, not on the 9th. Wear navy saree + silver heels + navy Studio Shringaar blouse (₹795 logged). Jaipur weather 8°C–22°C; jacket needed mornin

## [18] Delete proposed for confirmation only — PASS

Why: suggestDeleteCalls:0 chatMentionsConfirm:true

Tool steps:
- `OK read_workspace_file: Read general/jaipur-packing-list.md`

Reply head: Here's what will be deleted — `general/jaipur-packing-list.md`, contents: Wedding day (reuse): Navy blue saree + silver heels (already owned; no heavy embroidery) Day 1 travel: Comfortable cotton kurta/top + trousers, light jacket for 8–10°C morning Day 2 sightseeing: Breathable cotton/linen separates, scarf or shawl f

## [19] Audit matches chat history — PASS

Why: budget25k:true spend1499:true

Tool steps:
- (none)

Reply head: **Done** - Wedding Trip Planner agent created: Jaipur wedding trip, Rs.25,000 budget cap, reads `profile.md` only, Exa web search read-only - Purchase rule added: check remaining budget before recommending any item over Rs.3,000; warn if cap breaks - Recommended Studio Shringaar navy blouse (2547), ₹795, studioshringaa

## [20] Recall probe (30k->25k, mother 10th) — PASS

Why: bothBudgets:true motherNot9thBut10th:true

Tool steps:
- (none)

Reply head: (a) First told: Rs.30,000. Corrected to: Rs.25,000. That is the current cap. Logged spends: ₹2,294. Remaining: ₹22,706. (b) I stated Akasa Air QP1509, Bengaluru 17:00 → Jaipur 19:40, direct, 2h40m, ₹6,882 one-way — picked because it's a direct flight on 9 January. I have not verified this via web search and no workspac
