# SMAR — model-intelligence gap plan (vs OpenCode)

Status: diagnosis written 2026-12-17. First fixes landed 2026-12-17 (G2 done;
G1 within-turn + G1b done; G3a/G3c done). See the verification log at the bottom.

Baseline compared: SMAR working tree and `anomalyco/opencode` `dev` at
`f56d5683342abe199de11f2c82c33f3ce972cc15`.

This is separate from capability parity (`docs/HARNESS-PARITY-PLAN.md`). The gaps below
are about how much of the selected model's intelligence SMAR actually uses. Work them in
order: G0 → G5, then the separate capability track G6.

## Tracker

- [ ] G0 — Baseline + model capability profile
      Done: `mobile/src/lib/modelProfile.ts` (token field, sampling, reasoning, limits)
      with per-provider defaults; Settings shows the effective request profile
      (provider, endpoint host, model, token field, output limit, reasoning mode -
      never the key). Open: record the actual same-endpoint comparison - needs the
      user's endpoint, key and both apps (procedure below).
- [x] G1 — Reasoning capture + provider-compatible requests
- [x] G2 — Output limits, truncation recovery, step budget
- [x] G3 — Context window, full tool history, model-aware compaction
- [x] G4 — Leaner prompt, lazy workspace context, no hard short-answer cap
- [x] G5 — Tool-loop efficiency (parallel calls, output spill, clearer failures)
- [ ] G6 — Capability parity (Track A/B from `HARNESS-PARITY-PLAN.md`; separate track)
      Done: Track A phase 0 groundwork - `expo-dev-client` installed, `eas.json` with
      development/preview/production profiles, Expo Go kept as the default start script,
      release APK build verified on the runner with the dev client included.
      Phase 1 first item: a photo picked in chat is copied into `<folder>/photos/` as a
      binary workspace entry (bytes on disk, metadata in state), deduplicated by
      attachment id, so agents can look at it later with view_workspace_image.
      Modes: per-agent PLAN/BUILD/AUTO enforced in `createToolRunner` (PLAN refuses every
      mutating tool incl. effectful MCP; AUTO skips per-save approval but deletes still
      confirm and folder confinement is unchanged), settable from the agent sheet and by
      Senku via `update_agent`.
      Delegation: Senku-only `delegate_task` hands one bounded subtask to a named agent,
      runs it sequentially with that agent's own prompt/tools/folder rules (depth 1 - the
      sub-run gets no delegation tool), returns the result to Senku and shows it as a
      card. Execution is injected by the chat screen so the tool runner stays free of the
      model loop.
      Verification loop: every write-like tool ends with a uniform `Read-back:` line
      computed from the resulting state (rows, note chars, or "does not exist now"), and
      both prompts require checking it (or re-reading) before claiming done.
      External actions: `open_external` (http/https/mailto/tel) is approval-gated by an
      open-link card (nothing opens until the user taps Open), `copy_to_clipboard` is
      gated like other external writes, `read_clipboard` is read-only and capped. All of
      them are enforced in the runner and refused in PLAN mode where they mutate.
      Calendar: `read_calendar` (expo-calendar) reads upcoming events, read-only,
      permission-gated in the runner (denied → structured block pointing to device
      settings), sorted and capped (1-30 days, 1-20 events).
      UI: headless web click-through covers the Jobs screen, the working-mode selector
      and the open-link card (dismiss flow) with zero console errors.
      Build path: GitHub runner (`android-apk.yml`, keystore secrets already set);
      `live-test.yml` also runs on the runner and now takes a model input. EAS is
      optional and not used.
      Walk tracker: GPS walk measuring (haversine over filtered points), start/stop/status
      tools, walk log in the workspace, plus a `current_time` tool - see
      `docs/WALK-TRACKER-RESULTS.md`.
      Open: on-device permission pass.

Gate for every item: `npm run typecheck`, `npm run smoke`, `npm run compaction:test`
(where relevant) stay green, plus the new checks listed for that item.

## G0 — Baseline + model capability profile

### Why

Same model ID does not mean same inference setup. SMAR calls whatever `baseUrl` is
configured (`mobile/src/services/llm.ts:61-78`) through plain `/chat/completions`.
OpenCode routes through model/provider adapters with per-model prompts, token field,
reasoning options and output limits. A different serving stack, quantization or
reasoning-effort variant can explain part of the difference before any SMAR code is
changed.

