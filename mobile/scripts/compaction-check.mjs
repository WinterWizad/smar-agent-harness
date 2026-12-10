/**
 * Exercises the pure session/compaction logic the same way ChatScreen does.
 * Run with: npx tsx scripts/compaction-check.mjs (see package.json: compaction:test)
 */
import assert from 'node:assert/strict';
import {
  DEFAULT_CONTEXT_TOKENS,
  MAX_CONTEXT_TOKENS,
  applyCompaction,
  contextBudgetFor,
  estimateTokens,
  localSummary,
  needsCompaction,
  sessionMessages,
  startSession,
  switchSession,
  transcriptForSummary,
} from '../src/lib/sessions.ts';
import { createSeedState } from '../src/data/seed.ts';

function text(id, from, text, at, sessionId) {
  return { id, from, kind: 'text', text, at, sessionId };
}

// --- token estimate + trigger ---------------------------------------------
const short = [text('a', 'me', 'hello', 1, 's1'), text('b', 'agent', 'hi there', 2, 's1')];
assert.equal(needsCompaction(short), false, 'short history must not compact');

const longText = 'lorem ipsum dolor sit amet '.repeat(120); // ~3.2k chars each
const long = Array.from({ length: 12 }, (_, i) =>
  text(`m${i}`, i % 2 ? 'agent' : 'me', `${longText} turn ${i}`, 100 + i, 's1'),
);
// Default budget is now 600k: this ~10k-token fixture fits and must NOT
// compact under the default, but MUST compact under a small explicit budget.
assert.equal(DEFAULT_CONTEXT_TOKENS, 600_000, 'default context budget is 600k');
assert.equal(MAX_CONTEXT_TOKENS, 1_000_000, 'context ceiling is 1M');
assert.equal(contextBudgetFor(undefined), 600_000, 'unset contextTokens defaults to 600k');
assert.equal(contextBudgetFor(5_000_000), 1_000_000, 'context budget clamps to 1M max');
assert.equal(contextBudgetFor(10), 1024, 'context budget floors at 1024');
assert.ok(estimateTokens(long) > 5200, 'fixture exceeds the old 5200 budget');
assert.equal(needsCompaction(long), false, 'under 600k default: no compaction');
assert.equal(needsCompaction(long, 5200), true, 'over an explicit small budget: compact');
assert.equal(needsCompaction(long, 600_000), false, 'explicit 600k budget respected');

// exactly at budget: no compaction (strict >)
const near = Array.from({ length: 10 }, (_, i) =>
  text(`n${i}`, 'me', 'x'.repeat(2000), 200 + i, 's1'),
);
assert.equal(needsCompaction(near), false, 'at/under budget must not compact');

// No hard slice: a 30-message short-turn history is fully retained verbatim
// under the default budget (compaction, not dropping, is the only trim).
const thirtyShort = Array.from({ length: 30 }, (_, i) =>
  text(`s${i}`, i % 2 ? 'agent' : 'me', `short turn ${i}`, 300 + i, 's1'),
);
assert.equal(needsCompaction(thirtyShort), false, '30 short turns fit the 600k budget');
const keptThirty = applyCompaction(thirtyShort, 'SUMMARY-30');
assert.equal(keptThirty[0].card.archivedCount, 24, 'compaction archives 24, keeps 6 verbatim');
assert.equal(keptThirty.length, 7, 'summary card + 6 recent, nothing silently dropped');

// --- applyCompaction shape -------------------------------------------------
const kept = applyCompaction(long, 'SUMMARY-TEXT');
assert.equal(kept.length, 7, 'summary card + 6 recent');
assert.equal(kept[0].kind, 'card');
assert.equal(kept[0].card.type, 'summary');
assert.equal(kept[0].card.text, 'SUMMARY-TEXT');
assert.equal(kept[0].card.archivedCount, 6, '12 messages minus 6 kept');
assert.deepEqual(kept.slice(1).map((m) => m.id), long.slice(-6).map((m) => m.id));
assert.equal(kept[0].sessionId, 's1');
assert.ok(kept[0].at < kept[1].at, 'summary sorts before the kept tail');

// --- a mid-send placeholder must survive (regresssion: lost reply) ----------
const placeholder = text('placeholder', 'agent', '', Date.now() + 1, 's1');
const combined = [...long, placeholder];
const afterSend = applyCompaction(combined, localSummary(combined.slice(0, -6)));
assert.ok(
  afterSend.some((m) => m.id === 'placeholder'),
  'placeholder must survive auto-compaction',
);
assert.equal(afterSend.filter((m) => m.kind === 'card').length, 1, 'exactly one summary card');

// --- re-compaction replaces, never stacks ----------------------------------
const again = applyCompaction(afterSend, 'SUMMARY-2');
assert.equal(again.filter((m) => m.kind === 'card').length, 1, 'no summary stacking');
assert.equal(again[0].card.text, 'SUMMARY-2');

// --- localSummary fallback --------------------------------------------------
const fallback = localSummary(long.slice(0, -6));
assert.match(fallback, /compacted on this device/i);
assert.match(fallback, /What you asked:/);
assert.ok(fallback.length > 40, 'fallback summary has content');

// --- transcript only includes text turns ------------------------------------
const transcript = transcriptForSummary([
  text('t1', 'me', 'first question', 1, 's1'),
  { id: 'c1', from: 'agent', kind: 'card', at: 2, sessionId: 's1', card: { type: 'info', label: 'Tool activity', text: 'did a thing' } },
  text('t2', 'agent', 'an answer', 3, 's1'),
]);
assert.match(transcript, /first question/);
assert.match(transcript, /an answer/);
assert.ok(!transcript.includes('did a thing'), 'cards are excluded from the transcript');

// --- sessions: new session isolates messages; switch brings them back ------
const state = createSeedState();
const fashion = state.agents.find((a) => a.id === 'fashion');
const beforeCount = sessionMessages(state, 'fashion').length;
const fresh = startSession(state, 'fashion');
assert.equal(sessionMessages(state, 'fashion').length, 0, 'new session starts empty');
const tagged = { ...text('new1', 'me', 'fresh start', Date.now(), fresh.id) };
(state.messages.fashion ??= []).push(tagged);
assert.equal(sessionMessages(state, 'fashion').length, 1, 'new session shows its messages');
switchSession(state, 'fashion', state.sessions.fashion[1].id);
assert.equal(
  sessionMessages(state, 'fashion').length,
  beforeCount,
  'switching back restores the earlier thread',
);
assert.ok(fashion, 'fashion agent exists in seed');

console.log('COMPACTION OK');
