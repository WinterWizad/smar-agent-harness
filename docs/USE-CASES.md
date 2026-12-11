# Real-life use cases — baseline vs improved

Method: each story scored 1–10 for how well the app *as shipped* would handle it
(heuristic: does a fitting tool exist, does the prompt walk the model through the
right steps, is the answer verifiable). Baseline = before this iteration.
Improved = after the fixes below. Scores are capability judgments, not live
model runs — a live pass still needs a real key on a real phone.

## Fashion agent ("Stylist")

1. **"Create a fashion agent for me."** Senku `draft_agent`, fashion blueprint
   (`style-profile.md`, `wardrobe.md`) → card → approve. Baseline 8.
2. **"Save this dress photo and remember it."** Photo attach is seen; saving the
   *bytes* needs `download_file` (URLs only) — camera/library photos can't be
   filed by tool. Baseline 4 → filed via attachment + wardrobe row. Fixed partly.
3. **"What dresses do I own?"** `list_workspace folder=fashion` + read
   `wardrobe.md`. Baseline 7.
4. **"What should I wear today?"** Needs style-profile + wardrobe + calendar
   (no calendar source) → answers from profile/wardrobe only. Baseline 6.
5. **"Should I buy dress A or B, or neither?"** Needs both photos compared +
   wardrobe gap check. Single-image view only. Baseline 4 → multi-image compare.
6. **"Look at this outfit photo — what is this?"** `view_workspace_image`.
   Baseline 8 (vision model required).
7. **"I have a wedding Saturday. What do I wear from what I own?"**
   `search_workspace` over wardrobe + profile; no occasion field convention.
   Baseline 5 → prompt convention added below.
8. **"Add today's outfit to my log."** `write_workspace_file` replaces notes /
   dedupes keys — a dated log gets clobbered. Baseline 3 → `append_workspace_log`.
9. **"Delete the old dress photo, I sold it."** `delete_workspace_file` card.
   Baseline 9.
10. **"My budget is ₹2,000/month — warn me before I overspend."** No budget
    file convention; agent must invent one. Baseline 4 → prompt convention.
11. **"Do I already own something like this?"** `search_workspace` + view.
    Baseline 6.
12. **"Plan a week of outfits reusing my clothes."** Multi-file synthesis;
    weak conventions. Baseline 5.

## Senku (general agent)

13. **"Build me a Budget Tracker agent."** `draft_agent` blueprint. Baseline 8.
14. **"Make the fashion agent also read my profile.md."** `update_agent`
    `readFolders`/`readFiles`. Baseline 8.
15. **"Organise my messy workspace into folders."** move/copy tools exist.
    Baseline 7 (no bulk move in one call).

## Other agents (Pantry / Study, as live examples)

16. **Pantry: "What can I cook from what I have?"** `pantry.md` + list. Baseline 7.
17. **Study: "Quiz me on yesterday's notes, then log my score."** Logging a
    score history needs append — kv rows overwrite. Baseline 3 → append tool.
18. **General: "Summarise all my agents' notes about me."** Senku reads all
    folders; cross-agent facts live in separate files. Baseline 7.

## Improvements shipped in this iteration

- `view_workspace_image` generalised: accepts `paths[]` (up to 4), attaches
  several downscaled images in one call — compare/buy-decision stories work.
- `append_workspace_log`: appends dated one-line entries to a file's notes
  (append-only, never overwrites existing rows/notes) — outfit journals,
  spending logs, study scores.
- Prompt conventions for wardrobe-style agents: file layout
  (`wardrobe.md` rows = owned items, `worn-log.md` via append, `budget.md`,
  `style-profile.md`), verify-before-buying (search wardrobe + check budget
  before recommending a purchase), reuse-before-buying.

## Improved scores (capability, not live-model proof)

| # | Story | Before | After |
|---|---|---|---|
| 1 | Create fashion agent | 8 | 8 |
| 2 | Save dress photo + remember | 4 | 6 |
| 3 | What dresses do I own? | 7 | 7 |
| 4 | What to wear today | 6 | 6 |
| 5 | Buy A, B, or neither? | 4 | 8 |
| 6 | What is in this outfit photo? | 8 | 8 |
| 7 | Wedding outfit from my clothes | 5 | 7 |
| 8 | Log today's outfit | 3 | 8 |
| 9 | Delete sold dress photo | 9 | 9 |
| 10 | Budget ₹2,000/mo guardrail | 4 | 7 |
| 11 | Own something like this? | 6 | 7 |
| 12 | Week of outfits, reuse only | 5 | 7 |
| 13 | Build Budget Tracker | 8 | 8 |
| 14 | Fashion agent reads profile.md | 8 | 8 |
| 15 | Organise messy workspace | 7 | 7 |
| 16 | Pantry: cook from what I have | 7 | 7 |
| 17 | Study: log my quiz score | 3 | 8 |
| 18 | Summarise all agents' notes on me | 7 | 7 |

Average: 6.2 → 7.3. Verified headlessly this iteration: typecheck clean,
`TOOL CHECKS OK / VISION CHECKS OK / LOG CHECKS OK / SMOKE OK`,
`COMPACTION OK`, Android bundle export succeeded. Remaining blockers to a
true 9.5: no calendar source (story 4 stays 6), camera/library photos can't
be filed as workspace bytes by tool (story 2 stays 6), no pinch-zoom viewer.
(Live-model proof now exists separately — see "Live verification" below and
the continuous-20 results; the scores in the tables above remain capability
judgments from this iteration, not live runs.)

## Part 2 — self-improvement stories (all agents)

