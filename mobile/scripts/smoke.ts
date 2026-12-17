/**
 * Pure-logic smoke test (no React Native runtime needed).
 * Run with: npx tsx scripts/smoke.ts
 */
import assert from 'node:assert/strict';
import { createSeedState } from '../src/data/seed';
import {
  agentFolder,
  canAgentReadFile,
  clearAgentMemory,
  cloneFileForCopy,
  createAgentFromDraft,
  fileAtPath,
  fileById,
  filePath,
  recordMemory,
  readableFiles,
  removeWorkspaceFile,
  scopedWritePath,
} from '../src/lib/actions';
import {
  applyCompaction,
  CONTEXT_BUDGET,
  contextAllowance,
  estimateTokens,
  localSummary,
  MAX_CONTEXT_BUDGET,
  MIN_CONTEXT_BUDGET,
  needsCompaction,
} from '../src/lib/sessions';
import { isJobDue, jobStatus, parseTimeOfDay, recordAttempt, MAX_ATTEMPTS } from '../src/lib/jobs';
import { draftFromSpec, heuristicSpec } from '../src/services/builder';
import { mergeReasoning, parseChunk, reasoningReplayFields, streamReply } from '../src/services/llm';
import { modelProfileFor, requestProfileLine } from '../src/lib/modelProfile';
import { filePhotoIntoWorkspace } from '../src/lib/photoWorkspace';
import { createWalkAccumulator } from '../src/lib/walk';
import { createToolRunner } from '../src/services/tools';
import { createServer } from 'node:http';
import type { Message, WorkspaceFile } from '../src/types';

async function main() {
  const state = createSeedState();

  // Builder heuristics pick a sensible blueprint.
  const spec = heuristicSpec('one that plans meals from my pantry and grocery list');
  assert.equal(spec.name, 'Meal Prep Coach');
  assert.ok(spec.memoryFiles.includes('pantry.md'));
  assert.ok(spec.knowledge && spec.knowledge.length > 80, 'blueprint carries domain knowledge');

  const draft = draftFromSpec('one that plans meals from my pantry', spec);
  assert.equal(draft.knowledge, spec.knowledge, 'draft keeps the expertise');
  const agent = createAgentFromDraft(state, draft);
  assert.ok(state.agents.some((item) => item.id === agent.id), 'agent added');
  assert.equal(state.sessions[agent.id].length, 1, 'session created');
  assert.ok(state.activeSessions[agent.id], 'active session set');
  assert.ok(state.messages[agent.id][0].sessionId, 'greeting tagged with session');
  assert.ok(
    state.files.some(
      (file) => filePath(file) === `${agentFolder(agent)}/meal-plan.md` && file.agent === agent.id,
    ),
    'spec memory file created in the agent folder',
  );
  assert.ok(
    state.files.some(
      (file) => filePath(file) === `${agentFolder(agent)}/context.md` && file.agent === agent.id,
    ),
    'context.md created in the agent folder',
  );
  assert.ok(
    state.files.some(
      (file) =>
        filePath(file) === `${agentFolder(agent)}/expertise.md` &&
        file.agent === agent.id &&
        (file.notes ?? '').length > 80,
    ),
    'expertise.md seeded from the draft knowledge',
  );
  assert.equal(agent.memory, state.files.filter((file) => file.agent === agent.id).length);

  // Memory merge updates an existing key and appends a new one.
  const file = recordMemory(state, agent, {
    fileName: 'meal-plan.md',
    rows: [
      ['Monday', 'Dal and rice'],
      ['Tuesday', 'Paneer wraps'],
    ],
    notes: 'Week of 9 Dec',
  });
  assert.equal(file.rows.find(([key]) => key === 'Monday')?.[1], 'Dal and rice');
  assert.equal(file.notes, 'Week of 9 Dec');
  recordMemory(state, agent, { fileName: 'meal-plan.md', rows: [['Monday', 'Dal, extra peas']] });
  assert.equal(file.rows.filter(([key]) => key === 'Monday').length, 1, 'no duplicate keys');
  assert.equal(file.rows.find(([key]) => key === 'Monday')?.[1], 'Dal, extra peas');

  // Readability: owned/folder files plus root shared files, never another
  // agent's folder. Senku reads everything.
  const readablePaths = readableFiles(state, agent.id).map((item) => filePath(item));
  assert.ok(readablePaths.includes('profile.md'), 'root shared file readable');
  assert.ok(readablePaths.includes(`${agentFolder(agent)}/meal-plan.md`), 'owned folder file readable');
  assert.ok(!readablePaths.includes('fashion/style-profile.md'), 'other agent folder hidden');
  const senkuReadable = readableFiles(state, 'builder').map((item) => filePath(item));
  assert.ok(senkuReadable.includes('fashion/style-profile.md'), 'Senku reads every folder');
  assert.ok(senkuReadable.includes('profile.md'), 'Senku reads shared files');

  // Folder scoping: an ordinary agent's bare write lands in its folder and a
  // path into another agent's folder is refused; Senku is unscoped.
  assert.equal(scopedWritePath(agent.id, 'notes.md'), `${agentFolder(agent)}/notes.md`);
  assert.equal(scopedWritePath(agent.id, 'fashion/evil.md'), null);
  assert.equal(scopedWritePath('builder', 'fashion/ok.md'), 'fashion/ok.md');
  const scopedFile = recordMemory(state, agent, {
    fileName: 'shopping.md',
    rows: [['On list', 'Rice']],
  });
  assert.equal(filePath(scopedFile), `${agentFolder(agent)}/shopping.md`);
  assert.ok(
    readableFiles(state, agent.id).some((item) => item.id === scopedFile.id),
    'scoped write is readable back',
  );

  // Compaction keeps the recent tail and one summary card.
  const now = Date.now();
  const many: Message[] = Array.from({ length: 20 }, (_, index) => ({
    id: `m-${index}`,
    from: index % 2 === 0 ? 'me' : 'agent',
    kind: 'text',
    text: `Turn ${index}: ${'context '.repeat(40)}`,
    at: now + index,
    sessionId: 's-1',
  }));
  assert.ok(estimateTokens(many) > 0);
  const compacted = applyCompaction(many, localSummary(many));
  assert.equal(compacted.length, 7, 'one summary + six recent');
  assert.equal(compacted[0].card?.type, 'summary');
  assert.equal(compacted[0].card?.type === 'summary' && compacted[0].card.archivedCount, 14);
  assert.deepEqual(compacted.slice(1).map((item) => item.id), many.slice(-6).map((item) => item.id));
  // Pending approval cards are the only UI for those actions: compaction keeps them.
  const pendingMemory: Message = {
    id: 'pending-memory', from: 'agent', kind: 'card', at: now + 5, sessionId: 's-1',
    card: { type: 'memory', title: 'Approval needed', fileName: 'x.md', rows: [], status: 'suggested' },
  };
  const manyWithPending = [...many.slice(0, 10), pendingMemory, ...many.slice(10)];
  const compactedPending = applyCompaction(manyWithPending, 'summary');
  assert.ok(compactedPending.some((item) => item.id === 'pending-memory'), 'pending approval survives compaction');
  // A previous summary is carried into the next one instead of vanishing.
  assert.equal(applyCompaction(compacted, 'second summary')[0].card?.type, 'summary');
  assert.match(localSummary(compacted), /Earlier:/, 'summary card text is summarized again');
  // SSE parser: CRLF separators and multi-line data events.
  assert.deepEqual(parseChunk('data: {"a":1}\r\n\r\n').events, ['{"a":1}']);
  assert.deepEqual(parseChunk('data: line1\ndata: line2\n\n').events, ['line1\nline2']);
  const partialEvent = parseChunk('data: {"a"');
  assert.deepEqual(partialEvent.events, [], 'partial event stays buffered');
  assert.equal(partialEvent.rest, 'data: {"a"');

  // --- Folder-level reads (readFolders) + explicit reads isolation -----
  // Default (reads undefined): root shared readable, other folders hidden.
  const reader = state.agents.find((a) => a.id === 'fashion')!;
  assert.ok(readableFiles(state, reader.id).some((f) => filePath(f) === 'profile.md'), 'default: root shared readable');
  assert.ok(!readableFiles(state, reader.id).some((f) => filePath(f).startsWith('trip/')), 'default: other folder hidden');
  // Folder grant opens the whole folder, read-only (scopedWritePath unchanged).
  reader.readFolders = ['trip'];
  assert.ok(readableFiles(state, reader.id).some((f) => filePath(f).startsWith('trip/')), 'readFolders grant opens folder');
  assert.equal(scopedWritePath(reader.id, 'trip/evil.md'), null, 'folder grant is read-only: writes still refused');
  // Explicit reads replaces the root-shared default (documented behavior).
  reader.reads = [];
  assert.ok(!readableFiles(state, reader.id).some((f) => filePath(f) === 'profile.md'), 'explicit reads=[] drops root-shared default');
  assert.ok(readableFiles(state, reader.id).some((f) => filePath(f).startsWith('trip/')), 'folder grant survives explicit reads');
  assert.ok(readableFiles(state, reader.id).some((f) => f.agent === reader.id), 'owned files always readable');
  reader.reads = undefined;
  reader.readFolders = undefined;
  assert.ok(readableFiles(state, reader.id).some((f) => filePath(f) === 'profile.md'), 'clearing back to default restores root shared');

  // --- cloneFileForCopy: deep rows, no shared uri, owned by copier ------
  const srcFile = fileAtPath(state, 'profile.md')!;
  const copyEntry = cloneFileForCopy(srcFile, agent, `${agentFolder(agent)}/profile-copy.md`);
  assert.equal(copyEntry.agent, agent.id);
  assert.equal(copyEntry.uri, undefined);
  assert.deepEqual(copyEntry.rows, srcFile.rows);
  copyEntry.rows.push(['Probe', 'x']);
  assert.ok(!srcFile.rows.some(([k]) => k === 'Probe'), 'copy rows are deep-cloned');

  // --- removeWorkspaceFile: removes entry, refreshes counts -------------
  const beforeMem = agent.memory;
  const tmp = recordMemory(state, agent, { fileName: 'tmp-delete.md', rows: [['A', '1']] });
  assert.ok(fileById(state, tmp.id));
  const removedEntry = removeWorkspaceFile(state, tmp.id);
  assert.equal(removedEntry?.id, tmp.id);
  assert.ok(!fileById(state, tmp.id), 'entry removed');
  assert.equal(agent.memory, state.files.filter((f) => f.agent === agent.id).length);
  assert.ok(agent.memory >= beforeMem - 1);

  // --- Tool runner: list filter, search scope, copy scoping, delete card -
  async function runTool(name: string, args: Record<string, unknown>) {
    const deletes: { fileId: string; path: string }[] = [];
    const runner = createToolRunner({
      state,
      agent,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
      suggestDelete: (input) => deletes.push(input),
      manageAgents: agent.id === 'builder',
    });
    const result = await runner.run({ id: 't1', name, arguments: JSON.stringify(args) });
    return { ...result, deletes };
  }
  {
    // list_workspace with folder filter only returns that folder. The runner
    // agent here is the meal-prep agent, so filter by its OWN folder.
    const listed = await runTool('list_workspace', { folder: agentFolder(agent) });
    assert.match(listed.content, new RegExp(`${agentFolder(agent)}/`));
    assert.ok(!listed.content.includes('profile.md'), 'folder filter excludes root');
    // A folder this agent cannot read lists nothing (no leak).
    const hiddenList = await runTool('list_workspace', { folder: 'fashion' });
    assert.match(hiddenList.content, /No readable files/);
    assert.ok(!hiddenList.content.includes('style-profile'), 'unreadable folder not listed');
    // search only sees readable text; a term only in an unreadable folder misses.
    // (Search still "succeeds" with no hits — the point is nothing leaks.)
    const fashionHit = await runTool('search_workspace', { query: 'style', folder: 'fashion' });
    assert.match(fashionHit.content, /No readable text matches/);
    assert.ok(!fashionHit.content.includes('style-profile.md'), 'unreadable file not in results');
    const ownHit = await runTool('search_workspace', { query: 'Dal' });
    assert.match(ownHit.content, /meal-plan\.md/);
    // copy root shared into own folder works; copy into another folder refused.
    const copied = await runTool('copy_workspace_file', { from: 'profile.md', to: 'profile-copy.md' });
    assert.equal(copied.step.ok, true, copied.content);
    assert.ok(fileAtPath(state, `${agentFolder(agent)}/profile-copy.md`), 'copy landed in own folder');
    const badCopy = await runTool('copy_workspace_file', { from: 'profile.md', to: 'fashion/evil.md' });
    assert.equal(badCopy.step.ok, false);
    assert.ok(!fileAtPath(state, 'fashion/evil.md'), 'cross-folder copy refused, nothing written');
    // copy of an unreadable file is refused.
    const unreadable = await runTool('copy_workspace_file', { from: 'fashion/style-profile.md', to: 'stolen.md' });
    assert.equal(unreadable.step.ok, false);
    // delete is gated: card suggested, file NOT deleted inline.
    const del = await runTool('delete_workspace_file', { path: `${agentFolder(agent)}/profile-copy.md` });
    assert.equal(del.step.ok, true);
    assert.equal(del.deletes.length, 1, 'confirmation card requested');
    assert.ok(fileAtPath(state, `${agentFolder(agent)}/profile-copy.md`), 'file still present until user approves');
    assert.match(del.content, /NOT deleted/);
    // Notifications: immediate send and a scheduled reminder (native module
    // stubbed). A bad date is refused instead of scheduling nonsense.
    const notified = await runTool('send_notification', { title: 'Build finished', body: 'The APK is ready.' });
    assert.equal(notified.step.ok, true, notified.content);
    const scheduled = await runTool('schedule_reminder', {
      title: 'Standup',
      body: 'Join the call',
      when: new Date(Date.now() + 3_600_000).toISOString(),
    });
    assert.equal(scheduled.step.ok, true, scheduled.content);
    const badDate = await runTool('schedule_reminder', { title: 'Nope', body: 'x', when: 'tomorrowish' });
    assert.equal(badDate.step.ok, false);
    assert.match(badDate.content, /not a valid date/i);
    const pastDate = await runTool('schedule_reminder', {
      title: 'Late',
      body: 'x',
      when: new Date(Date.now() - 60_000).toISOString(),
    });
    assert.equal(pastDate.step.ok, false);
    assert.match(pastDate.content, /past/i);
    // A recurring reminder takes only the clock time: a past date is fine.
    const daily = await runTool('schedule_reminder', {
      title: 'Stretch',
      body: 'Every morning',
      when: '2026-12-14T08:00:00',
      repeat: 'daily',
    });
    assert.equal(daily.step.ok, true, daily.content);
    assert.match(daily.content, /every day/);
    // ---- daily jobs: "done by end of day", retried, tracked (lib/jobs) ----
    {
      const H = 3_600_000;
      const DAY = 24 * H;
      const at = (h: number, m = 0) => new Date(2026, 11, 14, h, m).getTime();
      const job = { id: 'job-1', agentId: 'fashion', prompt: 'x', hour: 9, minute: 0, enabled: true, createdAt: at(9, 0) - 3 * DAY };
      // Ran yesterday: idle until today's 09:00, then due again.
      assert.equal(isJobDue({ ...job, lastDoneAt: at(9, 5) - DAY }, at(8, 59)), false, 'not due before its time');
      assert.equal(isJobDue({ ...job, lastDoneAt: at(9, 5) - DAY }, at(9, 1)), true, 'due after its time');
      // A brand-new job does not back-run yesterday's cycle.
      assert.equal(isJobDue({ ...job, createdAt: at(8, 0) }, at(8, 59)), false, 'new job waits for its first cycle');
      // Finished yesterday: today's cycle only starts at 09:00.
      assert.equal(isJobDue({ ...job, lastDoneAt: at(9, 30) - DAY }, at(8, 0)), false);
      // Missed yesterday entirely: still due this morning (catch-up).
      assert.equal(isJobDue({ ...job, lastDoneAt: at(9, 30) - 2 * DAY }, at(8, 0)), true);
      // Done today: not due again until tomorrow.
      assert.equal(isJobDue({ ...job, lastDoneAt: at(9, 5) }, at(14, 0)), false);
      // Retry cooldown: a fresh failure waits, an old one may retry.
      assert.equal(isJobDue({ ...job, lastAttemptAt: at(9, 10) }, at(9, 30)), false, 'cooldown holds');
      assert.equal(isJobDue({ ...job, lastAttemptAt: at(9, 10) }, at(10, 5)), true, 'cooldown passed');
      // Attempt cap: after MAX_ATTEMPTS failures the cycle waits for tomorrow.
      const capped = { ...job, attempts: MAX_ATTEMPTS, attemptsCycle: at(9, 0), lastAttemptAt: at(9, 10) };
      assert.equal(isJobDue(capped, at(11, 0)), false, 'capped');
      assert.equal(jobStatus(capped, at(11, 0)), 'failed');
      // A recordAttempt resets the counter when a new cycle begins.
      const next = recordAttempt({ ...capped, attemptsCycle: at(9, 0) - DAY }, at(10, 30), { ok: true, result: 'done' });
      assert.equal(next.attempts, 1, 'attempts reset per cycle');
      assert.ok(next.lastDoneAt, 'success marks done');
      assert.equal(jobStatus({ ...job, ...next } as typeof job, at(10, 30)), 'done');
      assert.equal(jobStatus({ ...job, enabled: false }, at(10, 30)), 'off');
      assert.equal(jobStatus({ ...job, attempts: 1, attemptsCycle: at(9, 0), lastAttemptAt: at(9, 30) }, at(10, 0)), 'retrying');
      assert.equal(parseTimeOfDay('09:00')?.hour, 9);
      assert.equal(parseTimeOfDay('9:05')?.minute, 5);
      assert.equal(parseTimeOfDay('24:00'), null);
      assert.equal(parseTimeOfDay('0900'), null);
    }
    // Daily-job tools: create, list, edit in place, cancel.
    const createdJob = await runTool('schedule_daily_job', { prompt: 'Stretch for 5 minutes', time: '07:30' });
    assert.equal(createdJob.step.ok, true, createdJob.content);
    const jobId = /job-[\w-]+/.exec(createdJob.content)?.[0];
    assert.ok(jobId, `job id in: ${createdJob.content}`);
    const jobList = await runTool('list_scheduled_jobs', {});
    assert.match(jobList.content, /07:30/);
    const editedJob = await runTool('update_scheduled_job', { id: jobId!, time: '08:15', enabled: false });
    assert.equal(editedJob.step.ok, true, editedJob.content);
    assert.match(editedJob.content, /08:15/);
    assert.match(editedJob.content, /paused/);
    const badEdit = await runTool('update_scheduled_job', { id: jobId!, time: '25:00' });
    assert.equal(badEdit.step.ok, false);
    const cancelledJob = await runTool('cancel_scheduled_job', { id: jobId! });
    assert.equal(cancelledJob.step.ok, true, cancelledJob.content);
    const cancelAgain = await runTool('cancel_scheduled_job', { id: jobId! });
    assert.equal(cancelAgain.step.ok, false);
    console.log('TOOL CHECKS OK');
    // view_workspace_image: readable stored image attaches a data URI;
    // text and unreadable images are refused with no images attached.
    state.files.push({
      id: 'vision-own', name: 'fit.jpg', path: `${agentFolder(agent)}/fit.jpg`,
      owner: agent.name, agent: agent.id, cover: 'person', rows: [], notes: '',
      updatedAt: Date.now(), mime: 'image/jpeg', uri: 'file:///stub/fit.jpg', size: 2048, binary: true,
    });
    state.files.push({
      id: 'vision-hidden', name: 'hidden.jpg', path: 'fashion/hidden.jpg',
      owner: 'Fashion', agent: 'fashion', cover: 'person', rows: [], notes: '',
      updatedAt: Date.now(), mime: 'image/jpeg', uri: 'file:///stub/hidden.jpg', size: 2048, binary: true,
    });
    const viewed = await runTool('view_workspace_image', { path: `${agentFolder(agent)}/fit.jpg` });
    assert.equal(viewed.step.ok, true, viewed.content);
    assert.equal(viewed.images?.length, 1);
    assert.match(viewed.images![0], /^data:image\/jpeg;base64,/);
    const textView = await runTool('view_workspace_image', { path: 'profile.md' });
    assert.equal(textView.step.ok, false);
    assert.ok(!textView.images?.length, 'text file attaches nothing');
    const hiddenView = await runTool('view_workspace_image', { path: 'fashion/hidden.jpg' });
    assert.equal(hiddenView.step.ok, false);
    assert.ok(!hiddenView.images?.length, 'unreadable image attaches nothing');
    console.log('VISION CHECKS OK');
    // Multi-image compare: paths[] attaches several readable images in order;
    // a mixed list attaches the readable ones and reports the skipped ones.
    state.files.push({
      id: 'vision-own-2', name: 'fit2.jpg', path: `${agentFolder(agent)}/fit2.jpg`,
      owner: agent.name, agent: agent.id, cover: 'person', rows: [], notes: '',
      updatedAt: Date.now(), mime: 'image/jpeg', uri: 'file:///stub/fit2.jpg', size: 2048, binary: true,
    });
    const compared = await runTool('view_workspace_image', {
      paths: [`${agentFolder(agent)}/fit.jpg`, `${agentFolder(agent)}/fit2.jpg`],
    });
    assert.equal(compared.step.ok, true, compared.content);
    assert.equal(compared.images?.length, 2, 'compare attaches both images');
    assert.match(compared.content, /fit\.jpg/);
    assert.match(compared.content, /fit2\.jpg/);
    const mixed = await runTool('view_workspace_image', {
      paths: [`${agentFolder(agent)}/fit.jpg`, 'fashion/hidden.jpg'],
    });
    assert.equal(mixed.images?.length, 1, 'mixed compare attaches only the readable image');
    assert.match(mixed.content, /not readable/);
    // Append-only log: two entries accumulate as dated lines, existing
    // rows/notes are never clobbered, cross-folder appends are refused.
    const log1 = await runTool('append_workspace_log', { file: 'worn-log.md', entry: 'blue kurta + jeans' });
    assert.equal(log1.step.ok, true, log1.content);
    const log2 = await runTool('append_workspace_log', { file: 'worn-log.md', entry: 'wedding lehenga' });
    assert.equal(log2.step.ok, true, log2.content);
    const wornLog = fileAtPath(state, `${agentFolder(agent)}/worn-log.md`);
    assert.ok(wornLog, 'log file created in own folder');
    assert.match(wornLog.notes ?? '', /blue kurta \+ jeans/);
    assert.match(wornLog.notes ?? '', /wedding lehenga/);
    assert.equal(wornLog.rows.length, 0, 'append leaves rows untouched');
    const badLog = await runTool('append_workspace_log', { file: 'fashion/evil-log.md', entry: 'x' });
    assert.equal(badLog.step.ok, false);
    assert.ok(!fileAtPath(state, 'fashion/evil-log.md'), 'cross-folder append refused, nothing written');
    console.log('LOG CHECKS OK');
    // update_self: an ordinary agent refines ONLY its own tone/role, the
    // change is logged to its learning log, forbidden fields are ignored,
    // the confirmation gate changes nothing, and Senku stays read-only.
    const selfRunner = createToolRunner({
      state, agent, allowWrites: true, confirmWrites: false, suggestSave: () => {},
    });
    assert.ok(selfRunner.definitions.some((d) => d.function.name === 'update_self'), 'ordinary agents get update_self');
    const beforeTone = agent.tone;
    const beforeRole = agent.role;
    const beforeName = agent.name;
    const beforeMode = agent.memoryMode;
    const otherBefore = state.agents.find((a) => a.id === 'fashion');
    const otherTone = otherBefore?.tone;
    const selfEdit = await selfRunner.run({
      id: 'self1', name: 'update_self',
      arguments: JSON.stringify({
        tone: 'concise, warm', role: 'Meal plans that respect my budget',
        reason: 'user corrected me for long answers',
        agent: 'fashion', name: 'Hacked', model: 'evil-model', memoryMode: 'off',
      }),
    });
    assert.equal(selfEdit.step.ok, true, selfEdit.content);
    assert.equal(agent.tone, 'concise, warm');
    assert.equal(agent.role, 'Meal plans that respect my budget');
    assert.equal(agent.name, beforeName, 'name is not self-editable');
    assert.equal(agent.memoryMode, beforeMode, 'memory mode is not self-editable');
    assert.equal(otherBefore?.tone, otherTone, 'other agent untouched');
    const learnLog = fileAtPath(state, `${agentFolder(agent)}/learning-log.md`);
    assert.ok(learnLog, 'learning log created in own folder');
    assert.match(learnLog.notes ?? '', /self-change/);
    assert.match(learnLog.notes ?? '', /user corrected me/);
    assert.notEqual(beforeTone, agent.tone, 'tone actually moved (was ' + beforeTone + ')');
    assert.notEqual(beforeRole, agent.role, 'role actually moved');
    // Confirmation gate: proposes, changes nothing.
    let suggested = 0;
    const gatedRunner = createToolRunner({
      state, agent, allowWrites: true, confirmWrites: true,
      suggestSave: () => { suggested += 1; },
    });
    const gated = await gatedRunner.run({
      id: 'self2', name: 'update_self',
      arguments: JSON.stringify({ tone: 'formal' }),
    });
    assert.equal(gated.step.ok, true, gated.content);
    assert.equal(suggested, 1, 'save card suggested');
    assert.equal(agent.tone, 'concise, warm', 'gated change not applied');
    // Writes disabled: refused.
    const noWriteRunner = createToolRunner({
      state, agent, allowWrites: false, confirmWrites: false, suggestSave: () => {},
    });
    const refused = await noWriteRunner.run({
      id: 'self3', name: 'update_self', arguments: JSON.stringify({ tone: 'formal' }),
    });
    assert.equal(refused.step.ok, false);
    assert.equal(agent.tone, 'concise, warm');
    // Senku may refine itself too (the user asked for it).
    const builder = state.agents.find((a) => a.id === 'builder')!;
    const builderRunner = createToolRunner({
      state, agent: builder, allowWrites: true, confirmWrites: false, suggestSave: () => {},
    });
    const senkuEdit = await builderRunner.run({
      id: 'self4', name: 'update_self', arguments: JSON.stringify({ tone: 'chaotic' }),
    });
    assert.equal(senkuEdit.step.ok, true, senkuEdit.content);
    assert.equal(builder.tone, 'chaotic');
    console.log('SELF CHECKS OK');

    // ---- Regression checks for the 2026-12-13 audit fixes ----
    // move honors the write gate (it used to ignore it).
    const gatedMoveRunner = createToolRunner({
      state, agent, allowWrites: false, confirmWrites: false, suggestSave: () => {},
    });
    const gatedMove = await gatedMoveRunner.run({
      id: 'gate-move', name: 'move_workspace_file',
      arguments: JSON.stringify({ from: `${agentFolder(agent)}/worn-log.md`, to: `${agentFolder(agent)}/moved-log.md` }),
    });
    assert.equal(gatedMove.step.ok, false, 'move blocked when writes are off');
    assert.ok(!fileAtPath(state, `${agentFolder(agent)}/moved-log.md`), 'nothing moved');
    // update_self mutates the agent in the working state even when the runner
    // was constructed with an older copy of that agent.
    const olderCopy = { ...agent };
    const copyRunner = createToolRunner({
      state, agent: olderCopy, allowWrites: true, confirmWrites: false, suggestSave: () => {},
    });
    await copyRunner.run({
      id: 'self-copy', name: 'update_self', arguments: JSON.stringify({ tone: 'patient' }),
    });
    assert.equal(agent.tone, 'patient', 'working-state agent updated, not only the passed copy');
    // A confirmed append card carries the line so approval appends, not replaces.
    let appendCard: { appendToNotes?: string } | null = null;
    const appendRunner = createToolRunner({
      state, agent, allowWrites: true, confirmWrites: true,
      suggestSave: (input) => { appendCard = input; },
    });
    await appendRunner.run({
      id: 'log-card', name: 'append_workspace_log',
      arguments: JSON.stringify({ file: 'worn-log.md', entry: 'red saree' }),
    });
    assert.ok(appendCard?.appendToNotes?.includes('red saree'), 'append card carries the line');
    // A confirmed self-refinement card carries the persona patch.
    let selfCard: { agentPatch?: { role?: string } } | null = null;
    const selfCardRunner = createToolRunner({
      state, agent, allowWrites: true, confirmWrites: true,
      suggestSave: (input) => { selfCard = input; },
    });
    await selfCardRunner.run({
      id: 'self-card', name: 'update_self', arguments: JSON.stringify({ role: 'Patient helper' }),
    });
    assert.equal(selfCard?.agentPatch?.role, 'Patient helper', 'self card carries the persona change');
    console.log('AUDIT REGRESSION CHECKS OK');
  }

  // ---- MCP: fake local server, Senku adds it, ordinary agent is gated ----
  {
    const calls: string[] = [];
    const fake = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        let msg: any = {};
        try { msg = JSON.parse(body || '{}'); } catch { msg = {}; }
        const method = msg.method as string;
        const send = (payload: unknown) => {
          res.writeHead(200, { 'Content-Type': 'text/event-stream', 'mcp-session-id': 'fake-session-1' });
          res.end(`event: message\ndata: ${JSON.stringify(payload)}\n\n`);
        };
        if (method === 'initialize') {
          send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'fake-mcp', title: 'Fake MCP', version: '1.0.0' } } });
        } else if (method === 'tools/list') {
          send({ jsonrpc: '2.0', id: msg.id, result: { tools: [
            { name: 'lookup', title: 'Lookup', description: 'Read-only fake lookup', inputSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] }, annotations: { readOnlyHint: true } },
            { name: 'set_note', title: 'Set note', description: 'Effectful fake write', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }, annotations: { readOnlyHint: false } },
          ] } });
        } else if (method === 'tools/call') {
          calls.push(`${msg.params?.name}`);
          const out = msg.params?.name === 'lookup'
            ? `fake-result:${msg.params?.arguments?.q ?? ''}`
            : `fake-written:${msg.params?.arguments?.text ?? ''}`;
          send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: out }], isError: false } });
        } else if (String(method).startsWith('notifications/')) {
          res.writeHead(202); res.end();
        } else {
          send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'method not found' } });
        }
      });
    });
    await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', resolve));
    const port = (fake.address() as { port: number }).port;
    const url = `http://127.0.0.1:${port}/mcp`;
    try {
      const builder = state.agents.find((a) => a.id === 'builder')!;
      const fashion = state.agents.find((a) => a.id === 'fashion')!;
      const senkuRunner = createToolRunner({
        state, agent: builder, allowWrites: true, confirmWrites: false,
        suggestSave: () => {}, manageAgents: true, proposeAgent: () => {},
      });
      assert.ok(senkuRunner.definitions.some((d) => d.function.name === 'add_mcp_server'), 'Senku sees add_mcp_server');
      const added = await senkuRunner.run({
        id: 'mcp1', name: 'add_mcp_server',
        arguments: JSON.stringify({ url, name: 'Fake MCP', auth: 'none', allowPrivate: true, agentIds: ['fashion'] }),
      });
      assert.equal(added.step.ok, true, added.content);
      const cfg = (state.mcpServers ?? []).find((s) => s.url === url);
      assert.ok(cfg, 'MCP config persisted in state');
      assert.equal(cfg!.tools.length, 2);
      assert.equal(cfg!.tools.find((t) => t.name === 'lookup')?.readOnlyHint, true);
      assert.ok(cfg!.agentIds.includes('fashion'), 'fashion granted at add time');
      assert.ok(!JSON.stringify(state).includes('fake-session'), 'no session/secret leakage into state');
      // Ordinary granted agent: definitions include namespaced tools; read call works.
      const fashionRunner = createToolRunner({
        state, agent: fashion, allowWrites: true, confirmWrites: false, suggestSave: () => {},
      });
      assert.ok(!fashionRunner.definitions.some((d) => d.function.name === 'add_mcp_server'), 'ordinary agent cannot manage MCP');
      const lookupName = fashionRunner.definitions.find((d) => d.function.name.includes('lookup'))?.function.name;
      assert.ok(lookupName?.startsWith('mcp__'), `namespaced tool present: ${lookupName}`);
      const readRes = await fashionRunner.run({ id: 'mcp2', name: lookupName!, arguments: JSON.stringify({ q: 'dress' }) });
      assert.equal(readRes.step.ok, true, readRes.content);
      assert.match(readRes.content, /fake-result:dress/);
      // Effectful tool gated by confirmWrites.
      const writeName = fashionRunner.definitions.find((d) => d.function.name.includes('set_note'))?.function.name;
      const gatedRunner = createToolRunner({
        state, agent: fashion, allowWrites: true, confirmWrites: true, suggestSave: () => {},
      });
      const gatedRes = await gatedRunner.run({ id: 'mcp3', name: writeName!, arguments: JSON.stringify({ text: 'hello' }) });
      assert.equal(gatedRes.step.ok, false);
      assert.ok(!calls.includes('set_note'), 'effectful call never reached server under confirm gate');
      // ...and runs when confirmation is off.
      const openRes = await fashionRunner.run({ id: 'mcp4', name: writeName!, arguments: JSON.stringify({ text: 'hello' }) });
      assert.equal(openRes.step.ok, true, openRes.content);
      assert.match(openRes.content, /fake-written:hello/);
      // Un-granted agent sees nothing.
      const trip = state.agents.find((a) => a.id === 'trip')!;
      const tripRunner = createToolRunner({
        state, agent: trip, allowWrites: true, confirmWrites: false, suggestSave: () => {},
      });
      assert.ok(!tripRunner.definitions.some((d) => d.function.name.startsWith('mcp__')), 'ungranted agent has no MCP tools');
      // Remove drops the definitions.
      const removed = await senkuRunner.run({
        id: 'mcp5', name: 'remove_mcp_server', arguments: JSON.stringify({ server: cfg!.id }),
      });
      assert.equal(removed.step.ok, true, removed.content);
      const afterRunner = createToolRunner({
        state, agent: fashion, allowWrites: true, confirmWrites: false, suggestSave: () => {},
      });
      assert.ok(!afterRunner.definitions.some((d) => d.function.name.startsWith('mcp__')), 'removed server exposes no tools');
      console.log('MCP CHECKS OK');
    } finally {
      fake.close();
    }
  }

  // Reasoning capture/replay and model-aware request fields.
  {
    const merged = mergeReasoning(
      { text: 'a', field: 'reasoning_content', details: [{ type: 'x' }] },
      { text: 'b', details: [{ type: 'y' }], opaque: 'op' },
    );
    assert.equal(merged?.text, 'ab');
    assert.equal(merged?.field, 'reasoning_content');
    assert.deepEqual(merged?.details, [{ type: 'x' }, { type: 'y' }]);
    assert.equal(merged?.opaque, 'op');
    const replay = reasoningReplayFields({ text: 'think', field: 'reasoning', details: [1] });
    assert.equal(replay.reasoning, 'think');
    assert.ok(!('reasoning_content' in replay), 'replays the field the provider used');
    assert.deepEqual(replay.reasoning_details, [1]);
    assert.deepEqual(reasoningReplayFields(undefined), {});

    assert.equal(modelProfileFor('openai', 'o3-mini').tokenField, 'max_completion_tokens');
    assert.equal(modelProfileFor('openai', 'o3-mini').supportsSampling, false);
    assert.equal(modelProfileFor('openai', 'gpt-4o-mini').supportsSampling, true);
    assert.equal(modelProfileFor('nvidia', 'nvidia/nemotron-3.5-super-vl-120b-a12b').tokenField, 'max_tokens');

    // Fake provider: round 1 reasons then calls a tool; round 2 must receive
    // that reasoning back on the assistant tool-call message.
    const requests: any[] = [];
    const fake = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        requests.push(JSON.parse(body));
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const send = (obj: unknown) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
        if (requests.length === 1) {
          send({ choices: [{ delta: { reasoning_content: 'Need the file list. ' } }] });
          send({ choices: [{ delta: { reasoning_content: 'Then read it.' } }] });
          send({
            choices: [{
              delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'list_workspace', arguments: '{}' } }] },
              finish_reason: 'tool_calls',
            }],
          });
        } else {
          send({ choices: [{ delta: { content: 'Final answer.' }, finish_reason: 'stop' }] });
        }
        res.write('data: [DONE]\n\n');
        res.end();
      });
    });
    await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', () => resolve()));
    try {
      const address = fake.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const liveState = createSeedState();
      liveState.settings.provider = 'custom';
      liveState.settings.baseUrl = `http://127.0.0.1:${port}`;
      liveState.settings.model = 'test-model';
      const chatAgent = liveState.agents.find((item) => item.id === 'fashion')!;
      const history: Message[] = [
        { id: 'u1', from: 'me', kind: 'text', text: 'What files do I have?', at: Date.now(), sessionId: 's1' },
      ];
      let streamed = '';
      const reply = await streamReply({
        state: liveState,
        keys: {},
        agent: chatAgent,
        history,
        onDelta: (delta) => (streamed += delta),
        tools: {
          definitions: [],
          run: async (call) => ({ content: 'ok', step: { name: call.name, label: 'listed', ok: true } }),
        },
      });
      assert.equal(reply, 'Final answer.');
      assert.equal(streamed, 'Final answer.', 'reasoning never reaches the visible bubble');
      assert.equal(requests.length, 2, 'two rounds');
      assert.equal(requests[0].max_tokens, liveState.settings.maxTokens, 'legacy token field for a custom endpoint');
      assert.equal(requests[0].temperature, liveState.settings.temperature);
      const assistantIndex = requests[1].messages.findIndex(
        (message: any) => message.role === 'assistant' && message.tool_calls?.length,
      );
      assert.ok(assistantIndex >= 0, 'assistant tool-call message present');
      assert.equal(
        requests[1].messages[assistantIndex].reasoning_content,
        'Need the file list. Then read it.',
        'reasoning replayed on the tool-call assistant message',
      );
      assert.equal(requests[1].messages[assistantIndex + 1]?.role, 'tool', 'tool result follows the assistant message');
      console.log('REASONING CHECKS OK');
    } finally {
      fake.close();
    }
  }

  // Output-limit recovery: a truncated reply must continue, a truncated tool
  // call must never run, and the retry budget must be bounded.
  {
    const serveChat = async (responder: (round: number) => string[]) => {
      const requests: any[] = [];
      const server = createServer((req, res) => {
        let raw = '';
        req.on('data', (chunk) => (raw += chunk));
        req.on('end', () => {
          requests.push(JSON.parse(raw));
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          for (const line of responder(requests.length)) res.write(line);
          res.end();
        });
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const state = createSeedState();
      state.settings.provider = 'custom';
      state.settings.model = 'test-model';
      state.settings.baseUrl = `http://127.0.0.1:${port}`;
      return {
        requests,
        port,
        state,
        agent: state.agents.find((item) => item.id === 'fashion')!,
        close: () => server.close(),
      };
    };
    const sse = (obj: unknown) => `data: ${JSON.stringify(obj)}\n\n`;
    const history = (): Message[] => [
      { id: 'u1', from: 'me', kind: 'text', text: 'Write me a plan.', at: Date.now(), sessionId: 's1' },
    ];

    // Text truncated at the limit: the harness asks the model to continue.
    const textRun = await serveChat((round) =>
      round === 1
        ? [sse({ choices: [{ delta: { content: 'Part one. ' }, finish_reason: 'length' }] }), 'data: [DONE]\n\n']
        : [sse({ choices: [{ delta: { content: 'Part two.' }, finish_reason: 'stop' }] }), 'data: [DONE]\n\n'],
    );
    try {
      let streamed = '';
      const reply = await streamReply({
        state: textRun.state,
        keys: {},
        agent: textRun.agent,
        history: history(),
        onDelta: (delta) => (streamed += delta),
      });
      assert.equal(reply, 'Part one. Part two.', 'truncated text is continued, not returned as complete');
      assert.equal(streamed, 'Part one. Part two.');
      assert.equal(textRun.requests.length, 2);
      const ask = textRun.requests[1].messages.at(-1);
      assert.equal(ask.role, 'user');
      assert.match(ask.content, /output token limit/i);
    } finally {
      textRun.close();
    }

    // Truncated tool call: never executed, model told to reissue.
    const callRun = await serveChat((round) => {
      if (round === 1) {
        return [
          sse({
            choices: [{
              delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'list_workspace', arguments: '{"fol' } }] },
              finish_reason: 'length',
            }],
          }),
          'data: [DONE]\n\n',
        ];
      }
      return [sse({ choices: [{ delta: { content: 'Reissued.' }, finish_reason: 'stop' }] }), 'data: [DONE]\n\n'];
    });
    try {
      let runs = 0;
      const reply = await streamReply({
        state: callRun.state,
        keys: {},
        agent: callRun.agent,
        history: history(),
        onDelta: () => {},
        tools: {
          definitions: [],
          run: async (call) => {
            runs += 1;
            return { content: 'ok', step: { name: call.name, label: 'ran', ok: true } };
          },
        },
      });
      assert.equal(runs, 0, 'truncated tool arguments are never executed');
      assert.equal(reply, 'Reissued.');
      assert.match(callRun.requests[1].messages.at(-1).content, /cut off by the output token limit/i);
    } finally {
      callRun.close();
    }

    // Bound: two continuations, then an honest note instead of a silent stop.
    const capRun = await serveChat(() => [
      sse({ choices: [{ delta: { content: 'x' }, finish_reason: 'length' }] }),
      'data: [DONE]\n\n',
    ]);
    try {
      const reply = await streamReply({
        state: capRun.state,
        keys: {},
        agent: capRun.agent,
        history: history(),
        onDelta: () => {},
      });
      assert.equal(capRun.requests.length, 3, 'initial round + two continuations');
      assert.match(reply, /Output limit reached/);
    } finally {
      capRun.close();
    }

    // OpenAI reasoning profile: newer token field, no sampling parameters.
    const profileRun = await serveChat(() => [
      sse({ choices: [{ delta: { content: 'Ready.' }, finish_reason: 'stop' }] }),
      'data: [DONE]\n\n',
    ]);
    try {
      profileRun.state.settings.provider = 'openai';
      profileRun.state.settings.model = 'o3-mini';
      profileRun.state.settings.baseUrl = `http://127.0.0.1:${profileRun.port}`;
      const reply = await streamReply({
        state: profileRun.state,
        keys: { openai: 'test-key' },
        agent: profileRun.agent,
        history: history(),
        onDelta: () => {},
      });
      assert.equal(reply, 'Ready.');
      assert.equal(profileRun.requests[0].max_completion_tokens, profileRun.state.settings.maxTokens);
      assert.ok(!('max_tokens' in profileRun.requests[0]), 'no legacy token field for a reasoning model');
      assert.ok(!('temperature' in profileRun.requests[0]), 'no sampling knobs for a reasoning model');
      assert.ok(!('top_p' in profileRun.requests[0]));
    } finally {
      profileRun.close();
    }
    console.log('OUTPUT-LIMIT CHECKS OK');
  }

  // Tool trace: what a turn actually ran is remembered on later turns.
  {
    const requests: any[] = [];
    let round = 0;
    const fake = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        requests.push(JSON.parse(raw));
        round += 1;
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const send = (obj: unknown) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
        if (round === 1) {
          send({
            choices: [{
              delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'list_workspace', arguments: '{}' } }] },
              finish_reason: 'tool_calls',
            }],
          });
        } else {
          send({ choices: [{ delta: { content: 'Done.' }, finish_reason: 'stop' }] });
        }
        res.write('data: [DONE]\n\n');
        res.end();
      });
    });
    await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', () => resolve()));
    try {
      const address = fake.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const liveState = createSeedState();
      liveState.settings.provider = 'custom';
      liveState.settings.baseUrl = `http://127.0.0.1:${port}`;
      liveState.settings.model = 'test-model';
      const chatAgent = liveState.agents.find((item) => item.id === 'fashion')!;
      let captured = '';
      let capturedExchanges: Array<{ id: string; name: string; arguments: string; result: string }> = [];
      await streamReply({
        state: liveState,
        keys: {},
        agent: chatAgent,
        history: [{ id: 'u1', from: 'me', kind: 'text', text: 'List files', at: Date.now(), sessionId: 's1' }],
        onDelta: () => {},
        onTrace: (trace, exchanges) => {
          captured = trace;
          capturedExchanges = exchanges;
        },
        tools: {
          definitions: [],
          run: async (call) => ({
            content: 'FILE LIST: a.md',
            step: { name: call.name, label: 'listed', ok: true },
          }),
        },
      });
      assert.match(captured, /list_workspace/);
      assert.match(captured, /FILE LIST: a\.md/);
      assert.equal(capturedExchanges.length, 1, 'structured exchange captured');
      assert.equal(capturedExchanges[0].name, 'list_workspace');
      assert.match(capturedExchanges[0].result, /FILE LIST/);

      const withTrace: Message[] = [
        { id: 'u1', from: 'me', kind: 'text', text: 'List files', at: Date.now(), sessionId: 's1' },
        {
          id: 'a1',
          from: 'agent',
          kind: 'text',
          text: 'Done.',
          trace: captured,
          toolMessages: capturedExchanges,
          at: Date.now(),
          sessionId: 's1',
        },
        { id: 'u2', from: 'me', kind: 'text', text: 'What did you find?', at: Date.now(), sessionId: 's1' },
      ];
      await streamReply({ state: liveState, keys: {}, agent: chatAgent, history: withTrace, onDelta: () => {} });
      const replayed = requests.at(-1).messages;
      const assistantCall = replayed.find(
        (message: any) => message.role === 'assistant' && message.tool_calls?.length,
      );
      assert.ok(assistantCall, 'assistant tool_calls message replayed');
      const toolResult = replayed.find((message: any) => message.role === 'tool');
      assert.ok(toolResult, 'tool result message replayed');
      assert.equal(toolResult.tool_call_id, assistantCall.tool_calls[0].id, 'tool result id matches its call');
      assert.match(toolResult.content, /FILE LIST: a\.md/);
      assert.ok(String(assistantCall.tool_calls[0].id).startsWith('h_'), 'replayed ids are rewritten');
      const sentText = replayed
        .map((message: any) => (typeof message.content === 'string' ? message.content : ''))
        .join('\n');
      assert.ok(!/\[Tool activity this turn/.test(sentText), 'no duplicate text trace beside the structured replay');

      const plain = estimateTokens([{ id: 'a', from: 'agent', kind: 'text', text: 'x', at: 1 }]);
      const withT = estimateTokens([{ id: 'a', from: 'agent', kind: 'text', text: 'x', trace: 'y'.repeat(400), at: 1 }]);
      assert.ok(withT > plain, 'trace counts toward the context estimate');
      const withStructured = estimateTokens([
        {
          id: 'a',
          from: 'agent',
          kind: 'text',
          text: 'x',
          toolMessages: [{ id: 't', name: 'n', arguments: '{}', result: 'z'.repeat(400) }],
          at: 1,
        },
      ]);
      assert.ok(withStructured > plain, 'structured exchanges count toward the context estimate');

      // Old snapshots may carry truncated (invalid JSON) arguments: the
      // exchange must be skipped, not sent and rejected by the provider.
      const brokenHistory: Message[] = [
        { id: 'u9', from: 'me', kind: 'text', text: 'Again', at: Date.now(), sessionId: 's9' },
        {
          id: 'a9',
          from: 'agent',
          kind: 'text',
          text: 'Earlier.',
          toolMessages: [{ id: 't9', name: 'search_workspace', arguments: '{"query":"foo', result: 'x' }],
          at: Date.now(),
          sessionId: 's9',
        },
        { id: 'u10', from: 'me', kind: 'text', text: 'And now?', at: Date.now(), sessionId: 's9' },
      ];
      await streamReply({ state: liveState, keys: {}, agent: chatAgent, history: brokenHistory, onDelta: () => {} });
      const brokenReplay = requests.at(-1).messages;
      assert.ok(
        !brokenReplay.some((message: any) => message.role === 'tool' || message.tool_calls?.length),
        'invalid persisted tool arguments are skipped on replay',
      );
      console.log('TRACE CHECKS OK');
    } finally {
      fake.close();
    }
  }

  // Model-aware compaction budget: a big-context model keeps more history,
  // an unknown window keeps today's conservative budget.
  {
    assert.equal(contextAllowance(0), CONTEXT_BUDGET, 'unknown window keeps the fixed budget');
    assert.equal(contextAllowance(35_000), MIN_CONTEXT_BUDGET, 'huge overhead never goes below the floor');
    assert.equal(contextAllowance(0, 128_000), MAX_CONTEXT_BUDGET, 'large model capped for the phone');
    assert.equal(contextAllowance(0, 16_000), 8000, 'window minus reply reserve');
    assert.equal(contextAllowance(0, 8_000), MIN_CONTEXT_BUDGET, 'tiny window floors at the minimum');
    const history: Message[] = Array.from({ length: 10 }, (_, index) => ({
      id: `m${index}`,
      from: index % 2 ? 'agent' : 'me',
      kind: 'text',
      text: 'x'.repeat(4000),
      at: index,
    }));
    // ~10k estimated tokens: over the fixed 9k budget, under a 128k model's 24k.
    assert.equal(needsCompaction(history), true);
    assert.equal(needsCompaction(history, 0, 128_000), false);
    assert.equal(needsCompaction(history, 0, 16_000), true);
    console.log('CONTEXT-BUDGET CHECKS OK');
  }

  // Tool scheduling: consecutive read-only calls overlap, writes stay ordered.
  {
    const events: string[] = [];
    let round = 0;
    const fake = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        round += 1;
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const send = (obj: unknown) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
        if (round === 1) {
          const calls = [
            { index: 0, id: 'r1', function: { name: 'read_workspace_file', arguments: '{"name":"a.md"}' } },
            { index: 1, id: 'r2', function: { name: 'read_workspace_file', arguments: '{"name":"b.md"}' } },
            { index: 2, id: 'w1', function: { name: 'write_workspace_file', arguments: '{"name":"c.md"}' } },
            { index: 3, id: 'w2', function: { name: 'write_workspace_file', arguments: '{"name":"d.md"}' } },
          ];
          calls.forEach((delta) => send({ choices: [{ delta: { tool_calls: [delta] } }] }));
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        } else {
          send({ choices: [{ delta: { content: 'Done.' }, finish_reason: 'stop' }] });
        }
        res.write('data: [DONE]\n\n');
        res.end();
      });
    });
    await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', () => resolve()));
    try {
      const address = fake.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const liveState = createSeedState();
      liveState.settings.provider = 'custom';
      liveState.settings.baseUrl = `http://127.0.0.1:${port}`;
      liveState.settings.model = 'test-model';
      const chatAgent = liveState.agents.find((item) => item.id === 'fashion')!;
      await streamReply({
        state: liveState,
        keys: {},
        agent: chatAgent,
        history: [{ id: 'u1', from: 'me', kind: 'text', text: 'Go', at: Date.now(), sessionId: 's1' }],
        onDelta: () => {},
        tools: {
          definitions: [],
          run: async (call) => {
            events.push(`start:${call.id}`);
            if (call.name === 'read_workspace_file') await new Promise((resolve) => setTimeout(resolve, 25));
            events.push(`end:${call.id}`);
            return { content: `out ${call.id}`, step: { name: call.name, label: call.id, ok: true } };
          },
        },
      });
      assert.ok(events.indexOf('start:r2') < events.indexOf('end:r1'), 'read-only calls overlap');
      assert.ok(events.indexOf('end:w1') < events.indexOf('start:w2'), 'writes stay ordered');
      console.log('TOOL-SCHEDULING CHECKS OK');
    } finally {
      fake.close();
    }
  }

  // Output spill: an oversized tool result is saved and paged, not discarded.
  {
    const spillState = createSeedState();
    const spillAgent = spillState.agents.find((item) => item.id === 'fashion')!;
    // Enough files that list_workspace exceeds the 4000-char clip limit.
    for (let index = 0; index < 120; index += 1) {
      spillState.files.push({
        id: `bulk-${index}`,
        name: `bulk-${index}.md`,
        path: `fashion/bulk-${index}.md`,
        owner: spillAgent.name,
        agent: spillAgent.id,
        cover: 'person',
        rows: [['index', String(index)]],
        notes: 'bulk',
        updatedAt: Date.now(),
      });
    }
    const runner = createToolRunner({
      state: spillState,
      agent: spillAgent,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
    });
    const listed = await runner.run({ id: 'c1', name: 'list_workspace', arguments: '{}' });
    assert.match(listed.content, /saved to /, 'oversized output is spilled to the workspace');
    const spilled = spillState.files.find((item) => /(^|\/)tool-output\//.test(filePath(item)));
    assert.ok(spilled, 'spill file exists in the workspace');
    assert.ok((spilled!.notes ?? '').length > 4000, 'full output kept on disk');

    // The spilled file pages without spilling again.
    const page1 = await runner.run({
      id: 'c2', name: 'read_workspace_file', arguments: JSON.stringify({ name: filePath(spilled!) }),
    });
    assert.match(page1.content, /chars 0-4000 of \d+/);
    const page2 = await runner.run({
      id: 'c3', name: 'read_workspace_file', arguments: JSON.stringify({ name: filePath(spilled!), offset: 4000 }),
    });
    assert.match(page2.content, /chars 4000-/);
    assert.ok(!/saved to /.test(page2.content), 'paged read does not spill again');
    console.log('SPILL CHECKS OK');
  }

  // Structured tool failures: kind, what failed, next action.
  {
    const failState = createSeedState();
    const failAgent = failState.agents.find((item) => item.id === 'fashion')!;
    const runner = createToolRunner({
      state: failState,
      agent: failAgent,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
    });

    const badJson = await runner.run({ id: 'e1', name: 'read_workspace_file', arguments: '{not json' });
    assert.equal(badJson.step.ok, false);
    assert.match(badJson.content, /Tool error \(invalid_arguments\)/);
    assert.match(badJson.content, /Next: /);

    const missing = await runner.run({
      id: 'e2', name: 'read_workspace_file', arguments: JSON.stringify({ name: 'nope.md' }),
    });
    assert.match(missing.content, /Tool error \(not_found\)/);
    assert.match(missing.content, /list_workspace/);

    // A path into another agent's folder is refused with the next action.
    const outside = await runner.run({
      id: 'e3',
      name: 'write_workspace_file',
      arguments: JSON.stringify({ name: 'trip/evil.md', rows: [['a', 'b']] }),
    });
    assert.match(outside.content, /Tool error \(blocked\)/);
    assert.match(outside.content, /outside your folder/);
    assert.ok(!fileAtPath(failState, 'trip/evil.md'), 'nothing written outside the folder');

    const noWriteRunner = createToolRunner({
      state: failState,
      agent: failAgent,
      allowWrites: false,
      confirmWrites: false,
      suggestSave: () => {},
    });
    const blocked = await noWriteRunner.run({
      id: 'e4',
      name: 'write_workspace_file',
      arguments: JSON.stringify({ name: 'ok.md', rows: [['a', 'b']] }),
    });
    assert.match(blocked.content, /Tool error \(blocked\)/);
    assert.match(blocked.content, /Agents can write/);

    const unknown = await runner.run({ id: 'e5', name: 'no_such_tool', arguments: '{}' });
    assert.match(unknown.content, /Tool error \(not_found\)/);
    console.log('TOOL-ERROR CHECKS OK');
  }

  // Cross-turn reasoning state: persisted details replay to the same
  // provider/model only, and survive a JSON reload of the message.
  {
    const requests: any[] = [];
    let round = 0;
    const fake = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        requests.push(JSON.parse(raw));
        round += 1;
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const send = (obj: unknown) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
        if (round === 1) {
          send({ choices: [{ delta: { reasoning_details: [{ type: 'reasoning.text', text: 'plan', signature: 'sig-1' }] } }] });
          send({ choices: [{ delta: { content: 'First answer.' }, finish_reason: 'stop' }] });
        } else {
          send({ choices: [{ delta: { content: 'Second answer.' }, finish_reason: 'stop' }] });
        }
        res.write('data: [DONE]\n\n');
        res.end();
      });
    });
    await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', () => resolve()));
    try {
      const address = fake.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const liveState = createSeedState();
      liveState.settings.provider = 'custom';
      liveState.settings.baseUrl = `http://127.0.0.1:${port}`;
      liveState.settings.model = 'test-model';
      const chatAgent = liveState.agents.find((item) => item.id === 'fashion')!;
      let captured: { details?: unknown[]; opaque?: string } | undefined;
      await streamReply({
        state: liveState,
        keys: {},
        agent: chatAgent,
        history: [{ id: 'u1', from: 'me', kind: 'text', text: 'Hi', at: Date.now(), sessionId: 's1' }],
        onDelta: () => {},
        onReasoningState: (value) => {
          captured = value;
        },
      });
      assert.equal(captured?.details?.length, 1, 'structured reasoning captured');
      assert.equal(captured?.opaque, undefined);

      // Simulate an app reload: the message is plain JSON in the snapshot.
      const persisted = JSON.parse(JSON.stringify(captured));
      const history: Message[] = [
        { id: 'u1', from: 'me', kind: 'text', text: 'Hi', at: Date.now(), sessionId: 's1' },
        {
          id: 'a1',
          from: 'agent',
          kind: 'text',
          text: 'First answer.',
          at: Date.now(),
          sessionId: 's1',
          providerState: { provider: 'custom', model: 'test-model', ...persisted },
        },
        { id: 'u2', from: 'me', kind: 'text', text: 'Again', at: Date.now(), sessionId: 's1' },
      ];
      await streamReply({ state: liveState, keys: {}, agent: chatAgent, history, onDelta: () => {} });
      const sameModel = requests.at(-1).messages.find((message: any) => message.role === 'assistant');
      assert.deepEqual(sameModel?.reasoning_details, persisted.details, 'details replayed after reload');

      liveState.settings.provider = 'openai';
      await streamReply({ state: liveState, keys: { openai: 'k' }, agent: chatAgent, history, onDelta: () => {} });
      const switched = requests.at(-1).messages;
      assert.ok(!switched.some((message: any) => message.reasoning_details), 'dropped on provider switch');
      console.log('REASONING-STATE CHECKS OK');
    } finally {
      fake.close();
    }
  }

  // Workspace context: manifest by default, pinned memory inline, bounded size.
  {
    const requests: any[] = [];
    const fake = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        requests.push(JSON.parse(raw));
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] })}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
      });
    });
    await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', () => resolve()));
    try {
      const address = fake.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const liveState = createSeedState();
      liveState.settings.provider = 'custom';
      liveState.settings.baseUrl = `http://127.0.0.1:${port}`;
      liveState.settings.model = 'test-model';
      const chatAgent = liveState.agents.find((item) => item.id === 'fashion')!;
      liveState.files.push({
        id: 'big-1',
        name: 'big.md',
        path: 'fashion/big.md',
        owner: chatAgent.name,
        agent: chatAgent.id,
        cover: 'person',
        rows: [],
        notes: 'X'.repeat(60_000),
        updatedAt: Date.now(),
      });
      liveState.files.push({
        id: 'pin-1',
        name: 'pinned.md',
        path: 'fashion/pinned.md',
        owner: chatAgent.name,
        agent: chatAgent.id,
        cover: 'person',
        rows: [],
        notes: 'PINNED-SECRET',
        updatedAt: Date.now(),
      });
      chatAgent.reads = ['pin-1'];
      liveState.mcpServers = [
        {
          id: 'exa',
          name: 'Exa',
          url: 'https://mcp.exa.ai/mcp',
          preset: 'exa',
          enabled: true,
          agentIds: [chatAgent.id],
          auth: 'none',
          allowPrivate: false,
          tools: [{ name: 'web_search_exa', description: 'Search the web with Exa', readOnlyHint: true }],
          addedAt: Date.now(),
        },
      ];
      await streamReply({
        state: liveState,
        keys: {},
        agent: chatAgent,
        history: [{ id: 'u1', from: 'me', kind: 'text', text: 'Hi', at: Date.now(), sessionId: 's1' }],
        onDelta: () => {},
      });
      const system = String(requests[0].messages[0].content);
      assert.match(system, /fashion\/big\.md/, 'manifest lists the path');
      assert.ok(!system.includes('X'.repeat(1000)), 'huge file body is not injected');
      assert.match(system, /PINNED-SECRET/, 'pinned memory file stays inline');
      assert.match(system, /Connected tool servers \(MCP\): Exa/, 'MCP servers summarized by name');
      assert.ok(!system.includes('web_search_exa'), 'MCP tool names are not duplicated into the prompt');
      assert.ok(system.length < 40_000, `prompt stays bounded (${system.length} chars)`);
      console.log('PROMPT-SIZE CHECKS OK');
    } finally {
      fake.close();
    }
  }

  // Usage measurement: reported tokens drive the compaction trigger.
  {
    const requests: any[] = [];
    const fake = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        requests.push(JSON.parse(raw));
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const send = (obj: unknown) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
        send({ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] });
        // Usage arrives in a final chunk with no choices, like OpenAI.
        send({ choices: [], usage: { prompt_tokens: 1234, completion_tokens: 56 } });
        res.write('data: [DONE]\n\n');
        res.end();
      });
    });
    await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', () => resolve()));
    try {
      const address = fake.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const liveState = createSeedState();
      liveState.settings.provider = 'openai';
      liveState.settings.model = 'gpt-4o-mini';
      liveState.settings.baseUrl = `http://127.0.0.1:${port}`;
      const chatAgent = liveState.agents.find((item) => item.id === 'fashion')!;
      let usage: { promptTokens: number; completionTokens: number } | undefined;
      await streamReply({
        state: liveState,
        keys: { openai: 'k' },
        agent: chatAgent,
        history: [{ id: 'u1', from: 'me', kind: 'text', text: 'Hi', at: Date.now(), sessionId: 's1' }],
        onDelta: () => {},
        onUsage: (value) => {
          usage = value;
        },
      });
      assert.deepEqual(usage, { promptTokens: 1234, completionTokens: 56 }, 'reported usage captured');
      assert.deepEqual(requests[0].stream_options, { include_usage: true }, 'usage requested where supported');

      // Measurement is parsed even when not requested.
      liveState.settings.provider = 'custom';
      let usage2: typeof usage;
      await streamReply({
        state: liveState,
        keys: {},
        agent: chatAgent,
        history: [{ id: 'u1', from: 'me', kind: 'text', text: 'Hi', at: Date.now(), sessionId: 's1' }],
        onDelta: () => {},
        onUsage: (value) => {
          usage2 = value;
        },
      });
      assert.ok(!('stream_options' in requests.at(-1)), 'not requested where unsupported');
      assert.equal(usage2?.promptTokens, 1234, 'usage still parsed when the provider sends it');

      // A measured prompt above the estimate triggers compaction even when the
      // character estimate says the history fits.
      const history: Message[] = Array.from({ length: 10 }, (_, index) => ({
        id: `m${index}`,
        from: index % 2 ? 'agent' : 'me',
        kind: 'text',
        text: 'x'.repeat(400),
        at: index,
      }));
      const estimated = estimateTokens(history);
      assert.equal(needsCompaction(history, 0, 128_000), false);
      assert.equal(needsCompaction(history, 0, 128_000, 30_000), true, 'measured prompt triggers compaction');
      assert.equal(
        needsCompaction(history, 0, 128_000, Math.max(0, estimated - 500)),
        false,
        'measurement never lowers the estimate',
      );
      console.log('USAGE CHECKS OK');
    } finally {
      fake.close();
    }
  }

  // Effective request profile: key-free, host only, provider-specific fields.
  {
    const settings = createSeedState().settings;
    settings.provider = 'openai';
    settings.model = 'o3-mini';
    settings.baseUrl = 'https://user:secret@api.openai.com/v1';
    const line = requestProfileLine(settings);
    assert.match(line, /openai · api\.openai\.com/);
    assert.ok(!line.includes('secret') && !line.includes('user:'), 'never shows credentials');
    assert.match(line, /max_completion_tokens/);
    assert.match(line, /sampling fixed/);
    assert.match(line, /reasoning/);

    settings.provider = 'nvidia';
    settings.model = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
    settings.baseUrl = 'https://integrate.api.nvidia.com/v1';
    const nvidiaLine = requestProfileLine(settings);
    assert.match(nvidiaLine, /nvidia · integrate\.api\.nvidia\.com/);
    assert.match(nvidiaLine, /max_tokens/);
    assert.match(nvidiaLine, /sampling set/);
    console.log('REQUEST-PROFILE CHECKS OK');
  }

  // Picked chat photos are filed into the workspace as binary entries.
  {
    const photoState = createSeedState();
    const photoAgent = photoState.agents.find((item) => item.id === 'fashion')!;
    const photo = {
      id: 'att-1',
      uri: 'file:///stub/chat-photos/photo-1.jpg',
      name: 'photo.jpg',
      type: 'image/jpeg',
      size: 1234,
    };
    const register = (entry: WorkspaceFile | null) => {
      if (entry && !fileAtPath(photoState, entry.path ?? entry.name)) photoState.files.push(entry);
      return entry;
    };
    const first = register(await filePhotoIntoWorkspace(photoAgent, photo));
    assert.ok(first, 'photo filed');
    assert.equal(first!.path, 'fashion/photos/photo-att-1.jpg');
    assert.equal(first!.binary, true);
    assert.equal(first!.mime, 'image/jpeg');
    assert.ok(fileAtPath(photoState, first!.path!), 'workspace entry registered');
    register(await filePhotoIntoWorkspace(photoAgent, photo));
    assert.equal(
      photoState.files.filter((item) => item.path === first!.path).length,
      1,
      're-sending the same attachment does not duplicate it',
    );
    assert.equal(await filePhotoIntoWorkspace(photoAgent, { id: 'att-2' }), null, 'nothing to file without a URI');
    console.log('PHOTO-WORKSPACE CHECKS OK');
  }

  // PLAN/BUILD/AUTO modes are enforced in the runner, not the prompt.
  {
    const modeState = createSeedState();
    const modeAgent = modeState.agents.find((item) => item.id === 'fashion')!;
    modeAgent.mode = 'plan';
    const planRunner = createToolRunner({
      state: modeState,
      agent: modeAgent,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
    });
    const refused = await planRunner.run({
      id: 'p1',
      name: 'write_workspace_file',
      arguments: JSON.stringify({ name: 'plan.md', rows: [['a', 'b']] }),
    });
    assert.equal(refused.step.ok, false);
    assert.match(refused.content, /Tool error \(blocked\)/);
    assert.match(refused.content, /PLAN mode/);
    assert.ok(!fileAtPath(modeState, 'fashion/plan.md'), 'PLAN mode wrote nothing');
    const read = await planRunner.run({ id: 'p2', name: 'list_workspace', arguments: '{}' });
    assert.equal(read.step.ok, true, 'reads still work in PLAN mode');

    modeAgent.mode = 'auto';
    const autoRunner = createToolRunner({
      state: modeState,
      agent: modeAgent,
      // Writes are on, but confirmation is: AUTO must skip the save card.
      allowWrites: true,
      confirmWrites: true,
      suggestSave: () => {},
      suggestDelete: () => {},
    });
    const autoWrite = await autoRunner.run({
      id: 'p3',
      name: 'write_workspace_file',
      arguments: JSON.stringify({ name: 'auto.md', rows: [['a', 'b']] }),
    });
    assert.equal(autoWrite.step.ok, true, autoWrite.content);
    assert.ok(fileAtPath(modeState, 'fashion/auto.md'), 'AUTO writes without the approval card');
    const autoDelete = await autoRunner.run({
      id: 'p4',
      name: 'delete_workspace_file',
      arguments: JSON.stringify({ path: 'fashion/auto.md' }),
    });
    assert.match(autoDelete.content, /confirmation card/i);
    assert.ok(fileAtPath(modeState, 'fashion/auto.md'), 'AUTO never deletes inline');

    const autoNoWrite = createToolRunner({
      state: modeState,
      agent: modeAgent,
      // The master write switch is off: AUTO must not override it.
      allowWrites: false,
      confirmWrites: true,
      suggestSave: () => {},
    });
    const autoRefused = await autoNoWrite.run({
      id: 'p5',
      name: 'write_workspace_file',
      arguments: JSON.stringify({ name: 'auto2.md', rows: [['a', 'b']] }),
    });
    assert.equal(autoRefused.step.ok, false, 'AUTO never overrides the master write switch');
    assert.ok(!fileAtPath(modeState, 'fashion/auto2.md'));
    console.log('MODE CHECKS OK');
  }

  // Delegation: Senku-only, bounded, and depth-1 (no delegation tool inside).
  {
    const delegateState = createSeedState();
    const senku = delegateState.agents.find((item) => item.id === 'builder')!;
    const calls: Array<{ agentId: string; task: string }> = [];
    const senkuRunner = createToolRunner({
      state: delegateState,
      agent: senku,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
      manageAgents: true,
      delegate: async (input) => {
        calls.push(input);
        return {
          content: '[Fashion Helper finished]\nPalette is muted neutrals.',
          step: { name: 'delegate_task', label: 'Delegated to Fashion Helper', ok: true },
        };
      },
    });
    assert.ok(senkuRunner.definitions.some((def) => def.function.name === 'delegate_task'), 'Senku can delegate');
    const delegated = await senkuRunner.run({
      id: 'd1',
      name: 'delegate_task',
      arguments: JSON.stringify({ agent: 'Fashion Helper', task: 'What palette suits me?' }),
    });
    assert.equal(delegated.step.ok, true);
    assert.match(delegated.content, /muted neutrals/);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].agentId, 'fashion');
    assert.equal(calls[0].task, 'What palette suits me?');

    const self = await senkuRunner.run({
      id: 'd2',
      name: 'delegate_task',
      arguments: JSON.stringify({ agent: 'builder', task: 'x' }),
    });
    assert.equal(self.step.ok, false, 'self-delegation refused');

    const ordinary = createToolRunner({
      state: delegateState,
      agent: delegateState.agents.find((item) => item.id === 'fashion')!,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
    });
    assert.ok(
      !ordinary.definitions.some((def) => def.function.name === 'delegate_task'),
      'ordinary agents cannot delegate',
    );
    console.log('DELEGATION CHECKS OK');
  }

  // Verification loop: every write reports the state it produced.
  {
    const verifyState = createSeedState();
    const verifyAgent = verifyState.agents.find((item) => item.id === 'fashion')!;
    const verifyRunner = createToolRunner({
      state: verifyState,
      agent: verifyAgent,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
      deleteMode: 'immediate',
    });
    const written = await verifyRunner.run({
      id: 'v1',
      name: 'write_workspace_file',
      arguments: JSON.stringify({ name: 'verify.md', rows: [['a', '1'], ['b', '2']] }),
    });
    assert.equal(written.step.ok, true, written.content);
    assert.match(written.content, /Saved 2 rows to fashion\/verify\.md\./);
    assert.match(written.content, /Read-back: fashion\/verify\.md now has 2 rows and \d+ note chars?\./);

    const appended = await verifyRunner.run({
      id: 'v2',
      name: 'append_workspace_log',
      arguments: JSON.stringify({ file: 'verify.md', entry: 'logged one line' }),
    });
    assert.equal(appended.step.ok, true, appended.content);
    assert.match(appended.content, /Read-back: fashion\/verify\.md now has 2 rows/);

    const copied = await verifyRunner.run({
      id: 'v3',
      name: 'copy_workspace_file',
      arguments: JSON.stringify({ from: 'fashion/verify.md', to: 'fashion/verify-copy.md' }),
    });
    assert.equal(copied.step.ok, true, copied.content);
    assert.match(copied.content, /Read-back: fashion\/verify-copy\.md now has 2 rows/);

    const moved = await verifyRunner.run({
      id: 'v4',
      name: 'move_workspace_file',
      arguments: JSON.stringify({ from: 'fashion/verify-copy.md', to: 'fashion/verify-moved.md' }),
    });
    assert.equal(moved.step.ok, true, moved.content);
    assert.match(moved.content, /Read-back: fashion\/verify-moved\.md now has 2 rows/);

    const deleted = await verifyRunner.run({
      id: 'v5',
      name: 'delete_workspace_file',
      arguments: JSON.stringify({ path: 'fashion/verify-moved.md' }),
    });
    assert.equal(deleted.step.ok, true, deleted.content);
    assert.match(deleted.content, /Read-back: fashion\/verify-moved\.md does not exist now\./);
    console.log('VERIFICATION CHECKS OK');
  }

  // External links are approval-gated; clipboard tools round-trip.
  {
    const opsState = createSeedState();
    const opsAgent = opsState.agents.find((item) => item.id === 'fashion')!;
    const cards: Array<{ url: string; title?: string }> = [];
    let opened = '';
    const opsRunner = createToolRunner({
      state: opsState,
      agent: opsAgent,
      allowWrites: true,
      confirmWrites: false,
      allowExternalWrites: true,
      suggestSave: () => {},
      suggestOpen: (input) => cards.push(input),
      openExternal: (url) => {
        opened = url;
      },
    });
    const asked = await opsRunner.run({
      id: 'o1',
      name: 'open_external',
      arguments: JSON.stringify({ url: 'https://example.com/x', title: 'Example' }),
    });
    assert.equal(asked.step.ok, true, asked.content);
    assert.match(asked.content, /Nothing opens until the user taps Open/);
    assert.deepEqual(cards, [{ url: 'https://example.com/x', title: 'Example' }]);
    assert.equal(opened, '', 'card mode does not open by itself');

    const immediate = createToolRunner({
      state: opsState,
      agent: opsAgent,
      allowWrites: true,
      confirmWrites: false,
      allowExternalWrites: true,
      suggestSave: () => {},
      openMode: 'immediate',
      openExternal: (url) => {
        opened = url;
      },
    });
    const didOpen = await immediate.run({
      id: 'o2',
      name: 'open_external',
      arguments: JSON.stringify({ url: 'https://example.com/y' }),
    });
    assert.equal(didOpen.step.ok, true, didOpen.content);
    assert.equal(opened, 'https://example.com/y');

    const bad = await opsRunner.run({
      id: 'o3',
      name: 'open_external',
      arguments: JSON.stringify({ url: 'javascript:alert(1)' }),
    });
    assert.equal(bad.step.ok, false, 'unsafe schemes refused');

    const copied = await opsRunner.run({
      id: 'o4',
      name: 'copy_to_clipboard',
      arguments: JSON.stringify({ text: 'hello clipboard' }),
    });
    assert.equal(copied.step.ok, true, copied.content);
    const read = await opsRunner.run({ id: 'o5', name: 'read_clipboard', arguments: '{}' });
    assert.match(read.content, /hello clipboard/);

    const planRunner = createToolRunner({
      state: opsState,
      agent: { ...opsAgent, mode: 'plan' },
      allowWrites: true,
      confirmWrites: false,
      allowExternalWrites: true,
      suggestSave: () => {},
      suggestOpen: () => {},
    });
    const planOpen = await planRunner.run({
      id: 'o6',
      name: 'open_external',
      arguments: JSON.stringify({ url: 'https://example.com/z' }),
    });
    assert.match(planOpen.content, /PLAN mode/);
    console.log('EXTERNAL CHECKS OK');
  }

  // Calendar is read-only and permission-gated.
  {
    const calState = createSeedState();
    const calAgent = calState.agents.find((item) => item.id === 'fashion')!;
    const calRunner = createToolRunner({
      state: calState,
      agent: calAgent,
      allowWrites: false,
      confirmWrites: false,
      suggestSave: () => {},
    });
    const cal = await calRunner.run({
      id: 'c1',
      name: 'read_calendar',
      arguments: JSON.stringify({ days: 7 }),
    });
    assert.equal(cal.step.ok, true, cal.content);
    assert.match(cal.content, /Standup/);
    assert.match(cal.content, /Dentist/);
    assert.ok(!/Old event/.test(cal.content), 'past events excluded');
    assert.ok(
      cal.content.indexOf('Standup') < cal.content.indexOf('Dentist'),
      'events sorted by start time',
    );

    process.env.SMAR_CALENDAR_DENIED = '1';
    try {
      const denied = await calRunner.run({ id: 'c2', name: 'read_calendar', arguments: '{}' });
      assert.equal(denied.step.ok, false);
      assert.match(denied.content, /Tool error \(blocked\)/);
    } finally {
      delete process.env.SMAR_CALENDAR_DENIED;
    }
    console.log('CALENDAR CHECKS OK');
  }

  // Walk math measures loops and filters noise; the walk tools log totals.
  {
    const walk = createWalkAccumulator();
    const base = { latitude: 27.7172, longitude: 85.324 };
    walk.add({ ...base, accuracy: 5, at: 0 });
    const north = walk.add({ latitude: 27.7182, longitude: 85.324, accuracy: 5, at: 60_000 });
    assert.ok(Math.abs(north - 111) < 3, `~111 m north, got ${north.toFixed(1)}`);
    // Coming back near the start still adds distance: a loop is not a chord.
    const loop = walk.add({ latitude: 27.7172, longitude: 85.3241, accuracy: 5, at: 120_000 });
    assert.ok(loop > 200, `loop counted, got ${loop.toFixed(1)}`);
    assert.equal(walk.add({ latitude: 27.8, longitude: 85.4, accuracy: 100, at: 180_000 }), loop, 'bad accuracy ignored');
    assert.equal(walk.add({ latitude: 27.9, longitude: 85.5, accuracy: 5, at: 181_000 }), loop, 'impossible jump ignored');
    assert.equal(walk.add({ latitude: 27.71721, longitude: 85.32411, accuracy: 5, at: 182_000 }), loop, 'jitter ignored');

    const walkState = createSeedState();
    const walkAgent = walkState.agents.find((item) => item.id === 'fitness')!;
    let stopped = false;
    const walkRunner = createToolRunner({
      state: walkState,
      agent: walkAgent,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
      walk: {
        start: async () => 'Walk tracking started.',
        stop: async () => {
          stopped = true;
          return { km: 2.4, minutes: 30, points: 120 };
        },
        status: () => '1.20 km so far in 15 min (60 points).',
      },
    });
    const started = await walkRunner.run({ id: 'w1', name: 'start_walk', arguments: '{}' });
    assert.match(started.content, /Walk tracking started/);
    const status = await walkRunner.run({ id: 'w2', name: 'walk_status', arguments: '{}' });
    assert.match(status.content, /1\.20 km/);
    const ended = await walkRunner.run({ id: 'w3', name: 'stop_walk', arguments: '{}' });
    assert.ok(stopped, 'tracker stopped');
    assert.match(ended.content, /2\.40 km/);
    assert.match(ended.content, /walk-log\.md/);
    const log = fileAtPath(walkState, 'fitness/walk-log.md');
    assert.ok(log && /walked 2\.40 km in 30 min/.test(log.notes ?? ''), 'walk logged to the workspace');
    const clock = await walkRunner.run({ id: 'w4', name: 'current_time', arguments: '{}' });
    assert.match(clock.content, new RegExp(String(new Date().getFullYear())));
    console.log('WALK CHECKS OK');
  }

  // Clearing memory deletes only files owned by that agent.
  const removed = clearAgentMemory(state, agent.id);
  assert.ok(removed >= 1);
  assert.ok(!state.files.some((file) => filePath(file).startsWith(`${agentFolder(agent)}/`)));
  assert.ok(state.files.some((item) => item.name === 'profile.md'), 'shared file survives');
  assert.ok(state.files.some((item) => filePath(item) === 'fashion/style-profile.md'), 'other agent folder untouched');

  console.log('SMOKE OK —', {
    agents: state.agents.length,
    files: state.files.length,
    cleared: removed,
  });
}

main().catch((error) => { console.error(error); process.exit(1); });
