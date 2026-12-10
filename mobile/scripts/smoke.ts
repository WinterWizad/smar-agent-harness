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
import { applyCompaction, estimateTokens, localSummary } from '../src/lib/sessions';
import { draftFromSpec, heuristicSpec } from '../src/services/builder';
import { createToolRunner } from '../src/services/tools';
import { createServer } from 'node:http';
import type { Message } from '../src/types';

async function main() {
  const state = createSeedState();

  // Builder heuristics pick a sensible blueprint.
  const spec = heuristicSpec('one that plans meals from my pantry and grocery list');
  assert.equal(spec.name, 'Meal Prep Coach');
  assert.ok(spec.memoryFiles.includes('pantry.md'));

  const draft = draftFromSpec('one that plans meals from my pantry', spec);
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
    // Senku cannot edit itself either.
    const builder = state.agents.find((a) => a.id === 'builder')!;
    const builderRunner = createToolRunner({
      state, agent: builder, allowWrites: true, confirmWrites: false, suggestSave: () => {},
    });
    const senkuEdit = await builderRunner.run({
      id: 'self4', name: 'update_self', arguments: JSON.stringify({ tone: 'chaotic' }),
    });
    assert.equal(senkuEdit.step.ok, false);
    assert.notEqual(builder.tone, 'chaotic');
    console.log('SELF CHECKS OK');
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
