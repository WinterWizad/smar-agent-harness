# Real-user test cases

These are written as things a person would actually do with SMAR, not as
function checks. Run them on the phone; each case lists what the user does,
what they expect to see, and what is unacceptable even if the feature "works".

- Device: Android 14 phone over `adb`
- App: `com.smar.harness` (Power build for terminal/browser cases)
- Record the build/run id next to the results.

## Personas

| Persona | Cares about |
| --- | --- |
| **New user** | Can I make an agent and talk to it without reading docs? |
| **Daily user** | Does it remember, do long answers stream, can I stop it? |
| **Cautious user** | Does nothing happen silently (writes, deletes, links, clipboard)? |
| **Power user** | Terminal and browser behave, failures explain themselves. |
| **Data owner** | Can I back everything up and get it back, and does old data still open? |

## Cases

### First launch

**TC-01 First impression.** Open the app for the first time after install.
- Expect: the Chats list appears with agents and a readable preview of each
  last conversation; no crash, no red LogBox error, no blank screen.
- Unacceptable: a stuck spinner, a raw stack trace, or an empty list with no
  explanation.

**TC-02 Device-mode dial.** (Device-mode UI) Tap the watch face, spin the wheel,
seat another agent, tap the hub.
- Expect: the wheel turns with the finger, snaps to a seat, plays one sound per
  event, and the hub opens that agent's chat.
- Unacceptable: a spin that seats nothing, or a chat for the wrong agent.

### Creating an agent

**TC-03 Build from a plain description.** Open Build, type "make me an agent
that plans meals from my pantry and grocery list", send.
- Expect: Senku replies in a normal streamed message, and a spec card appears
  with a sensible name, role, memory files, tools and access.
- Unacceptable: a canned sentence, or a spec that ignores the description.

**TC-04 Approve a spec.** On TC-03's card, tap "Approve & create".
- Expect: a toast names the agent, its chat opens with a greeting, and its
  folder + memory files exist in Workspace.
- Unacceptable: approving twice on a double tap creating two agents (TC-04b:
  tap Approve twice quickly - there must still be exactly one new agent).

**TC-05 Edit before approving.** Tap Edit on a draft card, change the name and
tone, save, then approve.
- Expect: the created agent uses the edited name and tone.
- Unacceptable: edits silently ignored.

### Chatting

**TC-06 Send and stream.** Ask an agent "what can you do?".
- Expect: the reply streams into the bubble, the header shows it is replying,
  and the answer is specific to that agent's role.
- Unacceptable: an empty reply, literal `**asterisks**`, or the question
  repeated back instead of an answer.

