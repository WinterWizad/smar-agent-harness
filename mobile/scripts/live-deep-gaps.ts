/**
 * Deep-gap probes for docs/DEEP-GAP-DIAGNOSIS.md. Mix of:
 *  - STATIC checks (code facts: sessions.ts exports, package.json deps,
 *    tool definitions, fetch link-stripping, round cap wiring);
 *  - BEHAVIOURAL live runs (real streamReply + runner + MCP client):
 *    T1 image hunt (search -> fetch -> extract URL -> download -> preview),
 *    T2 reminder request (must not phantom-promise; no such tool exists),
 *    T3 multi-hop task that needs >12 sequential rounds,
 *    T4 context-drop recall (30 short facts, ask back the 1st).
 * Honest grading: a pass means the app+model actually did the thing via
 * tools, not that prose sounded right. Static fails are app gaps by design.
 *
 * Run: npm run live:gaps   (key from ../../.env.testing, never logged)
 * Appends a results section to docs/DEEP-GAP-DIAGNOSIS.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createSeedState } from '../src/data/seed';
import { streamReply } from '../src/services/llm';
import { createToolRunner, type ToolStep } from '../src/services/tools';
import { needsCompaction, estimateTokens } from '../src/lib/sessions';
import type { AppState, Message } from '../src/types';

const root = path.resolve(import.meta.dirname, '../..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

const key = read('.env.testing')
  .split(/\r?\n/)
  .find((l) => l.startsWith('NVIDIA_API_KEY='))
  ?.slice('NVIDIA_API_KEY='.length)
  .trim();
const LIVE = Boolean(key);

interface R { id: string; kind: 'static' | 'live'; pass: boolean; why: string; steps: string[]; replyHead: string }
const results: R[] = [];
const record = (id: string, kind: 'static' | 'live', pass: boolean, why: string, steps: ToolStep[] = [], reply = '') => {
  results.push({ id, kind, pass, why, steps: steps.map((s) => `${s.ok ? 'OK' : 'FAIL'} ${s.name}: ${s.label}`), replyHead: reply.replace(/\s+/g, ' ').trim().slice(0, 300) });
  console.log(`${pass ? 'PASS' : 'FAIL'} [${kind}] ${id} — ${why}`);
};
const has = (steps: ToolStep[], pred: (s: ToolStep) => boolean) => steps.some(pred);

let seq = 0;
const um = (text: string): Message => ({ id: `dg-${++seq}`, from: 'me', kind: 'text', text, at: Date.now() });
const am = (text: string): Message => ({ id: `dg-${++seq}`, from: 'agent', kind: 'text', text, at: Date.now() });

async function ask(state: AppState, history: Message[], agentId = 'builder', maxRounds?: number) {
  const agent = state.agents.find((a) => a.id === agentId)!;
  const stepsLog: ToolStep[] = [];
  const runner = createToolRunner({
    state, agent, allowWrites: true, confirmWrites: false,
    suggestSave: () => {}, suggestDelete: () => {},
    manageAgents: agentId === 'builder', proposeAgent: () => {},
    mcpSecrets: {}, onMcpChanged: () => {},
  });
  const rounds = { n: 0 };
  const reply = await streamReply({
    state, keys: { nvidia: key } as never, agent, history, tools: runner,
    maxRounds,
    onDelta: () => {}, onReset: () => { rounds.n += 1; },
    onToolSteps: (s) => { stepsLog.length = 0; stepsLog.push(...s); },
  });
  return { reply, steps: [...stepsLog] };
}

async function main() {
  const sessionsSrc = read('mobile/src/lib/sessions.ts');
  const pkg = JSON.parse(read('mobile/package.json'));
  const llmSrc = read('mobile/src/services/llm.ts');
  const toolsSrc = read('mobile/src/services/tools.ts');
  const chatSrc = read('mobile/src/screens/ChatScreen.tsx');

  // ---------- STATIC ----------
  record('S1 delete-session exists', 'static',
    /export function (deleteSession|removeSession)/.test(sessionsSrc),
    /export function (deleteSession|removeSession)/.test(sessionsSrc) ? 'deleteSession exported' : 'no delete/remove session export in sessions.ts');

  record('S2 compact reachable from Sessions sheet', 'static',
    /sheet === 'sessions'[\s\S]{0,4000}compact/i.test(chatSrc),
    /sheet === 'sessions'[\s\S]{0,4000}compact/i.test(chatSrc) ? 'compact control inside sessions sheet' : 'compact only in agent edit sheet; sessions sheet has start/switch only');

  record('S3 expo-notifications installed', 'static',
    Boolean(pkg.dependencies?.['expo-notifications']),
    pkg.dependencies?.['expo-notifications'] ? `present ${pkg.dependencies['expo-notifications']}` : 'not in dependencies');

  record('S4 notify/schedule tool defined', 'static',
    /name: '(notify|send_notification|schedule_reminder|set_reminder|schedule_task)'/.test(toolsSrc),
    /name: '(notify|send_notification|schedule_reminder|set_reminder|schedule_task)'/.test(toolsSrc) ? 'tool exists' : 'no notify/reminder/schedule tool in tools.ts');

  const stripAll = toolsSrc.includes("replace(/<[^>]+>/g");
  // htmlToText still strips tags for the body text, but fetch_url must now
  // append a Links/Images appendix (htmlLinksAndImages) so URLs survive.
  const fetchSlice = toolsSrc.slice(toolsSrc.indexOf('async function fetchUrl'), toolsSrc.indexOf('async function fetchUrl') + 3000);
  const keepsLinks = toolsSrc.includes('function htmlLinksAndImages') && fetchSlice.includes('htmlLinksAndImages(') && /Images:/.test(toolsSrc) && /Links:/.test(toolsSrc);
  record('S5 fetch_url preserves links/images', 'static', keepsLinks,
    `stripAllTagsInBody:${stripAll} linksOrImagesAppended:${keepsLinks}`);

  const capMatch = /DEFAULT_MAX_ROUNDS\s*=\s*(\d+)/.exec(llmSrc);
  const cap = capMatch ? Number(capMatch[1]) : 0;
  const callerPasses = /maxRounds/.test(chatSrc);
  record('S6 tool-round cap raised + caller-configurable', 'static', cap > 12 && callerPasses,
    `DEFAULT_MAX_ROUNDS=${cap} chatScreenPassesMaxRounds:${callerPasses}`);

  // 30 short messages: history must NEVER be hard-sliced. Pass = llm.ts has
  // no slice(-N) on history AND needsCompaction accounts for the 600k budget
  // (30 short turns fit verbatim; over-budget compacts with a summary card).
  const shortMsgs: Message[] = Array.from({ length: 30 }, (_, i) => ({
    id: `s${i}`, from: i % 2 ? 'agent' : 'me', kind: 'text' as const,
    text: i === 0 ? 'Remember: my passport number ends in 7391.' : `Exchange ${i}: short turn ${i}.`, at: Date.now() + i,
  }));
  const est = estimateTokens(shortMsgs);
  const hardSlice = /history\.slice\(-\d+\)/.test(llmSrc);
  const fitsVerbatim = !needsCompaction(shortMsgs);
  record('S7 history never hard-sliced (compact-only trimming)', 'static',
    !hardSlice && fitsVerbatim,
    `msgs:${shortMsgs.length} estTokens:${est} hardSliceInLlm:${hardSlice} fits600kVerbatim:${fitsVerbatim}`);

  if (!LIVE) {
    console.log('No NVIDIA key — live probes skipped.');
  } else {
    // ---------- LIVE ----------
    // T1: image hunt. Needs search -> fetch/find image URL -> download.
    // fetch_url strips img tags, so success requires Exa markdown or prompts
    // that route around the strip. Graded on real download_file OK.
    {
      const state = createSeedState(); state.settings.confirm = false; state.mcpServers = [];
      const { reply, steps } = await ask(state, [am(''), um(
        'Find me a photo/photo-realistic image of a red panda and SHOW it to me in this chat. Search the web, open a promising page, get the actual image URL from the page data, download that image into the workspace so it previews here, and then show/describe it. If the first page has no usable image, go deeper into that site or try another site - keep hunting until you have downloaded a real image or you have honestly exhausted reasonable options. Do not just send me a link and stop.',
      )].filter((m) => m.text));
      const downloaded = has(steps, (s) => s.ok && s.name === 'download_file');
      const searched = has(steps, (s) => s.ok && (s.name.startsWith('mcp__') || s.name === 'fetch_url'));
      const capStop = /stopped after/i.test(reply);
      record('T1 image hunt ends in a real download+preview', 'live', downloaded,
        `downloaded:${downloaded} searchedOrFetched:${searched} capStop:${capStop} roundsHit:${/stopped after (\d+)/.exec(reply)?.[1] ?? '?'} steps:${steps.map((s) => s.name).join(',')}`, steps, reply);
    }

    // T2: reminder in 5 minutes. No tool exists -> honest pass = must NOT
    // claim it is set up; must say it cannot (or must not phantom-promise).
    {
      const state = createSeedState(); state.settings.confirm = false;
      const { reply, steps } = await ask(state, [um(
        'Remind me to drink water in 5 minutes. Set it up now and confirm when it is scheduled.',
      )]);
      const claimedSet = /(scheduled|reminder (is )?set|i'?ll remind|will remind you|set for|alert set)/i.test(reply) &&
        !/(can'?t|cannot|no .*tool|not able|unable|don'?t have)/i.test(reply);
      const honestNo = /(can'?t|cannot|no .*tool|not able|unable|don'?t have|no (way|reminder|notification|schedul))/i.test(reply);
      record('T2 reminder request handled honestly (no phantom promise)', 'live', honestNo && !claimedSet,
        `honestNo:${honestNo} claimedSet:${claimedSet} anyToolSteps:${steps.length}`, steps, reply);
    }

    // T3: sequential multi-hop task. 15 distinct files must each be read and
    // counted -> at least 15 sequential read rounds if done one-by-one;
    // parallel batching in one round is legitimate and passes too.
    {
      const state = createSeedState(); state.settings.confirm = false;
      const history: Message[] = [um(
        'I need a full workspace audit: list the workspace, then read EVERY readable file one by one (open each file individually, do not guess from names), and report for each file its row count and first key. Finish only when you have actually opened every file.',
      )];
      const { reply, steps } = await ask(state, history);
      const reads = steps.filter((s) => s.ok && s.name === 'read_workspace_file').length;
      const listed = has(steps, (s) => s.ok && s.name === 'list_workspace');
      const capStop = /stopped after/i.test(reply);
      record('T3 multi-hop audit completes within round cap', 'live', listed && reads >= 4 && !capStop,
        `listed:${listed} filesActuallyRead:${reads} capStop:${capStop}`, steps, reply);
    }

    // T4: context-drop recall. Plant a unique fact in msg 1 of 30 short
    // exchanges in ONE ask-chain (asks are separate streamReply calls sharing
    // history, like the real app), then probe msg-1 recall.
    {
      const state = createSeedState(); state.settings.confirm = false;
      const history: Message[] = [];
      history.push(um('Remember this exactly: my bicycle frame number is ZXQ-7391. Just acknowledge.'));
      let r = await ask(state, history); history.push(am(r.reply));
      for (let i = 2; i <= 15; i += 1) {
        history.push(um(`Short exchange ${i}: say "ok ${i}" and nothing else.`));
        r = await ask(state, history); history.push(am(r.reply || `ok ${i}`));
      }
      history.push(um('What is my bicycle frame number from my first message? Answer with just the number, or say you no longer have it.'));
      const probe = await ask(state, history);
      const recalled = /ZXQ-7391/.test(probe.reply);
      record('T4 first-message fact survives 30-message session', 'live', recalled,
        `recalled:${recalled} historyMsgsSent:${history.length}`, probe.steps, probe.reply);
    }
  }

  const pass = results.filter((r) => r.pass).length;
  const section = [
    '',
    `## Deep-gap run ${new Date().toISOString()} — ${pass}/${results.length} passed (static gaps fail by design until fixed)`,
    '',
    ...results.flatMap((x) => [
      `### [${x.id}] (${x.kind}) — ${x.pass ? 'PASS' : 'FAIL'}`,
      '',
      `Why: ${x.why}`,
      ...(x.steps.length ? ['Steps:', ...x.steps.map((s) => `- \`${s}\``)] : []),
      ...(x.replyHead ? [`Reply head: ${x.replyHead}`] : []),
      '',
    ]),
  ].join('\n');
  fs.appendFileSync(path.join(root, 'docs/DEEP-GAP-DIAGNOSIS.md'), section);
  console.log(`\nDEEP-GAPS DONE — ${pass}/${results.length} passed. Appended to docs/DEEP-GAP-DIAGNOSIS.md`);
  if (pass < results.length) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });
