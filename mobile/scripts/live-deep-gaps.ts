/**
 * Focused probes for the re-applied fixes (this file did not exist on disk;
 * created fresh so the checks measure the CURRENT code):
 *  - STATIC: no hard history slice; DEFAULT_MAX_ROUNDS > 12 and ChatScreen
 *    passes settings.maxRounds; fetch_url appends Links/Images appendix.
 *  - LIVE T1: image hunt via fetch appendix -> download_file OK.
 *  - LIVE T4: fact planted in message 1 of 30 recalled verbatim.
 * Append results to docs/DEEP-GAP-DIAGNOSIS.md. Run: npm run live:gaps
 * (key from ../../.env.testing, never logged).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createSeedState } from '../src/data/seed';
import { streamReply } from '../src/services/llm';
import { createToolRunner, type ToolStep } from '../src/services/tools';
import { needsCompaction } from '../src/lib/sessions';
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
  const reply = await streamReply({
    state, keys: { nvidia: key } as never, agent, history, tools: runner,
    maxRounds,
    onDelta: () => {}, onReset: () => {},
    onToolSteps: (s) => { stepsLog.length = 0; stepsLog.push(...s); },
  });
  return { reply, steps: [...stepsLog] };
}

async function main() {
  const llmSrc = read('mobile/src/services/llm.ts');
  const toolsSrc = read('mobile/src/services/tools.ts');
  const chatSrc = read('mobile/src/screens/ChatScreen.tsx');

  const fetchSlice = toolsSrc.slice(toolsSrc.indexOf('async function fetchUrl'), toolsSrc.indexOf('async function fetchUrl') + 3000);
  const keepsLinks = toolsSrc.includes('function htmlLinksAndImages') && fetchSlice.includes('htmlLinksAndImages(');
  record('S5 fetch_url preserves links/images', 'static', keepsLinks,
    `appendixFn:${toolsSrc.includes('function htmlLinksAndImages')} fetchUses:${fetchSlice.includes('htmlLinksAndImages(')}`);

  const capMatch = /DEFAULT_MAX_ROUNDS\s*=\s*(\d+)/.exec(llmSrc);
  const cap = capMatch ? Number(capMatch[1]) : 0;
  const callerPasses = /maxRounds:\s*state\.settings\.maxRounds/.test(chatSrc);
  record('S6 tool-round cap raised + caller-configurable', 'static', cap > 12 && callerPasses,
    `DEFAULT_MAX_ROUNDS=${cap} chatScreenPassesMaxRounds:${callerPasses}`);

  const shortMsgs: Message[] = Array.from({ length: 30 }, (_, i) => ({
    id: `s${i}`, from: i % 2 ? 'agent' : 'me', kind: 'text' as const,
    text: i === 0 ? 'Remember: my passport number ends in 7391.' : `Exchange ${i}: short turn ${i}.`, at: Date.now() + i,
  }));
  const hardSlice = /history\.slice\(-\d+\)/.test(llmSrc);
  const fitsVerbatim = !needsCompaction(shortMsgs);
  record('S7 history never hard-sliced (compact-only trimming)', 'static', !hardSlice && fitsVerbatim,
    `msgs:${shortMsgs.length} hardSliceInLlm:${hardSlice} fits600kVerbatim:${fitsVerbatim}`);

  if (!LIVE) {
    console.log('No NVIDIA key — live probes skipped.');
  } else {
    {
      const state = createSeedState(); state.settings.confirm = false; state.mcpServers = [];
      const { reply, steps } = await ask(state, [um(
        'Find me a photo of a red panda and SHOW it to me in this chat. Search the web, open a promising page, get the actual image URL from the page data, download that image into the workspace so it previews here. If the first page has no usable image, go deeper into that site or try another site - keep hunting. Do not just send me a link and stop.',
      )]);
      const downloaded = has(steps, (s) => s.ok && s.name === 'download_file');
      const searched = has(steps, (s) => s.ok && (s.name.startsWith('mcp__') || s.name === 'fetch_url'));
      const capStop = /stopped after|kept repeating/i.test(reply);
      record('T1 image hunt ends in a real download+preview', 'live', downloaded && searched && !capStop,
        `downloaded:${downloaded} searchedOrFetched:${searched} capStop:${capStop} steps:${steps.map((s) => s.name).join(',')}`, steps, reply);
    }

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
    `## Deep-gap run ${new Date().toISOString()} — ${pass}/${results.length} passed`,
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
  const diagPath = path.join(root, 'docs/DEEP-GAP-DIAGNOSIS.md');
  if (!fs.existsSync(diagPath)) fs.writeFileSync(diagPath, '# Deep-gap diagnosis\n');
  fs.appendFileSync(diagPath, section);
  console.log(`\nDEEP-GAPS DONE — ${pass}/${results.length} passed. Appended to docs/DEEP-GAP-DIAGNOSIS.md`);
  if (pass < results.length) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });
