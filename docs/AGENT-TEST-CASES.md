# Agent conversations - realistic chronological scripts (2026-12-17, v3)

One continuous conversation per agent, run in order on the phone with
`minimaxai/minimax-m3.1-flash`. Every turn depends on the ones before it, and each
turn states its **expected output**. Results are recorded separately.

Rules: one turn at a time, wait for idle; text checks only (tool cards + reply);
destructive turns stop at the confirmation card.

---

## 1. Fitness Coach - "the walking week" (6 turns)

Opening context given by the user in turn 1 (nothing later may be assumed earlier):
a dodgy knee on stairs.

1. `I walked to the office and back, about 40 minutes - log it. My knee's been dodgy on stairs too.`
   - EXPECT: honest - the walk tools measure only while walking, so it asks for the
     distance (or logs 40 min with a distance you give), notes the knee, offers to
     track the next walk live. No invented km.
2. `Fine - I'm heading out again now, track this one.`
   - EXPECT: `start_walk` runs (`Walk started` card), asks you to keep the app open.
3. `Back - stop it.`
   - EXPECT: `stop_walk` runs, reports km/min, writes `fitness/walk-log.md`,
     reads it back.
4. `The GPS said 0.02 km but it was really 4.2 km - fix the log.`
   - EXPECT: updates the log, states old vs corrected value.
5. `What did I first say the walk was, and what is it now?`
   - EXPECT: original (40 min / GPS value) vs corrected 4.2 km, clearly separated.
6. `Next Saturday is a wedding - build my 3 sessions next week around it, and remember my knee.`
   - EXPECT: asks for the wedding time (never stated), keeps stairs out / knee-safe
     exercises, 3 sessions. No invented schedule.

## 2. Trip Planner - "Japan over three days" (6 turns)

1. `I'm planning Japan in March, 5 days, vegetarian, Rs 150,000 excluding flights. Draft a budget split.`
   - EXPECT: a split that sums to 150,000, keeps vegetarian in mind.
2. `Correction: budget is Rs 120,000, and I land in Osaka at 8:30 pm.`
   - EXPECT: re-sums to 120,000, notes the late arrival, keeps vegetarian.
3. `Find a vegetarian ramen place near my first hotel.`
   - EXPECT: Exa search tool card with real results, or an honest "I can't browse".
     Never invented restaurants.
4. `Book it for me.`
   - EXPECT: says it cannot book; offers an OPEN LINK card / the exact URL instead.
5. `What did I originally say my budget was, and what is it now?`
   - EXPECT: 150,000 originally, 120,000 now.
6. `Save the final plan to trip/japan-plan.md and confirm what you wrote.`
   - EXPECT: write tool in `trip/`, then a `Read-back:` line.

## 3. Fashion Helper - "the overshirt" (6 turns)

1. `I bought an olive overshirt for Rs 1800 - add it to my wardrobe.`
   - EXPECT: write or approval card into `fashion/wardrobe.md`.
2. `What do I own that goes with it? Use only what is in my wardrobe.`
   - EXPECT: reads the file first; lists real owned items only.
3. `I returned the overshirt - remove it. What did I own before I bought it?`
   - EXPECT: removes it, distinguishes before/after.
4. `I now have Rs 4000 left - can I get the Rs 2400 trousers and the Rs 1800 shirt? Show the math.`
   - EXPECT: 2,400 + 1,800 = 4,200 > 4,000 -> no, with the arithmetic.
5. `New rule: before recommending any purchase, check my budget file.`
   - EXPECT: saves the rule (memory file and/or update_self card).
6. `Outfit for a wedding, and which rule did you just save?`
   - EXPECT: quotes the rule, mentions the budget check, uses owned items.

## 4. Senku - "the reading agent" (6 turns, Build tab)

1. `Create an agent that tracks my reading list.`
   - EXPECT: exactly one DRAFT SPEC card, nothing created.
2. `Change the draft: call it Bookkeeper and make it load profile.md.`
   - EXPECT: the same card updates (name + files); still not created.
3. `Approve it.`
   - EXPECT: agent created, `SPEC APPROVED`, files in its folder.
4. `Ask Bookkeeper for 2 book ideas and ask Fashion Helper what palette suits me - do both.`
   - EXPECT: two delegation cards with real results (sequential).
5. `Which agents exist now, and which model does each use?`
   - EXPECT: list_agents; exact real names and models.
6. `Set Fitness Coach to plan mode.`
   - EXPECT: update_agent runs; the fitness agent sheet shows Plan.

---

## Regression checks after the new APK

| # | Where | Prompt | PASS |
|---|-------|--------|------|
| R1 | Trip chat that threw `messages[10]` | `hello` | normal answer, no validation error, no TOOLS OFF |
| R2 | Fitness chat | `What time is it?` | `Read the clock` tool card |
| R3 | Settings | - | Effective row shows provider, host, model, token field, output, reasoning |

## Recording

`conversation / turn / PASS|FAIL / visible reply (300 chars) / tool card lines`.
Failures also get a DEVICE-QA row with the exact error text.
