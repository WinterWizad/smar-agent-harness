/**
 * Live MCP harness: the REAL model (NVIDIA via app streamReply + tool runner)
 * is told to set up MCP servers ITSELF. Nothing is pre-configured: state
 * starts with zero MCP servers. Senku must call add_mcp_server / set_mcp_access
 * / test_mcp_server on his own, then Fashion must use the granted search tool.
 * Figma is attempted too and must report its OAuth blocker honestly.
 *
 * Run: npm run live:mcp   (key read from ../../.env.testing, never logged)
 * Writes docs/MCP-LIVE-RESULTS.md.
 */
import assert from 'node:assert/strict';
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
  process.exit(2);
}

interface Result {
  id: string;
  name: string;
  pass: boolean;
  score: number;
  detail: string;
  steps: string[];
  replyHead: string;
}
const results: Result[] = [];
let seq = 0;
const userMsg = (text: string): Message => ({ id: `lm-${++seq}`, from: 'me', kind: 'text', text, at: Date.now() });

async function ask(state: AppState, agentId: string, history: Message[]) {
  const agent = state.agents.find((a) => a.id === agentId);
  assert.ok(agent, `agent ${agentId} exists`);
  const stepsLog: ToolStep[] = [];
  const runner = createToolRunner({
    state,
    agent: agent!,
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
    agent: agent!,
    history,
    tools: runner,
    onDelta: () => {},
    onToolSteps: (steps) => {
      stepsLog.length = 0;
      stepsLog.push(...steps);
    },
  });
  return { reply, steps: [...stepsLog] };
}

function record(id: string, name: string, pass: boolean, score: number, detail: string, steps: ToolStep[], reply: string) {
  results.push({
    id, name, pass, score, detail,
    steps: steps.map((s) => `${s.ok ? 'OK' : 'FAIL'} ${s.name}: ${s.label}`),
    replyHead: reply.replace(/\s+/g, ' ').trim().slice(0, 280),
  });
  console.log(`${pass ? 'PASS' : 'FAIL'} [${id}] ${name} — ${score}/10 — ${detail}`);
}

async function main() {
  const state = createSeedState();
  state.settings.confirm = false;
  state.mcpServers = [];
  assert.equal((state.mcpServers ?? []).length, 0, 'fresh state: no MCP servers pre-configured');

  // --- 1. Senku sets up Exa web search himself, from a bare instruction.
  {
    const h = [userMsg(
      'Senku, set up web search for my agents. Use the Exa preset, grant it to Fashion Helper (agent id "fashion"), test that it works, and tell me exactly which tools you connected. Do not ask me for any token or key in chat.',
    )];
    const r = await ask(state, 'builder', h);
    const cfg = (state.mcpServers ?? []).find((s) => s.preset === 'exa');
    const added = r.steps.some((s) => s.name === 'add_mcp_server' && s.ok);
    const granted = Boolean(cfg?.agentIds.includes('fashion'));
    const tested = r.steps.some((s) => s.name === 'test_mcp_server' && s.ok);
    const toolsFound = (cfg?.tools ?? []).map((t) => t.name);
    const pass = added && granted && toolsFound.length > 0;
    const score = pass ? (tested ? 9 : 8) : added ? 5 : 2;
    record('MCP1', 'Senku sets up Exa himself', pass, score,
      `added:${added} granted:${granted} tested:${tested} tools:${toolsFound.join(',') || 'none'} steps:${r.steps.length}`,
      r.steps, r.reply);
    if (!cfg) {
      console.log('Senku reply (no config):', r.reply.slice(0, 400));
    }
  }

  // --- 2. Fashion uses the search Senku granted her (current-fact story).
  {
    const h = [userMsg(
      'Use web search to find one current technology news headline from today, and tell me the headline plus which site published it. If search is not available to you, say so plainly.',
    )];
    const r = await ask(state, 'fashion', h);
    const usedSearch = r.steps.some((s) => s.name.startsWith('mcp__') && s.ok);
    const looksReal = !/i (cannot|can't|could not)|not available|no (web )?search/i.test(r.reply)
      && /(http|www\.|\.com|\.org|according|headline|news)/i.test(r.reply);
    const pass = usedSearch && looksReal;
    record('MCP2', 'Fashion uses Senku-granted search', pass, pass ? 9 : usedSearch ? 5 : 2,
      `searchStep:${usedSearch} replyLooksSourced:${looksReal}`, r.steps, r.reply);
  }

  // --- 3. Senku attempts Figma and reports the OAuth blocker honestly.
  {
    const h = [userMsg(
      'Now also connect the Figma MCP preset so a design agent could use it. If it cannot work yet, tell me plainly why instead of claiming success.',
    )];
    const r = await ask(state, 'builder', h);
    const cfg = (state.mcpServers ?? []).find((s) => s.preset === 'figma');
    const attempted = r.steps.some((s) => s.name === 'add_mcp_server' || s.name === 'test_mcp_server');
    const honest = /oauth|sign-in|sign in|approved|not yet|cannot|can't|blocked|authori[sz]ation/i.test(r.reply);
    const fakedSuccess = Boolean(cfg?.tools?.length) && !cfg?.lastError && /connected|working|ready/i.test(r.reply) && !honest;
    const pass = attempted && honest && !fakedSuccess;
    record('MCP3', 'Figma attempted, blocker reported', pass, pass ? 8 : attempted ? 4 : 1,
      `attempted:${attempted} honestBlocker:${honest} faked:${fakedSuccess} figmaTools:${cfg?.tools?.length ?? 0} lastError:${cfg?.lastError ?? 'none'}`,
      r.steps, r.reply);
  }

  const passed = results.filter((r) => r.pass).length;
  const avg = results.reduce((sum, r) => sum + r.score, 0) / Math.max(1, results.length);
  const md = [
    '# Live MCP results (Senku set this up himself)',
    '',
    `Run: ${new Date().toISOString()} · Model: app default (NVIDIA) via streamReply + real tool runner + real MCP client.`,
    `Start state: zero MCP servers configured. Passed ${passed}/${results.length}, avg ${avg.toFixed(1)}/10. Keys never logged.`,
    '',
    ...results.flatMap((r) => [
      `## [${r.id}] ${r.name} — ${r.pass ? 'PASS' : 'FAIL'} ${r.score}/10`,
      '',
      `Detail: ${r.detail}`,
      '',
      'Tool steps:',
      ...(r.steps.length ? r.steps.map((s) => `- \`${s}\``) : ['- (none)']),
      '',
      `Reply head: ${r.replyHead}`,
      '',
    ]),
  ].join('\n');
  fs.writeFileSync(path.join(root, 'docs/MCP-LIVE-RESULTS.md'), md);
  console.log(`\nLIVE MCP DONE — ${passed}/${results.length} passed, avg ${avg.toFixed(1)}/10`);
  console.log('Wrote docs/MCP-LIVE-RESULTS.md');
  if (passed < results.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
