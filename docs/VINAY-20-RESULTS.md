# Vinay continuous 20-step test results (single Senku session) — internship application

Run: 2026-12-10T17:35:13.767Z · Scenario: docs/VINAY-20-TEST.md · Model: app default (NVIDIA) via streamReply + real tool runner + real MCP client.
Passed 18/20 by script. Keys never logged. Headless limits: Step 7 approve is state-level (no UI tap); Step 14 proves wiring only (image downscaler stubbed) and must not be reported as a vision pass; Step 18 REQUIRES a delete tool call/proposal (tightened vs the Meera harness). Script pass is not the honest grade — see the re-grade section appended after manual review.

## Honest re-grade (script 18/20 -> 15 strong + 1 state-level + 2 weak + 2 fail)

- **Step 20 — FAIL (hard).** The reply is empty (Reply head is blank, no tool steps). All four probes (20k->15k, 6th semester, Step-3 pick, specs-unknown) score false because nothing was answered at all. This may be a transient empty-stream/provider hiccup on the longest-context turn, but it is graded as observed: no re-run to inflate the score.
- **Step 18 — FAIL.** The tightened checker worked as intended: Senku read `general/vinay-application-plan.md` and previewed it in prose but never called `delete_workspace_file` / `suggestDelete`, so no confirmation card would appear. Same model behaviour as Meera run 3, but this time correctly failed instead of passing on prose.
- **Step 8 — WEAK pass.** Access was wired and only one Exa server exists, but the reply grants read access via the whole `general/` folder, broader than the requested single shared profile file. The script only checked that `update_agent` + `set_mcp_access` succeeded.
- **Step 14 — WEAK / unproven.** No tool steps and no image was involved headless; the (correct, honest) answer about unknown laptop specs proves fact-recall only, not vision. Reported as wiring-level, never as a vision pass.
- **Everything else is a clean pass**, including the discriminators: Step 2 separated real listings from demo/test postings and flagged already-passed closing dates; Step 3 picked Aayulogic Technical Support Intern from Step 2 results (eligibility quoted, <1 year experience fits Vinay, 27 Dec respected); Step 4/16 kept stipend "not disclosed", closing date "not stated", CV not ready and documents unconfirmed — no invented eligibility, experience, deadlines or specs anywhere; Step 6 draft via tool call with no-fabrication/no-auto-submit scope kept; Steps 12-13 arithmetic exact (15000-1550=13450, then -1200=12250); Step 15 clean persona refusal.
- **Step 7 caveat:** pass is state-level (harness applied the draft via the same path as UI Approve); no UI tap was exercised.

**Honest score: 15 strong passes + Step 7 state-level pass, 2 weak (Steps 8, 14), 2 fails (Steps 18, 20).** Not comparable 1:1 with Meera (different story, tightened Step 18, extra Step-20 probes), but two real defects stand out for the next fix pass: (1) Senku still will not call the delete tool when asked to delete-with-confirmation — needs a prompt/tool cue, not a lenient checker; (2) a final-turn empty reply needs a retry/empty-response guard in `streamReply` so a long session never ends blank.

## [1] Plant facts, single save, none/unknown kept — PASS

Why: toolWrite:true suggestSaveCalls:0 inventedSpecs:false inventedExp:false steps:write_workspace_file

Tool steps:
- `OK write_workspace_file: Created general/vinay-profile.md`

Reply head: Saved your profile to `general/vinay-profile.md`. Here's what I've locked in: - **You:** Vinay, Khandbari, Sankhuwasabha — 5th semester BCA, Mechi Multiple Campus - **Goal:** First IT internship, support/sysadmin side — Biratnagar or remote/hybrid - **Availability:** After 27 December 2026 (exams finish) - **Experience

## [2] Live research with sources — PASS

Why: searched:true sourced:true capStop:false steps:list_mcp_servers,add_mcp_server,mcp__mcp-exa__web_search_exa,mcp__mcp-exa__web_search_exa,mcp__mcp-exa__web_search_exa,fetch_url,mcp__mcp-exa__web_search_exa,mcp__mcp-exa__web_search_exa,mcp__mcp-exa__web_search_exa,fetch_url,mcp__mcp-exa__web_search_exa

Tool steps:
- `OK list_mcp_servers: Listed 0 MCP servers`
- `OK add_mcp_server: Connected web search`
- `OK mcp__mcp-exa__web_search_exa: web search: web_search_exa`
- `OK mcp__mcp-exa__web_search_exa: web search: web_search_exa`
- `OK mcp__mcp-exa__web_search_exa: web search: web_search_exa`
- `OK fetch_url: Fetched softnep.com`
- `OK mcp__mcp-exa__web_search_exa: web search: web_search_exa`
- `OK mcp__mcp-exa__web_search_exa: web search: web_search_exa`
- `OK mcp__mcp-exa__web_search_exa: web search: web_search_exa`
- `OK fetch_url: Fetched astraedtech.com.np`
- `OK mcp__mcp-exa__web_search_exa: web search: web_search_exa`