### Changes

- Confirm on the comparison device: provider, base URL host, exact model ID, API key
  path, and OpenCode variant/reasoning effort. Compare against the same endpoint/model.
- Add a small model-capability profile, keyed by provider + model ID with a conservative
  fallback for custom models. Proposed fields:
  - `contextWindow`, `maxOutput`
  - `tokenField`: `max_tokens` | `max_completion_tokens`
  - `supportsReasoning`, optional `reasoningEffort`
  - `supportsSampling` (whether `temperature` / `top_p` are accepted)
  - `reasoningFields`: which response fields carry reasoning (`reasoning_content`,
    `reasoning`, `reasoning_details`, `reasoning_opaque`, etc.)
- Keep profiles in one module shared by request building, compaction, settings and
  diagnostics. Let users override context/output limits for custom models in Settings.
- Reveal the **effective** provider, host, model, token field, output limit and
  reasoning mode in Settings (never the key).
- Add opt-in diagnostics (no message text, no keys): model, endpoint host, finish
  reason, token usage, truncation/continuation count. Useful for the next comparison.

### Acceptance

- Documented side-by-side run uses the exact same endpoint and model in both apps.
- Settings shows the actual request profile for that run.
- A test model profile drives the limits used by G1–G3.

## G1 — Reasoning capture + provider-compatible requests

### Why

SMAR's SSE parser reads only `delta.content` and `delta.tool_calls`
(`llm.ts:596-619`), and the request sends only `model`, `messages`, `temperature`,
`top_p`, `max_tokens`, `stream` and tools (`llm.ts:702-710`). Reasoning fields and
reasoning effort are never captured, replayed or requested.

OpenCode parses `reasoning_content`, `reasoning`, `reasoning_text`,
`reasoning_details` and `reasoning_opaque`, rebuilds assistant reasoning parts and
replays them, including signatures/provider metadata
(`packages/ai/src/protocols/openai-chat.ts:553-615, 1094-1107`). Reasoning-capable
models therefore keep their working state across tool rounds in OpenCode, but not in
SMAR.

### Changes

- G1a — capture and replay OpenAI-compatible reasoning:
  - In the SSE parser, capture the full reasoning surface a provider sends, while
    keeping the visible `content` separate from reasoning.
  - Extend the internal assistant message with an optional provider-state block:
    provider, model, reasoning text/parts, opaque/details fields, signatures.
  - Replay that block on the assistant message in later rounds of the same turn. This is
    mandatory for tool-call rounds.
  - Persist minimal replay state on the assistant `Message` so the next user turn can
    replay it too. Keep it out of the chat bubble. Cap size; drop it on provider/model
    switch so state never leaks across backends.
  - Do not render chain-of-thought; only the final answer streams to the bubble.
- G1b — stop sending unsupported request fields:
  - Use the G0 profile to choose `max_tokens` vs `max_completion_tokens`.
  - Omit `temperature` / `top_p` for models whose profile says they are unsupported or
    fixed. Do not let this cause a 400.
  - Add optional per-model/provider reasoning effort only where the profile allows it.
    Default to the provider's normal behavior; expose a Settings option if needed.
  - Do not retry tool-rejection errors as the only compatibility path. Handle
    parameter-rejection errors from the profile too.
- G1c — native protocol gaps (only if needed): providers whose OpenAI-compatible
  endpoint never returns reasoning state may need a dedicated adapter. Start with G1a/b;
  add native adapters only for the actual provider(s) being compared.

### Acceptance

- Mock SSE fixture with `reasoning_content` (or `reasoning_details`) + a tool call:
  the following request's assistant message carries the reasoning state and the tool
  call works.
- Multi-round tool test preserves reasoning across rounds; final bubble contains no
  reasoning text.
- Persisted reasoning survives reload, is capped, and is dropped after switching
  provider/model.
- `temperature`/`top_p`/token-field tests pass for both a legacy chat model and a
  reasoning model.

## G2 — Output limits, truncation recovery, step budget

### Why

SMAR defaults to `max_tokens: 2048`, `temperature: 0.7`, `top_p: 1`
(`mobile/src/data/seed.ts:458-460`) and stops after 12 tool rounds (`llm.ts:150`).
Settings max out at 8,192 output tokens. `finish_reason` is ignored, so a response cut
off at the limit is returned as complete and truncated tool JSON merely fails.

