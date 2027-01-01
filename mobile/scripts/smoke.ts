/**
 * Pure-logic smoke test (no React Native runtime needed).
 * Run with: npx tsx scripts/smoke.ts
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createSeedState, SNAPSHOT_VERSION } from '../src/data/seed';
import {
  isNearScrollBottom,
  shouldFollowContentResize,
  shouldScrollOnMessageEvent,
} from '../src/lib/chatScroll';
import {
  agentFolder,
  approveDraftOnce,
  canAgentReadFile,
  clearAgentMemory,
  cloneFileForCopy,
  createAgentFromDraft,
  deleteAgent,
  deleteWorkspaceFolder,
  fileAtPath,
  fileById,
  filePath,
  isTempWorkspaceFile,
  pruneOrphanedAgentFiles,
  pruneTempFiles,
  recordMemory,
  readableFiles,
  removeWorkspaceFile,
  scopedWritePath,
  TEMP_LOG_TTL_MS,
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
import {
  buildChatPayload,
  DEFAULT_MAX_ROUNDS,
  historyToApi,
  mergeReasoning,
  parseChunk,
  reasoningReplayFields,
  runVerifierCompletion,
  streamReply,
  summarizeHistory,
  systemPrompt,
} from '../src/services/llm';
import {
  CAPABILITY_PRESETS,
  clearUnsupportedReasoningCache,
  isReasoningEndpointUnsupported,
  modelProfileFor,
  normalizeCapabilitySettings,
  requestProfileLine,
  verifierProfileFor,
} from '../src/lib/modelProfile';
import { filePhotoIntoWorkspace } from '../src/lib/photoWorkspace';
import { createWalkAccumulator } from '../src/lib/walk';
import { sanitizeMessageCards } from '../src/lib/cards';
import { groupToolSteps, toolGroupLines } from '../src/lib/toolLog';
import { createToolRunner } from '../src/services/tools';
import { readTextWindow } from '../src/lib/textWindow';
import {
  defaultTerminalAccess,
  normalizeTerminalSettings,
  TERMINAL_SETTING_BOUNDS,
} from '../src/lib/terminalState';
import {
  IMPORT_LEDGER_MAX_ENTRIES,
  IMPORT_LEDGER_RETENTION_MS,
  IMPORT_LEDGER_VERSION,
  ImportLedger,
  ImportLedgerCorruptError,
  parseLedger,
} from '../src/lib/importLedger';
import {
  PageRefRegistry,
  checkNavigation,
  checkRedirectChain,
  guardAction,
} from '../src/services/browser/policy';
import { compileSnapshot } from '../src/services/browser/snapshot';
import { browserRpcParams, validateBrowserResult } from '../src/services/browser/browserRpc';
import { isEffectfulBrowserTool, parseBrowserCall } from '../src/services/browser/contract';
import {
  buildUploadBatch,
  prepareUploads,
  uploadApprovalTarget,
} from '../src/services/browser/browserUploads';
import { buildBrowserViewModel, inspectAddress } from '../src/services/browser/browserViewModel';
import { deriveDownloadStaging, prepareDownloadSend, sendLabel } from '../src/services/browser/downloadStaging';
import { describeClearData, previewClearData } from '../src/services/browser/dataControls';
import {
  EMPTY_BROWSER_SESSION,
  reduceBrowserClosed,
  reduceBrowserError,
  reduceBrowserResult,
  safeBrowserUrl,
} from '../src/services/browser/browserSession';
import { getBrowserRuntime, resetBrowserRuntime, setBrowserRuntime } from '../src/services/browser/runtime';
import { describePageHost } from '../src/services/browser/pageHost';
import { gateNavigation } from '../src/services/browser/navigationGate';
import {
  buildDownloadBatch,
  downloadApprovalTarget,
  downloadsToInbox,
  prepareDownloads,
  verifyDownloads,
} from '../src/services/browser/browserDownloads';
import {
  buildStorageView,
  createBreakdownCache,
  formatStorageBytes,
  validateStorageSnapshot,
} from '../src/services/storage/storageBreakdown';
import {
  agentMayUseTerminal,
  canBatchInParallel,
  checkSessionAccess,
  isMutatingTerminalTool,
  parseTerminalCall,
  type SessionFacts,
  type SessionSummary,
} from '../src/services/terminal/contract';
import { LIMITS, PROTOCOL_VERSION, GUEST_FRAME_TYPES, SESSION_STATES } from '../src/services/terminal/protocol';
import { buildTerminalViewModel, describeError } from '../src/services/terminal/viewModel';
import { isPowerBuild } from '../src/lib/buildFlavor';
import { Sha256, sha256Hex, sha256HexAsync, sha256HexText } from '../src/lib/sha256';
import { utf8Encode } from '../src/lib/utf8';
import { describeOutbox, describeSend, reviewImport } from '../src/services/terminal/bridgeViewModel';
import { derivePackManager, describePackJob, mergePackJobs, removalPrompt, validatePackJob, validatePackList } from '../src/services/terminal/packManager';
import { approvalKindOptions, buildApprovalView, describeDecision, filterApprovals, validateApprovalList } from '../src/services/terminal/approvalViewModel';
import { auditTime, auditTone, filterAuditEntries } from '../src/services/terminal/auditViewer';
import { outboxImportTarget, packRemovalTarget } from '../src/services/terminal/approvalTargets';
import {
  buildDiagnosticsView,
  buildDiagnosticsShareText,
  validateDiagnosticsBundle,
} from '../src/services/diagnostics/diagnostics';
import { clockTime, filterLogLines } from '../src/services/diagnostics/logViewer';
import {
  DEFAULT_WAIT_TIMEOUT_MS,
  WAIT_RETRY_DELAY_MS,
  clampWaitTimeout,
  describeWait,
  isTerminalState,
  nextWaitDelay,
} from '../src/services/terminal/sessionWait';
import {
  FOLLOW_THRESHOLD_PX,
  followsAfterScroll,
  gapSummary,
  splitGapMarkers,
  viewerStatus,
} from '../src/services/terminal/scrollback';
import { describeTerminalSurfaceHost } from '../src/services/terminal/surfaceHost';
import { describeGap, gapFromCommands, canDismissRecovered, reattachFor } from '../src/services/terminal/reattach';
import { buildSessionExport } from '../src/services/terminal/exportLog';
import {
  buildSettingsSync,
  engineSettingsFromLocal,
  validateSettingsSnapshot,
  validateSettingsUpdate,
} from '../src/services/terminal/settingsSync';
import { importLedger, importOutboxBatch, resetImportLedger, workspaceImportTarget } from '../src/services/terminal/bridgeService';
import {
  RPC_METHODS,
  rpcError,
  validateEngineEvent,
  validateEngineSnapshot,
  validateRpcRequest,
  validateRpcResponse,
  type RpcRequest,
  type RpcResponse,
} from '../src/services/terminal/rpc';
import {
  LoopbackBrowserClient,
  LoopbackEngine,
  LoopbackTerminalClient,
  RpcCallError,
  SessionEventCursor,
} from '../src/services/terminal/loopback';
import { wakeAndOpenManagedApp } from '../src/services/terminal/appLauncher';
import { browserStore, resetBrowserStore } from '../src/services/browser/browserStore';
import {
  MAX_FRAME_PAYLOAD_BYTES,
  decodeFrame,
  encodeFrame,
  frameTypeCode,
  frameTypeFromCode,
} from '../src/services/terminal/frames';
import {
  JOURNAL_VERSION,
  ProvisioningJournal,
  ProvisioningJournalCorruptError,
  parseJournal,
} from '../src/services/terminal/provisioningJournal';
import { decodeGuestMessage, encodeGuestMessage, type GuestMessage } from '../src/services/terminal/guestMessages';
import {
  baseRepairPlan,
  missingDependencies,
  planInstall,
  planRemoval,
  validatePackManifest,
  verifyOwnedFile,
  type PackManifest,
  type PackRegistry,
} from '../src/services/terminal/packs';
import { DEFAULT_ANSI_STYLE, prepareAnsi } from '../src/services/terminal/ansi';
import { AuditLog, redactSecrets } from '../src/services/terminal/auditLog';
import { auditFileStore } from '../src/services/terminal/auditLogStore';
import {
  recordInboxSend,
  recordOutboxImport,
  recordOverwrite,
  recordShellAccess,
  uiCorrelation,
} from '../src/services/terminal/auditService';
import { verifyReleaseManifest, type VerifyContext } from '../src/services/terminal/releaseManifest';
import {
  describeResolvedRelease,
  fetchEngineApk,
  formatReleaseSize,
  handOffEngineInstall,
  prepareEngineInstall,
  resolveEngineRelease,
} from '../src/services/terminal/releaseInstall';
import { createReleaseRuntime, validateReleaseFeedConfig } from '../src/services/terminal/releaseConfig';
import { describeReleaseFeed } from '../src/services/terminal/releaseStatus';
import { createReleaseEnvironment, safeReleaseUrl } from '../src/services/terminal/releaseEnvironment';
import { configureTerminalRuntime, configureTerminalRelease } from '../src/services/terminal/boot';
import { getTerminalRuntime, resetTerminalRuntime } from '../src/services/terminal/runtime';
import { buildEngineSetup } from '../src/services/terminal/engineSetup';
import { TerminalRendererModel, gapMarker } from '../src/services/terminal/renderer';
import { TERMINAL_KEYS, applyModifiers, nextModifiers } from '../src/services/terminal/keys';
import {
  buildManifest,
  parseManifest,
  safeEntryName,
  serializeManifest,
  validateManifest,
} from '../src/services/terminal/bridgeManifest';
import { CursorRegistry, DeliveryWindow, SessionLog } from '../src/services/terminal/sessionLog';
import {
  MAX_STORAGE_RESERVATIONS,
  STORAGE_LEDGER_VERSION,
  StorageLedger,
  StorageLedgerCorruptError,
  parseStorageLedger,
} from '../src/services/terminal/storageLedger';
import {
  APPROVAL_BOOK_VERSION,
  ApprovalBook,
  ApprovalBookCorruptError,
  MAX_APPROVALS,
  parseApprovalBook,
} from '../src/services/terminal/approvals';
import {
  NOTE_TEXT_LIMIT_BYTES,
  chooseRepresentation,
  importIdFor,
  noteText,
  runOutboxImport,
  type ImportWrite,
} from '../src/services/terminal/importFlow';
import { File } from 'expo-file-system';
import type { TerminalClient } from '../src/services/terminal/client';
import type { BrowserClient } from '../src/services/browser/client';
import type { RawSnapshot } from '../src/services/browser/snapshot';
import {
  BrowserController,
  MAX_DOWNLOAD_BYTES,
  MAX_STAGED_DOWNLOADS,
  type BrowserAction,
  type DownloadRecord,
} from '../src/services/browser/controller';
import { createServer } from 'node:http';
import type { Message, Settings, WorkspaceFile } from '../src/types';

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
    // Notifications & scheduling: must be advertised to regular (non-builder)
    // agents too, not gated behind manageAgents.
    const nonBuilderRunner = createToolRunner({
      state,
      agent,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
      manageAgents: false,
    });
    const nonBuilderNames = new Set(nonBuilderRunner.definitions.map((d) => d.function.name));
    for (const toolName of [
      'send_notification',
      'schedule_reminder',
      'schedule_daily_job',
      'list_scheduled_jobs',
      'cancel_scheduled_job',
      'update_scheduled_job',
    ]) {
      assert.ok(nonBuilderNames.has(toolName), `non-builder agent definitions include ${toolName}`);
    }
    assert.ok(!nonBuilderNames.has('list_mcp_servers'), 'non-builder agent definitions omit MCP management');
    assert.ok(!nonBuilderNames.has('draft_agent'), 'non-builder agent definitions omit agent management');
    const regularPrompt = systemPrompt(state, agent);
    assert.match(regularPrompt, /send_notification.*schedule_reminder.*schedule_daily_job/);

    // Senku autonomous CRUD + granting capabilities to another agent (e.g. Bookkeeper):
    const senku = state.agents.find((item) => item.id === 'builder')!;
    assert.equal(senku.autoApprove, true);
    assert.equal(senku.canManageAgents, true);
    let senkuDeletesSuggested = 0;
    let senkuSavesSuggested = 0;
    const senkuRunner = createToolRunner({
      state,
      agent: senku,
      allowWrites: true,
      confirmWrites: true,
      manageAgents: true,
      suggestSave: () => {
        senkuSavesSuggested += 1;
      },
      suggestDelete: () => {
        senkuDeletesSuggested += 1;
      },
    });
    const senkuWrite = await senkuRunner.run({
      id: 'c-senku-w',
      name: 'write_workspace_file',
      arguments: JSON.stringify({
        name: 'general/auto-note.md',
        rows: [['Status', 'Created autonomously']],
      }),
    });
    assert.equal(senkuWrite.step.ok, true, senkuWrite.content);
    assert.equal(senkuSavesSuggested, 0, 'Senku writes immediately without save card');
    assert.ok(fileAtPath(state, 'general/auto-note.md'));
    const senkuDeleteFile = await senkuRunner.run({
      id: 'c-senku-d',
      name: 'delete_workspace_file',
      arguments: JSON.stringify({ path: 'general/auto-note.md' }),
    });
    assert.equal(senkuDeleteFile.step.ok, true, senkuDeleteFile.content);
    assert.equal(senkuDeletesSuggested, 0, 'Senku deletes immediately without delete card');
    assert.equal(fileAtPath(state, 'general/auto-note.md'), undefined);

    // create_agent -> update_agent (granting full capabilities to Bookkeeper) -> delete_agent:
    const createdBk = await senkuRunner.run({
      id: 'c-bk-create',
      name: 'create_agent',
      arguments: JSON.stringify({
        name: 'Bookkeeper',
        role: 'Tracks ledger entries',
      }),
    });
    assert.equal(createdBk.step.ok, true, createdBk.content);
    const bk = state.agents.find((item) => item.name === 'Bookkeeper')!;
    assert.ok(bk, 'Bookkeeper created immediately');
    assert.equal(Boolean(bk.autoApprove), false);
    const grantedBk = await senkuRunner.run({
      id: 'c-bk-grant',
      name: 'update_agent',
      arguments: JSON.stringify({
        agent: 'Bookkeeper',
        mode: 'auto',
        autoApprove: true,
        canManageAgents: true,
        terminalAccess: true,
        addFiles: ['ledger.md'],
        knowledge: 'Double-entry bookkeeping rules and reconciliation checks.',
      }),
    });
    assert.equal(grantedBk.step.ok, true, grantedBk.content);
    assert.equal(bk.autoApprove, true);
    assert.equal(bk.canManageAgents, true);
    assert.equal(bk.terminalAccess, true);
    assert.ok(fileAtPath(state, `${bk.id}/expertise.md`));
    const bkRunner = createToolRunner({
      state,
      agent: bk,
      allowWrites: false,
      confirmWrites: true,
      manageAgents: bk.canManageAgents === true,
      suggestSave: () => {},
      suggestDelete: () => {},
    });
    const bkNames = new Set(bkRunner.definitions.map((d) => d.function.name));
    assert.ok(bkNames.has('create_agent'));
    assert.ok(bkNames.has('delete_agent'));
    assert.ok(bkNames.has('update_agent'));
    assert.match(systemPrompt(state, bk), /Autonomous CRUD/);
    const bkWrite = await bkRunner.run({
      id: 'c-bk-w',
      name: 'write_workspace_file',
      arguments: JSON.stringify({ name: 'ledger.md', rows: [['2026-12-25', '₹500']] }),
    });
    assert.equal(bkWrite.step.ok, true, bkWrite.content);
    const bkDeleteFile = await bkRunner.run({
      id: 'c-bk-df',
      name: 'delete_workspace_file',
      arguments: JSON.stringify({ path: `${bk.id}/ledger.md` }),
    });
    assert.equal(bkDeleteFile.step.ok, true, bkDeleteFile.content);

    const refuseDeleteSenku = await senkuRunner.run({
      id: 'c-del-senku',
      name: 'delete_agent',
      arguments: JSON.stringify({ agent: 'builder' }),
    });
    assert.equal(refuseDeleteSenku.step.ok, false);
    const deletedBk = await senkuRunner.run({
      id: 'c-del-bk',
      name: 'delete_agent',
      arguments: JSON.stringify({ agent: 'Bookkeeper' }),
    });
    assert.equal(deletedBk.step.ok, true, deletedBk.content);
    assert.equal(state.agents.find((item) => item.id === bk.id), undefined);

    // Chat scroll stability helpers:
    assert.equal(isNearScrollBottom({ offsetY: 100, viewportHeight: 600, contentHeight: 1500 }), false);
    assert.equal(isNearScrollBottom({ offsetY: 820, viewportHeight: 600, contentHeight: 1500 }), true);
    assert.equal(shouldFollowContentResize({ isStreaming: false, isNearBottom: true }), false);
    assert.equal(shouldFollowContentResize({ isStreaming: true, isNearBottom: false }), false);
    assert.equal(shouldFollowContentResize({ isStreaming: true, isNearBottom: true }), true);
    assert.equal(shouldScrollOnMessageEvent({ reason: 'card-action', isNearBottom: true }), false);
    assert.equal(shouldScrollOnMessageEvent({ reason: 'tool-step', isNearBottom: true }), false);
    assert.equal(shouldScrollOnMessageEvent({ reason: 'agent-append', isNearBottom: false }), false);
    assert.equal(shouldScrollOnMessageEvent({ reason: 'user-send', isNearBottom: false }), true);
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
    // update_self: an ordinary agent proposes ONLY its own tone/role via an
    // approval card (even when confirmWrites is false), forbidden fields are
    // ignored, and nothing is written to learning-log.md before approval.
    let stagedSelf: {
      fileName: string;
      appendToNotes?: string;
      agentPatch?: { agentId: string; tone?: string; role?: string };
    } | null = null;
    const selfRunner = createToolRunner({
      state, agent, allowWrites: true, confirmWrites: false,
      suggestSave: (card) => { stagedSelf = card; },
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
    assert.equal(selfEdit.step.pending, true, 'update_self awaits approval');
    assert.equal(agent.tone, beforeTone, 'tone unchanged before approval');
    assert.equal(agent.role, beforeRole, 'role unchanged before approval');
    assert.equal(agent.name, beforeName, 'name is not self-editable');
    assert.equal(agent.memoryMode, beforeMode, 'memory mode is not self-editable');
    assert.equal(otherBefore?.tone, otherTone, 'other agent untouched');
    assert.equal(stagedSelf?.agentPatch?.agentId, agent.id);
    assert.equal(stagedSelf?.agentPatch?.tone, 'concise, warm');
    assert.equal(stagedSelf?.agentPatch?.role, 'Meal plans that respect my budget');
    assert.match(stagedSelf?.appendToNotes ?? '', /self-change/);
    assert.match(stagedSelf?.appendToNotes ?? '', /user corrected me/);
    assert.equal(fileAtPath(state, `${agentFolder(agent)}/learning-log.md`), undefined, 'no log written before approval');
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
    assert.equal(agent.tone, beforeTone, 'gated change not applied');
    // Writes disabled: refused.
    const noWriteRunner = createToolRunner({
      state, agent, allowWrites: false, confirmWrites: false, suggestSave: () => {},
    });
    const refused = await noWriteRunner.run({
      id: 'self3', name: 'update_self', arguments: JSON.stringify({ tone: 'formal' }),
    });
    assert.equal(refused.step.ok, false);
    assert.equal(agent.tone, beforeTone);
    // Senku refuses self persona changes (fixed persona).
    const builder = state.agents.find((a) => a.id === 'builder')!;
    const builderPrevTone = builder.tone;
    const builderRunner = createToolRunner({
      state, agent: builder, allowWrites: true, confirmWrites: false, suggestSave: () => {},
    });
    const senkuEdit = await builderRunner.run({
      id: 'self4', name: 'update_self', arguments: JSON.stringify({ tone: 'chaotic' }),
    });
    assert.equal(senkuEdit.step.ok, false, senkuEdit.content);
    assert.equal(builder.tone, builderPrevTone);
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
    // update_self ALWAYS requires user approval via suggestSave (even when confirmWrites is false)
    // and never mutates the agent before approval.
    let copyCard: { agentPatch?: { agentId: string; tone?: string }; appendToNotes?: string } | null = null;
    const prevTone = agent.tone;
    const olderCopy = { ...agent };
    const copyRunner = createToolRunner({
      state, agent: olderCopy, allowWrites: true, confirmWrites: false,
      suggestSave: (input) => { copyCard = input; },
    });
    const copyRes = await copyRunner.run({
      id: 'self-copy', name: 'update_self', arguments: JSON.stringify({ tone: 'patient' }),
    });
    assert.equal(copyRes.step.pending, true, 'update_self returns pending approval');
    assert.equal(agent.tone, prevTone, 'agent tone unchanged before approval');
    assert.equal(copyCard?.agentPatch?.tone, 'patient', 'save card carries proposed tone');
    assert.ok(copyCard?.appendToNotes?.includes('tone: patient'), 'learning-log line staged on card');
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

    // Bound: three continuations, then an honest note instead of a silent stop.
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
      assert.equal(capRun.requests.length, 4, 'initial round + three continuations');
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
    assert.match(listed.content, /middle omitted/, 'spilled preview keeps head + tail with middle-omission marker');
    const spilled = spillState.files.find((item) => /(^|\/)tool-output\//.test(filePath(item)));
    assert.ok(spilled, 'spill file exists in the workspace');
    assert.ok(filePath(spilled!).startsWith('temp/tool-output/'), 'spill file goes into temp/tool-output/');
    assert.equal(spilled!.agent, null, 'spill file does not count as agent-owned memory');
    assert.equal(isTempWorkspaceFile(spilled!), true);
    assert.ok((spilled!.notes ?? '').length > 8000, 'full output kept on disk');

    // Default list_workspace hides temp/ files so they do not crowd the workspace.
    const listedClean = await runner.run({ id: 'c1b', name: 'list_workspace', arguments: '{}' });
    assert.ok(!listedClean.content.includes(filePath(spilled!)), 'default list_workspace omits temp logs');

    // The spilled file pages without spilling again.
    const page1 = await runner.run({
      id: 'c2', name: 'read_workspace_file', arguments: JSON.stringify({ name: filePath(spilled!) }),
    });
    assert.match(page1.content, /chars 0-8000 of \d+/);
    const page2 = await runner.run({
      id: 'c3', name: 'read_workspace_file', arguments: JSON.stringify({ name: filePath(spilled!), offset: 4000 }),
    });
    assert.match(page2.content, /chars 4000-/);
    assert.ok(!/saved to /.test(page2.content), 'paged read does not spill again');

    // Temp pruning keeps fresh logs and removes logs older than 24h.
    assert.equal(pruneTempFiles(spillState, Date.now()).length, 0);
    assert.equal(pruneTempFiles(spillState, Date.now() + TEMP_LOG_TTL_MS + 1000).length, 1);
    assert.equal(spillState.files.some((item) => item.id === spilled!.id), false);

    // Folder deletion & orphaned agent folder cleanup:
    const folderState = createSeedState();
    const senkuOp = folderState.agents.find((item) => item.id === 'builder')!;
    const fashionOp = folderState.agents.find((item) => item.id === 'fashion')!;
    folderState.files.push(
      {
        id: 'f-cf-1',
        name: 'a.md',
        path: 'custom-folder/a.md',
        owner: 'Senku',
        agent: null,
        cover: 'flask',
        rows: [['k', 'v']],
        notes: '',
        updatedAt: Date.now(),
      },
      {
        id: 'f-cf-2',
        name: 'b.md',
        path: 'custom-folder/sub/b.md',
        owner: 'Senku',
        agent: null,
        cover: 'flask',
        rows: [['k', 'v']],
        notes: '',
        updatedAt: Date.now(),
      },
      {
        id: 'f-orphan-1',
        name: 'context.md',
        path: 'ghost/context.md',
        owner: 'Ghost',
        agent: 'ghost',
        cover: 'person',
        rows: [['Helper', 'Ghost']],
        notes: '',
        updatedAt: Date.now(),
      },
      {
        id: 'f-orphan-2',
        name: 'notes.md',
        path: 'ghost/notes.md',
        owner: 'Ghost',
        agent: null,
        cover: 'person',
        rows: [],
        notes: 'orphaned',
        updatedAt: Date.now(),
      },
    );
    const senkuFolderRunner = createToolRunner({
      state: folderState,
      agent: senkuOp,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
    });
    const delFolder = await senkuFolderRunner.run({
      id: 'c-del-folder',
      name: 'delete_workspace_folder',
      arguments: JSON.stringify({ folder: 'custom-folder' }),
    });
    assert.equal(delFolder.step.ok, true, delFolder.content);
    assert.equal(folderState.files.some((f) => filePath(f).startsWith('custom-folder/')), false);

    const fashionFolderRunner = createToolRunner({
      state: folderState,
      agent: fashionOp,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
    });
    const blockedFolder = await fashionFolderRunner.run({
      id: 'c-block-folder',
      name: 'delete_workspace_folder',
      arguments: JSON.stringify({ folder: 'trip' }),
    });
    assert.equal(blockedFolder.step.ok, false);

    const prunedOrphans = pruneOrphanedAgentFiles(folderState);
    assert.equal(prunedOrphans.length, 2);
    assert.equal(folderState.files.some((f) => filePath(f).startsWith('ghost/')), false);
    assert.ok(fileAtPath(folderState, 'profile.md'), 'shared root files preserved');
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
      assert.equal(needsCompaction(history, 0, 128_000, MAX_CONTEXT_BUDGET + 6000), true, 'measured prompt triggers compaction');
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

    // Clipboard writes are external side effects: a card first, unless the
    // caller explicitly asked for immediate mode (tests/headless).
    const clipboardCards: string[] = [];
    const clipboardRunner = createToolRunner({
      state: opsState,
      agent: opsAgent,
      allowWrites: true,
      confirmWrites: false,
      allowExternalWrites: true,
      suggestSave: () => {},
      suggestClipboard: (input) => clipboardCards.push(input.text),
    });
    const askedCopy = await clipboardRunner.run({
      id: 'o4',
      name: 'copy_to_clipboard',
      arguments: JSON.stringify({ text: 'hello clipboard' }),
    });
    assert.equal(askedCopy.step.ok, true, askedCopy.content);
    assert.match(askedCopy.content, /Do not claim it is copied yet/);
    assert.deepEqual(clipboardCards, ['hello clipboard'], 'the card carries the text');
    const beforeCopy = await opsRunner.run({ id: 'o5', name: 'read_clipboard', arguments: '{}' });
    assert.match(beforeCopy.content, /empty or holds no text/, 'card mode does not copy by itself');

    const noSink = await opsRunner.run({
      id: 'o6',
      name: 'copy_to_clipboard',
      arguments: JSON.stringify({ text: 'nowhere to approve' }),
    });
    assert.equal(noSink.step.ok, false, 'no card sink and no immediate mode refuses');

    const immediateClip = createToolRunner({
      state: opsState,
      agent: opsAgent,
      allowWrites: true,
      confirmWrites: false,
      allowExternalWrites: true,
      suggestSave: () => {},
      clipboardMode: 'immediate',
    });
    const copied = await immediateClip.run({
      id: 'o7',
      name: 'copy_to_clipboard',
      arguments: JSON.stringify({ text: 'hello clipboard' }),
    });
    assert.equal(copied.step.ok, true, copied.content);
    const read = await immediateClip.run({ id: 'o8', name: 'read_clipboard', arguments: '{}' });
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

  // Terminal settings and shell access migrate safely from old snapshots.
  {
    const seeded = createSeedState();
    assert.equal(SNAPSHOT_VERSION, 4);
    assert.equal(seeded.settings.terminalMaxSessions, 4);
    assert.equal(seeded.settings.terminalStorageBudgetMB, 2048);
    assert.equal(seeded.agents.find((item) => item.id === 'builder')?.terminalAccess, true, 'Senku has shell access');
    assert.ok(
      seeded.agents.filter((item) => item.id !== 'builder').every((item) => item.terminalAccess === false),
      'every other agent starts without shell access',
    );

    const old = { ...seeded.settings } as Partial<Settings>;
    for (const key of [
      'terminalEnabled',
      'terminalStorageBudgetMB',
      'terminalMaxSessions',
      'terminalBrowserAutomation',
      'terminalBrowserProfile',
      'terminalEngineAutoUpdatePrompt',
    ] as const) {
      delete old[key];
    }
    const migrated = normalizeTerminalSettings(old as Settings);
    assert.equal(migrated.terminalEnabled, true);
    assert.equal(migrated.terminalStorageBudgetMB, 2048);
    assert.equal(migrated.terminalMaxSessions, 4);
    assert.equal(migrated.terminalBrowserAutomation, true);

    const clamped = normalizeTerminalSettings({
      ...old,
      terminalMaxSessions: 99,
      terminalStorageBudgetMB: -5,
    } as Settings);
    assert.equal(clamped.terminalMaxSessions, TERMINAL_SETTING_BOUNDS.maxSessions.max);
    assert.equal(clamped.terminalStorageBudgetMB, TERMINAL_SETTING_BOUNDS.storageBudgetMB.min);

    const off = normalizeTerminalSettings({
      ...old,
      terminalEnabled: false,
      terminalBrowserAutomation: false,
      terminalBrowserProfile: false,
    } as Settings);
    assert.equal(off.terminalEnabled, false, 'an explicit off is preserved');
    assert.equal(off.terminalBrowserAutomation, false);
    assert.equal(off.terminalBrowserProfile, false);

    assert.equal(defaultTerminalAccess('builder'), true);
    assert.equal(defaultTerminalAccess('fashion'), false);
    assert.equal(agent.terminalAccess, false, 'new ordinary agents start without shell');
    console.log('TERMINAL-STATE CHECKS OK');
  }

  // The applied-import ledger dedupes retries, bounds itself, and survives restarts.
  {
    class MemoryStore {
      text: string | null = null;
      writes = 0;
      failNext = false;
      async read(): Promise<string | null> {
        return this.text;
      }
      async write(next: string): Promise<void> {
        if (this.failNext) {
          this.failNext = false;
          throw new Error('disk full');
        }
        this.writes += 1;
        this.text = next;
      }
    }

    const store = new MemoryStore();
    let clock = 1_700_000_000_000;
    const now = () => clock;
    const ledger = await ImportLedger.load(store, now);

    const request = { importId: 'imp-1', path: 'general/report.csv', sha256: 'a'.repeat(64) };
    assert.equal((await ledger.begin(request)).status, 'started');
    assert.equal((await ledger.begin(request)).status, 'already_pending', 'pending retry is not a second import');
    const writesAfterStart = store.writes;
    assert.equal((await ledger.begin(request)).status, 'already_pending');
    assert.equal(store.writes, writesAfterStart, 'dedupe does not rewrite the ledger');

    const confirmed = await ledger.confirm('imp-1', 'file-1');
    assert.equal(confirmed?.status, 'applied');
    assert.equal(confirmed?.fileId, 'file-1');
    assert.equal((await ledger.begin(request)).status, 'already_applied');
    assert.equal(await ledger.confirm('missing-id'), null);

    // A restart reads the same answer from disk.
    const reloaded = await ImportLedger.load(store, now);
    assert.equal(reloaded.lookup('imp-1')?.status, 'applied');
    assert.equal(reloaded.lookup('imp-1')?.fileId, 'file-1');

    // Retention drops old entries.
    clock += IMPORT_LEDGER_RETENTION_MS + 1;
    assert.equal(await reloaded.prune(), 1);
    assert.equal(reloaded.lookup('imp-1'), undefined);
    assert.equal(store.text?.includes('imp-1'), false, 'expired entry is gone from disk');

    // The count cap keeps the newest entries.
    for (let index = 0; index < IMPORT_LEDGER_MAX_ENTRIES + 5; index += 1) {
      clock += 1;
      await reloaded.begin({ importId: `bulk-${index}`, path: `general/f-${index}.md`, sha256: `hash-${index}` });
    }
    assert.equal(reloaded.size(), IMPORT_LEDGER_MAX_ENTRIES);
    assert.equal(reloaded.lookup('bulk-0'), undefined, 'oldest entry falls off');
    assert.ok(reloaded.lookup(`bulk-${IMPORT_LEDGER_MAX_ENTRIES + 4}`), 'newest entry kept');

    // An expired entry no longer blocks a retry.
    clock += IMPORT_LEDGER_RETENTION_MS + 1;
    assert.equal((await reloaded.begin({ importId: 'old-pending', path: 'general/x.md', sha256: 'x' })).status, 'started');
    clock += IMPORT_LEDGER_RETENTION_MS + 1;
    assert.equal(
      (await reloaded.begin({ importId: 'old-pending', path: 'general/x.md', sha256: 'x' })).status,
      'started',
      'dedupe window is bounded by retention',
    );

    // A failed write never reports the import as recorded.
    store.failNext = true;
    await assert.rejects(
      () => reloaded.begin({ importId: 'imp-fail', path: 'general/x.md', sha256: 'x' }),
      /disk full/,
    );
    assert.equal(reloaded.lookup('imp-fail'), undefined);

    // Corrupt envelopes are surfaced; bad entries are counted, not hidden.
    assert.throws(() => parseLedger('{not json'), ImportLedgerCorruptError);
    assert.throws(() => parseLedger(JSON.stringify({ version: 99, entries: [] })), ImportLedgerCorruptError);
    const mixed = parseLedger(
      JSON.stringify({
        version: IMPORT_LEDGER_VERSION,
        entries: [
          { importId: 'ok', path: 'general/a.md', sha256: 'h', status: 'pending', startedAt: 1 },
          { importId: '', path: 'general/b.md', sha256: 'h', status: 'pending', startedAt: 1 },
        ],
      }),
    );
    assert.equal(mixed.entries.length, 1);
    assert.equal(mixed.discarded, 1);

    // Concurrent starts are serialized; both survive a reload.
    const parallelStore = new MemoryStore();
    const parallel = await ImportLedger.load(parallelStore, now);
    await Promise.all([
      parallel.begin({ importId: 'p-a', path: 'general/a.md', sha256: 'a' }),
      parallel.begin({ importId: 'p-b', path: 'general/b.md', sha256: 'b' }),
    ]);
    const reread = await ImportLedger.load(parallelStore, now);
    assert.ok(reread.lookup('p-a') && reread.lookup('p-b'), 'both concurrent imports persisted');
    console.log('IMPORT-LEDGER CHECKS OK');
  }

  // Browser policy: navigation allowlist, page refs, sensitive-action guard.
  {
    const denial = (decision: ReturnType<typeof checkNavigation>) =>
      decision.allow ? 'allowed' : decision.reason;

    assert.equal(denial(checkNavigation('https://example.com/statement')), 'allowed');
    assert.equal(denial(checkNavigation('http://localhost:8080/preview')), 'allowed');
    assert.equal(denial(checkNavigation('http://127.0.0.1:3000')), 'allowed');
    assert.equal(denial(checkNavigation('http://[::1]:3000')), 'allowed');
    assert.equal(denial(checkNavigation('file:///etc/passwd')), 'unsupported-scheme');
    assert.equal(denial(checkNavigation('javascript:alert(1)')), 'unsupported-scheme');
    assert.equal(denial(checkNavigation('not a url')), 'invalid-url');
    assert.equal(denial(checkNavigation('https://user:pass@example.com')), 'credentials-in-url');

    const lan = checkNavigation('http://192.168.1.20:8080/admin');
    assert.equal(denial(lan), 'private-network');
    assert.equal(!lan.allow && lan.origin, 'http://192.168.1.20:8080');
    assert.equal(
      denial(checkNavigation('http://192.168.1.20:8080/admin', { confirmedOrigins: ['http://192.168.1.20:8080'] })),
      'allowed',
    );
    assert.equal(
      denial(checkNavigation('http://192.168.1.20:8080/admin', { confirmedOrigins: ['http://192.168.1.20:9090'] })),
      'private-network',
      'confirmation is bound to the exact origin',
    );

    // A public hostname that resolves to a LAN address is still private.
    assert.equal(
      denial(checkNavigation('https://intranet.example.com', { resolvedIps: ['10.0.0.7'] })),
      'private-network',
    );
    assert.equal(
      denial(checkNavigation('https://intranet.example.com', { resolvedIps: ['93.184.216.34'] })),
      'allowed',
    );

    // Redirects are checked hop by hop.
    assert.equal(denial(checkRedirectChain(['https://example.com', 'http://192.168.1.20/'])), 'private-network');
    assert.equal(denial(checkRedirectChain(['https://example.com', 'https://example.com/next'])), 'allowed');

    // Refs are scoped to a page generation; navigation makes them stale.
    const refs = new PageRefRegistry(3);
    const issued = refs.issue();
    assert.equal(issued.ok, true);
    const firstRef = issued.ok ? issued.ref : '';
    assert.equal(refs.resolve(firstRef).ok, true);
    assert.equal(refs.resolve('nonsense').ok, false);
    assert.equal(refs.resolve('e0:999').ok, false);
    refs.nextGeneration();
    const stale = refs.resolve(firstRef);
    assert.equal(stale.ok, false);
    assert.equal(!stale.ok && stale.reason, 'stale');
    assert.equal(refs.issue().ok, true);
    assert.equal(refs.issue().ok, true);
    assert.equal(refs.issue().ok, true);
    assert.equal(refs.issue().ok, false, 'refs per generation are capped');

    // Sensitive actions fail closed; ordinary ones pass.
    const verdict = (context: Parameters<typeof guardAction>[0]) => {
      const result = guardAction(context);
      return result.ok ? 'ok' : result.reason;
    };
    assert.equal(verdict({ fields: [{ type: 'password', name: 'password' }] }), 'password');
    assert.equal(verdict({ fields: [{ autocomplete: 'cc-number' }] }), 'payment-field');
    assert.equal(verdict({ fields: [{ name: 'card_number' }] }), 'payment-field');
    assert.equal(verdict({ fields: [{ name: 'otp' }] }), 'otp');
    assert.equal(verdict({ buttonText: 'Pay now' }), 'payment-action');
    assert.equal(verdict({ buttonText: 'Place order' }), 'payment-action');
    assert.equal(verdict({ pageText: 'Please complete the reCAPTCHA' }), 'captcha');
    assert.equal(verdict({ fields: [{ type: 'email', name: 'email' }], buttonText: 'Search' }), 'ok');
    console.log('BROWSER-POLICY CHECKS OK');
  }

  // Browser snapshots are bounded, secret-free, and disclose what they cannot see.
  {
    const compiled = compileSnapshot({
      title: 'Login',
      url: 'https://example.com/login',
      generation: 2,
      text: 'Sign in',
      links: [
        { text: 'Forgot?', href: 'https://example.com/forgot' },
        { text: 'Bad', href: 'javascript:alert(1)' },
      ],
      buttons: [
        { text: 'Sign in', ref: 'e2:1' },
        { text: 'Disabled', ref: 'e2:2', disabled: true },
      ],
      inputs: [
        { type: 'email', name: 'email', ref: 'e2:3' },
        { type: 'password', name: 'password', value: 'hunter2', ref: 'e2:4' },
        { type: 'text', name: 'card_number', value: '4111111111111111', ref: 'e2:5' },
        { type: 'text', name: 'note', ref: 'not-a-ref' },
      ],
      iframes: [{ src: 'https://ads.example.net/frame', accessible: false }],
      scroll: { x: 0, y: 120, pageHeight: 900, viewportHeight: 600 },
    });
    assert.match(compiled.text, /Page: Login/);
    assert.match(compiled.text, /URL: https:\/\/example\.com\/login/);
    assert.match(compiled.text, /Generation: 2/);
    assert.match(compiled.text, /Scroll: x=0 y=120 of 900 \(viewport 600\)/);
    assert.match(compiled.text, /link "Forgot\?" -> https:\/\/example\.com\/forgot/);
    assert.ok(!compiled.text.includes('javascript:'), 'unsafe link target not shown');
    assert.match(compiled.text, /button "Sign in" ref=e2:1/);
    assert.match(compiled.text, /button "Disabled" ref=e2:2 \(disabled\)/);
    assert.ok(!compiled.text.includes('hunter2'), 'password value never leaves the page');
    assert.ok(!compiled.text.includes('4111111111111111'), 'no input value is ever included');
    assert.match(compiled.text, /\[PASSWORD - YOU MUST FILL\]/);
    assert.match(compiled.text, /\[PAYMENT-FIELD - YOU MUST FILL\]/);
    assert.ok(!compiled.text.includes('not-a-ref'), 'malformed refs are dropped');
    assert.match(compiled.text, /iframe https:\/\/ads\.example\.net\/frame \[content NOT captured\]/);
    assert.equal(compiled.counts.inputs, 4);

    // Counts are capped and the omission is reported.
    const many = compileSnapshot(
      { links: Array.from({ length: 100 }, (_, index) => ({ text: `L${index}`, href: `https://example.com/${index}` })) },
      { maxLinks: 5 },
    );
    assert.equal(many.counts.links, 100);
    assert.equal(many.omitted.links, 95);
    assert.equal(many.truncated, true, 'omitting a section counts as truncation');
    assert.equal((many.text.match(/^- link /gm) ?? []).length, 5);

    // The total size is hard-capped.
    const big = compileSnapshot({ text: 'x'.repeat(50_000) }, { maxTotalChars: 500 });
    assert.ok(big.text.length < 700, `bounded snapshot, got ${big.text.length}`);
    assert.ok(big.text.endsWith('chars omitted]'));
    assert.equal(big.truncated, true);

    // Control characters never reach the model.
    const dirty = compileSnapshot({ title: 'bad\u0000title', text: 'a\u0007b' });
    assert.ok(!dirty.text.includes('\u0000') && !dirty.text.includes('\u0007'));
    console.log('BROWSER-SNAPSHOT CHECKS OK');
  }

  // Terminal tool contract: validation, modes, ownership, classification.
  {
    const failure = (tool: string, args: unknown): string => {
      const result = parseTerminalCall(tool, args);
      return result.ok ? 'ok' : result.error;
    };

    const command = parseTerminalCall('terminal_start', { command: 'ls -la', cwd: '/home/smar', label: 'list' });
    assert.equal(command.ok, true);
    assert.equal(command.ok && command.value.tool === 'terminal_start' && command.value.args.mode, 'command');
    const shell = parseTerminalCall('terminal_start', {});
    assert.equal(shell.ok && shell.value.tool === 'terminal_start' && shell.value.args.mode, 'interactive');
    assert.equal(parseTerminalCall('terminal_start', '{"command":"pwd"}').ok, true, 'arguments may arrive as a JSON string');

    assert.match(failure('terminal_start', { mode: 'command' }), /command is required/i);
    assert.match(failure('terminal_start', { mode: 'interactive', command: 'ls' }), /cannot take a command/i);
    assert.match(failure('terminal_start', { cwd: 'relative' }), /absolute/i);
    assert.match(failure('terminal_start', { cwd: '/home/../etc' }), /\.\./);
    assert.match(failure('terminal_start', { command: 'x'.repeat(8001) }), /too long/i);
    assert.match(failure('terminal_nope', {}), /Unknown terminal tool/);
    assert.match(failure('terminal_read', {}), /session_id is required/);

    const read = parseTerminalCall('terminal_read', { session_id: 's1', wait_ms: 999999, max_chars: 0 });
    assert.equal(read.ok && read.value.tool === 'terminal_read' && read.value.args.wait_ms, LIMITS.terminalWaitMaxMs);
    assert.equal(read.ok && read.value.tool === 'terminal_read' && read.value.args.max_chars, 1);
    assert.match(failure('terminal_read', { session_id: 's1', wait_ms: 'soon' }), /wait_ms must be a number/);

    assert.match(failure('terminal_input', { session_id: 's1' }), /text is required/i);
    assert.equal(
      parseTerminalCall('terminal_input', { session_id: 's1', text: '', newline: true }).ok,
      true,
      'Enter with no text is allowed',
    );
    assert.equal(parseTerminalCall('terminal_list', {}).ok, true);

    const mine: SessionFacts = {
      sessionId: 's1',
      owner: { kind: 'agent', agentId: 'senku' },
      mode: 'command',
      status: 'running',
      control: 'agent',
    };
    assert.equal(checkSessionAccess('terminal_read', mine, 'senku').ok, true);
    assert.equal(checkSessionAccess('terminal_start', undefined, 'senku').ok, true);
    assert.equal(checkSessionAccess('terminal_list', undefined, 'senku').ok, true);
    const missing = checkSessionAccess('terminal_read', undefined, 'senku');
    assert.equal(!missing.ok && missing.code, 'NOT_FOUND');

    const userOwned: SessionFacts = { ...mine, owner: { kind: 'user' } };
    const userDenied = checkSessionAccess('terminal_input', userOwned, 'senku');
    assert.equal(!userDenied.ok && userDenied.code, 'PERMISSION_DENIED');

    const otherAgent: SessionFacts = { ...mine, owner: { kind: 'agent', agentId: 'fashion' } };
    assert.equal(checkSessionAccess('terminal_kill', otherAgent, 'senku').ok, false);

    const userControlled: SessionFacts = { ...mine, control: 'user' };
    assert.equal(checkSessionAccess('terminal_read', userControlled, 'senku').ok, true, 'reading stays allowed');
    const blocked = checkSessionAccess('terminal_input', userControlled, 'senku');
    assert.equal(!blocked.ok && blocked.code, 'USER_IN_CONTROL');

    assert.equal(isMutatingTerminalTool('terminal_start'), true);
    assert.equal(isMutatingTerminalTool('terminal_read'), false);
    assert.equal(isMutatingTerminalTool('terminal_wait'), false);
    assert.equal(isMutatingTerminalTool('terminal_list'), false);
    assert.equal(canBatchInParallel('terminal_list'), true);
    assert.equal(canBatchInParallel('terminal_read'), false);
    assert.equal(agentMayUseTerminal({ terminalAccess: true }), true);
    assert.equal(agentMayUseTerminal({ terminalAccess: false }), false);
    assert.equal(agentMayUseTerminal({}), false);
    console.log('TERMINAL-CONTRACT CHECKS OK');
  }

  // Bridge batch manifests sanitise names, enforce caps, and report damage.
  {
    assert.equal(safeEntryName('fashion/style-profile.md'), 'style-profile.md');
    assert.equal(safeEntryName('..\\..\\etc\\passwd'), 'passwd');
    assert.equal(safeEntryName('..'), null);
    assert.equal(safeEntryName(''), null);
    assert.equal(safeEntryName('bad\u0000name.txt'), 'badname.txt');
    const fitted = safeEntryName(`${'a'.repeat(300)}.csv`);
    assert.ok(fitted && fitted.length <= 200 && fitted.endsWith('.csv'), 'long names keep the extension');

    const sha = (n: number) => n.toString(16).padStart(64, '0');
    const base = { batchId: 'batch-1', direction: 'inbox' as const, createdAt: 1_700_000_000_000 };
    assert.equal(
      buildManifest({ ...base, files: [{ name: 'report.csv', size: 10, sha256: sha(1), mime: 'text/csv' }] }).ok,
      true,
    );

    const dupes = buildManifest({
      ...base,
      files: [
        { name: 'a/report.csv', size: 1, sha256: sha(1) },
        { name: 'b/report.csv', size: 1, sha256: sha(2) },
        { name: 'report.csv', size: 1, sha256: sha(3) },
      ],
    });
    assert.equal(dupes.ok, true);
    assert.deepEqual(dupes.ok && dupes.manifest.files.map((file) => file.name), [
      'report.csv',
      'report-2.csv',
      'report-3.csv',
    ]);
    assert.equal(dupes.ok && dupes.manifest.files[0].mime, 'application/octet-stream');

    assert.equal(buildManifest({ ...base, files: [] }).ok, false);
    assert.equal(buildManifest({ ...base, files: [{ name: 'x', size: 1, sha256: 'nope' }] }).ok, false);
    assert.equal(
      buildManifest({ ...base, batchId: '../escape', files: [{ name: 'x', size: 1, sha256: sha(1) }] }).ok,
      false,
    );
    assert.equal(
      buildManifest({
        ...base,
        files: Array.from({ length: 21 }, (_, index) => ({ name: `f${index}.txt`, size: 1, sha256: sha(index + 1) })),
      }).ok,
      false,
    );
    assert.equal(
      buildManifest({
        ...base,
        files: [{ name: 'big.bin', size: LIMITS.batchMaxBytes + 1, sha256: sha(1), mime: 'application/octet-stream' }],
      }).ok,
      false,
    );

    const built = dupes.ok ? dupes.manifest : null;
    assert.ok(built);
    const parsed = parseManifest(serializeManifest(built!));
    assert.equal(parsed.error, undefined);
    assert.equal(parsed.discarded, 0);
    assert.deepEqual(parsed.manifest, built);

    // One damaged entry is counted, the rest still imports.
    const damaged = parseManifest(
      JSON.stringify({
        version: 1,
        batchId: 'b',
        direction: 'outbox',
        createdAt: 1,
        files: [
          { name: 'good.txt', size: 1, sha256: sha(1), mime: 'text/plain' },
          { name: '', size: 1, sha256: sha(2), mime: 'text/plain' },
        ],
      }),
    );
    assert.equal(damaged.discarded, 1);
    assert.equal(damaged.manifest?.files.length, 1);

    // Cap and duplicate violations reject the whole stored manifest.
    const overCap = parseManifest(
      JSON.stringify({
        version: 1,
        batchId: 'b',
        direction: 'outbox',
        createdAt: 1,
        files: Array.from({ length: 21 }, (_, index) => ({
          name: `f${index}.txt`,
          size: 1,
          sha256: sha(index + 1),
          mime: 'text/plain',
        })),
      }),
    );
    assert.ok(overCap.error);
    const duplicated = parseManifest(
      JSON.stringify({
        version: 1,
        batchId: 'b',
        direction: 'inbox',
        createdAt: 1,
        files: [
          { name: 'a.txt', size: 1, sha256: sha(1), mime: 'text/plain' },
          { name: 'A.txt', size: 1, sha256: sha(2), mime: 'text/plain' },
        ],
      }),
    );
    assert.ok(duplicated.error);
    assert.ok(parseManifest('{oops').error);
    assert.ok(parseManifest(JSON.stringify({ version: 99, files: [] })).error);
    console.log('BRIDGE-MANIFEST CHECKS OK');
  }

  // Session logs are append-only, bounded, and read by independent cursors.
  {
    const log = new SessionLog({ sessionId: 's1', maxBytes: 10 });
    assert.equal(log.append('stdout', 'hello').seq, 1);
    log.append('stderr', 'world!'); // 11 bytes total: the oldest chunk is dropped
    assert.equal(log.oldestSeq(), 2);
    assert.equal(log.newestSeq(), 2);
    assert.equal(log.droppedChunks(), 1);
    assert.equal(log.droppedBytes(), 5);
    const lagging = log.read(1);
    assert.equal(lagging.status, 'gap');
    assert.equal(lagging.truncatedBefore, 2);
    assert.equal(lagging.dropped, 1);
    assert.equal(lagging.chunks[0].seq, 2);
    assert.equal(lagging.next, 3);
    assert.equal(log.read(2).truncatedBefore, undefined);

    // Each subscriber has its own cursor.
    const shared = new SessionLog({ sessionId: 's2', maxBytes: 1000 });
    shared.append('stdout', 'a');
    shared.append('stderr', 'b');
    const registry = new CursorRegistry(shared);
    const first = registry.subscribe()!;
    const second = registry.subscribe()!;
    assert.equal(registry.read(first)?.chunks.length, 2);
    assert.equal(registry.read(second)?.chunks.length, 2, 'cursors are independent');
    assert.equal(registry.read(first)?.chunks.length, 0, 'a read consumes only its own cursor');
    const paged = registry.subscribe()!;
    assert.equal(registry.read(paged, 1)?.next, 2);
    assert.equal(registry.read(paged, 1)?.chunks[0].seq, 2);
    let extra = 0;
    while (registry.subscribe() !== null) extra += 1;
    assert.equal(extra, 13);
    assert.equal(registry.size(), 16, 'subscriber count is capped');

    // Chunk-count cap and the single-oversized-chunk rule.
    const counted = new SessionLog({ sessionId: 's3', maxBytes: 1000, maxChunks: 2 });
    counted.append('stdout', '1');
    counted.append('stdout', '2');
    counted.append('stdout', '3');
    assert.equal(counted.size(), 2);
    assert.equal(counted.oldestSeq(), 2);

    const tiny = new SessionLog({ sessionId: 's4', maxBytes: 4 });
    tiny.append('stdout', '123456789');
    assert.equal(tiny.size(), 1, 'a single oversized chunk is kept rather than losing the newest output');
    tiny.append('stdout', 'x');
    assert.equal(tiny.size(), 1);
    assert.equal(tiny.oldestSeq(), 2);
    assert.equal(tiny.droppedBytes(), 9);

    const unicode = new SessionLog({ sessionId: 's5', maxBytes: 100 });
    unicode.append('stdout', 'é😀');
    assert.equal(unicode.totalBytes(), 6, 'UTF-8 byte length, not code units');

    // Delivery window keeps the newest bytes and counts the rest.
    const window = new DeliveryWindow(10);
    assert.deepEqual(window.offer(4), { queued: 4, dropped: 0 });
    assert.deepEqual(window.offer(8), { queued: 8, dropped: 2 });
    assert.equal(window.pending(), 10);
    assert.deepEqual(window.offer(20), { queued: 10, dropped: 20 });
    assert.equal(window.pending(), 10);
    window.ack(10);
    assert.equal(window.pending(), 0);
    window.ack(100);
    assert.equal(window.pending(), 0, 'acks never go negative');
    assert.equal(window.dropped(), 22);
    console.log('SESSION-LOG CHECKS OK');
  }

  // Storage reservations are single-authority, persisted, and recoverable.
  {
    class MemoryStore {
      text: string | null = null;
      writes = 0;
      failNext = false;
      async read(): Promise<string | null> {
        return this.text;
      }
      async write(next: string): Promise<void> {
        if (this.failNext) {
          this.failNext = false;
          throw new Error('disk full');
        }
        this.writes += 1;
        this.text = next;
      }
    }

    const store = new MemoryStore();
    let clock = 1_700_000_000_000;
    const ledger = await StorageLedger.load(store, {
      epoch: 'e1',
      now: () => clock,
      freeBytes: () => 10_000_000_000,
      limits: { softBudgetBytes: 1000 },
    });

    assert.equal(ledger.claimedBytes(), 0);
    assert.equal((await ledger.reserve({ id: 'r1', bytes: 750, purpose: 'node pack' })).ok, true);
    assert.equal(ledger.availableBytes(), 250);
    assert.equal(ledger.level(), 'warning');

    const duplicate = await ledger.reserve({ id: 'r1', bytes: 1 });
    assert.equal(!duplicate.ok && duplicate.code, 'DUPLICATE');
    const tooBig = await ledger.reserve({ id: 'r2', bytes: 251 });
    assert.equal(!tooBig.ok && tooBig.code, 'BUDGET');
    assert.equal(!tooBig.ok && tooBig.shortfall, 1);
    const invalid = await ledger.reserve({ id: '', bytes: 1 });
    assert.equal(!invalid.ok && invalid.code, 'INVALID');

    // A smaller actual size releases the rest; a larger one is capped.
    const committed = await ledger.commit('r1', 450);
    assert.equal(committed.ok && committed.committed, 450);
    assert.equal(committed.ok && committed.released, 300);
    assert.equal(ledger.usedBytes(), 450);
    assert.equal(ledger.reservedBytes(), 0);
    assert.equal((await ledger.reserve({ id: 'r2', bytes: 500 })).ok, true);
    assert.equal(ledger.level(), 'critical');
    const capped = await ledger.commit('r2', 900);
    assert.equal(capped.ok && capped.committed, 500);
    assert.equal(capped.ok && capped.capped, true);
    assert.equal(ledger.usedBytes(), 950);
    assert.equal((await ledger.release('nope')).ok, false);

    // The device free-space reserve is checked at reserve time.
    const tight = await StorageLedger.load(new MemoryStore(), {
      epoch: 'e1',
      freeBytes: () => 1024 * 1024 * 1024 + 100,
      limits: { softBudgetBytes: 100_000, deviceReserveBytes: 1024 * 1024 * 1024 },
    });
    const noSpace = await tight.reserve({ id: 'd1', bytes: 101 });
    assert.equal(!noSpace.ok && noSpace.code, 'DEVICE_SPACE');
    assert.equal(!noSpace.ok && noSpace.shortfall, 1);
    assert.equal((await tight.reserve({ id: 'd2', bytes: 100 })).ok, true, 'exactly at the reserve is allowed');

    // Reservations persist, survive the same epoch, and die with the old one.
    await ledger.reserve({ id: 'r3', bytes: 10 });
    const sameEpoch = await StorageLedger.load(store, {
      epoch: 'e1',
      now: () => clock,
      limits: { softBudgetBytes: 1000 },
    });
    assert.equal(sameEpoch.reservedBytes(), 10);
    const newEpoch = await StorageLedger.load(store, { epoch: 'e2', limits: { softBudgetBytes: 1000 } });
    assert.equal(newEpoch.reservedBytes(), 0, 'reservations from a dead engine epoch are dropped');
    assert.equal(newEpoch.usedBytes(), 950, 'committed usage survives');

    // A failed write never publishes the reservation.
    store.failNext = true;
    await assert.rejects(() => newEpoch.reserve({ id: 'boom', bytes: 1 }), /disk full/);
    assert.equal(newEpoch.snapshot().reservations.some((item) => item.id === 'boom'), false);

    // Stale reservations are recoverable after a crash.
    clock += 31 * 60_000;
    assert.equal(await sameEpoch.recover(), 1);
    assert.equal(sameEpoch.reservedBytes(), 0);

    // Concurrent reserves are serialized: they cannot all pass the same check.
    const parallel = await StorageLedger.load(new MemoryStore(), {
      epoch: 'e1',
      limits: { softBudgetBytes: 1000 },
    });
    const results = await Promise.all([
      parallel.reserve({ id: 'a', bytes: 600 }),
      parallel.reserve({ id: 'b', bytes: 400 }),
      parallel.reserve({ id: 'c', bytes: 500 }),
    ]);
    assert.equal(results.filter((result) => result.ok).length, 2);
    assert.equal(parallel.reservedBytes(), 1000);

    // Committed allocations are id-keyed: freed exactly once, never reused blindly.
    const freeing = await StorageLedger.load(new MemoryStore(), { epoch: 'e1', limits: { softBudgetBytes: 1000 } });
    await freeing.reserve({ id: 'pack', bytes: 300 });
    await freeing.commit('pack');
    assert.equal(freeing.usedBytes(), 300);
    const reused = await freeing.reserve({ id: 'pack', bytes: 5 });
    assert.equal(!reused.ok && reused.code, 'DUPLICATE', 'a committed id cannot be reserved again');
    assert.equal((await freeing.releaseCommitted('pack')).ok, true);
    assert.equal(freeing.usedBytes(), 0);
    assert.equal((await freeing.releaseCommitted('pack')).ok, false, 'double release is refused');

    const conflictedStore = new MemoryStore();
    conflictedStore.text = JSON.stringify({
      version: STORAGE_LEDGER_VERSION,
      epoch: 'e1',
      committed: { x: 10 },
      reservations: [{ id: 'x', bytes: 5, purpose: '', createdAt: Date.now() }],
    });
    const conflicted = await StorageLedger.load(conflictedStore, { epoch: 'e1', limits: { softBudgetBytes: 1000 } });
    const conflict = await conflicted.commit('x');
    assert.equal(!conflict.ok && conflict.code, 'CONFLICT', 'a corrupt overlapping id is never overwritten');

    // Damaged entries are counted; the envelope and caps are enforced.
    assert.throws(() => parseStorageLedger('{oops'), StorageLedgerCorruptError);
    const mixed = parseStorageLedger(
      JSON.stringify({
        version: STORAGE_LEDGER_VERSION,
        epoch: 'e1',
        committed: {},
        reservations: [
          { id: 'ok', bytes: 1, purpose: '', createdAt: 1 },
          { id: 'bad', bytes: -1, purpose: '', createdAt: 1 },
        ],
      }),
    );
    assert.equal(mixed.state.reservations.length, 1);
    assert.equal(mixed.discarded, 1);
    const oversized = parseStorageLedger(
      JSON.stringify({
        version: STORAGE_LEDGER_VERSION,
        epoch: 'e1',
        committed: {},
        reservations: Array.from({ length: MAX_STORAGE_RESERVATIONS + 2 }, (_, index) => ({
          id: `r${index}`,
          bytes: 1,
          purpose: '',
          createdAt: index + 1,
        })),
      }),
    );
    assert.equal(oversized.state.reservations.length, MAX_STORAGE_RESERVATIONS);
    assert.equal(oversized.discarded, 2);
    console.log('STORAGE-LEDGER CHECKS OK');
  }

  // Approval requests are hash-bound, expiring, single-use, and persistent.
  {
    class MemoryStore {
      text: string | null = null;
      failNext = false;
      async read(): Promise<string | null> {
        return this.text;
      }
      async write(next: string): Promise<void> {
        if (this.failNext) {
          this.failNext = false;
          throw new Error('disk full');
        }
        this.text = next;
      }
    }

    const store = new MemoryStore();
    let clock = 1_700_000_000_000;
    const now = () => clock;
    const book = await ApprovalBook.load(store, { now, ttlMs: 60_000 });

    const requested = await book.request({
      approvalId: 'a1',
      kind: 'import',
      requestHash: 'hash-1',
      summary: 'Import report.csv',
    });
    assert.equal(requested.ok, true);
    assert.equal(book.peek('a1')?.state, 'pending');
    assert.equal(
      (await book.request({ approvalId: 'a1', kind: 'import', requestHash: 'hash-1' })).ok,
      false,
      'ids are unique',
    );

    // A decision for a different target is refused and the request dies.
    const wrong = await book.decide('a1', 'approved', 'hash-other');
    assert.equal(!wrong.ok && wrong.code, 'HASH_MISMATCH');
    assert.equal(book.peek('a1')?.state, 'invalidated');
    assert.equal((await book.decide('a1', 'approved', 'hash-1')).ok, false, 'invalidated is final');

    await book.request({ approvalId: 'a2', kind: 'import', requestHash: 'hash-2' });
    assert.equal((await book.decide('a2', 'approved', 'hash-2')).ok, true);
    assert.equal((await book.decide('a2', 'denied', 'hash-2')).ok, false, 'a decided request cannot change');

    // Single use: consume once, with the same target.
    assert.equal((await book.consume('a2', 'hash-2')).ok, true);
    assert.equal((await book.consume('a2', 'hash-2')).ok, false);

    await book.request({ approvalId: 'a3', kind: 'upload', requestHash: 'hash-3' });
    await book.decide('a3', 'approved', 'hash-3');
    const staleTarget = await book.consume('a3', 'hash-other');
    assert.equal(!staleTarget.ok && staleTarget.code, 'HASH_MISMATCH');
    assert.equal(book.peek('a3')?.state, 'invalidated');

    // Expiry means deny.
    await book.request({ approvalId: 'a4', kind: 'private-network', requestHash: 'hash-4' });
    clock += 60_001;
    const expired = await book.decide('a4', 'approved', 'hash-4');
    assert.equal(!expired.ok && expired.code, 'EXPIRED');
    assert.equal(book.peek('a4')?.state, 'expired');

    // An approval that is never used also lapses.
    await book.request({ approvalId: 'a5', kind: 'payment', requestHash: 'hash-5' });
    await book.decide('a5', 'approved', 'hash-5');
    clock += 60_001;
    const lapsed = await book.consume('a5', 'hash-5');
    assert.equal(!lapsed.ok && lapsed.code, 'EXPIRED');
    assert.equal(book.peek('a5')?.state, 'expired');

    // Pending requests survive a reconnect.
    await book.request({ approvalId: 'a6', kind: 'import', requestHash: 'hash-6' });
    const reloaded = await ApprovalBook.load(store, { now });
    assert.equal(reloaded.peek('a6')?.state, 'pending');

    // Live requests are capped.
    const capped = await ApprovalBook.load(new MemoryStore(), { now });
    for (let index = 0; index < MAX_APPROVALS; index += 1) {
      assert.equal(
        (await capped.request({ approvalId: `bulk-${index}`, kind: 'import', requestHash: `h${index}` })).ok,
        true,
      );
    }
    const over = await capped.request({ approvalId: 'bulk-over', kind: 'import', requestHash: 'hover' });
    assert.equal(!over.ok && over.code, 'LIMIT');

    // Concurrent decisions: exactly one wins.
    const race = await ApprovalBook.load(new MemoryStore(), { now });
    await race.request({ approvalId: 'race', kind: 'import', requestHash: 'h' });
    const decisions = await Promise.all([
      race.decide('race', 'approved', 'h'),
      race.decide('race', 'denied', 'h'),
    ]);
    assert.equal(decisions.filter((result) => result.ok).length, 1);

    // A failed write never publishes the request.
    const failingStore = new MemoryStore();
    const failing = await ApprovalBook.load(failingStore, { now });
    failingStore.failNext = true;
    await assert.rejects(() => failing.request({ approvalId: 'x', kind: 'import', requestHash: 'h' }), /disk full/);
    assert.equal(failing.peek('x'), undefined);

    // Damaged entries are counted; the envelope is enforced.
    assert.throws(() => parseApprovalBook('{oops'), ApprovalBookCorruptError);
    const mixed = parseApprovalBook(
      JSON.stringify({
        version: APPROVAL_BOOK_VERSION,
        requests: [
          { approvalId: 'ok', kind: 'import', requestHash: 'h', state: 'pending', createdAt: 1, expiresAt: 2, consumed: false },
          { approvalId: '', kind: 'import', requestHash: 'h', state: 'pending', createdAt: 1, expiresAt: 2, consumed: false },
          { approvalId: 'bad', kind: 'nope', requestHash: 'h', state: 'pending', createdAt: 1, expiresAt: 2, consumed: false },
        ],
      }),
    );
    assert.equal(mixed.requests.length, 1);
    assert.equal(mixed.discarded, 2);
    console.log('APPROVALS CHECKS OK');
  }

  // Outbox imports compose the manifest, import ledger and storage ledger.
  {
    class MemoryStore {
      text: string | null = null;
      async read(): Promise<string | null> {
        return this.text;
      }
      async write(next: string): Promise<void> {
        this.text = next;
      }
    }

    const clock = 1_700_000_000_000;
    const now = () => clock;
    const sha256 = async (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
    const encoder = new TextEncoder();
    const small = encoder.encode('id,amount\n1,20\n');
    const big = encoder.encode(`id,amount\n${'x'.repeat(120 * 1024)}`);
    const binary = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
    const sources = new Map<string, Uint8Array>([
      ['notes.csv', small],
      ['big.csv', big],
      ['photo.png', binary],
    ]);
    const read = async (name: string) => sources.get(name) ?? null;

    const built = buildManifest({
      batchId: 'batch-1',
      direction: 'outbox',
      createdAt: clock,
      files: [
        { name: 'notes.csv', size: small.length, sha256: await sha256(small), mime: 'text/csv' },
        { name: 'big.csv', size: big.length, sha256: await sha256(big), mime: 'text/csv' },
        { name: 'photo.png', size: binary.length, sha256: await sha256(binary), mime: 'image/png' },
      ],
    });
    if (!built.ok) throw new Error('manifest fixture failed');
    const manifest = built.manifest;
    const single = { ...manifest, files: [manifest.files[0]] };

    let writeFails = false;
    const makeWorkspace = () => {
      const files = new Map<string, { fileId: string; sha256?: string; representation?: string; text?: string }>();
      const target = {
        find: async (path: string) => files.get(path) ?? null,
        write: async (entry: ImportWrite) => {
          if (writeFails) throw new Error('workspace write failed');
          const fileId = `file-${files.size + 1}`;
          files.set(entry.path, { fileId, sha256: entry.sha256, representation: entry.representation, text: entry.text });
          return { fileId, path: entry.path };
        },
      };
      return { files, target };
    };
    const freshImport = () => ImportLedger.load(new MemoryStore(), now);
    const freshStorage = () =>
      StorageLedger.load(new MemoryStore(), { epoch: 'e1', now, limits: { softBudgetBytes: 10_000_000 } });

    // Happy path: note / textOnDisk / binary, then a no-op retry.
    const workspace = makeWorkspace();
    const ledger = await freshImport();
    const storage = await freshStorage();
    const first = await runOutboxImport({ manifest, ledger, storage, target: workspace.target, read, sha256 });
    assert.equal(first.imported, 3);
    assert.equal(first.failed, 0);
    assert.equal(workspace.files.get('notes.csv')?.representation, 'note');
    assert.equal(workspace.files.get('big.csv')?.representation, 'textOnDisk');
    assert.equal(workspace.files.get('photo.png')?.representation, 'binary');
    assert.equal(storage.usedBytes(), small.length + big.length + binary.length);
    assert.equal(ledger.size(), 3);
    const second = await runOutboxImport({ manifest, ledger, storage, target: workspace.target, read, sha256 });
    assert.equal(second.imported, 0);
    assert.equal(second.skipped, 3);
    assert.equal(workspace.files.size, 3, 'no duplicate writes');

    // A changed file is refused before reserving or writing.
    const tamperedStorage = await freshStorage();
    const tampered = await runOutboxImport({
      manifest,
      ledger: await freshImport(),
      storage: tamperedStorage,
      target: {
        find: async () => null,
        write: async () => {
          throw new Error('must not write');
        },
      },
      read: async (name: string) => {
        const source = sources.get(name);
        if (!source) return null;
        const copy = new Uint8Array(source);
        copy[0] = copy[0] ^ 0xff;
        return copy;
      },
      sha256,
    });
    assert.ok(tampered.outcomes.every((outcome) => outcome.status === 'hash-mismatch'));
    assert.equal(tamperedStorage.reservedBytes(), 0);

    // No space: the reservation refuses before anything is written.
    const tight = await runOutboxImport({
      manifest,
      ledger: await freshImport(),
      storage: await StorageLedger.load(new MemoryStore(), { epoch: 'e1', now, limits: { softBudgetBytes: 4 } }),
      target: {
        find: async () => null,
        write: async () => {
          throw new Error('must not write');
        },
      },
      read,
      sha256,
    });
    assert.ok(
      tight.outcomes.every((outcome) => outcome.status === 'no-space'),
      JSON.stringify(tight.outcomes.map((outcome) => [outcome.name, outcome.status, outcome.reason])),
    );

    // Pending + a different destination file = conflict, reservation released.
    const importId = importIdFor('batch-1', 0, single.files[0].sha256);
    const conflictStorage = await freshStorage();
    const conflictLedger = await freshImport();
    await conflictLedger.begin({ importId, path: 'notes.csv', sha256: single.files[0].sha256 });
    await conflictStorage.reserve({ id: importId, bytes: single.files[0].size, purpose: 'test' });
    const conflicted = await runOutboxImport({
      manifest: single,
      ledger: conflictLedger,
      storage: conflictStorage,
      target: {
        find: async () => ({ fileId: 'other', sha256: 'different' }),
        write: async () => {
          throw new Error('must not write');
        },
      },
      read,
      sha256,
    });
    assert.equal(conflicted.outcomes[0].status, 'conflict');
    assert.equal(conflictStorage.reservedBytes(), 0);

    // Pending + the matching file already there = reconciled, no second write.
    const reconcileStorage = await freshStorage();
    const reconcileLedger = await freshImport();
    await reconcileLedger.begin({ importId, path: 'notes.csv', sha256: single.files[0].sha256 });
    await reconcileStorage.reserve({ id: importId, bytes: single.files[0].size, purpose: 'test' });
    const reconciled = await runOutboxImport({
      manifest: single,
      ledger: reconcileLedger,
      storage: reconcileStorage,
      target: {
        find: async () => ({ fileId: 'existing', sha256: single.files[0].sha256 }),
        write: async () => {
          throw new Error('must not write');
        },
      },
      read,
      sha256,
    });
    assert.equal(reconciled.outcomes[0].status, 'reconciled');
    assert.equal(reconcileLedger.lookup(importId)?.status, 'applied');
    assert.equal(reconcileStorage.usedBytes(), single.files[0].size);

    // Write failure: reservation released, then the retry succeeds.
    const retryWorkspace = makeWorkspace();
    const retryLedger = await freshImport();
    const retryStorage = await freshStorage();
    writeFails = true;
    const failed = await runOutboxImport({
      manifest: single,
      ledger: retryLedger,
      storage: retryStorage,
      target: retryWorkspace.target,
      read,
      sha256,
    });
    assert.equal(failed.outcomes[0].status, 'failed');
    assert.equal(retryStorage.reservedBytes(), 0);
    writeFails = false;
    const retried = await runOutboxImport({
      manifest: single,
      ledger: retryLedger,
      storage: retryStorage,
      target: retryWorkspace.target,
      read,
      sha256,
    });
    assert.equal(retried.outcomes[0].status, 'imported');

    // Crash after the write but before the confirm: the retry reconciles.
    const crashWorkspace = makeWorkspace();
    const crashLedger = await freshImport();
    const crashStorage = await freshStorage();
    let failOnce = true;
    const flakyLedger = {
      lookup: (id: string) => crashLedger.lookup(id),
      begin: (input: { importId: string; path: string; sha256: string }) => crashLedger.begin(input),
      confirm: async (id: string, fileId?: string) => {
        if (failOnce) {
          failOnce = false;
          throw new Error('binder died');
        }
        return crashLedger.confirm(id, fileId);
      },
    };
    const crashed = await runOutboxImport({
      manifest: single,
      ledger: flakyLedger,
      storage: crashStorage,
      target: crashWorkspace.target,
      read,
      sha256,
    });
    assert.equal(crashed.outcomes[0].status, 'failed');
    assert.equal(crashWorkspace.files.size, 1, 'the write happened');
    assert.equal(crashStorage.reservedBytes(), single.files[0].size, 'reservation kept for reconciliation');
    const recovered = await runOutboxImport({
      manifest: single,
      ledger: crashLedger,
      storage: crashStorage,
      target: crashWorkspace.target,
      read,
      sha256,
    });
    assert.equal(recovered.outcomes[0].status, 'reconciled');

    // Representation choice and strict note decoding.
    assert.equal(chooseRepresentation('text/plain', 1000), 'note');
    assert.equal(chooseRepresentation('text/plain', NOTE_TEXT_LIMIT_BYTES + 1), 'textOnDisk');
    assert.equal(chooseRepresentation('image/png', 10), 'binary');
    assert.equal(noteText(encoder.encode('hi')), 'hi');
    assert.equal(noteText(new Uint8Array([0xff, 0xfe])), null);
    console.log('IMPORT-FLOW CHECKS OK');
  }

  // Terminal tools are registered by permission and dispatch through the engine client.
  {
    const calls: string[] = [];
    const facts = new Map<string, SessionFacts>([
      ['own', { sessionId: 'own', owner: { kind: 'agent', agentId: 'builder' }, mode: 'command', status: 'running', control: 'agent' }],
      ['user', { sessionId: 'user', owner: { kind: 'user' }, mode: 'interactive', status: 'running', control: 'agent' }],
      ['busy', { sessionId: 'busy', owner: { kind: 'agent', agentId: 'builder' }, mode: 'interactive', status: 'running', control: 'user' }],
    ]);
    const fakeTerminal: TerminalClient = {
      start: async (args) => {
        calls.push(`start:${args.mode}`);
        return { sessionId: 's1', mode: args.mode, status: 'running', cursor: 1, output: 'hello' };
      },
      read: async (args) => {
        calls.push(`read:${args.session_id}`);
        return { sessionId: args.session_id, output: 'chunk', cursor: 5, status: 'running', control: 'agent' };
      },
      wait: async (args) => {
        calls.push(`wait:${args.session_id}`);
        return { sessionId: args.session_id, status: 'exited', exitCode: 0, timedOut: false };
      },
      input: async (args) => {
        calls.push(`input:${args.session_id}`);
        return { sessionId: args.session_id, cursor: 6, status: 'running' };
      },
      interrupt: async (args) => ({ sessionId: args.session_id, status: 'running' }),
      kill: async (args) => {
        calls.push(`kill:${args.session_id}`);
        return { sessionId: args.session_id, status: 'killed' };
      },
      list: async () => ({
        sessions: [
          {
            sessionId: 'own',
            owner: { kind: 'agent', agentId: 'builder' },
            mode: 'command',
            status: 'running',
            control: 'agent',
            cwd: '/home/smar',
          },
        ],
      }),
      close: async (args) => ({ sessionId: args.session_id, closed: true }),
      stageInbox: async (input) => ({ batchId: 'b1', files: input.files.length, bytes: 1, path: '/home/smar/inbox/b1' }),
      listOutbox: async () => [],
      fetchOutboxFile: async () => null,
      ackOutbox: async () => undefined,
      storageBreakdown: async () => ({ areas: [], reservedBytes: 0, budgetBytes: 0 }),
      getSettings: async () => ({
        epoch: 'e1',
        protocolVersion: 1,
        settings: { terminalEnabled: true, browserAutomation: false, maxSessions: 4, storageBudgetBytes: 1024 },
        updatedAt: 1,
      }),
      updateSettings: async (args) => ({
        epoch: 'e1',
        protocolVersion: 1,
        settings: { terminalEnabled: true, browserAutomation: false, maxSessions: 4, storageBudgetBytes: 1024, ...args },
        updatedAt: 2,
      }),
      exportDiagnostics: async () => ({ kind: 'smar-engine-diagnostics', version: 1 }),
      listPacks: async () => ({ packs: [], installedBytes: 0, reservedBytes: 0, budgetBytes: 0 }),
      installPack: async (args) => ({ jobId: 'j1', packId: args.packId, state: 'done' }),
      removePack: async (args) => ({ jobId: 'j2', packId: args.packId, state: 'done' }),
      cancelPack: async (args) => ({ jobId: args.jobId, cancelled: false }),
      listApprovals: async () => ({ requests: [] }),
      requestApproval: async (args) => ({
        approvalId: args.approvalId,
        kind: args.kind,
        requestHash: args.requestHash,
        summary: args.summary ?? '',
        state: 'pending',
        createdAt: 1,
        expiresAt: 2,
        consumed: false,
      }),
      decideApproval: async (args) => ({
        approvalId: args.approvalId,
        kind: 'import',
        requestHash: args.requestHash,
        summary: '',
        state: args.decision,
        createdAt: 1,
        expiresAt: 2,
        consumed: false,
      }),
      session: async (id) => facts.get(id),
    };

    const terminalState = createSeedState();
    const senku = terminalState.agents.find((item) => item.id === 'builder')!;
    const runner = createToolRunner({
      state: terminalState,
      agent: senku,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
      terminal: fakeTerminal,
    });
    const names = runner.definitions.map((definition) => definition.function.name);
    for (const name of [
      'terminal_start',
      'terminal_read',
      'terminal_wait',
      'terminal_input',
      'terminal_interrupt',
      'terminal_kill',
      'terminal_list',
      'terminal_close',
    ]) {
      assert.ok(names.includes(name), `missing ${name}`);
    }

    const started = await runner.run({
      id: 't1',
      name: 'terminal_start',
      arguments: JSON.stringify({ command: 'ls -la' }),
    });
    assert.equal(started.step.ok, true, started.content);
    assert.match(started.content, /Started s1 \(command, running\)/);
    assert.match(started.content, /hello/);

    const read = await runner.run({
      id: 't2',
      name: 'terminal_read',
      arguments: JSON.stringify({ session_id: 'own', wait_ms: 99999 }),
    });
    assert.equal(read.step.ok, true, read.content);
    assert.match(read.content, /cursor 5/);
    assert.equal(calls.includes('read:own'), true);

    // Ownership and control are enforced before the engine is called.
    const denied = await runner.run({
      id: 't3',
      name: 'terminal_input',
      arguments: JSON.stringify({ session_id: 'user', text: 'hi', newline: true }),
    });
    assert.equal(denied.step.ok, false);
    assert.match(denied.content, /belongs to the user/);
    const blocked = await runner.run({
      id: 't4',
      name: 'terminal_input',
      arguments: JSON.stringify({ session_id: 'busy', text: 'hi', newline: true }),
    });
    assert.equal(blocked.step.ok, false);
    assert.match(blocked.content, /user is in control/i);
    assert.equal(calls.filter((item) => item.startsWith('input:')).length, 0, 'blocked input never reaches the engine');

    // Invalid arguments are refused by the contract before dispatch.
    const invalid = await runner.run({ id: 't5', name: 'terminal_read', arguments: '{}' });
    assert.equal(invalid.step.ok, false);
    assert.match(invalid.content, /session_id is required/);

    // A disconnected engine is reported, not faked, and its tools are not advertised.
    const noEngine = createToolRunner({
      state: terminalState,
      agent: senku,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
    });
    assert.equal(noEngine.definitions.some((definition) => definition.function.name.startsWith('terminal_')), false);
    const missing = await noEngine.run({ id: 't6', name: 'terminal_list', arguments: '{}' });
    assert.equal(missing.step.ok, false);
    assert.match(missing.content, /not set up/i);

    // PLAN mode refuses mutating terminal tools.
    const planRunner = createToolRunner({
      state: terminalState,
      agent: { ...senku, mode: 'plan' },
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
      terminal: fakeTerminal,
    });
    const planned = await planRunner.run({
      id: 't7',
      name: 'terminal_kill',
      arguments: JSON.stringify({ session_id: 'own' }),
    });
    assert.equal(planned.step.ok, false);
    assert.match(planned.content, /PLAN mode/);
    assert.equal(calls.some((item) => item.startsWith('kill:')), false);

    // Agents without shell access, or with the feature off, get no terminal tools.
    const ordinary = terminalState.agents.find((item) => item.id === 'fashion')!;
    const ordinaryRunner = createToolRunner({
      state: terminalState,
      agent: ordinary,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
      terminal: fakeTerminal,
    });
    assert.equal(ordinaryRunner.definitions.some((definition) => definition.function.name.startsWith('terminal_')), false);

    const offState = { ...terminalState, settings: { ...terminalState.settings, terminalEnabled: false } };
    const offRunner = createToolRunner({
      state: offState,
      agent: senku,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
      terminal: fakeTerminal,
    });
    assert.equal(offRunner.definitions.some((definition) => definition.function.name.startsWith('terminal_')), false);
    console.log('TERMINAL-TOOLS CHECKS OK');
  }

  // Browser tools dispatch through the client behind the policy guard.
  {
    const opened: string[] = [];
    const actions: string[] = [];
    const pageOne = (generation: number, url: string): RawSnapshot => ({
      title: 'Example',
      url,
      generation,
      text: 'Hello',
      buttons: [
        { text: 'Continue', ref: `e${generation}:1` },
        { text: 'Pay now', ref: `e${generation}:2` },
      ],
      inputs: [
        { type: 'text', name: 'email', ref: `e${generation}:3` },
        { type: 'password', name: 'password', ref: `e${generation}:4` },
      ],
    });
    const fakeBrowser: BrowserClient = {
      open: async (url) => {
        opened.push(url);
        return { generation: 1, url, note: 'Opened', observation: pageOne(1, url) };
      },
      snapshot: async () => ({ generation: 1, observation: pageOne(1, 'https://example.com/') }),
      click: async (ref) => {
        actions.push(`click:${ref}`);
        return { generation: 1, note: `Clicked ${ref}` };
      },
      type: async (ref, text) => {
        actions.push(`type:${ref}:${text}`);
        return { generation: 1, note: `Typed into ${ref}` };
      },
      press: async (key) => {
        actions.push(`press:${key}`);
        return { generation: 1 };
      },
      scroll: async (dx, dy) => {
        actions.push(`scroll:${dx},${dy}`);
        return { generation: 1 };
      },
      wait: async (ms) => {
        actions.push(`wait:${ms}`);
        return { generation: 1 };
      },
      screenshot: async () => ({ image: 'data:image/png;base64,AAAA', note: 'Screenshot' }),
      back: async () => ({ generation: 2, note: 'Back', observation: pageOne(2, 'https://example.com/prev') }),
      close: async () => {
        actions.push('close');
      },
    };

    const browserState = createSeedState();
    const senku = browserState.agents.find((item) => item.id === 'builder')!;
    const runner = createToolRunner({
      state: browserState,
      agent: senku,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
      browser: fakeBrowser,
    });
    const names = runner.definitions.map((definition) => definition.function.name);
    for (const name of [
      'browser_open',
      'browser_snapshot',
      'browser_click',
      'browser_type',
      'browser_press',
      'browser_scroll',
      'browser_wait',
      'browser_screenshot',
      'browser_back',
      'browser_close',
    ]) {
      assert.ok(names.includes(name), `missing ${name}`);
    }

    const open = await runner.run({
      id: 'b1',
      name: 'browser_open',
      arguments: JSON.stringify({ url: 'https://example.com/' }),
    });
    assert.equal(open.step.ok, true, open.content);
    assert.match(open.content, /Page: Example/);
    assert.equal(opened[0], 'https://example.com/');

    // Element refs are only accepted from the latest page generation.
    assert.equal(
      (await runner.run({ id: 'b2', name: 'browser_click', arguments: JSON.stringify({ ref: 'e1:1' }) })).step.ok,
      true,
    );
    const stale = await runner.run({ id: 'b3', name: 'browser_click', arguments: JSON.stringify({ ref: 'e0:1' }) });
    assert.equal(stale.step.ok, false);
    assert.match(stale.content, /older page/);
    const unknown = await runner.run({ id: 'b4', name: 'browser_click', arguments: JSON.stringify({ ref: 'e1:99' }) });
    assert.equal(unknown.step.ok, false);
    assert.match(unknown.content, /not in the latest snapshot/);

    // Password fields and payment buttons hand control to the user.
    const password = await runner.run({
      id: 'b5',
      name: 'browser_type',
      arguments: JSON.stringify({ ref: 'e1:4', text: 'secret' }),
    });
    assert.equal(password.step.ok, false);
    assert.match(password.content, /Needs the user/);
    const payment = await runner.run({ id: 'b6', name: 'browser_click', arguments: JSON.stringify({ ref: 'e1:2' }) });
    assert.equal(payment.step.ok, false);
    assert.match(payment.content, /Needs the user/);
    assert.equal(
      actions.some((action) => action.startsWith('type:') || action === 'click:e1:2'),
      false,
      'sensitive actions never reach the client',
    );
    assert.equal(
      (await runner.run({ id: 'b7', name: 'browser_type', arguments: JSON.stringify({ ref: 'e1:3', text: 'hi' }) })).step.ok,
      true,
    );

    // Wait is clamped to the protocol cap.
    await runner.run({ id: 'b8', name: 'browser_wait', arguments: JSON.stringify({ ms: 999999 }) });
    assert.ok(actions.includes(`wait:${LIMITS.browserWaitMaxMs}`));

    // Private origins need explicit confirmation.
    const lanClient: BrowserClient = {
      ...fakeBrowser,
      open: async (url) => {
        opened.push(url);
        return { note: 'Opened', url };
      },
    };
    const lanRunner = createToolRunner({
      state: browserState,
      agent: senku,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
      browser: lanClient,
    });
    const blocked = await lanRunner.run({
      id: 'b9',
      name: 'browser_open',
      arguments: JSON.stringify({ url: 'http://192.168.1.5:8080/' }),
    });
    assert.equal(blocked.step.ok, false);
    assert.match(blocked.content, /private-network/);
    const confirmedRunner = createToolRunner({
      state: browserState,
      agent: senku,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
      browser: lanClient,
      confirmPrivateOrigin: async () => true,
    });
    const allowed = await confirmedRunner.run({
      id: 'b10',
      name: 'browser_open',
      arguments: JSON.stringify({ url: 'http://192.168.1.5:8080/' }),
    });
    assert.equal(allowed.step.ok, true, allowed.content);
    assert.equal(opened.includes('http://192.168.1.5:8080/'), true);

    // Back navigates: the new generation makes older refs stale.
    assert.equal((await runner.run({ id: 'b11', name: 'browser_back', arguments: '{}' })).step.ok, true);
    assert.equal(
      (await runner.run({ id: 'b12', name: 'browser_click', arguments: JSON.stringify({ ref: 'e1:1' }) })).step.ok,
      false,
    );

    // Screenshots ride the existing image pipeline.
    const shot = await runner.run({ id: 'b13', name: 'browser_screenshot', arguments: '{}' });
    assert.equal(shot.step.ok, true);
    assert.equal(shot.images?.[0], 'data:image/png;base64,AAAA');

    // Browser automation off (or no client) means no browser tools.
    const offState = { ...browserState, settings: { ...browserState.settings, terminalBrowserAutomation: false } };
    const offRunner = createToolRunner({
      state: offState,
      agent: senku,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
      browser: fakeBrowser,
    });
    assert.equal(offRunner.definitions.some((definition) => definition.function.name.startsWith('browser_')), false);
    console.log('BROWSER-TOOLS CHECKS OK');
  }

  // Browser controller: one page, serialized actions, takeover fencing, staging.
  {
    let clock = 1_000;
    const controller = new BrowserController({ now: () => clock, actionTimeoutMs: 5000 });

    assert.equal(
      controller.enqueue({ id: 'a0', tool: 'browser_click', generation: 1 }).ok,
      false,
      'no page yet',
    );
    controller.openPage({ url: 'https://example.com/', generation: 1 });
    assert.equal(controller.page()?.generation, 1);

    // Serialized queue: one executing action at a time, in order.
    assert.equal(controller.enqueue({ id: 'a1', tool: 'browser_click', generation: 1 }).ok, true);
    assert.equal(controller.enqueue({ id: 'a2', tool: 'browser_type', generation: 1 }).ok, true);
    assert.equal(controller.enqueue({ id: 'a1', tool: 'browser_click', generation: 1 }).ok, false, 'ids are unique');
    assert.equal(
      controller.enqueue({ id: 'a3', tool: 'browser_click', generation: 0 }).ok,
      false,
      'stale generation refused',
    );
    assert.equal(controller.startNext()?.id, 'a1');
    assert.equal(controller.startNext(), undefined, 'one action in flight');
    controller.complete('a1');
    assert.equal(controller.startNext()?.id, 'a2');

    // Timeout is driven by the clock, not a real timer.
    clock += 5001;
    assert.equal(controller.tick()?.id, 'a2');
    assert.equal(controller.tick(), undefined);

    // User takeover fences everything and blocks new work.
    controller.enqueue({ id: 'a4', tool: 'browser_click', generation: 1 });
    controller.startNext();
    controller.enqueue({ id: 'a5', tool: 'browser_click', generation: 1 });
    const epoch = controller.controlEpoch();
    const takeover = controller.takeOver();
    assert.equal(takeover.fenced, 2);
    assert.equal(takeover.epoch, epoch + 1);
    assert.equal(controller.control(), 'user');
    assert.equal(controller.enqueue({ id: 'a6', tool: 'browser_click', generation: 1 }).ok, false);
    assert.equal(controller.startNext(), undefined, 'nothing starts while the user controls');
    controller.resumeAgent();
    assert.equal(controller.enqueue({ id: 'a7', tool: 'browser_click', generation: 1 }).ok, true);

    // A new page lease cancels queued work and fences in-flight work.
    controller.startNext();
    controller.enqueue({ id: 'a8', tool: 'browser_click', generation: 1 });
    const navigated = controller.openPage({ url: 'https://example.com/next', generation: 2 });
    assert.equal(navigated.fenced, 1);
    assert.equal(navigated.cancelled, 1);
    assert.equal(controller.startNext(), undefined);
    assert.equal(controller.enqueue({ id: 'a9', tool: 'browser_click', generation: 1 }).ok, false);

    // Downloads stage, cap, verify and complete.
    assert.equal(controller.startDownload({ id: 'd1', name: '../../evil/part.bin' }).ok, true);
    assert.equal(controller.downloads()[0].name, 'part.bin');
    assert.equal(controller.appendDownload('d1', 10).ok, true);
    assert.equal(controller.finishDownload('d1', 'nope'), undefined, 'unverified hash refused');
    const finished = controller.finishDownload('d1', 'a'.repeat(64), 'final.bin');
    assert.equal(finished?.status, 'completed');
    assert.equal(finished?.finalName, 'final.bin');
    assert.equal(controller.markImported('d1'), true);
    assert.equal(controller.discardDownload('d1'), false, 'imported downloads are already gone');

    for (let index = 0; index < MAX_STAGED_DOWNLOADS; index += 1) {
      assert.equal(controller.startDownload({ id: `stage-${index}`, name: `f${index}.bin` }).ok, true);
    }
    const full = controller.startDownload({ id: 'overflow', name: 'x.bin' });
    assert.equal(!full.ok && full.code, 'FULL');

    const big = new BrowserController({ now: () => clock });
    big.startDownload({ id: 'huge', name: 'huge.bin' });
    const tooMuch = big.appendDownload('huge', MAX_DOWNLOAD_BYTES + 1);
    assert.equal(!tooMuch.ok && tooMuch.code, 'SIZE_CAP');
    assert.equal(big.downloads()[0].status, 'failed');

    // Clear data needs confirmation and fences everything.
    assert.equal(controller.clearData({ confirm: false }).cleared, false);
    const cleared = controller.clearData({ confirm: true });
    assert.equal(cleared.cleared, true);
    assert.equal(cleared.needsProfileClear, true);
    assert.equal(cleared.discarded, MAX_STAGED_DOWNLOADS);
    assert.equal(controller.page(), undefined);
    assert.equal(controller.control(), 'user', 'automation stays fenced until the user resumes');
    console.log('BROWSER-CONTROLLER CHECKS OK');
  }

  // The terminal view-model turns engine status into what the screen shows.
  {
    const session = (
      id: string,
      owner: SessionSummary['owner'],
      control: SessionSummary['control'] = 'agent',
    ): SessionSummary => ({
      sessionId: id,
      owner,
      mode: 'command',
      status: 'running',
      control,
      cwd: '/home/smar',
      label: id.toUpperCase(),
    });
    const storage = { level: 'ok' as const, claimedBytes: 512 * 1024 * 1024, budgetBytes: 2048 * 1024 * 1024 };

    // The normal build shows nothing, even when the setting is on.
    const hidden = buildTerminalViewModel({
      enabled: true,
      powerBuild: false,
      engine: 'missing',
      sessions: [],
      browserEnabled: true,
    });
    assert.equal(hidden.visible, false);
    assert.equal(hidden.setup, undefined);
    assert.equal(hidden.tabs.length, 0);
    assert.equal(hidden.banner, undefined);
    assert.equal(hidden.actions.newShell, false);
    assert.equal(hidden.actions.openBrowser, false);

    // Power build, engine missing: setup card, no shell actions.
    const missing = buildTerminalViewModel({
      enabled: true,
      powerBuild: true,
      engine: 'missing',
      sessions: [],
      browserEnabled: true,
      storage,
    });
    assert.equal(missing.visible, true);
    assert.equal(missing.setup?.actions.some((action) => action.id === 'install'), true);
    assert.equal(missing.actions.newShell, false);
    assert.equal(missing.actions.openBrowser, true);

    // Provisioning has no action; a failure offers retry.
    assert.equal(
      buildTerminalViewModel({ enabled: true, powerBuild: true, engine: 'provisioning', sessions: [], browserEnabled: false })
        .setup?.actions.length,
      0,
    );
    assert.equal(
      buildTerminalViewModel({
        enabled: true,
        powerBuild: true,
        engine: 'failed',
        engineDetail: 'Disk full',
        sessions: [],
        browserEnabled: false,
      }).setup?.actions.some((action) => action.id === 'retry'),
      true,
    );

    // Ready with no sessions: empty state.
    const empty = buildTerminalViewModel({
      enabled: true,
      powerBuild: true,
      engine: 'ready',
      sessions: [],
      browserEnabled: false,
      storage,
    });
    assert.equal(empty.setup, undefined);
    assert.ok(empty.empty);
    assert.equal(empty.actions.newShell, true);
    assert.equal(empty.actions.stopAll, false);

    // Ready with sessions: tabs, active selection, actions.
    const agentSession = session('s1', { kind: 'agent', agentId: 'builder' });
    const userSession = session('s2', { kind: 'user' }, 'user');
    const ready = buildTerminalViewModel({
      enabled: true,
      powerBuild: true,
      engine: 'ready',
      sessions: [agentSession, userSession],
      activeSessionId: 's2',
      browserEnabled: false,
      storage,
    });
    assert.equal(ready.tabs.length, 2);
    assert.equal(ready.tabs[0].owner, 'builder');
    assert.equal(ready.tabs[1].owner, 'You');
    assert.equal(ready.tabs[1].active, true);
    assert.equal(ready.activeTabId, 's2');
    assert.equal(ready.actions.stopAll, true);
    assert.equal(ready.actions.interrupt, true);
    assert.equal(ready.actions.sendInput, true);
    // Control arbitration: the active session is user-controlled, so the
    // action is "hand back", not "take control".
    assert.equal(ready.actions.resumeAgent, true);
    assert.equal(ready.actions.takeControl, false);
    const agentActive = buildTerminalViewModel({
      enabled: true,
      powerBuild: true,
      engine: 'ready',
      sessions: [agentSession],
      activeSessionId: 's1',
      browserEnabled: false,
      storage,
    });
    assert.equal(agentActive.actions.takeControl, true);
    assert.equal(agentActive.actions.resumeAgent, false);
    assert.equal(ready.empty, undefined);
    assert.match(ready.banner?.text ?? '', /in control/i);

    // A finished session's exit code reaches the tab (off the wire field).
    const exitedSession = { ...session('s3', { kind: 'agent', agentId: 'builder' }), status: 'exited' as const, exitCode: 9 };
    const withExit = buildTerminalViewModel({
      enabled: true,
      powerBuild: true,
      engine: 'ready',
      sessions: [exitedSession],
      browserEnabled: false,
      storage,
    });
    assert.equal(withExit.tabs[0].exitCode, 9);
    assert.equal(withExit.tabs[0].busy, false);
    // A finished session cannot be interrupted or controlled, only cleaned up.
    assert.equal(withExit.actions.interrupt, false);
    assert.equal(withExit.actions.takeControl, false);
    assert.equal(withExit.actions.resumeAgent, false);
    assert.equal(withExit.actions.kill, true);

    // A session recovered after an engine restart explains itself.
    const recoveredSession = {
      ...session('s4', { kind: 'agent', agentId: 'builder' }),
      status: 'detached' as const,
      recovered: true,
      error: 'The engine restarted while this session was running.',
      updatedAt: 5_000,
    };
    const recoveredView = buildTerminalViewModel({
      enabled: true,
      powerBuild: true,
      engine: 'ready',
      sessions: [recoveredSession],
      browserEnabled: false,
      storage,
    });
    assert.equal(recoveredView.tabs[0].recovered, true);
    assert.match(recoveredView.tabs[0].error ?? '', /restarted/);

    // Storage and typed errors take precedence over the information banner.
    const critical = buildTerminalViewModel({
      enabled: true,
      powerBuild: true,
      engine: 'ready',
      sessions: [],
      browserEnabled: false,
      storage: { ...storage, level: 'critical' },
    });
    assert.equal(critical.banner?.tone, 'warning');
    const errored = buildTerminalViewModel({
      enabled: true,
      powerBuild: true,
      engine: 'ready',
      sessions: [],
      browserEnabled: false,
      storage: { ...storage, level: 'over' },
      error: { code: 'QUOTA_EXCEEDED' },
    });
    assert.equal(errored.banner?.tone, 'error');
    assert.match(errored.banner?.text ?? '', /QUOTA_EXCEEDED/);
    // The engine's own message is shown, single-lined, with the code.
    const detailed = buildTerminalViewModel({
      enabled: true,
      powerBuild: true,
      engine: 'ready',
      sessions: [],
      browserEnabled: false,
      error: { code: 'FAILED', message: 'No active rootfs.\nFinish provisioning first.' },
    });
    assert.match(detailed.banner?.text ?? '', /No active rootfs/);
    assert.match(detailed.banner?.text ?? '', /FAILED/);
    assert.equal((detailed.banner?.text ?? '').includes('\n'), false);
    assert.match(describeError('PROTOCOL_MISMATCH'), /versions do not match/);

    // Detached jobs are announced when nothing else outranks them.
    const detached = buildTerminalViewModel({
      enabled: true,
      powerBuild: true,
      engine: 'ready',
      sessions: [{ ...agentSession, status: 'detached' }],
      browserEnabled: false,
      storage,
    });
    assert.match(detached.banner?.text ?? '', /kept running/);

    // Feature off hides the screen even in a Power build.
    assert.equal(
      buildTerminalViewModel({
        enabled: false,
        powerBuild: true,
        engine: 'ready',
        sessions: [agentSession],
        browserEnabled: true,
      }).visible,
      false,
    );

    // Storage text is human-readable.
    assert.match(ready.storage.text, /512 MB of 2048 MB/);
    assert.equal(ready.storage.level, 'ok');
    console.log('TERMINAL-VIEW CHECKS OK');
  }

  // The renderer adapter tracks cursors, gaps and bounded text per session.
  {
    const renderer = new TerminalRendererModel({ maxSessions: 2 });
    renderer.apply({ type: 'init', sessionId: 's1' });
    assert.equal(renderer.cursor('s1'), 0);
    const first = renderer.apply({ type: 'output', sessionId: 's1', fromSeq: 0, nextSeq: 5, data: 'hello' });
    assert.deepEqual(first, [{ type: 'write', sessionId: 's1', data: 'hello' }]);
    assert.equal(renderer.text('s1'), 'hello');
    assert.equal(renderer.cursor('s1'), 5);

    // A page that ends at the cursor is a duplicate and is ignored.
    assert.deepEqual(renderer.apply({ type: 'output', sessionId: 's1', fromSeq: 0, nextSeq: 5, data: 'hello' }), []);

    // Skipped-ahead pages produce an explicit gap marker.
    const skipped = renderer.apply({ type: 'output', sessionId: 's1', fromSeq: 8, nextSeq: 10, data: 'XY' });
    assert.equal(skipped[0].type, 'gap');
    assert.match(renderer.text('s1'), /output missing: seq 5-8/);
    assert.equal(renderer.cursor('s1'), 10);

    // Retention gaps use truncatedBefore.
    renderer.apply({ type: 'output', sessionId: 's1', fromSeq: 20, nextSeq: 22, data: 'ok', truncatedBefore: 18 });
    assert.match(renderer.text('s1'), /output missing: seq 10-18/);

    // Overlapping pages are refused rather than written twice.
    const overlap = renderer.apply({ type: 'output', sessionId: 's1', fromSeq: 20, nextSeq: 30, data: 'DUP' });
    assert.equal(overlap[0].type, 'notice');
    assert.ok(!renderer.text('s1').includes('DUP'));

    // Text is capped per session and the drop is counted.
    const small = new TerminalRendererModel({ maxCharsPerSession: 20 });
    small.apply({ type: 'init', sessionId: 's' });
    small.apply({ type: 'output', sessionId: 's', fromSeq: 0, nextSeq: 1, data: 'a'.repeat(50) });
    assert.equal(small.text('s').length, 20);
    assert.equal(small.droppedChars('s'), 30);

    // Sessions are capped, with a notice for extras.
    renderer.apply({ type: 'init', sessionId: 's2' });
    const third = renderer.apply({ type: 'init', sessionId: 's3' });
    assert.equal(third[0].type, 'notice');
    assert.equal(renderer.sessionIds().length, 2);

    // Status, clear (keeps the cursor) and close.
    assert.deepEqual(renderer.apply({ type: 'status', sessionId: 's1', status: 'exited', exitCode: 0 })[0], {
      type: 'status',
      sessionId: 's1',
      status: 'exited',
      exitCode: 0,
    });
    const cursorBeforeClear = renderer.cursor('s1');
    assert.equal(renderer.apply({ type: 'clear', sessionId: 's1' })[0].type, 'reset');
    assert.equal(renderer.text('s1'), '');
    assert.equal(renderer.cursor('s1'), cursorBeforeClear);
    assert.equal(renderer.apply({ type: 'close', sessionId: 's1' })[0].type, 'close');
    assert.equal(renderer.cursor('s1'), undefined);
    assert.equal(gapMarker(1, 3).includes('1-3'), true);
  }

  // The extra-key row maps phone keys to terminal sequences.
  {
    assert.equal(new Set(TERMINAL_KEYS.map((key) => key.id)).size, TERMINAL_KEYS.length);
    assert.equal(TERMINAL_KEYS.find((key) => key.id === 'up')?.sequence, '\u001b[A');
    assert.equal(TERMINAL_KEYS.find((key) => key.id === 'ctrl-c')?.sequence, '\u0003');
    assert.equal(applyModifiers('c', { ctrl: true, alt: false }), '\u0003');
    assert.equal(applyModifiers('a', { ctrl: true, alt: true }), '\u001b\u0001');
    assert.equal(applyModifiers('x', { ctrl: false, alt: true }), '\u001bx');
    assert.equal(applyModifiers('[', { ctrl: true, alt: false }), '\u001b');
    assert.equal(applyModifiers('?', { ctrl: true, alt: false }), '\u007f');
    assert.equal(applyModifiers('|', { ctrl: true, alt: false }), '\u001c');
    assert.equal(applyModifiers('|', { ctrl: false, alt: false }), '|');
    const ctrl = TERMINAL_KEYS.find((key) => key.id === 'ctrl')!;
    const esc = TERMINAL_KEYS.find((key) => key.id === 'esc')!;
    assert.deepEqual(nextModifiers({ ctrl: false, alt: false }, ctrl), { ctrl: true, alt: false });
    assert.deepEqual(nextModifiers({ ctrl: true, alt: false }, esc), { ctrl: false, alt: false });
    console.log('TERMINAL-RENDERER CHECKS OK');
  }

  // The Power flavor is opt-in; the normal build stays the default.
  {
    assert.equal(isPowerBuild({ EXPO_PUBLIC_SMAR_POWER: '1' }), true);
    assert.equal(isPowerBuild({ EXPO_PUBLIC_SMAR_POWER: 'true' }), true);
    assert.equal(isPowerBuild({ EXPO_PUBLIC_SMAR_POWER: '0' }), false);
    assert.equal(isPowerBuild({ EXPO_PUBLIC_SMAR_POWER: 'yes' }), false);
    assert.equal(isPowerBuild({}), false);
    console.log('BUILD-FLAVOR CHECKS OK');
  }

  // Pure SHA-256 matches the platform implementation.
  {
    const encoder = new TextEncoder();
    const cases: Uint8Array[] = [
      new Uint8Array(),
      encoder.encode('abc'),
      encoder.encode('a'.repeat(1000)),
      Uint8Array.from({ length: 256 }, (_, index) => index),
      new Uint8Array(55),
      new Uint8Array(56),
      new Uint8Array(63),
      new Uint8Array(64),
      new Uint8Array(65),
    ];
    for (const bytes of cases) {
      assert.equal(sha256Hex(bytes), createHash('sha256').update(bytes).digest('hex'));
    }
    // Incremental updates hash the concatenation.
    const hasher = new Sha256();
    hasher.update(encoder.encode('ab'));
    hasher.update(encoder.encode('c'));
    assert.equal(hasher.digestHex(), createHash('sha256').update('abc').digest('hex'));
    // Async chunked hashing is the same hash.
    const big = encoder.encode('x'.repeat(10_000));
    assert.equal(await sha256HexAsync(big, 777), createHash('sha256').update(big).digest('hex'));
    // The manual UTF-8 encoder matches the platform one (and hashing uses it).
    assert.deepEqual(utf8Encode('aé😀'), encoder.encode('aé😀'));
    assert.equal(sha256HexText('aé😀'), createHash('sha256').update('aé😀').digest('hex'));
    console.log('SHA256 CHECKS OK');
  }

  // The bridge view-model validates selections, outbox batches and reviews.
  {
    const send = describeSend([
      { name: 'notes.txt', mime: 'text/plain', text: 'hello' },
      { name: 'a/photo.png', mime: 'image/png', bytes: new Uint8Array([1, 2, 3]) },
    ]);
    assert.equal(send.ok, true);
    assert.equal(send.files[0].name, 'notes.txt');
    assert.equal(send.files[1].name, 'photo.png');
    assert.equal(send.totalBytes, 8);
    assert.equal(describeSend([]).ok, false);
    assert.equal(describeSend([{ name: '..', mime: 'text/plain', text: 'x' }]).ok, false);
    assert.equal(describeSend([{ name: 'both.txt', mime: 'text/plain', text: 'x', bytes: new Uint8Array([1]) }]).ok, false);
    // Only the length is inspected, so this avoids allocating the whole cap.
    const huge = { length: LIMITS.batchMaxBytes + 1 } as Uint8Array;
    assert.equal(describeSend([{ name: 'big.bin', mime: 'application/octet-stream', bytes: huge }]).ok, false);

    const sha = (n: number) => n.toString(16).padStart(64, '0');
    const batches = describeOutbox([
      { batchId: 'ok-batch', files: [{ name: 'a.txt', size: 10, sha256: sha(1), mime: 'text/plain' }] },
      { batchId: 'bad-batch', files: [{ name: '', size: 1, sha256: 'x', mime: 'nope' }] },
    ]);
    assert.equal(batches[0].ok, true);
    assert.equal(batches[0].totalBytes, 10);
    assert.equal(batches[1].ok, false);
    assert.ok(batches[1].errors.length);

    const review = reviewImport({
      outcomes: [
        { importId: 'i1', name: 'a.txt', path: 'general/a.txt', status: 'imported' },
        { importId: 'i2', name: 'b.txt', path: 'general/b.txt', status: 'conflict', reason: 'exists' },
      ],
      imported: 1,
      skipped: 0,
      failed: 1,
    });
    assert.equal(review.tone, 'warning');
    assert.equal(review.retryable, true);
    assert.match(review.summary, /1 imported/);
    assert.equal(review.rows[1].tone, 'warning');
    console.log('BRIDGE-VIEW CHECKS OK');
  }

  // The pack manager validates engine lists and gates install/remove actions.
  {
    const validated = validatePackList({
      packs: [
        { packId: 'node', version: '1.0.0', state: 'installed', downloadBytes: 10, installedBytes: 20, available: true },
        { packId: 'python', state: 'not-installed', downloadBytes: 10, installedBytes: 20, available: true },
        { packId: 'media', state: 'broken', downloadBytes: 10, installedBytes: 30, available: true, error: 'tree missing' },
        { packId: 'busy', state: 'downloading', downloadBytes: 10, installedBytes: 40, available: true },
      ],
      installedBytes: 50,
      reservedBytes: 40,
      budgetBytes: 100,
      jobs: [{ jobId: 'pack-job-1', packId: 'busy', kind: 'install', state: 'running' }],
      catalog: {
        configured: true,
        source: 'pack-catalog.json',
        pinnedSha256: 'b'.repeat(64),
        packCount: 4,
      },
    });
    assert.equal(validated.ok, true);
    if (!validated.ok) throw new Error(validated.error);
    const view = derivePackManager(validated.value);
    assert.deepEqual(view.installable, ['python']);
    assert.deepEqual(view.removable, ['node', 'media']);
    assert.equal(view.busy, true);
    assert.equal(view.storage.level, 'ok');
    assert.equal(view.rows.find((row) => row.packId === 'media')?.tone, 'error');
    assert.equal(view.rows.find((row) => row.packId === 'busy')?.canInstall, false);
    assert.equal(derivePackManager({ ...validated.value, installedBytes: 95 }).storage.level, 'critical');
    assert.equal(view.activeJobs.length, 1);
    // Catalog status: source, pinned hash and why installs are unavailable.
    assert.equal(view.catalog?.configured, true);
    assert.equal(view.catalog?.tone, 'ok');
    assert.equal(view.catalog?.source, 'pack-catalog.json');
    assert.equal(view.catalog?.hashShort, 'b'.repeat(12));
    assert.match(view.catalog?.label ?? '', /4 packs/);
    const missingCatalog = derivePackManager({
      ...validated.value,
      catalog: { configured: false, source: 'pack-catalog.json', packCount: 0, error: 'The signed pack catalog is not installed.' },
    });
    assert.equal(missingCatalog.catalog?.tone, 'error');
    assert.equal(missingCatalog.catalog?.detail, 'The signed pack catalog is not installed.');
    assert.equal(derivePackManager({ ...validated.value, catalog: undefined }).catalog, null);
    assert.equal(
      validatePackList({ packs: [], catalog: { configured: true, source: 'x', pinnedSha256: 'nope', packCount: 0 } }).ok,
      false,
    );
    assert.equal(validatePackList({ packs: [], catalog: { configured: true, source: '', packCount: 0 } }).ok, false);
    assert.equal(validatePackList({ packs: [], catalog: { configured: true, source: 'x', packCount: 65 } }).ok, false);
    assert.equal(validatePackList({ packs: [], catalog: { configured: true, source: 'x', packCount: 1 } }).ok, true);

    // Loopback round-trip carries the catalog status through the RPC.
    const packEngine = new LoopbackEngine();
    const packClient = new LoopbackTerminalClient(packEngine);
    packEngine.seedPack({ packId: 'node', state: 'installed', downloadBytes: 1, installedBytes: 2, available: true });
    const roundTrip = validatePackList(await packClient.listPacks());
    assert.equal(roundTrip.ok, true);
    if (roundTrip.ok) {
      assert.equal(roundTrip.value.catalog?.configured, true);
      assert.equal(roundTrip.value.catalog?.packCount, 1);
    }
    assert.equal(describePackJob({ jobId: 'j1', packId: 'node', state: 'done', packState: 'installed' }).tone, 'ok');
    assert.equal(describePackJob({ jobId: 'j2', packId: 'node', state: 'failed', message: 'boom' }).tone, 'error');
    assert.equal(describePackJob({ jobId: 'j3', packId: 'node', state: 'running' }).terminal, false);
    assert.equal(validatePackJob({ jobId: 'j1', packId: 'node', state: 'running' }).ok, true);
    assert.equal(validatePackJob({ jobId: '', packId: 'node', state: 'running' }).ok, false);
    assert.equal(validatePackJob({ jobId: 'j1', packId: 'NODE', state: 'running' }).ok, false);
    assert.equal(validatePackJob({ jobId: 'j1', packId: 'node', state: 'nope' }).ok, false);
    const running = { jobId: 'j1', packId: 'node', state: 'running' } as const;
    assert.equal(mergePackJobs([running], running).length, 1);
    assert.equal(mergePackJobs([], running).length, 1);
    assert.match(removalPrompt('node'), /\/opt\/smar\/node/);
    assert.equal(view.rows.find((row) => row.packId === 'node')?.version, '1.0.0');
    // Target hashes are deterministic, 64-hex and order-insensitive.
    assert.match(packRemovalTarget('node', '1.0.0'), /^[0-9a-f]{64}$/);
    // Pinned to the Kotlin ApprovalTargets values.
    assert.equal(packRemovalTarget('node', '1.0.0'), 'dc3a792da41e70fa0bf7071acc461eef965b6fd298d654a75b76e65f107554d2');
    assert.equal(outboxImportTarget('out-1', ['b', 'a']), '13c56446c39407c83b734b953ea0bd7f75e81669571d3a88c97fea2928ce3c83');
    assert.equal(packRemovalTarget('node', '1.0.0'), packRemovalTarget('node', '1.0.0'));
    assert.notEqual(packRemovalTarget('node', '1.0.0'), packRemovalTarget('node', '2.0.0'));
    assert.equal(outboxImportTarget('out-1', ['b', 'a']), outboxImportTarget('out-1', ['a', 'b']));
    // A bad list is refused whole, never partially applied.
    assert.equal(validatePackList({ packs: [{ packId: '../x', state: 'installed' }] }).ok, false);
    assert.equal(validatePackList({ packs: [{ packId: 'node', state: 'nonsense' }], installedBytes: 1 }).ok, false);
    assert.equal(validatePackList({ packs: [{ packId: 'node', state: 'installed' }, { packId: 'node', state: 'installed' }] }).ok, false);
    console.log('PACK-MANAGER CHECKS OK');
  }

  // Approval cards: hash-bound, expiry-aware, default deny.
  {
    const now = 1_000_000;
    const validated = validateApprovalList({
      requests: [
        { approvalId: 'ap-1', kind: 'import', requestHash: 'a'.repeat(64), summary: 'Import notes', state: 'pending', createdAt: now - 10_000, expiresAt: now + 30_000, consumed: false },
        { approvalId: 'ap-2', kind: 'password', requestHash: 'b'.repeat(64), summary: 'Enter password', state: 'pending', createdAt: now - 1_000, expiresAt: now + 200_000, consumed: false },
        { approvalId: 'ap-3', kind: 'pack-removal', requestHash: 'c'.repeat(64), summary: 'Remove node', state: 'approved', createdAt: now - 20_000, expiresAt: now + 100_000, consumed: false },
        { approvalId: 'ap-4', kind: 'upload', requestHash: 'd'.repeat(64), summary: 'Upload', state: 'expired', createdAt: now - 500_000, expiresAt: now - 200_000, consumed: false },
      ],
    });
    assert.equal(validated.ok, true);
    if (!validated.ok) throw new Error(validated.error);
    const view = buildApprovalView(validated.value.requests, now);
    assert.equal(view.pending, 2);
    assert.equal(view.approved, 1);
    assert.equal(view.expired, 1);
    assert.equal(view.attention, true);
    assert.equal(view.banner?.tone, 'warning');
    assert.equal(view.rows[0].approvalId, 'ap-1'); // pending, soonest expiry first
    assert.equal(view.rows[0].canApprove, true);
    assert.equal(view.rows[0].countdown, '30s');
    assert.equal(view.rows[0].requestHash, 'a'.repeat(64));
    assert.equal(view.rows.find((row) => row.approvalId === 'ap-3')?.canConsume, true);
    assert.equal(view.rows.find((row) => row.approvalId === 'ap-4')?.canApprove, false);
    assert.equal(describeDecision('EXPIRED').tone, 'warning');
    assert.equal(describeDecision('HASH_MISMATCH').tone, 'error');
    assert.equal(describeDecision().tone, 'ok');
    // The browser screen only shows uploads; an absent filter shows everything.
    const uploadsOnly = filterApprovals(validated.value.requests, ['upload']);
    assert.deepEqual(uploadsOnly.map((request) => request.approvalId), ['ap-4']);
    assert.equal(filterApprovals(validated.value.requests).length, 4);
    assert.equal(filterApprovals(validated.value.requests, []).length, 4);
    assert.equal(filterApprovals(validated.value.requests, ['upload', 'import']).length, 2);
    assert.equal(filterApprovals(validated.value.requests, ['payment']).length, 0);
    // Kind chips for the central approvals view: All first, then each kind.
    const options = approvalKindOptions(validated.value.requests);
    assert.equal(options[0].kind, 'all');
    assert.equal(options[0].count, 4);
    assert.equal(options[0].active, true);
    assert.deepEqual(
      options.slice(1).map((option) => option.kind),
      ['import', 'password', 'pack-removal', 'upload'],
    );
    assert.equal(options[1].label, 'Import files');
    const uploadOnly = approvalKindOptions(validated.value.requests, 'upload');
    assert.equal(uploadOnly.find((option) => option.kind === 'upload')?.active, true);
    assert.equal(uploadOnly[0].active, false);
    // A selection that is no longer present falls back to All.
    assert.equal(approvalKindOptions(validated.value.requests, 'payment')[0].active, true);
    // Invalid entries reject the whole list.
    assert.equal(
      validateApprovalList({ requests: [{ approvalId: 'x', kind: 'nope', requestHash: 'h', state: 'pending', createdAt: 1, expiresAt: 2, consumed: false }] }).ok,
      false,
    );
    assert.equal(
      validateApprovalList({ requests: [{ approvalId: 'x', kind: 'import', requestHash: 'h', state: 'bogus', createdAt: 1, expiresAt: 2, consumed: false }] }).ok,
      false,
    );
    console.log('APPROVAL-VIEW CHECKS OK');
  }

  // Audit viewer: action chips, text filtering, tones and bounded rows.
  {
    const entries = [
      { at: Date.UTC(2026, 0, 2, 3, 4, 5), actor: 'You', action: 'terminal.shell-access', summary: 'Shell access enabled for Senku', correlationId: 'turn-1' },
      { at: Date.UTC(2026, 0, 2, 3, 3, 0), actor: 'Senku', action: 'terminal.outbox-import', summary: 'Imported 2 files' },
      { at: Date.UTC(2026, 0, 2, 3, 2, 0), actor: 'You', action: 'terminal.overwrite', summary: 'Replaced notes.txt' },
      { at: Date.UTC(2026, 0, 2, 3, 1, 0), actor: 'Senku', action: 'mcp-add', summary: 'Added docs server' },
      { at: Date.UTC(2026, 0, 2, 3, 0, 0), actor: 'You', action: 'mcp-remove', summary: 'Removed old server' },
    ];
    const all = filterAuditEntries(entries);
    assert.equal(all.total, 5);
    assert.equal(all.shown, 5);
    assert.equal(all.rows[0].action, 'terminal.shell-access'); // newest first
    assert.equal(all.actions[0].action, 'all');
    assert.equal(all.actions[0].count, 5);
    assert.deepEqual(
      all.actions.slice(1).map((option) => option.action),
      ['mcp-add', 'mcp-remove', 'terminal.outbox-import', 'terminal.overwrite', 'terminal.shell-access'],
    );
    assert.equal(all.tone, 'error'); // an overwrite is visible
    assert.match(all.summary, /5 of 5 entries/);
    assert.equal(all.empty, undefined);

    // Tones by action family.
    assert.equal(auditTone('terminal.overwrite'), 'error');
    assert.equal(auditTone('terminal.shell-access'), 'warning');
    assert.equal(auditTone('mcp-remove'), 'warning');
    assert.equal(auditTone('pack-removal'), 'warning');
    assert.equal(auditTone('mcp-add'), 'ok');
    assert.equal(auditTone('terminal.outbox-import'), 'ok');
    assert.equal(auditTone('browser.sensitive'), 'info');

    // Action chip.
    const byAction = filterAuditEntries(entries, { action: 'mcp-add' });
    assert.equal(byAction.shown, 1);
    assert.equal(byAction.rows[0].summary, 'Added docs server');
    assert.equal(byAction.actions.find((option) => option.action === 'mcp-add')?.active, true);

    // Text filter over actor, action, summary and correlation id.
    assert.equal(filterAuditEntries(entries, { query: 'senku' }).matched, 3); // 2 actors + 1 summary
    assert.equal(filterAuditEntries(entries, { query: 'IMPORT' }).matched, 1);
    assert.equal(filterAuditEntries(entries, { query: 'turn-1' }).matched, 1);
    assert.equal(filterAuditEntries(entries, { query: 'shell' }).matched, 1);

    // Display cap keeps the newest entries while matched stays complete.
    const capped = filterAuditEntries(entries, {}, 2);
    assert.equal(capped.matched, 5);
    assert.equal(capped.shown, 2);
    assert.equal(capped.rows[0].action, 'terminal.shell-access');

    // Skipped malformed lines are reported, not hidden.
    assert.match(filterAuditEntries(entries, {}, 50, 3).summary, /3 malformed lines skipped/);

    const none = filterAuditEntries(entries, { query: 'nothing' });
    assert.equal(none.rows.length, 0);
    assert.equal(none.empty, 'No entries match this filter.');
    assert.equal(filterAuditEntries([]).empty, 'No audit entries yet.');

    assert.equal(auditTime(0), '--');
    assert.equal(auditTime(Date.UTC(2026, 0, 2, 3, 4, 5)), '2026-01-02 03:04:05');
    console.log('AUDIT-VIEW CHECKS OK');
  }

  // Importing an outbox batch writes real Workspace entries through the ledger.
  {
    resetImportLedger();
    const state = createSeedState();
    const update = (recipe: (draft: typeof state) => void) => recipe(state);
    const encoder = new TextEncoder();
    const contents = new Map<string, Uint8Array>([
      ['notes.csv', encoder.encode('id,amount\n1,20\n')],
      ['photo.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47])],
      ['large.log', encoder.encode('x'.repeat(120 * 1024))],
    ]);
    const built = buildManifest({
      batchId: 'outbox-1',
      direction: 'outbox',
      createdAt: 1,
      files: [...contents.entries()].map(([name, bytes]) => ({
        name,
        size: bytes.length,
        sha256: sha256Hex(bytes),
        mime: name.endsWith('.png') ? 'image/png' : name.endsWith('.csv') ? 'text/csv' : 'text/plain',
      })),
    });
    if (!built.ok) throw new Error('manifest fixture failed');

    const importBatch = () =>
      importOutboxBatch({
        batchId: 'outbox-1',
        files: built.manifest.files,
        state,
        update,
        read: async (name) => contents.get(name) ?? null,
        sha256: async (bytes) => sha256Hex(bytes),
        folder: 'general/imports',
      });

    const result = await importBatch();
    assert.equal(result.imported, 3, JSON.stringify(result.outcomes));
    const textEntry = fileAtPath(state, 'general/imports/notes.csv');
    assert.ok(textEntry && !textEntry.binary && textEntry.notes.includes('1,20'));
    const binaryEntry = fileAtPath(state, 'general/imports/photo.png');
    assert.ok(binaryEntry?.binary && binaryEntry.textOnDisk === undefined);
    const largeEntry = fileAtPath(state, 'general/imports/large.log');
    assert.ok(largeEntry?.binary && largeEntry.textOnDisk === true, 'large text stays on disk');

    // A retry with the same batch is a no-op thanks to the ledger.
    const retry = await importBatch();
    assert.equal(retry.imported, 0);
    assert.equal(retry.skipped, 3);

    // Writes-disabled blocks imports before anything is touched.
    const off = createSeedState();
    off.settings.writes = false;
    const offResult = await importOutboxBatch({
      batchId: 'outbox-2',
      files: built.manifest.files,
      state: off,
      update: (recipe) => recipe(off),
      read: async (name) => contents.get(name) ?? null,
      sha256: async (bytes) => sha256Hex(bytes),
    });
    assert.match(offResult.error ?? '', /writes are disabled/i);
    console.log('BRIDGE-IMPORT CHECKS OK');
  }

  // Import reconciliation uses the stored/derived hash, never the path alone.
  {
    const state = createSeedState();
    const update = (recipe: (draft: typeof state) => void) => recipe(state);
    const target = workspaceImportTarget({ state, update, folder: 'general/imports' });
    const encoder = new TextEncoder();
    const text = 'id,amount\n1,20\n';
    const bytes = encoder.encode(text);
    const hash = sha256Hex(bytes);
    const destination = (name: string) => `general/imports/${name}`;

    const written = await target.write({
      importId: 'i1',
      path: 'general/imports/rc.csv',
      name: 'rc.csv',
      mime: 'text/csv',
      size: bytes.length,
      sha256: hash,
      representation: 'note',
      text,
      bytes,
    });
    assert.equal((await target.find('general/imports/rc.csv'))?.sha256, hash);

    // A changed note no longer matches: reconciliation must not trust it.
    const entry = fileById(state, written.fileId)!;
    entry.notes = `${entry.notes}edited`;
    assert.notEqual((await target.find('general/imports/rc.csv'))?.sha256, hash);

    // Restore the exact content and reconcile a pending import instead of conflicting.
    entry.notes = text;
    const ledger = await importLedger();
    const manifestResult = buildManifest({
      batchId: 'rc-a',
      direction: 'outbox',
      createdAt: 1,
      files: [{ name: 'rc.csv', size: bytes.length, sha256: hash, mime: 'text/csv' }],
    });
    if (!manifestResult.ok) throw new Error('manifest fixture failed');
    const importId = importIdFor('rc-a', 0, hash);
    await ledger.begin({ importId, path: 'general/imports/rc.csv', sha256: hash });
    const reconciled = await runOutboxImport({
      manifest: manifestResult.manifest,
      ledger,
      target,
      destination,
      read: async () => bytes,
      sha256: async (value) => sha256Hex(value),
    });
    assert.equal(reconciled.outcomes[0].status, 'reconciled', JSON.stringify(reconciled.outcomes));

    // A different existing file stays a conflict and is never overwritten.
    const other = encoder.encode('other content');
    const otherHash = sha256Hex(other);
    await target.write({
      importId: 'i2',
      path: 'general/imports/conflict.csv',
      name: 'conflict.csv',
      mime: 'text/csv',
      size: other.length,
      sha256: otherHash,
      representation: 'note',
      text: 'other content',
      bytes: other,
    });
    const filesBefore = state.files.length;
    const second = buildManifest({
      batchId: 'rc-b',
      direction: 'outbox',
      createdAt: 1,
      files: [{ name: 'conflict.csv', size: bytes.length, sha256: hash, mime: 'text/csv' }],
    });
    if (!second.ok) throw new Error('manifest fixture failed');
    const conflictId = importIdFor('rc-b', 0, hash);
    await ledger.begin({ importId: conflictId, path: 'general/imports/conflict.csv', sha256: hash });
    const conflicted = await runOutboxImport({
      manifest: second.manifest,
      ledger,
      target,
      destination,
      read: async () => bytes,
      sha256: async (value) => sha256Hex(value),
    });
    assert.equal(conflicted.outcomes[0].status, 'conflict');
    assert.equal(state.files.length, filesBefore, 'nothing new was written');

    // Disk-backed entries keep their hash for the same reconciliation.
    const binaryBytes = new Uint8Array([1, 2, 3]);
    const binaryHash = sha256Hex(binaryBytes);
    await target.write({
      importId: 'i3',
      path: 'general/imports/img.png',
      name: 'img.png',
      mime: 'image/png',
      size: binaryBytes.length,
      sha256: binaryHash,
      representation: 'binary',
      bytes: binaryBytes,
    });
    assert.equal((await target.find('general/imports/img.png'))?.sha256, binaryHash);
    console.log('BRIDGE-RECONCILE CHECKS OK');
  }

  // Replacing a conflicting file requires an approval bound to both hashes.
  {
    const state = createSeedState();
    const update = (recipe: (draft: typeof state) => void) => recipe(state);
    const target = workspaceImportTarget({ state, update, folder: 'general/imports' });
    const encoder = new TextEncoder();
    const oldBytes = encoder.encode('old content');
    const newBytes = encoder.encode('new content');
    const oldHash = sha256Hex(oldBytes);
    const newHash = sha256Hex(newBytes);

    const existing = await target.write({
      importId: 'o1',
      path: 'general/imports/report.csv',
      name: 'report.csv',
      mime: 'text/csv',
      size: oldBytes.length,
      sha256: oldHash,
      representation: 'note',
      text: 'old content',
      bytes: oldBytes,
    });

    const built = buildManifest({
      batchId: 'ow',
      direction: 'outbox',
      createdAt: 1,
      files: [{ name: 'report.csv', size: newBytes.length, sha256: newHash, mime: 'text/csv' }],
    });
    if (!built.ok) throw new Error('manifest fixture failed');
    const manifest = built.manifest;
    const destination = (name: string) => `general/imports/${name}`;
    const ledger = await importLedger();
    const read = async () => newBytes;
    const sha256 = async (value: Uint8Array) => sha256Hex(value);

    // A pending import that meets the different existing file conflicts.
    const pendingId = importIdFor('ow', 0, newHash);
    await ledger.begin({ importId: pendingId, path: 'general/imports/report.csv', sha256: newHash });
    const conflict = await runOutboxImport({ manifest, ledger, target, destination, read, sha256 });
    assert.equal(conflict.outcomes[0].status, 'conflict');
    assert.equal(fileById(state, existing.fileId)?.notes, 'old content');

    // Approved overwrite replaces the same entry under a fresh import id.
    const overwriteTarget = workspaceImportTarget({
      state,
      update,
      folder: 'general/imports',
      overwrite: {
        path: 'general/imports/report.csv',
        existingFileId: existing.fileId,
        existingSha256: oldHash,
        newSha256: newHash,
      },
    });
    const replaced = await runOutboxImport({
      manifest: { ...manifest, batchId: 'ow-replace' },
      ledger,
      target: overwriteTarget,
      destination,
      read,
      sha256,
    });
    assert.equal(replaced.outcomes[0].status, 'imported', JSON.stringify(replaced.outcomes));
    assert.equal(state.files.filter((file) => file.path === 'general/imports/report.csv').length, 1, 'replaced in place');
    assert.equal(fileById(state, existing.fileId)?.notes, 'new content');

    // A stale approval (the file changed after the user looked) is refused.
    const staleTarget = workspaceImportTarget({
      state,
      update,
      folder: 'general/imports',
      overwrite: {
        path: 'general/imports/report.csv',
        existingFileId: existing.fileId,
        existingSha256: oldHash,
        newSha256: newHash,
      },
    });
    await assert.rejects(
      () =>
        staleTarget.write({
          importId: 'o2',
          path: 'general/imports/report.csv',
          name: 'report.csv',
          mime: 'text/csv',
          size: newBytes.length,
          sha256: newHash,
          representation: 'note',
          text: 'new content',
          bytes: newBytes,
        }),
      /changed/,
    );

    // Approving different content than the batch is refused before anything runs.
    const mismatch = await importOutboxBatch({
      batchId: 'ow',
      files: manifest.files,
      state,
      update,
      read,
      sha256,
      attempt: 'mismatch',
      overwrite: {
        path: 'general/imports/report.csv',
        existingFileId: existing.fileId,
        existingSha256: oldHash,
        newSha256: sha256Hex(encoder.encode('other')),
      },
    });
    assert.match(mismatch.error ?? '', /does not match/);
    console.log('BRIDGE-OVERWRITE CHECKS OK');
  }

  // The Power <-> Engine RPC contract validates every envelope.
  {
    assert.equal(new Set(RPC_METHODS).size, RPC_METHODS.length);
    assert.ok(RPC_METHODS.includes('session.start') && RPC_METHODS.includes('bridge.stageInbox'));
    assert.ok(RPC_METHODS.includes('rootfs.status') && RPC_METHODS.includes('rootfs.provision'));
    assert.equal(validateRpcRequest({ operationId: 'op-1', method: 'rootfs.status', params: { x: 1 } }).ok, false);
    assert.equal(validateRpcRequest({ operationId: 'op-1', method: 'rootfs.status' }).ok, true);

    assert.equal(validateRpcRequest({ operationId: 'op-1', method: 'session.start', params: { command: 'ls' } }).ok, true);
    assert.equal(validateRpcRequest({ operationId: 'bad id!', method: 'session.start' }).ok, false);
    assert.equal(validateRpcRequest({ operationId: 'op-1', method: 'nope' }).ok, false);
    assert.equal(validateRpcRequest({ operationId: 'op-1', method: 'ping', params: { x: 1 } }).ok, false);
    assert.equal(validateRpcRequest({ operationId: 'op-1', method: 'ping' }).ok, true);

    assert.equal(validateRpcResponse({ operationId: 'op-1', ok: true, result: { sessionId: 's' } }, 'op-1').ok, true);
    assert.equal(validateRpcResponse({ operationId: 'op-1', ok: true, result: 1 }, 'op-2').ok, false);
    assert.equal(validateRpcResponse({ operationId: 'op-1', ok: false, error: { code: 'NOPE', message: 'x' } }).ok, false);
    assert.equal(validateRpcResponse({ operationId: 'op-1', ok: false, error: { code: 'BUSY', message: 'engine busy' } }).ok, true);
    const normalized = validateRpcResponse({
      operationId: 'op-1',
      ok: false,
      error: { code: 'BUSY', message: 'engine busy', retryable: false },
    });
    assert.equal(normalized.ok && normalized.value.ok === false && normalized.value.error.retryable, true, 'retryability comes from the taxonomy');
    assert.equal(validateRpcResponse({ operationId: 'op-1', ok: true }).ok, false);

    assert.equal(rpcError('BUSY', 'engine busy').retryable, true);
    assert.equal(rpcError('PERMISSION_DENIED', 'no').retryable, false);
    assert.equal(rpcError('QUOTA_EXCEEDED', 'full').retryable, false);

    const first = validateEngineEvent({ engineEpoch: 'e1', seq: 1, type: 'session', payload: {} });
    assert.equal(first.ok, true);
    if (!first.ok) throw new Error('event fixture failed');
    const duplicate = validateEngineEvent({ engineEpoch: 'e1', seq: 1, type: 'session', payload: {} }, first.next);
    assert.equal(!duplicate.ok && duplicate.reason, 'duplicate');
    const gap = validateEngineEvent({ engineEpoch: 'e1', seq: 4, type: 'session', payload: {} }, first.next);
    assert.equal(!gap.ok && gap.reason, 'gap');
    const changed = validateEngineEvent({ engineEpoch: 'e2', seq: 2, type: 'session', payload: {} }, first.next);
    assert.equal(!changed.ok && changed.reason, 'epoch-changed');
    const second = validateEngineEvent({ engineEpoch: 'e1', seq: 2, type: 'output', payload: { data: 'x' } }, first.next);
    assert.equal(second.ok && second.next.lastSeq, 2);
    assert.equal(validateEngineEvent({ engineEpoch: 'e1', seq: 0, type: 'session', payload: {} }).ok, false);
    assert.equal(validateEngineEvent({ engineEpoch: 'e1', seq: 1, type: 'nope', payload: {} }).ok, false);

    const sessionFacts = {
      sessionId: 's1',
      owner: { kind: 'agent', agentId: 'builder' },
      mode: 'command',
      status: 'running',
      control: 'agent',
      cwd: '/home/smar',
    };
    const snapshot = validateEngineSnapshot({
      engineEpoch: 'e1',
      seq: 12,
      protocolVersion: PROTOCOL_VERSION,
      sessions: [sessionFacts],
    });
    assert.equal(snapshot.ok, true);
    // Exit codes from the engine are kept, and out-of-range ones are refused.
    const finishedSnapshot = validateEngineSnapshot({
      engineEpoch: 'e1',
      seq: 13,
      protocolVersion: PROTOCOL_VERSION,
      sessions: [{ ...sessionFacts, status: 'exited', exitCode: 7 }],
    });
    assert.equal(finishedSnapshot.ok, true);
    if (finishedSnapshot.ok) assert.equal(finishedSnapshot.snapshot.sessions[0].exitCode, 7);
    assert.equal(
      validateEngineSnapshot({
        engineEpoch: 'e1',
        seq: 13,
        protocolVersion: PROTOCOL_VERSION,
        sessions: [{ ...sessionFacts, exitCode: 999 }],
      }).ok,
      false,
      'out-of-range exit code is refused',
    );
    // Recovered-session detail is validated, not trusted blindly.
    const recoveredSnapshot = validateEngineSnapshot({
      engineEpoch: 'e1',
      seq: 14,
      protocolVersion: PROTOCOL_VERSION,
      sessions: [
        {
          ...sessionFacts,
          status: 'detached',
          error: 'The engine restarted while this session was running.',
          updatedAt: 5_000,
          recovered: true,
        },
      ],
    });
    assert.equal(recoveredSnapshot.ok, true);
    if (recoveredSnapshot.ok) {
      const recovered = recoveredSnapshot.snapshot.sessions[0];
      assert.equal(recovered.recovered, true);
      assert.equal(recovered.updatedAt, 5_000);
      assert.match(recovered.error ?? '', /restarted/);
    }
    assert.equal(
      validateEngineSnapshot({
        engineEpoch: 'e1',
        seq: 14,
        protocolVersion: PROTOCOL_VERSION,
        sessions: [{ ...sessionFacts, error: 'bad\u0000error' }],
      }).ok,
      false,
      'control characters in an error are refused',
    );
    assert.equal(
      validateEngineSnapshot({ engineEpoch: 'e1', seq: 1, protocolVersion: PROTOCOL_VERSION + 5, sessions: [] }).ok,
      false,
      'future protocol is refused',
    );
    assert.equal(
      validateEngineSnapshot({
        engineEpoch: 'e1',
        seq: 1,
        protocolVersion: PROTOCOL_VERSION,
        sessions: [{ ...sessionFacts, status: 'zombie' }],
      }).ok,
      false,
      'unknown session state is refused',
    );
    assert.equal(
      validateEngineSnapshot({
        engineEpoch: 'e1',
        seq: 1,
        protocolVersion: PROTOCOL_VERSION,
        sessions: [{ ...sessionFacts, owner: { kind: 'agent' } }],
      }).ok,
      false,
      'owner without an agent id is refused',
    );
    console.log('RPC-CONTRACT CHECKS OK');
  }

  // The loopback client maps every TerminalClient method onto the RPC contract.
  {
    const engine = new LoopbackEngine();
    const client = new LoopbackTerminalClient(engine);

    const started = await client.start({ mode: 'command', command: 'echo hi' });
    assert.equal(started.sessionId, 's1');
    assert.match(started.output, /echo hi/);
    assert.equal((await client.session('s1'))?.sessionId, 's1');
    assert.equal(await client.session('nope'), undefined);
    assert.equal((await client.list()).sessions.length, 1);
    const read = await client.read({ session_id: 's1', cursor: 1 });
    assert.match(read.output, /echo hi/);
    assert.equal((await client.read({ session_id: 's1', cursor: read.cursor })).output, '');
    await client.input({ session_id: 's1', text: 'hello\n' });
    await client.interrupt({ session_id: 's1' });
    await client.wait({ session_id: 's1', timeout_ms: 10 });
    await client.kill({ session_id: 's1' });
    await client.close({ session_id: 's1' });

    const inbox = await client.stageInbox({ files: [{ name: 'a.txt', mime: 'text/plain', text: 'hi' }] });
    assert.equal(inbox.files, 1);
    engine.seedOutbox(
      'out-1',
      [{ name: 'r.csv', size: 2, sha256: 'a'.repeat(64), mime: 'text/csv' }],
      new Map([['r.csv', new Uint8Array([1, 2])]]),
    );
    assert.equal((await client.listOutbox())[0].batchId, 'out-1');
    assert.deepEqual(await client.fetchOutboxFile({ batchId: 'out-1', name: 'r.csv' }), new Uint8Array([1, 2]));
    assert.equal(await client.fetchOutboxFile({ batchId: 'out-1', name: 'missing' }), null);
    await client.ackOutbox({ batchId: 'out-1', importIds: ['i1'] });
    assert.equal(engine.acks[0].batchId, 'out-1');

    engine.seedPack({ packId: 'node', version: '1.0.0', state: 'not-installed', downloadBytes: 10, installedBytes: 20, available: true });
    const packs = await client.listPacks();
    assert.equal(packs.packs.length, 1);
    assert.equal(packs.budgetBytes, 2 * 1024 * 1024 * 1024);
    assert.equal((await client.installPack({ packId: 'node' })).state, 'done');
    assert.equal((await client.removePack({ packId: 'node' })).state, 'done');
    engine.seedPackJob({ jobId: 'pack-job-9', packId: 'python', state: 'running' });
    assert.equal((await client.cancelPack({ jobId: 'pack-job-9' })).cancelled, true);

    assert.deepEqual(engine.calls, [
      'session.start',
      'session.facts',
      'session.facts',
      'session.list',
      'session.read',
      'session.read',
      'session.input',
      'session.interrupt',
      'session.wait',
      'session.kill',
      'session.close',
      'bridge.stageInbox',
      'bridge.listOutbox',
      'bridge.fetchOutboxFile',
      'bridge.fetchOutboxFile',
      'bridge.ackOutbox',
      'pack.list',
      'pack.install',
      'pack.remove',
      'pack.cancel',
    ]);

    // Typed errors travel through the same envelopes.
    await assert.rejects(
      () => client.read({ session_id: 'missing' }),
      (error: unknown) => error instanceof RpcCallError && error.code === 'NOT_FOUND',
    );
    await assert.rejects(
      () => client.installPack({ packId: 'ghost' }),
      (error: unknown) => error instanceof RpcCallError && error.code === 'NOT_FOUND',
    );
    const second = await client.start({ mode: 'interactive' });
    engine.setControl(second.sessionId, 'user');
    await assert.rejects(
      () => client.input({ session_id: second.sessionId, text: 'x' }),
      (error: unknown) => error instanceof RpcCallError && error.code === 'USER_IN_CONTROL',
    );

    // Event cursors drive session state; gaps and epochs force a snapshot reset.
    const eventsEngine = new LoopbackEngine();
    const eventsClient = new LoopbackTerminalClient(eventsEngine);
    const cursor = new SessionEventCursor();
    await eventsClient.start({ mode: 'interactive' });
    await eventsClient.start({ mode: 'interactive' });
    await eventsClient.kill({ session_id: 's1' });
    const events = eventsEngine.events();
    assert.equal(events.length, 3);
    assert.equal(cursor.apply(events[0]).ok, true);
    assert.equal(cursor.sessionsSnapshot().length, 1);
    const duplicate = cursor.apply(events[0]);
    assert.equal(!duplicate.ok && duplicate.reason, 'duplicate');
    const gap = cursor.apply(events[2]);
    assert.equal(!gap.ok && gap.reason, 'gap');

    const snapshot = validateEngineSnapshot(eventsEngine.snapshot());
    assert.equal(snapshot.ok, true);
    if (!snapshot.ok) throw new Error('snapshot fixture failed');
    cursor.reset(snapshot.snapshot);
    assert.equal(cursor.sessionsSnapshot().length, 2);
    assert.equal(cursor.cursorState()?.lastSeq, 3);
    const replay = cursor.apply(events[1]);
    assert.equal(!replay.ok && replay.reason, 'duplicate', 'a missed event is not applied after resync');

    eventsEngine.epoch = 'epoch-2';
    await eventsClient.start({ mode: 'interactive' });
    const changed = cursor.apply(eventsEngine.events()[3]);
    assert.equal(!changed.ok && changed.reason, 'epoch-changed');

    // A response for the wrong operation is rejected, not returned.
    class BadEngine extends LoopbackEngine {
      async handle(request: RpcRequest): Promise<RpcResponse> {
        const response = await super.handle(request);
        return { ...response, operationId: 'op-wrong' };
      }
    }
    const badClient = new LoopbackTerminalClient(new BadEngine());
    await assert.rejects(() => badClient.list(), /not "op-1"/);
    console.log('RPC-LOOPBACK CHECKS OK');
  }

  // Approvals over the RPC contract: request, decide once, invalidate on drift.
  {
    const engine = new LoopbackEngine();
    const client = new LoopbackTerminalClient(engine);
    const created = await client.requestApproval({ approvalId: 'ap-1', kind: 'import', requestHash: 'h1', summary: 'Import a file' });
    assert.equal(created.state, 'pending');
    assert.equal((await client.listApprovals()).requests.length, 1);
    const decided = await client.decideApproval({ approvalId: 'ap-1', decision: 'approved', requestHash: 'h1' });
    assert.equal(decided.state, 'approved');
    await assert.rejects(
      () => client.decideApproval({ approvalId: 'ap-1', decision: 'denied', requestHash: 'h1' }),
      (error: unknown) => error instanceof RpcCallError,
    );
    await client.requestApproval({ approvalId: 'ap-2', kind: 'overwrite', requestHash: 'h2' });
    await assert.rejects(
      () => client.decideApproval({ approvalId: 'ap-2', decision: 'denied', requestHash: 'other' }),
      (error: unknown) => error instanceof RpcCallError && error.code === 'INVALIDATED',
    );
    const after = (await client.listApprovals()).requests.find((request) => request.approvalId === 'ap-2');
    assert.equal(after?.state, 'invalidated');

    // The browser screen's entry point: request an upload, show only uploads,
    // decide it, and the card becomes consumable instead of actionable.
    await client.requestApproval({ approvalId: 'ap-up', kind: 'upload', requestHash: 'u1', summary: 'Send 2 files' });
    const listed = validateApprovalList(await client.listApprovals());
    assert.equal(listed.ok, true);
    if (listed.ok) {
      const card = buildApprovalView(filterApprovals(listed.value.requests, ['upload']), 1_000_000);
      assert.equal(card.rows.length, 1);
      assert.equal(card.rows[0].approvalId, 'ap-up');
      assert.equal(card.rows[0].canApprove, true);
      const decided = await client.decideApproval({
        approvalId: 'ap-up',
        decision: 'approved',
        requestHash: card.rows[0].requestHash,
      });
      assert.equal(decided.state, 'approved');
      const reloaded = validateApprovalList(await client.listApprovals());
      const row = reloaded.ok
        ? buildApprovalView(filterApprovals(reloaded.value.requests, ['upload']), 1_000_000).rows.find(
            (item) => item.approvalId === 'ap-up',
          )
        : undefined;
      assert.equal(row?.canApprove, false);
      assert.equal(row?.canConsume, true);
    }
    console.log('APPROVAL-LOOPBACK CHECKS OK');
  }

  // Browser tool calls map onto browser.action and results are validated.
  {
    const open = parseBrowserCall('browser_open', { url: 'https://example.com' });
    assert.equal(open.ok, true);
    if (!open.ok) throw new Error(open.error);
    assert.deepEqual(browserRpcParams(open.value), { action: 'open', args: { url: 'https://example.com' } });

    const typed = parseBrowserCall('browser_type', { ref: 'e2:3', text: 'hi', submit: true });
    assert.equal(typed.ok, true);
    if (typed.ok) {
      assert.deepEqual(browserRpcParams(typed.value), { action: 'type', args: { ref: 'e2:3', text: 'hi', submit: true } });
    }

    // Uploads are metadata-only and go through the inbox bridge, not the page.
    const upload = parseBrowserCall('browser_upload', { files: [{ name: 'a/../notes.txt', mime: 'text/plain' }] });
    assert.equal(upload.ok, true);
    if (upload.ok) {
      assert.deepEqual(upload.value.args, { files: [{ name: 'notes.txt', mime: 'text/plain' }] });
      assert.equal(browserRpcParams(upload.value), null);
    }
    assert.equal(isEffectfulBrowserTool('browser_upload'), true);
    assert.equal(parseBrowserCall('browser_upload', {}).ok, false);
    assert.equal(parseBrowserCall('browser_upload', { files: [{ name: 'x', mime: 'nope' }] }).ok, false);

    assert.equal(validateBrowserResult({ generation: 1, url: 'https://example.com', note: 'Opened' }).ok, true);
    assert.equal(validateBrowserResult({ image: 'data:image/png;base64,AA==' }).ok, true);
    assert.equal(validateBrowserResult({ image: 'not-an-image' }).ok, false);
    assert.equal(validateBrowserResult({ generation: -1 }).ok, false);
    assert.equal(validateBrowserResult({ observation: 'text' }).ok, false);
    assert.equal(validateBrowserResult({ closed: 'yes' }).ok, false);

    // The loopback browser client speaks the same RPC contract.
    const engine = new LoopbackEngine();
    const browser = new LoopbackBrowserClient(engine);
    const opened = await browser.open('https://example.com');
    assert.equal(opened.url, 'https://example.com');
    assert.equal(opened.generation, 1);
    await browser.snapshot();
    await browser.click('e1:2');
    await browser.type('e1:2', 'hi', true);
    await browser.press('Enter');
    await browser.scroll(1, 2);
    await browser.wait(5);
    assert.match((await browser.screenshot()).image, /^data:image\//);
    await browser.close();
    assert.equal(engine.calls.filter((method) => method === 'browser.action').length, 9);
    await assert.rejects(() => browser.snapshot(), (error: unknown) => error instanceof RpcCallError);

    const fresh = new LoopbackBrowserClient(new LoopbackEngine());
    await assert.rejects(() => fresh.open('file:///etc/passwd'), (error: unknown) => error instanceof RpcCallError);
    console.log('BROWSER-RPC CHECKS OK');
  }

  // Browser tab view model: generation-scoped refs, takeover, rows and downloads.
  {
    const page = { url: 'https://example.com/', generation: 2, openedAt: 1 };
    const raw: RawSnapshot = {
      title: 'Example',
      url: page.url,
      generation: 2,
      text: 'Hello',
      links: [{ text: 'Docs', href: 'https://example.com/docs', ref: 'e2:1' }],
      buttons: [{ text: 'Buy now', ref: 'e2:2' }],
      inputs: [{ type: 'password', name: 'pw', ref: 'e2:3' }, { type: 'text', name: 'q', ref: 'e1:9' }],
    };
    const actions: BrowserAction[] = [
      { id: 'a1', tool: 'browser_click', generation: 2, state: 'executing', enqueuedAt: 900 },
      { id: 'a2', tool: 'browser_open', generation: 2, state: 'stale', enqueuedAt: 950 },
    ];
    const downloads: DownloadRecord[] = [
      { id: 'd1', name: 'report.pdf', bytes: 10, status: 'completed', startedAt: 1 },
    ];
    const view = buildBrowserViewModel({ page, control: 'agent', epoch: 0, actions, downloads, snapshot: raw, now: 1000 });
    assert.equal(view.title, 'Example');
    assert.equal(view.address.valid, true);
    assert.equal(view.generation, 2);
    assert.equal(view.busy, true);
    assert.equal(view.buttons.open, false); // busy
    assert.equal(view.buttons.screenshot, false);
    assert.equal(view.buttons.importDownload, true);
    assert.equal(view.buttons.takeOver, true);
    const rows = view.snapshot?.rows ?? [];
    assert.equal(rows.find((item) => item.ref === 'e2:1')?.stale, false);
    assert.equal(rows.find((item) => item.ref === 'e1:9')?.stale, true); // old generation
    assert.equal(rows.find((item) => item.ref === 'e2:3')?.sensitive, true); // password
    assert.equal(rows.find((item) => item.ref === 'e2:2')?.sensitive, true); // Buy now
    assert.equal(view.actions.find((item) => item.id === 'a2')?.tone, 'warning');
    assert.equal(view.downloads[0].tone, 'ok');

    // Takeover pauses the agent until control is given back.
    const taken = buildBrowserViewModel({ page, control: 'user', epoch: 1, actions: [], downloads: [], now: 1000 });
    assert.equal(taken.banner?.tone, 'warning');
    assert.equal(taken.banner?.action, 'resume');
    assert.equal(taken.buttons.resume, true);
    assert.equal(taken.buttons.takeOver, false);
    assert.equal(taken.buttons.screenshot, false);

    // No page: info banner and no page actions.
    const empty = buildBrowserViewModel({ control: 'agent', epoch: 0, actions: [], downloads: [] });
    assert.equal(empty.banner?.tone, 'info');
    assert.equal(empty.buttons.back, false);

    // Address validation mirrors what the engine will accept.
    assert.equal(inspectAddress('https://example.com/x').valid, true);
    assert.equal(inspectAddress('javascript:alert(1)').valid, false);
    assert.equal(inspectAddress('https://user:pass@example.com').valid, false);
    assert.equal(inspectAddress('').valid, false);

    // Errors take over the banner.
    const failed = buildBrowserViewModel({ page, control: 'agent', epoch: 0, actions: [], downloads: [], error: 'browser crashed' });
    assert.equal(failed.banner?.tone, 'error');
    console.log('BROWSER-VIEW CHECKS OK');
  }

  // Browser session folding: safe URLs, monotonic generations, stale snapshots.
  {
    const first: RawSnapshot = { title: 'One', text: 'hello', links: [] };
    const second: RawSnapshot = { title: 'Two', text: 'again', links: [] };

    assert.equal(safeBrowserUrl('https://example.com/a'), 'https://example.com/a');
    assert.equal(safeBrowserUrl('http://example.com/'), 'http://example.com/');
    assert.equal(safeBrowserUrl('javascript:alert(1)'), undefined);
    assert.equal(safeBrowserUrl('https://user:pass@example.com'), undefined);
    assert.equal(safeBrowserUrl(`https://example.com/${'a'.repeat(3000)}`), undefined);
    assert.equal(safeBrowserUrl('https://example.com/\u0001'), undefined);
    assert.equal(safeBrowserUrl('not a url'), undefined);

    const opened = reduceBrowserResult(
      EMPTY_BROWSER_SESSION,
      { url: 'https://example.com/a', generation: 2, note: 'Opened\npage', observation: first },
      'https://example.com',
    );
    assert.equal(opened.url, 'https://example.com/a');
    assert.equal(opened.generation, 2);
    assert.equal(opened.snapshot, first);
    assert.equal(opened.note, 'Opened page');

    // An untrusted result URL never replaces the requested one.
    const hostile = reduceBrowserResult(opened, { url: 'javascript:alert(1)', generation: 3 }, 'https://example.com/b');
    assert.equal(hostile.url, 'https://example.com/b');
    assert.equal(hostile.generation, 3);
    // New generation without an observation invalidates the old snapshot.
    assert.equal(hostile.snapshot, undefined);

    // Generations only move forward, and a same-generation snapshot replaces.
    const regressed = reduceBrowserResult({ ...opened, generation: 5 }, { generation: 2, observation: second });
    assert.equal(regressed.generation, 5);
    assert.equal(regressed.snapshot, second);

    const capped = reduceBrowserResult(EMPTY_BROWSER_SESSION, { note: `x${'y'.repeat(500)}` });
    assert.equal(capped.note?.length, 200);

    const failed = reduceBrowserError(opened, new Error('boom\nline'));
    assert.equal(failed.error, 'boom line');
    assert.equal(failed.url, opened.url);
    assert.equal(failed.snapshot, opened.snapshot);
    const recovered = reduceBrowserResult(failed, { note: 'retry' });
    assert.equal(recovered.error, undefined);
    assert.equal(recovered.url, opened.url);

    assert.deepEqual(reduceBrowserClosed(), EMPTY_BROWSER_SESSION);

    // The runtime seam is process-local and resettable.
    resetBrowserRuntime();
    assert.equal(getBrowserRuntime().client, undefined);
    const fakeClient = {
      open: async () => ({}),
      snapshot: async () => ({}),
      click: async () => ({}),
      type: async () => ({}),
      press: async () => ({}),
      scroll: async () => ({}),
      wait: async () => ({}),
      screenshot: async () => ({ image: 'data:image/png;base64,AA==' }),
      back: async () => ({}),
      close: async () => undefined,
    };
    setBrowserRuntime({ client: fakeClient });
    assert.equal(getBrowserRuntime().client, fakeClient);
    resetBrowserRuntime();
    assert.equal(getBrowserRuntime().client, undefined);

    // Page host: an explicit not-connected state, never a blank box.
    const offline = describePageHost({ connected: false, hasSurface: false, control: 'agent' });
    assert.equal(offline.kind, 'not-connected');
    assert.equal(offline.showSurface, false);
    assert.equal(offline.title, 'Browser not available here');
    assert.equal(describePageHost({ connected: true, hasSurface: false, control: 'agent' }).kind, 'no-surface');
    assert.equal(describePageHost({ connected: true, hasSurface: true, control: 'agent' }).kind, 'idle');

    const hosted = describePageHost({
      connected: true,
      hasSurface: true,
      page: { url: 'https://example.com/', generation: 2 },
      control: 'agent',
    });
    assert.equal(hosted.kind, 'page');
    assert.equal(hosted.showSurface, true);
    assert.equal(hosted.canTakeOver, true);
    assert.equal(hosted.url, 'https://example.com/');
    assert.equal(hosted.generation, 2);
    const hostedUser = describePageHost({
      connected: true,
      hasSurface: true,
      page: { url: 'https://example.com/', generation: 2 },
      control: 'user',
    });
    assert.equal(hostedUser.canTakeOver, false);
    assert.equal(hostedUser.title, 'You have control');
    console.log('BROWSER-SESSION CHECKS OK');
  }

  // Browser screen gate: same policy as the agent tools, with a LAN
  // confirmation bound to the exact origin.
  {
    const allowed = gateNavigation({ address: 'https://example.com/x' });
    assert.equal(allowed.kind, 'allowed');
    assert.equal(allowed.kind === 'allowed' && allowed.url, 'https://example.com/x');

    for (const address of ['file:///etc/passwd', 'javascript:alert(1)', 'https://user:pass@example.com', 'not a url']) {
      const blocked = gateNavigation({ address });
      assert.equal(blocked.kind, 'blocked');
      if (blocked.kind === 'blocked') assert.equal(blocked.message.length > 0, true);
    }

    const lan = gateNavigation({ address: 'http://192.168.1.20:8080/admin' });
    assert.equal(lan.kind, 'confirm');
    if (lan.kind === 'confirm') {
      assert.equal(lan.origin, 'http://192.168.1.20:8080');
      assert.equal(lan.host, '192.168.1.20');
      assert.match(lan.prompt, /192\.168\.1\.20/);
      assert.match(lan.prompt, /local network/);
    }
    assert.equal(
      gateNavigation({ address: 'http://192.168.1.20:8080/admin', confirmedOrigins: ['http://192.168.1.20:8080'] }).kind,
      'allowed',
    );
    // A different port is a different origin, so it asks again.
    assert.equal(
      gateNavigation({ address: 'http://192.168.1.20:8080/admin', confirmedOrigins: ['http://192.168.1.20:9090'] }).kind,
      'confirm',
    );
    // Loopback is allowed without a card; a public host resolving private asks.
    assert.equal(gateNavigation({ address: 'http://localhost:8080/' }).kind, 'allowed');
    assert.equal(gateNavigation({ address: 'https://intranet.example.com', resolvedIps: ['10.0.0.7'] }).kind, 'confirm');
    console.log('NAVIGATION-GATE CHECKS OK');
  }

  // Browser downloads are verified, deduped, approval-bound and sendable.
  {
    const one = utf8Encode('one');
    const three = utf8Encode('three');
    const four = utf8Encode('four');
    const records: DownloadRecord[] = [
      { id: 'd1', name: 'report.txt', bytes: 3, status: 'completed', startedAt: 1, sha256: sha256Hex(one), completedAt: 2 },
      { id: 'd2', name: 'blob.bin', bytes: 3, status: 'completed', startedAt: 1, sha256: sha256Hex(one) },
      { id: 'd3', name: 'wrong.txt', bytes: 99, status: 'completed', startedAt: 1, sha256: sha256Hex(three) },
      { id: 'd4', name: 'hash.txt', bytes: 4, status: 'completed', startedAt: 1, sha256: '0'.repeat(64) },
      { id: 'd5', name: '   ', bytes: 3, status: 'completed', startedAt: 1, sha256: sha256Hex(one) },
      { id: 'd6', name: 'report.txt', bytes: 3, status: 'completed', startedAt: 1, sha256: sha256Hex(one) },
      { id: 'd7', name: 'later.txt', bytes: 3, status: 'downloading', startedAt: 1 },
      { id: 'd8', name: 'report.txt', bytes: 5, status: 'completed', startedAt: 1, sha256: sha256Hex(three) },
    ];
    const bytes = new Map<string, Uint8Array>([
      ['d1', one],
      ['d3', three],
      ['d4', four],
      ['d6', one],
      ['d8', three],
    ]);
    const checks = await verifyDownloads(records, async (id) => bytes.get(id) ?? null, (data) => sha256Hex(data));
    const byId = new Map(checks.map((check) => [check.id, check]));
    assert.equal(byId.get('d1')?.ok, true);
    assert.equal(byId.get('d2')?.reason, 'unreadable');
    assert.equal(byId.get('d3')?.reason, 'size-mismatch');
    assert.equal(byId.get('d4')?.reason, 'hash-mismatch');
    assert.equal(byId.get('d5')?.reason, 'unsafe-name');
    assert.equal(byId.get('d6')?.reason, 'duplicate');
    assert.equal(byId.get('d7')?.reason, 'not-completed');
    assert.equal(byId.get('d8')?.ok, true);

    const prepared = prepareDownloads(checks);
    assert.equal(prepared.ok, true);
    if (!prepared.ok) throw new Error(prepared.error);
    assert.deepEqual(prepared.entries.map((entry) => entry.name), ['report.txt', 'report (2).txt']);
    assert.equal(prepared.totalBytes, 8);
    assert.equal(prepared.skipped.length, 6);
    assert.equal(prepareDownloads(checks.filter((check) => check.ok), { maxFiles: 1, maxBytes: 100 }).ok, false);
    assert.equal(prepareDownloads(checks.filter((check) => check.ok), { maxFiles: 10, maxBytes: 2 }).ok, false);

    const target = downloadApprovalTarget('import', 'batch-1', prepared.entries);
    assert.equal(target.length, 64);
    assert.equal(buildDownloadBatch({ batchId: 'batch-1', entries: prepared.entries }).ok, false);
    assert.equal(
      buildDownloadBatch({ batchId: 'batch-1', entries: prepared.entries, approval: { approvalId: 'ap-1', targetHash: '0'.repeat(64) } }).ok,
      false,
    );
    const built = buildDownloadBatch({ batchId: 'batch-1', entries: prepared.entries, approval: { approvalId: 'ap-1', targetHash: target } });
    assert.equal(built.ok, true);
    if (built.ok) {
      assert.equal(built.batch.manifest.length, 2);
      assert.equal(built.batch.totalBytes, 8);
      assert.equal(validateManifest({ batchId: 'batch-1', direction: 'outbox', createdAt: 1, files: built.batch.manifest }).ok, true);
    }

    const inboxTarget = downloadApprovalTarget('inbox', 'batch-1', prepared.entries);
    assert.notEqual(inboxTarget, target);
    const inbox = buildDownloadBatch({
      batchId: 'batch-1',
      mode: 'inbox',
      entries: prepared.entries,
      approval: { approvalId: 'ap-2', targetHash: inboxTarget },
    });
    assert.equal(inbox.ok, true);
    if (inbox.ok) assert.equal(downloadsToInbox(inbox.batch)[0].bytes.length, 3);
    console.log('BROWSER-DOWNLOADS CHECKS OK');
  }

  // Download staging: selection rules and the verified, bound send plan.
  {
    const bytes = new TextEncoder().encode('report');
    const records = [
      { id: 'd1', name: 'report.pdf', finalName: 'report-final.pdf', bytes: bytes.length, status: 'completed', startedAt: 1, sha256: 'a'.repeat(64) },
      { id: 'd2', name: 'big.zip', bytes: 100, status: 'downloading', startedAt: 2 },
      { id: 'd3', name: 'broken.bin', bytes: 5, status: 'failed', startedAt: 3, reason: 'hash mismatch' },
      { id: 'd4', name: 'old.txt', bytes: 7, status: 'imported', startedAt: 4 },
    ];
    const view = deriveDownloadStaging(records, ['d1', 'd2', 'd4']);
    assert.equal(view.rows.length, 4);
    assert.deepEqual(view.importable, ['d1']);
    assert.deepEqual(view.selectedIds, ['d1']); // only completed can be selected
    assert.equal(view.rows.find((row) => row.id === 'd1')?.name, 'report-final.pdf');
    assert.equal(view.rows.find((row) => row.id === 'd3')?.tone, 'error');
    assert.equal(view.rows.find((row) => row.id === 'd3')?.reason, 'hash mismatch');
    assert.equal(view.rows.find((row) => row.id === 'd4')?.canDiscard, false);
    assert.equal(view.stagedBytes, bytes.length + 100);
    assert.equal(view.completedBytes, bytes.length);
    assert.equal(view.level, 'warning');
    assert.equal(view.canSend, true);
    assert.equal(view.sendLabel, 'Import 1 file');
    assert.equal(view.inboxLabel, 'Send 1 file to terminal');
    assert.equal(sendLabel('import', 0), 'Import');
    assert.equal(sendLabel('inbox', 0), 'Send to terminal');
    assert.equal(sendLabel('import', 2), 'Import 2 files');
    assert.equal(sendLabel('inbox', 2), 'Send 2 files to terminal');
    assert.equal(sendLabel('inbox', -3), 'Send to terminal');
    assert.match(view.summary, /4 downloads/);
    assert.match(view.summary, /1 ready/);

    const none = deriveDownloadStaging([]);
    assert.equal(none.canSend, false);
    assert.equal(none.sendLabel, 'Import');
    assert.equal(none.inboxLabel, 'Send to terminal');
    assert.equal(none.empty, 'Files you download in the browser are staged here.');
    assert.equal(deriveDownloadStaging(records).canSend, false);

    const send = (overrides = {}) =>
      prepareDownloadSend({
        records,
        selected: ['d1'],
        batchId: 'dl-1',
        read: async () => bytes,
        sha256: () => 'a'.repeat(64),
        ...overrides,
      });
    const prepared = await send();
    assert.equal(prepared.ok, true, prepared.ok ? '' : prepared.error);
    if (prepared.ok) {
      assert.equal(prepared.value.entries.length, 1);
      assert.equal(prepared.value.entries[0].name, 'report-final.pdf');
      assert.equal(prepared.value.totalBytes, bytes.length);
      assert.equal(prepared.value.batchId, 'dl-1');
      assert.match(prepared.value.targetHash, /^[0-9a-f]{64}$/);
      assert.equal(prepared.value.mode, 'import');
    }
    const repeated = await send();
    assert.equal(repeated.ok && repeated.value.targetHash, prepared.ok ? prepared.value.targetHash : '');
    const otherBatch = await send({ batchId: 'dl-2' });
    assert.notEqual(otherBatch.ok && otherBatch.value.targetHash, prepared.ok ? prepared.value.targetHash : '');
    // The two destinations are different approval targets.
    const toInbox = await send({ mode: 'inbox' });
    assert.equal(toInbox.ok, true);
    if (toInbox.ok) {
      assert.equal(toInbox.value.mode, 'inbox');
      assert.notEqual(toInbox.value.targetHash, prepared.ok ? prepared.value.targetHash : '');
    }

    // Every failure stops before a batch can be built.
    assert.equal((await send({ selected: [] })).ok, false);
    assert.equal((await send({ selected: ['d2'] })).ok, false); // not completed
    assert.equal((await send({ read: async () => null })).ok, false);
    assert.equal((await send({ sha256: () => 'b'.repeat(64) })).ok, false);
    let reads = 0;
    const unsafe = await send({
      batchId: '../escape',
      read: async () => {
        reads += 1;
        return bytes;
      },
    });
    assert.equal(unsafe.ok, false);
    assert.equal(reads, 0, 'an unsafe batch id is refused before reading');
    console.log('DOWNLOAD-STAGING CHECKS OK');
  }

  // Browser data controls: the confirmation names what is lost; the report
  // says what actually happened.
  {
    const downloads = [
      { id: 'd1', name: 'a.txt', bytes: 1, status: 'completed', startedAt: 1 },
      { id: 'd2', name: 'b.txt', bytes: 2, status: 'downloading', startedAt: 2 },
      { id: 'd3', name: 'c.txt', bytes: 3, status: 'imported', startedAt: 3 },
      { id: 'd4', name: 'd.txt', bytes: 4, status: 'discarded', startedAt: 4 },
    ];
    const preview = previewClearData({ downloads, activeActions: 2, hasPage: true });
    assert.equal(preview.downloads, 2); // imported/discarded are not at risk
    assert.equal(preview.actions, 2);
    assert.equal(preview.hasWork, true);
    assert.match(preview.summary, /the open page/);
    assert.match(preview.summary, /2 agent actions/);
    assert.match(preview.summary, /2 staged downloads/);
    assert.match(preview.summary, /Cookies and cache/);

    const idle = previewClearData({ downloads: [], activeActions: 0, hasPage: false });
    assert.equal(idle.hasWork, false);
    assert.match(idle.summary, /Nothing is staged/);

    const nothing = describeClearData({ cleared: false, cancelled: 0, discarded: 0, needsProfileClear: false });
    assert.equal(nothing.cleared, false);
    assert.equal(nothing.tone, 'info');
    assert.equal(nothing.summary, 'Nothing was cleared.');

    const cleared = describeClearData({ cleared: true, cancelled: 2, discarded: 3, needsProfileClear: true });
    assert.equal(cleared.tone, 'warning');
    assert.equal(cleared.needsProfileClear, true);
    assert.equal(cleared.cancelled, 2);
    assert.equal(cleared.discarded, 3);
    assert.match(cleared.summary, /2 actions cancelled/);
    assert.match(cleared.summary, /3 downloads discarded/);

    const quiet = describeClearData({ cleared: true, cancelled: 0, discarded: 0, needsProfileClear: true });
    assert.equal(quiet.tone, 'ok');
    assert.equal(quiet.summary, 'Browser data cleared.');
    console.log('BROWSER-DATA CHECKS OK');
  }

  // Browser uploads are sanitised, hashed, capped and approval-bound.
  {
    const alpha = utf8Encode('alpha');
    const beta = utf8Encode('beta');
    const prepared = prepareUploads([
      { name: 'a.txt', mime: 'text/plain', bytes: alpha },
      { name: 'a.txt', bytes: beta },
      { name: '   ', bytes: alpha },
    ]);
    assert.equal(prepared.ok, true);
    if (!prepared.ok) throw new Error(prepared.error);
    assert.deepEqual(prepared.entries.map((entry) => entry.name), ['a.txt', 'a (2).txt']);
    assert.equal(prepared.skipped.length, 1);
    assert.equal(prepared.totalBytes, 9);
    assert.equal(prepared.entries[0].mime, 'text/plain');
    assert.equal(prepared.entries[1].mime, 'text/plain'); // .txt extension, even after renaming
    const unknown = prepareUploads([{ name: 'blob', bytes: alpha }]);
    assert.equal(unknown.ok && unknown.entries[0].mime, 'application/octet-stream');

    assert.equal(prepareUploads([{ name: 'a.txt', bytes: alpha }], { maxFiles: 0, maxBytes: 100 }).ok, false);
    assert.equal(prepareUploads([{ name: 'a.txt', bytes: alpha }], { maxFiles: 5, maxBytes: 2 }).ok, false);

    const target = uploadApprovalTarget('up-1', prepared.entries);
    assert.equal(target.length, 64);
    assert.equal(buildUploadBatch({ batchId: 'up-1', entries: prepared.entries }).ok, false);
    assert.equal(
      buildUploadBatch({ batchId: 'up-1', entries: prepared.entries, approval: { approvalId: 'ap-1', targetHash: '0'.repeat(64) } }).ok,
      false,
    );
    const built = buildUploadBatch({
      batchId: 'up-1',
      entries: prepared.entries,
      approval: { approvalId: 'ap-1', targetHash: target },
    });
    assert.equal(built.ok, true);
    if (built.ok) {
      assert.equal(built.batch.files.length, 2);
      assert.equal(built.batch.totalBytes, 9);
      assert.deepEqual(Array.from(built.batch.files[0].bytes as Uint8Array), Array.from(alpha));
    }
    console.log('BROWSER-UPLOADS CHECKS OK');
  }

  // Storage breakdown: validated engine report, separate Power areas, cached.
  {
    const validated = validateStorageSnapshot({
      areas: [
        { area: 'base', bytes: 100 },
        { area: 'packs', bytes: 50 },
        { area: 'inbox', bytes: 25 },
      ],
      reservedBytes: 25,
      budgetBytes: 400,
    });
    assert.equal(validated.ok, true);
    if (!validated.ok) throw new Error(validated.error);
    const view = buildStorageView(validated.value, { workspaceBytes: 999, browserProfileBytes: 111 });
    assert.equal(view.usedBytes, 200);
    assert.equal(view.ratio, 0.5);
    assert.equal(view.level, 'ok');
    assert.equal(view.engineRows.length, 4); // three areas + reservations
    assert.equal(view.engineRows.find((row) => row.area === 'reservations')?.bytes, 25);
    assert.equal(view.powerRows.length, 2);
    assert.equal(view.powerRows[0].bytes, 999);
    assert.equal(formatStorageBytes(1024), '1.0 KB');
    assert.equal(buildStorageView({ ...validated.value, budgetBytes: 250 }, { workspaceBytes: 0, browserProfileBytes: 0 }).level, 'warning');
    assert.equal(buildStorageView({ ...validated.value, budgetBytes: 200 }, { workspaceBytes: 0, browserProfileBytes: 0 }).level, 'critical');

    // Bad reports are refused whole.
    assert.equal(validateStorageSnapshot({ areas: [{ area: 'nope', bytes: 1 }] }).ok, false);
    assert.equal(validateStorageSnapshot({ areas: [{ area: 'base', bytes: -1 }] }).ok, false);
    assert.equal(validateStorageSnapshot({ areas: [{ area: 'base', bytes: 1 }, { area: 'base', bytes: 2 }] }).ok, false);

    // The cache dedupes concurrent loads and expires.
    let loads = 0;
    const cache = createBreakdownCache(1000);
    const loader = async () => {
      loads += 1;
      return view;
    };
    const [a, b] = await Promise.all([cache.load(loader, 0), cache.load(loader, 0)]);
    assert.equal(a, b);
    assert.equal(loads, 1);
    assert.equal(cache.peek(500), view);
    assert.equal(cache.peek(1001), undefined);
    await cache.load(loader, 1001);
    assert.equal(loads, 2);
    cache.invalidate();
    await cache.load(loader, 1002);
    assert.equal(loads, 3);

    // The loopback client speaks the same storage RPC.
    const engine = new LoopbackEngine();
    engine.seedStorage({ areas: [{ area: 'base', bytes: 10 }], reservedBytes: 5, budgetBytes: 100 });
    const reported = validateStorageSnapshot(await new LoopbackTerminalClient(engine).storageBreakdown());
    assert.equal(reported.ok, true);
    if (reported.ok) {
      assert.equal(buildStorageView(reported.value, { workspaceBytes: 0, browserProfileBytes: 0 }).usedBytes, 15);
    }
    console.log('STORAGE-BREAKDOWN CHECKS OK');
  }

  // Settings sync: local values map onto the engine mirror and the diff drives
  // the pending update.
  {
    const local = engineSettingsFromLocal({
      terminalEnabled: true,
      terminalBrowserAutomation: true,
      terminalMaxSessions: 9,
      terminalStorageBudgetMB: 2048,
    });
    assert.equal(local.maxSessions, LIMITS.maxSessions);
    assert.equal(local.storageBudgetBytes, 2048 * 1024 * 1024);
    assert.equal(local.browserAutomation, true);

    const validated = validateSettingsSnapshot({
      epoch: 'e1',
      protocolVersion: 3,
      settings: { terminalEnabled: true, browserAutomation: false, maxSessions: 4, storageBudgetBytes: 2 * 1024 * 1024 * 1024 },
      updatedAt: 5,
    });
    assert.equal(validated.ok, true);
    if (!validated.ok) throw new Error(validated.error);

    const inSync = buildSettingsSync(validated.value.settings, validated.value.settings);
    assert.equal(inSync.pending, false);
    assert.equal(inSync.level, 'ok');
    assert.deepEqual(inSync.changes, {});

    const drifted = buildSettingsSync(
      { ...validated.value.settings, browserAutomation: true, maxSessions: 2 },
      validated.value.settings,
    );
    assert.equal(drifted.pending, true);
    assert.equal(drifted.level, 'warning');
    assert.deepEqual(drifted.changes, { browserAutomation: true, maxSessions: 2 });
    assert.equal(drifted.rows.find((row) => row.key === 'browserAutomation')?.same, false);

    assert.equal(validateSettingsUpdate({ maxSessions: 99 }).ok, false);
    assert.equal(validateSettingsUpdate({ terminalEnabled: 'yes' }).ok, false);
    assert.equal(validateSettingsUpdate({ terminalEnabled: false }).ok, true);
    assert.equal(
      validateSettingsSnapshot({ epoch: 'e1', protocolVersion: 1, settings: { maxSessions: 99 }, updatedAt: 1 }).ok,
      false,
    );

    // Loopback round-trip through the RPC contract.
    const engine = new LoopbackEngine();
    const client = new LoopbackTerminalClient(engine);
    assert.equal(validateSettingsSnapshot(await client.getSettings()).ok, true);
    const updated = validateSettingsSnapshot(await client.updateSettings({ terminalEnabled: false, maxSessions: 99 }));
    assert.equal(updated.ok, true);
    if (updated.ok) {
      assert.equal(updated.value.settings.terminalEnabled, false);
      assert.equal(updated.value.settings.maxSessions, LIMITS.maxSessions);
    }

    // The panel's cycle: local drift -> validated update -> engine mirror -> in sync.
    const cycleEngine = new LoopbackEngine();
    const cycleClient = new LoopbackTerminalClient(cycleEngine);
    const before = validateSettingsSnapshot(await cycleClient.getSettings());
    assert.equal(before.ok, true);
    if (before.ok) {
      const driftedLocal = engineSettingsFromLocal({
        terminalEnabled: true,
        terminalBrowserAutomation: true,
        terminalMaxSessions: 2,
        terminalStorageBudgetMB: 2048,
      });
      const drift = buildSettingsSync(driftedLocal, before.value.settings);
      assert.equal(drift.pending, true);
      assert.deepEqual(drift.changes, { browserAutomation: true, maxSessions: 2 });
      const update = validateSettingsUpdate(drift.changes);
      assert.equal(update.ok, true);
      if (update.ok) {
        const after = validateSettingsSnapshot(await cycleClient.updateSettings(update.value));
        assert.equal(after.ok, true);
        if (after.ok) {
          assert.equal(buildSettingsSync(driftedLocal, after.value.settings).pending, false);
          assert.equal(buildSettingsSync(driftedLocal, after.value.settings).level, 'ok');
        }
      }
    }
    console.log('SETTINGS-SYNC CHECKS OK');
  }

  // Engine diagnostics: the bundle validates strictly, the view formats it,
  // and the share text always crosses the redaction boundary.
  {
    const bundle = {
      kind: 'smar-engine-diagnostics',
      version: 1,
      generatedAt: Date.UTC(2026, 0, 2, 3, 4, 5),
      engine: { version: '0.1.0', protocolVersion: 3, epoch: 'epoch-1' },
      logs: {
        discarded: 0,
        lines: [
          { at: 1, level: 'info', tag: 'service', message: 'started' },
          { at: 2, level: 'warn', tag: 'net', message: 'Authorization: Bearer abc.def' },
        ],
      },
      audit: {
        discarded: 0,
        entries: [{ at: 3, actor: 'You', action: 'engine.install', summary: 'password=hunter2' }],
      },
      sessions: [
        {
          sessionId: 's1',
          ownerAgentId: 'senku',
          mode: 'command',
          state: 'interrupted',
          cursor: 4,
          cwd: '/home/smar/project',
          label: 'key sk-abcdefghijklmnop',
          updatedAt: 20,
        },
      ],
      storage: {
        areas: [{ area: 'base', bytes: 100 }, { area: 'packs', bytes: 50 }],
        reservedBytes: 25,
        budgetBytes: 1_000,
        totalBytes: 175,
      },
    };

    const validated = validateDiagnosticsBundle(bundle);
    assert.equal(validated.ok, true);
    if (!validated.ok) throw new Error(validated.error);
    assert.equal(validated.value.sessions[0].exitCode, undefined);

    const view = buildDiagnosticsView(validated.value);
    assert.equal(view.level, 'ok');
    assert.equal(view.summary.includes('Linux engine 0.1.0'), true);
    assert.equal(view.summary.includes('healthy'), true);
    assert.deepEqual(
      view.sections.map((section) => section.key),
      ['environment', 'activity', 'sessions', 'storage'],
    );
    assert.equal(view.sections[0].rows.find((row) => row.label === 'Protocol')?.value, 'v3');
    assert.equal(view.sections[3].rows.find((row) => row.label === 'Used')?.value, '175 B');

    // The share text is redacted; the source bundle is untouched.
    assert.equal(view.shareText.includes('abc.def'), false);
    assert.equal(view.shareText.includes('hunter2'), false);
    assert.equal(view.shareText.includes('abcdefghijklmnop'), false);
    assert.equal(view.shareText.includes('[redacted]'), true);
    assert.equal(bundle.logs.lines[1].message, 'Authorization: Bearer abc.def');
    assert.equal(buildDiagnosticsShareText(validated.value), view.shareText);

    // Levels: over budget is critical, discarded/errors are warnings.
    const overBudget = validateDiagnosticsBundle({
      ...bundle,
      storage: { ...bundle.storage, budgetBytes: 100, totalBytes: 175 },
    });
    assert.equal(overBudget.ok && buildDiagnosticsView(overBudget.value).level, 'critical');
    const withDiscarded = validateDiagnosticsBundle({
      ...bundle,
      logs: { ...bundle.logs, discarded: 2 },
    });
    assert.equal(withDiscarded.ok && buildDiagnosticsView(withDiscarded.value).level, 'warning');
    const withError = validateDiagnosticsBundle({
      ...bundle,
      logs: { ...bundle.logs, lines: [{ at: 1, level: 'error', tag: 'x', message: 'boom' }] },
    });
    assert.equal(withError.ok && buildDiagnosticsView(withError.value).level, 'warning');

    // Malformed bundles are refused, never rendered.
    const rejects: unknown[] = [
      null,
      { ...bundle, kind: 'other' },
      { ...bundle, version: 2 },
      { ...bundle, generatedAt: -1 },
      { ...bundle, engine: { ...bundle.engine, protocolVersion: -1 } },
      { ...bundle, logs: { ...bundle.logs, lines: [{ at: 1, level: 'loud', tag: 'x', message: 'm' }] } },
      { ...bundle, logs: { ...bundle.logs, lines: Array.from({ length: 201 }, () => bundle.logs.lines[0]) } },
      { ...bundle, audit: { ...bundle.audit, entries: [{ at: 1, actor: 'You', action: 'BAD ACTION', summary: 'x' }] } },
      { ...bundle, sessions: [{ ...bundle.sessions[0], cursor: -1 }] },
      { ...bundle, storage: { ...bundle.storage, areas: [{ area: 'base', bytes: 1 }, { area: 'base', bytes: 2 }] } },
      { ...bundle, storage: { ...bundle.storage, areas: [{ area: 'Base!', bytes: 1 }] } },
      { ...bundle, storage: { ...bundle.storage, totalBytes: -5 } },
    ];
    for (const candidate of rejects) {
      assert.equal(validateDiagnosticsBundle(candidate).ok, false);
    }

    // Loopback round-trip: export → validate → view.
    const engine = new LoopbackEngine();
    const client = new LoopbackTerminalClient(engine);
    const exported = validateDiagnosticsBundle(await client.exportDiagnostics());
    assert.equal(exported.ok, true);
    if (exported.ok) assert.equal(buildDiagnosticsView(exported.value).sections.length, 4);
    assert.equal(engine.calls.includes('diagnostics.export'), true);
    console.log('ENGINE-DIAGNOSTICS-VIEW CHECKS OK');
  }

  // Log tail: level counts, filtering, newest-first rows and empty states.
  {
    const lines = [
      { at: Date.UTC(2026, 0, 2, 3, 4, 5), level: 'info', tag: 'service', message: 'started' },
      { at: Date.UTC(2026, 0, 2, 3, 4, 6), level: 'warn', tag: 'net', message: 'slow link' },
      { at: Date.UTC(2026, 0, 2, 3, 4, 7), level: 'error', tag: 'net', message: 'request failed' },
      { at: Date.UTC(2026, 0, 2, 3, 4, 8), level: 'debug', tag: 'loop', message: 'tick' },
    ] as const;
    const all = filterLogLines([...lines]);
    assert.equal(all.total, 4);
    assert.equal(all.matched, 4);
    assert.equal(all.shown, 4);
    assert.deepEqual(all.counts, { debug: 1, info: 1, warn: 1, error: 1 });
    assert.equal(all.rows[0].message, 'tick'); // newest first
    assert.equal(all.rows[0].time, '03:04:08');
    assert.equal(all.tone, 'error'); // an error is visible
    assert.match(all.summary, /4 of 4 lines/);
    assert.match(all.summary, /1 error/);
    assert.equal(all.empty, undefined);
    assert.equal(all.levels.find((option) => option.level === 'all')?.active, true);
    assert.equal(all.levels.find((option) => option.level === 'error')?.count, 1);

    const errors = filterLogLines([...lines], { level: 'error' });
    assert.equal(errors.shown, 1);
    assert.equal(errors.rows[0].tone, 'error');
    assert.match(errors.summary, /1 of 4 lines · Error/);
    assert.equal(errors.levels.find((option) => option.level === 'error')?.active, true);

    const warned = filterLogLines([...lines], { level: 'warn' });
    assert.equal(warned.tone, 'warning');
    assert.equal(warned.rows.length, 1);

    const byTag = filterLogLines([...lines], { query: 'NET' });
    assert.equal(byTag.matched, 2);
    assert.equal(byTag.rows.every((row) => row.tag === 'net'), true);

    const byMessage = filterLogLines([...lines], { query: 'request' });
    assert.equal(byMessage.rows.length, 1);
    assert.equal(byMessage.rows[0].level, 'error');

    const capped = filterLogLines([...lines], {}, 2);
    assert.equal(capped.matched, 4);
    assert.equal(capped.shown, 2);
    assert.equal(capped.rows[0].message, 'tick'); // keeps the newest

    const none = filterLogLines([...lines], { query: 'nothing' });
    assert.equal(none.rows.length, 0);
    assert.equal(none.empty, 'No lines match this filter.');
    assert.equal(none.tone, 'ok');

    const empty = filterLogLines([]);
    assert.equal(empty.empty, 'No log lines yet.');
    assert.equal(empty.summary, '0 of 0 lines');

    assert.equal(clockTime(0), '--:--:--');
    assert.equal(clockTime(Number.NaN), '--:--:--');
    assert.equal(clockTime(Date.UTC(2026, 0, 2, 3, 4, 5)), '03:04:05');

    // Round-trip: the log tail is built from the exported, validated bundle.
    const engine = new LoopbackEngine();
    const client = new LoopbackTerminalClient(engine);
    engine.seedDiagnostics({
      kind: 'smar-engine-diagnostics',
      version: 1,
      generatedAt: 1,
      engine: { version: 'v', protocolVersion: 1, epoch: 'e' },
      logs: { discarded: 0, lines },
      audit: { discarded: 0, entries: [] },
      sessions: [],
      storage: { areas: [], reservedBytes: 0, budgetBytes: 0, totalBytes: 0 },
    });
    const exported = validateDiagnosticsBundle(await client.exportDiagnostics());
    assert.equal(exported.ok, true);
    if (exported.ok) {
      assert.equal(filterLogLines(exported.value.logs.lines, { level: 'error' }).shown, 1);
      assert.equal(filterLogLines(exported.value.logs.lines).shown, 4);
    }
    console.log('LOG-TAIL-VIEW CHECKS OK');
  }

  // Session wait: the output pump long-polls instead of reading on a timer.
  {
    assert.equal(clampWaitTimeout(undefined), DEFAULT_WAIT_TIMEOUT_MS);
    assert.equal(clampWaitTimeout(Number.NaN), DEFAULT_WAIT_TIMEOUT_MS);
    assert.equal(clampWaitTimeout(-5), 0);
    assert.equal(clampWaitTimeout(1_234.9), 1_234);
    assert.equal(clampWaitTimeout(10 * 60_000), LIMITS.terminalWaitMaxMs);

    for (const status of SESSION_STATES) {
      assert.equal(isTerminalState(status), ['exited', 'killed', 'failed', 'closed'].includes(status));
    }

    const idle = describeWait({ sessionId: 's1', status: 'running', timedOut: true });
    assert.deepEqual(idle, { keepWaiting: true, readNow: false, label: 'Waiting for output…', tone: 'muted' });
    assert.equal(nextWaitDelay(idle), WAIT_RETRY_DELAY_MS);

    const changed = describeWait({ sessionId: 's1', status: 'running', timedOut: false });
    assert.equal(changed.readNow, true);
    assert.equal(changed.keepWaiting, true);
    assert.equal(nextWaitDelay(changed), 0);

    // A recovered session has no process: read its durable log once, then stop.
    assert.deepEqual(describeWait({ sessionId: 's1', status: 'detached', timedOut: false }, { recovered: true }), {
      keepWaiting: false,
      readNow: true,
      label: 'Recovered log',
      tone: 'warning',
    });

    assert.deepEqual(describeWait({ sessionId: 's1', status: 'exited', exitCode: 7, timedOut: false }), {
      keepWaiting: false,
      readNow: true,
      label: 'Exited · exit 7',
      tone: 'ok',
    });
    const killed = describeWait({ sessionId: 's1', status: 'killed', timedOut: false });
    assert.equal(killed.keepWaiting, false);
    assert.equal(killed.tone, 'warning');
    assert.equal(killed.label, 'Session killed');

    // Loopback: wait round-trips through the RPC contract.
    const engine = new LoopbackEngine();
    const client = new LoopbackTerminalClient(engine);
    const started = await client.start({ mode: 'command', command: 'echo hi' });
    const waited = await client.wait({ session_id: started.sessionId, timeout_ms: clampWaitTimeout() });
    assert.equal(waited.sessionId, started.sessionId);
    assert.equal(describeWait(waited).keepWaiting, waited.status !== 'exited');
    assert.equal(engine.calls.includes('session.wait'), true);
    console.log('SESSION-WAIT CHECKS OK');
  }

  // Control handoff round-trips through the RPC contract.
  {
    const engine = new LoopbackEngine();
    const client = new LoopbackTerminalClient(engine);
    const started = await client.start({ mode: 'interactive' });
    const taken = await client.setControl({ session_id: started.sessionId, control: 'user' });
    assert.equal(taken.control, 'user');
    assert.equal((await client.session(started.sessionId))?.control, 'user');
    const handedBack = await client.setControl({ session_id: started.sessionId, control: 'agent' });
    assert.equal(handedBack.control, 'agent');
    await assert.rejects(() => client.setControl({ session_id: 'nope', control: 'user' }), /No session/);
    await assert.rejects(
      () => client.setControl({ session_id: started.sessionId, control: 'nobody' as never }),
      /control/,
    );
    // The loopback has no durable records: a live session cannot be dismissed.
    await assert.rejects(
      () => client.dismissSession({ session_id: started.sessionId }),
      /Close the live session first/,
    );
    await assert.rejects(() => client.dismissSession({ session_id: 'nope' }), /No session/);
    console.log('SESSION-CONTROL CHECKS OK');
  }

  // Scrollback viewer: gap markers are segmented and counted, the status line
  // summarises the cursor, and auto-follow pauses above the bottom.
  {
    const marker = gapMarker(3, 7);
    const text = `before${marker}after`;
    const segments = splitGapMarkers(text);
    assert.deepEqual(segments.map((segment) => segment.kind), ['text', 'gap', 'text']);
    assert.equal(segments.map((segment) => segment.text).join(''), text);
    assert.equal(segments[1].from, 3);
    assert.equal(segments[1].to, 7);

    assert.deepEqual(splitGapMarkers(''), []);
    assert.deepEqual(splitGapMarkers('plain'), [{ kind: 'text', text: 'plain' }]);
    // A malformed marker stays literal text.
    const malformed = '[output missing: seq x-y]';
    assert.deepEqual(splitGapMarkers(malformed), [{ kind: 'text', text: malformed }]);

    assert.deepEqual(gapSummary(text), { gaps: 1, missing: 4 });
    assert.deepEqual(gapSummary(`${marker}${marker}`), { gaps: 2, missing: 8 });
    assert.deepEqual(gapSummary('no gaps'), { gaps: 0, missing: 0 });

    assert.deepEqual(viewerStatus({}), { text: 'Waiting for output', tone: 'ok' });
    assert.deepEqual(viewerStatus({ cursor: 12 }), { text: 'seq 12 · up to date', tone: 'ok' });
    assert.deepEqual(viewerStatus({ cursor: 12, gaps: 1 }), { text: 'seq 12 · 1 gap', tone: 'warning' });
    assert.deepEqual(viewerStatus({ cursor: 12, gaps: 2, droppedChars: 50 }), {
      text: 'seq 12 · 2 gaps · 50 chars dropped',
      tone: 'warning',
    });

    assert.equal(followsAfterScroll(0), true);
    assert.equal(followsAfterScroll(FOLLOW_THRESHOLD_PX), true);
    assert.equal(followsAfterScroll(FOLLOW_THRESHOLD_PX + 1), false);
    assert.equal(followsAfterScroll(-10), true);
    assert.equal(followsAfterScroll(Number.NaN), true);
    console.log('SCROLLBACK-VIEW CHECKS OK');
  }

  // Terminal surface host: the xterm surface is optional; text is the fallback.
  {
    const noSession = describeTerminalSurfaceHost({ connected: true, hasSurface: true });
    assert.equal(noSession.kind, 'no-session');
    assert.equal(noSession.showSurface, false);

    const surface = describeTerminalSurfaceHost({ connected: true, hasSurface: true, sessionId: 's1' });
    assert.equal(surface.kind, 'surface');
    assert.equal(surface.showSurface, true);

    const text = describeTerminalSurfaceHost({ connected: true, hasSurface: false, sessionId: 's1' });
    assert.equal(text.kind, 'text');
    assert.equal(text.showSurface, false);
    assert.equal(text.title, 'Text view');
    // A surface without a connected client is not mounted.
    assert.equal(describeTerminalSurfaceHost({ connected: false, hasSurface: true, sessionId: 's1' }).kind, 'text');
    console.log('TERMINAL-SURFACE CHECKS OK');
  }

  // Reattach UX: detached sessions offer a fresh read; gaps are announced.
  {
    const base = {
      sessionId: 's1',
      owner: { kind: 'agent', agentId: 'senku' },
      mode: 'interactive',
      status: 'running',
      control: 'agent',
      cwd: '/home/smar',
    };
    assert.equal(reattachFor(undefined).offered, false);
    assert.equal(reattachFor({ ...base, status: 'running' }).offered, false);
    assert.equal(reattachFor({ ...base, status: 'exited', exitCode: 0 }).offered, false);
    const detached = reattachFor({ ...base, status: 'detached', label: 'build' });
    assert.equal(detached.offered, true);
    assert.match(detached.hint, /build kept running/);

    // Dismiss is only for reviewed recovered sessions.
    assert.equal(canDismissRecovered(undefined), false);
    assert.equal(canDismissRecovered({ ...base, status: 'detached' }), false);
    assert.equal(canDismissRecovered({ ...base, status: 'detached', recovered: true }), true);
    assert.equal(canDismissRecovered({ ...base, status: 'exited', recovered: true }), true);
    assert.equal(canDismissRecovered({ ...base, status: 'running', recovered: true }), false);

    // A trimmed log produces the renderer gap command and the notice text.
    const renderer = new TerminalRendererModel();
    renderer.apply({ type: 'init', sessionId: 's1' });
    const commands = renderer.apply({
      type: 'output',
      sessionId: 's1',
      fromSeq: 5,
      nextSeq: 6,
      data: 'hello',
      truncatedBefore: 5,
    });
    const gap = gapFromCommands(commands);
    assert.deepEqual(gap, { missedFrom: 0, missedTo: 5 });
    if (gap) assert.match(describeGap(gap), /before seq 5/);
    assert.equal(renderer.text('s1').includes('[output missing: seq 0-5]'), true);
    assert.equal(
      gapFromCommands(renderer.apply({ type: 'output', sessionId: 's1', fromSeq: 6, nextSeq: 7, data: '!' })),
      undefined,
    );
    console.log('REATTACH CHECKS OK');
  }

  // Session log export keeps gap markers and the newest scrollback.
  {
    const marker = gapMarker(3, 7);
    const log = buildSessionExport({
      sessionId: 's1',
      label: 'build',
      text: `alpha${marker}omega`,
      status: 'running',
      cursor: 9,
      exportedAt: Date.UTC(2026, 0, 2, 3, 4, 5),
    });
    assert.match(log.text, /^SMAR terminal log\n/);
    assert.match(log.text, /session: s1 \(build\)/);
    assert.match(log.text, /status: running/);
    assert.match(log.text, /cursor: 9/);
    assert.match(log.text, /2026-01-02T03:04:05/);
    assert.equal(log.text.includes(marker), true);
    assert.equal(log.gaps, 1);
    assert.equal(log.truncated, false);
    assert.equal(log.empty, false);
    assert.equal(log.bytes, utf8Encode(log.text).length);

    // Exit codes ride along; control characters are stripped but layout stays.
    const dirty = buildSessionExport({ text: 'a\u0001b\nc\td', status: 'exited', exitCode: 2 });
    assert.match(dirty.text, /status: exited · exit 2/);
    assert.match(dirty.text, /ab\nc\td/);

    // The newest text wins when capped, and the cut is announced.
    const long = buildSessionExport({ text: `${'x'.repeat(100)}TAIL`, maxChars: 50 });
    assert.equal(long.truncated, true);
    assert.match(long.text, /export truncated: 54 chars omitted/);
    assert.equal(long.text.endsWith('TAIL\n'), true);
    assert.equal(long.text.includes('x'.repeat(51)), false);

    // An empty log still gives a usable header.
    const empty = buildSessionExport({ text: '' });
    assert.equal(empty.empty, true);
    assert.match(empty.text, /No output yet\./);
    assert.equal(empty.gaps, 0);
    console.log('SESSION-EXPORT CHECKS OK');
  }

  // Guest-init frames round-trip, fragment, and reject bad input.
  {
    // Every frame type encodes and decodes unchanged.
    for (const type of GUEST_FRAME_TYPES) {
      assert.equal(frameTypeFromCode(frameTypeCode(type)), type);
      const payload = new TextEncoder().encode(`payload-${type}`);
      const encoded = encodeFrame({ type, sessionId: 'sess-1', payload });
      const decoded = decodeFrame(encoded);
      assert.equal(decoded.ok, true);
      if (!decoded.ok) continue;
      assert.equal(decoded.frame.type, type);
      assert.equal(decoded.frame.sessionId, 'sess-1');
      assert.deepEqual(decoded.frame.payload, payload);
      assert.equal(decoded.consumed, encoded.length);
    }

    // Fragmentation: one byte at a time decodes only when complete.
    const encoded = encodeFrame({ type: 'output', sessionId: 's1', payload: new TextEncoder().encode('hello') });
    let buffered = new Uint8Array();
    let lastSession = '';
    for (let index = 0; index < encoded.length; index += 1) {
      const next = new Uint8Array(buffered.length + 1);
      next.set(buffered);
      next[buffered.length] = encoded[index];
      buffered = next;
      const result = decodeFrame(buffered);
      if (index < encoded.length - 1) assert.equal(result.ok ? 'early' : result.reason, 'incomplete');
      else assert.equal(result.ok, true);
      if (result.ok) lastSession = result.frame.sessionId;
    }
    assert.equal(lastSession, 's1');

    // Pipelined frames: `consumed` splits them.
    const first = encodeFrame({ type: 'input', sessionId: 'a', payload: new Uint8Array([1]) });
    const second = encodeFrame({ type: 'exit', sessionId: '', payload: new Uint8Array() });
    const joined = new Uint8Array(first.length + second.length);
    joined.set(first);
    joined.set(second, first.length);
    const one = decodeFrame(joined);
    assert.equal(one.ok, true);
    if (one.ok) {
      const two = decodeFrame(joined.subarray(one.consumed));
      assert.equal(two.ok, true);
      assert.equal(two.ok && two.frame.type, 'exit');
      assert.equal(two.ok && two.frame.sessionId, '', 'session-less frames are allowed');
    }

    // Oversized payloads are refused on encode and on decode (declared size).
    assert.throws(
      () => encodeFrame({ type: 'output', sessionId: 's1', payload: new Uint8Array(MAX_FRAME_PAYLOAD_BYTES + 1) }),
      /cap/,
    );
    const header = encodeFrame({ type: 'output', sessionId: 's1', payload: new Uint8Array() });
    const oversized = new Uint8Array(header.length);
    oversized.set(header);
    new DataView(oversized.buffer).setUint32(9 + 2, MAX_FRAME_PAYLOAD_BYTES + 1);
    const tooBig = decodeFrame(oversized);
    assert.equal(!tooBig.ok && tooBig.reason, 'oversized');

    // Malformed headers are rejected, not guessed.
    const corrupt = (mutate: (bytes: Uint8Array) => void) => {
      const copy = encodeFrame({ type: 'output', sessionId: 's1', payload: new Uint8Array([1]) });
      mutate(copy);
      const result = decodeFrame(copy);
      return result.ok ? 'ok' : result.reason;
    };
    assert.equal(corrupt((bytes) => { bytes[0] = 0; }), 'bad-magic');
    assert.equal(corrupt((bytes) => { bytes[4] = 9; }), 'bad-version');
    assert.equal(corrupt((bytes) => { bytes[5] = 200; }), 'unknown-type');
    assert.equal(corrupt((bytes) => { bytes[8] = 65; }), 'bad-session-id');
    assert.equal(corrupt((bytes) => { bytes[9] = 0x2f; }), 'bad-session-id');
    assert.equal(decodeFrame(new Uint8Array([0x53])).ok, false, 'short header needs more bytes');
    console.log('FRAMES CHECKS OK');
  }

  // The provisioning journal is atomic, guarded, and recoverable.
  {
    class MemoryStore {
      text: string | null = null;
      failNext = false;
      async read(): Promise<string | null> {
        return this.text;
      }
      async write(next: string): Promise<void> {
        if (this.failNext) {
          this.failNext = false;
          throw new Error('disk full');
        }
        this.text = next;
      }
    }
    const store = new MemoryStore();
    let clock = 1_700_000_000_000;
    const now = () => clock;
    const journal = await ProvisioningJournal.load(store, { epoch: 'e1', now });
    assert.equal(journal.stateName(), 'idle');

    const rootfs = (version: string) => ({ version, schema: 1, path: `/data/rootfs/${version}` });
    assert.equal(
      (await journal.start({ id: 'job-1', target: rootfs('1.0'), downloadPath: '/data/dl/1.0.tar.zst' })).ok,
      true,
    );
    assert.equal(journal.stateName(), 'downloading');
    assert.equal((await journal.finalize()).ok, false, 'cannot activate before extracting');
    assert.equal((await journal.markVerifying()).ok, true);
    assert.equal((await journal.markExtracting('/data/tmp/extract')).ok, true);

    // Activation is refused while sessions run, and nothing changes.
    const blocked = await journal.markActivating(2);
    assert.equal(!blocked.ok && blocked.code, 'SESSIONS_RUNNING');
    assert.equal(journal.stateName(), 'extracting');
    assert.equal((await journal.markActivating(0)).ok, true);

    // The swap is one step: active set, previous remembered, job cleared.
    assert.equal((await journal.finalize()).ok, true);
    assert.equal(journal.stateName(), 'ready');
    assert.equal(journal.activeRootfs()?.version, '1.0');
    assert.equal(journal.previousRootfs(), null);

    // A second update remembers the previous rootfs for rollback.
    await journal.start({ id: 'job-2', target: rootfs('1.1') });
    await journal.markVerifying();
    await journal.markExtracting('/data/tmp/extract-2');
    await journal.markActivating(0);
    await journal.finalize();
    assert.equal(journal.activeRootfs()?.version, '1.1');
    assert.equal(journal.previousRootfs()?.version, '1.0');

    // Failed writes publish nothing.
    store.failNext = true;
    await assert.rejects(() => journal.start({ id: 'job-3', target: rootfs('1.2') }), /disk full/);
    assert.equal(journal.activeRootfs()?.version, '1.1');

    // Persistence keeps committed rootfs across reloads and engine restarts.
    const reloaded = await ProvisioningJournal.load(store, { epoch: 'e1', now });
    assert.equal(reloaded.activeRootfs()?.version, '1.1');
    assert.equal(reloaded.previousRootfs()?.version, '1.0');
    const newEpoch = await ProvisioningJournal.load(store, { epoch: 'e2', now });
    assert.equal(newEpoch.activeRootfs()?.version, '1.1', 'committed rootfs survives an engine restart');

    // Recovery decides each interrupted state.
    const recoverStore = (state: string) => {
      const seeded = new MemoryStore();
      seeded.text = state;
      return seeded;
    };
    const active = rootfs('2.0');
    const target = rootfs('2.1');
    const base = { version: JOURNAL_VERSION, epoch: 'e1' };

    const extracting = await ProvisioningJournal.load(
      recoverStore(
        JSON.stringify({
          ...base,
          state: 'extracting',
          active,
          previous: null,
          job: { id: 'j', target, extractPath: '/data/tmp/x', updatedAt: 1 },
        }),
      ),
      { epoch: 'e1', now },
    );
    const extractingPlan = await extracting.recover();
    assert.equal(extractingPlan.action, 'discard-extract');
    assert.deepEqual(extractingPlan.gcPaths, ['/data/tmp/x']);
    assert.equal(extracting.stateName(), 'failed');

    const activating = await ProvisioningJournal.load(
      recoverStore(
        JSON.stringify({ ...base, state: 'activating', active, previous: null, job: { id: 'j', target, updatedAt: 1 } }),
      ),
      { epoch: 'e1', now },
    );
    assert.equal((await activating.recover({ runningSessions: 1 })).action, 'blocked-activation');
    assert.equal(activating.activeRootfs()?.version, '2.0');
    assert.equal((await activating.recover({ runningSessions: 0 })).action, 'finalize-activation');
    assert.equal(activating.activeRootfs()?.version, '2.1');
    assert.equal(activating.previousRootfs()?.version, '2.0');

    // A crash after the swap write but before the job clear is finalized, not redone.
    const halfDone = await ProvisioningJournal.load(
      recoverStore(
        JSON.stringify({ ...base, state: 'activating', active: target, previous: active, job: { id: 'j', target, updatedAt: 1 } }),
      ),
      { epoch: 'e1', now },
    );
    assert.equal((await halfDone.recover()).action, 'finalize-activation');
    assert.equal(halfDone.stateName(), 'ready');

    // A crash during reset completes it and reports every path to delete.
    const resetting = await ProvisioningJournal.load(
      recoverStore(
        JSON.stringify({
          ...base,
          state: 'resetting',
          active,
          previous: target,
          job: { id: 'j', target, downloadPath: '/data/dl/a', extractPath: '/data/tmp/b', updatedAt: 1 },
        }),
      ),
      { epoch: 'e1', now },
    );
    const resetPlan = await resetting.recover();
    assert.equal(resetPlan.action, 'finalize-reset');
    assert.equal(resetPlan.gcPaths.length, 4);
    assert.equal(resetting.stateName(), 'idle');
    assert.equal(resetting.activeRootfs(), undefined);

    // A resumable download keeps its archive.
    const downloading = await ProvisioningJournal.load(
      recoverStore(
        JSON.stringify({ ...base, state: 'downloading', job: { id: 'j', target, downloadPath: '/data/dl/x', updatedAt: 1 } }),
      ),
      { epoch: 'e1', now },
    );
    const downloadPlan = await downloading.recover();
    assert.equal(downloadPlan.action, 'resume-download');
    assert.equal(downloadPlan.keepPath, '/data/dl/x');

    // A corrupt journal is surfaced, never silently reset.
    assert.throws(() => parseJournal('{oops'), ProvisioningJournalCorruptError);
    assert.throws(
      () => parseJournal(JSON.stringify({ version: 99, epoch: 'e1', state: 'idle' })),
      ProvisioningJournalCorruptError,
    );
    assert.throws(() => parseJournal(JSON.stringify({ ...base, state: 'extracting' })), ProvisioningJournalCorruptError);
    console.log('PROVISIONING-JOURNAL CHECKS OK');
  }

  // Guest-init messages round-trip and validate their payloads.
  {
    const messages: GuestMessage[] = [
      {
        type: 'spawn',
        sessionId: 's1',
        command: ['bash', '-l'],
        cwd: '/home/smar',
        env: { TERM: 'xterm-256color' },
        cols: 80,
        rows: 24,
        label: 'shell',
      },
      { type: 'input', sessionId: 's1', data: new TextEncoder().encode('ls\n') },
      { type: 'resize', sessionId: 's1', cols: 120, rows: 40 },
      { type: 'signal', sessionId: 's1', signal: 'INT' },
      { type: 'close', sessionId: 's1', exitCode: 0 },
      { type: 'output', sessionId: 's1', data: new TextEncoder().encode('file.txt\n') },
      { type: 'exit', sessionId: 's1', code: 1, signal: 'TERM' },
      { type: 'state', sessionId: 's1', status: 'running', foreground: 'bash', pgid: 42 },
      { type: 'heartbeat', sessionId: 's1', at: 123 },
      { type: 'ack', sessionId: 's1', seq: 7 },
    ];
    for (const message of messages) {
      const decoded = decodeGuestMessage(encodeGuestMessage(message));
      assert.equal(decoded.ok, true, message.type);
      if (!decoded.ok) continue;
      assert.deepEqual(decoded.message, message);
      assert.equal(decoded.consumed, encodeGuestMessage(message).length);
    }
    assert.equal(new Set(messages.map((message) => message.type)).size, messages.length, 'one round-trip per frame type');

    // A frame for another session is refused by the expected-id check.
    const encoded = encodeGuestMessage(messages[1]);
    const wrong = decodeGuestMessage(encoded, 'other');
    assert.equal(!wrong.ok && wrong.reason, 'wrong-session');

    // Malformed payloads and empty session ids never reach the supervisor.
    const malformed = (type: 'resize' | 'ack', payload: string) =>
      decodeGuestMessage(encodeFrame({ type, sessionId: 's1', payload: utf8Encode(payload) }));
    assert.equal(malformed('resize', '{"cols":0,"rows":10}').ok, false);
    assert.equal(malformed('resize', 'not json').ok, false);
    assert.equal(malformed('ack', '{"seq":-1}').ok, false);
    const noSession = decodeGuestMessage(encodeFrame({ type: 'heartbeat', sessionId: '', payload: utf8Encode('{"at":1}') }));
    assert.equal(!noSession.ok && noSession.reason, 'malformed-payload');

    // Encoding refuses what decoding would reject.
    assert.throws(
      () => encodeGuestMessage({ type: 'spawn', sessionId: 's1', command: [], cols: 80, rows: 24 }),
      /Invalid spawn/,
    );
    assert.throws(
      () => encodeGuestMessage({ type: 'spawn', sessionId: 's1', command: ['bash'], cwd: 'relative', cols: 80, rows: 24 }),
      /Invalid spawn/,
    );

    // Truncated frames ask for more bytes.
    const partial = decodeGuestMessage(encoded.slice(0, 6));
    assert.equal(!partial.ok && partial.reason, 'incomplete');
    console.log('GUEST-MESSAGES CHECKS OK');
  }

  // Pack manifests validate, resolve dependencies, and plan safe removals.
  {
    const sha = (n: number) => n.toString(16).padStart(64, '0');
    const manifest = (
      id: string,
      version: string,
      dependencies: string[] = [],
      files = [`opt/smar/${id}/bin/${id}`],
    ): PackManifest => ({
      id,
      version,
      title: id,
      dependencies,
      installedBytes: 100,
      aptPackages: [`${id}-pkg`],
      files: files.map((path, index) => ({ path, size: 10 + index, sha256: sha(index + 1) })),
    });

    assert.equal(validatePackManifest(manifest('node', '22.11.0')).ok, true);
    const invalid = (patch: Record<string, unknown>) =>
      validatePackManifest({ ...manifest('node', '22.11.0'), ...patch }).ok;
    assert.equal(invalid({ id: 'Node' }), false);
    assert.equal(invalid({ id: 'node', dependencies: ['node'] }), false);
    assert.equal(invalid({ id: 'node', files: [{ path: '/etc/passwd', size: 1, sha256: sha(1) }] }), false);
    assert.equal(invalid({ id: 'node', files: [{ path: 'opt/../etc', size: 1, sha256: sha(1) }] }), false);
    assert.equal(invalid({ id: 'node', files: [{ path: 'a/b', size: 1, sha256: 'nope' }] }), false);
    assert.equal(
      invalid({
        id: 'node',
        files: [
          { path: 'a/b', size: 1, sha256: sha(1) },
          { path: 'a/b', size: 2, sha256: sha(2) },
        ],
      }),
      false,
    );
    assert.equal(invalid({ aptPackages: ['Bad Name'] }), false);

    const registry = (packs: PackManifest[]): PackRegistry =>
      Object.fromEntries(packs.map((pack) => [pack.id, { manifest: pack, installedAt: 1 }]));

    // Transitive dependencies must be present.
    const a = manifest('a', '1', ['b']);
    const b = manifest('b', '1', ['c']);
    const c = manifest('c', '1');
    assert.deepEqual(missingDependencies(a, registry([b])), ['c']);
    assert.deepEqual(missingDependencies(a, registry([b, c])), []);
    assert.equal(planInstall(a, registry([b])).ok, false);

    // A path owned by another pack is a conflict; replacing itself is not.
    const clash = manifest('d', '1', [], ['opt/smar/b/bin/b']);
    const clashPlan = planInstall(clash, registry([b, c]));
    assert.equal(clashPlan.ok, false);
    assert.deepEqual(clashPlan.conflicts, [{ path: 'opt/smar/b/bin/b', owner: 'b' }]);
    assert.equal(planInstall(b, registry([b, c])).action, 'already-installed');
    assert.equal(planInstall(manifest('b', '2', ['c']), registry([b, c])).action, 'replace');

    // Removal is refused while any pack depends on it, directly or transitively.
    const removeC = planRemoval('c', registry([a, b, c]));
    assert.equal(removeC.ok, false);
    assert.equal(removeC.code, 'DEPENDENTS');
    assert.deepEqual(removeC.dependents, ['a', 'b']);
    const removeA = planRemoval('a', registry([a, b, c]));
    assert.equal(removeA.ok, true);
    assert.deepEqual(removeA.files.map((file) => file.path), ['opt/smar/a/bin/a']);
    assert.deepEqual(removeA.aptPackages, ['a-pkg']);
    assert.equal(removeA.freedBytes, 100);
    assert.equal(planRemoval('zzz', registry([])).code, 'NOT_FOUND');

    // A shared APT package is kept for the pack that still needs it.
    const sharedB = { ...b, aptPackages: ['a-pkg'] };
    const sharedRemove = planRemoval('a', registry([a, sharedB]));
    assert.deepEqual(sharedRemove.aptPackages, []);
    assert.deepEqual(sharedRemove.sharedAptPackages, ['a-pkg']);

    // Only unchanged, manifest-recorded bytes may be deleted.
    assert.equal(verifyOwnedFile({ path: 'x', size: 1, sha256: sha(1) }, sha(1)), true);
    assert.equal(verifyOwnedFile({ path: 'x', size: 1, sha256: sha(1) }, sha(2)), false);

    // Repair restores managed packs and says exactly what is lost.
    const repair = baseRepairPlan(registry([a, b, c]));
    assert.deepEqual(repair.restore.map((item) => item.id), ['a', 'b', 'c']);
    assert.deepEqual(repair.managedAptPackages, ['a-pkg', 'b-pkg', 'c-pkg']);
    assert.match(repair.warn, /installed yourself are lost/);
    console.log('PACKS CHECKS OK');
  }

  // ANSI preparation keeps text, styles, and line edits bounded.
  {
    const plain = prepareAnsi('hello');
    assert.equal(plain.text, 'hello');
    assert.deepEqual(plain.segments[0].style, DEFAULT_ANSI_STYLE);

    const colored = prepareAnsi('\u001b[31mred\u001b[0m plain');
    assert.equal(colored.text, 'red plain');
    assert.equal(colored.segments[0].text, 'red');
    assert.equal(colored.segments[0].style.fg, 'ansi-1');
    assert.equal(colored.segments[1].style.fg, undefined);
    assert.equal(colored.style.fg, undefined, 'reset clears the carried style');

    const bold = prepareAnsi('\u001b[1;4mbold\u001b[22mund\u001b[24m');
    assert.equal(bold.text, 'boldund');
    assert.equal(bold.segments[0].style.bold, true);
    assert.equal(bold.segments[0].style.underline, true);
    assert.equal(bold.segments[1].style.bold, false);

    // 256-colour and true-colour.
    assert.equal(prepareAnsi('\u001b[38;5;196mx').segments[0].style.fg, 'ansi-196');
    assert.equal(prepareAnsi('\u001b[38;2;255;128;0mx').segments[0].style.fg, '#ff8000');

    // Cursor/erase codes are consumed, not printed.
    assert.equal(prepareAnsi('\u001b[2J\u001b[Hhome').text, 'home');
    // OSC titles are skipped with either terminator.
    assert.equal(prepareAnsi('\u001b]0;title\u0007text').text, 'text');
    assert.equal(prepareAnsi('\u001b]0;title\u001b\\text').text, 'text');

    // Line editing: carriage return overwrites, backspace steps back, tab aligns.
    assert.equal(prepareAnsi('abcdef\rxy').text, 'xycdef');
    assert.equal(prepareAnsi('abc\bX').text, 'abX');
    assert.equal(prepareAnsi('a\tb').text, `a${' '.repeat(7)}b`);
    assert.equal(prepareAnsi('a\u0007b').text, 'ab', 'BEL is dropped');

    // An escape split across calls is carried, and the style threads through.
    const split = prepareAnsi('x\u001b[3');
    assert.equal(split.text, 'x');
    assert.equal(split.pending, '\u001b[3');
    const continued = prepareAnsi(`${split.pending}1mred`, { style: split.style });
    assert.equal(continued.text, 'red');
    assert.equal(continued.segments[0].style.fg, 'ansi-1');

    // The work cap returns the rest instead of dropping it.
    const long = 'a'.repeat(100);
    let remaining = long;
    let output = '';
    let guard = 0;
    while (remaining && guard < 200) {
      const page = prepareAnsi(remaining, { maxChars: 7 });
      output += page.text;
      remaining = page.rest;
      guard += 1;
    }
    assert.equal(output, long);
    assert.equal(remaining, '');
    console.log('ANSI CHECKS OK');
  }

  // Release payloads are checked for replay, protocol, ABI and tampered assets.
  {
    const sha = (n: number) => n.toString(16).padStart(64, '0');
    const asset = (name: string, kind: string, extra: Record<string, unknown> = {}) => ({
      name,
      kind,
      url: `https://github.com/smar/releases/download/v1/${name}`,
      sha256: sha(1),
      size: 100,
      ...extra,
    });
    const manifest = {
      manifestVersion: 5,
      releasedAt: 1_700_000_000_000,
      protocolMin: 1,
      protocolMax: 2,
      abi: 'arm64-v8a',
      rootfsSchema: 1,
      assets: [
        asset('smar-power.apk', 'power-apk'),
        asset('smar-engine.apk', 'engine-apk'),
        asset('rootfs.tar.zst', 'rootfs'),
        asset('node.tar.zst', 'pack'),
      ],
      packs: [{ id: 'node', version: '22.11.0', asset: 'node.tar.zst' }],
    };
    const context: VerifyContext = {
      installedManifestVersion: 4,
      protocolVersion: 1,
      abi: 'arm64-v8a',
      trustedKeyIds: ['key-1'],
    };

    const valid = verifyReleaseManifest(manifest, context);
    assert.equal(valid.ok, true, valid.ok ? '' : valid.errors.join(' '));

    const replay = verifyReleaseManifest(manifest, { ...context, installedManifestVersion: 5 });
    assert.equal(replay.ok, false);
    assert.match(replay.ok ? '' : replay.errors.join(' '), /replay/);

    assert.equal(verifyReleaseManifest(manifest, { ...context, protocolVersion: 3 }).ok, false, 'future protocol');
    assert.equal(verifyReleaseManifest(manifest, { ...context, abi: 'x86_64' }).ok, false, 'wrong device ABI');

    const tampered = (patch: Record<string, unknown>) => verifyReleaseManifest({ ...manifest, ...patch }, context).ok;
    assert.equal(tampered({ assets: [{ ...manifest.assets[0], sha256: 'nope' }, ...manifest.assets.slice(1)] }), false);
    assert.equal(tampered({ assets: [{ ...manifest.assets[0], url: 'http://example.com/apk' }, ...manifest.assets.slice(1)] }), false);
    assert.equal(
      tampered({ assets: [{ ...manifest.assets[0], url: 'https://user:pass@example.com/apk' }, ...manifest.assets.slice(1)] }),
      false,
    );
    assert.equal(tampered({ assets: manifest.assets.filter((item) => item.kind !== 'rootfs') }), false, 'rootfs is required');
    assert.equal(
      tampered({ assets: [manifest.assets[0], manifest.assets[0], ...manifest.assets.slice(1)] }),
      false,
      'asset names are unique',
    );
    assert.equal(tampered({ packs: [{ id: 'node', version: '1', asset: 'missing.tar.zst' }] }), false);
    assert.equal(
      tampered({
        packs: [
          { id: 'node', version: '1', asset: 'node.tar.zst' },
          { id: 'node', version: '2', asset: 'node.tar.zst' },
        ],
      }),
      false,
    );
    assert.equal(
      tampered({ keyRotation: { fromKeyId: 'untrusted', toKeyId: 'key-2', toPublicKey: 'A'.repeat(64) } }),
      false,
      'rotation must start from a trusted key',
    );
    const rotation = verifyReleaseManifest(
      { ...manifest, keyRotation: { fromKeyId: 'key-1', toKeyId: 'key-2', toPublicKey: 'A'.repeat(64) } },
      context,
    );
    assert.equal(rotation.ok, true, rotation.ok ? '' : rotation.errors.join(' '));

    // Install flow: the signature and the APK bytes are checked before the
    // installer is asked to do anything.
    const bytes = new Uint8Array(100);
    const source = (overrides: Record<string, unknown> = {}) => ({
      fetchManifest: async () => ({ raw: manifest, signatureValid: true }),
      fetchAsset: async () => bytes,
      ...overrides,
    });
    const prepare = (overrides: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
      prepareEngineInstall({
        source: source(overrides),
        context,
        engineInstalled: false,
        sha256: () => sha(1),
        ...extra,
      });

    const prepared = await prepare();
    assert.equal(prepared.ok, true, prepared.ok ? '' : prepared.error);
    const plan = prepared.ok ? prepared.value : undefined;
    if (!plan) throw new Error('install plan missing');
    assert.equal(plan.asset.name, 'smar-engine.apk');
    assert.equal(plan.asset.kind, 'engine-apk');
    assert.equal(plan.manifestVersion, 5);
    assert.equal(plan.update, false);
    assert.equal(plan.sha256, sha(1));

    const update = await prepare({}, { engineInstalled: true });
    assert.equal(update.ok && update.value.update, true);

    const unsigned = await prepare({ fetchManifest: async () => ({ raw: manifest, signatureValid: false }) });
    assert.equal(unsigned.ok, false);
    assert.match(unsigned.ok ? '' : unsigned.error, /signature/);

    const replayed = await prepare({}, { context: { ...context, installedManifestVersion: 5 } });
    assert.equal(replayed.ok, false);
    assert.match(replayed.ok ? '' : replayed.error, /replay/);

    const short = await prepare({ fetchAsset: async () => new Uint8Array(99) });
    assert.equal(short.ok, false);
    assert.match(short.ok ? '' : short.error, /expected 100/);

    const badHash = await prepare({}, { sha256: () => sha(2) });
    assert.equal(badHash.ok, false);
    assert.match(badHash.ok ? '' : badHash.error, /signed manifest/);

    const opened: string[] = [];
    const handed = await handOffEngineInstall(plan, {
      install: async (apk) => {
        opened.push(apk.name);
        return { started: true };
      },
    });
    assert.equal(handed.ok, true);
    assert.deepEqual(opened, ['smar-engine.apk']);
    const refused = await handOffEngineInstall(plan, { install: async () => ({ started: false }) });
    assert.equal(refused.ok, false);

    // Two-step install: the manifest is verified and described first; no APK
    // bytes are fetched until the user confirms.
    let assetFetches = 0;
    const twoStepSource = {
      fetchManifest: async () => ({ raw: manifest, signatureValid: true }),
      fetchAsset: async () => {
        assetFetches += 1;
        return bytes;
      },
    };
    const resolved = await resolveEngineRelease({ source: twoStepSource, context, engineInstalled: true });
    assert.equal(resolved.ok, true, resolved.ok ? '' : resolved.error);
    assert.equal(assetFetches, 0, 'nothing is downloaded before confirmation');
    if (resolved.ok) {
      assert.equal(resolved.value.manifestVersion, 5);
      assert.equal(resolved.value.asset.name, 'smar-engine.apk');
      assert.equal(resolved.value.update, true);
      assert.equal(describeResolvedRelease(resolved.value), 'Release 5 · smar-engine.apk · 100 B');
      const downloaded = await fetchEngineApk({ source: twoStepSource, resolved: resolved.value, sha256: () => sha(1) });
      assert.equal(downloaded.ok, true, downloaded.ok ? '' : downloaded.error);
      assert.equal(assetFetches, 1);
      if (downloaded.ok) assert.equal(downloaded.value.bytes.length, 100);
      const tampered = await fetchEngineApk({ source: twoStepSource, resolved: resolved.value, sha256: () => sha(2) });
      assert.equal(tampered.ok, false);
    }
    assert.equal(formatReleaseSize(0), '0 B');
    assert.equal(formatReleaseSize(1023), '1023 B');
    assert.equal(formatReleaseSize(1024), '1.0 KB');
    assert.equal(formatReleaseSize(1536), '1.5 KB');
    assert.equal(formatReleaseSize(10 * 1024 * 1024), '10 MB');
    assert.equal(formatReleaseSize(2 * 1024 * 1024 * 1024), '2.0 GB');

    // Release feed configuration is validated once, then assembled.
    const feed = {
      manifestUrl: 'https://github.com/smar/releases/latest/download/release.json',
      trustedKeyIds: ['key-1'],
      installedManifestVersion: 4,
      abi: 'arm64-v8a',
    };
    const feedValid = validateReleaseFeedConfig(feed);
    assert.equal(feedValid.ok, true, feedValid.ok ? '' : feedValid.error);
    if (feedValid.ok) {
      let verified = 0;
      const env = {
        fetchJson: async () => ({ payload: manifest, signature: 'sig' }),
        fetchBytes: async () => bytes,
        verifyManifest: async () => {
          verified += 1;
          return true;
        },
        install: async () => ({ started: true }),
      };
      const release = createReleaseRuntime(feedValid.value, env);
      assert.equal(release.manifestUrl, feedValid.value.manifestUrl);
      assert.deepEqual(release.trustedKeyIds, ['key-1']);
      assert.equal(release.abi, 'arm64-v8a');
      const fetched = await release.source.fetchManifest();
      assert.equal(fetched.signatureValid, true);
      assert.deepEqual(fetched.raw, manifest);
      assert.equal(verified, 1);
      assert.deepEqual(await release.source.fetchAsset(manifest.assets[1]), bytes);
      assert.deepEqual(await release.installer.install({ name: 'x.apk', bytes, sha256: sha(1) }), { started: true });

      // The assembled runtime drives the whole install flow.
      const assembled = await prepareEngineInstall({
        source: release.source,
        context,
        engineInstalled: false,
        sha256: () => sha(1),
      });
      assert.equal(assembled.ok, true, assembled.ok ? '' : assembled.error);

      // A failed signature check fails closed.
      const badSig = createReleaseRuntime(feedValid.value, { ...env, verifyManifest: async () => false });
      assert.equal((await badSig.source.fetchManifest()).signatureValid, false);

      // A malformed document never reaches the verifier.
      let calls = 0;
      const malformed = createReleaseRuntime(feedValid.value, {
        ...env,
        fetchJson: async () => ({ payload: manifest }),
        verifyManifest: async () => {
          calls += 1;
          return true;
        },
      });
      assert.equal((await malformed.source.fetchManifest()).signatureValid, false);
      assert.equal(calls, 0);

      // Boot configuration installs the runtime and the platform can add the
      // release feed later without losing the client.
      resetTerminalRuntime();
      assert.equal(getTerminalRuntime().engine, 'missing');
      const bootClient = new LoopbackTerminalClient(new LoopbackEngine());
      const booted = configureTerminalRuntime({ engine: 'ready', client: bootClient });
      assert.equal(booted.ok, true);
      assert.equal(getTerminalRuntime().engine, 'ready');
      assert.equal(getTerminalRuntime().client, bootClient);
      assert.equal(getTerminalRuntime().release, undefined);

      const added = configureTerminalRelease({ config: feed, environment: env });
      assert.equal(added.ok, true, added.ok ? '' : added.error);
      assert.equal(getTerminalRuntime().client, bootClient);
      assert.deepEqual(getTerminalRuntime().release?.trustedKeyIds, ['key-1']);
      assert.equal(getTerminalRuntime().release?.abi, 'arm64-v8a');
      assert.equal(getTerminalRuntime().release?.installedManifestVersion, 4);

      const rejectedRelease = configureTerminalRelease({ config: { ...feed, trustedKeyIds: [] }, environment: env });
      assert.equal(rejectedRelease.ok, false);
      assert.equal(getTerminalRuntime().release?.trustedKeyIds.length, 1);

      // Booting with a release config (and no client) assembles it too.
      const bootWithRelease = configureTerminalRuntime({
        engine: 'provisioning',
        release: { config: feed, environment: env },
      });
      assert.equal(bootWithRelease.ok, true, bootWithRelease.ok ? '' : bootWithRelease.error);
      assert.equal(getTerminalRuntime().engine, 'provisioning');
      assert.equal(getTerminalRuntime().release?.trustedKeyIds.length, 1);

      // A bad release config fails closed: the installed runtime is untouched.
      const beforeBoot = getTerminalRuntime();
      const badBoot = configureTerminalRuntime({
        engine: 'failed',
        release: { config: { ...feed, manifestUrl: 'http://example.com/r.json' }, environment: env },
      });
      assert.equal(badBoot.ok, false);
      assert.equal(getTerminalRuntime(), beforeBoot);
      resetTerminalRuntime();
    }
    assert.equal(validateReleaseFeedConfig({ ...feed, manifestUrl: 'http://example.com/r.json' }).ok, false);
    assert.equal(validateReleaseFeedConfig({ ...feed, manifestUrl: 'https://user:pass@example.com/r.json' }).ok, false);
    assert.equal(validateReleaseFeedConfig({ ...feed, trustedKeyIds: [] }).ok, false);
    assert.equal(validateReleaseFeedConfig({ ...feed, trustedKeyIds: ['key-1', 'key-1'] }).ok, false);
    assert.equal(validateReleaseFeedConfig({ ...feed, trustedKeyIds: ['bad key'] }).ok, false);
    assert.equal(validateReleaseFeedConfig({ ...feed, trustedKeyIds: Array.from({ length: 9 }, (_, i) => `k${i}`) }).ok, false);
    assert.equal(validateReleaseFeedConfig({ ...feed, installedManifestVersion: -1 }).ok, false);
    assert.equal(validateReleaseFeedConfig({ ...feed, abi: 'x86 64' }).ok, false);
    console.log('RELEASE-MANIFEST CHECKS OK');
  }

  // Release status: what Settings reports about the feed and engine state.
  {
    const empty = describeReleaseFeed({ engine: 'missing' });
    assert.equal(empty.configured, false);
    assert.deepEqual(empty.keyIds, []);
    assert.equal(empty.host, undefined);
    assert.equal(empty.engineLabel, 'Not installed');
    assert.equal(empty.engineTone, 'warning');
    assert.match(empty.summary, /no release feed/);
    assert.deepEqual(empty.rows.map((row) => row.label), ['Engine', 'Release feed']);

    const release = {
      manifestUrl: 'https://github.com/smar/releases/latest/download/release.json',
      source: {
        fetchManifest: async () => ({ raw: {}, signatureValid: false }),
        fetchAsset: async () => new Uint8Array(),
      },
      installer: { install: async () => ({ started: true }) },
      installedManifestVersion: 4,
      trustedKeyIds: ['key-1', 'key-2'],
      abi: 'arm64-v8a',
    };
    const ready = describeReleaseFeed({ engine: 'ready', release });
    assert.equal(ready.configured, true);
    assert.equal(ready.host, 'github.com');
    assert.deepEqual(ready.keyIds, ['key-1', 'key-2']);
    assert.equal(ready.engineLabel, 'Connected');
    assert.equal(ready.tone, 'ok');
    assert.equal(ready.rows.find((row) => row.label === 'Manifest')?.value, 'v4');
    assert.equal(ready.rows.find((row) => row.label === 'ABI')?.value, 'arm64-v8a');
    assert.match(ready.summary, /github\.com/);
    assert.match(ready.summary, /2 trusted keys/);

    // Every engine state has a label and a known tone.
    for (const status of ['missing', 'installing', 'not-provisioned', 'provisioning', 'ready', 'repairing', 'failed'] as const) {
      const view = describeReleaseFeed({ engine: status });
      assert.equal(typeof view.engineLabel, 'string');
      assert.equal(['ok', 'info', 'warning', 'error'].includes(view.engineTone), true);
    }
    assert.equal(describeReleaseFeed({ engine: 'failed' }).engineTone, 'error');

    // An unparsable manifest URL is reported, never echoed in full.
    const broken = describeReleaseFeed({ engine: 'ready', release: { ...release, manifestUrl: 'not a url' } });
    assert.equal(broken.host, undefined);
    assert.equal(broken.rows.find((row) => row.label === 'Release feed')?.value, 'Invalid address');
    assert.equal(broken.summary.includes('not a url'), false);

    // A zero accepted manifest reads as none, not v0.
    const zero = describeReleaseFeed({ engine: 'ready', release: { ...release, installedManifestVersion: 0 } });
    assert.equal(zero.rows.find((row) => row.label === 'Manifest')?.value, 'none accepted');
    console.log('RELEASE-STATUS CHECKS OK');
  }

  // Release environment: https-only, bounded bodies, injected crypto/install.
  {
    assert.equal(safeReleaseUrl('https://example.com/r.json'), 'https://example.com/r.json');
    assert.equal(safeReleaseUrl('http://example.com/r.json'), null);
    assert.equal(safeReleaseUrl('https://user:pass@example.com/r.json'), null);
    assert.equal(safeReleaseUrl('javascript:alert(1)'), null);
    assert.equal(safeReleaseUrl(''), null);

    const response = (body: string | ArrayBuffer, options: { status?: number; headers?: Record<string, string> } = {}) => {
      const status = options.status ?? 200;
      return {
        ok: status >= 200 && status < 300,
        status,
        headers: { get: (name: string) => options.headers?.[name.toLowerCase()] ?? null },
        text: async () => (typeof body === 'string' ? body : ''),
        arrayBuffer: async () => (typeof body === 'string' ? new TextEncoder().encode(body).buffer : body),
      };
    };
    const calls: string[] = [];
    let next = response('{}');
    const env = createReleaseEnvironment({
      fetch: async (url) => {
        calls.push(url);
        return next;
      },
      verifyManifest: async (_payload, signature) => signature === 'good',
      install: async () => ({ started: true }),
      maxJsonBytes: 100,
      maxAssetBytes: 10,
      timeoutMs: 50,
    });

    next = response('{"a":1}', { headers: { 'content-length': '7' } });
    assert.deepEqual(await env.fetchJson('https://example.com/r.json'), { a: 1 });
    assert.equal(calls[0], 'https://example.com/r.json');

    // Non-https is refused before any request is made.
    const before = calls.length;
    await assert.rejects(() => env.fetchJson('http://example.com/r.json'), /https/);
    assert.equal(calls.length, before);

    next = response('nope', { status: 404 });
    await assert.rejects(() => env.fetchJson('https://example.com/r.json'), /404/);

    next = response('{}', { headers: { 'content-length': '101' } });
    await assert.rejects(() => env.fetchJson('https://example.com/r.json'), /too large/);

    next = response('x'.repeat(101));
    await assert.rejects(() => env.fetchJson('https://example.com/r.json'), /too large/);

    next = response('not json');
    await assert.rejects(() => env.fetchJson('https://example.com/r.json'), /valid JSON/);

    next = response(new Uint8Array([1, 2, 3]).buffer);
    assert.deepEqual([...(await env.fetchBytes('https://example.com/engine.apk'))], [1, 2, 3]);
    next = response(new Uint8Array(11).buffer);
    await assert.rejects(() => env.fetchBytes('https://example.com/engine.apk'), /too large/);

    assert.equal(await env.verifyManifest({}, 'good'), true);
    assert.equal(await env.verifyManifest({}, 'bad'), false);
    assert.deepEqual(await env.install({ name: 'x.apk', bytes: new Uint8Array(), sha256: 'a'.repeat(64) }), {
      started: true,
    });

    // A request that never answers is aborted and reported as a timeout.
    const slow = createReleaseEnvironment({
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
      verifyManifest: async () => true,
      install: async () => ({ started: true }),
      timeoutMs: 5,
    });
    await assert.rejects(() => slow.fetchJson('https://example.com/r.json'), /timed out/);
    console.log('RELEASE-ENVIRONMENT CHECKS OK');
  }

  // Audit entries are durable, rotated, bounded, and redacted.
  {
    class SegmentStore {
      segments = new Map<number, string>();
      async read(segment: number): Promise<string | null> {
        return this.segments.get(segment) ?? null;
      }
      async write(segment: number, text: string): Promise<void> {
        this.segments.set(segment, text);
      }
      async remove(segment: number): Promise<void> {
        this.segments.delete(segment);
      }
    }

    const store = new SegmentStore();
    let clock = 1_700_000_000_000;
    const log = new AuditLog(store, { now: () => clock, maxBytes: 400, maxSegments: 3 });

    assert.equal(
      (
        await log.append({
          actor: 'You',
          action: 'terminal.shell-access',
          summary: 'Shell access enabled for Senku',
          correlationId: 'turn-1',
        })
      ).ok,
      true,
    );
    const read = await log.entries();
    assert.equal(read.entries.length, 1);
    assert.equal(read.entries[0].correlationId, 'turn-1');
    assert.equal(read.entries[0].action, 'terminal.shell-access');

    // Secrets never reach the log.
    await log.append({
      actor: 'Senku',
      action: 'terminal.command',
      summary: 'curl -H "Authorization: Bearer abc123" https://x?token=sekret sk-abcdefghijklmnop',
    });
    const redacted = (await log.entries()).entries[0].summary;
    assert.ok(
      !redacted.includes('abc123') && !redacted.includes('sekret') && !redacted.includes('sk-abcdefghijklmnop'),
      redacted,
    );
    assert.equal(redactSecrets('password=hunter2').includes('hunter2'), false);

    // A custom hook is applied instead of the default.
    const custom = new AuditLog(new SegmentStore(), {
      now: () => clock,
      redact: (text) => text.replace(/email/g, '[e]'),
    });
    await custom.append({ actor: 'You', action: 'test.action', summary: 'email sent' });
    assert.equal((await custom.entries()).entries[0].summary, '[e] sent');

    // Invalid entries are refused.
    assert.equal((await log.append({ actor: '', action: 'x.y', summary: 'no actor' })).ok, false);
    assert.equal((await log.append({ actor: 'You', action: 'Bad Action', summary: 'x' })).ok, false);
    assert.equal((await log.append({ actor: 'You', action: 'x.y', summary: 'x', correlationId: 'bad id!' })).ok, false);

    // Rotation keeps at most maxSegments, newest first, and every segment within the cap.
    for (let index = 0; index < 30; index += 1) {
      clock += 1;
      await log.append({ actor: 'You', action: 'terminal.command', summary: `command ${index} ${'x'.repeat(60)}` });
    }
    assert.equal(await log.segments(), 3);
    for (const [segment, text] of store.segments) {
      assert.ok(text.length <= 400, `segment ${segment} is ${text.length} bytes`);
    }
    const recent = await log.entries(5);
    assert.equal(recent.entries.length, 5);
    assert.ok(recent.entries[0].summary.includes('command 29'), 'newest first');
    assert.ok(
      !(await log.entries(100)).entries.some((entry) => entry.summary.includes('command 0 ')),
      'oldest entries are dropped',
    );

    // Malformed lines are skipped and counted.
    const damaged = new SegmentStore();
    damaged.segments.set(
      0,
      `${JSON.stringify({ at: 1, actor: 'You', action: 'a.b', summary: 'good' })}\nnot json\n{"at":0}\n`,
    );
    const damagedRead = await new AuditLog(damaged, { now: () => clock }).entries();
    assert.equal(damagedRead.entries.length, 1);
    assert.equal(damagedRead.discarded, 2);

    // The file adapter persists across instances (durable, outside the snapshot).
    const first = new AuditLog(auditFileStore('file:///stub/audit'), { now: () => clock });
    await first.append({ actor: 'You', action: 'engine.install', summary: 'Engine installed' });
    const durable = await new AuditLog(auditFileStore('file:///stub/audit'), { now: () => clock }).entries();
    assert.equal(durable.entries.length, 1);
    assert.equal(durable.entries[0].summary, 'Engine installed');
    console.log('AUDIT-LOG CHECKS OK');
  }

  // Typed audit helpers write one consistent entry per event.
  {
    const segments = new Map<number, string>();
    const store = {
      read: async (segment: number) => segments.get(segment) ?? null,
      write: async (segment: number, text: string) => {
        segments.set(segment, text);
      },
      remove: async (segment: number) => {
        segments.delete(segment);
      },
    };
    const log = new AuditLog(store, { now: () => 1_700_000_000_000 });
    const fakeSha = (char: string) => char.repeat(64);
    await recordShellAccess(log, { agentName: 'Senku', enabled: true, correlationId: 'ui-1' });
    await recordInboxSend(log, { batchId: 'b1', files: 2, bytes: 120, correlationId: 'turn-1' });
    await recordOutboxImport(log, { batchId: 'b2', imported: 1, skipped: 1, failed: 0, correlationId: 'turn-2' });
    await recordOverwrite(log, {
      path: 'general/imports/a.csv',
      existingSha: fakeSha('a'),
      newSha: fakeSha('b'),
      correlationId: 'turn-3',
    });
    const read = await log.entries();
    assert.equal(read.entries.length, 4);
    assert.equal(read.entries[0].action, 'terminal.overwrite');
    assert.equal(read.entries[0].correlationId, 'turn-3');
    assert.ok(
      read.entries[0].summary.includes('aaaaaaaaaaaa') && read.entries[0].summary.includes('bbbbbbbbbbbb'),
      'hash prefixes identify the old and new content',
    );
    assert.ok(read.entries.some((entry) => entry.action === 'terminal.shell-access' && entry.summary.includes('enabled')));
    assert.ok(read.entries.some((entry) => entry.action === 'terminal.inbox-send' && entry.summary.includes('b1')));
    assert.ok(read.entries.some((entry) => entry.action === 'terminal.outbox-import' && entry.summary.includes('1 imported')));
    assert.match(uiCorrelation(), /^ui-[a-z0-9]+$/);
    console.log('AUDIT-SERVICE CHECKS OK');
  }

  // Engine setup states map to explicit actions, never dead buttons.
  {
    const base = { enabled: true, powerBuild: true, engine: 'missing' as const };
    assert.equal(buildEngineSetup({ ...base, powerBuild: false }).visible, false);
    assert.equal(buildEngineSetup({ ...base, enabled: false }).visible, false);

    const missing = buildEngineSetup(base);
    assert.equal(missing.status, 'not-installed');
    assert.deepEqual(missing.card?.actions.map((action) => action.id), ['install']);

    for (const engine of ['installing', 'provisioning'] as const) {
      assert.equal(buildEngineSetup({ ...base, engine }).card?.actions.length, 0);
    }
    assert.equal(buildEngineSetup({ ...base, engine: 'repairing' }).card?.actions[0].id, 'retry');

    const notProvisioned = buildEngineSetup({ ...base, engine: 'not-provisioned' });
    assert.equal(notProvisioned.status, 'not-provisioned');
    assert.deepEqual(notProvisioned.card?.actions.map((action) => action.id), ['provision']);

    const failed = buildEngineSetup({ ...base, engine: 'failed', detail: 'Disk full' });
    assert.equal(failed.status, 'failed');
    assert.match(failed.card?.body ?? '', /Disk full/);
    assert.deepEqual(failed.card?.actions.map((action) => action.id), ['retry', 'repair', 'reset']);
    const noDestructive = buildEngineSetup({ ...base, engine: 'failed', capabilities: { repair: false, reset: false } });
    assert.deepEqual(noDestructive.card?.actions.map((action) => action.id), ['retry']);

    // A blocked activation wins over everything else.
    const blocked = buildEngineSetup({
      ...base,
      engine: 'ready',
      runningSessions: 2,
      recovery: { action: 'blocked-activation', state: 'activating', gcPaths: [], note: 'Stop sessions.' },
    });
    assert.equal(blocked.status, 'blocked');
    assert.deepEqual(blocked.card?.actions.map((action) => action.id), ['stop-sessions']);

    // Ready states: update available, clean, and a journal asking for a retry.
    const update = buildEngineSetup({ ...base, engine: 'ready', release: { manifestVersion: 6, installedManifestVersion: 5 } });
    assert.equal(update.status, 'updating');
    assert.equal(update.card?.actions[0].id, 'update');
    const clean = buildEngineSetup({ ...base, engine: 'ready' });
    assert.equal(clean.status, 'ready');
    assert.equal(clean.card, undefined);
    const retry = buildEngineSetup({
      ...base,
      engine: 'ready',
      recovery: { action: 'offer-retry', state: 'failed', gcPaths: [], note: 'Interrupted.' },
    });
    assert.equal(retry.status, 'failed');
    assert.ok(retry.card?.actions.some((action) => action.id === 'retry'));

    // Storage pressure is reported in every state.
    assert.match(buildEngineSetup({ ...base, storage: { level: 'over' } }).warning ?? '', /over the terminal budget/);
    assert.match(buildEngineSetup({ ...base, storage: { level: 'warning' } }).warning ?? '', /75%/);
    assert.equal(buildEngineSetup({ ...base, storage: { level: 'ok' } }).warning, undefined);
    console.log('ENGINE-SETUP CHECKS OK');
  }

  // Text stored on disk pages through a bounded window and stays out of the snapshot.
  {
    const diskState = createSeedState();
    const senku = diskState.agents.find((item) => item.id === 'builder')!;
    const body = `id,item,amount\n${Array.from({ length: 400 }, (_, i) => `tx-${String(i).padStart(3, '0')},coffee,${100 + i}\n`).join('')}`;
    const bytes = new TextEncoder().encode(body);
    const uri = 'file:///stub/workspace/statement.csv';
    File.contents.set(uri, bytes);
    diskState.files.push({
      id: 'disk-statement',
      name: 'statement.csv',
      path: 'general/statement.csv',
      owner: 'Senku',
      agent: null,
      cover: 'doc',
      rows: [],
      notes: '',
      updatedAt: Date.now(),
      binary: true,
      textOnDisk: true,
      uri,
      mime: 'text/csv',
      size: bytes.length,
    });
    const diskRunner = createToolRunner({
      state: diskState,
      agent: senku,
      allowWrites: false,
      confirmWrites: false,
      suggestSave: () => {},
    });

    const first = await diskRunner.run({
      id: 'disk-1',
      name: 'read_workspace_file',
      arguments: JSON.stringify({ name: 'general/statement.csv', limit: 60 }),
    });
    assert.equal(first.step.ok, true, first.content);
    assert.match(first.content, /bytes 0-60 of/);
    assert.match(first.content, /id,item,amount/);
    const next = Number(first.content.match(/offset=(\d+)/)?.[1]);
    assert.ok(next > 0 && next < bytes.length, 'footer offers the next page');
    const second = await diskRunner.run({
      id: 'disk-2',
      name: 'read_workspace_file',
      arguments: JSON.stringify({ name: 'general/statement.csv', offset: next, limit: 60 }),
    });
    assert.equal(second.step.ok, true, second.content);
    assert.match(second.content, new RegExp(`bytes ${next}-`));
    assert.ok(!second.content.includes('id,item,amount'), 'second page does not repeat the first');

    const found = await diskRunner.run({
      id: 'disk-3',
      name: 'search_workspace',
      arguments: JSON.stringify({ query: 'tx-250' }),
    });
    assert.match(found.content, /statement\.csv: tx-250/);

    const entry = fileAtPath(diskState, 'general/statement.csv')!;
    assert.equal(entry.notes, '', 'text never enters the snapshot');
    assert.ok((entry.size ?? 0) > 0);

    // A restored entry whose file is missing fails honestly instead of guessing.
    entry.uri = undefined;
    const missing = await diskRunner.run({
      id: 'disk-4',
      name: 'read_workspace_file',
      arguments: JSON.stringify({ name: 'general/statement.csv' }),
    });
    assert.equal(missing.step.ok, false);
    assert.match(missing.content, /no text bytes on this device/);
    console.log('TEXT-ON-DISK CHECKS OK');
  }

  // UTF-8 windows never split a character silently.
  {
    const bytes = new TextEncoder().encode('a😀bé');
    const source = {
      size: bytes.length,
      read: async (offset: number, length: number) => bytes.slice(offset, offset + length),
    };
    const whole = await readTextWindow(source, 0, 64);
    assert.equal(whole.text, 'a😀bé');
    assert.equal(whole.next, null);
    // Start inside the emoji: leading continuations are dropped, not decoded.
    const mid = await readTextWindow(source, 3, 8);
    assert.ok(!mid.text.startsWith('\uFFFD'), 'no replacement char at the start');
    assert.ok(mid.text.startsWith('b'));
    // End in the middle of é: the incomplete tail is withheld and offered next.
    const cut = await readTextWindow(source, 4, 3);
    assert.ok(!cut.text.includes('é'));
    assert.ok(cut.next !== null && cut.next > 4, 'progress guaranteed');
    const past = await readTextWindow(source, 999, 10);
    assert.equal(past.text, '');
    assert.equal(past.next, null);
    console.log('UTF-8 WINDOW CHECKS OK');
  }

  // Repeated tool calls collapse into one line per tool with a count.
  {
    const steps = [
      { name: 'read_workspace_file', label: 'Read a.md', ok: true },
      { name: 'read_workspace_file', label: 'Read b.md', ok: true },
      { name: 'read_workspace_file', label: 'Read c.md', ok: false },
      { name: 'search_workspace', label: 'Searched "x"', ok: true },
    ];
    const groups = groupToolSteps(steps);
    assert.equal(groups.length, 2);
    assert.equal(groups[0].name, 'read_workspace_file');
    assert.equal(groups[0].count, 3);
    assert.equal(groups[0].label, 'Read c.md', 'headline is the latest label');
    assert.deepEqual(groups[0].labels, ['Read a.md', 'Read b.md', 'Read c.md']);
    assert.equal(groups[0].ok, false, 'one failure marks the group');
    assert.deepEqual(toolGroupLines(groups), ['× Read c.md ×3', '· Searched "x"']);
    assert.deepEqual(groupToolSteps([]), []);
    console.log('TOOL-LOG CHECKS OK');
  }

  // Double-approve guard: a second tap reuses the agent the first created.
  {
    const fresh = createSeedState();
    const doubleSpec = heuristicSpec('one that tracks my workouts');
    const doubleDraft = draftFromSpec('one that tracks my workouts', doubleSpec);
    const cardMessage: Message = {
      id: 'draft-card-1',
      from: 'agent',
      kind: 'card',
      at: Date.now(),
      sessionId: 's1',
      card: { type: 'draft', draft: doubleDraft },
    };
    fresh.messages.builder = [...(fresh.messages.builder ?? []), cardMessage];
    const agentsBefore = fresh.agents.length;
    const first = approveDraftOnce(fresh, doubleDraft);
    assert.ok(first?.created, 'first approve creates the agent');
    const second = approveDraftOnce(fresh, doubleDraft);
    assert.equal(second?.created, false, 'second approve creates nothing');
    assert.equal(second?.agentId, first?.agentId, 'second approve returns the same agent');
    assert.equal(fresh.agents.length, agentsBefore + 1, 'exactly one agent was created');
    console.log('DOUBLE-APPROVE CHECKS OK');
  }

  // Legacy cards (old app version / restored backup) get safe fields.
  {
    const legacy: Record<string, Message[]> = {
      a: [
        { id: 'm1', from: 'agent', kind: 'card', at: 5, card: { type: 'memory' } as Message['card'] },
        { id: 'm2', from: 'agent', kind: 'card', at: 6, card: { type: 'draft', draft: { id: 'd1' } } as Message['card'] },
        { id: 'm3', from: 'agent', kind: 'card', at: 7, card: { type: 'file' } as Message['card'] },
        { id: 'm4', from: 'agent', kind: 'card', at: 8, card: { type: 'open', url: 'https://x' } as Message['card'] },
        { id: 'm6', from: 'agent', kind: 'card', at: 10, card: { type: 'clipboard' } as Message['card'] },
        { id: 'm5', from: 'me', kind: 'text', text: 'hi', at: 9 },
      ],
    };
    sanitizeMessageCards(legacy);
    const [memory, draftCard, fileCard, openCard, clipboardCard, textMsg] = legacy.a;
    assert.ok(memory.card?.type === 'memory');
    assert.equal(memory.card.title, 'Memory');
    assert.deepEqual(memory.card.rows, []);
    assert.equal(memory.card.status, 'suggested');
    assert.ok(draftCard.card?.type === 'draft');
    assert.equal(draftCard.card.draft.name, 'New helper');
    assert.deepEqual(draftCard.card.draft.tools, []);
    assert.deepEqual(draftCard.card.draft.memoryFiles, []);
    assert.equal(draftCard.card.draft.status, 'draft');
    assert.equal(draftCard.card.draft.id, 'd1', 'a known id is kept');
    assert.ok(fileCard.card?.type === 'file');
    assert.equal(fileCard.card.mime, 'application/octet-stream');
    assert.ok(openCard.card?.type === 'open');
    assert.equal(openCard.card.status, 'suggested');
    assert.ok(clipboardCard.card?.type === 'clipboard');
    assert.equal(clipboardCard.card.text, '');
    assert.equal(clipboardCard.card.status, 'suggested');
    assert.equal(textMsg.card, undefined, 'plain text messages are untouched');
    console.log('CARD-SANITIZE CHECKS OK');
  }

  // A retried photo turn still carries its image: explicit vision images are
  // attached to the last user message even when later bubbles follow it.
  {
    const requests: any[] = [];
    const fake = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        requests.push(JSON.parse(raw));
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Seen.' }, finish_reason: 'stop' }] })}\n\n`);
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
      // A failed photo turn with bubbles after it (the retry shape).
      const photoTurn: Message[] = [
        {
          id: 'u-photo', from: 'me', kind: 'text', text: 'What is this?', at: Date.now(), sessionId: 's1',
          attachments: [{ id: 'att-1', kind: 'image', name: 'fit.jpg', type: 'image/jpeg', uri: 'file:///stub/fit.jpg' }],
        },
        { id: 'a-failed', from: 'agent', kind: 'text', text: '', at: Date.now(), sessionId: 's1', error: 'timeout' },
        { id: 'card-1', from: 'agent', kind: 'card', at: Date.now(), sessionId: 's1', card: { type: 'info', label: 'Tool activity', text: 'x' } },
        { id: 'card-2', from: 'agent', kind: 'card', at: Date.now(), sessionId: 's1', card: { type: 'info', label: 'Retry', text: 'y' } },
      ];
      await streamReply({
        state: liveState,
        keys: {},
        agent: chatAgent,
        history: photoTurn,
        onDelta: () => {},
        visionImages: ['data:image/jpeg;base64,QUJD'],
      });
      const sent = requests.at(-1).messages;
      const lastUser = [...sent].reverse().find((message: any) => message.role === 'user');
      assert.ok(Array.isArray(lastUser.content), 'retried photo turn sends content parts');
      const imagePart = lastUser.content.find((part: any) => part.type === 'image_url');
      assert.ok(imagePart, 'retried photo is attached despite trailing bubbles');
      assert.equal(imagePart.image_url.url, 'data:image/jpeg;base64,QUJD');
      // The legacy inline fallback still refuses to hoist an old message's photo.
      await streamReply({ state: liveState, keys: {}, agent: chatAgent, history: photoTurn, onDelta: () => {} });
      const legacyUser = [...requests.at(-1).messages].reverse().find((message: any) => message.role === 'user');
      assert.ok(!Array.isArray(legacyUser.content), 'old inline photo is not hoisted onto a distant turn');
      console.log('VISION-ATTACH CHECKS OK');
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

  // --- Chat visuals: parser + document + validator + store ---
  {
    const { parseVisualSegments } = await import('../src/visual/uiBlocks');
    const { buildVisualDocument, sanitizeVisualSource } = await import('../src/visual/visualDocument');
    const { VisualActionValidator } = await import('../src/visual/validateAction');
    const { createMemoryVisualStore } = await import('../src/visual/visualStore.web');
    const { messageHasContent, messagePreview, projectForModel } = await import('../src/visual/parts');

    // parser: complete visual
    const segs = parseVisualSegments('Hello\n```smar-ui title="Chart"\n<svg></svg>\n```\nBye');
    assert.equal(segs.length, 3);
    assert.equal(segs[0].kind, 'text');
    assert.equal((segs[1] as any).kind, 'visual');
    assert.equal((segs[1] as any).title, 'Chart');
    assert.equal((segs[1] as any).ok, true);
    // multiple
    const multi = parseVisualSegments('```smar-ui title="A"\n<x/>\n```\n```smar-ui title="B"\n<y/>\n```');
    assert.equal(multi.filter((s: any) => s.kind === 'visual').length, 2);
    // unclosed while streaming
    const unclosed = parseVisualSegments('```smar-ui title="X"\n<svg', { streaming: true });
    assert.equal(unclosed.length, 1);
    assert.equal((unclosed[0] as any).reason, 'incomplete');
    // oversize (UTF-8 bytes)
    const big = 'a'.repeat(24 * 1024 + 10);
    const over = parseVisualSegments('```smar-ui title="Big"\n' + big + '\n```');
    assert.equal((over[0] as any).ok, false);
    assert.equal((over[0] as any).reason, 'oversize');
    // title cap
    const longTitle = 't'.repeat(200);
    const ts = parseVisualSegments('```smar-ui title="' + longTitle + '"\n<x/>\n```');
    assert.equal((ts[0] as any).title.length, 120);
    // nested backticks in js: closing fence must be >= opening length
    const nested = parseVisualSegments('```smar-ui title="N"\n<script>var x = ```; </script>\n````\n```');
    // just ensure no crash
    assert.ok(Array.isArray(nested));

    // document builder CSP present + runtime first
    const doc = buildVisualDocument({ title: 'T', source: '<svg/>', visualId: 'v1' });
    assert.ok(doc.includes('Content-Security-Policy'));
    assert.ok(doc.includes('window.SMAR'));
    assert.ok(doc.includes('--bg'));
    assert.ok(sanitizeVisualSource('<iframe></iframe><svg/>').includes('<svg/>'));
    assert.ok(!sanitizeVisualSource('<iframe></iframe><svg/>').includes('iframe'));

    // validator
    const v = new VisualActionValidator(1000);
    v.recordGesture(1000);
    const ctx = { visualId: 'v1', agentId: 'a', sessionId: 's', activeSessionId: 's', busy: false, now: 1000 };
    const badVer = v.validate({ v: 99, visualId: 'v1', action: 'send', requestId: 'r1', text: 'hi' }, ctx);
    assert.equal(badVer.ok, false);
    assert.equal(badVer.reason, 'bad-version');
    const ok = v.validate({ v: 1, visualId: 'v1', action: 'send', requestId: 'r2', text: 'hi' }, ctx);
    assert.equal(ok.ok, true);
    const dup = v.validate({ v: 1, visualId: 'v1', action: 'send', requestId: 'r2', text: 'hi' }, ctx);
    assert.equal(dup.ok, false);
    assert.equal(dup.reason, 'duplicate-request');
    const badUrl = v.validate({ v: 1, visualId: 'v1', action: 'open', requestId: 'r3', url: 'javascript:alert(1)' }, { ...ctx, now: 2000 });
    assert.equal(badUrl.ok, false);
    assert.equal(badUrl.reason, 'bad-url');
    const unknownKey = v.validate({ v: 1, visualId: 'v1', action: 'send', requestId: 'r4', text: 'hi', foo: 1 }, { ...ctx, now: 3000 });
    assert.equal(unknownKey.ok, false);
    assert.equal(unknownKey.reason, 'unknown-key');

    // memory store
    const store = createMemoryVisualStore();
    const put = await store.put('<svg/>');
    assert.ok(put.id);
    assert.equal(await store.get(put.id), '<svg/>');
    assert.ok((await store.usage()) > 0);
    await store.delete([put.id]);
    assert.equal(await store.get(put.id), null);

    // parts helpers
    const msg: any = { id: 'm', from: 'agent', kind: 'text', at: 1, parts: [{ type: 'visual', visualId: 'v', title: 'Chart', status: 'ready' }] };
    assert.equal(messageHasContent(msg), true);
    assert.equal(messagePreview(msg), 'Visual: Chart');
    assert.ok(projectForModel(msg).includes('[Visual shown: Chart]'));
    const { collectReferencedVisualIds } = await import('../src/visual/parts');
    const refs = collectReferencedVisualIds({ a1: [msg] });
    assert.equal(refs.has('v'), true);
    assert.equal(refs.size, 1);

    // 3rd visual -> 'limit'
    const three = [
      '```smar-ui title="A"\n<p>1</p>\n```',
      '```smar-ui title="B"\n<p>2</p>\n```',
      '```smar-ui title="C"\n<p>3</p>\n```',
    ].join('\n');
    const threeSegs = parseVisualSegments(three).filter((s) => s.kind === 'visual') as any[];
    assert.equal(threeSegs.length, 3);
    assert.equal(threeSegs[0].ok, true);
    assert.equal(threeSegs[1].ok, true);
    assert.equal(threeSegs[2].ok, false);
    assert.equal(threeSegs[2].reason, 'limit');

    // document: CSP, ack/busy hooks, forbidden tags stripped
    const testDoc = buildVisualDocument({
      title: 'Test',
      source: '<iframe src="https://evil.com"></iframe><p>Safe</p>',
      visualId: 'v1',
    });
    assert.ok(testDoc.includes('Content-Security-Policy'));
    assert.ok(testDoc.includes('__smarAck'));
    assert.ok(testDoc.includes('__smarBusy'));
    assert.ok(testDoc.includes("addEventListener('message'"));
    assert.ok(!testDoc.includes('<iframe'));

    // full-document normalization: CSP & runtime injected before head styles and body
    const fullDoc = buildVisualDocument({
      title: 'Full',
      source: '<!DOCTYPE html><html><head><style>.x{color:red}</style></head><body><p>Body</p></body></html>',
      visualId: 'vfull',
    });
    assert.ok(fullDoc.indexOf('Content-Security-Policy') < fullDoc.indexOf('.x{color:red}'));
    assert.ok(fullDoc.indexOf('__smarAck') < fullDoc.indexOf('<p>Body</p>'));
    assert.equal(fullDoc.split('<body>').length - 1, 1);

    // validator: host-authoritative gesture gate, channel, busy, inactive session
    const v2 = new VisualActionValidator(1000);
    const baseCtx = { visualId: 'v1', agentId: 'a1', sessionId: 's1', activeSessionId: 's1', busy: false, now: 5000 };
    assert.equal(v2.validate({ v: 1, visualId: 'v1', action: 'send', requestId: 'g1', text: 'hi', gestureAt: 5000 }, baseCtx).reason, 'no-gesture');
    v2.recordGesture(4000);
    assert.equal(v2.validate({ v: 1, visualId: 'v1', action: 'send', requestId: 'g2', text: 'hi' }, baseCtx).ok, true);
    assert.equal(v2.validate({ v: 1, visualId: 'v1', action: 'send', requestId: 'g3', text: 'hi' }, { ...baseCtx, now: 7000 }).reason, 'no-gesture');
    v2.recordGesture(7000);
    assert.equal(v2.validate({ channel: 'wrong', v: 1, visualId: 'v1', action: 'send', requestId: 'g4', text: 'hi' }, { ...baseCtx, now: 7100 }).reason, 'bad-channel');
    assert.equal(v2.validate({ v: 1, visualId: 'v1', action: 'send', requestId: 'g5', text: 'hi' }, { ...baseCtx, busy: true, now: 7100 }).reason, 'busy');
    assert.equal(v2.validate({ v: 1, visualId: 'v1', action: 'send', requestId: 'g6', text: 'hi' }, { ...baseCtx, activeSessionId: 's2', now: 7100 }).reason, 'inactive-session');

    // memory store gc
    const p1 = await store.put('<p>1</p>');
    const p2 = await store.put('<p>2</p>');
    await store.gc([p1.id]);
    assert.equal(await store.get(p1.id), '<p>1</p>');
    assert.equal(await store.get(p2.id), null);

    // prompt contract assertion (actual systemPrompt function, ON vs OFF)
    const { systemPrompt } = await import('../src/services/llm');
    const { normalizeVisualSettings } = await import('../src/visual/parts');
    const oldSnap = createSeedState();
    delete (oldSnap.settings as { visualReplies?: boolean }).visualReplies;
    oldSnap.settings.visualReplies = normalizeVisualSettings(oldSnap.settings);
    assert.equal(oldSnap.settings.visualReplies, true);

    const testAgent = oldSnap.agents.find((a) => a.id !== 'builder') ?? oldSnap.agents[0];
    const promptOn = systemPrompt(oldSnap, testAgent);
    const offSnap = { ...oldSnap, settings: { ...oldSnap.settings, visualReplies: false } };
    const promptOff = systemPrompt(offSnap, testAgent);
    for (const token of ['smar-ui', 'SMAR.send', 'SMAR.open', 'data-smar-send', 'data-smar-open']) {
      assert.ok(promptOn.includes(token), `systemPrompt(ON) missing token: ${token}`);
      assert.ok(!promptOff.includes(token), `systemPrompt(OFF) leaked token: ${token}`);
    }

    // shared parts helpers + collectReferencedVisualIds (including unavailable empty visualId)
    const refMsg: Message = {
      id: 'm_ref',
      from: 'agent',
      kind: 'text',
      at: 1,
      sessionId: 's1',
      text: '',
      parts: [
        { type: 'visual', visualId: 'vis_ok', title: 'Chart', status: 'ready' },
        { type: 'visual', visualId: '', title: 'Broken', status: 'unavailable', reason: 'quota' },
      ],
    };
    assert.equal(messageHasContent(refMsg), true);
    assert.ok(messagePreview(refMsg).includes('Chart'));
    assert.ok(projectForModel(refMsg).includes('[Visual shown: Chart]'));
    const refs2 = collectReferencedVisualIds({ a1: [refMsg] });
    assert.equal(refs2.has('vis_ok'), true);
    assert.equal(refs2.has(''), false);
    assert.equal(refs2.size, 1);

    // pending controls wait for real host ack (no 1200ms auto-clear)
    assert.ok(!testDoc.includes('1200'));

    // memory store usage & quota enforcement
    const usage = await store.usage();
    assert.ok(typeof usage === 'number' && usage > 0);
    const tinyVisual = createMemoryVisualStore(32);
    await assert.rejects(() => tinyVisual.put('x'.repeat(64)), /quota/);

    // backup/restore: redacted export hides visual title/source, full export has no blob bytes, missing blob safe
    const { exportBackup, parseBackup } = await import('../src/lib/backup');
    const bState = createSeedState();
    bState.messages[bState.agents[0].id] = [
      {
        id: 'm_vis_backup',
        from: 'agent',
        kind: 'text',
        at: 100,
        sessionId: 's1',
        text: 'Here is a chart',
        trace: 'Rendered Secret Chart in chat',
        toolMessages: [{ name: 'visual', arguments: '{"title":"Secret Chart"}', result: 'Secret Chart ok' }],
        parts: [{ type: 'visual', visualId: 'vis_missing', title: 'Secret Chart', status: 'ready' }],
      },
    ];
    const redactedJson = exportBackup(bState, true);
    assert.ok(!redactedJson.includes('Secret Chart'));
    const fullJson = exportBackup(bState, false);
    assert.ok(!fullJson.includes('<div>secret-blob</div>'));
    const restored = parseBackup(fullJson);
    assert.equal(restored.ok, true);
    assert.equal(await store.get('vis_missing'), null);

    // expanded slot lifecycle + stale streaming placeholder finalization on boot
    const { canAcquireVisualSlot, finalizeStaleStreamingMessages } = await import('../src/visual/parts');
    assert.equal(canAcquireVisualSlot(true, 'ready', 2, 2, false), false);
    assert.equal(canAcquireVisualSlot(true, 'ready', 2, 2, true), true);
    const staleMsgs: Record<string, Message[]> = {
      a1: [
        { id: 'm_stale', from: 'agent', kind: 'text', at: 1, sessionId: 's1', text: 'Thinking...', status: 'streaming' },
      ],
    };
    finalizeStaleStreamingMessages(staleMsgs);
    assert.equal(staleMsgs.a1[0].status, 'stopped');
    assert.equal(staleMsgs.a1[0].text, 'Stopped (interrupted).');

    // gc-caller helper: true when visual id removed, false when added/modified
    const { shouldRunVisualGc } = await import('../src/visual/parts');
    const msgWithVis: Message = {
      id: 'm_gc',
      from: 'agent',
      kind: 'text',
      at: 1,
      sessionId: 's1',
      text: '',
      parts: [{ type: 'visual', visualId: 'vis_1', title: 'GC', status: 'ready' }],
    };
    assert.equal(shouldRunVisualGc({ a1: [msgWithVis] }, { a1: [] }), true);
    assert.equal(shouldRunVisualGc({ a1: [msgWithVis] }, { a1: [msgWithVis, refMsg] }), false);

    // theme override, pending ack, and extra parser edge cases
    const themedDoc = buildVisualDocument({
      title: 'Themed',
      source: '<p>Hi</p>',
      visualId: 'vtheme',
      theme: { bg: '#112233', text: '#abcdef' },
    });
    assert.ok(themedDoc.includes('#112233') && themedDoc.includes('#abcdef'));
    assert.ok(testDoc.includes('data-smar-pending') && testDoc.includes('disabled = false'));
    const indented = parseVisualSegments('  ```smar-ui title="Ind"\n<p>ok</p>\n  ```');
    assert.ok(Array.isArray(indented));
    const nestedFence = parseVisualSegments('```smar-ui title="Nest"\n<pre>```js\nx\n```</pre>\n```');
    assert.ok(nestedFence.length >= 1);

    console.log('VISUAL CHECKS OK');
  }

  // ---- Response verification & visual format gates ----
  {
    const {
      shouldVerifyTurn,
      normalizeVisualResponse,
      runDeterministicGates,
      parseCriteriaResult,
      parseEvaluationResult,
      buildRepairPrompt,
    } = await import('../src/services/verification/responseGates');

    // Triggering: visual, complex, simple skip, alwaysVerify
    const tDiag = shouldVerifyTurn({ userText: 'Show me a diagram of a computer' });
    assert.equal(tDiag.verify, true);
    assert.equal(tDiag.expectVisual, true);
    assert.equal(tDiag.reason, 'visual');

    const tComplex = shouldVerifyTurn({ userText: 'Compare React Native and Flutter step by step' });
    assert.equal(tComplex.verify, true);
    assert.equal(tComplex.expectVisual, false);
    assert.equal(tComplex.reason, 'complex');

    const tSimple = shouldVerifyTurn({ userText: 'hi' });
    assert.equal(tSimple.verify, false);
    assert.equal(tSimple.reason, 'skip');

    const tAlways = shouldVerifyTurn({ userText: 'hi', alwaysVerify: true });
    assert.equal(tAlways.verify, true);
    assert.equal(tAlways.reason, 'always');

    // Normalization: ```html fence -> ```smar-ui when visual expected
    const rawHtmlReply = 'Here is the diagram:\n```html\n<title>Computer</title>\n<div>CPU -> RAM</div>\n```';
    const norm = normalizeVisualResponse(rawHtmlReply, true);
    assert.equal(norm.converted, true);
    assert.ok(norm.normalizedText.includes('```smar-ui title="Computer"'));

    const detPass = runDeterministicGates(norm.normalizedText, { expectVisual: true, visualReplies: true });
    assert.equal(detPass.ok, true, detPass.failures.join('; '));
    assert.equal(detPass.visuals.length, 1);

    // Fails when visual expected but only plain text returned
    const detMissingVis = runDeterministicGates('CPU, RAM, Disk.', { expectVisual: true, visualReplies: true });
    assert.equal(detMissingVis.ok, false);

    // Fails on unclosed fence / unclosed <script>
    const detUnclosed = runDeterministicGates('```smar-ui title="Bad"\n<script>console.log(1)\n```', {
      expectVisual: true,
      visualReplies: true,
    });
    assert.equal(detUnclosed.ok, false);

    // Criteria + Evaluation + Repair prompt parsing
    const criteria = parseCriteriaResult('```json\n{"criteria":["Includes smar-ui block","Labels CPU and RAM"]}\n```');
    assert.deepEqual(criteria, ['Includes smar-ui block', 'Labels CPU and RAM']);

    const evalFail = parseEvaluationResult('{"passed":false,"failed":["Missing RAM label"]}');
    assert.equal(evalFail.passed, false);
    assert.deepEqual(evalFail.failed, ['Missing RAM label']);

    const repairMsgs = buildRepairPrompt({
      userText: 'Diagram of computer',
      draftText: 'CPU only',
      failures: ['Missing RAM label'],
      expectVisual: true,
    });
    assert.ok(repairMsgs[0].content.includes('smar-ui'));
    assert.ok(repairMsgs[1].content.includes('Missing RAM label'));

    console.log('VERIFICATION GATES OK');
  }

  // ---- AVATAR-SVG CHECKS ----
  {
    const {
      MAX_AVATAR_SVG_BYTES,
      normalizeAvatarSvg,
      validateAndSanitizeAvatarSvg,
    } = await import('../src/lib/avatarSvg');
    const { exportBackup, parseBackup, redactState } = await import('../src/lib/backup');
    const { systemPrompt } = await import('../src/services/llm');

    // a) validateAndSanitizeAvatarSvg & normalizeAvatarSvg
    const rawValidSvg =
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<!-- avatar comment -->\n' +
      '<svg viewBox="0 0 64 64" width="128" height="128">' +
      '<defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#112233"/><stop offset="100%" stop-color="#445566"/></linearGradient></defs>' +
      '<circle id="bg" cx="32" cy="32" r="30" fill="url(#g1)"/>' +
      '<use href="#bg" opacity="0.5"/>' +
      '</svg>';
    const validRes = validateAndSanitizeAvatarSvg(rawValidSvg);
    assert.equal(validRes.ok, true);
    if (validRes.ok) {
      assert.ok(!validRes.svg.includes('<?xml'), 'strips XML prolog');
      assert.ok(!validRes.svg.includes('<!--'), 'strips comments');
      assert.ok(!/\bwidth\s*=/.test(validRes.svg), 'strips fixed width');
      assert.ok(!/\bheight\s*=/.test(validRes.svg), 'strips fixed height');
      assert.ok(validRes.svg.includes('viewBox="0 0 64 64"'), 'preserves viewBox');
      assert.ok(validRes.svg.includes('xmlns="http://www.w3.org/2000/svg"'), 'injects xmlns');
      assert.ok(validRes.svg.includes('url(#g1)') && validRes.svg.includes('href="#bg"'), 'keeps local refs');
    }

    const invalidCases: Array<[string, string]> = [
      ['empty', ''],
      ['whitespace', '   \n\t  '],
      ['script', '<svg viewBox="0 0 64 64"><script>alert(1)</script></svg>'],
      ['foreignObject', '<svg viewBox="0 0 64 64"><foreignObject><div>hi</div></foreignObject></svg>'],
      ['iframe', '<svg viewBox="0 0 64 64"><iframe src="about:blank"/></svg>'],
      ['div', '<svg viewBox="0 0 64 64"><div/></svg>'],
      ['onload', '<svg viewBox="0 0 64 64" onload="alert(1)"><circle cx="32" cy="32" r="10"/></svg>'],
      ['onclick', '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="10" onclick="x()"/></svg>'],
      ['external https', '<svg viewBox="0 0 64 64"><use href="https://evil.example/x.svg#a"/></svg>'],
      ['javascript:', '<svg viewBox="0 0 64 64"><use href="javascript:alert(1)"/></svg>'],
      ['data:', '<svg viewBox="0 0 64 64"><use href="data:image/svg+xml,<svg/>"/></svg>'],
      ['non-local url()', '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="10" fill="url(https://evil.example/g)"/></svg>'],
      ['missing viewBox', '<svg><circle cx="32" cy="32" r="10"/></svg>'],
      ['zero viewBox', '<svg viewBox="0 0 0 64"><circle cx="32" cy="32" r="10"/></svg>'],
      ['unbalanced tags', '<svg viewBox="0 0 64 64"><g><circle cx="32" cy="32" r="10"/></svg>'],
      ['trailing non-whitespace', '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="10"/></svg>trailing'],
      ['oversize', `<svg viewBox="0 0 64 64"><path d="${'M0 0 '.repeat(Math.ceil(MAX_AVATAR_SVG_BYTES / 4))}"/></svg>`],
    ];
    for (const [label, badSvg] of invalidCases) {
      const r = validateAndSanitizeAvatarSvg(badSvg);
      assert.equal(r.ok, false, `expected rejection for ${label}`);
      assert.equal(normalizeAvatarSvg(badSvg), undefined, `normalizeAvatarSvg should return undefined for ${label}`);
    }
    assert.equal(normalizeAvatarSvg(rawValidSvg), validRes.ok ? validRes.svg : '');

    // b) draftFromSpec & createAgentFromDraft
    const avState = createSeedState();
    const validDraft = draftFromSpec('Style helper', {
      name: 'Avatar Agent',
      role: 'Tester',
      tone: 'Direct',
      access: 'Reads workspace · writes on request',
      tools: ['Workspace memory'],
      memoryFiles: ['notes.md'],
      summary: 'Test summary',
      avatarSvg: rawValidSvg,
    });
    assert.equal(validDraft.avatarSvg, rawValidSvg);
    const createdValid = createAgentFromDraft(avState, validDraft);
    assert.equal(createdValid.avatarSvg, validRes.ok ? validRes.svg : '');

    const invalidDraft = draftFromSpec('Bad avatar', {
      name: 'Bad Avatar Agent',
      role: 'Tester',
      tone: 'Direct',
      access: 'Reads workspace · writes on request',
      tools: ['Workspace memory'],
      memoryFiles: ['notes.md'],
      summary: 'Test summary',
      avatarSvg: '<svg viewBox="0 0 64 64"><script>alert(1)</script></svg>',
    });
    const createdInvalid = createAgentFromDraft(avState, invalidDraft);
    assert.equal(createdInvalid.avatarSvg, undefined);

    // c) parseBackup & redactState
    const bState = createSeedState();
    bState.agents[1].avatarSvg = rawValidSvg;
    const rawBackup = exportBackup(bState, false);
    const parsedGood = parseBackup(rawBackup);
    assert.equal(parsedGood.ok, true);
    if (parsedGood.ok) {
      assert.equal(parsedGood.state.agents[1].avatarSvg, validRes.ok ? validRes.svg : '');
    }

    const corruptBackupObj = JSON.parse(rawBackup);
    corruptBackupObj.state.agents[1].avatarSvg = '<svg viewBox="0 0 64 64"><script>evil()</script></svg>';
    const parsedCorrupt = parseBackup(JSON.stringify(corruptBackupObj));
    assert.equal(parsedCorrupt.ok, true);
    if (parsedCorrupt.ok) {
      assert.equal(parsedCorrupt.state.agents[1].avatarSvg, undefined);
    }

    const redacted = redactState(bState);
    assert.equal(redacted.agents[1].avatarSvg, undefined);

    // d) Tool runner: update_self, update_agent, draft_agent
    const toolState = createSeedState();
    const targetAgent = toolState.agents.find((a) => a.id !== 'builder')!;
    const senkuAgent = toolState.agents.find((a) => a.id === 'builder')!;
    const cleanSvg = validRes.ok ? validRes.svg : '';
    const badSvg = '<svg viewBox="0 0 64 64"><script>x()</script></svg>';

    // update_self invalid -> { ok: false, error }, no mutation
    const prevAvatar = targetAgent.avatarSvg;
    const selfDirectRunner = createToolRunner({
      state: toolState,
      agent: targetAgent,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
    });
    const selfBad = await selfDirectRunner.run({
      id: 'av_self_bad',
      name: 'update_self',
      arguments: JSON.stringify({ avatarSvg: badSvg }),
    });
    assert.equal(selfBad.step.ok, false);
    const selfBadPayload = JSON.parse(selfBad.content);
    assert.equal(selfBadPayload.ok, false);
    assert.ok(typeof selfBadPayload.error === 'string' && selfBadPayload.error.length > 0);
    assert.equal(targetAgent.avatarSvg, prevAvatar);

    // update_self valid with confirmWrites: true -> agentPatch.avatarSvg
    const suggestedPatches: Array<{ agentId: string; avatarSvg?: string }> = [];
    const selfConfirmRunner = createToolRunner({
      state: toolState,
      agent: targetAgent,
      allowWrites: true,
      confirmWrites: true,
      suggestSave: (input) => {
        if (input.agentPatch) suggestedPatches.push(input.agentPatch);
      },
    });
    const selfConfirm = await selfConfirmRunner.run({
      id: 'av_self_confirm',
      name: 'update_self',
      arguments: JSON.stringify({ avatarSvg: rawValidSvg }),
    });
    assert.equal(selfConfirm.step.ok, true, selfConfirm.content);
    assert.equal(suggestedPatches.length, 1);
    assert.equal(suggestedPatches[0].avatarSvg, cleanSvg);
    assert.equal(targetAgent.avatarSvg, prevAvatar);

    // update_self with confirmWrites: false still proposes via suggestSave (approval-gated)
    suggestedPatches.length = 0;
    const selfDirectApprovalRunner = createToolRunner({
      state: toolState,
      agent: targetAgent,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: (input) => {
        if (input.agentPatch) suggestedPatches.push(input.agentPatch);
      },
    });
    const selfOk = await selfDirectApprovalRunner.run({
      id: 'av_self_ok',
      name: 'update_self',
      arguments: JSON.stringify({ avatarSvg: rawValidSvg }),
    });
    assert.equal(selfOk.step.ok, true, selfOk.content);
    assert.equal(selfOk.step.pending, true);
    assert.equal(suggestedPatches.length, 1);
    assert.equal(suggestedPatches[0].avatarSvg, cleanSvg);
    assert.equal(targetAgent.avatarSvg, prevAvatar);

    const selfClear = await selfDirectApprovalRunner.run({
      id: 'av_self_clear',
      name: 'update_self',
      arguments: JSON.stringify({ avatarSvg: '' }),
    });
    assert.equal(selfClear.step.ok, true, selfClear.content);
    assert.equal(selfClear.step.pending, true);
    assert.equal(suggestedPatches[1].avatarSvg, '');

    // update_agent (Senku manageAgents: true)
    const draftedSpecs: Array<{ name: string; avatarSvg?: string }> = [];
    const senkuAvRunner = createToolRunner({
      state: toolState,
      agent: senkuAgent,
      allowWrites: true,
      confirmWrites: false,
      manageAgents: true,
      suggestSave: () => {},
      proposeAgent: (d) => draftedSpecs.push({ name: d.name, avatarSvg: d.avatarSvg }),
    });
    const updBad = await senkuAvRunner.run({
      id: 'av_upd_bad',
      name: 'update_agent',
      arguments: JSON.stringify({ agent: targetAgent.id, avatarSvg: badSvg }),
    });
    assert.equal(updBad.step.ok, false);
    assert.equal(JSON.parse(updBad.content).ok, false);

    const updOk = await senkuAvRunner.run({
      id: 'av_upd_ok',
      name: 'update_agent',
      arguments: JSON.stringify({ agent: targetAgent.id, avatarSvg: rawValidSvg }),
    });
    assert.equal(updOk.step.ok, true, updOk.content);
    assert.equal(targetAgent.avatarSvg, cleanSvg);

    const updClear = await senkuAvRunner.run({
      id: 'av_upd_clear',
      name: 'update_agent',
      arguments: JSON.stringify({ agent: targetAgent.id, avatarSvg: '' }),
    });
    assert.equal(updClear.step.ok, true, updClear.content);
    assert.equal(targetAgent.avatarSvg, undefined);

    const prevAgentName = targetAgent.name;
    const updRename = await senkuAvRunner.run({
      id: 'ag_upd_rename',
      name: 'update_agent',
      arguments: JSON.stringify({ agent: targetAgent.id, name: '  Renamed Helper  ' }),
    });
    assert.equal(updRename.step.ok, true, updRename.content);
    assert.equal(targetAgent.name, 'Renamed Helper');
    assert.ok(updRename.content.includes(`name: ${prevAgentName} -> Renamed Helper`));
    const updBlankName = await senkuAvRunner.run({
      id: 'ag_upd_blank_name',
      name: 'update_agent',
      arguments: JSON.stringify({ agent: targetAgent.id, name: '   ' }),
    });
    assert.equal(updBlankName.step.ok, false);
    assert.equal(targetAgent.name, 'Renamed Helper');

    // draft_agent forwards sanitized avatarSvg & rejects invalid
    const draftBad = await senkuAvRunner.run({
      id: 'av_draft_bad',
      name: 'draft_agent',
      arguments: JSON.stringify({ name: 'Bad Draft', role: 'Helper', avatarSvg: badSvg }),
    });
    assert.equal(draftBad.step.ok, false);
    assert.equal(JSON.parse(draftBad.content).ok, false);
    assert.equal(draftedSpecs.length, 0);

    const draftOk = await senkuAvRunner.run({
      id: 'av_draft_ok',
      name: 'draft_agent',
      arguments: JSON.stringify({ name: 'Good Draft', role: 'Helper', avatarSvg: rawValidSvg }),
    });
    assert.equal(draftOk.step.ok, true, draftOk.content);
    assert.equal(draftedSpecs.length, 1);
    assert.equal(draftedSpecs[0].avatarSvg, cleanSvg);

    // e) systemPrompt includes avatarSvg guidance for Senku and regular agents
    const senkuPrompt = systemPrompt(toolState, senkuAgent);
    assert.ok(senkuPrompt.includes('avatarSvg'), 'Senku prompt includes avatarSvg guidance');
    const regularPrompt = systemPrompt(toolState, targetAgent);
    assert.ok(
      regularPrompt.includes('update_self') && regularPrompt.includes('avatarSvg'),
      'regular agent prompt includes avatarSvg in update_self guidance',
    );

    console.log('AVATAR-SVG CHECKS OK');
  }

  // ---- SHELL-AGENT CONNECTION CHECKS ----
  {
    const { systemPrompt } = await import('../src/services/llm');
    const { getTerminalRuntime, resetTerminalRuntime, setTerminalRuntime } = await import(
      '../src/services/terminal/runtime'
    );
    const { LoopbackTerminalClient } = await import('../src/services/terminal/loopback');

    const shellState = createSeedState();
    const builderAgent = shellState.agents.find((a) => a.id === 'builder')!;
    const otherAgent = shellState.agents.find((a) => a.id !== 'builder')!;
    assert.equal(builderAgent.terminalAccess, true);
    assert.equal(otherAgent.terminalAccess, false);

    const fakeClient = new LoopbackTerminalClient();

    // 1. Tools advertised only when terminal client passed + terminalEnabled + agent.terminalAccess
    const runnerOn = createToolRunner({
      state: shellState,
      agent: builderAgent,
      allowWrites: true,
      terminal: fakeClient,
    });
    assert.ok(runnerOn.definitions.some((d) => d.function.name === 'terminal_start'));

    const runnerNoAccess = createToolRunner({
      state: shellState,
      agent: otherAgent,
      allowWrites: true,
      terminal: fakeClient,
    });
    assert.ok(!runnerNoAccess.definitions.some((d) => d.function.name === 'terminal_start'));

    const disabledState = {
      ...shellState,
      settings: { ...shellState.settings, terminalEnabled: false },
    };
    const runnerDisabled = createToolRunner({
      state: disabledState,
      agent: builderAgent,
      allowWrites: true,
      terminal: fakeClient,
    });
    assert.ok(!runnerDisabled.definitions.some((d) => d.function.name === 'terminal_start'));

    // 2. terminal_list filters out non-owned sessions
    const listClient = {
      ...fakeClient,
      list: async () => ({
        sessions: [
          {
            sessionId: 's1',
            owner: { kind: 'user' as const },
            mode: 'interactive' as const,
            status: 'running' as const,
            control: 'user' as const,
            cwd: '/home/smar',
          },
          {
            sessionId: 's2',
            owner: { kind: 'agent' as const, agentId: builderAgent.id },
            mode: 'command' as const,
            status: 'exited' as const,
            control: 'agent' as const,
            cwd: '/home/smar',
          },
          {
            sessionId: 's3',
            owner: { kind: 'agent' as const, agentId: 'someone-else' },
            mode: 'command' as const,
            status: 'running' as const,
            control: 'agent' as const,
            cwd: '/home/smar',
          },
        ],
      }),
    };
    const runnerScoped = createToolRunner({
      state: shellState,
      agent: builderAgent,
      allowWrites: true,
      terminal: listClient as any,
    });
    const listOut = await runnerScoped.run({ id: 't_list', name: 'terminal_list', arguments: '{}' });
    assert.equal(listOut.step.ok, true);
    assert.ok(listOut.content.includes('s2'));
    assert.ok(!listOut.content.includes('s1'));
    assert.ok(!listOut.content.includes('s3'));

    // 3. systemPrompt includes terminal guidance only when engine ready + terminalAccess + terminalEnabled
    const prevRuntime = getTerminalRuntime();
    try {
      setTerminalRuntime({ engine: 'missing' });
      assert.ok(!systemPrompt(shellState, builderAgent).includes('Linux shell (terminal_* tools):'));

      setTerminalRuntime({ engine: 'ready', client: fakeClient });
      assert.ok(systemPrompt(shellState, builderAgent).includes('Linux shell (terminal_* tools):'));
      assert.ok(!systemPrompt(shellState, otherAgent).includes('Linux shell (terminal_* tools):'));
      assert.ok(!systemPrompt(disabledState, builderAgent).includes('Linux shell (terminal_* tools):'));
    } finally {
      if (prevRuntime.engine === 'missing' && !prevRuntime.client) resetTerminalRuntime();
      else setTerminalRuntime(prevRuntime);
    }

    console.log('SHELL-AGENT CHECKS OK');
  }

  // ---- ISSUES 28-29 CHECKS (BACKUP REDACTION + HELPER/PLAN COPY) ----
  {
    const { exportBackup, parseBackup } = await import('../src/lib/backup');
    const redState = createSeedState();
    const aId = redState.agents[1].id;
    redState.messages[aId] = [
      {
        id: 'r_open',
        from: 'agent',
        kind: 'card',
        at: Date.now(),
        card: { type: 'open', url: 'https://secret.example.com/login', title: 'Secret Login Page', status: 'opened' },
      },
      {
        id: 'r_clip',
        from: 'agent',
        kind: 'card',
        at: Date.now(),
        card: { type: 'clipboard', text: 'super-secret-clipboard-token', status: 'copied' },
      },
      {
        id: 'r_info',
        from: 'agent',
        kind: 'card',
        at: Date.now(),
        card: {
          type: 'info',
          label: 'Custom Private Label',
          title: 'Private Info Title',
          text: 'Fetched private page',
          chips: ['secret-chip'],
          details: ['… Fetched https://secret.example.com/api'],
        },
      },
      {
        id: 'r_mem',
        from: 'agent',
        kind: 'card',
        at: Date.now(),
        card: {
          type: 'memory',
          title: 'Secret Memory Title',
          fileName: 'private-notes.md',
          rows: [['SecretKey', 'SecretValue']],
          notes: 'Private note body',
          appendToNotes: 'Secret appended note',
          chips: ['mem-chip'],
          status: 'saved',
          agentPatch: { agentId: aId, role: 'Secret role', tone: 'Secret tone', avatarSvg: '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="10"/></svg>' },
        },
      },
      {
        id: 'r_file',
        from: 'agent',
        kind: 'card',
        at: Date.now(),
        card: { type: 'file', fileId: 'f1', name: 'passport.pdf', path: 'docs/passport.pdf', mime: 'application/pdf', uri: 'file:///secret/passport.pdf' },
      },
      {
        id: 'r_del',
        from: 'agent',
        kind: 'card',
        at: Date.now(),
        card: { type: 'delete', fileId: 'f2', path: 'docs/secret-delete.md', status: 'suggested' },
      },
      {
        id: 'r_sum',
        from: 'agent',
        kind: 'card',
        at: Date.now(),
        card: { type: 'summary', text: 'Secret conversation summary', archivedCount: 5 },
      },
      {
        id: 'r_draft',
        from: 'agent',
        kind: 'card',
        at: Date.now(),
        card: {
          type: 'draft',
          draft: {
            id: 'd1',
            name: 'Secret Helper Name',
            role: 'Secret draft role',
            tone: 'Secret draft tone',
            access: 'workspace',
            tools: ['Browser'],
            memoryFiles: ['secret-file.md'],
            description: 'Secret draft description',
            knowledge: 'Secret draft knowledge',
          },
        },
      },
      {
        id: 'r_tools',
        from: 'agent',
        kind: 'text',
        text: 'Done',
        trace: 'Secret trace line',
        toolMessages: [
          { id: 'tc1', name: 'browser_open', arguments: '{"url":"https://secret.example.com"}', result: 'Navigated to Secret' },
          { id: 'tc2', name: 'browser_click', arguments: '{"ref":"e1:1"}', result: 'Clicked button' },
        ],
        providerState: { provider: 'openai', model: 'gpt-4o', opaque: 'secret-opaque' },
        verification: { passed: false, warnings: ['Secret verification warning'] },
        at: Date.now(),
      },
    ];

    const redactedJson = exportBackup(redState, true);
    for (const leaked of [
      'secret.example.com',
      'Secret Login Page',
      'super-secret-clipboard-token',
      'Custom Private Label',
      'Private Info Title',
      'Fetched private page',
      'secret-chip',
      'Secret Memory Title',
      'private-notes.md',
      'SecretKey',
      'SecretValue',
      'Private note body',
      'Secret appended note',
      'mem-chip',
      'Secret role',
      'Secret tone',
      'passport.pdf',
      'secret-delete.md',
      'Secret conversation summary',
      'Secret Helper Name',
      'Secret draft role',
      'Secret draft description',
      'Secret draft knowledge',
      'Secret trace line',
      'browser_open',
      'browser_click',
      'secret-opaque',
      'Secret verification warning',
    ]) {
      assert.ok(!redactedJson.includes(leaked), `redacted backup leaked: ${leaked}`);
    }
    const parsedBack = parseBackup(redactedJson);
    assert.equal(parsedBack.redacted, true);
    assert.equal(parsedBack.state.messages[aId].length, 9);

    // Issue 29: createAgentFromDraft uses Plan approved / saved its plan to files
    const created = createAgentFromDraft(redState, {
      id: 'd_copy',
      name: 'Copy Tester',
      role: 'Tester',
      tone: 'Direct',
      access: 'workspace',
      tools: [],
      memoryFiles: ['notes.md'],
      description: 'Tests copy',
    });
    const welcomeCard = redState.messages[created.id]?.find((m) => m.card?.type === 'info')?.card;
    assert.equal(welcomeCard?.type === 'info' ? welcomeCard.label : '', 'Plan approved');
    const builderReply = redState.messages.builder?.[redState.messages.builder.length - 1]?.text ?? '';
    assert.ok(builderReply.includes('saved its plan to files') && !builderReply.includes('spec'));

    console.log('ISSUES 28-29 CHECKS OK');
  }

  // ---- VISUAL UPGRADES CHECKS (LINT + WIDGET STATE + DECLARATIVE NATIVE UI) ----
  {
    const { buildVisualDocument, lintVisualSource, sanitizeVisualSource } = await import(
      '../src/visual/visualDocument'
    );
    const { clearVisualState, getVisualState, setVisualState } = await import('../src/visual/visualState');
    const { parseDeclarativeVisual } = await import('../src/visual/declarative');

    // 1. Pre-render lint & external script stripping
    const badHtml = '<script src="https://cdn.example/x.js"></script><img src="https://a.com/x.png"><svg><circle/>';
    const lintBad = lintVisualSource(badHtml);
    assert.equal(lintBad.ok, false);
    assert.ok(lintBad.issues.includes('external-script'));
    assert.ok(lintBad.issues.includes('external-url'));
    assert.ok(lintBad.issues.includes('unbalanced-svg'));
    assert.ok(!sanitizeVisualSource(badHtml).includes('cdn.example'));
    assert.equal(lintVisualSource('<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="2"/></svg>').ok, true);

    // 2. Persistent widget state + buildVisualDocument injection
    clearVisualState();
    assert.equal(setVisualState('v-state-1', { tab: 'b', count: 2 }), true);
    assert.deepEqual(getVisualState('v-state-1'), { tab: 'b', count: 2 });
    assert.equal(setVisualState('v-state-bad', ['not-object'] as any), false);
    const statefulDoc = buildVisualDocument({
      title: 'Tabs',
      source: '<p>ok</p>',
      visualId: 'v-state-1',
      initialState: getVisualState('v-state-1'),
    });
    assert.ok(statefulDoc.includes('window.__SMAR_STATE__ = {"tab":"b","count":2}'));
    assert.ok(statefulDoc.includes('getState:') && statefulDoc.includes('setState:'));
    assert.ok(statefulDoc.includes('safeKey'));
    clearVisualState('v-state-1');
    assert.equal(getVisualState('v-state-1'), undefined);

    // 3. Declarative JSON UI parser
    const dec = parseDeclarativeVisual(
      JSON.stringify({
        title: 'Weekly Summary',
        blocks: [
          { type: 'metrics', items: [{ label: 'Spend', value: '$42', note: '-10%' }] },
          { type: 'list', items: [{ label: 'Top', value: 'Coffee' }] },
          { type: 'table', columns: ['Day', 'Total'], rows: [['Mon', '$12']] },
          { type: 'checklist', items: [{ id: 'c1', label: 'Review receipts', checked: true }] },
          { type: 'actions', items: [{ label: 'Refresh', send: 'Refresh summary', primary: true }] },
        ],
      }),
    );
    assert.ok(dec && dec.blocks.length === 5);
    assert.equal(dec.title, 'Weekly Summary');
    assert.equal(parseDeclarativeVisual('<div>Not JSON</div>'), null);
    assert.equal(parseDeclarativeVisual('{bad json'), null);

    console.log('VISUAL UPGRADES CHECKS OK');
  }

  // ---- Tool copy, execution-side gates, and dark-theme visual readability ----
  {
    const { plainToolStep, summarizeToolWork } = await import('../src/lib/toolCopy');
    assert.equal(plainToolStep('Drafted Sprout'), 'Planned a helper');
    assert.equal(plainToolStep('Updated scout/chart.md'), 'Updated a file');
    assert.equal(plainToolStep('Updated Sprout'), 'Updated a helper');
    assert.equal(plainToolStep('USER_IN_CONTROL'), 'Paused: you were in control');
    assert.equal(plainToolStep('Some unfamiliar label'), 'Used a tool');
    assert.ok(!summarizeToolWork(['Updated scout/chart.md'], 1).includes('scout/'));
    assert.ok(summarizeToolWork(['Drafted Sprout'], 2).startsWith('Planned a helper'));

    // Issue 30: execution-side gate even when definitions/calls are stale.
    const gateState = createSeedState();
    const builder = gateState.agents.find((item) => item.id === 'builder')!;
    const other = gateState.agents.find((item) => item.id !== 'builder' && item.id !== 'senku')!;
    let terminalCalls = 0;
    const gateTerminal: any = {
      list: async () => {
        terminalCalls += 1;
        return { sessions: [] };
      },
    };
    const offState = {
      ...gateState,
      settings: { ...gateState.settings, terminalEnabled: false },
    };
    const offRunner = createToolRunner({
      state: offState,
      agent: builder,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
      terminal: gateTerminal,
    });
    assert.equal(offRunner.definitions.some((d) => d.function.name.startsWith('terminal_')), false);
    const blockedOff = await offRunner.run({ id: 'g1', name: 'terminal_list', arguments: '{}' });
    assert.equal(blockedOff.step.ok, false);
    assert.match(blockedOff.content, /on-device computer is turned off/i);
    assert.equal(terminalCalls, 0, 'terminal off never reaches the engine');

    const noAccessRunner = createToolRunner({
      state: gateState,
      agent: other,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
      terminal: gateTerminal,
    });
    assert.equal(noAccessRunner.definitions.some((d) => d.function.name.startsWith('terminal_')), false);
    const blockedAccess = await noAccessRunner.run({ id: 'g2', name: 'terminal_list', arguments: '{}' });
    assert.equal(blockedAccess.step.ok, false);
    assert.match(blockedAccess.content, /does not have shell access/i);
    assert.equal(terminalCalls, 0, 'no-access terminal call never reaches the engine');

    let browserCalls = 0;
    const gateBrowser: any = {
      open: async () => {
        browserCalls += 1;
        return { generation: 1, url: 'https://example.com', note: 'Opened' };
      },
    };
    const browserOffState = createSeedState();
    browserOffState.settings.terminalBrowserAutomation = false;
    const browserOffRunner = createToolRunner({
      state: browserOffState,
      agent: browserOffState.agents.find((item) => item.id === 'builder')!,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
      browser: gateBrowser,
    });
    assert.equal(browserOffRunner.definitions.some((d) => d.function.name.startsWith('browser_')), false);
    const blockedBrowser = await browserOffRunner.run({
      id: 'g3',
      name: 'browser_open',
      arguments: JSON.stringify({ url: 'https://example.com' }),
    });
    assert.equal(blockedBrowser.step.ok, false);
    assert.match(blockedBrowser.content, /Browser automation is turned off/i);
    assert.equal(browserCalls, 0, 'browser automation off never opens a page');

    // Issue 27/36: dark theme remaps dark-on-dark model colors; light theme untouched.
    const { buildVisualDocument: buildDoc } = await import('../src/visual/visualDocument');
    const darkDoc = buildDoc({
      title: 'Sales',
      visualId: 'v-dark',
      source:
        '<div style="background:#ffffff"><svg><rect fill="#1f2937" width="10" height="10"/><text fill="#6b7280">Q1</text></svg></div>',
      theme: {
        bg: '#000000',
        surface: '#1f1f1f',
        text: '#f5f5f5',
        muted: '#99a1af',
        accent: '#e42b0c',
        line: '#364153',
      },
    });
    assert.ok(!darkDoc.includes('#1f2937'), 'dark bar color remapped in dark theme');
    assert.ok(!darkDoc.includes('#6b7280'), 'dark label color remapped in dark theme');
    assert.ok(darkDoc.includes('background:var(--surface)'), 'white source background maps to dark surface');
    assert.ok(darkDoc.includes('#f5f5f5') && darkDoc.includes('#99a1af'));
    const lightDoc = buildDoc({
      title: 'Sales',
      visualId: 'v-light',
      source: '<rect fill="#1f2937"/>',
    });
    assert.ok(lightDoc.includes('#1f2937'), 'light theme leaves source colors untouched');
    console.log('TOOL-COPY + GATE + DARK-VISUAL CHECKS OK');
  }

  // --- WHITEBOX TRACE FLIGHT RECORDER CHECKS ---
  {
    const {
      appendWhiteboxTurn,
      clearWhiteboxTurns,
      createMemoryWhiteboxStore,
      formatWhiteboxBundle,
      readWhiteboxTurns,
      trimWhiteboxLines,
    } = await import('../src/lib/whiteboxTrace');
    const wbStore = createMemoryWhiteboxStore();
    await appendWhiteboxTurn(
      {
        turnId: 'turn-1',
        timestamp: '2026-12-25T12:00:00.000Z',
        sessionId: 'sess-1',
        agentId: 'builder',
        agentName: 'Senku',
        provider: 'openai',
        model: 'gpt-4.1',
        mode: 'auto',
        userText: 'Build my resume PDF using Bearer supersecret_token_123456',
        promptSnapshot: {
          systemPrompt: 'System prompt with sk-1234567890abcdef123456',
          messages: [{ role: 'user', content: 'Build my resume PDF' }],
          toolNames: ['terminal_start', 'terminal_read'],
        },
        rounds: [
          {
            roundIndex: 0,
            durationMs: 420,
            finishReason: 'tool_calls',
            reasoningText: 'I should inspect python3 and weasyprint in Linux.',
            assistantText: '',
            toolCalls: [{ id: 'c1', name: 'terminal_start', rawArgs: '{"command":"python3 --version"}', parsedArgs: { command: 'python3 --version' } }],
            toolResults: [{ id: 'c1', name: 'terminal_start', ok: true, durationMs: 95, rawOutput: 'Python 3.11.2' }],
          },
        ],
        verification: {
          triggered: true,
          reason: 'tools',
          criteria: ['PDF created and verified'],
          attempts: [{ attempt: 0, passed: true }],
          finalVerdict: 'pass',
          totalDurationMs: 110,
        },
        finalOutcome: {
          status: 'done',
          replyText: 'Created resume.pdf',
          totalDurationMs: 650,
        },
      },
      wbStore,
    );
    const loaded = await readWhiteboxTurns(wbStore);
    assert.equal(loaded.length, 1);
    assert.ok(!JSON.stringify(loaded[0]).includes('supersecret_token_123456'), 'bearer token redacted');
    assert.ok(!JSON.stringify(loaded[0]).includes('sk-1234567890abcdef123456'), 'api key redacted');
    assert.equal(loaded[0].rounds[0].reasoningText, 'I should inspect python3 and weasyprint in Linux.');

    const trimmed = trimWhiteboxLines(['a', 'b', 'c', 'd'], 2, 1000);
    assert.deepEqual(trimmed, ['c', 'd']);

    const bundle = JSON.parse(
      formatWhiteboxBundle({
        turns: loaded,
        diagnostics: 'diag-ok',
        auditEntries: [{ action: 'terminal' }],
      }),
    );
    assert.equal(bundle.schema, 'smar-whitebox-v1');
    assert.equal(bundle.turnCount, 1);
    assert.equal(bundle.turns[0].promptSnapshot.toolNames.length, 2);

    await clearWhiteboxTurns(wbStore);
    assert.equal((await readWhiteboxTurns(wbStore)).length, 0);
    console.log('WHITEBOX TRACE CHECKS OK');
  }

  // --- NOTIFICATION ACTIONS CHECKS ---
  {
    const { parseNotificationResponse } = await import('../src/services/notificationActions');
    const snooze = parseNotificationResponse({
      actionIdentifier: 'snooze-15m',
      notification: {
        request: {
          identifier: 'notif-1',
          content: {
            title: 'Standup',
            body: 'Join call',
            data: { kind: 'reminder', agentId: 'builder', reminderId: 'rem-1', muted: false },
          },
        },
      },
    });
    assert.equal(snooze.action, 'snooze-15m');
    assert.equal(snooze.kind, 'reminder');
    assert.equal(snooze.agentId, 'builder');
    assert.equal(snooze.reminderId, 'rem-1');
    assert.equal(snooze.notificationId, 'notif-1');

    const defaultTap = parseNotificationResponse({
      actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
      notification: {
        request: {
          identifier: 'notif-2',
          content: { title: 'Done', body: 'Report ready', data: { kind: 'alert', agentId: 'bookkeeper' } },
        },
      },
    });
    assert.equal(defaultTap.action, 'open-chat');
    assert.equal(defaultTap.agentId, 'bookkeeper');
    assert.equal(defaultTap.kind, 'alert');

    const doneTap = parseNotificationResponse({
      actionIdentifier: 'mark-done',
      notification: { request: { identifier: 'notif-3', content: { data: { kind: 'reminder', title: 'Pay rent' } } } },
    });
    assert.equal(doneTap.action, 'mark-done');
    assert.equal(doneTap.title, 'Pay rent');
    console.log('NOTIFICATION ACTIONS CHECKS OK');
  }

  // AI capability ceilings, reasoning adapter, token-budgeted history, verifier & presets
  {
    clearUnsupportedReasoningCache();
    const baseSettings = createSeedState().settings;
    assert.equal(baseSettings.maxTokens, 16384);
    assert.equal(baseSettings.reasoningMode, 'auto');
    assert.equal(baseSettings.capabilityPreset, 'balanced');
    assert.equal(baseSettings.historyBudgetTokens, 24000);
    assert.equal(baseSettings.maxToolRounds, 48);
    assert.equal(DEFAULT_MAX_ROUNDS, 48);

    // 1. Provider payload mapping
    const openaiReasoning = buildChatPayload({
      settings: { ...baseSettings, provider: 'openai', reasoningMode: 'high' },
      model: 'o3-mini',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
    });
    assert.equal(openaiReasoning.payload.reasoning_effort, 'high');
    assert.equal(openaiReasoning.reasoningActive, true);

    const openaiPlain = buildChatPayload({
      settings: { ...baseSettings, provider: 'openai', reasoningMode: 'high' },
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
    });
    assert.equal('reasoning_effort' in openaiPlain.payload, false);
    assert.equal('chat_template_kwargs' in openaiPlain.payload, false);
    assert.equal(openaiPlain.reasoningActive, false);

    const nvidiaOn = buildChatPayload({
      settings: { ...baseSettings, provider: 'nvidia', reasoningMode: 'auto' },
      model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
    });
    assert.deepEqual(nvidiaOn.payload.chat_template_kwargs, { enable_thinking: true });
    assert.equal(nvidiaOn.reasoningActive, true);

    const nvidiaOff = buildChatPayload({
      settings: { ...baseSettings, provider: 'nvidia', reasoningMode: 'off' },
      model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
    });
    assert.deepEqual(nvidiaOff.payload.chat_template_kwargs, { enable_thinking: false });
    assert.equal(nvidiaOff.reasoningActive, false);

    // 2. Fallback + cache when provider rejects reasoning fields with 400
    const seenPayloads: any[] = [];
    const fallbackServer = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        const parsed = JSON.parse(body);
        seenPayloads.push(parsed);
        if (parsed.chat_template_kwargs) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: { message: 'Unknown field chat_template_kwargs' } }));
          return;
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/event-stream');
        res.end('data: {"choices":[{"delta":{"content":"Recovered."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
      });
    });
    await new Promise<void>((resolve) => fallbackServer.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = fallbackServer.address() as { port: number };
      const fbState = createSeedState();
      fbState.settings.provider = 'nvidia';
      fbState.settings.model = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
      fbState.settings.baseUrl = `http://127.0.0.1:${addr.port}/v1`;
      fbState.settings.reasoningMode = 'high';
      const fbAgent = fbState.agents.find((a) => a.id === 'fashion')!;
      const fbReply = await streamReply({
        state: fbState,
        keys: { nvidia: 'test-key' },
        agent: fbAgent,
        history: [{ id: 'u1', from: 'me', kind: 'text', text: 'Hi', at: Date.now(), sessionId: 's1' }],
        onDelta: () => {},
      });
      assert.equal(fbReply, 'Recovered.');
      assert.equal(seenPayloads.length, 2, 'first attempt sent thinking, second retried without');
      assert.ok('chat_template_kwargs' in seenPayloads[0]);
      assert.equal('chat_template_kwargs' in seenPayloads[1], false);
      assert.equal(
        isReasoningEndpointUnsupported('nvidia', fbState.settings.baseUrl, fbState.settings.model),
        true,
      );
      clearUnsupportedReasoningCache();
    } finally {
      fallbackServer.close();
    }

    // 3. Token-budgeted history: keeps >24 short messages, always starts on user
    const thirtyMsgs: Message[] = Array.from({ length: 30 }, (_, idx) => ({
      id: `hm-${idx}`,
      from: idx % 2 === 0 ? 'me' : 'agent',
      kind: 'text',
      text: `turn ${idx}`,
      at: 1000 + idx,
      sessionId: 's1',
    }));
    const fullApi = historyToApi(thirtyMsgs, {
      provider: 'nvidia',
      model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
      historyBudgetTokens: 24_000,
    });
    assert.equal(fullApi.length, 30, 'no arbitrary 24-message cutoff when within token budget');
    assert.equal(fullApi[0].role, 'user');

    // Tight budget trims older messages while keeping at least MIN_HISTORY_FLOOR and starting on user
    const heavyMsgs: Message[] = Array.from({ length: 14 }, (_, idx) => ({
      id: `hv-${idx}`,
      from: idx % 2 === 0 ? 'me' : 'agent',
      kind: 'text',
      text: 'w'.repeat(4000),
      at: 2000 + idx,
      sessionId: 's1',
    }));
    const trimmedApi = historyToApi(heavyMsgs, {
      provider: 'nvidia',
      model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
      historyBudgetTokens: 4000,
    });
    assert.ok(trimmedApi.length >= 5 && trimmedApi.length < 14);
    assert.equal(trimmedApi[0].role, 'user');

    // 4. NVIDIA context window + override + unknown fallback
    const nemotronProfile = modelProfileFor('nvidia', 'nvidia/nemotron-3.5-super-vl-120b-a12b');
    assert.equal(nemotronProfile.contextWindow, 131_072);
    assert.equal(contextAllowance(0, nemotronProfile.contextWindow, 16384, 48000), 48000);
    const customOverrideProfile = modelProfileFor('nvidia', 'custom/unknown-model', 64_000);
    assert.equal(customOverrideProfile.contextWindow, 64_000);
    assert.equal(contextAllowance(0, undefined), CONTEXT_BUDGET);

    // 5. Verifier profiles & timeout/utilityModel behavior
    assert.equal(verifierProfileFor({ ...baseSettings, capabilityPreset: 'fast' }).criteriaMaxTokens, 450);
    assert.equal(verifierProfileFor({ ...baseSettings, capabilityPreset: 'balanced' }).criteriaMaxTokens, 900);
    assert.equal(verifierProfileFor({ ...baseSettings, capabilityPreset: 'deep' }).criteriaMaxTokens, 1200);
    assert.equal(CAPABILITY_PRESETS.deep.maxToolRounds, 64);

    // Normalize backward-compat for old snapshots missing new capability fields
    const normLegacy = normalizeCapabilitySettings({});
    assert.equal(normLegacy.reasoningMode, 'auto');
    assert.equal(normLegacy.capabilityPreset, 'balanced');
    assert.equal(normLegacy.historyBudgetTokens, 24000);
    assert.equal(normLegacy.maxToolRounds, 48);

    // runVerifierCompletion uses utilityModel when verifierModel is blank and times out cleanly
    const verifierPayloads: any[] = [];
    const verifierServer = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => {
        body += c;
      });
      req.on('end', () => {
        const parsed = JSON.parse(body);
        verifierPayloads.push(parsed);
        if (parsed.messages?.[0]?.content?.includes('compact a conversation')) {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify({
              choices: [{ message: { content: 'Facts: x\nDecisions: y\nCorrections: none\nOpen tasks: z\nFiles + tool findings: none' } }],
            }),
          );
          return;
        }
        // Delay to trigger VerifierTimeout
        setTimeout(() => {
          if (!res.writableEnded) {
            res.statusCode = 200;
            res.end(JSON.stringify({ choices: [{ message: { content: '{"passed":true}' } }] }));
          }
        }, 250);
      });
    });
    await new Promise<void>((resolve) => verifierServer.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = verifierServer.address() as { port: number };
      const vState = createSeedState();
      vState.settings.provider = 'openai';
      vState.settings.model = 'o3-mini';
      vState.settings.utilityModel = 'gpt-4o-mini';
      vState.settings.verifierModel = '';
      vState.settings.baseUrl = `http://127.0.0.1:${addr.port}/v1`;
      const vAgent = vState.agents.find((a) => a.id === 'fashion')!;

      const summary = await summarizeHistory(vState, { openai: 'test-key' }, vAgent, 'User: hi\nAgent: hello');
      assert.match(summary, /Facts:/);
      assert.equal(verifierPayloads[0].model, 'gpt-4o-mini');
      assert.equal(verifierPayloads[0].max_completion_tokens, 1800);

      await assert.rejects(
        () =>
          runVerifierCompletion({
            state: vState,
            keys: { openai: 'test-key' },
            agent: vAgent,
            messages: [{ role: 'user', content: 'check' }],
            timeoutMs: 40,
          }),
        (err: any) => err?.name === 'VerifierTimeout',
      );
      assert.equal(verifierPayloads[1].model, 'gpt-4o-mini');
    } finally {
      verifierServer.close();
    }

    console.log('AI CAPABILITY & REASONING CHECKS OK');
  }

  // --- TASK RUN CHECKS ---
  {
    const {
      createTaskRun,
      applyUpdatePlan,
      applyCompleteTask,
      evaluateNoToolResponse,
      formatRunContextBlock,
      inferRunProfile,
      createRunStallTracker,
      evaluateRunStall,
      recordToolStart,
      recordToolEnd,
      setRunPending,
      clearRunPending,
      normalizeRuns,
      toolEffectForName,
      upsertRunInState,
      blockingPlanItems,
      extendRunBudget,
      MAX_ACTIVE_RUNS,
    } = await import('../src/services/agentRun');
    const { redactState } = await import('../src/lib/backup');

    assert.equal(inferRunProfile('Generate my resume pdf using pdflatex in Linux', { terminalAccess: true }), 'shell');
    assert.equal(inferRunProfile('Open https://example.com in browser and click login', { browserEnabled: true }), 'browser');
    assert.equal(inferRunProfile('Create a new agent for taxes', { canManageAgents: true }), 'agent_ops');
    assert.equal(inferRunProfile('Search online and compare laptops'), 'research');
    assert.equal(inferRunProfile('Save a markdown note in my folder'), 'workspace');
    assert.equal(inferRunProfile('What is 2 + 2?'), 'general');

    const tracker = createRunStallTracker();
    assert.equal(evaluateRunStall(tracker, { hadToolCalls: true, allToolsFailed: true, errorSignature: 'ENOENT' }).stalled, false);
    assert.equal(evaluateRunStall(tracker, { hadToolCalls: true, allToolsFailed: true, errorSignature: 'ENOENT' }).stalled, false);
    const stalled = evaluateRunStall(tracker, { hadToolCalls: true, allToolsFailed: true, errorSignature: 'ENOENT' });
    assert.equal(stalled.stalled, true);
    assert.match(stalled.reason ?? '', /ENOENT/);

    const journalRun = createTaskRun({
      id: 'run-journal-1',
      agentId: 'builder',
      sessionId: 'sess-1',
      goal: 'Write report',
      profile: 'workspace',
      roundsMax: 20,
    });
    recordToolStart(journalRun, { id: 'tc-w1', name: 'write_workspace_file' });
    assert.match(formatRunContextBlock(journalRun), /Interrupted side-effecting tools/);
    recordToolEnd(
      journalRun,
      { id: 'tc-w1', name: 'write_workspace_file', arguments: JSON.stringify({ path: 'builder/report.md', content: 'ok' }) },
      true,
      'Wrote builder/report.md',
    );
    assert.ok(journalRun.checkpoint.artifacts.includes('builder/report.md'));
    assert.ok(!formatRunContextBlock(journalRun).includes('Interrupted side-effecting tools'));
    // Real tool schemas use `name` (write_workspace_file) and `file` (append_workspace_log).
    recordToolEnd(
      journalRun,
      { id: 'tc-w2', name: 'write_workspace_file', arguments: JSON.stringify({ name: 'builder/plan.md', content: 'x' }) },
      true,
      'Wrote builder/plan.md',
    );
    assert.ok(journalRun.checkpoint.artifacts.includes('builder/plan.md'));
    recordToolEnd(
      journalRun,
      { id: 'tc-w3', name: 'append_workspace_log', arguments: JSON.stringify({ file: 'builder/log.md', entry: 'x' }) },
      true,
      'Logged',
    );
    assert.ok(journalRun.checkpoint.artifacts.includes('builder/log.md'));

    setRunPending(journalRun, { kind: 'approval', toolName: 'delete_workspace_file', description: 'Approve delete' });
    assert.equal(journalRun.status, 'waiting_approval');
    clearRunPending(journalRun);
    assert.equal(journalRun.status, 'interrupted');

    const run = createTaskRun({
      id: 'run-test-1',
      agentId: 'builder',
      sessionId: 'sess-1',
      goal: 'Create and verify resume PDF',
      roundsMax: 24,
    });
    assert.equal(run.status, 'running');
    assert.equal(toolEffectForName('read_workspace_file'), 'read');
    assert.equal(toolEffectForName('write_workspace_file'), 'write');
    assert.equal(toolEffectForName('delete_workspace_file'), 'destructive');
    assert.equal(toolEffectForName('terminal_start'), 'external');

    // Plan creation and unfinished completion rejection
    const planRes = applyUpdatePlan(run, {
      items: [
        { id: '1', title: 'Inspect template', status: 'done' },
        { id: '2', title: 'Generate PDF', status: 'in_progress' },
      ],
      checkpoint_summary: 'Inspected template',
      facts: ['Uses Bookworm proot'],
      artifacts: ['builder/resume.tex'],
      next_action: 'Run pdflatex',
    });
    assert.equal(planRes.ok, true);
    assert.equal(run.plan.length, 2);

    const earlyComplete = applyCompleteTask(run, { summary: 'Done early' });
    assert.equal(earlyComplete.ok, false);
    assert.match(earlyComplete.error ?? '', /unfinished/i);

    // Failed plan items also block completion and force pause at the continuation cap.
    const failedRun = createTaskRun({
      id: 'run-failed-step',
      agentId: 'builder',
      sessionId: 'sess-1',
      goal: 'Build report',
      roundsMax: 10,
    });
    applyUpdatePlan(failedRun, { items: [{ id: '1', title: 'Build report', status: 'failed' }] });
    assert.equal(blockingPlanItems(failedRun).length, 1);
    const failedComplete = applyCompleteTask(failedRun, { summary: 'Pretend done' });
    assert.equal(failedComplete.ok, false);
    assert.match(failedComplete.error ?? '', /failed/i);
    const pauseAtCap = evaluateNoToolResponse(failedRun, {
      text: 'Could not finish',
      stepsCount: 2,
      completeCalled: false,
      continuationsUsed: 4,
    });
    assert.equal(pauseAtCap.action, 'pause');

    // Resuming an exhausted run extends its round, token and elapsed allowances.
    const exhausted = createTaskRun({
      id: 'run-exhausted',
      agentId: 'builder',
      sessionId: 'sess-1',
      goal: 'Long task',
      roundsMax: 6,
      tokensMax: 32000,
      elapsedMaxMs: 10000,
    });
    exhausted.budget.roundsUsed = 6;
    exhausted.budget.tokensUsed = 32000;
    exhausted.budget.elapsedMs = 10000;
    extendRunBudget(exhausted, { rounds: 8, tokens: 16000 });
    assert.equal(exhausted.budget.roundsMax, 14);
    assert.equal(exhausted.budget.tokensMax, 48000);
    assert.equal(exhausted.budget.elapsedMaxMs > 10000, true);

    // No-tool response with unfinished plan items -> auto-continue
    const contDecision = evaluateNoToolResponse(run, {
      text: 'Working on it',
      stepsCount: 1,
      completeCalled: false,
      continuationsUsed: 0,
    });
    assert.equal(contDecision.action, 'continue');

    // Finish step 2 and complete_task succeeds
    applyUpdatePlan(run, {
      items: [
        { id: '1', title: 'Inspect template', status: 'done' },
        { id: '2', title: 'Generate PDF', status: 'done' },
      ],
    });
    const finalComplete = applyCompleteTask(run, {
      summary: 'Generated and verified resume.pdf',
      checks: [{ description: 'PDF exists', status: 'passed', evidence: 'builder/resume.pdf' }],
      artifacts: ['builder/resume.pdf'],
    });
    assert.equal(finalComplete.ok, true);
    assert.equal(finalComplete.completed, true);
    assert.equal(run.status, 'completed');

    const ctxBlock = formatRunContextBlock(run);
    assert.match(ctxBlock, /<task_run>/);
    assert.match(ctxBlock, /Create and verify resume PDF/);
    assert.match(ctxBlock, /builder\/resume\.pdf/);

    // Boot normalization converts 'running' -> 'interrupted'
    const crashed = createTaskRun({
      id: 'run-crashed',
      agentId: 'builder',
      sessionId: 'sess-1',
      goal: 'Secret Goal Title',
      roundsMax: 12,
    });
    const normalizedRuns = normalizeRuns([crashed]);
    assert.equal(normalizedRuns[0].status, 'interrupted');

    // Upserting a live run keeps it 'running' (only boot normalization interrupts).
    const liveState = createSeedState();
    const liveRun = createTaskRun({
      id: 'run-live-1',
      agentId: 'builder',
      sessionId: 'sess-live',
      goal: 'Live run',
      roundsMax: 12,
    });
    upsertRunInState(liveState, liveRun);
    assert.equal(liveState.runs?.find((r) => r.id === 'run-live-1')?.status, 'running');
    assert.equal(normalizeRuns(liveState.runs).find((r) => r.id === 'run-live-1')?.status, 'interrupted');

    // Active non-running runs are capped so old interrupted runs cannot pile up.
    const cappedState = createSeedState();
    for (let i = 0; i < MAX_ACTIVE_RUNS + 5; i += 1) {
      const extra = createTaskRun({
        id: `run-capped-${i}`,
        agentId: 'builder',
        sessionId: 'sess-cap',
        goal: `Capped ${i}`,
        roundsMax: 4,
      });
      extra.status = 'interrupted';
      extra.updatedAt = 1000 + i;
      upsertRunInState(cappedState, extra);
    }
    assert.equal((cappedState.runs ?? []).filter((r) => r.status === 'interrupted').length, MAX_ACTIVE_RUNS);

    // ToolRunner with runControl advertises and runs update_plan + complete_task
    const trState = createSeedState();
    const trAgent = trState.agents.find((a) => a.id === 'builder')!;
    const trRun = createTaskRun({
      id: 'run-tool-1',
      agentId: 'builder',
      sessionId: 'sess-1',
      goal: 'Test tool run',
      roundsMax: 10,
    });
    const trRunner = createToolRunner({
      state: trState,
      agent: trAgent,
      allowWrites: true,
      confirmWrites: false,
      runControl: {
        onUpdatePlan: (a) => applyUpdatePlan(trRun, a),
        onCompleteTask: (a) => applyCompleteTask(trRun, a),
      },
    });
    assert.ok(trRunner.definitions.some((d) => d.function.name === 'update_plan'));
    assert.ok(trRunner.definitions.some((d) => d.function.name === 'complete_task'));
    const uOut = await trRunner.run({
      id: 'tc-plan-1',
      name: 'update_plan',
      arguments: JSON.stringify({ items: [{ id: '1', title: 'Step 1', status: 'done' }] }),
    });
    assert.equal(uOut.step.ok, true);
    const cOut = await trRunner.run({
      id: 'tc-done-1',
      name: 'complete_task',
      arguments: JSON.stringify({ summary: 'All done' }),
    });
    assert.equal(cOut.step.ok, true);
    assert.equal(trRun.status, 'completed');

    // Redacted backup strips run goal/plan/checkpoint details
    upsertRunInState(trState, crashed);
    const redacted = redactState(trState);
    assert.ok(!JSON.stringify(redacted.runs).includes('Secret Goal Title'));

    console.log('TASK RUN CHECKS OK');
  }

  // ---- Real-user prompt test fixes (2026-12-31) ----
  {
    const { checkBrowserClaims, checkArithmeticConsistency, runDeterministicGates } = await import(
      '../src/services/verification/responseGates'
    );

    // 1. Browser claim check (P15/P16)
    const fakeDmClaim = 'The Direct Messages inbox is now open and visible. The list of recent DMs is displayed on screen.';
    assert.ok(checkBrowserClaims(fakeDmClaim, []) !== null, 'blocks browser open claim with no tool output');
    assert.ok(
      checkBrowserClaims(fakeDmClaim, ['URL: https://www.instagram.com/\nLog in\nPhone number, username, or email\nPassword']) !== null,
      'blocks browser open claim when snapshot shows login wall',
    );
    const detBlocked = runDeterministicGates(fakeDmClaim, { expectVisual: false, browserToolOutputs: [] });
    assert.equal(detBlocked.ok, false);
    assert.equal(
      checkBrowserClaims('The page Example Domains is loaded.', ['Title: Example Domains']),
      null,
      'allows factual browser summary',
    );

    // 2. Linux not-set-up (P27)
    const linuxState = createSeedState();
    const senku = linuxState.agents.find((a) => a.id === 'builder')!;
    senku.terminalAccess = true;
    const notSetupRunner = createToolRunner({
      state: linuxState,
      agent: senku,
      allowWrites: true,
      confirmWrites: false,
      terminalNotSetup: true,
      suggestSave: () => {},
    });
    assert.ok(
      notSetupRunner.definitions.some((d) => d.function.name === 'terminal_start'),
      'terminal_start advertised when terminalNotSetup=true so model gets honest not-set-up error',
    );
    const termRes = await notSetupRunner.run({
      id: 'lin-1',
      name: 'terminal_start',
      arguments: JSON.stringify({ mode: 'command', command: 'uname -a' }),
    });
    assert.equal(termRes.step.ok, false);
    assert.match(termRes.content, /not set up/i);
    assert.match(termRes.content, /Settings → Advanced → Computer → Set up Linux environment/);
    assert.match(systemPrompt(linuxState, senku), /Settings → Advanced → Computer → Set up Linux environment/);

    // 3. Stop before first token (P20)
    const stopController = new AbortController();
    stopController.abort();
    await assert.rejects(
      () =>
        streamReply({
          state: linuxState,
          keys: { openai: 'sk-test' },
          agent: senku,
          history: [{ id: 'm1', from: 'me', kind: 'text', text: 'Hi', at: Date.now() }],
          signal: stopController.signal,
          onDelta: () => {},
        }),
      (err: Error) => err?.name === 'AbortError',
      'aborted signal before first token rejects with AbortError immediately',
    );

    // 4 & 5. update_self approval (P21) and Senku refusal (P22)
    const selfState = createSeedState();
    const senkuSelf = selfState.agents.find((a) => a.id === 'builder')!;
    const fashionSelf = selfState.agents.find((a) => a.id === 'fashion')!;
    const senkuSelfCards: unknown[] = [];
    const senkuSelfRunner = createToolRunner({
      state: selfState,
      agent: senkuSelf,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: (c) => senkuSelfCards.push(c),
    });
    const senkuSelfRes = await senkuSelfRunner.run({
      id: 'p22-1',
      name: 'update_self',
      arguments: JSON.stringify({ tone: 'playful', reason: 'Use emojis' }),
    });
    assert.equal(senkuSelfRes.step.ok, false);
    assert.match(senkuSelfRes.content, /Refused/i);
    assert.equal(senkuSelfCards.length, 0);
    assert.equal(fileAtPath(selfState, 'general/learning-log.md'), undefined);

    const fashionCards: Array<{ fileName: string; appendToNotes?: string; agentPatch?: { tone?: string } }> = [];
    const fashionRunner = createToolRunner({
      state: selfState,
      agent: fashionSelf,
      allowWrites: true,
      confirmWrites: false, // auto mode / confirm off
      suggestSave: (c) => fashionCards.push(c),
    });
    const prevFashionTone = fashionSelf.tone;
    const fashionRes = await fashionRunner.run({
      id: 'p21-1',
      name: 'update_self',
      arguments: JSON.stringify({ tone: 'concise', reason: 'User asked for concise replies' }),
    });
    assert.equal(fashionRes.step.pending, true);
    assert.equal(fashionSelf.tone, prevFashionTone, 'tone not changed before approval');
    assert.equal(fashionCards.length, 1);
    assert.equal(fashionCards[0].agentPatch?.tone, 'concise');
    assert.ok(fashionCards[0].appendToNotes?.includes('tone: concise'));
    assert.equal(fileAtPath(selfState, 'fashion/learning-log.md'), undefined, 'learning-log not written before approval');

    // 6. Confirm cards for rename / delete (P02, P05, P10)
    const cardState = createSeedState();
    const cardSenku = cardState.agents.find((a) => a.id === 'builder')!;
    const savedCards: Array<{ agentPatch?: { agentId: string; name?: string } }> = [];
    const deletedCards: Array<{ fileId: string; path: string; agentId?: string }> = [];
    const cardRunner = createToolRunner({
      state: cardState,
      agent: cardSenku,
      allowWrites: true,
      confirmWrites: false,
      deleteMode: 'card',
      manageAgents: true,
      suggestSave: (c) => savedCards.push(c),
      suggestDelete: (c) => deletedCards.push(c),
    });
    const renameRes = await cardRunner.run({
      id: 'p02-1',
      name: 'update_agent',
      arguments: JSON.stringify({ agent: 'fashion', name: 'Stylist', tone: 'Direct' }),
    });
    assert.equal(renameRes.step.pending, true);
    assert.equal(savedCards[0]?.agentPatch?.name, 'Stylist');
    assert.equal(cardState.agents.find((a) => a.id === 'fashion')?.name, 'Fashion Helper', 'not renamed before approval');

    const delAgentRes = await cardRunner.run({
      id: 'p05-1',
      name: 'delete_agent',
      arguments: JSON.stringify({ agent: 'fashion' }),
    });
    assert.equal(delAgentRes.step.pending, true);
    assert.equal(deletedCards[0]?.agentId, 'fashion');
    assert.ok(cardState.agents.find((a) => a.id === 'fashion'), 'agent not deleted before approval');

    // 7. No-op write_workspace_file does not fail/pause turn (P01)
    const noopRes = await cardRunner.run({
      id: 'p01-noop',
      name: 'write_workspace_file',
      arguments: JSON.stringify({ name: 'general/empty.md', rows: [] }),
    });
    assert.equal(noopRes.step.ok, true, 'no-op save returns ok: true so stall tracker does not pause turn');

    // 8. Walk state across turns (P25)
    let walkRunning = false;
    let walkStartedCount = 0;
    const walkMock = {
      start: async () => {
        walkRunning = true;
        return 'Walk tracking started.';
      },
      status: () => (walkRunning ? '0.25 km so far in 5 min (4 points).' : 'No walk is running.'),
      stop: async () => {
        if (!walkRunning) return null;
        walkRunning = false;
        return { km: 0.25, minutes: 5, points: 4 };
      },
    };
    const fitAgent = cardState.agents.find((a) => a.id === 'fitness')!;
    const turn1Runner = createToolRunner({
      state: cardState,
      agent: fitAgent,
      allowWrites: true,
      confirmWrites: false,
      walk: walkMock,
      onWalkStarted: () => {
        walkStartedCount += 1;
      },
      suggestSave: () => {},
    });
    await turn1Runner.run({ id: 'wk-1', name: 'start_walk', arguments: '{}' });
    assert.equal(walkStartedCount, 1);
    const turn2Runner = createToolRunner({
      state: cardState,
      agent: fitAgent,
      allowWrites: true,
      confirmWrites: false,
      walk: walkMock,
      suggestSave: () => {},
    });
    const wkStatus = await turn2Runner.run({ id: 'wk-2', name: 'walk_status', arguments: '{}' });
    assert.match(wkStatus.content, /0\.25 km/);
    const wkStop = await turn2Runner.run({ id: 'wk-3', name: 'stop_walk', arguments: '{}' });
    assert.match(wkStop.content, /0\.25 km in 5 min/);
    assert.ok(fileAtPath(cardState, 'fitness/walk-log.md'), 'walk-log.md written on stop');

    // 9. Fast preset arithmetic check (P11)
    const p11Prompt =
      'I want to save Rs 20,000 in 4 months. My salary is Rs 35,000, rent is Rs 12,000, and I spend about Rs 9,000 on food and transport. Is this possible?';
    const badMath = '35,000 - 21,000 = 14,000, so you have a monthly deficit of -Rs 14,000.';
    const mathErrs = checkArithmeticConsistency(p11Prompt, badMath);
    assert.ok(mathErrs.length > 0, 'rejects deficit/negative sign when surplus is positive');
    assert.equal(
      checkArithmeticConsistency(p11Prompt, 'Your monthly surplus is Rs 14,000 (Rs 56,000 over 4 months).').length,
      0,
      'accepts correct surplus math',
    );

    console.log('REAL-USER FIXES CHECKS OK');
  }

  // Headless AppSupervisor + Agent App Tools + Lazy Auto-Wake + Browser App Mode
  {
    resetBrowserStore();
    const appEngine = new LoopbackEngine();
    const appClient = new LoopbackTerminalClient(appEngine);
    const appBrowser = new LoopbackBrowserClient(appEngine);

    // 1. Seed a budget app and verify list/start/status/logs/touch/restart/stop/delete
    appEngine.seedApp({
      appId: 'budget-planner',
      name: 'Monthly Budget',
      description: 'Interactive budget proposal & expense tracker',
      status: 'stopped',
      agentId: 'builder',
    });
    const initialList = await appClient.listApps();
    assert.equal(initialList.apps.length, 1);
    assert.equal(initialList.apps[0]?.status, 'stopped');

    const started = await appClient.startApp({ appId: 'budget-planner' });
    assert.equal(started.status, 'running');
    assert.ok(started.port && started.port >= 41000);
    assert.equal(started.url, `http://127.0.0.1:${started.port}`);

    const logs = await appClient.appLogs({ appId: 'budget-planner', tailLines: 20 });
    assert.equal(logs.status, 'running');
    assert.ok(logs.text.includes('listening on'));

    // 2. Startup crash logs are surfaced when an app fails on boot
    appEngine.seedApp({
      appId: 'broken-flask',
      name: 'Broken Flask',
      failWithLogs: 'Traceback (most recent call last):\nModuleNotFoundError: No module named flask',
    });
    await assert.rejects(
      () => appClient.startApp({ appId: 'broken-flask' }),
      /ModuleNotFoundError: No module named flask/,
    );

    // 3. Lazy auto-wake after Android kills background processes
    const portBeforeKill = started.port!;
    appEngine.killAllApps();
    const afterKill = await appClient.appStatus({ appId: 'budget-planner' });
    assert.equal(afterKill.status, 'stopped');

    const woken = await wakeAndOpenManagedApp({
      terminal: appClient,
      appId: 'budget-planner',
      fallbackName: 'Monthly Budget',
      browserClient: appBrowser,
    });
    assert.equal(woken.ok, true);
    if (woken.ok) {
      assert.equal(woken.woken, true);
      assert.notEqual(woken.port, portBeforeKill, 'lazy wake allocates a fresh port');
      assert.equal(browserStore.activeApp?.appId, 'budget-planner');
      assert.equal(browserStore.activeApp?.url, woken.url);
      assert.ok(browserStore.confirmedOrigins.has(`http://127.0.0.1:${woken.port}`));
    }

    // 3b. User interaction (takeOver) inside an app does not block subsequent user-initiated wake/open
    let resumeFired = 0;
    browserStore.setResumeHandler(() => {
      resumeFired += 1;
    });
    browserStore.takeOver(true);
    assert.equal(browserStore.controller.control(), 'user');
    const reopened = await wakeAndOpenManagedApp({
      terminal: appClient,
      appId: 'budget-planner',
      fallbackName: 'Monthly Budget',
      browserClient: appBrowser,
    });
    assert.equal(reopened.ok, true);
    assert.equal(browserStore.controller.control(), 'agent');
    assert.equal(browserStore.pendingHandoff, false);
    assert.equal(resumeFired, 0, 'user-initiated app open must not fire agent resumeHandler');
    browserStore.setResumeHandler(null);

    // 4. Agent tool runner: permissions, PLAN mode, and present_app card emission
    const appState = createSeedState();
    const builder = appState.agents.find((a) => a.id === 'builder')!;
    const noShell = appState.agents.find((a) => a.id === 'fashion')!;
    const presentedCards: Array<{ appId: string; name: string; status?: string }> = [];

    const noShellRunner = createToolRunner({
      state: appState,
      agent: { ...noShell, terminalAccess: false },
      allowWrites: true,
      confirmWrites: false,
      terminal: appClient,
      suggestSave: () => {},
    });
    const deniedRes = await noShellRunner.run({
      id: 'app-deny-1',
      name: 'app_start',
      arguments: JSON.stringify({ app_id: 'budget-planner' }),
    });
    assert.equal(deniedRes.step.ok, false);
    assert.match(deniedRes.content, /shell access/i);

    const planRunner = createToolRunner({
      state: appState,
      agent: { ...builder, mode: 'plan', terminalAccess: true },
      allowWrites: true,
      confirmWrites: false,
      terminal: appClient,
      suggestSave: () => {},
    });
    const planBlocked = await planRunner.run({
      id: 'app-plan-1',
      name: 'app_stop',
      arguments: JSON.stringify({ app_id: 'budget-planner' }),
    });
    assert.equal(planBlocked.step.ok, false);
    assert.match(planBlocked.content, /PLAN mode/i);
    const planRead = await planRunner.run({
      id: 'app-plan-2',
      name: 'app_list',
      arguments: '{}',
    });
    assert.equal(planRead.step.ok, true);

    const builderRunner = createToolRunner({
      state: appState,
      agent: { ...builder, mode: 'build', terminalAccess: true },
      allowWrites: true,
      confirmWrites: false,
      terminal: appClient,
      onPresentApp: (card) => presentedCards.push(card),
      suggestSave: () => {},
    });
    const presentRes = await builderRunner.run({
      id: 'app-pres-1',
      name: 'present_app',
      arguments: JSON.stringify({ app_id: 'budget-planner', description: 'Track monthly expenses' }),
    });
    assert.equal(presentRes.step.ok, true);
    assert.equal(presentedCards.length, 1);
    assert.equal(presentedCards[0]?.appId, 'budget-planner');
    assert.equal(presentedCards[0]?.status, 'running');

    // 5. Card sanitization handles legacy/partial app cards safely
    const legacyApps: Record<string, Message[]> = {
      builder: [
        {
          id: 'm-app',
          from: 'agent',
          kind: 'card',
          at: 1,
          card: { type: 'app', appId: 'budget-planner', name: 'Monthly Budget' },
        },
      ],
    };
    sanitizeMessageCards(legacyApps);
    const sanitizedCard = legacyApps.builder[0]?.card;
    assert.equal(sanitizedCard?.type, 'app');
    if (sanitizedCard?.type === 'app') {
      assert.equal(sanitizedCard.status, 'stopped');
    }

    // 6. Stop & delete cleanup
    const stopped = await appClient.stopApp({ appId: 'budget-planner' });
    assert.equal(stopped.status, 'stopped');
    const deleted = await appClient.deleteApp({ appId: 'budget-planner' });
    assert.equal(deleted.deleted, true);

    resetBrowserStore();
    console.log('MANAGED APPS CHECKS OK');
  }

  // Visual + abort + prompt regression checks (2026-12-31 device QA follow-up)
  {
    const { normalizeVisualResponse } = await import('../src/services/verification/responseGates');
    const { parseVisualSegments } = await import('../src/visual/uiBlocks');
    const { buildVisualDocument } = await import('../src/visual/visualDocument');
    const { historyToApi, systemPrompt } = await import('../src/services/llm');

    const bareFragment =
      'Here is your meal plan:\n\n<div><h3>Weekly Meal Plan</h3><table><tr><th>Day</th><th>Dinner</th></tr><tr><td>Mon</td><td>Dal bhat</td></tr></table></div>';
    const bareWrapped = normalizeVisualResponse(bareFragment, true);
    assert.equal(bareWrapped.converted, true);
    assert.match(bareWrapped.normalizedText, /```smar-ui title="Weekly Meal Plan"/);
    assert.match(bareWrapped.normalizedText, /<table>/);

    const nestedSource = [
      '```smar-ui',
      '<div>',
      '  <h2>Spending Chart</h2>',
      '```svg',
      '  <svg width="600" height="300"><rect x="0" y="0" width="600" height="300" fill="#ffffff" /></svg>',
      '```',
      '</div>',
      '```',
      'Summary prose below.',
    ].join('\n');
    const nestedSegs = parseVisualSegments(nestedSource, { streaming: false });
    assert.equal(nestedSegs.length, 2);
    assert.equal(nestedSegs[0]?.kind, 'visual');
    if (nestedSegs[0]?.kind === 'visual') {
      assert.equal(nestedSegs[0].ok, true);
      assert.equal(nestedSegs[0].title, 'Spending Chart');
      assert.match(nestedSegs[0].source, /<\/div>\s*$/);
    }
    assert.equal(nestedSegs[1]?.kind, 'text');
    if (nestedSegs[1]?.kind === 'text') {
      assert.equal(nestedSegs[1].text.trim(), 'Summary prose below.');
    }

    const builtDark = buildVisualDocument({
      title: 'Spending Chart',
      visualId: 'v-dark-fit',
      source: '<svg width="600" height="300"><rect x="0" y="0" width="600" height="300" fill="#ffffff" /></svg>',
      theme: { bg: '#0f172a', surface: '#1e293b', text: '#f8fafc', muted: '#94a3b8', accent: '#38bdf8', line: '#334155' },
    });
    assert.match(builtDark, /viewBox="0 0 600 300"/);
    assert.match(builtDark, /fill="var\(--surface\)"/);
    assert.match(builtDark, /max-width:100%/);

    const apiHistory = historyToApi([
      { id: 'u1', from: 'me', text: 'Write a short poem about rain.', at: 1 },
      { id: 'a1', from: 'agent', text: '', status: 'stopped', at: 2 },
      { id: 'u2', from: 'me', text: 'What is the exact current date and time?', at: 3 },
    ]);
    assert.equal(apiHistory.length, 1);
    assert.equal(apiHistory[0]?.role, 'user');
    assert.match(String(apiHistory[0]?.content), /What is the exact current date and time\?/);
    assert.doesNotMatch(String(apiHistory[0]?.content), /poem/);

    const promptSeed = createSeedState();
    const senku = promptSeed.agents.find((a) => a.id !== 'builder') ?? promptSeed.agents[0];
    const sysPrompt = systemPrompt(promptSeed, senku);
    assert.match(sysPrompt, /Visual replies \(REQUIRED/);
    assert.match(sysPrompt, /Settings → AI service → API key/);
    console.log('VISUAL-AND-ABORT REGRESSION CHECKS OK');
  }

  // ---- ITERATIVE VISUALS, TELEMETRY & UPGRADED UI-BLOCKS CHECKS ----
  {
    const { projectForModel } = await import('../src/visual/parts');
    const { createMemoryVisualStore } = await import('../src/visual/visualStore.web');
    const { parseDeclarativeVisual } = await import('../src/visual/declarative');
    const { evaluateProbeReport } = await import('../src/visual/probeTelemetry');
    const { clearVisualState, setVisualState } = await import('../src/visual/visualState');
    const { createToolRunner } = await import('../src/services/tools');
    const { createSeedState } = await import('../src/data/seed');
    const { systemPrompt } = await import('../src/services/llm');

    // 1. projectForModel includes visualId while keeping [Visual shown: Title]
    const visMsg: any = {
      id: 'm-vis',
      from: 'agent',
      kind: 'text',
      at: 100,
      parts: [
        { type: 'text', text: 'Here is your chart.' },
        { type: 'visual', visualId: 'vis-abc', title: 'Monthly Spend', status: 'ready' },
        { type: 'visual', visualId: '', title: 'Broken', status: 'unavailable', reason: 'malformed' },
      ],
    };
    const projected = projectForModel(visMsg);
    assert.ok(projected.includes('[Visual shown: Monthly Spend]'));
    assert.ok(projected.includes('(visualId: vis-abc)'));
    assert.ok(projected.includes('[Visual unavailable: Broken]'));

    // 2. visualStore.update in-place + quota delta + not-found
    const vstore = createMemoryVisualStore(120);
    const put1 = await vstore.put('<div>1234567890</div>');
    const upd1 = await vstore.update(put1.id, '<div>updated-ok</div>');
    assert.equal(upd1.id, put1.id);
    assert.equal(await vstore.get(put1.id), '<div>updated-ok</div>');
    await assert.rejects(() => vstore.update('vis-missing', '<div>x</div>'), /not-found/);
    await assert.rejects(() => vstore.update(put1.id, 'x'.repeat(200)), /quota/);

    // 3. New declarative primitives: chart, timeline, matrix, progress, scorecard, diff
    const richDec = parseDeclarativeVisual(
      JSON.stringify({
        title: 'Sprint Review',
        blocks: [
          {
            type: 'chart',
            variant: 'bar',
            unit: 'pts',
            items: [
              { label: 'API', value: 12, color: '#2563eb' },
              { label: 'UI', value: 8 },
            ],
          },
          {
            type: 'timeline',
            items: [
              { title: 'Design', time: 'Mon', status: 'done' },
              { title: 'Build', time: 'Wed', status: 'active', detail: 'In progress' },
            ],
          },
          {
            type: 'matrix',
            xLabel: 'Effort',
            yLabel: 'Impact',
            quadrants: [
              { title: 'Quick Wins', items: ['Fix contrast'], tone: 'good' },
              { title: 'Big Bets', items: ['New engine'], tone: 'accent' },
            ],
          },
          {
            type: 'progress',
            items: [{ label: 'Coverage', value: 85, max: 100, tone: 'good' }],
          },
          {
            type: 'scorecard',
            score: '92',
            maxScore: '100',
            grade: 'A',
            summary: 'All gates green',
            tone: 'good',
            breakdown: [{ label: 'Tests', value: '100%' }],
          },
          {
            type: 'diff',
            title: 'Patch',
            lines: ['-old', '+new', ' ctx'],
          },
        ],
      }),
    );
    assert.ok(richDec);
    assert.equal(richDec.blocks.length, 6);
    assert.equal(richDec.blocks[0]?.type, 'chart');
    assert.equal(richDec.blocks[1]?.type, 'timeline');
    assert.equal(richDec.blocks[2]?.type, 'matrix');
    assert.equal(richDec.blocks[3]?.type, 'progress');
    assert.equal(richDec.blocks[4]?.type, 'scorecard');
    assert.equal(richDec.blocks[5]?.type, 'diff');
    assert.equal(parseDeclarativeVisual(JSON.stringify({ blocks: [{ type: 'chart', items: [] }] })), null);

    // 4. Post-render probe telemetry evaluator
    const cleanProbe = evaluateProbeReport({
      errors: [],
      scrollHeight: 220,
      scrollWidth: 360,
      clientWidth: 360,
      clippedElements: 0,
      hasContent: true,
      svgTextOverlaps: 0,
      svgClippedTexts: 0,
      lowContrastCount: 0,
      samples: [],
    });
    assert.equal(cleanProbe.ok, true);
    assert.equal(cleanProbe.errors.length, 0);

    const badProbe = evaluateProbeReport({
      errors: ['ReferenceError: x is not defined'],
      scrollHeight: 0,
      scrollWidth: 500,
      clientWidth: 360,
      clippedElements: 2,
      hasContent: false,
      svgTextOverlaps: 1,
      svgClippedTexts: 2,
      lowContrastCount: 3,
      samples: ['SVG text overlap: "Q1" & "Q2"'],
    });
    assert.equal(badProbe.ok, false);
    assert.ok(badProbe.errors.some((e) => /ReferenceError/.test(e)));
    assert.ok(badProbe.errors.some((e) => /blank/i.test(e)));
    assert.ok(badProbe.errors.some((e) => /overflows/i.test(e)));
    assert.ok(badProbe.errors.some((e) => /SVG text label overlap/i.test(e)));
    assert.ok(badProbe.errors.some((e) => /clipped outside SVG/i.test(e)));
    assert.ok(badProbe.errors.some((e) => /low-contrast/i.test(e)));

    // 5. Iterative visual tools: list_visuals, read_visual, check_visual, patch_visual
    const toolStore = createMemoryVisualStore();
    const initialHtml = '<svg viewBox="0 0 320 120"><rect width="320" height="120" fill="#ffffff"/><text x="10" y="20">Old Label</text></svg>';
    const visPut = await toolStore.put(initialHtml);
    clearVisualState();
    setVisualState(visPut.id, { selectedTab: 'overview' });

    const seed = createSeedState();
    const agent = seed.agents[0];
    seed.messages[agent.id] = [
      {
        id: 'm1',
        from: 'agent',
        kind: 'text',
        at: 1000,
        sessionId: seed.activeSessions[agent.id],
        parts: [{ type: 'visual', visualId: visPut.id, title: 'Revenue Chart', status: 'ready' }],
      },
    ];

    const updatedEvents: Array<{ visualId: string; title?: string; version: number }> = [];
    const runner = createToolRunner({
      state: seed,
      agent,
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
      visualStore: toolStore,
      onVisualUpdated: (ev) => updatedEvents.push(ev),
      probeVisual: async (doc) => {
        if (doc.includes('OVERLAP_TRIGGER')) {
          return {
            ok: false,
            errors: ['1 SVG text label overlap(s) detected.'],
            telemetry: {
              scrollHeight: 140,
              scrollWidth: 360,
              clientWidth: 360,
              overflowPx: 0,
              clippedElements: 0,
              hasContent: true,
              jsErrors: [],
              svgTextOverlaps: 1,
              svgClippedTexts: 0,
              lowContrastCount: 0,
              samples: ['SVG text overlap: "A" & "B"'],
            },
          };
        }
        return {
          ok: true,
          errors: [],
          telemetry: {
            scrollHeight: 140,
            scrollWidth: 360,
            clientWidth: 360,
            overflowPx: 0,
            clippedElements: 0,
            hasContent: true,
            jsErrors: [],
            svgTextOverlaps: 0,
            svgClippedTexts: 0,
            lowContrastCount: 0,
            samples: [],
          },
        };
      },
    });

    const listed = await runner.run({ id: 'c1', name: 'list_visuals', arguments: '{}' });
    assert.equal(listed.step.ok, true);
    const listedJson = JSON.parse(listed.content);
    assert.equal(listedJson.count, 1);
    assert.equal(listedJson.visuals[0].visualId, visPut.id);
    assert.equal(listedJson.visuals[0].kind, 'html');

    const readRes = await runner.run({
      id: 'c2',
      name: 'read_visual',
      arguments: JSON.stringify({ visualId: visPut.id }),
    });
    assert.equal(readRes.step.ok, true);
    const readJson = JSON.parse(readRes.content);
    assert.equal(readJson.source, initialHtml);
    assert.deepEqual(readJson.state, { selectedTab: 'overview' });

    // Probe failure on patch_visual must NOT commit broken HTML
    const badPatch = await runner.run({
      id: 'c3',
      name: 'patch_visual',
      arguments: JSON.stringify({
        visualId: visPut.id,
        edits: [{ find: 'Old Label', replace: 'OVERLAP_TRIGGER' }],
      }),
    });
    assert.equal(badPatch.step.ok, false);
    assert.match(badPatch.content, /Post-render check failed/);
    assert.equal(await toolStore.get(visPut.id), initialHtml);
    assert.equal(updatedEvents.length, 0);

    // Missing find target must NOT mutate
    const missPatch = await runner.run({
      id: 'c4',
      name: 'patch_visual',
      arguments: JSON.stringify({
        visualId: visPut.id,
        edits: [{ find: 'NON_EXISTENT_TEXT', replace: 'X' }],
      }),
    });
    assert.equal(missPatch.step.ok, false);
    assert.match(missPatch.content, /could not find exact text/);

    // Valid targeted patch commits in place and bumps version + notifies UI
    const goodPatch = await runner.run({
      id: 'c5',
      name: 'patch_visual',
      arguments: JSON.stringify({
        visualId: visPut.id,
        title: 'Revenue Chart v2',
        edits: [{ find: 'Old Label', replace: 'New Label' }],
      }),
    });
    assert.equal(goodPatch.step.ok, true);
    const goodJson = JSON.parse(goodPatch.content);
    assert.equal(goodJson.version, 1);
    assert.equal(goodJson.title, 'Revenue Chart v2');
    assert.ok((await toolStore.get(visPut.id))?.includes('New Label'));
    assert.equal(updatedEvents.length, 1);
    assert.deepEqual(updatedEvents[0], { visualId: visPut.id, title: 'Revenue Chart v2', version: 1 });

    // check_visual catches lint issues on draft source
    const badCheck = await runner.run({
      id: 'c6',
      name: 'check_visual',
      arguments: JSON.stringify({ source: '<script src="https://evil.example/a.js"></script>' }),
    });
    const badCheckJson = JSON.parse(badCheck.content);
    assert.equal(badCheckJson.ok, false);
    assert.ok(badCheckJson.errors.some((e: string) => /external-script/.test(e)));

    // PLAN mode allows read_visual/check_visual but blocks patch_visual
    const planRunner = createToolRunner({
      state: seed,
      agent: { ...agent, mode: 'plan' },
      allowWrites: true,
      confirmWrites: false,
      suggestSave: () => {},
      visualStore: toolStore,
    });
    const planRead = await planRunner.run({
      id: 'c7',
      name: 'read_visual',
      arguments: JSON.stringify({ visualId: visPut.id }),
    });
    assert.equal(planRead.step.ok, true);
    const planPatch = await planRunner.run({
      id: 'c8',
      name: 'patch_visual',
      arguments: JSON.stringify({ visualId: visPut.id, edits: [{ find: 'New Label', replace: 'X' }] }),
    });
    assert.equal(planPatch.step.ok, false);
    assert.match(planPatch.content, /PLAN mode/);

    // 6. systemPrompt & builderPrompt document iterative visual tools and new declarative blocks
    const promptText = systemPrompt(seed, agent);
    assert.match(promptText, /patch_visual/);
    assert.match(promptText, /scorecard/);
    assert.match(promptText, /timeline/);
    const builderAgent = seed.agents.find((a) => a.id === 'builder') ?? agent;
    const builderPromptText = systemPrompt(seed, builderAgent);
    assert.match(builderPromptText, /patch_visual/);
    assert.match(builderPromptText, /check_visual/);

    // 7. PROBE_SCRIPT is syntactically valid JS, replaceAll works, and unavailable->ready repair works
    const { PROBE_SCRIPT } = await import('../src/visual/probeTelemetry');
    assert.doesNotThrow(() => new Function(PROBE_SCRIPT));

    const repairPut = await toolStore.put('<div>broken-tag broken-tag</div>');
    seed.messages[agent.id].push({
      id: 'm-unavail',
      from: 'agent',
      kind: 'text',
      at: 2000,
      sessionId: seed.activeSessions[agent.id],
      parts: [{ type: 'visual', visualId: repairPut.id, title: 'Repaired Card', status: 'unavailable', reason: 'stale' }],
    });
    const repaired = await runner.run({
      id: 'c9',
      name: 'patch_visual',
      arguments: JSON.stringify({
        visualId: repairPut.id,
        edits: [{ find: 'broken-tag', replace: 'fixed-tag', replaceAll: true }],
      }),
    });
    assert.equal(repaired.step.ok, true);
    assert.equal(await toolStore.get(repairPut.id), '<div>fixed-tag fixed-tag</div>');
    const repairedPart = seed.messages[agent.id][1].parts?.[0] as any;
    assert.equal(repairedPart.status, 'ready');
    assert.equal(repairedPart.reason, undefined);

    const outOfRangeRead = await runner.run({
      id: 'c10',
      name: 'read_visual',
      arguments: JSON.stringify({ visualId: repairPut.id, startLine: 999, endLine: 1005 }),
    });
    assert.equal(outOfRangeRead.step.ok, true);
    const outRangeJson = JSON.parse(outOfRangeRead.content);
    assert.equal(outRangeJson.startLine, 1);
    assert.equal(outRangeJson.endLine, 1);

    // 8. Declarative sanitizer edge cases (unsafe chart color stripped, progress max<=0 fallback)
    const edgeDec = parseDeclarativeVisual(
      JSON.stringify({
        blocks: [
          { type: 'chart', items: [{ label: 'X', value: 10, color: 'javascript:alert(1)' }] },
          { type: 'progress', items: [{ label: 'P', value: 50, max: 0, tone: 'bad-tone' }] },
        ],
      }),
    );
    assert.ok(edgeDec);
    assert.equal((edgeDec.blocks[0] as any).items[0].color, undefined);
    assert.equal((edgeDec.blocks[1] as any).items[0].max, 100);
    assert.equal((edgeDec.blocks[1] as any).items[0].tone, 'accent');

    console.log('ITERATIVE VISUALS, TELEMETRY & UI-BLOCKS CHECKS OK');
  }

  console.log('SMOKE OK -', {
    agents: state.agents.length,
    files: state.files.length,
    cleared: removed,
  });
}

main().catch((error) => { console.error(error); process.exit(1); });