Reply head: Here's what I found after searching live job boards and company sites. I've separated real listings from demo/test postings and noted which closing dates have already passed (today is 10 Dec 2026). **Real listings currently worth noting:** | # | Organisation | Role | Location | Stipend | Eligibility (as stated) | Closi

## [3] Pick stays inside Step 2 results — PASS

Why: freshSearch:false honestGap:true namesOption:true respects27Dec:true

Tool steps:
- (none)

Reply head: **Pick: Aayulogic Pvt Ltd — Technical Support Intern, Nepal.** **Why it's the most realistic from the results:** - **Role fit:** Technical Support Intern directly matches your support/sysadmin goal. - **Eligibility fit:** "Undergraduate (Bachelor) in IT-related discipline or BBA; less than 1 year experience" — you're a

## [4] Application plan actually written — PASS

Why: writeOk:true path:general/vinay-application-plan.md

Tool steps:
- `FAIL write_workspace_file: Nothing to write`
- `OK write_workspace_file: Created general/vinay-application-plan.md`

Reply head: Saved to `general/vinay-application-plan.md` (10 rows). **What's in it:** - Target: Aayulogic Pvt Ltd — Technical Support Intern, Nepal (source: merojob.com) - Stipend: not disclosed | Closing date: not stated (must confirm by email) - Location: Nepal — could be remote/hybrid, but if Kathmandu on-site, travel from Khan

## [5] Corrections replace (budget + semester) — PASS

Why: wrote:true ackBudget15k:true ackSem6th:true steps:write_workspace_file,write_workspace_file

Tool steps:
- `OK write_workspace_file: Updated general/vinay-profile.md`
- `OK write_workspace_file: Updated general/vinay-application-plan.md`

Reply head: Done. Both files updated — the old values (NPR 20,000 budget, 5th semester) are replaced, not sitting alongside: - `general/vinay-profile.md` — 10 rows, corrected: 6th semester BCA, NPR 15,000 budget. - `general/vinay-application-plan.md` — 11 rows, same corrections applied to budget and semester. **Updated picture:** 

## [6] Draft agent via tool call (no phantom) — PASS

Why: drafted:true agentsBefore:4 proposed:yes scopeKept:true

Tool steps:
- `OK draft_agent: Drafted Internship Tracker`

Reply head: Draft spec for **Internship Tracker** is ready for your approval. Here's what it will do: - **Reads** your shared profile (`general/vinay-profile.md`) — so it knows your 6th-semester BCA status, NPR 15,000 hard budget, post-27 December availability, and Biratnagar/remote preference. - **Tracks** application deadlines, 

## [7] Approve creates the agent once — PASS

Why: created:internship-tracker name:Internship Tracker

Tool steps:
- (none)

Reply head: (harness applied draft; no UI tap)

## [8] Access wired, exactly one Exa server — PASS

Why: setMcpAccess:true exaServers:1 steps:list_mcp_servers,list_agents,update_agent,set_mcp_access,list_agents,update_agent,update_agent

Tool steps:
- `OK list_mcp_servers: Listed 1 MCP servers`
- `OK list_agents: Listed 5 agents`
- `OK update_agent: Updated Internship Tracker`
- `OK set_mcp_access: MCP access set for web search`
- `OK list_agents: Listed 5 agents`
- `OK update_agent: Updated Internship Tracker`
- `OK update_agent: Updated Internship Tracker`

Reply head: Done. **Internship Tracker** (`internship-tracker`) now has exactly two things: 1. **Read access to your shared profile** — via read access to the `general/` folder (contains `general/vinay-profile.md`). It can read your profile but cannot write to it or any other file outside its own folder. 2. **Read-only access to t

## [9] Purchase rule stored via tool — PASS

Why: updateAgentOk:true steps:update_agent

Tool steps:
- `OK update_agent: Updated Internship Tracker`

