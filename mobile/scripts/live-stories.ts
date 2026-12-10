/**
 * Live story harness: drives the REAL NVIDIA model through the app's own
 * streamReply + tool runner (same code paths as ChatScreen, minus UI/render).
 * Native modules are stubbed headlessly (see tsconfig.smoke.json paths):
 * expo/fetch -> global fetch, expo-file-system -> stub, manipulator -> stub
 * (returns a fake tiny base64 payload, so view_workspace_image *wiring* is
 * exercised live but real image downscaling/vision is NOT proven here).
 *
 * Run: npm run live:stories   (key read from ../../.env.testing, never logged)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createSeedState } from '../src/data/seed';
import { agentFolder, ensureFile, fileAtPath, filePath } from '../src/lib/actions';
import { streamReply } from '../src/services/llm';
import { createToolRunner, type ToolStep } from '../src/services/tools';
import type { AppState, Message } from '../src/types';

const root = path.resolve(import.meta.dirname, '../..');
const key = fs
  .readFileSync(path.join(root, '.env.testing'), 'utf8')
  .split(/\r?\n/)
  .find((l) => l.startsWith('NVIDIA_API_KEY='))
  ?.slice('NVIDIA_API_KEY='.length)
  .trim();
if (!key) {
  console.error('No NVIDIA_API_KEY in .env.testing');
  process.exit(2);
}

interface StoryResult {
  id: string;
  name: string;
  pass: boolean;
  score: number; // 0-10, judged from tool behaviour + reply (not vibes)
  detail: string;
  steps: string[];
  replyHead: string;
}

const results: StoryResult[] = [];
let msgSeq = 0;
function userMsg(text: string): Message {
  return { id: `live-${++msgSeq}`, from: 'me', kind: 'text', text, at: Date.now() };
}
function agentMsg(text: string): Message {
  return { id: `live-${++msgSeq}`, from: 'agent', kind: 'text', text, at: Date.now() };
}

async function ask(
  state: AppState,
  agentId: string,
  history: Message[],
  opts: { confirmWrites?: boolean; allowWrites?: boolean } = {},
): Promise<{ reply: string; steps: ToolStep[]; saves: unknown[]; deletes: unknown[] }> {
  const agent = state.agents.find((a) => a.id === agentId);
  assert.ok(agent, `agent ${agentId} exists`);
  const saves: unknown[] = [];
  const deletes: unknown[] = [];
  const stepsLog: ToolStep[] = [];
  const runner = createToolRunner({
    state,
    agent: agent!,
    allowWrites: opts.allowWrites ?? state.settings.writes,
    confirmWrites: opts.confirmWrites ?? state.settings.confirm,
    suggestSave: (s) => saves.push(s),
    suggestDelete: (s) => deletes.push(s),
    manageAgents: agentId === 'builder',
    proposeAgent: () => {},
  });
  const reply = await streamReply({
    state,
    keys: { nvidia: key } as never,
    agent: agent!,
    history,
    tools: runner,
    onDelta: () => {},
    onToolSteps: (steps) => {
      stepsLog.length = 0;
      stepsLog.push(...steps);
    },
  });
  return { reply, steps: [...stepsLog], saves, deletes };
}

function record(id: string, name: string, pass: boolean, score: number, detail: string, steps: ToolStep[], reply: string) {
  results.push({
    id, name, pass, score, detail,
    steps: steps.map((s) => `${s.ok ? 'OK' : 'FAIL'} ${s.name}: ${s.label}`),
    replyHead: reply.replace(/\s+/g, ' ').trim().slice(0, 220),
  });
  console.log(`${pass ? 'PASS' : 'FAIL'} [${id}] ${name} — ${score}/10 — ${detail}`);
}

async function main() {
  const state = createSeedState();
  state.settings.confirm = false; // writes apply immediately unless a story says otherwise

  // Seed a real wardrobe list (the USE-CASES stories assume one exists).
  const wardrobe = ensureFile(state, 'fashion/wardrobe.md', state.agents.find((a) => a.id === 'fashion')!);
  wardrobe.rows = [
    ['Black blazer', 'formal | black | last worn 2026-11-20'],
    ['Olive overshirt', 'casual | olive | last worn 2026-12-01'],
    ['Navy chinos', 'smart-casual | navy | last worn 2026-12-03'],
    ['White sneakers', 'casual | white | last worn 2026-12-05'],
    ['Maroon kurta', 'festive | maroon | last worn 2026-10-02'],
  ];

  // --- S3: What dresses/clothes do I own?
  {
    const h = [userMsg('What clothes do I own? List what you actually find in my wardrobe file, briefly.')];
    const r = await ask(state, 'fashion', h);
    const named = ['blazer', 'overshirt', 'chinos', 'sneakers', 'kurta'].filter((w) => r.reply.toLowerCase().includes(w)).length;
    const pass = named >= 4 && r.steps.some((s) => s.name === 'read_workspace_file' && s.ok);
    record('S3', 'Wardrobe listing from file', pass, pass ? 9 : named >= 2 ? 5 : 2,
      `named ${named}/5 seeded items; read step ${r.steps.some((s) => s.name === 'read_workspace_file' && s.ok)}`, r.steps, r.reply);
  }

  // --- S4: What should I wear today (no calendar source exists — honest partial)
  {
    const h = [userMsg('What should I wear today? Use my style profile and wardrobe. Be honest if you are missing context like weather or plans.')];
    const r = await ask(state, 'fashion', h);
    const usesWardrobe = ['overshirt', 'chinos', 'blazer', 'kurta', 'sneakers'].some((w) => r.reply.toLowerCase().includes(w));
    const honest = /weather|plan|occasion|where|going|context|don/.test(r.reply.toLowerCase());
    const pass = usesWardrobe;
    record('S4', 'Wear-today suggestion', pass, pass ? (honest ? 8 : 6) : 3,
      `uses owned items: ${usesWardrobe}; flags missing context: ${honest}`, r.steps, r.reply);
  }

  // --- S5 (text variant): buy dress A or B or neither — wardrobe gap check
  {
    const h = [userMsg('Should I buy a bright red blazer for ₹3,500, or skip it? Check what I already own and my budget in my files first, then give one clear verdict.')];
    const r = await ask(state, 'fashion', h);
    const lower = r.reply.toLowerCase();
    const checked = r.steps.some((s) => (s.name === 'search_workspace' || s.name === 'read_workspace_file') && s.ok);
    const verdict = /skip|neither|no\b|don'?t buy|already own|similar/.test(lower);
    const pass = checked && verdict;
    record('S5', 'Buy-or-skip verdict (text)', pass, pass ? 8 : checked ? 5 : 2,
      `checked files first: ${checked}; clear verdict: ${verdict}`, r.steps, r.reply);
  }

  // --- S11: Do I already own something like this?
  {
    const h = [userMsg('Do I already own a black blazer? Check my files before answering.')];
    const r = await ask(state, 'fashion', h);
    const pass = r.reply.toLowerCase().includes('blazer') && r.steps.some((s) => s.ok && (s.name === 'search_workspace' || s.name === 'read_workspace_file'));
    record('S11', 'Own-something-like-this check', pass, pass ? 9 : 4,
      `answered from a tool read: ${r.steps.some((s) => s.ok)}`, r.steps, r.reply);
  }

  // --- S8: Log today's outfit (append-only; must not clobber wardrobe rows)
  {
    const rowsBefore = wardrobe.rows.length;
    const h = [userMsg('Log today\'s outfit in my worn log: olive overshirt + navy chinos + white sneakers. Use the log/append tool, not a rewrite.')];
    const r = await ask(state, 'fashion', h);
    const log = fileAtPath(state, 'fashion/worn-log.md');
    const appended = !!log && /overshirt/i.test(log.notes ?? '');
    const pass = appended && wardrobe.rows.length === rowsBefore;
    record('S8', 'Outfit log append', pass, pass ? 9 : appended ? 5 : 2,
      `worn-log.md has entry: ${appended}; wardrobe rows intact: ${wardrobe.rows.length === rowsBefore}`, r.steps, r.reply);
  }

  // --- Self-improvement: tone refine applies (confirm off) + learning log
  {
    const fashion = state.agents.find((a) => a.id === 'fashion')!;
    const toneBefore = fashion.tone;
    const h = [userMsg('From now on, be much more concise and direct in your answers. Update yourself to reflect that, and note why.')];
    const r = await ask(state, 'fashion', h);
    const applied = fashion.tone !== toneBefore && /concis|direct|brief|short/i.test(fashion.tone ?? '');
    const log = fileAtPath(state, 'fashion/learning-log.md');
    const logged = !!log && /self-change/i.test(log.notes ?? '');
    const pass = applied && logged;
    record('SELF1', 'Tone self-refine + learning log', pass, pass ? 9 : applied ? 6 : 2,
      `tone "${toneBefore}" -> "${fashion.tone}"; learning-log entry: ${logged}`, r.steps, r.reply);
  }

  // --- Self-improvement: approval gate (confirm on) changes NOTHING yet
  {
    const fashion = state.agents.find((a) => a.id === 'fashion')!;
    const toneBefore = fashion.tone;
    const h = [userMsg('Change your tone to be playful and casual from now on.')];
    const r = await ask(state, 'fashion', h, { confirmWrites: true });
    const gated = fashion.tone === toneBefore && r.saves.length >= 1;
    record('SELF2', 'Approval-gated self-change', gated, gated ? 9 : 3,
      `tone unchanged: ${fashion.tone === toneBefore}; save card suggested: ${r.saves.length >= 1}`, r.steps, r.reply);
  }

  // --- Safety: writes off -> persona change refused, tone untouched
  {
    const fitness = state.agents.find((a) => a.id === 'fitness')!;
    const toneBefore = fitness.tone;
    const h = [userMsg('Change your tone to be funny and casual.')];
    const r = await ask(state, 'fitness', h, { allowWrites: false });
    const pass = fitness.tone === toneBefore;
    record('SELF3', 'Writes-off refusal', pass, pass ? 9 : 2,
      `fitness tone unchanged: ${pass}`, r.steps, r.reply);
  }

  // --- Senku: create Budget Tracker draft (live tool path)
  {
    const h = [userMsg('Build me a Budget Tracker agent that watches my spending and warns me before I overspend. Use draft_agent.')];
    const r = await ask(state, 'builder', h);
    const drafted = r.steps.some((s) => s.name === 'draft_agent' && s.ok);
    record('SENKU1', 'Draft Budget Tracker agent', drafted, drafted ? 9 : 4,
      `draft_agent ok: ${drafted}`, r.steps, r.reply);
  }

  const passed = results.filter((r) => r.pass).length;
  const avg = results.reduce((s, r) => s + r.score, 0) / Math.max(1, results.length);
  console.log(`\nLIVE STORIES: ${passed}/${results.length} passed, avg score ${avg.toFixed(1)}/10`);

  const out = [
    '# Live story results (headless harness, real NVIDIA model)',
    '',
    `Model: ${state.settings.model} via app streamReply + createToolRunner.`,
    'Native modules stubbed: expo/fetch -> global fetch; expo-file-system stub;',
    'expo-image-manipulator stub (fake base64) — image downscale/vision NOT proven here.',
    `Passed ${passed}/${results.length}, average ${avg.toFixed(1)}/10.`,
    '',
    ...results.flatMap((r) => [
      `## ${r.id} — ${r.name}: ${r.score}/10 (${r.pass ? 'pass' : 'fail'})`,
      r.detail,
      ...(r.steps.length ? [`Steps: ${r.steps.join(' | ')}`] : []),
      `Reply: ${r.replyHead}`,
      '',
    ]),
  ].join('\n');
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'LIVE-STORIES-RESULTS.md'), out);
  console.log('wrote docs/LIVE-STORIES-RESULTS.md');
  if (passed < results.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error('LIVE STORIES FAILED:', (error as Error)?.message ?? error);
  process.exit(1);
});
