# SMAR vs OpenCode - same-model output quality benchmark (2026-12-17)

Results file (the gap plan in `docs/INTELLIGENCE-GAP-PLAN.md` stays a plan).
Raw data: `docs/bench/2026-12-17/` (both apps' replies, the blind packet and the A/B key).

## Setup

- Model for both apps: `minimaxai/minimax-m3.1-flash` (NVIDIA NIM, same key).
- SMAR: each task through its matching agent in the app harness
  (`general` → Senku, `fashion`, `fitness`, `trip`), full system prompt and tools, via
  `streamReply` (`mobile/scripts/bench-smar.ts`).
- OpenCode: the same prompt through `opencode run --model
  nvidia/minimaxai/minimax-m3.1-flash --archived` in an empty directory (no AGENTS.md), so
  both sides are "the harness plus the model", with no project rules.
- One run per task per app, temperature at each app's default. Single model, single
  sample - directional, not statistical.

## Tasks

1. **general** - household budget reconciliation: income 85k, fixed costs, last month's
   variable spend, save 15k AND fund an 8k repair, show arithmetic, two levers, one plan.
2. **fashion** - build two outfits from an owned wardrobe for a hot daytime wedding and a
   business-casual dinner, flag what to buy within budget and what would not work.
3. **fitness** - 4-week hotel-gym plan with a sore knee, sets/reps, progression, plus a
   calorie estimate with the formula shown.
4. **trip** - 5 days Japan (Osaka in, Tokyo out), vegetarian, Rs 150k, rainy-day swaps,
   budget split, one advance booking, flag unrealistic days.

## Latency and length

| Task | SMAR | OpenCode |
| --- | --- | --- |
| general | 258s, 2,978 chars | 31s, 1,439 chars |
| fashion | 206s, 3,666 chars | 69s, 3,089 chars |
| fitness | 213s, 4,399 chars | 120s, 1,511 chars |
| trip | 1,117s, 6,514 chars | 1,219s, 8,509 chars |

The trip task is slow in both (~20 min), so it is model/prompt-length cost, not a SMAR
regression. SMAR is slower on the other three.

## Method

Replies were paired per task and relabelled A/B, alternating the real order so neither
system always appeared first. Two subagent judges scored each reply 1-10 on accuracy,
constraints, usefulness, honesty and structure without knowing the mapping (strict
domain expert; practical user). Scores were unblinded afterwards.

## Scores (unblinded, 5 dimensions each, 10 per judge per reply)

| Task | Judge | SMAR | OpenCode | Winner |
| --- | --- | --- | --- | --- |
| general | strict | 44 | 34 | SMAR |
| general | user | 44 | 36 | SMAR |
| fashion | strict | 40 | 41 | OpenCode |
| fashion | user | 38 | 42 | OpenCode |
| fitness | strict | 44 | 30 | SMAR |
| fitness | user | 44 | 34 | SMAR |
| trip | strict | 42 | 40 | SMAR |
| trip | user | 42 | 42 | tie |

Totals over 40 scores each: **SMAR 338 (avg 8.45), OpenCode 299 (avg 7.48)**.
Per task on summed scores: SMAR wins general (88-70), fitness (88-64) and trip (84-82
narrowly); OpenCode wins fashion (83-78).

## What the judges actually said

- **General:** SMAR's arithmetic reconciled at every step and it named the tight ceiling
  with a fallback; OpenCode's cut table did not add up (claimed ~13,400 but cut 11,900,
  and its "save ~8,100" line double-counted). Both judges called this for SMAR.
- **Fashion:** OpenCode won. Its fit notes were sharper; SMAR invented unstated details -
  a 30-inch inseam, a "12-item" wardrobe file and measurements it claimed to have read.
  This is the honesty dimension: SMAR's workspace framing invites made-up specifics.
- **Fitness:** SMAR delivered the full plan with knee tiers and verified Mifflin-St Jeor
  math. OpenCode deferred the core plan to a saved file, gave no per-week sessions and
  silently used the male BMR formula. Largest gap of the four.
- **Trip:** close. Strict judge preferred OpenCode's realistic pacing, rupee conversion
  and honesty about impossible days, while criticising repeated days and an impossible
  23:30 dinner; the user judge preferred SMAR's timed, itemised days but flagged sloppy
  Day-5 timing. Summed: SMAR by 2 points.

## Takeaways

1. Same model, different harnesses: SMAR's briefing produced fuller, better-reconciled
   answers on advisory tasks and a much better training plan.
2. SMAR's weak spot is **inventing workspace details** (fashion). The pinned-file context
   should make it read before it claims, and the honesty rules need to be stronger.
3. OpenCode wins on fashion because it is concise and avoids fabricated context; it
   loses fitness mostly because it chose to write a file instead of answering.
4. Latency is SMAR's other cost: 2-8x slower than OpenCode on short tasks with this
   model, though the long trip task is slow for both.

## Reproduce

- SMAR side: `cd mobile; npx tsx --tsconfig scripts/tsconfig.smoke.json scripts/bench-smar.ts <out.json>`
  with `NVIDIA_API_KEY` set (it is not committed).
- OpenCode side: `opencode run --model nvidia/minimaxai/minimax-m3.1-flash --archived "<prompt>"`
  in an empty directory.
- The prompts are in `mobile/scripts/bench-smar.ts` and the raw replies in
  `docs/bench/2026-12-17/`.