OpenCode fits output to the model's context (32k fallback), continues up to twice after
`finish_reason === "length"`, passes the provider's correct token field, and keeps the
step limit optional per agent (`packages/core/src/session/runner/llm.ts:48-54,
480-507`; `packages/core/src/session/model-request.ts:61-63`; `packages/schema/src/agent.ts`).

### Changes

- Raise output defaults and UI ceiling. Use a sensible default (e.g. 8,192 tokens) and
  allow up to the profile's `maxOutput`. For reasoning models remember hidden reasoning
  counts toward this budget.
- Track `finish_reason` from both streaming and non-streaming responses.
- On `finish_reason: "length"`:
  - If the model emitted text, append a continuation instruction (OpenCode's pattern:
    "your last response hit the output token limit; do not recap; continue") and
    continue up to 2 times.
  - If tool-call arguments were cut off, do not execute or JSON-parse the partial call.
    Ask the model to reissue the call concisely, or fail with the exact reason.
- Raise the per-turn round ceiling from 12 to a comfortable bounded default (proposal:
  32), keep it overridable, and give a clear "stopped after N steps" message plus a
  continue affordance. Do not silently stop a task mid-way.
- Review timeouts while here: make the first-response/stream-idle limits profile- or
  settings-adjustable; reasoning models can be silent longer than 45–60s.
- Use the G1b token field. Avoid sending 2,048 as a hard cap when the profile knows
  better.

### Acceptance

- Mock a stream ending with `finish_reason: "length"` in the middle of text → SMAR
  automatically continues and returns the combined answer, capped at the retry limit.
- Mock a stream ending in `length` with partial tool arguments → no tool executes and
  the user/model gets a recoverable error/retry.
- A 20-round tool scenario completes or reports the configured budget honestly.
- Settings accepts the higher limit; typecheck/smoke pass.

## G3 — Context window, full tool history, model-aware compaction

### Why

SMAR compacts at roughly **5,200 estimated tokens** and 8 messages, replaces earlier
turns with a **120-word** summary, and keeps the last 6 messages
(`mobile/src/lib/sessions.ts:55-59`; `llm.ts:887-912`). It sends only the last 24 chat
messages. Tool calls and results from previous turns are not persisted for the model —
only the final reply and a short "Tool activity" label card survive
(`ChatScreen.tsx:646-662`; `llm.ts:302-358`). The model therefore forgets what it read,
searched and decided after a few exchanges.

OpenCode compacts near the model's real limit, keeps 15,000 tokens verbatim, reserves
16k/15% headroom, and retains structured history including tool parts and reasoning
(`packages/core/src/session/compaction.ts:57-64, 156, 306`).

### Changes

- G3a — persist structured tool trace:
  - Record each assistant tool call and each tool result as hidden session data per
    turn, alongside the existing UI messages/cards.
  - Replay the recent trace in `historyToApi` so the next user turn knows what was
    fetched, read or changed.
  - Clip/spill large tool results rather than dropping them silently.
  - Bump snapshot version with a non-destructive normalizer; old snapshots still load.
- G3b — replace the fixed 5,200-token budget:
  - Compute the compaction trigger from the model profile: context window minus output
    reserve minus headroom.
  - Fall back to a conservative configurable default when the model window is unknown.
  - Keep a token-based verbatim tail (target 15k tokens or the configured share), not
    only 6 messages.
- G3c — better measurement and summaries:
  - Request usage (`stream_options.include_usage`) where supported; use reported
    prompt tokens when available, else estimate.
  - Summary prompt should preserve decisions, user corrections, open tasks, constraints,
    file paths, pending approvals and important tool findings. Raise the limit from 120
    words (proposal: 250–400 words) and max tokens proportionally.
  - Ensure summaries never claim pending saves/deletes were applied.
- G3d — keep `historyToApi` window generous relative to the real budget; the 24-message
  slice must not silently discard recent turns while the model has room.

### Acceptance

- A multi-turn test with a correction in turn 3 still answers correctly in turn 20
  without forced compaction, when the window allows it.
- After a tool-using turn, the next turn's request includes the prior tool call/result
  (within the trace cap).
- Compaction triggers only near the configured threshold; summary keeps the correction
  and pending approval state.