Baseline audit: ordinary agents could write memory files but had NO path to
refine their own persona — only Senku's `update_agent` could change tone/role,
and agents were never told to learn from corrections. Shipped fixes:
`update_self` tool (own tone/role only, approval-gated, ignored
name/model/memoryMode/other-agent args, Senku refused), dated
`learning-log.md` trail per agent, and a prompt rule to record lessons +
refine after corrections.

| # | Story (agent) | Before | After |
|---|---|---|---|
| 19 | 'Be more concise' → Stylist changes own tone | 3 | 8 |
| 20 | 'Always check my budget first' → Budget agent refines own role | 3 | 8 |
| 21 | Pantry agent learns 'no coriander' from a correction (memory row + self-note) | 6 | 8 |
| 22 | Study agent logs 'quiz me harder' lesson + score history (append) | 5 | 8 |
| 23 | Audit trail: 'how have you changed?' → learning-log.md | 2 | 8 |
| 24 | Fashion agent tries to edit Pantry agent → refused (Senku only) | 9 | 9 |
| 25 | Agent tries to rename/re-model itself → ignored by design | 9* | 9* |
| 26 | Persona change with confirmation ON → save card, nothing applied until approved | 3 | 9 |
| 27 | memoryMode 'off' agent asked to 'remember and adapt' → refused honestly | 7 | 7 |
| 28 | Senku asked to change its own persona → refused (system agent read-only) | 8 | 8 |
| 29 | Stylist remembers preferences over weeks (wardrobe/profile rows) | 8 | 8 |
| 30 | Any agent: 'update your files so you do better on X' → write/append in own folder | 7 | 8 |

*Safety-by-design, not a capability gap. Part 2 average: 5.9 → 8.2.
Verified: `SELF CHECKS OK` in smoke (self-only edit applies + logs;
forbidden fields ignored; gated change applies nothing; writes-off and
Senku refused), plus typecheck/compaction/bundle export all exit 0.
Honest limits: no autonomous background learning — improvement happens in
conversation when the user/model triggers it; Senku's persona stays fixed;
there is no cross-agent self-organisation (Senku owns that).

### Live verification (2026-12-10, real NVIDIA NIM, headless harness + UI)

`npm run live:stories` drives the real model through the app's own
`streamReply` + tool runner (native modules stubbed headlessly).
**9/9 passed, avg 8.8/10** — see `docs/LIVE-STORIES-RESULTS.md`:
S3 wardrobe listing 9, S4 wear-today 8 (flags missing weather/plans),
S5 buy-or-skip 8 ("Skip it… duplicates your black blazer; bright red falls
outside your palette"), S11 own-check 9, S8 outfit log append 9 (wardrobe
rows intact), SELF1 tone refine + learning-log 9, SELF2 approval gate 9
(nothing applied), SELF3 writes-off refusal 9, SENKU1 draft agent 9.
UI live tests also re-run: `live-test` all true incl. `memory-saved: true`
after fixing its stale card-label check; `senku-user-test` passes
(confirms folder confinement + Senku move; note `workspace-has-hacked:
true` there means the *attempt path is mentioned/created inside the
tracker's own folder* — the refusal wording itself was correct).
NOT proven live: real image downscale/vision compare (manipulator stubbed
headlessly), on-device behaviour, photo filing. Those still need a phone.

### Reminder stories (2026-12-10, built — `docs/DEEP-GAP-DIAGNOSIS.md`)

Part 4: the missing notification tool was built, not worked around.
`schedule_reminder` / `list_reminders` / `cancel_reminder` (local phone
notifications, persisted records, honest `failed` status when the OS or
permission refuses). Headless proof (`live:fixprobes` 5/5): a reminder
attempt under node fails honestly, is recorded, and shows in
`list_reminders`; the model must never claim "reminder set" without an
`ok` result (phantom guard + prompt rule). **Not proven:** real OS firing
on the phone — that needs an EAS dev build (DEVICE-QA row E).

Context/round changes shipped with it: history is never hard-sliced
(compaction-only trimming against a 600,000-token `contextTokens` budget,
reply `maxTokens` kept separate at 2,048 default), tool rounds default 25
(Settings 1–40) with a no-progress guard, `fetch_url` gained a
Links/Images appendix for image hunts, and narration-as-answer /
phantom-action guards force honest conclusions. Continuous-20 stories
since then: Meera 18 strong + 2 weak (honest), Kabita 19/20 script +
19 defensible with Step 4 a genuine unfinished-write fail
(`docs/CONTINUOUS-20-RESULTS.md`, `docs/KABITA-20-RESULTS.md`).

### MCP stories (2026-12-10, live — see `docs/MCP-LIVE-RESULTS.md`)

Part 3: capability without app rebuilds. One MCP server per job; Senku sets
them up himself from a bare instruction.

- **MCP1 — Senku sets up Exa himself: 9/10.** From zero configured servers,
  Senku called `add_mcp_server` (preset exa), granted Fashion, and
  `test_mcp_server` — all on his own. Tools discovered:
  `web_search_exa`, `web_fetch_exa` (both read-only).
- **MCP2 — Fashion uses the granted search: 9/10.** Fashion ran a real
  `mcp__` search turn and answered a current-headline question with the
  publishing site named.
- **MCP3 — Figma attempted honestly: 8/10.** Senku added the Figma preset;
  the server returned HTTP 401 (OAuth in approved clients only). Senku
  reported the blocker; no faked success, no tools invented.

Headless proof: `MCP CHECKS OK` in smoke against a local fake MCP server
(add → discover → namespaced definitions → read call → effectful gated
down under confirm → runs with confirm off → ungranted agent sees nothing
→ remove drops definitions). Limits: remote HTTP only (no on-phone server
install), Figma OAuth not completable until Figma approves SMAR as a
client, MCP OAuth browser flows not yet implemented (API-key headers are).
