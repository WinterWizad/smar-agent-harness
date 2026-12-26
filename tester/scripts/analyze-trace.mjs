#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const target = process.argv[2];
if (!target) {
  console.error('Usage: node tester/scripts/analyze-trace.mjs <path-to-jsonl-or-export.json>');
  process.exit(1);
}

const raw = fs.readFileSync(path.resolve(target), 'utf8').trim();
if (!raw) {
  console.log('Empty trace file.');
  process.exit(0);
}

let turns = [];
if (raw.startsWith('{') || raw.startsWith('[')) {
  const parsed = JSON.parse(raw);
  turns = Array.isArray(parsed) ? parsed : Array.isArray(parsed.turns) ? parsed.turns : [parsed];
} else {
  turns = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

console.log(`=== SMAR Whitebox Trace Analysis (${turns.length} turn(s)) ===\n`);

const LAZY_REFUSAL_RE = /\b(i cannot|i can't|unable to|not possible|don't have access|no way to)\b/i;
let totalFlags = 0;

for (const [idx, turn] of turns.entries()) {
  const flags = [];
  const rounds = Array.isArray(turn.rounds) ? turn.rounds : [];
  const toolCalls = rounds.flatMap((r) => r.toolCalls ?? []);
  const toolResults = rounds.flatMap((r) => r.toolResults ?? []);

  const systemPromptLen = turn.promptSnapshot?.systemPrompt?.length ?? 0;
  const msgCount = turn.promptSnapshot?.messages?.length ?? 0;
  const toolsCount = turn.promptSnapshot?.toolNames?.length ?? 0;

  if (toolsCount > 0 && toolCalls.length === 0 && LAZY_REFUSAL_RE.test(turn.finalOutcome?.replyText ?? '')) {
    flags.push('LAZY_REFUSAL: Model refused without calling any available tool.');
  }

  const failedTools = toolResults.filter((r) => r.ok === false);
  if (failedTools.length > 0) {
    flags.push(`TOOL_ERRORS (${failedTools.length}): ${failedTools.map((f) => f.name).join(', ')}`);
  }

  let emptyReadStreak = 0;
  let maxEmptyReadStreak = 0;
  for (const r of toolResults) {
    if (r.name === 'terminal_read' && /\(no new output|no output yet/i.test(r.rawOutput ?? '')) {
      emptyReadStreak += 1;
      maxEmptyReadStreak = Math.max(maxEmptyReadStreak, emptyReadStreak);
    } else {
      emptyReadStreak = 0;
    }
  }
  if (maxEmptyReadStreak >= 3) {
    flags.push(`POLLING_LOOP: ${maxEmptyReadStreak} consecutive empty terminal_read calls.`);
  }

  if ((turn.verification?.attempts?.length ?? 0) > 1) {
    flags.push(`VERIFICATION_REPAIRS: ${turn.verification.attempts.length} attempt(s), verdict=${turn.verification.finalVerdict ?? 'unknown'}`);
  }

  if (turn.finalOutcome?.status && turn.finalOutcome.status !== 'done') {
    flags.push(`NON_DONE_STATUS: ${turn.finalOutcome.status}${turn.finalOutcome.error ? ` (${turn.finalOutcome.error})` : ''}`);
  }

  totalFlags += flags.length;

  console.log(`[Turn ${idx + 1}] ${turn.timestamp ?? ''} | agent=${turn.agentName ?? turn.agentId ?? '?'} | model=${turn.model ?? '?'} | status=${turn.finalOutcome?.status ?? '?'}`);
  console.log(`  Prompt: system=${systemPromptLen} chars, historyMsgs=${msgCount}, tools=${toolsCount}`);
  console.log(`  User: ${JSON.stringify((turn.userText ?? '').slice(0, 140))}`);
  console.log(`  Rounds: ${rounds.length}, ToolCalls: ${toolCalls.length}, Duration: ${turn.finalOutcome?.totalDurationMs ?? '?'}ms`);

  for (const round of rounds) {
    const rTools = (round.toolCalls ?? []).map((c) => c.name).join(', ') || 'none';
    const rReasonLen = round.reasoningText?.length ?? 0;
    console.log(`    - Round ${round.roundIndex}: ${round.durationMs ?? '?'}ms | reasoning=${rReasonLen} chars | calls=[${rTools}]`);
  }

  if (flags.length > 0) {
    for (const f of flags) console.log(`  ! FLAG: ${f}`);
  } else {
    console.log('  OK: no automated flags');
  }
  console.log('');
}

console.log(`Summary: ${turns.length} turn(s) analyzed, ${totalFlags} flag(s) raised.`);