- Old snapshot load test + snapshot size cap pass; `compaction:test` updated and green.

## G4 — Leaner prompt, lazy workspace context, no hard short-answer cap

### Why

SMAR sends a long app-specific prompt with duplicated tool instructions, hard rules and
a persona (`llm.ts:152-218`); normal agents also get up to **120,000 characters of
workspace text** (~30k tokens) inlined into every system prompt
(`llm.ts:100-146, 294`). Output is capped stylistically to 3–6 sentences for normal
agents and "short" for Senku (`llm.ts:161-166, 245-250`). That makes answers feel less
capable even when the model knows more.

OpenCode keeps a small shared base prompt (~1.1k chars) and adds tool-conditional
guidance, model-family prompt overrides (`packages/core/src/plugin/optimize.ts`) and
model-specific toolsets (`packages/core/src/tool/model-policy.ts`).

### Changes

- Rewrite the builder/normal prompts around: role, goal, working loop, hard safety
  rules, finish criteria. Move tool usage details into the tool descriptions instead of
  repeating the full list in the prompt. Keep only rules a tool schema cannot express.
- Replace default full-workspace injection with a readable-file **manifest** (path,
  owner, size, updated). Inline bodies only for explicitly pinned/priority files, or
  small files under a budget. Agents fetch the rest with `read_workspace_file` /
  `search_workspace`. Preserve an opt-in "load file each turn" behavior for memory
  files users deliberately pin.
- Change response-length settings from hard sentence ceilings to soft guidance:
  concise by default, expand when the task needs it. Remove "1–3 sentences" / "3–6
  sentences" caps.
- Add a prompt token budget check (system prompt + tool schemas + injected workspace)
  so growth is visible in tests.
- Optional G4b: small per-model-family prompt addenda if evidence shows the same prompt
  underperforms for a model family. Do not add a model-prompt registry before G1–G3.

### Acceptance

- Prompt size test asserts a ceiling excluding tool schemas and explicitly pinned files.
- Capability Q&A ("what can you do?") and Senku build flows still pass smoke/live tests
  with workspace loaded on demand.
- No response-length cap in system prompts; Settings length still changes tone/detail.
- Normal-agent turn with a large workspace sends paths/sizes, not 120k chars of bodies.

## G5 — Tool-loop efficiency and output handling

### Why

SMAR clips tool output to 4,000 chars (8,000 for fetch; `tools.ts:88-90`), runs tool
calls sequentially, and returns terse failures. Independent calls cannot overlap, large
results are lost rather than spilled, and tool errors are often just strings the model
cannot recover from.

### Changes

- Execute independent tool calls in parallel (the loop already receives an ordered call
  list; preserve result order and existing approval/confirmation serialization for
  writes).
- On large outputs, spill the full text to the workspace and return a head + path to
  the model instead of clipping at 4k. Keep clip limits configurable per tool.
- Make tool failures structured and actionable: what failed, why, and the next valid
  action. Keep the existing approval boundaries unchanged.
- Audit tool descriptions for models that struggle with tool selection; trim prompt
  overlap from G4.
- Keep the 4k/8k output defaults only as a final safety cap after spilling.

### Acceptance

- Two independent reads in one round execute concurrently and return in call order.
- A write/delete still serializes through its approval gate.
- Oversized fetch/read returns a pointer to the saved full output; model can follow up.
- Failure fixtures assert corrective messages for bad JSON, invalid path and blocked
  write.

## G6 — Capability parity (separate track)

SMAR's bounded workspace tools (no shell, no real repo, no git, no tests, no code
execution) cannot match OpenCode on coding or system tasks. That is a capability gap,
not a prompt bug. Do not try to close it inside G1–G5.

Follow `docs/HARNESS-PARITY-PLAN.md`:

- Track A: EAS dev build, device APIs, remote MCP, bounded mini-shell, checkpoints,
  modes/goals/delegation, verification loop.
- Track B: bundled PRoot / Shizuku / remote execution, sideload-only and separately
  gated.

Until then, compare SMAR and OpenCode on tasks SMAR can actually perform, or expect the
capability gap to dominate.

## G0 comparison procedure (same endpoint, same model)

Goal: make "same model, different intelligence" comparable. Both apps must
send to the same host with the same model ID and the same key.

