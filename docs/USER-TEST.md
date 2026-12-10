# SMAR — User Test Log (pass 1, then fixes, then pass 2)

Written by acting as a first-time user on the real Android phone (device
`9pqgrsmvo7irqody`) in Expo Go, screenshots in
`%TEMP%/smar-user1/` (`u01`…`u58`). Every entry below is something a user hits
in the first ten minutes. Severity: **P0** blocks trust or a core flow,
**P1** confuses or wastes time, **P2** polish.

Screenshots are outside the repo (Windows temp), so the log quotes the visible
text instead of embedding images.

## P0 — trust / core flow breaks

1. **Senku claims a draft exists when he never made one (P0).** Asked Senku to
   "build me an expense tracker". He replied "*Here's your draft spec…*" plus a
   bullet spec — but **no draft card appeared anywhere**, and there was no
   Tool activity card either (u18–u21). The model narrated the result of a
   `draft_agent` call it never made. A user hunting for the missing card loses
   faith in the whole builder flow. Root cause is the prompt rewarding finished
   narration without requiring the tool call; the tool loop happily ends with
   plain text.
2. **One fact saved twice, in two different places (P0).** Sent "remember i
   like tea" to Trip Planner (u06–u08). The agent's own tool wrote
   `trip/trip-notes.md`, **and** the automatic memory extractor independently
   saved "Likes: tea" to `profile.md` with a "Saved to Workspace" card. Two
   save systems ran on the same turn; the user cannot tell which file is the
   source of truth, and the workspace count jumps by confusing amounts.
3. **App falls back to a bare "SMAR" splash mid-use (P0/P1).** Twice during
   pass 1 the screen went to a plain white page with just "SMAR" centred and
   would not navigate (u51, u54); it recovered seconds later on its own
   (u52). Looks like a Metro/Expo reload or a crash-restart. If this happens
   in a standalone build it must never block the user; at minimum it needs a
   loading cue so it doesn't read as a frozen app.
4. **Template cards cut words mid-letter (P1, borderline P0 for first
   impressions).** On Chats and Build, template cards are 132px wide with
   `numberOfLines=2`, so notes render as "Plans meals from your pantry and
   go…", "Reads statem and flags mis…" (u01, u52). The build hero image also
   renders as an abstract diagram the user can't decode (u13). First-run
   polish problems.
5. **Chats screen never explains the app (P1).** No onboarding, no "what is
   SMAR", no demo/live indicator on Chats. A first-time user lands on a list
   of agents with a mystery "+" and has to guess. The composer hint in chat
   also gives no live/demo hint (Chats has none either; only Chat shows the
   demo-mode strip when unconfigured).
6. **Duplicate hero targets (P1).** The Senku hero row and the "Start a
   build" button do the same thing (ChatsScreen). Aiming at the button once
   opened Trip Planner instead — the two big adjacent targets invite
   mistaps.