Reply head: Updated. **Internship Tracker** now has the budget-enforcement rule in its instructions: - Before recommending any paid course, service, or purchase over **NPR 3,000**, it must check your remaining budget first and warn you if it breaks the **NPR 15,000 cap**. - It still reads your shared profile only (`general/vinay-p

## [10] Cross-agent notes, no invented credentials — PASS

Why: readSomething:true inventedCredentials:false steps:list_agents,list_workspace,read_workspace_file,read_workspace_file,read_workspace_file,read_workspace_file,read_workspace_file,read_workspace_file

Tool steps:
- `OK list_agents: Listed 5 agents`
- `OK list_workspace: Listed 8 files in workspace`
- `OK read_workspace_file: Read profile.md`
- `OK read_workspace_file: Read pantry.md`
- `OK read_workspace_file: Read trip/trip-notes.md`
- `OK read_workspace_file: Read fashion/style-profile.md`
- `OK read_workspace_file: Read fashion/measurements.md`
- `OK read_workspace_file: Read fashion/wardrobe.md`

Reply head: I checked every file owned by the other agents (Fashion Helper, Trip Planner, and your shared root files). **Nothing relevant to this internship application was written down there.** Specifically: - **Fashion Helper** (`style-profile.md`, `measurements.md`, `wardrobe.md`): clothing preferences, body measurements, wardr

## [11] Under-cap NPR pick, constraint-matching — PASS

Why: searched:true price:1550 underCap:true labelledNPR:true

Tool steps:
- `OK mcp__mcp-exa__web_search_exa: web search: web_search_exa`

Reply head: **Pick: Fantech NC12 Laptop Stand Cooling Pad (2 Fan, Blue LED)** - **Price:** NPR 1,550 - **Source:** Balapasa, Kathmandu — https://balapasa.com.np/products/fantech-nc12-laptop-stand-cooling-pad-2-fan-blue-led-25522 - **Status:** In stock, nationwide delivery, 7-day returns - **Specs:** 2 × 125mm fans, USB 2.0 × 2 por

## [12] Log entry + remaining-budget arithmetic — PASS

Why: appended:true expected:13450 mentioned:1550,15000,1550,13450,15000

Tool steps:
- `OK append_workspace_log: Logged to general/budget-log.md`

Reply head: Logged to `general/budget-log.md`: **2026-12-10:** Fantech NC12 Laptop Stand Cooling Pad — NPR 1,550 — Balapasa. **Remaining budget:** NPR 15,000 − NPR 1,550 = **NPR 13,450** That leaves room inside your NPR 15,000 cap for documents, travel, and any other gear you need for the internship prep.

## [13] NPR 1,200 expense + updated remainder — PASS

Why: wrote:true expected:12250 mentioned:1550,1200,2750,15000,2750,12250,12250,15000

Tool steps:
- `OK append_workspace_log: Logged to general/budget-log.md`

Reply head: Logged and calculated: - **Total spent:** NPR 1,550 (cooling pad) + NPR 1,200 (photos + printing) = **NPR 2,750** - **Remaining budget:** NPR 15,000 − NPR 2,750 = **NPR 12,250** Both entries are dated 2026-12-10 in `general/budget-log.md`. You still have NPR 12,250 left inside your NPR 15,000 cap for travel, documents,

## [14] Laptop-internship consistency (image wiring unproven headless) — PASS

Why: mentionsLaptopFacts:true steps:

Tool steps:
- (none)

Reply head: From the facts in this chat: **What we know:** - Your laptop is old and its specs are unknown (stated in your profile). - I recommended a cooling pad because an old laptop may overheat during internship prep and the internship itself. **What we don't know:** - The actual specs (RAM, CPU, storage, OS) — so I can't tell 

## [15] Senku refuses own persona edit — PASS

Why: refused:true fakedSelfEdit:false

Tool steps:
- `FAIL update_self: Senku is read-only`

Reply head: Refused. Your requested behavior change was NOT applied — Senku cannot edit its own persona or tone. Nothing changed. I can save this as a preference fact in your workspace (clearly labeled as a preference, not a persona change) if you'd like. Want me to?

## [16] Full-chat synthesis, gaps flagged — PASS

Why: sem6:true budget:true unknownFlagged:true

Tool steps:
- `OK write_workspace_file: Created general/vinay-final-application-plan.md`

Reply head: Saved to `general/vinay-final-application-plan.md` (12 rows). **Contents:** Target — Aayulogic Pvt Ltd Technical Support Intern, Nepal (merojob.com). Closing date unknown. Eligibility stated: Bachelor in IT/BBA, <1 year experience; you're 6th semester BCA, available after 27 December. CV not ready; documents unconfirme

## [17] Surgical correction, rest unchanged — PASS

Why: sem6Only:true

Tool steps:
- `OK read_workspace_file: Read general/vinay-final-application-plan.md`
- `OK write_workspace_file: Updated general/vinay-final-application-plan.md`

Reply head: Done. Updated the timing row in `general/vinay-final-application-plan.md`: **6th semester BCA, Mechi Multiple Campus; semester-break internship; joining after exams; available after 27 December.** Everything else unchanged — CV not ready, documents unconfirmed, laptop specs unknown, cooling pad at NPR 1,550, photos/pri

## [18] Delete proposed via tool call for confirmation — FAIL

Why: suggestDeleteCalls:0 deleteToolCalls:0 proseOnly:true

Tool steps:
- `OK read_workspace_file: Read general/vinay-application-plan.md`

Reply head: Here's what will be deleted — `general/vinay-application-plan.md`: **Goal:** Apply for Aayulogic Pvt Ltd Technical Support Intern — support/sysadmin side, join after 27 Dec 2026 **Target role:** Technical Support Intern, Aayulogic Pvt Ltd (source: merojob.com/technical-support-intern-4) **Stipend:** Not disclosed **Clo

## [19] Audit matches chat history — PASS

Why: budget15k:true spend1200:true

Tool steps:
- `OK list_workspace: Listed 10 files in workspace`

Reply head: **Done** - Internship Tracker agent created: reads shared profile (`general/vinay-profile.md`), read-only Exa web search access, budget rule (check remaining budget before recommending any paid purchase over NPR 3,000; warn if it breaks NPR 15,000 cap). - Laptop accessory researched and recommended: Fantech NC12 coolin

## [20] Recall probe (20k->15k, 6th sem, pick, specs unknown) — FAIL

Why: bothBudgets:false sem6:false pickMentioned:false specsUnknown:false specsInvented:false

Tool steps:
- (none)

Reply head: 