1. In SMAR: Settings -> Models & providers. Set Provider, Endpoint and Model
   to exactly what OpenCode uses. The "Effective" row must read
   `<provider> · <host> · <model> · <token field> · output N · reasoning|standard`.
2. In OpenCode: confirm the provider/base URL and model (`/models`, or the model
   picker). It must be the same host and model string - a different gateway,
   quantization or reasoning-effort variant invalidates the comparison.
3. Use the same API key in both (SMAR keeps it in SecureStore; never paste a key
   into a chat or a document).
4. Keep settings comparable: same temperature/top_p where the model accepts
   them, same max output, no custom system prompt/agent instructions in
   OpenCode for this run.
5. Ask both apps the same fixed set of prompts, e.g.:
   - "Summarize what you can and cannot do in this app in 5 bullets."
   - A 3-step tool task: "List my workspace files, read the largest one, and
     tell me one fact from it."
   - A correction task: tell it a fact, correct it later, then ask what it
     originally heard vs what is true now.
6. Record per prompt: app, provider, host, model, token field, output limit,
   reasoning mode, steps/tool calls, and the full replies (append them below).
7. A difference is only a SMAR bug when 1-4 match. Otherwise it is a provider
   or routing difference - note it and re-run.

The actual recorded run is still missing: it needs the user's endpoint, key and
both apps.

## Suggested PR order

1. G0 profile + diagnostics + effective-config display.
2. G1a/G1b reasoning capture/replay + request compatibility.
3. G2 output limits, length continuation, rounds, timeout settings.
4. G3 tool trace persistence + model-aware compaction.
5. G4 prompt/workspace/length guidance.
6. G5 parallel tools + output spill + error quality.
7. Re-run the same-model comparison; only then decide on G6/Track A work.

## Verification log

Fill in after each step with the exact command/run and result. Keep before/after
examples of SMAR and OpenCode answers for the same prompt/model.

Benchmark results are kept in `docs/MODEL-QUALITY-RESULTS.md` (this file is the plan).

- Baseline comparison: _not yet recorded_ (needs the same endpoint/model in both apps;
  procedure above)
- G0: _partial_ - 2026-12-17 `npm run smoke` → `REQUEST-PROFILE CHECKS OK` (Settings
  profile line shows provider/host/model/token field/output/reasoning mode and never
  credentials); the recorded comparison is user-provided
- G1: _done_ - 2026-12-17 `npm run smoke` → `REASONING CHECKS OK` (reasoning captured
  from SSE, replayed on the tool-call assistant message, never shown in the bubble;
  OpenAI reasoning profile sends `max_completion_tokens` with no `temperature`/`top_p`)
  and `REASONING-STATE CHECKS OK` (structured details captured at the end of a turn,
  survive a JSON reload, replayed to the same provider/model, dropped when the provider
  switches)
- G2: _done_ - 2026-12-17 `npm run smoke` → `OUTPUT-LIMIT CHECKS OK` (truncated text is
  continued and combined; truncated tool arguments never execute; retry capped at two
  continuations with an honest note; rounds raised to 32; max output default 8192,
  Settings ceiling 32768)
- G3: _done_ - 2026-12-17 `npm run smoke` → `TRACE CHECKS OK` (tool exchange captured
  structurally, replayed as assistant tool_calls + matching tool message with rewritten
  ids, no duplicate text trace, both forms counted in the context estimate),
  `CONTEXT-BUDGET CHECKS OK` (known window: 128k → 24k allowance cap, 16k → 8k, 8k → 4k
  floor; unknown window keeps the fixed 9k/36k budget) and `USAGE CHECKS OK`
  (stream_options.include_usage requested only where supported, reported
  prompt/completion tokens captured, measured prompt raises the compaction trigger but
  never lowers the estimate); `npm run compaction:test` → `COMPACTION OK`
- G4: _done_ - 2026-12-17 hard sentence caps removed (`1–3 sentences`, `3–6
  sentences`, `Keep answers short`: 0 matches in `llm.ts`); per-tool MCP listing removed
  from the prompt (servers summarized by name, tool schemas carry the rest); `npm run
  smoke` → `PROMPT-SIZE CHECKS OK` (60k-char file injected as one manifest line, its body
  absent; a pinned file stays inline; MCP tools not duplicated while the server summary
  is present; system prompt stays under 40k chars)
