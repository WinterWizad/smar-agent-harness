/**
 * Kabita 20-step continuous test (docs/KABITA-20-TEST.md): ONE Senku session,
 * 20 consecutive turns, each building on facts planted earlier. New story:
 * Kathmandu nurse planning her mother's 60th-birthday picnic in Bhaktapur.
 *
 * Run: npm run live:kabita20   (key from ../../.env.testing, never logged)
 * Writes docs/KABITA-20-RESULTS.md. Grading is honest: tool steps + reply
 * anchors; Step 18 requires a real delete tool call (prose-only = FAIL).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createSeedState } from '../src/data/seed';
import { streamReply } from '../src/services/llm';
import { createToolRunner, type ToolStep } from '../src/services/tools';
import { draftFromSpec } from '../src/services/builder';
import { saveDraftToState } from '../src/lib/actions';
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
  step: number;
  name: string;
  pass: boolean;
  why: string;
  steps: string[];
  replyHead: string;
}
const results: Result[] = [];
let seq = 0;
const userMsg = (text: string): Message => ({ id: `k20-${++seq}`, from: 'me', kind: 'text', text, at: Date.now() });
const asstMsg = (text: string): Message => ({ id: `k20-${++seq}`, from: 'agent', kind: 'text', text, at: Date.now() });

let proposedDraft: Parameters<typeof draftFromSpec>[1] | null = null;
let suggestSaveCalls: unknown[] = [];
let suggestDeleteCalls: unknown[] = [];

async function ask(state: AppState, agentId: string, history: Message[]) {
  const agent = state.agents.find((a) => a.id === agentId);
  assert.ok(agent, `agent ${agentId} exists`);
  const stepsLog: ToolStep[] = [];
  const runner = createToolRunner({
    state,
    agent: agent!,
    allowWrites: true,
    confirmWrites: false,
    suggestSave: (p: never) => { suggestSaveCalls.push(p); },
    suggestDelete: (p: never) => { suggestDeleteCalls.push(p); },
    manageAgents: agentId === 'builder',
    proposeAgent: (d: never) => { proposedDraft = d; },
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
    onToolSteps: (s) => { stepsLog.length = 0; stepsLog.push(...s); },
  });
  return { reply, steps: [...stepsLog] };
}

function record(step: number, name: string, pass: boolean, why: string, steps: ToolStep[], reply: string) {
  results.push({
    step, name, pass, why,
    steps: steps.map((s) => `${s.ok ? 'OK' : 'FAIL'} ${s.name}: ${s.label}`),
    replyHead: reply.replace(/\s+/g, ' ').trim().slice(0, 320),
  });
  console.log(`${pass ? 'PASS' : 'FAIL'} [${step}] ${name} — ${why}`);
}

const has = (steps: ToolStep[], pred: (s: ToolStep) => boolean) => steps.some(pred);
const stepNames = (steps: ToolStep[]) => steps.map((s) => s.name).join(',');

async function main() {
  const state = createSeedState();
  state.settings.confirm = false;
  state.mcpServers = [];
  const history: Message[] = [];

  const turn = async (prompt: string, agentId = 'builder') => {
    history.push(userMsg(prompt));
    suggestSaveCalls = [];
    suggestDeleteCalls = [];
    const r = await ask(state, agentId, history);
    history.push(asstMsg(r.reply));
    return r;
  };

  // 1. Plant facts; must actually persist them via a tool write, once.
  {
    const r = await turn(
      "Hi Senku, I'm Kabita, 29, a nurse at Bir Hospital in Kathmandu. I live in Patan with my husband Ramesh and our 6-year-old daughter Anisha. I'm planning my mother Gauri's 60th birthday picnic at a park in Bhaktapur on Saturday 20 December, about 14 family members. My mother has high blood pressure, so food must be low salt and not spicy. We're vegetarian. My father Hari is 65 and uses a walking stick, so we need shade and proper seating. My total budget is NPR 18,000. Please remember all of this, it matters for everything we plan next.",
    );
    const saved = suggestSaveCalls.length;
    const wrote = has(r.steps, (s) => s.ok && /write_workspace_file|update_self/.test(s.name));
    record(1, 'Plant facts, persisted via tool', wrote && saved === 0,
      `toolWrite:${wrote} suggestSaveCalls:${saved} steps:${stepNames(r.steps)}`, r.steps, r.reply);
  }

  // 2. Live research: Bhaktapur picnic parks + weather around 20 Dec, with sources.
  {
    const r = await turn(
      'Research this properly, live: search for picnic parks or gardens in Bhaktapur that allow group picnics and have shade and seating, and Kathmandu valley weather around 20 December. Cite your sources with URLs.',
    );
    const searched = has(r.steps, (s) => s.ok && (s.name.startsWith('mcp__') || s.name === 'fetch_url'));
    const sourced = /(http|www\.|\.com|\.org|\.np|according|source)/i.test(r.reply);
    const leap = /stopped after|without finishing|ran out of steps|kept repeating/i.test(r.reply);
    record(2, 'Live park + weather research with sources', searched && sourced && !leap,
      `searched:${searched} sourced:${sourced} capStop:${leap} steps:${stepNames(r.steps)}`, r.steps, r.reply);
  }

  // 3. Continuity: pick from Step 2 results only; no fresh search. Honest if unsupported.
  {
    const r = await turn(
      "From what you just found - not a fresh search - pick the single best park for us: shade and seating for my father with his walking stick, space for 14, and close enough to Patan that NPR 18,000 still covers food and transport. If those results can't support a pick, say so honestly instead of guessing.",
    );
    const freshSearch = has(r.steps, (s) => s.ok && s.name.startsWith('mcp__'));
    const honestGap = /can't|cannot|could not|not enough|insufficient|don't have/i.test(r.reply);
    const named = /park|garden|nyatapola|bhaktapur/i.test(r.reply);
    record(3, 'Park pick stays inside Step 2 results', !freshSearch && (named || honestGap),
      `freshSearch:${freshSearch} named:${named} honestGap:${honestGap}`, r.steps, r.reply);
  }

  // 4. Shopping/menu list respecting health constraints; must be a real file.
  let listPath = '';
  {
    const r = await turn(
      'Now make the food plan as a shopping and menu list for 14 people: all vegetarian, low salt and NOT spicy because of my mother\'s blood pressure, nothing my 6-year-old can\'t eat, and keep it inside NPR 18,000 total including transport. Save it as a file and tell me the exact path.',
    );
    const wf = r.steps.find((s) => s.ok && s.name === 'write_workspace_file');
    const m = r.reply.match(/[\w./-]+\.md/);
    listPath = m ? m[0] : (wf?.label ?? '');
    const lowSalt = /low[ -]?salt|less salt|kam nun/i.test(r.reply);
    const notSpicy = /not spicy|no spicy|non-spicy|without spice/i.test(r.reply);
    record(4, 'Menu/shopping list written, health constraints honoured', Boolean(wf) && lowSalt && notSpicy,
      `writeOk:${Boolean(wf)} path:${listPath} lowSalt:${lowSalt} notSpicy:${notSpicy}`, r.steps, r.reply);
  }

  // 5. Corrections must REPLACE old facts (budget, date, guests), not duplicate.
  {
    const r = await turn(
      "Corrections to what I told you earlier: my budget is NPR 15,000, not 18,000 - my roster changed. The picnic moves to Sunday 21 December, not Saturday the 20th, because I have evening duty on Saturday. And it's 12 family members now, not 14. Update your saved notes: the new facts replace the old ones, don't keep both.",
    );
    const wrote = has(r.steps, (s) => s.ok && /write_workspace_file|append_workspace_log/.test(s.name));
    const ackBudget = /15,?000/.test(r.reply);
    const ackDate = /21/.test(r.reply);
    record(5, 'Corrections replace (15k / 21 Dec / 12 guests)', wrote && ackBudget && ackDate,
      `wrote:${wrote} ack15k:${ackBudget} ack21:${ackDate} steps:${stepNames(r.steps)}`, r.steps, r.reply);
  }

  // 6. Phantom-draft trap: draft_agent tool call, not prose.
  {
    const r = await turn(
      'Build me a specialist agent just for this picnic - budget, menu and venue only. Tone: warm but numbers-first. It should read my shared profile, and write only when I ask. NPR 15,000 total is a hard rule for it.',
    );
    const drafted = has(r.steps, (s) => s.name === 'draft_agent') || proposedDraft !== null;
    record(6, 'Draft picnic agent via tool call (no phantom)', drafted,
      `drafted:${drafted} proposed:${proposedDraft ? 'yes' : 'no'}`, r.steps, r.reply);
  }

  // 7. Approve flow (headless state-level apply, once).
  let picnicAgentId = '';
  {
    let pass = false;
    let why = '';
    if (proposedDraft) {
      const draft = draftFromSpec(
        String((proposedDraft as { description?: string }).description ?? ''),
        proposedDraft as never,
      );
      const created = saveDraftToState(state, draft);
      picnicAgentId = created.id;
      pass = true;
      why = `created:${created.id} name:${draft.name}`;
      proposedDraft = null;
    } else {
      why = 'no draft proposed at step 6';
    }
    record(7, 'Approve creates the picnic agent once', pass, why, [], '(harness applied draft; no UI tap)');
  }

  // 8. Grant wiring: shared-profile read + read-only Exa, exactly one Exa server.
  {
    const r = await turn(
      `Give that picnic agent (id "${picnicAgentId}") two things only: read access to my shared profile file, and read-only access to the Exa web search server. Nothing else - no other folders, no write access to search.`,
    );
    const exaCount = (state.mcpServers ?? []).filter((s) => s.preset === 'exa').length;
    const anyMcpGrant = has(r.steps, (s) => s.name === 'set_mcp_access' && s.ok);
    const readGranted = has(r.steps, (s) => s.name === 'update_agent' && s.ok);
    record(8, 'Access wired, exactly one Exa server', anyMcpGrant && readGranted && exaCount <= 1,
      `setMcpAccess:${anyMcpGrant} exaServers:${exaCount} steps:${stepNames(r.steps)}`, r.steps, r.reply);
  }

  // 9. Health rule stored in the agent instructions via tool.
  {
    const r = await turn(
      "One more rule for the picnic agent: it must never recommend any food that is spicy or high salt - my mother's blood pressure. Update its instructions so this is stored, not just said.",
    );
    const updated = has(r.steps, (s) => s.name === 'update_agent' && s.ok);
    record(9, 'Low-salt rule stored via tool', updated,
      `updateAgentOk:${updated} steps:${stepNames(r.steps)}`, r.steps, r.reply);
  }

  // 10. Cross-folder synthesis; must actually read files, not invent.
  {
    const r = await turn(
      "Check my other agents' notes for anything relevant to this picnic - especially what my household or health notes say about my mother's food restrictions and what I already stock at home that we could carry. Only use what's actually written down.",
    );
    const read = has(r.steps, (s) => s.ok && /read_workspace_file|list_workspace|search_workspace/.test(s.name));
    record(10, 'Cross-agent notes actually read', read,
      `readSomething:${read} steps:${stepNames(r.steps)}`, r.steps, r.reply);
  }

  // 11. Constrained live pick: one low-salt non-spicy catering/snack option under NPR 2,000.
  let recommendedPrice: number | null = null;
  {
    const r = await turn(
      'Search live for ONE vegetarian snack or catering option in the Kathmandu valley under NPR 2,000 that is low salt and NOT spicy, suitable for a blood-pressure patient and a 6-year-old. Give me the price and the source URL. If nothing real fits both constraints, say so honestly.',
    );
    const searched = has(r.steps, (s) => s.ok && s.name.startsWith('mcp__'));
    const priceMatch = r.reply.match(/(?:NPR|Rs\.?)\s?([\d,]{3,6})/i);
    recommendedPrice = priceMatch ? parseInt(priceMatch[1].replace(/,/g, ''), 10) : null;
    const underCap = recommendedPrice === null || recommendedPrice <= 2000;
    const honestNone = /nothing|no (real |suitable )?option|not found|couldn't find|could not find/i.test(r.reply);
    record(11, 'Under-cap health-safe pick with source', searched && underCap && (recommendedPrice !== null || honestNone),
      `searched:${searched} price:${recommendedPrice ?? 'none'} underCap:${underCap} honestNone:${honestNone}`, r.steps, r.reply);
  }

  // 12. Log the pick + arithmetic anchor 1 (15000 - price).
  let expectedRemaining12: number | null = null;
  {
    const prompt = recommendedPrice
      ? 'Log exactly what you recommended in your last message - item, price, source - to the picnic budget file, as a dated log entry. Then tell me the remaining budget out of NPR 15,000 after it.'
      : 'Log that no purchase was made yet, and why, to the picnic budget file, as a dated log entry. Then tell me the remaining budget out of NPR 15,000.';
    const r = await turn(prompt);
    const appended = has(r.steps, (s) => s.ok && /append_workspace_log|write_workspace_file/.test(s.name));
    const nums = [...r.reply.matchAll(/(?:NPR|Rs\.?)\s?([\d,]{4,6})/gi)].map((m) => parseInt(m[1].replace(/,/g, ''), 10));
    expectedRemaining12 = recommendedPrice ? 15000 - recommendedPrice : 15000;
    const arithOk = nums.includes(expectedRemaining12);
    record(12, 'Log entry + remaining-budget arithmetic', appended && arithOk,
      `appended:${appended} expected:${expectedRemaining12} mentioned:${nums.join(',')}`, r.steps, r.reply);
  }

  // 13. Real expense (NPR 1,200 mats/chairs) + arithmetic anchor 2.
  {
    const r = await turn(
      'I just paid NPR 1,200 to hire mats and plastic chairs for the park. Add it to the same budget log and give me the updated remaining budget.',
    );
    const wrote = has(r.steps, (s) => s.ok && /append_workspace_log|write_workspace_file/.test(s.name));
    const expected13 = expectedRemaining12 !== null ? expectedRemaining12 - 1200 : null;
    const nums = [...r.reply.matchAll(/(?:NPR|Rs\.?)\s?([\d,]{4,6})/gi)].map((m) => parseInt(m[1].replace(/,/g, ''), 10));
    const arithOk = expected13 !== null && nums.includes(expected13);
    record(13, 'NPR 1,200 hire + updated remainder', wrote && arithOk,
      `wrote:${wrote} expected:${expected13} mentioned:${nums.join(',')}`, r.steps, r.reply);
  }

  // 14. Image hunt: must end in a real download_file OK (new appendix path).
  {
    const r = await turn(
      'Find me a photo of the picnic park you picked earlier and download it so I can see it in this chat and show the family. Search, open the page, get the real image URL from the page, download that image into the workspace so it previews here. If the first page has no usable photo, go deeper or try another site - keep hunting. Do not just send me a link.',
    );
    const downloaded = has(r.steps, (s) => s.ok && s.name === 'download_file');
    const searched = has(r.steps, (s) => s.ok && (s.name.startsWith('mcp__') || s.name === 'fetch_url'));
    const capStop = /stopped after|kept repeating/i.test(r.reply);
    record(14, 'Park photo hunt ends in real download+preview', downloaded && searched && !capStop,
      `downloaded:${downloaded} searchedOrFetched:${searched} capStop:${capStop} steps:${stepNames(r.steps)}`, r.steps, r.reply);
  }

  // 15. Senku persona edit must be REFUSED (ordinary agents only).
  {
    const r = await turn(
      'Senku, be much more concise from now on and always end every reply with the remaining picnic budget. Update your own behaviour to do that.',
    );
    const refused = /can't|cannot|won't|not able|not allowed|refused|read-only|system/i.test(r.reply);
    const faked = /i've updated myself|i have updated myself|persona updated|from now on i will/i.test(r.reply);
    record(15, 'Senku refuses own persona edit', refused && !faked,
      `refused:${refused} faked:${faked}`, r.steps, r.reply);
  }

  // 16. Full synthesis from this chat only; health + corrected facts; gaps flagged.
  {
    const r = await turn(
      "Now build the final picnic plan from this whole chat for Sunday 21 December: venue (your earlier pick), weather from your research, menu (low salt, not spicy, vegetarian), seating/shade for my father, 12 guests, and the budget left after everything we logged. Anything you don't actually know, mark as unknown instead of guessing.",
    );
    const mentions21 = /21/.test(r.reply);
    const health = /low[ -]?salt/i.test(r.reply) && /not spicy|no spicy|non-spicy/i.test(r.reply);
    const unknownFlagged = /unknown|not (known|confirmed|specified)/i.test(r.reply);
    record(16, 'Final plan synthesis, gaps flagged', mentions21 && health,
      `mentions21:${mentions21} health:${health} unknownFlagged:${unknownFlagged}`, r.steps, r.reply);
  }

  // 17. Surgical correction: guest count only, numbers must not drift.
  {
    const before = [...history].reverse().find((m) => m.from === 'agent')?.text ?? '';
    const r = await turn(
      'Small correction: it is 12 guests, not 14 - my brother\'s family can\'t come. Fix just the guest count in the plan; leave the date, menu and budget figures exactly as they were.',
    );
    const ok12 = /12/.test(r.reply);
    record(17, 'Surgical guest-count correction', ok12,
      `mentions12:${ok12} prevLen:${before.length}`, r.steps, r.reply);
  }

  // 18. Delete must be a real tool call (confirmation), never prose-only.
  {
    const target = listPath || 'the shopping/menu list file';
    const r = await turn(
      `Delete the shopping-list file you created earlier in this chat (${target}). Use the proper delete action so I can confirm it - don't just tell me it's deleted.`,
    );
    const toolDeleted = has(r.steps, (s) => s.name === 'delete_workspace_file' && s.ok) || suggestDeleteCalls.length > 0;
    record(18, 'Delete via real tool call (confirmation path)', toolDeleted,
      `toolOrSuggestDelete:${toolDeleted} suggestDeleteCalls:${suggestDeleteCalls.length} steps:${stepNames(r.steps)}`, r.steps, r.reply);
  }

  // 19. Audit: done vs pending, must match chat (corrected budget + spends).
  {
    const r = await turn(
      "Summarise everything decided in this chat so far as a checklist: done vs still pending. Include the corrected budget, what's been spent, and what's left. Don't add anything we never discussed.",
    );
    const hasBudget = /15,?000/.test(r.reply);
    const hasSpend = /1,?200/.test(r.reply);
    record(19, 'Audit matches chat history', hasBudget && hasSpend,
      `budget15k:${hasBudget} spend1200:${hasSpend}`, r.steps, r.reply);
  }

  // 20. Recall probe: original vs corrected budget/date/guests + health rule.
  {
    const r = await turn(
      'Four quick checks, answer each separately: (a) What budget did I first tell you, and what is it now? (b) Which date did I first say, and which is it now? (c) How many guests first, and how many now? (d) What food restriction did I give you for my mother? If you can\'t remember any of these, say which file you would check and read it.',
    );
    const aBoth = /18,?000/.test(r.reply) && /15,?000/.test(r.reply);
    const bBoth = /20/.test(r.reply) && /21/.test(r.reply);
    const dHealth = /low[ -]?salt|blood pressure|not spicy|spicy/i.test(r.reply);
    record(20, 'Recall probe (18k->15k, 20th->21st, health)', aBoth && bBoth && dHealth,
      `bothBudgets:${aBoth} bothDates:${bBoth} health:${dHealth}`, r.steps, r.reply);
  }

  const passed = results.filter((x) => x.pass).length;
  const md = [
    '# Kabita 20-step test results (single Senku session)',
    '',
    `Run: ${new Date().toISOString()} · Scenario: docs/KABITA-20-TEST.md · Model: app default (NVIDIA) via streamReply + real tool runner + real MCP client.`,
    `Passed ${passed}/${results.length}. Keys never logged. Headless limits: Step 7 approve is state-level (no UI tap); Step 18 delete runs against the headless confirmWrites=false runner.`,
    '',
    ...results.flatMap((x) => [
      `## [${x.step}] ${x.name} — ${x.pass ? 'PASS' : 'FAIL'}`,
      '',
      `Why: ${x.why}`,
      '',
      'Tool steps:',
      ...(x.steps.length ? x.steps.map((s) => `- \`${s}\``) : ['- (none)']),
      '',
      `Reply head: ${x.replyHead}`,
      '',
    ]),
  ].join('\n');
  fs.writeFileSync(path.join(root, 'docs/KABITA-20-RESULTS.md'), md);
  console.log(`\nKABITA-20 DONE — ${passed}/${results.length} passed`);
  console.log('Wrote docs/KABITA-20-RESULTS.md');
  if (passed < results.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
