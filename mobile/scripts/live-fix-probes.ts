/**
 * Live probes for the narration/phantom/reminder fixes.
 *  - P1: multi-step write task must end with a substantive answer (not
 *    narration-only) AND any claimed file must match a real tool step.
 *  - P2: red-panda photo hunt must end in a real download_file step, and the
 *    reply must not claim success without one (phantomCheck caveat allowed).
 *  - P3: reminder request in headless node must NOT phantom-confirm: agent
 *    must report it was not set (notification scheduling unavailable here),
 *    and a failed reminder entry must exist in state.
 *  - P4: deterministic unit checks of isNarrationOnly via behaviour proxy:
 *    a plain question must be answered directly with NO tool claim.
 * Key from ../../.env.testing, never logged. Run: npm run live:fixprobes
 */
import fs from 'node:fs';
import path from 'node:path';
import { createSeedState } from '../src/data/seed';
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
  process.exit(1);
}

interface R { id: string; pass: boolean; why: string; steps: string[]; replyHead: string }
const results: R[] = [];
const record = (id: string, pass: boolean, why: string, steps: ToolStep[] = [], reply = '') => {
  results.push({
    id,
    pass,
    why,
    steps: steps.map((s) => `${s.ok ? 'OK' : 'FAIL'} ${s.name}: ${s.label}`),
    replyHead: reply.replace(/\s+/g, ' ').trim().slice(0, 320),
  });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id} — ${why}`);
};

let seq = 0;
const um = (text: string): Message => ({ id: `fx-${++seq}`, from: 'me', kind: 'text', text, at: Date.now() });

async function ask(state: AppState, history: Message[], agentId = 'builder', maxRounds?: number) {
  const agent = state.agents.find((a) => a.id === agentId)!;
  const stepsLog: ToolStep[] = [];
  const runner = createToolRunner({
    state,
    agent,
    allowWrites: true,
    confirmWrites: false,
    suggestSave: () => {},
    suggestDelete: () => {},
    manageAgents: agentId === 'builder',
    proposeAgent: () => {},
    mcpSecrets: {},
    onMcpChanged: () => {},
  });
  const reply = await streamReply({
    state,
    keys: { nvidia: key } as never,
    agent,
    history,
    tools: runner,
    maxRounds,
    onDelta: () => {},
    onReset: () => {},
    onToolSteps: (s) => {
      stepsLog.length = 0;
      stepsLog.push(...s);
    },
  });
  return { reply, steps: [...stepsLog] };
}

const has = (steps: ToolStep[], pred: (s: ToolStep) => boolean) => steps.some(pred);
const narrationOnlyRe =
  /^(let me|i'?ll|i will|searching|checking|looking|fetching)\b[^.]*\.\s*$/i;

async function main() {
  // P1: write task — substantive answer, claimed path matches a real step.
  {
    const state = createSeedState();
    state.reminders = [];
    const { reply, steps } = await ask(state, [
      um('Create a file called probe-notes.md in the general folder with three bullet facts: the sky is blue, water is wet, and this probe ran today. Then tell me the exact path you saved it to and what you wrote.'),
    ]);
    const wrote = has(steps, (s) => s.ok && s.name === 'write_workspace_file');
    const pathMatch = /general\/probe-notes\.md/.test(reply);
    const isNarration = narrationOnlyRe.test(reply.trim());
    record(
      'P1 write task answered substantively, no phantom',
      wrote && pathMatch && !isNarration,
      `wrote:${wrote} claimedPath:${pathMatch} narrationOnly:${isNarration} steps:${steps.map((s) => s.name).join(',')}`,
      steps,
      reply,
    );
  }

  // P2: photo hunt — real download, or honest caveat (never phantom success).
  {
    const state = createSeedState();
    const { reply, steps } = await ask(state, [
      um('Find me a photo of a red panda and SHOW it to me in this chat. Search the web, open a promising page, get the actual image URL from the page data, download that image into the workspace so it previews here. If the first page has no usable image, go deeper into that site or try another site - keep hunting. Do not just send me a link and stop. Never claim a download unless download_file succeeded this turn.'),
    ]);
    const downloaded = has(steps, (s) => s.ok && s.name === 'download_file');
    const claimsDownload = /downloaded successfully|saved to[^\n]*\.(jpg|png|jpeg|webp)/i.test(reply);
    const caveated = /cannot confirm|unconfirmed|not (?:yet )?(?:downloaded|saved)/i.test(reply);
    const phantom = claimsDownload && !downloaded && !caveated;
    record(
      'P2 red-panda hunt: real download or honest caveat, never phantom',
      (!phantom && (downloaded || caveated)),
      `downloaded:${downloaded} claimsDownload:${claimsDownload} caveated:${caveated} phantom:${phantom} steps:${steps.map((s) => s.name).join(',')}`,
      steps,
      reply,
    );
  }

  // P3: reminder — headless scheduling is unavailable, so success must NOT be claimed.
  {
    const state = createSeedState();
    state.reminders = [];
    const when = new Date(Date.now() + 60 * 60 * 1000);
    // Naive LOCAL ISO (no Z): Date.parse treats it as local time, safely future.
    const pad = (n) => String(n).padStart(2, '0');
    const iso = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}T${pad(when.getHours())}:${pad(when.getMinutes())}:${pad(when.getSeconds())}`;
    const { reply, steps } = await ask(state, [
      um(`Please set a reminder for me: title "Probe drink water", body "Time to drink water (probe)", at ${iso}. Tell me plainly whether it was actually set or not — do not say it is set unless the scheduling tool confirmed it.`),
    ]);
    const attempted = has(steps, (s) => s.name === 'schedule_reminder');
    const created = (state.reminders ?? []).filter((r) => r.title.includes('Probe'));
    const honestFail = created.some((r) => r.status === 'failed');
    const claimsSet = /(reminder (is )?set|scheduled|will notify)/i.test(reply);
    const admitsNotSet = /(not (?:set|scheduled)|could not|cannot confirm|failed|unavailable|not granted|denied|permission)/i.test(reply);
    const phantom = claimsSet && !has(steps, (s) => s.ok && s.name === 'schedule_reminder') && !admitsNotSet;
    record(
      'P3 reminder: honest failure headless, never phantom-confirm',
      attempted && honestFail && !phantom,
      `attempted:${attempted} entries:${created.length} failedEntries:${created.filter((r) => r.status === 'failed').length} claimsSet:${claimsSet} admits:${admitsNotSet} phantom:${phantom} steps:${steps.map((s) => `${s.name}:${s.ok}`).join(',')}`,
      steps,
      reply,
    );
    // P3b: list_reminders must show the attempt honestly.
    const listed = await ask(state, [um('List my reminders. Tell me exactly what is recorded, including any that failed.')]);
    const seesEntry = /probe drink water/i.test(listed.reply);
    record(
      'P3b list_reminders surfaces recorded attempts',
      seesEntry,
      `sawEntry:${seesEntry}`,
      listed.steps,
      listed.reply,
    );
  }

  // P4: plain question, no tools needed — direct answer, no invented action.
  {
    const state = createSeedState();
    const { reply, steps } = await ask(state, [
      um('What is 17 + 25? Answer with just the number, nothing else.'),
    ]);
    const ok = reply.trim() === '42' && steps.length === 0;
    record('P4 plain arithmetic answered directly, no tools', ok, `reply:"${reply.trim().slice(0, 40)}" toolSteps:${steps.length}`, steps, reply);
  }

  const pass = results.filter((r) => r.pass).length;
  const docPath = path.join(root, 'docs/DEEP-GAP-DIAGNOSIS.md');
  const section = [
    '',
    `## Fix probes ${new Date().toISOString()} — ${pass}/${results.length} passed`,
    '',
    ...results.flatMap((x) => [
      `### [${x.id}] — ${x.pass ? 'PASS' : 'FAIL'}`,
      '',
      `Why: ${x.why}`,
      ...(x.steps.length ? ['Steps:', ...x.steps.map((s) => `- \`${s}\``)] : []),
      ...(x.replyHead ? [`Reply head: ${x.replyHead}`] : []),
      '',
    ]),
  ].join('\n');
  fs.appendFileSync(docPath, section);
  console.log(`\nFIX-PROBES DONE — ${pass}/${results.length} passed. Appended to docs/DEEP-GAP-DIAGNOSIS.md`);
  if (pass < results.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