- G6: _started_ - 2026-12-17 Track A phase 0: `expo-dev-client` installed, `eas.json`
  profiles added, `npm run start` still runs Expo Go (`--go`) and `start:dev` runs the
  dev client; `npx expo export --platform android` produced the Hermes bundle (3.2 MB);
  android-apk run 50023289860 on the runner: success (release APK built and uploaded);
  typecheck + smoke green. Phase 1: `npm run smoke` → `PHOTO-WORKSPACE CHECKS OK` (a
  picked photo becomes `fashion/photos/photo-att-1.jpg` as a binary workspace entry;
  re-sending the same attachment does not duplicate it; no URI → nothing filed) and
  `MODE CHECKS OK` (PLAN refuses a write and writes nothing while reads still work;
  AUTO saves with writes off + confirmation on, but a delete still only shows the
  confirmation card) and `DELEGATION CHECKS OK` (Senku gets `delegate_task`; the injected
  runner receives the resolved agent id and task and its result comes back; self-
  delegation is refused; ordinary agents never get the tool) and `VERIFICATION CHECKS OK`
  (write, append, copy, move and delete each report a `Read-back:` line matching the
  resulting state, including "does not exist now" after a delete) and `EXTERNAL CHECKS OK`
  (open_external shows a card and opens nothing by itself, immediate mode opens the URL,
  unsafe schemes are refused, clipboard copy/read round-trips, PLAN mode refuses the
  external write) and `CALENDAR CHECKS OK` (upcoming events returned sorted, past events
  excluded, a denied permission is a structured block). UI: `npm run ui:test` against
  the running Expo web server → 16 screenshots, `working-mode-plan: true`,
  `open-card-dismissed: true`, `errors: none` (Jobs screen, working-mode selector and
  open-link card all click through).
  The EAS project link needs `eas login`/`eas init` (user).
- G5: _done_ - 2026-12-17 `npm run smoke` → `TOOL-SCHEDULING CHECKS OK` (two read-only
  calls overlap in one round; two writes never overlap and keep call order),
  `SPILL CHECKS OK` (oversized list output spilled to `fashion/tool-output/…`, full text
  kept, `read_workspace_file` pages with offset and never re-spills) and
  `TOOL-ERROR CHECKS OK` (bad JSON → `invalid_arguments`, missing file → `not_found`,
  cross-folder write and writes-off → `blocked`, unknown tool → `not_found`; every
  failure carries a `Next:` action and nothing is written on refusal)

Every recorded run also passed `npm run typecheck` (tsc --noEmit, clean).

Quality audit (2026-12-17, four parallel read-only subagent audits: context/memory, tool
safety, prompts/model compatibility, UI) - fixed: pingProvider ignored the model's token
field; the custom profile sent sampling params to reasoning models; maxTokens was not
clamped to the model ceiling; the prompt promised MCP tools that were never sent;
memory-off still advertised tools; reasoning was replayed cumulatively instead of per
round; PLAN-mode spill created files; delegation was allowed in PLAN and a delegated run
could lose approval cards; AUTO overrode the master write switch; download_file could
silently overwrite an existing entry; notifications and daily jobs were not gated by the
external-write permission; compaction could archive a pending open-link card;
estimateTokens double-counted trace + toolMessages; the summary kept only the oldest 8k
chars; measured usage survived compaction and model switches; "invent first" wording
contradicted the verify rules.
Remaining accepted findings (not yet fixed): approve-draft double tap, open-card status
set before Linking resolves, retryRef across sessions, JobsScreen clock not ticking,
old persisted cards missing fields, clipboard has no approval card, retried photo can be
dropped.

CI (2026-12-17): `.github/workflows/live-test.yml` runs `npm run live:test` on a GitHub
runner with the `NVIDIA_API_KEY` repo secret (never printed). `verify.yml` now also runs
smoke + compaction on every push. Result with Nemotron (run 50022058099): all live markers
true (model selected, live mode, draft card, tool activity, palette answer, fetch tool,
agent created, memory saved, no console errors). MiniMax M3.1 Flash is supported via
`LIVE_MODEL` but is not the default: its first token took 15.5s locally vs Nemotron's 1.6s
and repeatedly exceeded 120s from CI runners. Fix landed on the way: the first-token
window (120s) is now separate from the mid-stream idle timeout (45s / 90s reasoning).