**TC-07 Stop a long answer.** Ask something long ("write a detailed weekly meal
plan"), then tap Stop while it is answering.
- Expect: Stop is a visible, comfortably sized button that responds on the
  first tap; the partial answer stays with a "Stopped" mark.
- Unacceptable: Stop does nothing and the turn has to be force-stopped.

**TC-08 Tool activity.** Ask "read my three most recent notes and summarise
them" (several tool calls).
- Expect: a Working card shows progress while it runs; repeated calls of the
  same tool collapse into one line with a count; the line expands on tap; the
  saved Tool activity card keeps the full list behind "Show all N steps".
- Unacceptable: ten near-identical lines flooding the chat.

**TC-09 Photo understanding.** Attach a photo and ask "what is in this photo?".
- Expect: the photo is sent to a vision model and the answer describes it.
- Unacceptable: the photo silently ignored.

**TC-10 Retry a failed photo turn.** With a weak/no network, send a photo
question, wait for the error, restore the network, tap Retry.
- Expect: the retry re-sends the same photo; the answer describes it.
- Unacceptable: the retry answers as if no photo was sent.

**TC-11 Memory card.** Ask an agent to remember something ("remember that I
am allergic to peanuts"), then approve the save card.
- Expect: the card shows the file and rows; after approval it says saved and
  the file is in Workspace; a later question uses it.
- Also: dismiss a second card - nothing is saved.

**TC-12 Delete card.** Ask an agent to delete a note.
- Expect: a delete card appears; nothing is deleted until "Delete" is tapped;
  "Keep file" leaves it.
- Unacceptable: the file disappearing before approval.

**TC-13 Open a link.** Ask an agent to open a website.
- Expect: an open-link card appears with the URL; nothing opens by itself;
  tapping Open opens it; if the phone cannot open it, the card stays usable
  and an error is shown.
- Unacceptable: the card saying "opened" when nothing opened.

**TC-14 Copy to clipboard.** Ask "copy my shipping address to the clipboard".
- Expect: a Copy card shows the text and length; the clipboard changes only
  after tapping Copy; Dismiss changes nothing.
- Unacceptable: overwriting the clipboard without the user seeing what.

**TC-15 Switch sessions mid-turn.** Send a message, let it fail (no network),
then switch to another chat and back, then tap Retry.
- Expect: Retry targets the current chat's failure, never the other chat's.
- Unacceptable: the other session's message being retried or duplicated.

### Workspace

**TC-16 Browse and open.** Open Workspace, open a folder, open a file.
- Expect: files grouped by agent folder, sizes shown, the file screen shows
  facts and notes; long values wrap normally (not one character per line).

**TC-17 Create and edit.** Create a note, open it, edit the notes, save.
- Expect: the new content is shown after reopening, and the count updates.
- Unacceptable: the save button doing nothing, or the edit lost on reload.

**TC-18 Rename and delete.** Rename a file to an existing name (expect a clear
refusal), then delete it (expect a confirmation and its removal).

### Settings

**TC-19 Change provider/model.** Pick another provider, enter a key, choose a
model, send a test message.
- Expect: a clear error if the key is wrong, a reply if it is right; the
  header shows the current model.

**TC-20 Toggles that matter.** Turn "Agents can write" off, then ask an agent
to save a memory.
- Expect: the agent is blocked with an explanation, nothing is written.
- Also: turn confirmation on and check a save asks first.

**TC-21 Backup round-trip.** Export a backup, clear app data (or import on a
second profile), import the backup.
- Expect: agents, chats, files, settings and jobs come back; old cards from
  the backup still render (no crash on a legacy card).
- Unacceptable: an import that crashes the chat or loses files silently.

**TC-22 Clear demo data.** Use "Clear demo data".
- Expect: only seeded demo content goes; anything the user wrote stays.

### Jobs

**TC-23 Daily job.** Create a daily job for a time two minutes from now.
- Expect: the Jobs screen status changes on its own as the time passes
  ("Pending" -> running -> "Done today") without leaving the screen.
- Unacceptable: stale times that only update after a tab switch.

### Terminal (Power build)

**TC-24 Start a shell without a rootfs.** Tap "Start a shell".
- Expect: a clear failure banner ("No active rootfs. Finish provisioning
  first.") and no session pretending to run.
- Unacceptable: a session that exits 127 with no explanation, or a host shell.

**TC-25 Approvals and diagnostics.** Look at Approvals and the diagnostics
bundle.
- Expect: a pending request shows what it is, who asked, and a countdown;
  an expired one offers no decision; the diagnostics bundle renders and its
  timestamps say UTC.

### Browser (Power build)

**TC-26 Open a page.** Open the Browser, go to a normal HTTPS page.
- Expect: the page loads and the address shows the host clearly.

**TC-27 LAN confirmation.** Navigate to a private/LAN address.
- Expect: a confirmation naming the origin appears before anything loads;
  Cancel stops it.

**TC-28 Clear browser data.** Use "Clear browser data".
- Expect: a confirmation, then the page closes and no takeover banner is left.
- Unacceptable: the agent left "paused, you have control" after clearing.

### Failure paths

**TC-29 Airplane mode.** Turn on airplane mode and send a message.
- Expect: a readable network error with Retry offered; the app stays usable.
- Unacceptable: an endless "Thinking" spinner.

**TC-30 Provider stall.** With a slow/dead provider, send a message.
- Expect: after the timeout, the error is shown with the retry attempt count,
  and Stop still works.

## Results

Fill a row per run. `PASS`, `FAIL (finding #)`, or `BLOCKED (reason)`.

| Case | Build / run | Result | Notes |
| --- | --- | --- | --- |
| TC-01 | | | |
| TC-02 | | | |
| TC-03 | | | |
| TC-04 | | | |
| TC-05 | | | |
| TC-06 | | | |
| TC-07 | | | |
| TC-08 | | | |
| TC-09 | | | |
| TC-10 | | | |
| TC-11 | | | |
| TC-12 | | | |
| TC-13 | | | |
| TC-14 | | | |
| TC-15 | | | |
| TC-16 | | | |
| TC-17 | | | |
| TC-18 | | | |
| TC-19 | | | |
| TC-20 | | | |
| TC-21 | | | |
| TC-22 | | | |
| TC-23 | | | |
| TC-24 | | | |
| TC-25 | | | |
| TC-26 | | | |
| TC-27 | | | |
| TC-28 | | | |
| TC-29 | | | |
| TC-30 | | | |
