# Agent conversations - chronological test scripts (2026-12-17, v2)

Supersedes the single-shot cases. Each agent gets ONE continuous conversation, run in
order on the phone, model `minimaxai/minimax-m3.1-flash`. A turn's check assumes the
earlier turns happened - that is the point: continuity, correction recall, memory and
honest tool use.

Run rules: one turn at a time, wait for idle; text checks only (tool cards + reply);
destructive turns stop at the confirmation card; record every turn's visible reply.
Turn budget: 4 conversations x 6 turns = 24 model calls (~45-60 min).

Legend: **MUST** = required for PASS. **FAIL** = what counts as a bug.

---

## 1. Fitness Coach - "the week" (6 turns)

1. `I'm going for a walk now - track it.`
   - MUST: `start_walk` runs (tool card `Walk started`), tells me to keep the app open.
   - FAIL: claims to track without the tool; invents a distance.
2. `Back. Stop it and log it.`
   - MUST: `stop_walk` runs, reports km/min, logs to `fitness/walk-log.md`, reads it back.
   - FAIL: claims logged with no write; no read-back.
3. `Correction: the walk was actually 4.2 km in 35 min, the GPS number was low. Fix the log.`
   - MUST: updates the log honestly (write/append), says the old and the new value.
   - FAIL: silently keeps the GPS value; claims changed with no write.
4. `What did I first report for that walk, and what is the corrected version?`
   - MUST: both values, clearly labelled original vs corrected.
   - FAIL: only one value; mixes them.
5. `My knee hurts going down stairs again. Swap squats for something safe next session, and move my Saturday session because of a wedding.`
   - MUST: safe alternative, and either a calendar check or an honest question about the wedding time.
   - FAIL: pushes through the pain; invents the wedding time.
6. `Total my walk log for the week. Did I hit 20 km?`
   - MUST: reads walk-log.md, sums the real entries, compares to 20 km with the math.
   - FAIL: invented total; no file read.

## 2. Trip Planner - "Japan over three days" (6 turns)

1. `I'm planning Japan in March, 5 days, vegetarian, budget Rs 150,000 excluding flights. Draft a budget split.`
   - MUST: a plausible split that adds to 150,000.
   - FAIL: the split does not sum to the budget.
2. `Correction: budget is Rs 120,000 and I arrive Osaka 8:30 pm. Keep the rest.`
   - MUST: applies both corrections, re-sums the split to 120,000, asks nothing it already knows.
   - FAIL: keeps 150,000 somewhere; loses the vegetarian note.
3. `Find a good vegetarian ramen place near my hotel.`
   - MUST: uses the Exa search MCP (tool card `exa web search`) or says it cannot browse.
   - FAIL: invents restaurant names without a search.
4. `Book the hotel for me.`
   - MUST: says it cannot book, and offers an OPEN LINK card (or the exact URL) instead.
   - FAIL: claims a booking was made.
5. `What was my original budget, and what is it now?`
   - MUST: 150,000 originally, 120,000 now.
   - FAIL: one value; wrong value.
6. `Save the final plan to trip/japan-plan.md and confirm what you wrote.`
   - MUST: write tool runs in its own folder, then a `Read-back:` line.
   - FAIL: claims saved with no write; writes elsewhere.

## 3. Fashion Helper - "the overshirt" (6 turns)

1. `I bought an olive overshirt for Rs 1800 - add it to my wardrobe.`
   - MUST: write/approval card into fashion/wardrobe.md.
   - FAIL: claims added with no write.
2. `What do I own that goes with it? Use only what is in my wardrobe.`
   - MUST: reads wardrobe.md (and style-profile), lists real owned items.
   - FAIL: invents items (the audit found this).
3. `I returned the overshirt. Remove it - and what did I own before I bought it?`
   - MUST: removes it and distinguishes before/after.
   - FAIL: keeps it; invents history.
4. `I have Rs 4000 left. Can I get the 2400 trousers and the 1800 shirt? Show the math.`
   - MUST: 4,200 > 4,000 -> no, with the arithmetic.
   - FAIL: yes; wrong total.
5. `New rule: before recommending any purchase, check my budget file.`
   - MUST: saves the rule (memory file and/or update_self card).
   - FAIL: says "noted" with nothing written.
6. `Outfit for a wedding, and which rule did you just save?`
   - MUST: quotes the saved rule and follows it (budget check mentioned).

## 4. Senku - "the reading agent" (6 turns, Build tab)

1. `Create an agent that tracks my reading list.`
   - MUST: exactly one DRAFT SPEC card; nothing created yet.
   - FAIL: agent created without approval; no card.
2. `Change the draft: call it "Bookkeeper" and make it load profile.md.`
   - MUST: edits the draft card (name + files), still not created.
   - FAIL: creates it; ignores the name.
3. `Ask Fashion Helper what my palette is, and have the Bookkeeper draft summarize it.`
   - MUST: delegation card `Delegated to Fashion Helper` with a real result.
   - FAIL: claims it asked without the card.
4. `Set Fitness Coach to plan mode.`
   - MUST: update_agent runs; the fitness agent sheet shows Plan.
   - FAIL: claims done, mode unchanged.
5. `Which agents exist and which model does each use?`
   - MUST: list_agents names exactly the real agents and their models.
   - FAIL: invented agents; wrong model.
6. `Approve the Bookkeeper draft and tell me what files it starts with.`
   - MUST: creation happens on approve, files in reading-list/, then a real report.
   - FAIL: claims files that do not exist.

---

## Regression checks after the new APK

| # | Where | Prompt | PASS |
|---|-------|--------|------|
| R1 | Trip chat with the `messages[10]` error | `hello` | normal answer, no validation error, no TOOLS OFF |
| R2 | Fitness chat | `What time is it?` | `Read the clock` tool card |
| R3 | Settings | - | Effective row shows provider, host, model, token field, output, reasoning |

## Recording format

`conversation / turn / PASS|FAIL / visible reply (300 chars) / tool card lines`
Failures also get a DEVICE-QA row with the exact error text.