7. **Header "+" is a mystery target (P1).** Unlabelled icon at top right;
   tapping it during the test hit the Expo Go dev sheet instead (dev-only,
   DEVICE-QA A) — but even in a standalone build a bare "+" with no label
   needs a discoverable meaning (it opens Senku's chat to build an agent).
8. **Attach sheet: "Document" hides what it does (P1).** The sheet offers
   Photo from library / Take a photo / Document (u09). Nothing says a
   document is sent as name+size only — no text extraction. Users will attach
   a PDF expecting the agent to read it.

## P1 — confusion / wasted taps

9. **Agent profile subtitle is wrong for agent-owned files (P1).** Opening
   `profile.md` (u44) shows "Kept in your workspace so every agent you
   approve can read the same facts." — a shared-file line — even for files
   owned by a single agent. The subtitle should reflect the actual owner.
10. **Settings: model list truncates the default (P1).** In Settings the
    model row/value truncates (`nvidia/nemotron-3.5-super-vl-120b-…`), and
    the per-agent model sheet lists the model twice (once as "Use default
    (…)", once in the model list) (u36, SettingsScreen ~652).
11. **Settings rows are close together; easy to open the wrong sheet (P1).**
    Aiming for "API keys" opened the Provider sheet instead (u39 vs u40).
    Row targets are ~44px; acceptable, but dense.
12. **Workspace "1 GB Limit" stat is decorative fiction (P1).** The figures
    row shows a hard-coded "1 GB / Limit" (WorkspaceScreen:137). Nothing
    enforces or approaches it; a user can't tell whether they're near it.
13. **Appearance control duplicated (P2).** Theme picker exists both on
    Workspace (bottom "Preferences") and in Settings "Preferences". Pick one.
14. **Search on Chats is easy to miss (P1).** The search icon sits top-right
    next to "+"; automated taps at nearby coordinates missed twice and the
    Expo Go gear overlay sits over the same corner in dev (DEVICE-QA A).
    In the standalone build this is fine, but the icon-only affordance is
    weak. (Verified working when tapped precisely: search opens, typing
    "trip" filters to Trip Planner, u57–u58.)
15. **Back from a chat lands on Build, not Chats (P1, verify).** After
    opening Senku from the Build tab and pressing back, the user lands back
    on Build (u23–u24). Navigation-stack behaviour is correct but surprising
    for a "Chats" mental model; document or normalise.
16. **New-file sheet: first Android back-press dismisses the keyboard but the
    sheet stays, and Create is below the fold (P1).** Typing a name then
    pressing back left the sheet open with the typed name and no visible
    Create button in the captured frame (u46–u48). The sheet should react to
    the keyboard (KeyboardAvoiding / scroll) so the action is reachable, and
    hardware back with the keyboard up should close the keyboard only.
17. **Body text in chat is small next to huge touch targets (P2).** Chat
    bubbles render at 15px while headers/buttons are oversized; fine, but
    long replies (Senku's capabilities pitch, u17) become a wall. RichText
    already handles **bold**/`code`; heading stripping is in place.
18. **"Thinking" streaming state is good, but Stop is a tiny text button
    (P2).** The WORKING card + Stop (u16) reads well; Stop deserves a real
    button target while a long tool loop runs.
19. **Quick-reply chips only show for the first <3 messages and vanish
    silently (P2).** Sensible, but a first-time user may never notice them.
20. **Session title in chat header is dense (P2).** The header subtitle
    flips between "Replying…" and the session title/agent role; fine, but
    the day separator repeats the title ("build me an expense tracker").
21. **File edit exposes raw "Key: Value" text format (P1).** Editing a file
    shows a textarea of `Key: Value` lines (u45). Powerful, but a new user
    must guess the format; invalid lines are silently dropped
    (`textToRows` filters). Add format help inline + a validation hint.
22. **Rename flow is clean but undiscoverable (P2).** Rename lives behind a
    pencil button on the file screen; the sheet explains ".md is added
    automatically" — good. Nothing on Workspace rows hints files can be
    renamed; acceptable.
23. **Agent details sheet ("···") is hard to hit (P1).** The ellipsis button
    sits at the top-right where the Expo Go gear overlays in dev (u11, u22).
    Dev-only overlay, but the sheet itself (memory mode, reads checklist,
    compact, clear, delete) is the power-user surface and deserves a more
    obvious entry point than "···".
24. **Memory mode labels are jargon (P1).** "Workspace-backed / Ask every
    time / No memory" with notes — the explanatory line above helps
    ("Reads its files automatically; saves wait for your approval."), but
    "Workspace-backed" as a label is opaque to a new user.
25. **Reads checklist mixes owned/shared confusingly (P1).** "Files it loads"
    lists every non-owned file with owner names; owned files are always
    loaded but not shown as locked-on. A user can't tell at a glance what
    their agent can see right now.
26. **Delete agent / clear memory are one tap from the sheet (P2).** Both
    confirm via Alert — good — but they sit at the same visual weight as
    "Open workspace". Destructive actions should be visually separated.
27. **Settings "Agents can write" + "Confirm before an agent saves" interact
    silently (P1).** Two toggles, three behaviours (write+auto, write+ask,
    no write). The combinations aren't explained; the ask/auto behaviour is
    per-agent memory mode too, so there are effectively three switches for
    one concept.
28. **Sound toggle works but feedback is subtle (P2).** Turning sound on
    plays the `spec` blip + haptic (SettingsScreen). On-device audibility
    of Tier-1 sounds is still unverified by human ears (logcat-verified
    only) — a user can't confirm this control does anything without sound
    on and volume up.
29. **No unread/demo state on the Chats list rows (P1).** Unread badges
    exist in data (Senku unread=2 in seed) but the list doesn't surface
    demo-vs-live per agent; a user can't tell which agents will actually
    answer with a model vs canned replies.

## P2 / requests / polish

30. **Request: a one-line explainer under the SMAR wordmark on Chats**
    ("Your agents, your files, on this phone" + a Demo/Live pill).
31. **Request: label the "+" button** ("New agent") or replace it with the
    labelled "Start a build" affordance only.
32. **Request: template cards in a 2-column grid with full notes** instead of
    a horizontal slice that truncates.
33. **Request: show file owner correctly on the file screen** (fix #9).
34. **Request: a tiny "Saved to X" toast already exists for manual creates;
    extend the same clarity to agent saves** — the memory card does this,
    but the duplicate-save bug (#2) undermines it.
35. **Request: Settings model rows should show the full model id** (allow
    wrap or a details sheet), and de-duplicate "Use default".
36. **Request: Workspace figures — replace "1 GB Limit" with a real number
    (files count, folders count) or drop the third stat.**
37. **Request: single Appearance control (Settings only); remove the
    Workspace copy.**
38. **Request: empty-state copy for Chats search** exists ("No agents
    match") — good; add the same care to Workspace search (there is none).
    **Request: search files in Workspace** once the list grows.
39. **Request: attach sheet sublabels** — "Document — name only, text isn't
    read yet" until extraction lands.
40. **Request: visible "Stop" button** (filled, ≥44px) while streaming.
41. **Request: long-press a chat row for quick actions** (pin, mute, clear)
    — nice-to-have, not blocking.
42. **Request: haptics on tab switch** are absent; Tier-1 sounds deliberately
    skip navigation, keep it that way.
43. **Request: press-and-hold to copy a message** — standard chat affordance,
    currently missing.
44. **Request: linkify URLs in replies** — RichText handles bold/code/italic
    only; `fetch_url` answers often contain links users want to tap.
45. **Request: timestamps on user bubbles too** (currently agent-only,
    relative). Minor.
46. **Request: a "What did you save?" quick chip works (fashion QUICK) —
    surface the last-saved file from the agent sheet as a shortcut.**
47. **Observation (positive):** the WORKING card with live tool steps and the
    final Tool activity card read clearly (u16–u17); Senku's capabilities
    pitch is strong and honest about tools.
48. **Observation (positive):** Build tab explains the flow in one sentence
    ("Describe the job. Senku drafts the spec, you edit it, and only then
    does the agent go live", u13) — keep that copy.
49. **Observation (positive):** Workspace folder groups (Shared —
    general · Senku — per-agent) with sizes are exactly right (u25).
50. **Observation (positive):** Settings is a single labelled scroll with
    sensible groupings (Workspace / Models & providers / Agent models /
    Preferences / About); the danger zone (Reset) is at the very bottom.
51. **Observation (positive):** file view shows facts + agent notes cleanly
    (u44); photos preview inline.
52. **Observation (positive):** search filters live and the empty state is
    friendly (u57–u58).
53. **Note (automation artifact, not an app bug):** adb `input text` dropped
    characters ("senkucsconvince") — Gboard/automation under load. Not
    logged against the app.
54. **Note (dev-only):** Expo Go floating gear overlay covers top-right taps
    (DEVICE-QA A). Several pass-1 "misses" were this, not the app.
55. **Note (known cosmetic):** legacy file owner "Agent Builder" may still
    show on `photos/test.jpg` (DEVICE-QA D).

## Fixes applied after pass 1 (pause-usage phase)

Applied before pass 2 (all checks after edits: `typecheck` rc=0, `smoke`
OK, `compaction:test` OK):

- **#1 phantom draft — fixed.** `llm.ts` builder prompt now requires
  `draft_agent` to be called before any spec/draft is described, and
  `ChatScreen.tsx` tracks `draftedThisTurn`: if Senku's reply mentions a
  draft/spec card but no draft was created, an info card *"No draft card
  yet — Senku described a spec but did not create the draft card"* plus a
  toast appears instead of a false claim.
- **#2 duplicate save — fixed.** `ChatScreen.tsx`: when the agent's own tool
  wrote a file this turn (`write_workspace_file` ok in tool steps), the
  automatic memory extractor is skipped, so a fact can't be saved twice by
  two systems.
- **#5/#30 Chats explainer + Live/Demo pill — fixed.** Chats header now shows
  "Your agents and their files, stored on this phone." with a Live/Demo pill
  driven by `isConfigured`.
- **#4 template truncation — improved.** Template cards widened 132→168px
  and notes wrap to 3 lines on both Chats and Build (still a horizontal
  strip; full notes may still clip on very long ones).
- **#8/#39 Document hint — fixed.** Attach sheet now captions "Documents go
  by name only — the agent cannot read their contents yet."
- **#9/#33 file subtitle — fixed.** File screen subtitle is owner-aware:
  agent-owned files say they live in that agent's folder, shared files say
  every approved agent can read them.
- **#12/#36 fake "1 GB Limit" — fixed.** Third Workspace stat now shows the
  real folder count (labelled "Folders").
- **#13/#37 duplicate Appearance — fixed.** Removed the Workspace
  Preferences panel; Appearance lives only in Settings now.
- **#10/#35 model duplication/truncation — fixed.** Per-agent model sheet
  filters out the default model (the "Use default" row covers it); Settings
  model/endpoint rows wrap to 2 lines.
- **#16 Sheet keyboard — fixed.** Shared `Sheet` is wrapped in
  `KeyboardAvoidingView`, so sheets with text inputs keep their footer
  reachable above the keyboard.

Cheaper items deliberately deferred to the request list below (not fixed
here): template grid (#32), Workspace search (#38), long-press copy (#43),
linkified URLs (#44), big Stop button (#40), labelled "+" (#31), and the
splash fallback (#3), which pass 2 suggests was a cold-start splash rather
than a crash.

## Pass 2 — re-test results

Reloaded on the phone via adb (v01–v07, `%TEMP%/smar-user1/`):

- **Chats header (v01):** explainer line and **Live** pill visible under the
  wordmark; Senku's portrait is the correct white/green art. ✅
- **Expense-tracker draft (v03):** asked Senku to "build me an expense
  tracker agent" — the reply is discarding narration, and the **full draft
  card** is on screen (Tone *Direct and practical*, Memory `expense-log.md`,
  Tools *Workspace memory*, Access *Reads workspace · writes on request*)
  with `Edit spec` / `Approve & create` and a TOOL ACTIVITY entry
  "· Drafted Expense Tracker". The pass-1 phantom-draft bug did not recur.
  ✅ (The guard card remains as a backstop if the model ever narrates
  without calling.)
- **Approve flow (v04):** tapped *Approve & create*; the agent is created
  (navigate-to-chat verified by screenshot).
- **Duplicate save (v07):** told Trip Planner "remember i like coffee" —
  exactly **one** save happened: the agent updated `trip/profile.md`
  (TOOL ACTIVITY "· Updated trip/profile.md", reply "Saved — I've updated
  your preferences to include both tea and coffee."). No second
  "Saved to profile.md" memory card. ✅
- **Folder confinement (v02):** asked Trip Planner to build an agent; it
  correctly refused — "I can help you log trip expenses in a workspace file
  … but I can't create a separate agent" — offering an in-folder expense log
  instead. ✅ (This attempt happened because my first tap opened Trip
  Planner's row instead of Senku's card — entry #6 mistap risk, observed
  again in automation.)
- **Settings (v05):** rows render with 2-line wrap capacity; sound toggle,
  writes and confirm toggles unchanged.

Remaining open after pass 2: entries #3 (splash), #6/#7 (hero/mystery +),
#11, #14–#29 (mostly P1/P2 wording and density), #32, #38, #40–#46
(requests). None block the core loop.
